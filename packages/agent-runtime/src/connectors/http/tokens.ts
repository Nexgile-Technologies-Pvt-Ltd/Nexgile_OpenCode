/** Access tokens of OAuth 2.0 with client credentials (RFC 6749, 4.4): asked for once, kept until shortly before their end, and never written down. */
import { createHash } from 'node:crypto'
import type { Fetch } from '../../http/index.ts'
import { askForTokens, type Client, type GivenTokens, type Signer } from '../token-service.ts'

const keyOf = ({ settings, secret }: Client): string => createHash('sha256').update(JSON.stringify([settings, secret])).digest('hex')

export class Tokens {
  private readonly known = new Map<string, GivenTokens>()
  private readonly asked = new Map<string, Promise<GivenTokens>>()

  constructor(
    private readonly fetch: Fetch,
    private readonly now: () => Date,
    private readonly sign?: Signer,
  ) {}

  /** A token that holds. Calls at the same moment share one question. `refused`: this one was not accepted. */
  of(client: Client, refused: string | null = null): Promise<Pick<GivenTokens, 'access' | 'scope' | 'endsAt'>> {
    const key = keyOf(client)
    const token = this.known.get(key)
    if (token && token.access !== refused && this.now().getTime() < token.renewAt) return Promise.resolve(token)
    let asked = this.asked.get(key)
    if (!asked) {
      // it belongs to nobody alone: a call that is canceled takes it from no other
      asked = this.ask(client)
        .then((fresh) => {
          this.forgetEnded()
          this.known.set(key, fresh)
          return fresh
        })
        .finally(() => this.asked.delete(key))
      asked.catch(() => {})
      this.asked.set(key, asked)
    }
    return asked
  }

  private forgetEnded(): void {
    const now = this.now().getTime()
    for (const [key, { renewAt }] of this.known) if (now >= renewAt) this.known.delete(key)
  }

  private ask(client: Client): Promise<GivenTokens> {
    const { scope, audience } = client.settings
    return askForTokens(client, { grant_type: 'client_credentials', ...(scope === undefined ? {} : { scope }), ...(audience === undefined ? {} : { audience }) }, { fetch: this.fetch, now: this.now, sign: this.sign })
  }
}
