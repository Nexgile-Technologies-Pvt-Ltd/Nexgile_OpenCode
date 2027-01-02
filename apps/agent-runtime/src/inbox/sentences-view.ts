/**
 * Which sentences of an answer have a source (SAF-5), for whoever is asked about it: on the page of the question that the step itself asks, and on the
 * page of an approval whose action takes the answer.
 */
import type { JsonObject, RunEvent } from '@nexgile/agent-runtime/contracts'
import { getRunEvent, type PersonInArea, placesOfSentences } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Checked } from '../routes/sentences.ts'
import { isTalkOfOther, othersReadsOf } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'

export const SentencesView = z.object({
  /** The step whose agent has answered. */
  step: z.string(),
  /** The texts are no answer. They belong to this action, such as a mail, and were looked at before it was done. */
  action: z.object({ id: z.string() }).optional(),
  ...Checked.shape,
})
export type SentencesView = z.input<typeof SentencesView>

type Event = Extract<RunEvent, { type: 'sentences.checked' }>

/** So many answers one approval shows. */
const MOST_ANSWERS = 5
const MOST_BYTES = 2 * 1024 * 1024

interface Of {
  area: string
  runId: string
  person: PersonInArea
}

async function read(runtime: Runtime, { area, runId, person }: Of, numbers: readonly number[]): Promise<Event[]> {
  if (numbers.length === 0) return []
  const kept = await runtime.record.withNumbers({ areaId: area, runId, numbers, size: { ofOne: MOST_BYTES, ofAll: MOST_BYTES } })
  const others = await othersReadsOf(runtime, area, runId, { person: person.id, isAuditor: person.active && person.roles.includes('auditor') })
  // what was read with the own access of somebody else stands in no list, and neither does what was deleted
  return kept.flatMap(({ event, number, personalDataDeleted, leftOutBytes }) => (event.type !== 'sentences.checked' || personalDataDeleted || leftOutBytes !== undefined || others.isIn(event, number) ? [] : [event]))
}

function viewOf(event: Event, isTalk: boolean): SentencesView {
  const { step, output: { texts, sentences, passages, sources, asked }, answer: _answer, type: _type, v: _v, person: _person, ...rest } = event
  const { action, ...share } = rest as typeof rest & { action?: { id: string } }
  // what somebody else has said in their conversation is for them alone. Whoever is asked reads the answer, and that this sentence rests on their words
  const isSaid = (source: number): boolean => ['person', 'earlier'].includes(sources[source]?.kind ?? '')
  return { step, ...(action && { action: { id: action.id } }), ...share, texts, sentences, sources, ...(asked && { asked: asked.map((one) => (isTalk ? { ...one, quote: null } : one)) }), passages: passages.map((one) => (isTalk && isSaid(one.source) ? { ...one, quote: null } : one)) }
}

/** The places of its sentences in the texts with the true values. `before`: as it was with the signs, and `shown`: with the values already. */
export function atTheirPlaces(before: SentencesView, shown: SentencesView, change: (text: string) => string): SentencesView {
  const texts = new Map(before.texts.map(({ field, text }) => [field, text]))
  const placeOf = (field: string, at: number): number => change((texts.get(field) ?? '').slice(0, at)).length
  return { ...shown, sentences: shown.sentences.map((one, number) => ({ ...one, field: before.sentences[number]!.field, start: placeOf(before.sentences[number]!.field, one.start), end: placeOf(before.sentences[number]!.field, one.end) })), texts: shown.texts.map((one, number) => ({ ...one, field: before.texts[number]!.field })) }
}

/** `requestKey`: of the question. Null: the question is about something else, or this person may not read on what the answer rests. */
export async function sentencesOfQuestion(runtime: Runtime, of: Of, requestKey: string): Promise<SentencesView | null> {
  if (!/\/sentences-\d+$/.test(requestKey)) return null
  const asked = await runtime.store.inArea(of.area, (tx) => getRunEvent(tx, of.runId, `${requestKey}/asked`), 'inbox.sentences')
  if (asked?.type !== 'sentences.checked') return null
  const [event] = await read(runtime, of, [asked.number])
  return event ? viewOf(event, await isTalkOfOther(runtime, of.area, of.runId, of.person.id)) : null
}

/**
 * The answers that the action takes: their words stand in its input. When none of them does, a rule or an expression has changed them, and then all answers
 * are there that were checked before. `approval`: its id.
 */
export async function sentencesOfApproval(runtime: Runtime, of: Of, approval: string, input: JsonObject): Promise<SentencesView[]> {
  const numbers = await runtime.store.inArea(of.area, async (tx) => {
    const asked = await getRunEvent(tx, of.runId, `approval.asked:${approval}`)
    return await placesOfSentences(tx, of.runId, { before: asked?.number ?? null })
  }, 'inbox.sentences')
  const events = await read(runtime, of, numbers)
  if (events.length === 0) return []
  const texts = textsOf(input)
  // the text of an action is that of this one alone. What its agent had to write anew went nowhere
  const isOfAction = (event: Event): boolean => 'action' in event && event.action !== undefined
  const answers = events.filter((event) => !isOfAction(event))
  const own = events.filter((event) => (!isOfAction(event) || (event.became !== 'again' && event.became !== 'stopped')) && event.output.texts.some(({ text }) => texts.some((one) => one.includes(text.trim()))))
  const isTalk = await isTalkOfOther(runtime, of.area, of.runId, of.person.id)
  return (own.length > 0 ? own : answers).slice(-MOST_ANSWERS).map((event) => viewOf(event, isTalk))
}

const textsOf = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsOf) : [])
