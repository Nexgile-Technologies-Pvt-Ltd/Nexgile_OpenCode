import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** What a path of the other site answers: its page, or a file with its type. */
export type OtherAnswer = string | { type: string; body: Buffer | string }

/** A site of somebody else on this machine: every path answers `html`, with `headers`. */
export async function otherSite(html: (path: string) => OtherAnswer, headers: Record<string, string> | ((path: string) => Record<string, string>) = {}): Promise<{ origin: string; server: Server }> {
  const server = createServer((request, response) => {
    const path = request.url ?? '/'
    const answer = html(path)
    const { type, body } = typeof answer === 'string' ? { type: 'text/html; charset=utf-8', body: answer } : answer
    response.writeHead(200, { 'content-type': type, ...(typeof headers === 'function' ? headers(path) : headers) })
    response.end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { origin: `http://localhost:${(server.address() as AddressInfo).port}`, server }
}
