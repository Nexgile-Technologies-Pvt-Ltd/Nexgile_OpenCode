/** What a check of the content leaves in the record: kinds, numbers and places, never a value. */
import { severestOf } from '@nexgile/agent-spec/content-rules'
import type { CheckFinding, ContentAllowed, ContentAnswer, ContentPlace, RunEvent } from '../contracts/index.ts'

export type ContentNote = Omit<ContentAnswer, 'value'>

/** Whether there is something to write down. */
export function saysSomething({ verdict, found, harms = [], checks = [], beside = [], marks, gaps, judging }: Omit<ContentNote, 'raisesApproval'>): boolean {
  // that a model has looked and found nothing is something to say too, with what it cost
  return (judging?.calls ?? 0) > 0 || verdict !== 'pass' || found.length + harms.length + checks.length + beside.length + marks.length + gaps.length > 0
}

/** What the record keeps of a note. */
export const keptNote = ({ verdict, found, harms, checks, beside, marks, gaps, raisesApproval, judging }: ContentNote): ContentNote => ({
  verdict, found, ...(harms && { harms }), ...(checks && { checks }), ...(judging && { judging }), ...(beside && { beside }), marks, gaps, raisesApproval,
})

/** What a person lets through with their yes to one of these: a server, or one rule in words and no other. */
export const allowedOf = ({ check, judged }: Pick<CheckFinding, 'check' | 'judged'>): ContentAllowed => (judged ? `judged:${judged.question ?? `own/${check}`}` : `check:${check}`)

/** Whether a server of the company, or a rule in words, wants that a person decides. */
export const asksPerson = ({ checks = [] }: Pick<ContentNote, 'checks'>): boolean => checks.some(({ says }) => says === 'ask')

/** The role of the people who decide, where the rules of the area name one for a sentence against a rule in words: that of the worst one. */
export function askedRole({ checks = [] }: Pick<ContentNote, 'checks'>): string | null {
  const asking = checks.flatMap(({ says, judged }) => (says === 'ask' && judged?.asks !== undefined ? [judged] : []))
  return asking.find(({ severity }) => severity === severestOf(asking.map((one) => one.severity)))?.asks ?? null
}

/** What a person writes as an answer goes on at once: when a server of the company asks about it, the next change that rests on it waits for a person. */
export const ofAnswer = <Note extends ContentNote>(note: Note): Note => (asksPerson(note) ? { ...note, raisesApproval: true } : note)

/** The event `content.checked`, with the name under which it is written once. `step`: whose value it was, null for the input of the run. */
export function noteEvent(step: string | null, place: Exclude<ContentPlace, 'to_model'>, note: ContentNote): { eventKey: string; event: RunEvent } {
  return {
    eventKey: `content.checked:${step ?? ''}${place === 'to_system' ? ':to_system' : ''}`,
    event: checkedEvent({ step, requestKey: null, place }, note),
  }
}

/** Version 3 only where there is something that it alone can say: a version of the Runtime from before goes on with every other case. */
export function checkedEvent(at: { step: string | null; requestKey: string | null; place: ContentPlace }, note: ContentNote): RunEvent {
  const { beside = [], ...what } = keptNote(note)
  return beside.length > 0 ? { type: 'content.checked', v: 3, ...at, ...what, beside } : { type: 'content.checked', v: 2, ...at, ...what }
}
