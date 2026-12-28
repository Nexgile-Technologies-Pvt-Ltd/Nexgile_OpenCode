/** What a check of the content leaves in the record: kinds, numbers and places, never a value. */
import type { ContentAnswer, ContentPlace, RunEvent } from '../contracts/index.ts'

export type ContentNote = Omit<ContentAnswer, 'value'>

/** Whether there is something to write down. */
export function saysSomething({ verdict, found, harms = [], checks = [], marks, gaps }: Omit<ContentNote, 'raisesApproval'>): boolean {
  return verdict !== 'pass' || found.length + harms.length + checks.length + marks.length + gaps.length > 0
}

/** Whether a server of the company wants that a person decides. */
export const asksPerson = ({ checks = [] }: Pick<ContentNote, 'checks'>): boolean => checks.some(({ says }) => says === 'ask')

/** What a person writes as an answer goes on at once: when a server of the company asks about it, the next change that rests on it waits for a person. */
export const ofAnswer = <Note extends ContentNote>(note: Note): Note => (asksPerson(note) ? { ...note, raisesApproval: true } : note)

/** The event `content.checked`, with the name under which it is written once. `step`: whose value it was, null for the input of the run. */
export function noteEvent(step: string | null, place: Exclude<ContentPlace, 'to_model'>, { verdict, found, harms, checks, marks, gaps, raisesApproval }: ContentNote): { eventKey: string; event: RunEvent } {
  return {
    eventKey: `content.checked:${step ?? ''}${place === 'to_system' ? ':to_system' : ''}`,
    event: { type: 'content.checked', v: 1, step, requestKey: null, place, verdict, found, ...(harms && { harms }), ...(checks && { checks }), marks, gaps, raisesApproval },
  }
}
