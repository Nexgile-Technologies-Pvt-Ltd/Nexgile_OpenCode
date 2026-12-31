/** What the calls to a chat program need of the program around them: whoever uses the package gives its own `fetch`, which knows the proxy. */

export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/** Opens a line to an address with "wss:", by the same way as every call. */
export type OpenSocket = (address: string) => WebSocket

/** What a service asks to wait, from `Retry-After` in seconds or as a date, or null. */
export function retryAfterOf(headers: Headers, now: Date): number | null {
  const inMs = headers.get('retry-after-ms')
  if (inMs !== null && /^\d+(\.\d+)?$/.test(inMs.trim())) return Math.ceil(Number(inMs))
  const value = headers.get('retry-after')?.trim()
  if (!value) return null
  if (/^\d+(\.\d+)?$/.test(value)) return Math.ceil(Number(value) * 1000)
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : Math.max(0, time - now.getTime())
}
