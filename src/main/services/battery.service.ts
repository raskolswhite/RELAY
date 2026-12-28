import { spawn } from 'node:child_process'
import type { BatteryDetails } from '../../shared/types/domain'

export interface BatterySnapshot {
  percent: number
  minutesRemaining: number | null
  pluggedIn: boolean
  charging: boolean
  minutesToFullCharge: number | null
}

export interface BatteryProvider {
  read(): Promise<BatterySnapshot | null> | BatterySnapshot | null
}

/** Windows power-status API provider. Unknown and no-battery readings are ignored. */
export class WindowsBatteryProvider implements BatteryProvider {
  async read(): Promise<BatterySnapshot | null> {
    if (process.platform !== 'win32') return null
    const powershell = String.raw`
Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
$ps = [System.Windows.Forms.SystemInformation]::PowerStatus
if ($null -eq $ps -or ($ps.BatteryChargeStatus -band [System.Windows.Forms.BatteryChargeStatus]::NoSystemBattery)) { [Console]::Out.Write('null'); exit 0 }

$bs = Get-CimInstance -Namespace root\wmi -ClassName BatteryStatus -ErrorAction SilentlyContinue | Select-Object -First 1
$fcc = (Get-CimInstance -Namespace root\wmi -ClassName BatteryFullChargedCapacity -ErrorAction SilentlyContinue | Select-Object -First 1).FullChargedCapacity

$percent = [int][Math]::Round($ps.BatteryLifePercent * 100)
if ($percent -lt 0 -or $percent -gt 100) { [Console]::Out.Write('null'); exit 0 }

$pluggedIn = ($ps.PowerLineStatus -eq [System.Windows.Forms.PowerLineStatus]::Online)
$chargingBit = ($ps.BatteryChargeStatus -band [System.Windows.Forms.BatteryChargeStatus]::Charging) -ne 0
$isCharging = if ($bs) { [bool]$bs.Charging -and [int]$bs.ChargeRate -gt 0 } else { $chargingBit -and $pluggedIn }

$minutesToFull = $null
if ($isCharging -and $bs -and [int]$bs.ChargeRate -gt 0 -and $fcc -gt [int]$bs.RemainingCapacity) {
  $minutesToFull = [int][Math]::Round((($fcc - $bs.RemainingCapacity) / $bs.ChargeRate) * 60)
}

$minutesRemaining = $null
if (-not $pluggedIn) {
  if ($ps.BatteryLifeRemaining -gt 0) {
    $minutesRemaining = [int][Math]::Floor($ps.BatteryLifeRemaining / 60)
  } elseif ($bs -and [int]$bs.DischargeRate -gt 0 -and [int]$bs.RemainingCapacity -gt 0) {
    $minutesRemaining = [int][Math]::Round(($bs.RemainingCapacity / $bs.DischargeRate) * 60)
  }
}

$result = [ordered]@{
  percent = $percent
  minutesRemaining = $minutesRemaining
  pluggedIn = $pluggedIn
  charging = [bool]$isCharging
  minutesToFull = $minutesToFull
}
ConvertTo-Json -InputObject $result -Compress
`
    const encoded = Buffer.from(powershell, 'utf16le').toString('base64')
    const output = await runPowerShell(encoded)
    if (output === null || output === 'null') return null
    try {
      const value = JSON.parse(output) as Partial<BatterySnapshot & { minutesToFull: number | null }>
      if (!Number.isInteger(value.percent) || value.percent! < 0 || value.percent! > 100 || typeof value.pluggedIn !== 'boolean') return null
      return {
        percent: value.percent!,
        minutesRemaining: Number.isInteger(value.minutesRemaining) && value.minutesRemaining! >= 0 ? value.minutesRemaining! : null,
        pluggedIn: value.pluggedIn,
        charging: Boolean(value.charging),
        minutesToFullCharge: Number.isInteger(value.minutesToFull) && value.minutesToFull! > 0 ? value.minutesToFull! : null
      }
    } catch {
      return null
    }
  }

