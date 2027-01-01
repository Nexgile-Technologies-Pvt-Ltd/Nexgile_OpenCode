/** Sends something to a system of the customer. What went wrong has a code for the log, never the text of the other side. */
import { beginningOf } from '../http/beginning.ts'

export interface Target {
  url: string
  headers: Readonly<Record<string, string>>
  /** Certificates as PEM: who signed that of the receiver, and our own when the receiver asks for one. */
  tls: { ca?: string; cert?: string; key?: string }
}

export type Post = (url: string, init: BunFetchRequestInit) => Promise<Response>

export class NotSent extends Error {
  override readonly name = 'NotSent'
  constructor(
    /** Such as `timeout`, `certificate`, `handshake`, `connection`, `proxy`, `host_refused` or `http_503`. */
    readonly code: string,
    /** The receiver does not take this content, now or later. */
    readonly isRefused: boolean,
  ) {
    super(`The receiver did not take it: ${code}`)
  }
}

const TIMEOUT_MS = 10_000
/** An answer that the receiver gives is short; more of it is not read. */
const MAX_ANSWER_BYTES = 64 * 1024

/** Rejects with `NotSent` unless the receiver took it. Gives the answer, for a receiver that says more than yes. */
export async function post(send: Post, { url, headers, tls }: Target, contentType: string, body: string, signal?: AbortSignal): Promise<string> {
  const time = AbortSignal.timeout(TIMEOUT_MS)
  let response: Response
  try {
    response = await send(url, {
      method: 'POST',
      headers: { ...headers, 'content-type': contentType, 'content-encoding': 'gzip', 'user-agent': 'nexgile-agent-runtime' },
      body: Bun.gzipSync(body),
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, time]) : time,
      tls,
    })
  } catch (err) {
    signal?.throwIfAborted()
    throw new NotSent(time.aborted ? 'timeout' : codeOf(err), false)
  }
  if (response.status >= 200 && response.status < 300) return await beginningOf(response, MAX_ANSWER_BYTES).then(({ bytes }) => new TextDecoder().decode(bytes), () => '')
  await response.body?.cancel().catch(() => {})
  // 400: it cannot read it. 413: too much at once. 422: it does not want it. Everything else can be another tomorrow
  throw new NotSent(`http_${response.status}`, [400, 413, 422].includes(response.status))
}

/** Why nobody answered, as a word: never the text of the error, which can name an address or a login. */
export function codeOf(err: unknown): string {
  const code = String((err as { code?: unknown } | null)?.code ?? '')
  if (/CERT|SELF_SIGNED|ISSUER|VERIFY|ALTNAME/i.test(code)) return 'certificate'
  // Also when the receiver refuses our certificate, or misses one: it ends the talk without a word
  if (/EPROTO|SSL|TLS|HANDSHAKE/i.test(code)) return 'handshake'
  if (/PROXY/i.test(code)) return 'proxy'
  if (code === 'host_refused') return code
  if (/ECONN|ENOTFOUND|EAI_|EHOST|ENET|EPIPE|Connection|Socket|FailedToOpen/i.test(code)) return 'connection'
  return 'not_sent'
}
