param(
  [Parameter(Mandatory = $true)]
  [string]$RequestBase64,
  [string]$ResultPath = ''
)

$ErrorActionPreference = 'Stop'

function ConvertTo-WindowsArgument([string]$Value) {
  $escaped = $Value -replace '(\\*)"', '$1$1\"'
  $escaped = $escaped -replace '(\\+)$', '$1$1'
  return '"' + $escaped + '"'
}

function Write-RelayResult([object]$Result) {
  if (-not $ResultPath) { return }
  $json = ConvertTo-Json -InputObject $Result -Compress
  [IO.File]::WriteAllText($ResultPath, $json, [Text.UTF8Encoding]::new($false))
}

function Limit-Output([string]$Text, [int]$MaxBytes = 65536) {
  $bytes = [Text.Encoding]::UTF8.GetBytes($Text)
  if ($bytes.Length -le $MaxBytes) { return $Text }
  return [Text.Encoding]::UTF8.GetString($bytes, $bytes.Length - $MaxBytes, $MaxBytes)
}

function Start-RelayProcess([string]$Executable, [string[]]$Arguments, [string]$WindowMode, [string]$WorkingDirectory = '', [hashtable]$Environment = @{}, [bool]$CaptureOutput = $false) {
  $resolved = (Resolve-Path -LiteralPath $Executable -ErrorAction Stop).Path
  if ([IO.Path]::GetExtension($resolved) -ine '.exe') { throw 'Only executable files are allowed.' }
  $quoted = @($Arguments | ForEach-Object { ConvertTo-WindowsArgument ([string]$_) })
  $info = New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName = $resolved
  $info.Arguments = [string]::Join(' ', $quoted)
  $info.UseShellExecute = $false
  $info.RedirectStandardOutput = $CaptureOutput
  $info.RedirectStandardError = $CaptureOutput
  $info.CreateNoWindow = ($WindowMode -eq 'hidden')
  $info.WindowStyle = [System.Diagnostics.ProcessWindowStyle]$WindowMode
  if ($WorkingDirectory) {
    if (-not (Test-Path -LiteralPath $WorkingDirectory -PathType Container)) { throw 'The selected working folder does not exist.' }
    $info.WorkingDirectory = (Resolve-Path -LiteralPath $WorkingDirectory -ErrorAction Stop).Path
  }
  foreach ($key in $Environment.Keys) { $info.EnvironmentVariables[[string]$key] = [string]$Environment[$key] }
  $process = [System.Diagnostics.Process]::Start($info)
  if ($null -eq $process) { throw 'Windows could not start the requested process.' }
  return $process
}

function Stop-RelayProcess([string]$Name, [bool]$Force) {
  if ($Name -notmatch '^[A-Za-z0-9 ._()\-]+\.exe$') { throw 'Invalid process name.' }
  $protected = @('explorer.exe','relay.exe','system','registry','smss.exe','csrss.exe','wininit.exe','winlogon.exe','services.exe','lsass.exe','svchost.exe','dwm.exe','msmpeng.exe','securityhealthservice.exe','sense.exe')
  if ($protected -contains $Name.ToLowerInvariant()) { throw 'This is a protected process.' }
  $processes = @(Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($Name)) -ErrorAction SilentlyContinue)
  if ($processes.Count -eq 0) { return }
  foreach ($process in $processes) {
    $processPath = $null
    try { $processPath = $process.Path } catch { }
    $system32 = [IO.Path]::GetFullPath((Join-Path $env:WINDIR 'System32')).TrimEnd('\') + '\'
    if ($processPath -and $processPath.StartsWith($system32, [System.StringComparison]::OrdinalIgnoreCase)) {
      throw 'System32 processes are protected.'
    }
    if ($process.CloseMainWindow()) { [void]$process.WaitForExit(10000) }
    if (-not $process.HasExited) {
      if (-not $Force) { throw "${Name} did not close gracefully." }
      $taskkill = Join-Path $env:WINDIR 'System32\taskkill.exe'
      $killer = Start-Process -FilePath $taskkill -ArgumentList @('/PID', [string]$process.Id, '/T', '/F') -Wait -PassThru -WindowStyle Hidden
      if ($killer.ExitCode -ne 0) { throw "Windows could not close ${Name}." }
    }
  }
}

