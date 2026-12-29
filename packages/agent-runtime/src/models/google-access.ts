/**
 * Access to Google Vertex: a token of an hour, from the machine's own role or for the key of a service account. Both go
 * through the network of the Runtime, with the customer's proxy and certificates.
 */
import { createSign } from 'node:crypto'
import { machineNow } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import type { Fetch } from '../http/index.ts'

const SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
/** A token is not used in its last minutes, so that it does not end while a request is on its way. */
const EARLY_MS = 5 * 60_000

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
  token(account: string | null, signal: AbortSignal): Promise<string>
}

interface Token {
  value: string
  endsAt: number
}

export function googleAccess(input: { fetch: Fetch; clock: Pick<Clock, 'machineNow' | 'now'>; env?: Record<string, string | undefined> }): GoogleAccess {
  const env = input.env ?? process.env
  const tokens = new Map<string, Token>()
  return {
    async token(account, signal) {
      const id = account ?? ''
      const known = tokens.get(id)
      if (known && known.endsAt - EARLY_MS > machineNow(input.clock).getTime()) return known.value
      const fresh = account === null ? await ofMachine(signal) : await ofAccount(account, signal)
      // The keys that were changed since are not kept in memory for ever
      for (const [other, { endsAt }] of tokens) if (endsAt <= machineNow(input.clock).getTime()) tokens.delete(other)
      tokens.set(id, fresh)
      return fresh.value
    },
  }

  async function ofMachine(signal: AbortSignal): Promise<Token> {
    const host = env.GCE_METADATA_HOST ?? 'metadata.google.internal'
    const response = await ask(`http://${host}/computeMetadata/v1/instance/service-accounts/default/token?scopes=${encodeURIComponent(SCOPE)}`, {
      headers: { 'Metadata-Flavor': 'Google' },
      signal,
    }).catch(error => {
      if (signal.aborted) throw error
      throw new GoogleAccessProblem('This machine has no Google role. Give the connection a service account, or run the Runtime with a role.', 401)
    })
    return tokenOf(response, 'The role of this machine')
  }

  async function ofAccount(text: string, signal: AbortSignal): Promise<Token> {
    const account = parseAccount(text)
    const now = Math.floor(machineNow(input.clock).getTime() / 1000)
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const claims = `${encode({ alg: 'RS256', typ: 'JWT', kid: account.keyId })}.${encode({
      iss: account.email,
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
      throw new GoogleAccessProblem(`Google's sign-in cannot be reached at ${new URL(account.tokenAddress).host}.`, null)
    })
    return tokenOf(response, 'The service account')
  }

  function ask(address: string, init: RequestInit): Promise<Response> {
    return input.fetch(address, init)
  }

  async function tokenOf(response: Response, who: string): Promise<Token> {
    if (!response.ok) {
      await response.body?.cancel()
      // 400 and 401 here mean a key that Google does not know any more
      const status = response.status === 400 ? 401 : response.status
      throw new GoogleAccessProblem(`${who} got no access from Google (status ${response.status}).`, status)
    }
    const body = (await response.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null
    if (typeof body?.access_token !== 'string' || typeof body.expires_in !== 'number') {
      throw new GoogleAccessProblem(`${who} got an answer from Google without a token.`, 502)
    }
    return { value: body.access_token, endsAt: machineNow(input.clock).getTime() + body.expires_in * 1000 }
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
