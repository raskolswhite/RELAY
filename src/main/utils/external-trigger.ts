export interface ExternalRuleRequest {
  kind: 'name' | 'id'
  value: string
}

/** Parse `Relay.exe run <rule name|--id UUID>` and `relay://run/<rule name>` invocations. */
export function parseExternalRuleRequest(args: string[]): ExternalRuleRequest | null {
  for (const arg of args) {
    if (!/^relay:\/\//i.test(arg)) continue
    try {
      const url = new URL(arg)
      if (url.protocol.toLowerCase() !== 'relay:' || url.hostname.toLowerCase() !== 'run') continue
      const id = url.searchParams.get('id')
      if (id?.trim()) return { kind: 'id', value: id.trim() }
      const name = url.searchParams.get('rule') ?? decodeURIComponent(url.pathname.replace(/^\//, ''))
      return name.trim() ? { kind: 'name', value: name.trim() } : null
    } catch {
      return null
    }
  }

  const runIndex = args.findIndex((arg) => arg.toLowerCase() === 'run')
  if (runIndex < 0) return null
  const requestArgs = args.slice(runIndex + 1)
  if (requestArgs[0]?.toLowerCase() === '--id') {
    const id = requestArgs[1]?.trim()
    return id ? { kind: 'id', value: id } : null
  }
  const name = requestArgs.join(' ').trim()
  return name ? { kind: 'name', value: name } : null
}
