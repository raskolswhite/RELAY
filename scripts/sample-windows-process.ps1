param(
  [Parameter(Mandatory = $true)][string]$ExecutablePath,
  [Parameter(Mandatory = $true)][string]$OutputPath,
  [Parameter(Mandatory = $true)][int]$DurationSeconds,
  [Parameter(Mandatory = $true)][int]$IntervalSeconds
)

$ErrorActionPreference = 'Stop'
$resolvedExecutable = (Resolve-Path -LiteralPath $ExecutablePath).Path
$resolvedOutput = [System.IO.Path]::GetFullPath($OutputPath)
$logicalProcessorCount = [Math]::Max(1, [int]$env:NUMBER_OF_PROCESSORS)
$imageName = [System.IO.Path]::GetFileNameWithoutExtension($resolvedExecutable)
$clock = [System.Diagnostics.Stopwatch]::StartNew()
$previousElapsed = 0.0
$previousCpuByProcess = @{}
$cpuSecondsMeasured = 0.0
$weightedCpuPercent = 0.0
$maximumCpuPercent = 0.0
$workingSetTotal = 0.0
$maximumWorkingSet = 0.0
$sampleCount = 0
$rows = [System.Collections.Generic.List[object]]::new()
$startedAt = Get-Date

while ($clock.Elapsed.TotalSeconds -lt $DurationSeconds) {
  $remainingMilliseconds = [Math]::Max(1, [int](($IntervalSeconds - ($clock.Elapsed.TotalSeconds - $previousElapsed)) * 1000))
  Start-Sleep -Milliseconds $remainingMilliseconds

  $processes = @(Get-Process -Name $imageName -ErrorAction SilentlyContinue | Where-Object {
    try { $_.Path -eq $resolvedExecutable } catch { $false }
  })
  if ($processes.Count -eq 0) {
    throw "No process for $resolvedExecutable remained during the idle sample."
  }

  $elapsed = $clock.Elapsed.TotalSeconds
  $sampleElapsed = $elapsed - $previousElapsed
  $sampleCpuSeconds = 0.0
  $nextCpuByProcess = @{}
  foreach ($process in $processes) {
    $currentCpu = [double]$process.CPU
    $nextCpuByProcess[[string]$process.Id] = $currentCpu
    $key = [string]$process.Id
    if ($previousCpuByProcess.ContainsKey($key)) {
      $sampleCpuSeconds += [Math]::Max(0.0, $currentCpu - [double]$previousCpuByProcess[$key])
    } else {
      $sampleCpuSeconds += [Math]::Max(0.0, $currentCpu)
    }
  }
  $previousCpuByProcess = $nextCpuByProcess

  $cpuPercent = ($sampleCpuSeconds / ($sampleElapsed * $logicalProcessorCount)) * 100.0
  $workingSetMb = (($processes | Measure-Object -Property WorkingSet64 -Sum).Sum / 1MB)
  $sampleCount += 1
  $cpuSecondsMeasured += $sampleCpuSeconds
  $weightedCpuPercent += $cpuPercent * $sampleElapsed
  $maximumCpuPercent = [Math]::Max($maximumCpuPercent, $cpuPercent)
  $workingSetTotal += $workingSetMb
  $maximumWorkingSet = [Math]::Max($maximumWorkingSet, $workingSetMb)
  $rows.Add([pscustomobject]@{
    Sample = $sampleCount
    Timestamp = (Get-Date).ToString('o')
    ElapsedSeconds = [Math]::Round($elapsed, 2)
    SampleSeconds = [Math]::Round($sampleElapsed, 2)
    ProcessCount = $processes.Count
    CpuSeconds = [Math]::Round($cpuSecondsMeasured, 3)
    CpuPercentOfLogicalHost = [Math]::Round($cpuPercent, 4)
    WorkingSetMB = [Math]::Round($workingSetMb, 2)
  })
  $previousElapsed = $elapsed
}

$clock.Stop()
$rows | Export-Csv -LiteralPath $resolvedOutput -NoTypeInformation -Encoding utf8
[pscustomobject]@{
  executable = $resolvedExecutable
  output = $resolvedOutput
  startedAt = $startedAt.ToString('o')
  endedAt = (Get-Date).ToString('o')
  durationSeconds = [Math]::Round($clock.Elapsed.TotalSeconds, 2)
  sampleCount = $sampleCount
  logicalProcessorCount = $logicalProcessorCount
  averageCpuPercentOfLogicalHost = [Math]::Round(($weightedCpuPercent / $clock.Elapsed.TotalSeconds), 4)
  maximumSampleCpuPercentOfLogicalHost = [Math]::Round($maximumCpuPercent, 4)
  averageWorkingSetMB = [Math]::Round(($workingSetTotal / [Math]::Max(1, $sampleCount)), 2)
  maximumWorkingSetMB = [Math]::Round($maximumWorkingSet, 2)
  finalProcessCount = $processes.Count
} | ConvertTo-Json -Compress
