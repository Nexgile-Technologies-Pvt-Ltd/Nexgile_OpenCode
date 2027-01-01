/**
 * PRQ-6: the sign-in of a person at a Git server that the organisation chose (OAuth 2.0, RFC 6749 with RFC 7636), and what is asked
 * there as that person. GitHub has a client of its own; GitLab, Azure DevOps and Bitbucket come through here.
 *
 * Every address is a customer's, so each request goes through `safeFetch`: https only, no private address, no redirect. No error
 * holds an access, a secret or a code.
 */
import { randomBytes } from 'node:crypto'
import { safeFetch, SafeFetchError, type SafeFetchOptions, type SafeResponse } from '../../../http/safe-fetch.ts'
import type { FetchRules } from '../gitlab.ts'
import { refusalOf } from './host-git.ts'
import { HostAway, HostRefused, HostSaidNo, inSeconds, type HostAccess } from './hosts.ts'

/** The application that an Owner or Admin registered at the server for their people. */
export interface PersonApp {
  clientId: string
  secret: string
  /** Azure DevOps: the Microsoft Entra tenant. */
  tenant: string | null
}

/** What each sign-in needs. */
export interface SignInParts {
  baseUrl: string
  app: PersonApp
  rules: FetchRules
  /** Where the server sends the person back to. */
  callback: string
  now(): number
}

const MAX_TOKEN = 16_384
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** The JSON object of an answer; empty when it is none. */
export function objectIn(res: SafeResponse): Record<string, unknown> {
  try {
    return obj(res.json())
  } catch {
    return {}
  }
}
export const part = (v: unknown): Record<string, unknown> => obj(v)
export const textOf = (v: unknown, max = 320): string | null => (typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : null)
export const listOf = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.map(obj) : [])

async function send(name: string, address: string, init: Omit<SafeFetchOptions, 'out'>): Promise<SafeResponse> {
  let res: SafeResponse
  try {
    res = await safeFetch(address, { maxBytes: 1024 * 1024, ...init, out: 'git_host' })
  } catch (err) {
    if (err instanceof SafeFetchError) throw new HostAway(`${name} did not answer (${err.reason}).`)
    throw err
  }
  if (res.status === 429 || res.status >= 500) throw new HostAway(`${name} answered ${res.status}.`)
  return res
}

export interface TokenRequest {
  /** The server's name, for errors. */
  name: string
  address: string
  form: Record<string, string>
  /** The secret goes in the header instead of the form. */
  basic?: { clientId: string; secret: string }
  /** What the server says of the life of a renewal, which it does not put into its answer. */
  renewsForSeconds?: number
  /** What `error` means where the server has its own words for it. */
  meaning?(answer: Record<string, unknown>): HostSaidNo | null
}

/** A form for the server's OAuth endpoints. */
export const sendForm = (rules: FetchRules, name: string, address: string, form: Record<string, string>, basic?: { clientId: string; secret: string }): Promise<SafeResponse> =>
  send(name, address, {
    ...rules, method: 'POST',
    headers: {
      accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'nexgile-platform',
      ...(basic ? { authorization: `Basic ${Buffer.from(`${encodeURIComponent(basic.clientId)}:${encodeURIComponent(basic.secret)}`).toString('base64')}` } : {}),
    },
    body: new URLSearchParams(form).toString(),
  })

/** One request to the token endpoint. `invalid_grant` is the code or the renewal, `invalid_client` our application. */
export async function askForAccess({ rules, now }: Pick<SignInParts, 'rules' | 'now'>, { name, address, form, basic, renewsForSeconds, meaning }: TokenRequest): Promise<HostAccess & { answer: Record<string, unknown> }> {
  const res = await sendForm(rules, name, address, form, basic)
  const answer = objectIn(res)
  const token = textOf(answer.access_token, MAX_TOKEN)
  if (res.status < 300 && token) {
    const refresh = textOf(answer.refresh_token, MAX_TOKEN)
    return { token, expiresAt: inSeconds(answer.expires_in, now()), refresh, refreshExpiresAt: refresh ? inSeconds(answer.refresh_token_expires_in ?? answer.refresh_expires_in ?? renewsForSeconds, now()) : null, answer }
  }
  const own = meaning?.(answer)
  if (own) throw own
  const error = textOf(answer.error, 64) ?? `status_${res.status}`
  if (error === 'invalid_grant') throw form.grant_type === 'refresh_token' ? new HostSaidNo('ended', `${name} does not renew the access any more.`) : new HostSaidNo('code', `${name} refused the code (expired or used).`)
  if (error === 'invalid_client' || error === 'unauthorized_client' || error === 'invalid_scope' || res.status === 401) throw new HostSaidNo('app', `${name} does not know this application and its secret (${error}).`)
  throw new HostAway(`${name} gave no access (${error}).`)
}

/** Whether the server knows our application: it takes no code that it never gave, but says so to those it knows. */
export async function knowsUs(tryCode: (code: string) => Promise<unknown>): Promise<void> {
  try {
    await tryCode(randomBytes(24).toString('hex'))
  } catch (err) {
    if (err instanceof HostSaidNo && err.reason === 'code') return
    throw err
  }
}

/** Without what is only in the answer. */
export const kept = ({ token, expiresAt, refresh, refreshExpiresAt }: HostAccess): HostAccess => ({ token, expiresAt, refresh, refreshExpiresAt })

export interface PersonRequest {
  name: string
  token: string
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  json?: unknown
  signal?: AbortSignal
  /** Of the answer; 1 MiB when nothing is said. */
  maxBytes?: number
  /** For a long list, which takes a server a while. */
  timeoutMs?: number
}

/** A request to the server's API as a person. Any status below 500 is the caller's to read. */
export const askAs = (rules: FetchRules, address: string, { name, token, method = 'GET', json, signal, maxBytes, timeoutMs }: PersonRequest): Promise<SafeResponse> =>
  send(name, address, {
    ...rules, method, ...(signal ? { signal } : {}), ...(maxBytes ? { maxBytes } : {}), ...(timeoutMs ? { timeoutMs } : {}),
    headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'user-agent': 'nexgile-platform', 'x-tfs-fedauthredirect': 'Suppress', ...(json === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  })

/** Who the person is there: an answer that is none means that trying again may help. */
export async function readPerson(rules: FetchRules, address: string, name: string, token: string): Promise<Record<string, unknown>> {
  const res = await askAs(rules, address, { name, token })
  if (res.status !== 200) throw new HostAway(`${name} did not say whose access it is (${res.status}).`)
  return objectIn(res)
}

/** The answer of a request that opened something, or why it did not. `said`: the server's words about the request. */
export function openedOr(res: SafeResponse, name: string, said: (answer: Record<string, unknown>) => string | null): Record<string, unknown> {
  const answer = objectIn(res)
  if (res.status === 200 || res.status === 201) return answer
  const words = said(answer)
  const refusal = refusalOf(res.status, res.headers, words ?? '')
  if (refusal) throw new HostRefused(refusal, words ?? '')
  throw new HostRefused('words', words ?? `${name} answered ${res.status}.`)
}
