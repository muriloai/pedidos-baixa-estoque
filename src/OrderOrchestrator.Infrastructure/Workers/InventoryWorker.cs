namespace OrderOrchestrator.Infrastructure.Workers;

using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using OpenTelemetry;
using OpenTelemetry.Context.Propagation;
using OpenTelemetry.Trace;
using OrderOrchestrator.Application.DTOs;
using OrderOrchestrator.Application.Interfaces;
using OrderOrchestrator.Domain.Entities;
using OrderOrchestrator.Infrastructure.Observability;
using OrderOrchestrator.Infrastructure.Persistence;
using OrderOrchestrator.Infrastructure.Persistence.Repositories;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;

public class InventoryWorker : BackgroundService
{
    public const string ConsumerName = "InventoryWorker";
    private const string ExchangeName = "order-events";
    private const string QueueName = "inventory-queue";
    private const string RoutingKey = "order.created";
    private const string DlxExchangeName = "order-events.dlx";
    private const string DlqRoutingKey = "inventory.dlq";
    private const int MaxRetries = 3;

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IConfiguration _configuration;
    private readonly ILogger<InventoryWorker> _logger;

    public InventoryWorker(
        IServiceScopeFactory scopeFactory,
        IConfiguration configuration,
        ILogger<InventoryWorker> logger)
    {
        _scopeFactory = scopeFactory ?? throw new ArgumentNullException(nameof(scopeFactory));
        _configuration = configuration ?? throw new ArgumentNullException(nameof(configuration));
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var host = _configuration["RabbitMQ:HostName"] ?? "localhost";
        var port = int.TryParse(_configuration["RabbitMQ:Port"], out var p) ? p : 5672;
        var user = _configuration["RabbitMQ:UserName"] ?? "guest";
        var pass = _configuration["RabbitMQ:Password"] ?? "guest";

        var factory = new ConnectionFactory
        {
            HostName = host,
            Port = port,
            UserName = user,
            Password = pass
        };

        while (!stoppingToken.IsCancellationRequested)
        {
            IConnection? connection = null;
            IChannel? channel = null;

            try
            {
                connection = await factory.CreateConnectionAsync(stoppingToken);
                channel = await connection.CreateChannelAsync(cancellationToken: stoppingToken);

                // Declare topic exchange
                await channel.ExchangeDeclareAsync(
                    exchange: ExchangeName,
                    type: ExchangeType.Topic,
                    durable: true,
                    autoDelete: false,
                    cancellationToken: stoppingToken
                );

                // Declare DLX
                await channel.ExchangeDeclareAsync(
                    exchange: DlxExchangeName,
                    type: ExchangeType.Topic,
                    durable: true,
                    autoDelete: false,
                    cancellationToken: stoppingToken
                );

                // Declare DLQ
                await channel.QueueDeclareAsync(
                    queue: "inventory-dlq",
                    durable: true,
                    exclusive: false,
                    autoDelete: false,
                    arguments: null,
                    cancellationToken: stoppingToken
                );

                await channel.QueueBindAsync(
                    queue: "inventory-dlq",
                    exchange: DlxExchangeName,
                    routingKey: "#",
                    cancellationToken: stoppingToken
                );

                // Declare inventory queue with dead-letter config
                var queueArgs = new Dictionary<string, object?>
                {
                    ["x-dead-letter-exchange"] = DlxExchangeName,
                    ["x-dead-letter-routing-key"] = DlqRoutingKey
                };

                await channel.QueueDeclareAsync(
                    queue: QueueName,
                    durable: true,
                    exclusive: false,
                    autoDelete: false,
                    arguments: queueArgs,
                    cancellationToken: stoppingToken
                );

                await channel.QueueBindAsync(
                    queue: QueueName,
                    exchange: ExchangeName,
                    routingKey: RoutingKey,
                    cancellationToken: stoppingToken
                );

                // Fair dispatch
                await channel.BasicQosAsync(prefetchSize: 0, prefetchCount: 10, global: false, cancellationToken: stoppingToken);

                var consumer = new AsyncEventingBasicConsumer(channel);
                consumer.ReceivedAsync += async (_, ea) =>
                {
                    await ProcessMessageAsync(channel, ea, stoppingToken);
                };

                await channel.BasicConsumeAsync(
                    queue: QueueName,
                    autoAck: false,
                    consumer: consumer,
                    cancellationToken: stoppingToken
                );

                _logger.LogInformation("[InventoryWorker] Conectado e ouvindo fila '{Queue}' vinculada ao tópico '{Key}'.", QueueName, RoutingKey);
                await Task.Delay(Timeout.Infinite, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "[InventoryWorker] Falha de conexão ou erro no worker. Nova tentativa em 4s...");
                await Task.Delay(4000, stoppingToken);
            }
            finally
            {
                if (channel is not null)
                    await channel.DisposeAsync();
                if (connection is not null)
                    await connection.DisposeAsync();
            }
        }
    }

