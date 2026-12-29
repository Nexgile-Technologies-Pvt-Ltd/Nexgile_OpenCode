/** What a sign-in asks for before a call: access tokens of OAuth 2.0 (RFC 6749, 4.4) and the like. Each is kept until shortly before its end, and never written down. */
import { createHash } from 'node:crypto'
import type { Fetch } from '../../http/index.ts'
import { askForTokens, type Client, type GivenTokens, type Signer } from '../token-service.ts'

export const digestOf = (...parts: unknown[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

/** What is asked for once and holds for a while. Calls at the same moment share one question. */
export class Kept<T extends { renewAt: number }> {
  private readonly known = new Map<string, T>()
  private readonly asked = new Map<string, Promise<T>>()

  constructor(private readonly now: () => Date) {}

  /** `isGood`: false for one that somebody did not accept. */
  of(key: string, ask: () => Promise<T>, isGood: (one: T) => boolean = () => true): Promise<T> {
    const one = this.known.get(key)
    if (one && isGood(one) && this.now().getTime() < one.renewAt) return Promise.resolve(one)
    let asked = this.asked.get(key)
    if (!asked) {
      // it belongs to nobody alone: a call that is canceled takes it from no other
      asked = ask()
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
}

export class Tokens {
  private readonly kept: Kept<GivenTokens>

  constructor(
    private readonly fetch: Fetch,
    private readonly now: () => Date,
    private readonly sign?: Signer,
  ) {
    this.kept = new Kept(now)
  }

  /**
   * A token that holds. `refused`: this one was not accepted. `fetch`: another way to the service, such as one that shows a certificate. `key`: what
   * tells this client from another one, when it is more than its settings and its secret.
   */
  of(client: Client, refused: string | null = null, { fetch = this.fetch, key = digestOf(client.settings, client.secret) }: { fetch?: Fetch; key?: string } = {}): Promise<Pick<GivenTokens, 'access' | 'scope' | 'endsAt'>> {
    return this.kept.of(key, () => this.ask(client, fetch), ({ access }) => access !== refused)
  }

  private ask(client: Client, fetch: Fetch): Promise<GivenTokens> {
    const { scope, audience, asksBeside } = client.settings
    return askForTokens(client, { ...asksBeside, grant_type: 'client_credentials', ...(scope === undefined ? {} : { scope }), ...(audience === undefined ? {} : { audience }) }, { fetch, now: this.now, sign: this.sign })
  }
}
