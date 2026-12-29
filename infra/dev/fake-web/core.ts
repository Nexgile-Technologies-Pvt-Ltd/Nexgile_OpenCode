/** What the parts of the made-up web share (CNX-10, #2018). It is made of plain requests and answers, so a test can use it without a port. */
export interface WebRequest {
  method: string
  /** In small letters, without a port. */
  host: string
  /** With what stands behind "?". */
  path: string
  headers: Readonly<Record<string, string>>
  body: string
}

export interface WebAnswer {
  status: number
  headers: Record<string, string>
  body: string | ReadableStream<Uint8Array>
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}): WebAnswer => ({ status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
export const html = (body: string, headers: Record<string, string> = {}, status = 200): WebAnswer => ({ status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers }, body })
export const moved = (to: string, status = 302, headers: Record<string, string> = {}): WebAnswer => ({ status, headers: { ...headers, location: to }, body: '' })
export const escaped = (text: string): string => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`)

/** What a search knows of a page. */
export interface Listed {
  address: string
  title: string
  text: string
  /** ISO 8601. */
  changed: string | null
  language: string
}