    private async Task ProcessMessageAsync(IChannel channel, BasicDeliverEventArgs ea, CancellationToken stoppingToken)
    {
        // 1. Extrair contexto de trace W3C dos headers RabbitMQ
        var extractedContext = Propagators.DefaultTextMapPropagator.Extract(
            default,
            ea.BasicProperties.Headers,
            (headers, key) =>
            {
                if (headers != null && headers.TryGetValue(key, out var val))
                {
                    if (val is byte[] bytes) return new[] { Encoding.UTF8.GetString(bytes) };
                    if (val is string str) return new[] { str };
                }
                return Enumerable.Empty<string>();
            });

        // 2. Extrair contagem de tentativas do cabeçalho x-attempt-count
        int attempt = 1;
        if (ea.BasicProperties.Headers != null && ea.BasicProperties.Headers.TryGetValue("x-attempt-count", out var rawAttempt))
        {
            if (rawAttempt is byte[] attemptBytes && int.TryParse(Encoding.UTF8.GetString(attemptBytes), out var parsedAttempt))
                attempt = parsedAttempt;
            else if (rawAttempt is int iAttempt)
                attempt = iAttempt;
        }
        else if (ea.Redelivered)
        {
            attempt = 2;
        }

        // 3. Desserializar evento para capturar IDs
        string rawJson = string.Empty;
        OrderCreatedEvent? orderCreated = null;
        try
        {
            rawJson = Encoding.UTF8.GetString(ea.Body.ToArray());
            orderCreated = JsonSerializer.Deserialize<OrderCreatedEvent>(rawJson, new JsonSerializerOptions
            {
                PropertyNameCaseInsensitive = true
            });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "[InventoryWorker] Payload inválido recebido na fila '{Queue}'. Enviando para DLQ.", QueueName);
            await channel.BasicNackAsync(ea.DeliveryTag, multiple: false, requeue: false);
            return;
        }

        if (orderCreated is null)
        {
            await channel.BasicAckAsync(ea.DeliveryTag, multiple: false);
            return;
        }

        // 4. Iniciar Activity com o contexto de criação como pai. Cada tentativa ganha seu próprio SpanId.
        using var activity = TelemetryConstants.ActivitySource.StartActivity(
            $"{QueueName} process",
            ActivityKind.Consumer,
            extractedContext.ActivityContext);

        if (activity is not null)
        {
            activity.SetTag("messaging.system", "rabbitmq");
            activity.SetTag("messaging.destination.name", QueueName);
            activity.SetTag("messaging.operation.type", "process");
            activity.SetTag("messaging.message.id", orderCreated.EventId.ToString());
            activity.SetTag("messaging.message.conversation_id", orderCreated.OrderId.ToString());
            activity.SetTag("order.id", orderCreated.OrderId.ToString());
            activity.SetTag("event.id", orderCreated.EventId.ToString());
            activity.SetTag("inventory.attempt", attempt);
            activity.SetTag("messaging.rabbitmq.delivery_tag", ea.DeliveryTag.ToString());
            activity.SetTag("messaging.rabbitmq.redelivered", ea.Redelivered);
        }

        using var scope = _scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var notifier = scope.ServiceProvider.GetService<IEventStreamNotifier>();

