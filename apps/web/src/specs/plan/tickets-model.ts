/**
 * The tickets of a spec's plan (docs/specs/work-items.md, "The plan in your tracker"), without React: how many would be made
 * with the types that are chosen, which types go together, what the last request came to, and which ticket stands beside
 * which line of the tree.
 */
import { TICKET_LEVELS, type PlanTickets, type PlanTicketTarget, type PlanTicketTypes, type TicketField, type TicketLevel } from '@nexgile/platform-client'
import { codeOf, detailString } from '../../shell/errors'
import { ticketMakeProblem } from '../items/ticket'
import type { SpecsProblem } from '../specs-errors'
import { sendingProblem } from '../trackers/sync-model'

/** How often the card is read again: while tickets are made, and while the tracker asked to wait. */
export const MAKING_MS = 2_000
export const WAITING_MS = 15_000

const sum = (counts: Readonly<Record<TicketLevel, number>>, types?: PlanTicketTypes): number =>
  TICKET_LEVELS.reduce((n, level) => n + (types && types[level] === null ? 0 : counts[level]), 0)

/** How many tickets are made with these types. */
export const missingWith = (target: Pick<PlanTicketTarget, 'missing'>, types: PlanTicketTypes): number => sum(target.missing, types)
export const thereNow = (target: Pick<PlanTicketTarget, 'there'>): number => sum(target.there)
export const isRunning = (target: Pick<PlanTicketTarget, 'run'>): boolean => target.run?.state === 'making' || target.run?.state === 'waiting'

/** How long until the next look; null: nothing is on its way. */
export function nextLook(tickets: Pick<PlanTickets, 'targets'> | null): number | null {
  if (tickets?.targets.some(target => target.run?.state === 'making')) return MAKING_MS
  return tickets?.targets.some(isRunning) ? WAITING_MS : null
}

/**
 * The choice with one level changed. A part of a story, such as Jira's sub-task, needs the story's ticket: without stories the
 * task becomes the first type that stands alone.
 */
export function withType(target: Pick<PlanTicketTarget, 'types' | 'parts'>, types: PlanTicketTypes, level: TicketLevel, id: string | null): PlanTicketTypes {
  const next = { ...types, [level]: id }
  if (next.story !== null || next.task === null || !target.parts.includes(next.task)) return next
  if (level === 'task') return { ...next, story: target.types.story[0]?.id ?? null }
  return { ...next, task: target.types.task.find(type => !target.parts.includes(type.id))?.id ?? null }
}

/** The types of the tickets, by name: the chosen ones, and the one that a task of no story becomes, when fields are for it. */
export function typesFor(target: Pick<PlanTicketTarget, 'types'>, types: PlanTicketTypes, fields: ReadonlyArray<Pick<TicketField, 'types'>>): Array<{ id: string; name: string }> {
  const used = new Set([...Object.values(types), ...fields.flatMap(field => field.types)])
  const all = new Map(TICKET_LEVELS.flatMap(level => target.types[level]).map(type => [type.id, type]))
  return [...all.values()].filter(type => used.has(type.id))
}

/** The project that is shown first: where something is on its way, else where tickets of this spec are, else where some can be made. */
export function firstTarget(targets: readonly PlanTicketTarget[]): PlanTicketTarget | null {
  return targets.find(isRunning) ?? targets.find(target => thereNow(target) > 0) ?? targets.find(target => target.sending) ?? targets[0] ?? null
}

export interface TicketAt {
  key: string
  url: string
}
/** The tickets beside the lines of the tree: of the epic, of a requirement by its id, of a task by the key of its work item. */
export function ticketsAt(tickets: PlanTickets | null): (level: TicketLevel, of?: string) => readonly TicketAt[] {
  const found = new Map<string, TicketAt[]>()
  for (const { level, of, key, url } of tickets?.tickets ?? []) {
    const at = `${level} ${of}`
    found.set(at, [...(found.get(at) ?? []), { key, url }])
  }
  return (level, of = '') => found.get(`${level} ${of}`) ?? []
}

/** Why the last request stopped or waits, in words that take `when` and `tracker`; null: it goes on, or it is done. */
export function runProblem(run: NonNullable<PlanTicketTarget['run']>): { key: string; waits: boolean } | null {
  if (run.state === 'waiting') return sendingProblem({ problem: run.problem, waitsUntil: run.waitsUntil }) ?? { key: 'specs.plan.tickets.waits', waits: true }
  if (run.state !== 'stopped') return null
  if (run.problem === 'refused') return { key: 'specs.plan.tickets.stopped.refused', waits: false }
  if (run.problem === 'sending_off') return { key: 'specs.plan.tickets.stopped.sendingOff', waits: false }
  if (run.problem === 'person_gone') return { key: 'specs.plan.tickets.stopped.personGone', waits: false }
  return sendingProblem({ problem: run.problem, waitsUntil: null })
}

/** The words of a refused request. */
export function askProblem(error: unknown, locale: string, kind: string): SpecsProblem {
  if (codeOf(error) === 'conflict' && detailString(error, 'reason') === 'being_made') return { key: 'specs.plan.tickets.errors.beingMade' }
  return ticketMakeProblem(error, locale, kind)
}
