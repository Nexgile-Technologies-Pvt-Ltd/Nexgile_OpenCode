/** Access tokens of OAuth 2.0 with client credentials (RFC 6749, 4.4): asked for once, kept until shortly before their end, and never written down. */
import { createHash } from 'node:crypto'
import type { Fetch } from '../../http/index.ts'
import { retryAfterOf } from '../../models/failures.ts'
import { isHeaderValue } from '../access.ts'
import { CallFailure, networkFailure } from '../failure.ts'
import { readJson, textOf } from '../json.ts'
import type { OauthSettings } from './settings.ts'

export interface Client {
  settings: OauthSettings
  secret: string
  /** How the business system is called in a message for a person. */
  system: string
}

interface Token {
  value: string
  renewAt: number
}

const ASK_WITHIN_MS = 15_000
const MOST_BYTES = 1_000_000
/** A token is renewed this long before its end, or after three quarters of a short life. */
const BEFORE_END_MS = 60_000
/** When a service does not say how long a token holds. A 401 renews it in any case. */
const USUAL_LIFE_S = 3_600

const keyOf = ({ settings, secret }: Client): string => createHash('sha256').update(JSON.stringify([settings, secret])).digest('hex')

export class Tokens {
  private readonly known = new Map<string, Token>()
  private readonly asked = new Map<string, Promise<string>>()

  constructor(
    private readonly fetch: Fetch,
    private readonly now: () => Date,
  ) {}

  /** A token that holds. Calls at the same moment share one question. `refused`: this one was not accepted. */
  of(client: Client, refused: string | null = null): Promise<string> {
    const key = keyOf(client)
    const token = this.known.get(key)
    if (token && token.value !== refused && this.now().getTime() < token.renewAt) return Promise.resolve(token.value)
    let asked = this.asked.get(key)
    if (!asked) {
      // it belongs to nobody alone: a call that is canceled takes it from no other
      asked = this.ask(client)
        .then((fresh) => {
          this.forgetEnded()
          this.known.set(key, fresh)
          return fresh.value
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

  private async ask({ settings, secret, system }: Client): Promise<Token> {
    const service = `the service that signs in to ${system}`
    const failed = (code: string, message: string, mayPass = false, waitMs: number | null = null) => new CallFailure('not_sent', code, message, mayPass, waitMs)
    const { token_url, client_id, scope, audience, client_in = 'header' } = settings
    const form = new URLSearchParams({ grant_type: 'client_credentials' })
    if (scope !== undefined) form.set('scope', scope)
    if (audience !== undefined) form.set('audience', audience)
    const headers = new Headers({ accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' })
    if (client_in === 'body') {
      form.set('client_id', client_id)
      form.set('client_secret', secret)
    } else headers.set('authorization', `Basic ${Buffer.from(`${encodeURIComponent(client_id)}:${encodeURIComponent(secret)}`).toString('base64')}`)

    const at = this.now()
    let status: number
    let answer: unknown
    try {
      const response = await this.fetch(token_url, { method: 'POST', headers, body: form.toString(), redirect: 'manual', signal: AbortSignal.timeout(ASK_WITHIN_MS) })
      ;({ status } = response)
      if (status === 429 || status >= 500) {
        await response.body?.cancel()
        throw failed('sign_in_not_possible', `${service} has a problem (HTTP ${status}).`, true, retryAfterOf(response.headers, at))
      }
      let text = ''
      for await (const part of textOf(response.body, { maxBytes: MOST_BYTES, system: service })) text += part
      answer = readJson(text)
    } catch (error) {
      const failure = error instanceof CallFailure ? error : networkFailure(error, service)
      // whatever became of this question, the call itself has not left
      throw failure.kind === 'not_sent' ? failure : failed('sign_in_not_possible', failure.message, failure.mayPass)
    }
    const { access_token, token_type, expires_in, error } = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>
    if (status !== 200) {
      const why = typeof error === 'string' && /^[a-z_]{1,60}$/.test(error) ? `, ${error}` : ''
      throw failed('sign_in_needed', `${service} gives no access (HTTP ${status}${why}). The client or its secret in the settings of the connection may be wrong.`)
    }
    if (typeof access_token !== 'string' || !isHeaderValue(access_token) || (token_type !== undefined && String(token_type).toLowerCase() !== 'bearer')) {
      throw failed('sign_in_not_possible', `${service} gave an answer without an access token that can be used.`)
    }
    // some services write the number as a text
    const seconds = Number(expires_in ?? USUAL_LIFE_S)
    const life = (Number.isFinite(seconds) ? Math.max(0, seconds) : USUAL_LIFE_S) * 1000
    return { value: access_token, renewAt: at.getTime() + Math.max(life - BEFORE_END_MS, life * 0.75) }
  }
}