  /** Detailed battery metadata is queried only when the dashboard disclosure is opened. */
  async readDetails(): Promise<BatteryDetails | null> {
    if (process.platform !== 'win32') return null
    const powershell = String.raw`
Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
$ps = [System.Windows.Forms.SystemInformation]::PowerStatus
if ($null -eq $ps -or ($ps.BatteryChargeStatus -band [System.Windows.Forms.BatteryChargeStatus]::NoSystemBattery)) { [Console]::Out.Write('null'); exit 0 }

$bs = Get-CimInstance -Namespace root\wmi -ClassName BatteryStatus -ErrorAction SilentlyContinue | Select-Object -First 1
$fcc = (Get-CimInstance -Namespace root\wmi -ClassName BatteryFullChargedCapacity -ErrorAction SilentlyContinue | Select-Object -First 1).FullChargedCapacity
$static = Get-CimInstance -Namespace root\wmi -Query 'SELECT DesignedCapacity FROM BatteryStaticData' -ErrorAction SilentlyContinue | Select-Object -First 1
$win32 = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1

$pluggedIn = ($ps.PowerLineStatus -eq [System.Windows.Forms.PowerLineStatus]::Online)
$chargingBit = ($ps.BatteryChargeStatus -band [System.Windows.Forms.BatteryChargeStatus]::Charging) -ne 0
$isCharging = if ($bs) { [bool]$bs.Charging -and [int]$bs.ChargeRate -gt 0 } else { $chargingBit -and $pluggedIn }
$percent = [int][Math]::Round($ps.BatteryLifePercent * 100)

$status = if ($isCharging) {
  'Charging'
} elseif ($pluggedIn -and $percent -ge 99) {
  'Fully charged'
} elseif ($pluggedIn) {
  'Plugged in, not charging'
} elseif ($bs -and $bs.Discharging) {
  'Discharging'
} else {
  'On battery'
}

$chemistry = switch ([int]$win32.Chemistry) {
  3 { 'Lead acid' }
  4 { 'Nickel cadmium' }
  5 { 'Nickel metal hydride' }
  6 { 'Lithium-ion' }
  7 { 'Zinc-air' }
  8 { 'Lithium polymer' }
  default { if ($win32.Chemistry) { [string]$win32.Chemistry } else { 'Lithium-ion' } }
}

$design = if ($static.DesignedCapacity -gt 0) { [long]$static.DesignedCapacity } elseif ($win32.DesignCapacity -gt 0) { [long]$win32.DesignCapacity } else { $null }
$full = if ($fcc -gt 0) { [long]$fcc } elseif ($win32.FullChargeCapacity -gt 0) { [long]$win32.FullChargeCapacity } else { $null }

$result = [ordered]@{
  status = $status
  chemistry = $chemistry
  designCapacityMwh = $design
  fullChargeCapacityMwh = $full
}
ConvertTo-Json -InputObject $result -Compress
`
    const encoded = Buffer.from(powershell, 'utf16le').toString('base64')
    const output = await runPowerShell(encoded)
    if (output === null || output === 'null') return null
    try {
      const value = JSON.parse(output) as Partial<BatteryDetails>
      return {
        status: typeof value.status === 'string' ? value.status : null,
        chemistry: typeof value.chemistry === 'string' ? value.chemistry : null,
        designCapacityMwh: Number.isFinite(value.designCapacityMwh) && value.designCapacityMwh! > 0 ? value.designCapacityMwh! : null,
        fullChargeCapacityMwh: Number.isFinite(value.fullChargeCapacityMwh) && value.fullChargeCapacityMwh! > 0 ? value.fullChargeCapacityMwh! : null
      }
    } catch {
      return null
    }
  }
}

function runPowerShell(encoded: string): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
      shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    })
    let output = ''
    let settled = false
    const finish = (value: string | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => { child.kill(); finish(null) }, 8_000)
    child.stdout?.on('data', (chunk: Buffer) => {
      if (output.length < 4096) output += chunk.toString('utf8').slice(0, 4096 - output.length)
    })
    child.once('error', () => finish(null))
    child.once('close', (code) => finish(code === 0 ? output.trim() : null))
  })
}

export const windowsBatteryProvider = new WindowsBatteryProvider()
