/**
 * What a Jira (jira/server.ts) and a Confluence that is published to (publish/server.ts) have in common: their REST API is asked with a
 * token of the relay's file, which is added here, each answer is searched for every token before it leaves, only a few of its headers go
 * with it, and a redirect is not followed. What goes wrong is a `GitFailure`, whose words are the same for every system that requests are
 * passed to.
 */
import { RELAY_LIMITS } from '@nexgile/platform-client/schemas/relay'
import type { SafeResponse } from '../../platform-api/src/http/safe-fetch.ts'
import { secretOf, type Secret } from './config.ts'
import { SecretSearch } from './git/credential.ts'
import { failureOf, GitFailure } from './git/failure.ts'
import type { GitAnswer, GitOrder } from './git/server.ts'
import type { Network } from './network.ts'
import { VERSION } from './version.ts'

export const FIRST_BYTE_MS = 60_000
const QUESTION_MS = 30_000
/** The list of all projects of a large Jira. */
const LIST_MAX_BYTES = 32 * 1024 * 1024
const REFUSAL_MAX_BYTES = 1024 * 1024
/** What comes back of the headers; what the pages of a sign-in say is in no other one. */
const TOLD_HEADERS = ['content-type', 'retry-after'] as const

export interface Sent {
  method?: GitOrder['method']
  body?: string | Uint8Array | null
  /** Of a body that is not JSON. */
  contentType?: string
  accept?: string
  timeoutMs?: number
  stream?: boolean
}

export type Json = Record<string, unknown>
export const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {})
export const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

export interface Rest<Account extends string> {
  send(path: string, account: Account, signal: AbortSignal, o?: Sent): Promise<SafeResponse>
  jsonOf(res: SafeResponse): unknown
  /** The system's own answer. */
  passedOn(res: SafeResponse): GitAnswer
  /** An answer that was made here, of what the system said. */
  said(value: unknown, status?: number): GitAnswer
}

/**
 * `tokens`: by what each is for. An answer must not have any of them in it. `noCheck`: how this system spells that a change comes from a
 * program and from no page in a browser.
 */
export function restOf<Account extends string>(address: string, tokens: Readonly<Record<Account, Secret>>, noCheck: 'no-check' | 'nocheck', network: Network): Rest<Account> {
  const base = address.replace(/\/+$/, '')
  const secret = (account: Account): string => {
    try {
      return secretOf(tokens[account])
    } catch {
      throw new GitFailure('credential_refused', 'credential_not_there')
    }
  }
  /** One that cannot be read now is in no answer. */
  const search = (): SecretSearch => {
    const known = (Object.keys(tokens) as Account[]).flatMap((account) => {
      try {
        return [secret(account)]
      } catch {
        return []
      }
    })
    return new SecretSearch([...new Set(known)])
  }
  const answer = (status: number, headers: Record<string, string>, body: ReadableStream<Uint8Array>, found: SecretSearch): GitAnswer => ({ status, headers, body, search: found, maxBytes: RELAY_LIMITS.gitListBytes })

  return {
    async send(path, account, signal, { method = 'GET', body = null, contentType = 'application/json', accept = 'application/json', timeoutMs = QUESTION_MS, stream = false } = {}) {
      const headers = { 'user-agent': `Nexgile-Relay/${VERSION}`, accept, 'accept-encoding': 'identity', authorization: `Bearer ${secret(account)}`, ...(body === null ? {} : { 'content-type': contentType, 'x-atlassian-token': noCheck }) }
      try {
        const res = await network.request(`${base}${path}`, { method, headers, ...(body === null ? {} : { body }), signal, timeoutMs, stream, maxBytes: stream ? REFUSAL_MAX_BYTES : LIST_MAX_BYTES })
        if (res.status === 401) throw new GitFailure('credential_refused')
        return res
      } catch (err) {
        throw failureOf(err) ?? err
      }
    },
    jsonOf(res) {
      try {
        return res.json()
      } catch {
        throw new GitFailure('wrong_answer', 'no_json')
      }
    },
    passedOn(res) {
      const found = search()
      const headers = Object.fromEntries(TOLD_HEADERS.flatMap((field) => {
        const value = res.headers.get(field)
        return value === null || value.length > 200 ? [] : [[field, value]]
      }))
      for (const value of Object.values(headers)) found.check(value)
      return answer(res.status, headers, res.stream ?? new Blob([res.body as Uint8Array<ArrayBuffer>]).stream(), found)
    },
    said: (value, status = 200) => answer(status, { 'content-type': 'application/json' }, new Blob([JSON.stringify(value)]).stream(), search()),
  }
}
