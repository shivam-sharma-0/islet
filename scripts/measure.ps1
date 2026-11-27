param([int]$Seconds = 30, [string]$Label = "idle")

$names = @("Islet", "IsletHelper")
$cores = [Environment]::ProcessorCount

function Snapshot {
    Get-Process -Name $names -ErrorAction SilentlyContinue | ForEach-Object {
        [pscustomobject]@{ Id = $_.Id; Name = $_.ProcessName; Cpu = $_.TotalProcessorTime.TotalMilliseconds; Private = $_.PrivateMemorySize64 }
    }
}

$start = Snapshot
Start-Sleep -Seconds $Seconds
$end = Snapshot

$rows = foreach ($process in $end) {
    $before = $start | Where-Object Id -eq $process.Id
    $cpuMs = if ($before) { $process.Cpu - $before.Cpu } else { 0 }
    $type = (Get-CimInstance Win32_Process -Filter "ProcessId=$($process.Id)").CommandLine -replace '.*--type=([a-z-]+).*', '$1'
    if ($type -notmatch '^[a-z-]+$' -or $type.Length -gt 20) { $type = if ($process.Name -eq "IsletHelper") { "helper" } else { "main" } }
    [pscustomobject]@{
        Process = "$($process.Name) ($type)"
        "Private MB" = [math]::Round($process.Private / 1MB, 1)
        "CPU %" = [math]::Round($cpuMs / ($Seconds * 1000 * $cores) * 100, 2)
    }
}

$rows | Sort-Object "Private MB" -Descending | Format-Table -AutoSize | Out-String -Width 120
"[$Label] total private: {0} MB | total CPU: {1} % of all cores over {2}s" -f [math]::Round(($rows | Measure-Object "Private MB" -Sum).Sum, 1), [math]::Round(($rows | Measure-Object "CPU %" -Sum).Sum, 2), $Seconds