try {
  $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($RequestBase64))
  $request = $json | ConvertFrom-Json
  switch ($request.operation) {
    'startApp' {
      [void](Start-RelayProcess ([string]$request.exePath) @($request.args) ([string]$request.windowMode))
      exit 0
    }
    'runCommand' {
      $process = Start-RelayProcess ([string]$request.exePath) @($request.args) ([string]$request.windowMode) ([string]$request.workingDirectory) ([hashtable]$request.environment) $true
      $stdoutTask = $process.StandardOutput.ReadToEndAsync()
      $stderrTask = $process.StandardError.ReadToEndAsync()
      $completed = $process.WaitForExit([int]$request.timeoutMs)
      if (-not $completed) {
        $taskkill = Join-Path $env:WINDIR 'System32\taskkill.exe'
        [void](Start-Process -FilePath $taskkill -ArgumentList @('/PID', [string]$process.Id, '/T', '/F') -Wait -PassThru -WindowStyle Hidden)
      }
      $process.WaitForExit()
      $output = $stdoutTask.GetAwaiter().GetResult() + $stderrTask.GetAwaiter().GetResult()
      $exitCode = if ($completed) { [int]$process.ExitCode } else { $null }
      $errorText = if (-not $completed) { 'The elevated command timed out and its process tree was stopped.' } elseif ($exitCode -ne 0) { "The elevated command returned exit code $exitCode." } else { '' }
      Write-RelayResult @{ exitCode = $exitCode; timedOut = -not $completed; output = (Limit-Output $output); error = $errorText }
      if (-not $completed -or $exitCode -ne 0) { exit 1 }
      exit 0
    }
    'closeProcess' {
      Stop-RelayProcess ([string]$request.exeName) ([bool]$request.force)
      exit 0
    }
    'startService' {
      if ([string]$request.serviceName -notmatch '^[A-Za-z0-9_.-]+$') { throw 'Invalid service name.' }
      Start-Service -Name ([string]$request.serviceName)
      exit 0
    }
    'stopService' {
      if ([string]$request.serviceName -notmatch '^[A-Za-z0-9_.-]+$') { throw 'Invalid service name.' }
      Stop-Service -Name ([string]$request.serviceName) -Force
      exit 0
    }
    'setPowerPlan' {
      if ([string]$request.guid -notmatch '^\{?[0-9a-fA-F-]{36}\}?$') { throw 'Invalid power plan id.' }
      $powercfg = Join-Path $env:WINDIR 'System32\powercfg.exe'
      $command = Start-Process -FilePath $powercfg -ArgumentList @('/setactive', [string]$request.guid) -Wait -PassThru -WindowStyle Hidden
      if ($command.ExitCode -ne 0) { throw 'Windows could not apply the power plan.' }
      exit 0
    }
    'setWifi' {
      if ([string]$request.adapterName -notmatch '^[^\r\n\0]{1,256}$') { throw 'Invalid Wi-Fi adapter name.' }
      $adapter = Get-NetAdapter -Name ([string]$request.adapterName) -ErrorAction Stop
      if ([bool]$request.enabled) { Enable-NetAdapter -Name $adapter.Name -Confirm:$false -ErrorAction Stop }
      else { Disable-NetAdapter -Name $adapter.Name -Confirm:$false -ErrorAction Stop }
      exit 0
    }
    'setBluetooth' {
      if ([string]$request.instanceId -notmatch '^[^\r\n\0]{1,1024}$') { throw 'Invalid Bluetooth radio id.' }
      $device = Get-PnpDevice -InstanceId ([string]$request.instanceId) -ErrorAction Stop
      if ([bool]$request.enabled) { Enable-PnpDevice -InstanceId $device.InstanceId -Confirm:$false -ErrorAction Stop }
      else { Disable-PnpDevice -InstanceId $device.InstanceId -Confirm:$false -ErrorAction Stop }
      exit 0
    }
    default { throw 'The operation is not on Relay’s administrator allow-list.' }
  }
} catch {
  if ($request -and $request.operation -eq 'runCommand') {
    try { Write-RelayResult @{ exitCode = $null; timedOut = $false; output = ''; error = $_.Exception.Message } } catch { }
  }
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
