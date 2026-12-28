/** Relay webhooks use HTTPS, with clear-text HTTP reserved for loopback testing. */
export function parseWebhookEndpoint(raw: string): URL | null {
  let url: URL
  try { url = new URL(raw) } catch { return null }
  if (url.username || url.password) return null
  if (url.protocol === 'https:') return url
  if (url.protocol !== 'http:') return null
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1' ? url : null
}
