param(
    [string]$BaseUrl = 'http://localhost:5000',
    [int]$ExpectedBalance = 7,
    [int]$TimeoutSeconds = 30
)
$ErrorActionPreference = 'Stop'

function Wait-For([scriptblock]$Condition, [string]$Description) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        if (& $Condition) { return }
        Start-Sleep -Milliseconds 200
    } while ((Get-Date) -lt $deadline)
    throw "Tempo esgotado: $Description"
}
function Get-Status { Invoke-RestMethod "$BaseUrl/demo/status" -TimeoutSec 5 }
function Assert-Balance([int]$Expected) {
    $actual = (Get-Status).currentBalance
    if ($actual -ne $Expected) { throw "Saldo esperado: $Expected; obtido: $actual" }
}

# Use somente banco e fila descartáveis, sem outras mensagens em processamento.
Invoke-RestMethod -Method Post -Uri "$BaseUrl/demo/reset-scenario" -TimeoutSec 5 | Out-Null
Assert-Balance 10
Invoke-RestMethod -Method Post -Uri "$BaseUrl/demo/faults/post-commit-crash?enable=true" -TimeoutSec 5 | Out-Null
Invoke-RestMethod -Method Post -Uri "$BaseUrl/demo/faults/transient-db?enable=true" -TimeoutSec 5 | Out-Null
try {
    $body = @{ customerName = 'Distribuidora Horizonte'; productId = 'PROD-001'; quantity = 3; totalAmount = 750 } | ConvertTo-Json
    $order = Invoke-RestMethod -Method Post -Uri "$BaseUrl/orders" -Body $body -TimeoutSec 5 -ContentType 'application/json'
    if (-not $order.orderId -or -not $order.eventId) { throw 'Resposta sem identificadores do pedido e evento.' }
    Write-Host "Pedido: $($order.orderId) | Evento: $($order.eventId)"

    Wait-For { $o = Invoke-RestMethod "$BaseUrl/orders/$($order.orderId)" -TimeoutSec 5; $o.processingAttempts -ge 1 -and $o.lastProcessingError } 'falha transitória registrada'
    Assert-Balance 10
    Write-Host 'Falha transitória observada: saldo 10.'
} finally {
    Invoke-RestMethod -Method Post -Uri "$BaseUrl/demo/faults/transient-db?enable=false" -TimeoutSec 5 | Out-Null
}
Wait-For { $s = Get-Status; @($s.recentProcessedEvents | Where-Object { $_.eventId -eq $order.eventId }).Count -eq 1 } 'processamento do evento'
if ($ExpectedBalance -eq 7) { Assert-Balance 7; Write-Host "Processamento concluido: saldo 7." }
Wait-For { (Get-Status).simulationState.lastFaultTriggered -eq "Duplicata recebida: $($order.eventId); reentrega: True" } 'reentrega pelo RabbitMQ depois do NACK'
Assert-Balance $ExpectedBalance
$o = Invoke-RestMethod "$BaseUrl/orders/$($order.orderId)" -TimeoutSec 5
if ($o.status -ne 2 -or $o.processingAttempts -ne 2) { throw "Pedido sem confirmação das duas tentativas." }
$status = Get-Status
if (@($status.recentProcessedEvents | Where-Object { $_.eventId -eq $order.eventId }).Count -ne 1) { throw 'Evento processado não encontrado uma única vez.' }
Write-Host "Reentrega observada: saldo $ExpectedBalance; um registro de processamento."