        _logger.LogInformation(
            "[InventoryWorker] [Tentativa {Attempt}] Recebido evento {EventId} do pedido {OrderId} ({Quantity}x {ProductId}). TraceId: {TraceId}, SpanId: {SpanId}.",
            attempt, orderCreated.EventId, orderCreated.OrderId, orderCreated.Quantity, orderCreated.ProductId, activity?.TraceId, activity?.SpanId);

        var simulatedFailure = false;
        try
        {
            var simState = await db.SimulationStates.FirstOrDefaultAsync(stoppingToken);

            // SIMULAÇÃO: Falha transitória de acesso ao banco na primeira tentativa
            if (simState is { FailTransientDbOnFirstAttempt: true } && attempt == 1)
            {
                simulatedFailure = true;
                simState.LastFaultTriggered = $"Falha transitória na tentativa 1 para o pedido {orderCreated.OrderId}";
                simState.UpdatedAt = DateTime.UtcNow;
                await db.SaveChangesAsync(stoppingToken);

                _logger.LogWarning(
                    "[InventoryWorker] [FALHA TRANSITÓRIA INJETADA] Simulando erro temporário de banco de dados na Tentativa 1 para o Pedido {OrderId}. TraceId: {TraceId}, SpanId: {SpanId}.",
                    orderCreated.OrderId, activity?.TraceId, activity?.SpanId);

                throw new InvalidOperationException("Falha transitória simulada: Conexão com o SQL Server recusada/timeout na primeira tentativa.");
            }

            await using var transaction = await db.Database.BeginTransactionAsync(stoppingToken);
            db.ProcessedEvents.Add(new ProcessedEvent(
                ConsumerName, orderCreated.EventId, orderCreated.OrderId, DateTime.UtcNow));
            // A chave única serializa dois consumidores do mesmo evento antes de alterar o saldo.
            await db.SaveChangesAsync(stoppingToken);

            var order = await db.Orders.FindAsync([orderCreated.OrderId], stoppingToken);
            var inventory = scope.ServiceProvider.GetRequiredService<InventoryRepository>();
            var deducted = await inventory.TryDeductAsync(
                orderCreated.ProductId, orderCreated.Quantity, stoppingToken);
            var balance = await inventory.GetBalanceAsync(orderCreated.ProductId, stoppingToken);

            if (deducted)
            {
                order?.MarkAsProcessed();
                order?.RecordProcessingAttempt();
                var requeueAfterCommit = simState is { SimulatePostCommitCrash: true };
                if (requeueAfterCommit)
                {
                    simState!.SimulatePostCommitCrash = false;
                    simState.LastFaultTriggered = $"Commit sem ACK para o pedido {orderCreated.OrderId}";
                    simState.UpdatedAt = DateTime.UtcNow;
                }

                await db.SaveChangesAsync(stoppingToken);
                await transaction.CommitAsync(stoppingToken);

                _logger.LogInformation(
                    "[InventoryWorker] SUCESSO: Transação comitada no banco. Pedido {OrderId} processado. Estoque restante de {ProductId}: {Balance} un. TraceId: {TraceId}, SpanId: {SpanId}.",
                    orderCreated.OrderId, orderCreated.ProductId, balance, activity?.TraceId, activity?.SpanId);

                if (requeueAfterCommit)
                {
                    _logger.LogWarning(
                        "[InventoryWorker] [QUEDA SIMULADA PÓS-COMMIT] Transação COMMITADA com sucesso no SQL Server (Saldo={Balance}), NACK com requeue antes do ACK para simular a interrupção.",
                        balance);

                    // Reenfileirar para que o RabbitMQ reentregue com o mesmo EventId
                    await channel.BasicNackAsync(ea.DeliveryTag, multiple: false, requeue: true);
                    return;
                }

                // 7. ACK APÓS COMMIT
                await channel.BasicAckAsync(ea.DeliveryTag, multiple: false);
                TelemetryConstants.RecordAttempt("success", orderCreated.ProductId, attempt);

                if (notifier is not null)
                {
                    await notifier.NotifyInventoryProcessedAsync(
                        orderCreated.OrderId,
                        orderCreated.ProductId,
                        orderCreated.Quantity,
                        balance,
                        true,
                        $"Estoque do produto {orderCreated.ProductId} atualizado! Saldo restante: {balance} un.",
                        stoppingToken
                    );
                }
            }
            else
            {
                // Saldo insuficiente
                order?.MarkAsFailed($"Estoque insuficiente para {orderCreated.ProductId} (Disponível: {balance}, Solicitado: {orderCreated.Quantity}).");
                order?.RecordProcessingAttempt("Estoque insuficiente.");

                await db.SaveChangesAsync(stoppingToken);
                await transaction.CommitAsync(stoppingToken);

                await channel.BasicAckAsync(ea.DeliveryTag, multiple: false);
                TelemetryConstants.RecordAttempt("insufficient_stock", orderCreated.ProductId, attempt);

                _logger.LogWarning(
                    "[InventoryWorker] Estoque insuficiente para {ProductId}. Pedido {OrderId} marcado como falha. TraceId: {TraceId}, SpanId: {SpanId}.",
                    orderCreated.ProductId, orderCreated.OrderId, activity?.TraceId, activity?.SpanId);

                if (notifier is not null)
                {
                    await notifier.NotifyInventoryProcessedAsync(
                        orderCreated.OrderId,
                        orderCreated.ProductId,
                        orderCreated.Quantity,
                        balance,
                        false,
                        $"Estoque insuficiente para {orderCreated.ProductId}. Pedido rejeitado.",
                        stoppingToken
                    );
                }
            }
        }
        catch (DbUpdateException dbEx) when (dbEx.InnerException is SqlException sqlEx && (sqlEx.Number == 2627 || sqlEx.Number == 2601))
        {
            await channel.BasicAckAsync(ea.DeliveryTag, multiple: false);
            TelemetryConstants.RecordAttempt("duplicate", orderCreated.ProductId, attempt);
            _logger.LogInformation("Duplicata {EventId} do pedido {OrderId} confirmada. Reentrega: {Redelivered}.",
                orderCreated.EventId, orderCreated.OrderId, ea.Redelivered);

            await db.SimulationStates.ExecuteUpdateAsync(setters => setters
                .SetProperty(state => state.LastFaultTriggered,
                    $"Duplicata recebida: {orderCreated.EventId}; reentrega: {ea.Redelivered}")
                .SetProperty(state => state.UpdatedAt, DateTime.UtcNow), stoppingToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // O broker recupera a entrega não confirmada quando a conexão fecha.
        }
        catch (Exception ex)
        {
            activity?.SetStatus(ActivityStatusCode.Error, ex.Message);
            activity?.AddException(ex);

            _logger.LogError(
                ex,
                "[InventoryWorker] [FALHA NA TENTATIVA {Attempt}] Erro ao processar mensagem do pedido {OrderId}. TraceId: {TraceId}, SpanId: {SpanId}.",
                attempt, orderCreated.OrderId, activity?.TraceId, activity?.SpanId);

            TelemetryConstants.RecordAttempt("transient_failure", orderCreated.ProductId, attempt);

            // Registrar falha no estado do pedido para visibilidade do operador
            try
            {
                using var errScope = _scopeFactory.CreateScope();
                var errDb = errScope.ServiceProvider.GetRequiredService<AppDbContext>();
                var orderToUpdate = await errDb.Orders.FirstOrDefaultAsync(o => o.Id == orderCreated.OrderId, stoppingToken);
                if (orderToUpdate is not null)
                {
                    orderToUpdate.RecordProcessingAttempt($"[Tentativa {attempt}] {ex.Message}");
                    await errDb.SaveChangesAsync(stoppingToken);
                }
            }
            catch (Exception recordEx)
            {
                _logger.LogWarning(recordEx, "[InventoryWorker] Não foi possível atualizar estado de erro do pedido {OrderId}.", orderCreated.OrderId);
            }

            // Política de reentrega limitada
            if (attempt < MaxRetries)
            {
                var nextAttempt = attempt + 1;
                _logger.LogWarning(
                    "[InventoryWorker] Reenfileirando evento {EventId} para reentrega (Tentativa {NextAttempt}/{MaxRetries})...",
                    orderCreated.EventId, nextAttempt, MaxRetries);

                if (simulatedFailure)
                {
                    var deadline = DateTime.UtcNow.AddMinutes(2);
                    while (DateTime.UtcNow < deadline && await db.SimulationStates.AnyAsync(
                        state => state.FailTransientDbOnFirstAttempt, stoppingToken))
                    {
                        await Task.Delay(200, stoppingToken);
                    }
                }
                else
                {
                    await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken);
                }

                // Re-publicar com tentativa incrementada e trace context preservado
                var retryProps = new BasicProperties
                {
                    ContentType = "application/json",
                    DeliveryMode = DeliveryModes.Persistent,
                    MessageId = ea.BasicProperties.MessageId ?? orderCreated.EventId.ToString(),
                    CorrelationId = ea.BasicProperties.CorrelationId ?? orderCreated.OrderId.ToString(),
                    Headers = new Dictionary<string, object?>()
                };

                if (ea.BasicProperties.Headers != null)
                {
                    foreach (var kvp in ea.BasicProperties.Headers)
                        retryProps.Headers[kvp.Key] = kvp.Value;
                }

                retryProps.Headers["x-attempt-count"] = Encoding.UTF8.GetBytes(nextAttempt.ToString());

                // Manter contexto de rastreio W3C original
                var currentContext = activity?.Context ?? Activity.Current?.Context ?? default;
                if (currentContext != default)
                {
                    var propagationContext = new PropagationContext(currentContext, Baggage.Current);
                    Propagators.DefaultTextMapPropagator.Inject(
                        propagationContext,
                        retryProps.Headers,
                        (headers, key, val) => headers[key] = Encoding.UTF8.GetBytes(val));
                }

                await channel.BasicPublishAsync(
                    exchange: ExchangeName,
                    routingKey: RoutingKey,
                    mandatory: false,
                    basicProperties: retryProps,
                    body: ea.Body,
                    cancellationToken: stoppingToken
                );

                // ACK da mensagem antiga para evitar loop duplicado
                await channel.BasicAckAsync(ea.DeliveryTag, multiple: false);
            }
            else
            {
                // Falha permanente: destino observável (DLQ)
                _logger.LogError(
                    "[InventoryWorker] [FALHA PERMANENTE] Limite de {MaxRetries} tentativas excedido para o Pedido {OrderId}. Encaminhando para DLQ observável '{DlxExchange}'.",
                    MaxRetries, orderCreated.OrderId, DlxExchangeName);

                TelemetryConstants.RecordAttempt("permanent_failure", orderCreated.ProductId, attempt);

                try
                {
                    using var deadScope = _scopeFactory.CreateScope();
                    var deadDb = deadScope.ServiceProvider.GetRequiredService<AppDbContext>();
                    var deadOrder = await deadDb.Orders.FirstOrDefaultAsync(o => o.Id == orderCreated.OrderId, stoppingToken);
                    if (deadOrder is not null)
                    {
                        deadOrder.MarkAsFailed($"Falha permanente no worker após {MaxRetries} tentativas: {ex.Message}");
                        await deadDb.SaveChangesAsync(stoppingToken);
                    }
                }
                catch { }

                // Publicar diretamente na DLQ para inspeção
                var dlqProps = new BasicProperties
                {
                    ContentType = "application/json",
                    DeliveryMode = DeliveryModes.Persistent,
                    MessageId = ea.BasicProperties.MessageId,
                    CorrelationId = ea.BasicProperties.CorrelationId,
                    Headers = ea.BasicProperties.Headers != null ? new Dictionary<string, object?>(ea.BasicProperties.Headers) : new Dictionary<string, object?>()
                };
                dlqProps.Headers["x-death-reason"] = Encoding.UTF8.GetBytes(ex.Message);
                dlqProps.Headers["x-death-attempts"] = Encoding.UTF8.GetBytes(attempt.ToString());

                await channel.BasicPublishAsync(
                    exchange: DlxExchangeName,
                    routingKey: DlqRoutingKey,
                    mandatory: false,
                    basicProperties: dlqProps,
                    body: ea.Body,
                    cancellationToken: stoppingToken
                );

                await channel.BasicAckAsync(ea.DeliveryTag, multiple: false);
            }
        }
    }
}
