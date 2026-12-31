/**
 * Work from before in the lists, on the board and on the roadmap (PAS-2), apart from React. Items that were taken over from the history of
 * the code are folded away behind one line ("38 from before, show"); the address says it when they are shown (`fromPast=with`) or when only
 * they are (`fromPast=only`). A project without such items asks and shows exactly what it did before.
 */
import type { WorkItemPhase } from '@nexgile/platform-client'
import type { ViewFilters } from './query-url'

type Phase = Pick<WorkItemPhase, 'id' | 'fromPast'>

/** Whether the filters leave something out that the person would look for: showing the work from before does not. */
export const narrows = ({ fromPast, ...others }: ViewFilters): boolean => fromPast === 'only' || Object.values(others).some((v) => v !== undefined)

/** The filters taken away; what was unfolded stays so. */
export const withoutFilters = (filters: ViewFilters): ViewFilters => (filters.fromPast === 'with' ? { fromPast: 'with' } : {})

/** Work from before is folded away: nobody asked for it, and no phase of it is looked for. */
export function isFolded(filters: ViewFilters, phases: readonly Phase[]): boolean {
  if (filters.fromPast !== undefined) return false
  const past = new Set(phases.flatMap((p) => (p.fromPast ? [p.id] : [])))
  return !(filters.phase ?? []).some((id) => past.has(id))
}

/**
 * Whether the page has to tell the server to leave the work from before away: when there is some, or when it could be there and was not
 * counted before the first read (`knewNone`). A project that is known to have none asks as it always did, and so its list can use what
 * was read ahead (`shell/read-ahead.ts`).
 */
export const mayHavePast = ({ count, isFullDepth, knewNone }: { count: number; isFullDepth: boolean; knewNone: boolean }): boolean => count > 0 || (isFullDepth && !knewNone)

/** What the page asks the server for. `hasPast`: the project has work from before, or could have it. */
export const askedFor = (filters: ViewFilters, phases: readonly Phase[], hasPast: boolean): ViewFilters => (hasPast && isFolded(filters, phases) ? { ...filters, fromPast: 'without' } : filters)

/**
 * The phases that a view draws: those from the past only while their work is shown, or when an item stands in them that is work of today
 * (`held`); with nothing but work from before, no planned ones that are empty.
 */
export function phasesToDraw<P extends Phase>(phases: readonly P[], filters: ViewFilters, held: ReadonlySet<string>): readonly P[] {
  const folded = isFolded(filters, phases)
  const shown = phases.filter((p) => held.has(p.id) || (p.fromPast ? !folded : filters.fromPast !== 'only'))
  return shown.length === phases.length ? phases : shown
}

/** The day that the roadmap goes to when the work from before is shown: where its last phase began. Its end can be late: one item is enough. */
export const dayToShow = (phases: ReadonlyArray<Phase & { startDate?: string | null | undefined }>): string | null =>
  phases.flatMap((p) => (p.fromPast && p.startDate ? [p.startDate] : [])).sort().at(-1) ?? null

/** The phases that an item can be put into: nobody plans something into the past, but its own phase stands there, and an item from before may move among them. */
export const phasesFor = <P extends Phase>(phases: readonly P[], item: { fromPast?: true | undefined; phaseId?: string | null | undefined } | null): readonly P[] =>
  item?.fromPast ? phases : phases.filter((p) => !p.fromPast || p.id === item?.phaseId)
