/**
 * Whether a message comes from Microsoft Teams, and who somebody is of whom Teams says that they have signed in (CHN-2). Both are tokens that
 * Microsoft signs, with keys that it publishes:
 *
 * - The Bot Connector sends each message with one: https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication
 *   (read on 28 December 2026). It is signed with a key that is good for Teams (`endorsements`), for this bot (`aud`), it holds now, with five
 *   minutes to spare, and it names the address to which the answer goes (`serviceurl`).
 * - Microsoft Entra gives one to the program of a person who is signed in there:
 *   https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/authentication/bot-sso-overview
 */
import { createLocalJWKSet, decodeProtectedHeader, errors, jwtVerify, type JWK, type JWTPayload } from 'jose'
import { ChannelProblem, type Proof } from '../channel.ts'
import type { Fetch } from '../../http/index.ts'

const BOT_ISSUER = 'https://api.botframework.com'
/** What Teams is called among what a key is good for. */
const TEAMS = 'msteams'
/** "All implementations should refresh their keys at least once a day" */
const KEPT_MS = 24 * 3_600_000
/** A key that is not in the list is looked for again, and not more often: anybody can send a token that names one. */
const AGAIN_MS = 5 * 60_000
const SPARE_S = 5 * 60
const READ_WITHIN_MS = 5_000
const MOST_BYTES = 1_000_000

type SigningKey = JWK & { endorsements?: unknown }

export interface KeysDeps {
  fetch: Fetch
  now: () => Date
}

/** The keys with which a service signs, as its document says it (OpenID Connect Discovery). */
export class SigningKeys {
  private kept: { keys: SigningKey[]; issuer: string; at: number } | null = null
  private reading: Promise<{ keys: SigningKey[]; issuer: string }> | null = null

  constructor(
    /** Where its document lies. */
    private readonly document: string,
    private readonly deps: KeysDeps,
  ) {}

  /** `kid`: the key that is asked for. A list without it is read again. */
  async get(kid?: string): Promise<{ keys: SigningKey[]; issuer: string }> {
    const age = this.kept ? this.deps.now().getTime() - this.kept.at : Infinity
    const isEnough = kid === undefined || this.kept?.keys.some((key) => key.kid === kid)
    if (this.kept && age < (isEnough ? KEPT_MS : AGAIN_MS)) return this.kept
    this.reading ??= this.read().finally(() => (this.reading = null))
    try {
      return await this.reading
    } catch (error) {
      // keys that were good yesterday are better than none
      if (this.kept && age < 2 * KEPT_MS) return this.kept
      throw new ChannelProblem('away', error instanceof ChannelProblem ? error.word : 'keys_not_read')
    }
  }

  private async read(): Promise<{ keys: SigningKey[]; issuer: string }> {
    const { issuer, jwks_uri: address } = await this.json(this.document)
    if (typeof issuer !== 'string' || typeof address !== 'string') throw new ChannelProblem('away', 'no_keys')
    const { keys } = await this.json(address)
    if (!Array.isArray(keys) || keys.length === 0) throw new ChannelProblem('away', 'no_keys')
    this.kept = { keys: keys as SigningKey[], issuer, at: this.deps.now().getTime() }
    return this.kept
  }

  private async json(address: string): Promise<Record<string, unknown>> {
    const answer = await this.deps.fetch(address, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(READ_WITHIN_MS) })
    const text = await answer.text()
    if (!answer.ok || text.length > MOST_BYTES) throw new ChannelProblem('away', `keys_${answer.status}`)
    const value = JSON.parse(text) as unknown
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  }
}

const sameAddress = (a: string, b: string): boolean => a.replace(/\/+$/, '').toLowerCase() === b.replace(/\/+$/, '').toLowerCase()

/** `old`: it held once. Null: it does not hold. */
async function read(token: string, keys: SigningKeys, now: Date, audience: string | string[], issuer: (document: string) => string | string[]): Promise<{ said: JWTPayload; key: SigningKey } | 'old' | null> {
  try {
    const { kid } = decodeProtectedHeader(token)
    // without its name, nobody knows what the key is good for
    if (kid === undefined) return null
    const { keys: all, issuer: own } = await keys.get(kid)
    const { payload } = await jwtVerify(token, createLocalJWKSet({ keys: all }), { issuer: issuer(own), audience, algorithms: ['RS256'], clockTolerance: SPARE_S, currentDate: now, requiredClaims: ['exp'] })
    return { said: payload, key: all.find((key) => key.kid === kid)! }
  } catch (error) {
    if (error instanceof errors.JWTExpired) return 'old'
    if (error instanceof errors.JOSEError || error instanceof TypeError || error instanceof SyntaxError) return null
    throw error
  }
}

/** Whether Microsoft sent this message, for this bot. Throws a `ChannelProblem` while nobody can say it, because the keys cannot be read. */
export async function checkMessage({ authorization, serviceUrl }: { authorization: string | null; serviceUrl: string }, appId: string, keys: SigningKeys, now: Date): Promise<Proof> {
  const token = /^Bearer +([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authorization ?? '')?.[1]
  if (token === undefined) return 'wrong'
  const found = await read(token, keys, now, appId, () => BOT_ISSUER)
  if (found === null || found === 'old') return found ?? 'wrong'
  const { said, key } = found
  // Microsoft's own libraries read it in small letters, and its documentation writes `serviceUrl`
  const claimed = said.serviceurl ?? said.serviceUrl
  const isForTeams = Array.isArray(key.endorsements) && key.endorsements.includes(TEAMS)
  return isForTeams && typeof claimed === 'string' && sameAddress(claimed, serviceUrl) ? 'right' : 'wrong'
}

/** The number of a person in the directory of the company, `<tenant>/<object>`. Null: this token does not say it for this bot. */
export async function whoSignedIn(token: string, { appId, tenant, keys, now }: { appId: string; tenant: string; keys: SigningKeys; now: Date }): Promise<string | null> {
  // a token of the older form has the address of the app in place of its number, and another issuer
  const found = await read(token, keys, now, [appId, `api://botid-${appId}`], (own) => [own, `https://sts.windows.net/${tenant}/`])
  if (found === null || found === 'old') return null
  const { tid, oid } = found.said
  return tid === tenant && typeof oid === 'string' && oid !== '' ? directoryIdOf(tenant, oid) : null
}

export const directoryIdOf = (tenant: string, object: string): string => `${tenant.toLowerCase()}/${object.toLowerCase()}`
