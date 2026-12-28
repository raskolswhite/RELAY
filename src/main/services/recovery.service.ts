import os from 'node:os'
import path from 'node:path'

let cachedBootId: string | null = null

/** A coarse, OS-uptime-derived identifier that remains stable across app restarts. */
export function currentBootId(now = Date.now(), uptimeSeconds = os.uptime()): string {
  if (!cachedBootId) cachedBootId = String(Math.round((now - uptimeSeconds * 1000) / (10 * 60 * 1000)))
  return cachedBootId
}

export function processArguments(commandLine: string | null | undefined, executablePath: string | null): string[] {
  if (!commandLine || !executablePath) return []
  const argv = splitCommandLine(commandLine)
  if (argv.length < 2 || path.basename(argv[0]).toLowerCase() !== path.basename(executablePath).toLowerCase()) return []
  return argv.slice(1)
}

/** Windows command line tokenizer that keeps whitespace inside quoted arguments. */
function splitCommandLine(commandLine: string): string[] {
  const args: string[] = []
  let value = ''
  let quoted = false
  let started = false
  for (let i = 0; i < commandLine.length;) {
    if (commandLine[i] === '\\') {
      let slashes = 0
      while (commandLine[i + slashes] === '\\') slashes++
      if (commandLine[i + slashes] === '"') {
        value += '\\'.repeat(Math.floor(slashes / 2))
        if (slashes % 2) value += '"'
        else quoted = !quoted
        started = true
        i += slashes + 1
      } else {
        value += '\\'.repeat(slashes)
        started = true
        i += slashes
      }
    } else if (commandLine[i] === '"') {
      quoted = !quoted
      started = true
      i++
    } else if (/\s/.test(commandLine[i]) && !quoted) {
      if (started) {
        args.push(value)
        value = ''
        started = false
      }
      i++
    } else {
      value += commandLine[i]
      started = true
      i++
    }
  }
  if (started) args.push(value)
  return args
}

