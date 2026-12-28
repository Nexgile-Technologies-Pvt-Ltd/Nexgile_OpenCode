/** How it stands between the newest version of the organisation's content rules and a connected Runtime (SAF-1), from what the Runtime said last. */
import type { StudioContentRulesReach, StudioContentRulesRuntime } from '@nexgile/platform-client'
import { type RuntimeRow, type Said, stateOf } from '../runtimes/store.ts'
import type { RulesRow } from './store.ts'

/** The Runtime asks for the file again by itself. */
const COMES_BY_ITSELF: ReadonlySet<string> = new Set(['away'])

function wayOf(said: Said | null, state: StudioContentRulesRuntime['state'], digest: string | null): StudioContentRulesReach {
  const rules = said?.contentRules
  // a Runtime that is away goes on with what it has
  if (digest !== null && rules?.holds?.digest === digest) return 'holds'
  if (state === 'silent') return 'silent'
  if (said === null) return 'coming'
  if (!rules) return 'too_old'
  if (rules.takes === null) return 'undecided'
  if (!rules.takes) return 'not_wanted'
  if (digest === null) return 'holds'
  return rules.problem !== null && rules.heard === digest && !COMES_BY_ITSELF.has(rules.problem) ? 'refused' : 'coming'
}

/** Null: it is not connected, so nobody can say anything about it. */
export function reachOf(row: RuntimeRow, newest: Pick<RulesRow, 'digest'> | null, now: number): StudioContentRulesRuntime | null {
  const state = stateOf(row, now)
  if (state === 'waiting' || state === 'taken_back') return null
  const said = 'areas' in row.said ? (row.said as Said) : null
  const { contentRules } = said ?? {}
  return {
    id: row.id, name: row.name, state, lastSeenAt: row.lastSeenAt?.toISOString() ?? null, areas: said?.areas.map(({ id }) => id) ?? [],
    number: contentRules?.holds?.number ?? null, reach: wayOf(said, state, newest?.digest ?? null), problem: contentRules?.problem ?? null, notHeld: contentRules?.notHeld ?? [],
  }
}
