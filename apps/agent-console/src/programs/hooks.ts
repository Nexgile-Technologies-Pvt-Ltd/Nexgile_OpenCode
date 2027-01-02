/** The addresses that an area calls, and what was sent there, as the page "For programs" shows them (docs/agents/programs.md). */
import type { Answer, CallInput } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Shown } from '../state/console.tsx'
import { aheadIn } from '../ui/time.ts'

export type Hooks = Answer<'webhooks.list'>
export type Hook = Hooks['webhooks'][number]
export type Call = Answer<'webhook_calls.list'>['calls'][number]
export type EventName = NonNullable<CallInput<'webhooks.add'>['body']>['events'][number]
export type GivenSecret = NonNullable<CallInput<'webhooks.add'>['body']>['secret']

export const EVENTS: readonly EventName[] = ['run.done', 'run.failed', 'run.waits', 'approval.decided']
export const CALL_STATES = ['waits', 'sent', 'given_up', 'not_needed'] as const

export interface HooksPart {
  area: string
  hooks: Hooks
  known: Shown<Hooks>
}

/** `erp.acme.test/agents`: all of them begin with https:// but on a developer's machine. */
export const shortOf = (address: string): string => address.replace(/^https:\/\//, '')

/** Why nobody took it, for a person. One that this page does not know yet is shown by its name. */
const CODES = ['timeout', 'connection', 'certificate', 'handshake', 'proxy', 'host_refused', 'no_such_host', 'host_inside', 'host_never', 'secret'] as const
const codeWords = ({ t }: Pick<Texts, 't'>, code: string | null): string => {
  const known = CODES.find((one) => one === code)
  return known ? t(`programs.code.${known}`) : (code ?? '')
}

export interface Outcome {
  status: number | null
  code: string | null
  tookMs: number | null
}
/** `200, 41 ms`, or `500`, or `no answer within 20 seconds`. */
export function outcomeWords(texts: Pick<Texts, 't' | 'language'>, { status, code, tookMs }: Outcome): string {
  if (code === null) return texts.t('programs.last.good', { status: String(status), ms: new Intl.NumberFormat(texts.language).format(tookMs ?? 0) })
  return status === null ? codeWords(texts, code) : String(status)
}

/** How the last call to an address went. Null: there was none yet. */
export function lastWords(texts: Pick<Texts, 't' | 'language'>, { off, last }: Pick<Hook, 'off' | 'last'>, now: number): { text: string; isBad: boolean } | null {
  if (off) return { text: texts.t(`programs.off.${off.why}`), isBad: off.why !== 'person' }
  if (!last) return null
  const words = outcomeWords(texts, last)
  if (last.code === null) return { text: words, isBad: false }
  return { text: last.again ? texts.t('programs.last.again', { last: words, ahead: aheadIn(texts.language, Math.max(0, Date.parse(last.again) - now)) }) : words, isBad: true }
}

export const stateKey = (state: Call['state']): TextKey => `programs.call.${state}`
/** `test` is no event of a run. */
export const eventWords = ({ t }: Pick<Texts, 't'>, event: string): string => (event === 'test' ? t('programs.call.test') : event)

/** What somebody wants to see of what was sent. */
export interface AskedCalls {
  webhook: string
  state: string
  run: string
  before: string
}
export const callsOf = (address: URLSearchParams): AskedCalls => {
  const read = (name: string): string => address.get(name)?.trim() ?? ''
  return { webhook: read('webhook'), state: CALL_STATES.some((one) => one === read('state')) ? read('state') : '', run: read('run'), before: read('before') }
}
export const searchFor = (asked: Partial<AskedCalls>): string => {
  const text = new URLSearchParams(Object.entries(asked).filter(([, value]) => value)).toString()
  return text && `?${text}`
}
export const callsQuery = ({ webhook, state, run, before }: AskedCalls): NonNullable<CallInput<'webhook_calls.list'>['query']> => ({
  ...(webhook && { webhook }), ...(run && { run }), ...(before && { before }), ...(state && { state: state as Call['state'] }), limit: 50,
})
