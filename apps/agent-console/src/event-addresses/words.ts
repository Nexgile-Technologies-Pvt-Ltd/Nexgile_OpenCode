/** How the page says what became of an event, and why (docs/agents/event-addresses.md). */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Tone } from '../runs/sentence.ts'
import { visible } from '../ui/outside.ts'
import type { Address, SignForm } from './form.ts'

export type Arrival = Answer<'event_addresses.arrivals'>['arrivals'][number]

export const nameOf = ({ title, workflowTitle, workflow }: Pick<Address, 'title' | 'workflowTitle' | 'workflow'>): string => visible(title ?? workflowTitle ?? workflow)
/** `Returns 1.8.0`, and before it the workflow, where the address has a title of its own. */
export function ofWorkflow({ title, workflowTitle, workflow, packageTitle, package: name, version }: Address): string {
  const from = [visible(packageTitle ?? name), version].filter(Boolean).join(' ')
  const work = visible(workflowTitle ?? workflow)
  return title === null || work === visible(packageTitle ?? name) ? from : `${work} · ${from}`
}

/** The order of the list: the ways of systems that many have, then those by hand. */
export const FORMS_KNOWN = ['standard', 'github', 'gitlab', 'jira', 'graph', 'salesforce', 'shopify', 'slack', 'stripe'] as const satisfies readonly SignForm[]
export const FORMS_BY_HAND = ['hmac', 'header', 'basic', 'certificate'] as const satisfies readonly SignForm[]
export const formKey = (form: Address['form']): TextKey => `addresses.sign.${form}`

const TONES: Readonly<Record<NonNullable<Arrival['run']>['state'], Tone>> = { queued: 'plain', running: 'waiting', waiting: 'waiting', paused: 'waiting', done: 'good', failed: 'bad', canceled: 'plain', overdue: 'bad' }
export const isBad = ({ outcome }: Pick<Arrival, 'outcome'>): boolean => outcome === 'refused' || outcome === 'not_proven' || outcome === 'too_many'
export const toneOf = ({ outcome, run }: Pick<Arrival, 'outcome' | 'run'>): Tone => (isBad({ outcome }) ? 'bad' : outcome === 'started' && run ? TONES[run.state] : 'plain')

const WHY: Readonly<Record<string, TextKey>> = {
  // nobody knows who sent it
  no_secret: 'addresses.why.no_secret', short_secret: 'addresses.why.short_secret', wrong_signature: 'addresses.why.wrong_signature', old_time: 'addresses.why.old_time', needs_signature: 'addresses.why.needs_signature',
  needs_access_key: 'addresses.why.needs_access_key', wrong_key: 'addresses.why.wrong_key', wrong_organization: 'addresses.why.wrong_organization', no_certificate: 'addresses.why.no_certificate',
  wrong_certificate: 'addresses.why.wrong_certificate', old_certificate: 'addresses.why.old_certificate',
  // nobody could read it
  empty: 'addresses.why.empty', not_json: 'addresses.why.not_json', not_xml: 'addresses.why.not_xml', not_text: 'addresses.why.not_text', other_type: 'addresses.why.other_type', too_large: 'addresses.why.too_large', too_many_events: 'addresses.why.too_many_events',
  // no run came of it
  no_such_workflow: 'addresses.why.gone', not_started_this_way: 'addresses.why.gone', not_open: 'addresses.why.not_open', case_taken: 'addresses.why.case_taken', say_which: 'addresses.why.case_taken', release_revoked: 'addresses.why.release',
  release_unusable: 'addresses.why.release', input_wrong: 'addresses.why.input_wrong', no_case_key: 'addresses.why.no_case_key', case_key_hidden: 'addresses.why.case_key_hidden', content_refused: 'addresses.why.content_refused',
  header_wrong: 'addresses.why.header_wrong', other_input: 'addresses.why.other_input', busy: 'addresses.why.busy', files_wait: 'addresses.why.files_wait', budget_over: 'addresses.why.budget_over',
}
/** Of a value of the run that does not fit: these need its place. */
const OF_VALUE: Readonly<Record<string, TextKey>> = { missing: 'addresses.why.value.missing', wrong_type: 'addresses.why.value.wrong_type', unknown_field: 'addresses.why.value.unknown_field' }

