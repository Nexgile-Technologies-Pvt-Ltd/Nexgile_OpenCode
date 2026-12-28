/** Programs that the Runtime calls (OPN-2), for tests: receivers on this machine that answer as the test says. */
import { checkSignature, keyOfSecret } from '../../triggers/signature.ts'

export interface Got {
  path: string
  /** With its "?", or empty. */
  query: string
  id: string
  at: number
  body: { type: string; timestamp: string; data: Record<string, unknown> }
  text: string
  headers: Headers
}
type Answer = number | Response

/** What answers at an address. */
export class Receiver {
  readonly got: Got[] = []
  private readonly server: ReturnType<typeof Bun.serve>
  says: Answer | ((got: Got) => Answer | Promise<Answer>) = 200

  /** With a certificate it speaks TLS, as `localhost`. */
  constructor(private readonly tls?: { cert: string; key: string }) {
    this.server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      ...(tls && { tls }),
      fetch: async (request) => {
        const text = await request.text()
        const { headers } = request
        const { pathname: path, search: query } = new URL(request.url)
        const got: Got = { path, query, id: headers.get('webhook-id') ?? '', at: Number(headers.get('webhook-timestamp')), body: JSON.parse(text) as Got['body'], text, headers }
        this.got.push(got)
        const answer = typeof this.says === 'function' ? await this.says(got) : this.says
        return typeof answer === 'number' ? new Response('the words of a stranger', { status: answer }) : new Response(null, answer)
      },
    })
  }

  get host(): string {
    return `${this.tls ? 'localhost' : '127.0.0.1'}:${this.server.port}`
  }

  address(path = 'agents'): string {
    return `${this.tls ? 'https' : 'http'}://${this.host}/${path}`
  }

  /** The names of what came, in its order. */
  get said(): string[] {
    return this.got.map(({ body }) => body.type)
  }

  stop(): Promise<void> {
    return this.server.stop(true)
  }
}

/** What the receiver finds out about a call with this secret. */
export const isSigned = ({ id, at, text, headers }: Got, secret: string, now: Date): string =>
  checkSignature({ id, timestamp: String(at), signature: headers.get('webhook-signature')!, body: new TextEncoder().encode(text) }, [keyOfSecret(secret)!], now)
