/** CWK-8: which item is next, and why, in words. What the server answers is `WorkItemNext` (`GET …/work-items/next`). */
import type { WorkItemNext, WorkItemNextHeldBy, WorkItemNextItem, WorkItemNextPlace, WorkItemNextWay } from '@nexgile/platform-client'

import { listFormat } from '../../../format'

/** `t` of i18next, as far as it is used here. */
export type Say = (key: string, values?: Record<string, unknown>) => string

const PLACES: Readonly<Record<WorkItemNextPlace, { of: string; list: string }>> = {
  first: { of: 'specs.next.why.firstOf', list: 'specs.next.why.first' },
  priority: { of: 'specs.next.why.priorityOf', list: 'specs.next.why.priority' },
  free: { of: 'specs.next.why.freeOf', list: 'specs.next.why.free' },
}

/** "The first of Saved baskets. SHOP-2, which it waited for, is done." */
export function whyWords(item: WorkItemNextItem, t: Say, locale: string): string {
  const { of, list } = PLACES[item.place]
  const place = item.phase ? t(of, { phase: item.phase.name }) : t(list)
  if (item.after.length === 0) return place
  return `${place} ${t('specs.next.why.after', { count: item.after.length, keys: listFormat(locale).format(item.after) })}`
}

const HELD_BY: Readonly<Record<WorkItemNextHeldBy, string>> = {
  free: 'specs.next.held.free',
  review: 'specs.next.held.review',
  criteria: 'specs.next.held.criteria',
  circle: 'specs.next.held.circle',
  blocked: 'specs.next.held.blocked',
  person: 'specs.next.held.person',
  running: 'specs.next.held.running',
  started: 'specs.next.held.started',
  elsewhere: 'specs.next.held.elsewhere',
}

/** "SHOP-2 waits for a review" */
export function heldWords(way: WorkItemNextWay, t: Say, locale: string): string {
  return t(HELD_BY[way.heldBy], {
    key: way.key,
    name: way.person?.name ?? t('specs.next.held.formerMember'),
    keys: listFormat(locale).format(way.elsewhere),
  })
}

/** What more there is to say of it: why it is blocked, and how many wait for it. */
export function wayMore(way: WorkItemNextWay, t: Say): string {
  const waits = way.isAll ? t('specs.next.allWait') : way.holds > 0 ? t('specs.next.someWait', { count: way.holds }) : ''
  return [way.title, way.heldBy === 'blocked' && way.reason ? way.reason.replace(/\s+/g, ' ') : '', waits].filter(Boolean).join('. ')
}

/** Of the phase with this id, or of what has none (null); undefined: the one of the project. */
export const nextOfPhase = (answer: { next: WorkItemNext; phases: ReadonlyArray<{ phaseId: string | null; next: WorkItemNext }> }, phaseId: string | null | undefined): WorkItemNext | null =>
  phaseId === undefined ? answer.next : answer.phases.find((phase) => phase.phaseId === phaseId)?.next ?? null
