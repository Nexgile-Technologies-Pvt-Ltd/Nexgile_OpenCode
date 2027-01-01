/**
 * SRC-13 (#916): whether a message is from Microsoft Teams. Microsoft's Bot Connector sends it with a token of its own in
 * `Authorization`, signed with a key that Microsoft publishes, for the app of the bot that the message is for
 * (https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication).
 *
 * All that Microsoft asks for is looked at: the signature (RS256) by a key of the list, that this key is one for Teams
 * (`endorsements`), the issuer, the time with five minutes to spare, and that `serviceurl` is the message's own `serviceUrl`. Which app
 * the token is for (`aud`) is the caller's to compare with the connections.
 *
 * The keys are kept for a day. A key that is not in the list is looked for again, at most once in five minutes, because anybody can
 * send a token that names one.
 */
import { createLocalJWKSet, decodeProtectedHeader, errors as joseErrors, jwtVerify, type JSONWebKeySet, type JWK } from 'jose'
import { safeFetch } from '../../../http/safe-fetch.ts'
import type { FetchRules } from '../../connections/session.ts'

export const BOT_LOGIN_HOST = 'login.botframework.com'
const METADATA = `https://${BOT_LOGIN_HOST}/v1/.well-known/openidconfiguration`
const ISSUER = 'https://api.botframework.com'
/** What Teams is called there, in a message (`channelId`) and among what a key is good for. */
export const TEAMS_CHANNEL = 'msteams'
const KEPT_MS = 24 * 60 * 60_000
const AGAIN_MS = 5 * 60_000
const CLOCK_SECONDS = 5 * 60
const FETCH_MS = 3_000
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

type BotKey = JWK & { endorsements?: unknown }
export type TokenProblem = 'missing' | 'malformed' | 'too_old' | 'invalid'

/** Microsoft's keys cannot be read now: nobody can say whether the message is Microsoft's. */
export class KeysUnread extends Error {
  override readonly name = 'KeysUnread'
}

/** The keys that Microsoft signs with. One of these for each process. */
export class BotKeys {
  private kept: { keys: JSONWebKeySet & { keys: BotKey[] }; at: number } | null = null
  private reading: Promise<JSONWebKeySet & { keys: BotKey[] }> | null = null

  constructor(
    private readonly now: () => number,
    private readonly rules: FetchRules = {},
  ) {}

  /** `missing`: the key that is asked for is not among those that are kept. */
  async get(missing = false): Promise<JSONWebKeySet & { keys: BotKey[] }> {
    const age = this.kept ? this.now() - this.kept.at : Infinity
    if (this.kept && age < (missing ? AGAIN_MS : KEPT_MS)) return this.kept.keys
    this.reading ??= this.read().finally(() => {
      this.reading = null
    })
    try {
      return await this.reading
    } catch {
      // keys that were good yesterday are better than none
      if (this.kept && age < 2 * KEPT_MS) return this.kept.keys
      throw new KeysUnread()
    }
  }

  private async read() {
    const { jwks_uri: address } = (await this.json(METADATA)) as { jwks_uri?: unknown }
    if (typeof address !== 'string') throw new KeysUnread()
    const { keys } = (await this.json(address)) as { keys?: unknown }
    if (!Array.isArray(keys) || keys.length === 0) throw new KeysUnread()
    this.kept = { keys: { keys: keys as BotKey[] }, at: this.now() }
    return this.kept.keys
  }

  private async json(address: string): Promise<object> {
    const res = await safeFetch(address, { out: 'chat', ...this.rules, headers: { accept: 'application/json' }, timeoutMs: FETCH_MS, maxBytes: 1024 * 1024, allowHost: (host) => host === BOT_LOGIN_HOST })
    const value: unknown = res.status === 200 ? res.json() : null
    if (!value || typeof value !== 'object') throw new KeysUnread()
    return value
  }
}

const sameAddress = (a: string, b: string) => a.replace(/\/+$/, '').toLowerCase() === b.replace(/\/+$/, '').toLowerCase()

/** The app that the message is for, or what is wrong with its token. */
export async function appOfToken(authorization: string | null, serviceUrl: string | null, keys: BotKeys, now: number): Promise<{ clientId: string } | { problem: TokenProblem }> {
  if (!authorization) return { problem: 'missing' }
  const token = /^Bearer +([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authorization)?.[1]
  if (!token) return { problem: 'malformed' }
  const check = async (set: JSONWebKeySet) => (await jwtVerify(token, createLocalJWKSet(set), { issuer: ISSUER, algorithms: ['RS256'], clockTolerance: CLOCK_SECONDS, currentDate: new Date(now), requiredClaims: ['aud', 'exp'] })).payload
  try {
    const { kid } = decodeProtectedHeader(token)
    // without the name of a key, one that is not for Teams could have signed it
    if (!kid) return { problem: 'malformed' }
    let set = await keys.get()
    if (!set.keys.some((k) => k.kid === kid)) set = await keys.get(true)
    const said = await check(set)
    const endorsements = set.keys.find((k: BotKey) => k.kid === kid)?.endorsements
    if (!Array.isArray(endorsements) || !endorsements.includes(TEAMS_CHANNEL)) return { problem: 'invalid' }
    // Microsoft's own libraries read it in small letters, and its documentation writes `serviceUrl`
    const claimed = said.serviceurl ?? said.serviceUrl
    if (typeof claimed !== 'string' || !serviceUrl || !sameAddress(claimed, serviceUrl)) return { problem: 'invalid' }
    return typeof said.aud === 'string' && GUID.test(said.aud) ? { clientId: said.aud.toLowerCase() } : { problem: 'invalid' }
  } catch (err) {
    if (err instanceof KeysUnread) throw err
    if (err instanceof joseErrors.JWTExpired) return { problem: 'too_old' }
    if (err instanceof joseErrors.JOSEError || err instanceof TypeError) return { problem: 'invalid' }
    throw err
  }
}
