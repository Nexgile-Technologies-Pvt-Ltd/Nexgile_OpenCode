/** What a check of the content leaves in the record: kinds, numbers and places, never a value. */
import type { ContentAnswer, ContentPlace, RunEvent } from '../contracts/index.ts'

export type ContentNote = Omit<ContentAnswer, 'value'>

/** Whether there is something to write down. */
export function saysSomething({ verdict, found, harms = [], marks, gaps }: Omit<ContentNote, 'raisesApproval'>): boolean {
  return verdict !== 'pass' || found.length + harms.length + marks.length + gaps.length > 0
}

/** The event `content.checked`, with the name under which it is written once. `step`: whose value it was, null for the input of the run. */
export function noteEvent(step: string | null, place: Exclude<ContentPlace, 'to_model'>, { verdict, found, harms, marks, gaps, raisesApproval }: ContentNote): { eventKey: string; event: RunEvent } {
  return {
    eventKey: `content.checked:${step ?? ''}${place === 'to_system' ? ':to_system' : ''}`,
    event: { type: 'content.checked', v: 1, step, requestKey: null, place, verdict, found, ...(harms && { harms }), marks, gaps, raisesApproval },
  }
}
