/**
 * The checking service of an organisation itself (CTL-13, docs/cloud/message-rules.md#your-own-checking-service): an address that gets a text and answers whether
 * it goes on.
 *
 * - The call is a POST with JSON, signed with the three headers of the Standard Webhooks, as the calls of a thread are (`cowork/threads/api/callbacks.ts`). For a
 *   day after a new secret it has two signatures.
 * - The answer is `{ "answer": "yes" }`, `{ "answer": "no" }` or `{ "answer": "changed", "text": "…" }`. Anything else, another status than 200 and no answer in
 *   time count as "away"; the rule says what holds then.
 * - The address is never a way into our own network: only public ones are called, the one that was looked at is the one that is called, and a redirect is not
 *   followed (http/safe-fetch.ts).
 *
 * The text, and what the service answered, go into no table, no log and no error.
 */
import type { MessagePlace, MessageRuleWhat } from '@nexgile/platform-client'
import type { ServiceAnswer } from '@nexgile/agent-runtime/content-checks/messages'
import { z } from 'zod'
import type { NexgileEnv } from '../../config.ts'
import { hostNamed, signedHeaders } from '../../cowork/threads/api/callbacks.ts'
import { ApiError } from '../../http/errors.ts'
import { safeFetch, SafeFetchError, type SafeFetchOptions } from '../../http/safe-fetch.ts'
import { localProvidersAllowed } from '../sso/outbound.ts'

export type ServiceRule = Extract<MessageRuleWhat, { kind: 'service' }>

/** More of one text is not sent: the rule holds as if nobody had answered. */
export const SERVICE_TEXT_MAX = 1_000_000
const ANSWER = z.discriminatedUnion('answer', [
  z.object({ answer: z.literal('yes') }),
  z.object({ answer: z.literal('no') }),
  z.object({ answer: z.literal('changed'), text: z.string().max(SERVICE_TEXT_MAX) }),
])

/** Who wrote it and where: enough for a service to have rules of its own. Null in `person`: nobody asked for this work. */
export interface AboutText {
  place: MessagePlace
  person: { id: string; email: string } | null
  workspaceId: string | null
}
export interface CallService {
  env: NexgileEnv
  now: () => number
  /** Tests. */
  fetch?: SafeFetchOptions['fetch']
  resolve?: SafeFetchOptions['resolve']
}

/** The address as it is kept. Throws with a sentence for the field when nobody could call it. */
export function serviceAddress(env: NexgileEnv, typed: string, path: string): string {
  const url = URL.parse(typed)
  const refused = (message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
  if (!url || !/^https?:$/.test(url.protocol)) throw refused('must be an address that begins with https://')
  if (url.username || url.password) throw refused('must be an address without a name and a password in it')
  try {
    hostNamed(env, url.protocol === 'http:' && !localProvidersAllowed(env) ? '' : `${url.protocol}//${url.host}`)
  } catch {
    throw refused('must be an https address that everybody on the internet reaches')
  }
  url.hash = ''
  return url.href
}

const PROBLEMS: Partial<Record<SafeFetchError['reason'], string>> = {
  timeout: 'no answer in time', redirect: 'a redirect, which is not followed', too_large: 'an answer that is too long', dns_failed: 'its name leads nowhere', address_blocked: 'it is not on the internet',
}

/** Asks it once. It never throws for what the service did; with `signal` it does when nobody waits any more. */
export async function askService(
  call: CallService,
  rule: { id: string; name: string; what: ServiceRule; secrets: readonly string[] },
  text: string,
  about: AboutText & { orgId: string },
  signal?: AbortSignal,
): Promise<ServiceAnswer & { ms: number }> {
  const from = performance.now()
  const said = (answer: ServiceAnswer) => ({ ...answer, ms: Math.round(performance.now() - from) })
  const away = (problem: string) => said({ said: 'away', problem })
  if (text.length > SERVICE_TEXT_MAX) return away(`a text of more than ${SERVICE_TEXT_MAX.toLocaleString('en-US')} characters is not sent`)
  const { url, seconds } = rule.what
  const body = JSON.stringify({ type: 'message.check', organization: about.orgId, rule: { id: rule.id, name: rule.name }, place: about.place, person: about.person, workspace: about.workspaceId, text })
  try {
    const answer = await safeFetch(url, {
      out: 'addresses',
      method: 'POST',
      headers: { ...signedHeaders(rule.secrets, Bun.randomUUIDv7(), call.now(), body), accept: 'application/json' },
      body,
      timeoutMs: seconds * 1000,
      maxBytes: SERVICE_TEXT_MAX * 6,
      pinned: true,
      ...localToo(call, url),
      ...(call.fetch && { fetch: call.fetch }),
      ...(call.resolve && { resolve: call.resolve }),
      ...(signal && { signal }),
    })
    if (answer.status !== 200) return away(`it answered with the status ${answer.status}`)
    const read = ANSWER.safeParse(parsed(answer.text()))
    if (!read.success) return away('an answer that is not one of yes, no and changed')
    const { data } = read
    return said(data.answer === 'changed' ? { said: 'changed', text: data.text.toWellFormed() } : { said: data.answer })
  } catch (error) {
    signal?.throwIfAborted()
    return away((error instanceof SafeFetchError && PROBLEMS[error.reason]) || 'it could not be reached')
  }
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** On a developer's machine and in tests a service of the machine itself can be called, which `serviceAddress` lets nobody enter elsewhere. */
const localToo = ({ env, fetch: own }: CallService, url: string): Pick<SafeFetchOptions, 'via'> => (localProvidersAllowed(env) && URL.parse(url)?.protocol === 'http:' ? { via: (to, init) => (own ?? fetch)(to.href, init) } : {})
