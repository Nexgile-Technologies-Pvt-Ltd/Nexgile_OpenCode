/**
 * Access to Google Cloud: a token of an hour, from the machine's own role or for the key of a service account. Both go
 * through the network of the Runtime, with the customer's proxy and certificates.
 *
 * A machine outside of Google has no role there. Whoever runs it names a file in `GOOGLE_APPLICATION_CREDENTIALS`, as every program of Google reads
 * it: one of workload identity federation (https://google.aip.dev/auth/4117), which holds no key and says where the token of the machine is, or
 * the key of a service account. Without that file the machine is asked, as before.
 */
import { createSign } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { machineNow } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { wholeText } from '../http/beginning.ts'
import { whyHeldBack } from '../http/broken.ts'
import type { Fetch } from '../http/index.ts'

const SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
/** A token is not used in its last minutes, so that it does not end while a request is on its way. */
const EARLY_MS = 5 * 60_000
/** A token has a few KB. */
const MOST_BYTES = 1_000_000

export class GoogleAccessProblem extends Error {
  constructor(
    message: string,
    /** The status of the answer, or null when there was none. */
    readonly status: number | null,
  ) {
    super(message)
    this.name = 'GoogleAccessProblem'
  }
}

export interface GoogleAccess {
  /** `account`: the JSON key of a service account, or null for the role of this machine. */
  token(account: string | null, signal: AbortSignal, more?: TokenOptions): Promise<string>
}
export interface TokenOptions {
  /** This one was not accepted, so it is not given a second time. */
  refused?: string | null
  /** In the name of this person of the company, whose administrator has allowed it to the service account (domain-wide delegation). Only with a key. */
  as?: string | null
}

interface Token {
  value: string
  endsAt: number
}

