# Pedidos e Baixa de Estoque

Projeto de estudo em .NET, SQL Server, RabbitMQ e Angular. Uma API registra pedidos e um worker atualiza o estoque em segundo plano. A demonstração usa dados fictícios e verifica a sequência **10 → 7 → 7**: falha temporária, processamento e recebimento de um evento duplicado.

O mesmo identificador de pedido aparece na resposta da API e pode ser consultado no painel. A chave do evento processado é gravada na mesma transação que a baixa, para impedir que a mesma mensagem desconte o estoque duas vezes. A confirmação da mensagem ocorre após o commit.

![Painel com estoque e pedidos fictícios processados](docs/screenshots/pedidos-estoque.jpg)

[Ver captura durante a falha transitória (saldo mantido em 10)](docs/screenshots/pedidos-falha-transitoria.jpg).

```mermaid
sequenceDiagram
    participant Cliente
    participant API
    participant SQL as SQL Server
    participant Fila as RabbitMQ
    participant Worker
    Cliente->>API: Criar pedido
    API->>SQL: Gravar pedido
    API->>Fila: Publicar evento
    API-->>Cliente: Identificadores do pedido e evento
    Fila->>Worker: Entregar evento
    Worker->>SQL: Baixar estoque e registrar evento na mesma transação
    Worker->>Fila: Confirmar entrega após commit
    Fila->>Worker: Entregar duplicata
    Worker->>SQL: Consultar evento processado
    Worker->>Fila: Confirmar sem nova baixa
```

## Execução local

Requisitos: Docker com suporte a contêineres Linux, SDK .NET 10, Node.js compatível com Angular 22 e PowerShell. A solução oficial para build é `OrderOrchestrator.sln`.

```powershell
docker compose up -d
dotnet run --project src/OrderOrchestrator.Api --launch-profile http
```

Em outros terminais:

```powershell
dotnet run --project src/OrderOrchestrator.Worker
```

```powershell
cd src/OrderOrchestrator.Web
npm ci
npm start
```

Abra o painel em [localhost:4200](http://localhost:4200) e a API em [localhost:5000/swagger](http://localhost:5000/swagger). O Jaeger é opcional: `docker compose --profile observability up -d`.

## Demonstração verificável

Com API e worker ativos, em um ambiente **descartável e isolado**, execute:

```powershell
./scripts/run-full-demonstration.ps1
```

O roteiro redefine o estoque de `PROD-001` para 10, cria um pedido de 3 unidades, aguarda a falha registrada e verifica o saldo. Depois espera o processamento, publica novamente o mesmo evento e aguarda a confirmação da duplicata pelo worker. Cada verificação possui prazo e encerra com erro quando não é atendida. A redefinição altera o estoque existente; o roteiro não esvazia a fila nem apaga pedidos anteriores. Não execute com outros pedidos em andamento ou dados que deseja preservar.

Para verificar que um resultado incorreto é rejeitado:

```powershell
./scripts/run-full-demonstration.ps1 -ExpectedBalance 6
```

## Limites do projeto

Este é um laboratório, não uma solução pronta para produção. A gravação do pedido e a publicação do evento são operações separadas: uma falha entre elas pode deixar um pedido sem evento. Não há outbox transacional. O roteiro demonstra a reentrega por republicação; não comprova uma queda real de processo. Os endpoints de simulação e as credenciais do Compose são apenas para ambiente local. O registro de duplicata no estado de simulação serve ao roteiro e representa somente a última ocorrência observada.
