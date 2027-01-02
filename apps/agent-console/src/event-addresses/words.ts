/** How the page says what became of an event, and why (docs/agents/event-addresses.md). */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Tone } from '../runs/sentence.ts'
import { clockAt, dayTime } from '../schedules/clock.ts'
import { visible } from '../ui/outside.ts'
import type { Address, SignForm } from './form.ts'

export type Arrival = Answer<'event_addresses.arrivals'>['arrivals'][number]

/** Why every event is refused now: `customer is missing`. Null: nothing is wrong. */
export function lacksWords({ t }: Pick<Texts, 't'>, { lacks, lacksChoice }: Pick<Address, 'lacks' | 'lacksChoice'>): string | null {
  if (lacks !== null) return t('starts.wrong.missing', { value: visible(lacks) })
  return lacksChoice === null ? null : t('chosen.later.wrong', { value: visible(lacksChoice) })
}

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

export const isBad = ({ outcome }: Pick<Arrival, 'outcome'>): boolean => outcome === 'refused' || outcome === 'not_proven' || outcome === 'too_many'
export const toneOf = ({ outcome }: Pick<Arrival, 'outcome'>): Tone => (isBad({ outcome }) ? 'bad' : outcome === 'started' ? 'good' : 'plain')

/** `09:41:07` of today: many can come within a minute. Of another day `4 Dec, 09:41`. */
export function arrivedAt(texts: Pick<Texts, 'language'>, at: string, now: number, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone): string {
  const dayOf = (moment: number): string => new Date(moment).toLocaleDateString('en-CA', { timeZone })
  return dayOf(Date.parse(at)) === dayOf(now) ? clockAt(texts, at, timeZone, true) : dayTime(texts, at, now, timeZone)
}

/** Ids of one kind are as long as this at most: `88213`, `evt-4711-2027`. A longer one is nothing that somebody reads, only its beginning. */
const LONG_ID = 20
const shortId = (id: string): string => (id.length > LONG_ID ? `${id.slice(0, 12)}…` : id)
type Named = Pick<Arrival, 'event' | 'eventId' | 'outcome'>
/** `order.returned · 88213`. */
export function eventWords({ t }: Pick<Texts, 't'>, { event, eventId, outcome }: Named): string {
  const said = [event, eventId].filter((part) => part !== null).map((part) => visible(part))
  return said.length > 0 ? said.join(' · ') : t(outcome === 'not_proven' ? 'addresses.event.unknown' : 'addresses.event.noName')
}
/** The same in a list, where a long id is cut. */
export const shortEvent = (texts: Pick<Texts, 't'>, { eventId, ...event }: Named): string => eventWords(texts, { ...event, eventId: eventId === null ? null : shortId(eventId) })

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
  header_wrong: 'addresses.why.header_wrong', other_input: 'addresses.why.other_input', busy: 'addresses.why.busy', files_wait: 'addresses.why.files_wait', choice_wrong: 'addresses.why.choice_wrong', other_choice: 'addresses.why.other_choice', budget_over: 'addresses.why.budget_over', runtime_full: 'addresses.why.runtime_full',
}
/** Of a value of the run that does not fit: these need its place. */
const OF_VALUE: Readonly<Record<string, TextKey>> = {
  choice_wrong: 'chosen.later.wrong', no_choice: 'chosen.later.wrong', other_choice: 'addresses.why.other_choice',
  missing: 'addresses.why.value.missing', wrong_type: 'addresses.why.value.wrong_type', unknown_field: 'addresses.why.value.unknown_field' }

type Said = Pick<Arrival, 'outcome' | 'why' | 'place' | 'field'>
/** Why no run came of it: `customer.id is missing`. Null: one came, or there is no more to say. */
export function whyWords({ t }: Pick<Texts, 't'>, { outcome, why, place, field }: Said): string | null {
  if (!isBad({ outcome })) return null
  if (outcome === 'too_many') return t('addresses.why.too_many')
  const at = place ?? field
  // the word that stands there belongs to no connection
  if ((why === 'choice_wrong' || why === 'no_choice') && place !== null) return t('addresses.why.choice', { place: visible(shortPlace(place)) })
  if (why !== null && at !== null) return t(Object.hasOwn(OF_VALUE, why) ? OF_VALUE[why]! : 'addresses.why.value.wrong', { place: visible(shortPlace(at)) })
  return t(why !== null && Object.hasOwn(WHY, why) ? WHY[why]! : 'addresses.why.other')
}
/** `customer.id`, for whoever knows that it is about the message. */
export const shortPlace = (place: string): string => place.replace(/^body\.(?=.)/, '')

/** What the other system was told, and what that means: `202, was here before`, `401, signature is wrong`. */
export function answerWords(texts: Pick<Texts, 't'>, line: Said & Pick<Arrival, 'status' | 'times' | 'cameAs'>): string {
  const { t } = texts
  const { outcome, status, why, times, cameAs } = line
  const more = isBad(line) ? whyWords(texts, line) : outcome === 'started' ? null : why === 'only_thanks' ? t('addresses.answer.only_thanks') : outcome === 'hello' ? t(why === 'question' ? 'addresses.answer.question' : why === 'empty' ? 'addresses.answer.nothing' : 'addresses.answer.hello') : t(`addresses.answer.${outcome === 'joined' && cameAs !== null ? 'joined.new' : (outcome as 'again' | 'joined' | 'not_wanted')}`)
  const said = more === null ? String(status) : t('addresses.answer', { status, more })
  return times > 1 ? t('addresses.answer.times', { answer: said, count: times }) : said
}

/** What the filter offers. */
export const FILTERS = ['started', 'none', 'refused', 'again', 'joined', 'not_wanted', 'hello', 'not_proven'] as const