type Said = Pick<Arrival, 'outcome' | 'why' | 'place' | 'field'>
/** Why no run came of it: `customer.id is missing`. Null: one came, or there is no more to say. */
export function whyWords({ t }: Pick<Texts, 't'>, { outcome, why, place, field }: Said): string | null {
  if (!isBad({ outcome })) return null
  if (outcome === 'too_many') return t('addresses.why.too_many')
  const at = place ?? field
  if (why !== null && at !== null) return t(Object.hasOwn(OF_VALUE, why) ? OF_VALUE[why]! : 'addresses.why.value.wrong', { place: visible(shortPlace(at)) })
  return t(why !== null && Object.hasOwn(WHY, why) ? WHY[why]! : 'addresses.why.other')
}
/** `customer.id`, for whoever knows that it is about the message. */
export const shortPlace = (place: string): string => place.replace(/^body\.(?=.)/, '')

/** What the other system was told, and what that means: `202, was here before`, `401, signature is wrong`. */
export function answerWords(texts: Pick<Texts, 't'>, line: Said & Pick<Arrival, 'status' | 'times'>): string {
  const { t } = texts
  const { outcome, status, why, times } = line
  const more = isBad(line) ? whyWords(texts, line) : outcome === 'started' ? null : outcome === 'hello' ? t(why === 'question' ? 'addresses.answer.question' : why === 'empty' ? 'addresses.answer.nothing' : 'addresses.answer.hello') : t(`addresses.answer.${outcome as 'again' | 'joined' | 'not_wanted'}`)
  const said = more === null ? String(status) : t('addresses.answer', { status, more })
  return times > 1 ? t('addresses.answer.times', { answer: said, count: times }) : said
}

/** What the filter offers. */
export const FILTERS = ['started', 'none', 'again', 'joined', 'not_wanted', 'hello', 'not_proven'] as const

/** What the Runtime says about a field, where the page has words of its own for it. The Runtime speaks English. */
const MESSAGES: ReadonlyArray<readonly [RegExp, TextKey]> = [
  [/^is no value of the workflow/, 'addresses.wrong.noValue'],
  [/^is needed: every run/, 'addresses.form.place.missing'],
  [/^is no place in a message/, 'addresses.wrong.place'],
  [/^has to stand in the message/, 'addresses.wrong.ownPlace'],
  [/^is no name of a header/, 'addresses.wrong.header'],
  [/^is a header that the connection needs/, 'addresses.wrong.takenHeader'],
  [/^is no id of an organisation/, 'addresses.wrong.organization'],
  [/^is no certificate/, 'addresses.wrong.certificate'],
  [/^is missing: the one that has issued/, 'addresses.wrong.names'],
  [/^is missing: to take only some/, 'addresses.form.event.missing'],
  [/^is not signed, so anybody/, 'addresses.wrong.timeNotSigned'],
  [/^has to have \{body\} once/, 'addresses.wrong.signs'],
  [/^names the header of the signature/, 'addresses.wrong.ownHeader'],
  [/^cannot have a colon/, 'addresses.wrong.colon'],
  [/^needs "clientCertificateHeader"/, 'addresses.wrong.noCertificateHeader'],
  [/^would be more than/, 'addresses.wrong.tooMany'],
  [/^No active release of this area has/, 'addresses.wrong.gone'],
  [/^This workflow works in the name of a person/, 'schedules.form.whyNot.needs_person'],
  [/^is missing/, 'starts.field.missing'],
]
export const messageKey = (message: string): TextKey | null => MESSAGES.find(([words]) => words.test(message))?.[1] ?? null
