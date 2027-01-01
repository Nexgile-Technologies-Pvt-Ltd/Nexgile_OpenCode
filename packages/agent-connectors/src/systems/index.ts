/**
 * The systems of the catalogue by name, and whether one of them can do something: what a page needs that lists systems or reads a project. All
 * that they can do, with words for people, is forty times as much (`../catalogue`), and no page brings it before somebody looks for an action.
 */
import DOES from '../catalogue/files/does.ts'
import SYSTEMS_FILE from '../catalogue/files/systems.ts'
import type { SystemSummary } from '../catalogue/summary.ts'

export type { SystemSummary } from '../catalogue/summary.ts'

/** In the order in which lists show them. */
export const SYSTEMS: readonly SystemSummary[] = SYSTEMS_FILE

/** Whether the catalogue has this action or this start today. */
export const canDo = (app: string, kind: 'action' | 'start', id: string): boolean => Object.hasOwn(DOES, app) && DOES[app]![kind === 'start' ? 'starts' : 'actions'].includes(id)
