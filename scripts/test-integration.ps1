$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$root = Split-Path $PSScriptRoot -Parent
$project = 'pedidos-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$env:DEMO_PORT_1433 = '11433'
$env:DEMO_PORT_5672 = '15673'
$env:DEMO_PORT_15672 = '15674'
$env:ConnectionStrings__DefaultConnection = 'Server=127.0.0.1,11433;Database=OrderOrchestratorDb;User Id=sa;Password=SqlStrongPassw0rd!;TrustServerCertificate=True;'
$env:RabbitMQ__Port = $env:DEMO_PORT_5672
$env:ASPNETCORE_URLS = 'http://localhost:15000'
$env:Logging__LogLevel__Microsoft = 'Warning'
$baseUrl = $env:ASPNETCORE_URLS
$jobs = @()

function Wait-For([scriptblock]$Condition, [string]$Description, [int]$Seconds = 45) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    do {
        if (& $Condition) { return }
        Start-Sleep -Milliseconds 200
    } while ((Get-Date) -lt $deadline)
    throw "Tempo esgotado: $Description"
}

function Invoke-Sql([string]$Query) {
    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Query))
    docker compose -p $project exec -T sqlserver bash -c 'printf %s $1 | base64 -d | exec /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P $MSSQL_SA_PASSWORD -d OrderOrchestratorDb -b -h -1 -W' sqlcmd $b64
}

Push-Location $root
try {
    dotnet build OrderOrchestrator.sln --nologo
    docker compose -p $project up -d sqlserver rabbitmq
    foreach ($service in 'Api', 'Worker', 'Worker') {
        $jobs += Start-Job -ArgumentList $root,$service -ScriptBlock {
            param($root,$service)
            Set-Location $root
            dotnet run --project "src/OrderOrchestrator.$service" --no-build --no-launch-profile
        }
    }
    $auth = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes('guest:guest'))
    Wait-For {
        try {
            $queue = Invoke-RestMethod "http://localhost:15674/api/queues/%2F/inventory-queue" -Headers @{Authorization="Basic $auth"} -TimeoutSec 3
            $queue.consumers -eq 2 -and (Invoke-RestMethod "$baseUrl/demo/status" -TimeoutSec 3).productId
        } catch { $false }
    } 'API, SQL Server e dois consumidores RabbitMQ' 150

    & "$PSScriptRoot/run-full-demonstration.ps1" -BaseUrl $baseUrl
    & "$PSScriptRoot/run-full-demonstration.ps1" -BaseUrl $baseUrl
    try {
        & "$PSScriptRoot/run-full-demonstration.ps1" -BaseUrl $baseUrl -ExpectedBalance 6
        throw 'O controle negativo deveria falhar.'
    } catch {
        if ($_.Exception.Message -ne 'Saldo esperado: 6; obtido: 7') { throw }
    }
    Write-Host 'Controle negativo rejeitado corretamente.'

    Invoke-RestMethod -Method Post "$baseUrl/demo/reset-scenario" -TimeoutSec 5 | Out-Null
    $eventId = [guid]::NewGuid()
    $orderId = [guid]::NewGuid()
    # Hold the inventory row so both real consumer transactions have to overlap.
    $lockQueryB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("BEGIN TRAN; UPDATE Inventories SET AvailableQuantity=10 WHERE ProductId='PROD-001'; WAITFOR DELAY '00:00:15'; ROLLBACK;"))
    $jobs += Start-Job -ArgumentList $root,$project,$lockQueryB64 -ScriptBlock {
        param($root,$project,$lockQueryB64)
        Set-Location $root
        docker compose -p $project exec -T sqlserver bash -c 'printf %s $1 | base64 -d | exec /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P $MSSQL_SA_PASSWORD -d OrderOrchestratorDb -b' sqlcmd $lockQueryB64
    }
    Wait-For {
        [int]((Invoke-Sql "SET NOCOUNT ON; SELECT COUNT(*) FROM sys.dm_exec_requests WHERE database_id=DB_ID() AND wait_type='WAITFOR';") -join '').Trim() -eq 1
    } 'bloqueio SQL do teste' 10

    $url = "$baseUrl/demo/publish-duplicate-event?eventId=$eventId&orderId=$orderId&productId=PROD-001&quantity=3"
    1..2 | ForEach-Object { Invoke-RestMethod -Method Post $url -TimeoutSec 5 | Out-Null }
    Wait-For {
        [int]((Invoke-Sql "SET NOCOUNT ON; SELECT COUNT(*) FROM sys.dm_exec_requests WHERE database_id=DB_ID() AND blocking_session_id > 0;") -join '').Trim() -eq 2
    } 'duas transacoes de consumidores bloqueadas no SQL Server' 8
    Wait-For {
        (Invoke-RestMethod "$baseUrl/demo/status" -TimeoutSec 5).simulationState.lastFaultTriggered -eq "Duplicata recebida: $eventId; reentrega: False"
    } 'duplicata confirmada'
    $result = (Invoke-Sql "SET NOCOUNT ON; SELECT CONCAT(AvailableQuantity, ':', (SELECT COUNT(*) FROM ProcessedEvents WHERE EventId='$eventId' AND OrderId='$orderId')) FROM Inventories WHERE ProductId='PROD-001';") -join ''
    if ($result.Trim() -ne '7:1') { throw "Esperado saldo 7 e um registro. Obtido $result" }
    Write-Host 'Concorrencia confirmada: duas transacoes sobrepostas, saldo 7 e um registro SQL.'
} catch {
    $jobs | Receive-Job -ErrorAction Continue
    throw
} finally {
    $jobs | Remove-Job -Force
    docker compose -p $project down -v
    Pop-Location
}