export function googleAccess(input: { fetch: Fetch; clock: Pick<Clock, 'machineNow' | 'now'>; env?: Record<string, string | undefined> }): GoogleAccess {
  const env = input.env ?? process.env
  const tokens = new Map<string, Token>()
  return {
    async token(account, signal, { refused = null, as = null } = {}) {
      const id = JSON.stringify([account, as])
      const known = tokens.get(id)
      if (known && known.value !== refused && known.endsAt - EARLY_MS > machineNow(input.clock).getTime()) return known.value
      const fresh = account === null ? await ofMachine(signal) : await ofAccount(account, signal, as)
      // The keys that were changed since are not kept in memory for ever
      for (const [other, { endsAt }] of tokens) if (endsAt <= machineNow(input.clock).getTime()) tokens.delete(other)
      tokens.set(id, fresh)
      return fresh.value
    },
  }

  async function ofMachine(signal: AbortSignal): Promise<Token> {
    const file = env.GOOGLE_APPLICATION_CREDENTIALS
    if (file !== undefined && file !== '') return ofFile(file, signal)
    const host = env.GCE_METADATA_HOST ?? 'metadata.google.internal'
    const response = await ask(`http://${host}/computeMetadata/v1/instance/service-accounts/default/token?scopes=${encodeURIComponent(SCOPE)}`, {
      headers: { 'Metadata-Flavor': 'Google' },
      signal,
    }).catch(error => {
      if (signal.aborted) throw error
      throw new GoogleAccessProblem(whyHeldBack(error, `the service for the role of this machine (${host})`) ?? 'This machine has no Google role. Give the connection a service account, or run the Runtime with a role.', 401)
    })
    return tokenOf(response, 'The role of this machine', signal)
  }

  /** What whoever runs this machine has said for all programs of Google on it. */
  async function ofFile(file: string, signal: AbortSignal): Promise<Token> {
    const text = await readFile(file, 'utf8').catch(() => {
      throw new GoogleAccessProblem('The file that GOOGLE_APPLICATION_CREDENTIALS names cannot be read.', 401)
    })
    const said = objectIn(text)
    if (said?.type === 'service_account') return ofAccount(text, signal, null)
    if (said?.type !== 'external_account') throw new GoogleAccessProblem('The file that GOOGLE_APPLICATION_CREDENTIALS names is neither one for workload identity federation ("external_account") nor the key of a service account.', 401)
    return exchanged(said, signal)
  }

  /** The token that another cloud, or the sign-in service of the company, has given to this machine becomes one of Google. */
  async function exchanged({ audience, subject_token_type: kind, token_url: address, credential_source: source, service_account_impersonation_url: account, service_account_impersonation: how }: Record<string, unknown>, signal: AbortSignal): Promise<Token> {
    if (typeof audience !== 'string' || typeof kind !== 'string' || typeof address !== 'string' || !URL.canParse(address)) throw new GoogleAccessProblem('The file for workload identity federation has no "audience", no "subject_token_type" or no "token_url".', 401)
    const own = await ownToken((typeof source === 'object' && source !== null ? source : {}) as Record<string, unknown>, signal)
    const response = await ask(address, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', audience, scope: SCOPE, requested_token_type: 'urn:ietf:params:oauth:token-type:access_token', subject_token_type: kind, subject_token: own }),
      signal,
    }).catch((error) => {
      if (signal.aborted) throw error
      throw notReached(error, address)
    })
    const token = await tokenOf(response, 'The workload identity of this machine', signal)
    if (typeof account !== 'string') return token
    if (!URL.canParse(account)) throw new GoogleAccessProblem('The file for workload identity federation names a service account at an address that is none.', 401)
    const seconds = typeof how === 'object' && how !== null ? (how as { token_lifetime_seconds?: unknown }).token_lifetime_seconds : undefined
    const answer = await ask(account, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token.value}` },
      body: JSON.stringify({ scope: [SCOPE], lifetime: `${typeof seconds === 'number' ? seconds : 3600}s` }),
      signal,
    }).catch((error) => {
      if (signal.aborted) throw error
      throw notReached(error, account)
    })
    if (!answer.ok) await refusedTo(answer, 'The workload identity of this machine may not act as the service account, or')
    const { accessToken, expireTime } = ((await saidIn(answer, signal)) ?? {}) as { accessToken?: unknown; expireTime?: unknown }
    const endsAt = typeof expireTime === 'string' ? Date.parse(expireTime) : Number.NaN
    if (typeof accessToken !== 'string' || Number.isNaN(endsAt)) throw new GoogleAccessProblem('The service account of the workload identity got an answer from Google without a token.', 502)
    return { value: accessToken, endsAt }
  }

  /** Where the file says that the token of this machine lies: in another file, or at an address of the machine. */
  async function ownToken({ file, url, headers, format }: Record<string, unknown>, signal: AbortSignal): Promise<string> {
    const { type = 'text', subject_token_field_name: field } = (format ?? {}) as { type?: unknown; subject_token_field_name?: unknown }
    const missing = (): never => {
      throw new GoogleAccessProblem('This machine has no token of its own at the place that the file for workload identity federation names.', 401)
    }
    let text: string
    if (typeof file === 'string') text = await readFile(file, 'utf8').catch(missing)
    else if (typeof url === 'string' && URL.canParse(url)) {
      const response = await ask(url, { headers: (headers ?? {}) as Record<string, string>, signal }).catch((error) => {
        if (signal.aborted) throw error
        return missing()
      })
      if (!response.ok) {
        await response.body?.cancel()
        return missing()
      }
      text = await wholeText(response, MOST_BYTES).catch((error) => {
        if (signal.aborted) throw error
        return missing()
      })
    } else throw new GoogleAccessProblem('The file for workload identity federation says neither in which file nor at which address the token of this machine is. The ways of AWS and with a program are not there yet: let the machine write its token into a file.', 401)
    const token = type === 'json' ? objectIn(text)?.[String(field)] : text.trim()
    return typeof token === 'string' && token !== '' ? token : missing()
  }

  async function ofAccount(text: string, signal: AbortSignal, as: string | null): Promise<Token> {
    const account = parseAccount(text)
    const now = Math.floor(machineNow(input.clock).getTime() / 1000)
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const claims = `${encode({ alg: 'RS256', typ: 'JWT', kid: account.keyId })}.${encode({
      iss: account.email,
      ...(as !== null && { sub: as }),
      scope: SCOPE,
      aud: account.tokenAddress,
      iat: now,
      exp: now + 3600,
    })}`
    let signature: string
    try {
      signature = createSign('RSA-SHA256').update(claims).sign(account.key, 'base64url')
    } catch {
      throw new GoogleAccessProblem('The private key of the service account cannot be used.', 401)
    }
    const response = await ask(account.tokenAddress, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${claims}.${signature}` }),
      signal,
    }).catch(error => {
      if (signal.aborted) throw error
      throw notReached(error, account.tokenAddress)
    })
    return tokenOf(response, as === null ? 'The service account' : 'The service account, in the name of a person,', signal)
  }

  function ask(address: string, init: RequestInit): Promise<Response> {
    return input.fetch(address, init)
  }

  async function tokenOf(response: Response, who: string, signal: AbortSignal): Promise<Token> {
    if (!response.ok) await refusedTo(response, who)
    const body = (await saidIn(response, signal)) as { access_token?: unknown; expires_in?: unknown } | null
    if (typeof body?.access_token !== 'string' || typeof body.expires_in !== 'number') {
      throw new GoogleAccessProblem(`${who} got an answer from Google without a token.`, 502)
    }
    return { value: body.access_token, endsAt: machineNow(input.clock).getTime() + body.expires_in * 1000 }
  }
}

async function refusedTo(response: Response, who: string): Promise<never> {
  await response.body?.cancel()
  // 400 and 401 here mean a key that Google does not know any more
  throw new GoogleAccessProblem(`${who} got no access from Google (status ${response.status}).`, response.status === 400 ? 401 : response.status)
}

/** What an answer says. Null: it is no JSON, broke off, or is longer than any token. */
function notReached(error: unknown, address: string): GoogleAccessProblem {
  const { host } = new URL(address)
  return new GoogleAccessProblem(whyHeldBack(error, `Google's sign-in at ${host}`) ?? `Google's sign-in cannot be reached at ${host}.`, null)
}

async function saidIn(response: Response, signal: AbortSignal): Promise<Record<string, unknown> | null> {
  try {
    return objectIn(await wholeText(response, MOST_BYTES))
  } catch (error) {
    if (signal.aborted) throw error
    return null
  }
}

function objectIn(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function parseAccount(text: string): { email: string; key: string; keyId: string; tokenAddress: string } {
  let value: Record<string, unknown>
  try {
    value = JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new GoogleAccessProblem('The key of the service account is not JSON.', 401)
  }
  const { client_email: email, private_key: key, private_key_id: keyId, token_uri: tokenAddress } = value ?? {}
  if (typeof email !== 'string' || typeof key !== 'string') {
    throw new GoogleAccessProblem('The key of the service account has no client_email or no private_key.', 401)
  }
  return {
    email,
    key,
    keyId: typeof keyId === 'string' ? keyId : '',
    tokenAddress: typeof tokenAddress === 'string' && URL.canParse(tokenAddress) ? tokenAddress : 'https://oauth2.googleapis.com/token',
  }
}
