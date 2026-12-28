/**
 * Compatibility parser for command actions saved before arguments became an
 * argv list. New actions never join argv into a command string.
 */
export function splitLegacyArgumentString(input: string): string[] {
  const result: string[] = []
  let value = ''
  let quoted = false
  let started = false
  for (let i = 0; i < input.length;) {
    if (input[i] === '\\') {
      let slashes = 0
      while (input[i + slashes] === '\\') slashes++
      const next = input[i + slashes]
      if (next === '"') {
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
    } else if (input[i] === '"') {
      quoted = !quoted
      started = true
      i++
    } else if (/\s/.test(input[i]) && !quoted) {
      if (started) {
        result.push(value)
        value = ''
        started = false
      }
      i++
    } else {
      value += input[i]
      started = true
      i++
    }
  }
  if (started) result.push(value)
  return result
}
