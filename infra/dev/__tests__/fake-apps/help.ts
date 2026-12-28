/** What the tests of the made-up outside services share (BAS-3, #1982): a call, and an app of this machine that gets their messages. */
import { createHash, randomBytes } from 'node:crypto'

export interface Got { status: number; headers: Headers; body: any; text: string; bytes: Uint8Array }

export async function ask(url: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}): Promise<Got> {
  const raw = body === undefined || typeof body === 'string' || body instanceof Uint8Array || body instanceof URLSearchParams || body instanceof FormData
  const answer = await fetch(url, { method, headers: { ...(raw ? {} : { 'content-type': 'application/json' }), ...headers }, body: (raw ? body : JSON.stringify(body)) as string, redirect: 'manual' })
  const bytes = new Uint8Array(await answer.arrayBuffer())
  const text = new TextDecoder().decode(bytes)
  let parsed: unknown = text
  try {
    parsed = JSON.parse(text)
  } catch {
    /* not JSON: the text stays */
  }
  return { status: answer.status, headers: answer.headers, body: parsed, text, bytes }
}
export const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
export const basic = (user: string, password: string) => ({ authorization: `Basic ${Buffer.from(`${encodeURIComponent(user)}:${encodeURIComponent(password)}`).toString('base64')}` })
export const form = (fields: Record<string, string>) => new URLSearchParams(fields)

export interface Seen { method: string; path: string; headers: Headers; text: string; body: any }
/** An app of this machine. It answers 200 without a body until `answers` says something else. */
export interface TestApp {
  url: string
  seen: Seen[]
  answers: ((seen: Seen) => Response | Promise<Response>) | null
  stop(): void
}
export function startApp(): TestApp {
  const app: TestApp = { url: '', seen: [], answers: null, stop: () => void server.stop(true) }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const text = await request.text()
      let body: unknown = text
      try {
        body = JSON.parse(text)
      } catch {
        /* a form, or no body */
      }
      const seen: Seen = { method: request.method, path: new URL(request.url).pathname + new URL(request.url).search, headers: request.headers, text, body }
      app.seen.push(seen)
      return (await app.answers?.(seen)) ?? new Response(null, { status: 200 })
    },
  })
  app.url = `http://127.0.0.1:${server.port}`
  return app
}

export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}
/** The query of the address to which a sign-in page sends the browser. */
export const sentTo = (got: Got): URLSearchParams => new URL(got.headers.get('location')!).searchParams

export async function until(holds: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 5000
  while (!holds()) {
    if (Date.now() > end) throw new Error(`it never came: ${what}`)
    await Bun.sleep(5)
  }
}

/** Text of 40,000 characters (UTF-16 units) with emoji, a joined emoji, right-to-left words, a combined letter and signs of HTML. */
export const LONG_TEXT = (() => {
  const piece = 'Invoice №4711 <paid> & done 🧾👩🏽‍💻 שלום עולם مرحبا بالعالم e\u0301 naïve 你好 \n'
  return piece.repeat(Math.ceil(40_000 / piece.length)).slice(0, 39_990).replace(/[\uD800-\uDBFF]$/, '.').padEnd(40_000, '.')
})()

/** What is wrong, the call, the status and words that stand in the answer. */
export type Wrong = readonly [what: string, call: () => Promise<Got>, status: number, says: string]
/** Goes through a table of calls that have to be refused, and gives the ones that were answered in another way: the test expects none. */
export async function notRefused(rows: readonly Wrong[]): Promise<string[]> {
  const out: string[] = []
  for (const [what, call, status, says] of rows) {
    const got = await call()
    if (got.status !== status || !got.text.replaceAll('\\"', '"').includes(says)) out.push(`${what}: ${got.status} ${got.text.replaceAll(/\s+/g, ' ').slice(0, 300)}`)
  }
  return out
}
