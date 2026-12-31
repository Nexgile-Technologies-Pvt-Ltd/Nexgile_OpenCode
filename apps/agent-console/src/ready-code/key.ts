/** The key that somebody makes beside an example (TLK-3): how long it works, and who can make it. */
import type { CodeRight } from '@nexgile/agent-spec/program-code'
import { daysFor, endOf } from '../keys/draft.ts'
import type { Facts } from './place.ts'

export const DAYS = [7, 30, 90, 365] as const
export const USUAL_DAYS = 90
/** The Runtime takes a year at most, and a year has 366 days sometimes. */
export function endAfter(days: number, now: Date): Date {
  const last = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 23, 59, 59)
  const most = endOf(daysFor(now).most)
  return last < most ? last : most
}

/** A key that speaks in the name of whoever makes it can do no more than they can: the Runtime makes none for somebody who may not do it themselves. */
export const mayGive = ({ kind, may, starts }: Pick<Facts, 'kind' | 'may' | 'starts'>, needs: readonly CodeRight[]): boolean =>
  kind === 'agent' ? may.talk : !needs.includes('answer') || starts.api.length > 0 || may.startWith !== null
