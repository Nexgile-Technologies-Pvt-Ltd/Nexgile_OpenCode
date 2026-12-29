/**
 * What others know of the ready sets for laws (SAF-8, docs/agents/rules-for-laws.md): each connected Runtime tells what the records of its areas hold,
 * and the newest release of each project has a report of its tests. The page works out with `howItStands` how it stands with each rule, and the
 * report (sets-report.ts) does it with the same code.
 */
import type { WrittenRules } from '@nexgile/agent-spec/content-rules'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_RULE_SETS_LIMITS as L, type StudioRuleProofs, type StudioRuleSetArea, type StudioRuleSetProject, type StudioRuleSetsSeen } from '@nexgile/platform-client'
import { saidOfThemselves } from '../all-runtimes/store.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { namesOf } from '../releases/store.ts'
import { listRuntimes, stateOf } from '../runtimes/store.ts'
import { rulesOf } from './env.ts'
import { groupsOfProjects, proofsOfAreas } from './sets-store.ts'
import { newestSigned, openVersion } from './store.ts'

/** Everybody who switched a set on, answered a question or wrote a lawyer in. */
export const namedIn = (all: ReadonlyArray<WrittenRules | null>): string[] => [
  ...new Set(all.flatMap((rules) => Object.values(rules?.sets ?? {})).flatMap((set) => [set.by, set.lawyer?.by, ...Object.values(set.answers ?? {}).map(({ by }) => by)]).filter((id) => typeof id === 'string')),
]

const utc = (time: string): string => new Date(time).toISOString()
/** Every time in the same form, whatever the clock of a Runtime wrote. */
const proofsJson = ({ at, events, deletedRuns, keepsDays, list }: StudioRuleProofs): StudioRuleProofs => ({
  at: utc(at), events: events.map(({ type, count, first, last }) => ({ type, count, first: utc(first), last: utc(last) })), deletedRuns, keepsDays, list: list && { number: list.number, digest: list.digest, at: utc(list.at) },
})

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** The areas for real work of all Runtimes that are connected, or were heard once. */
export async function areasSeen(tx: OrgTx, now: number): Promise<StudioRuleSetArea[]> {
  const [runtimes, told, back] = [await listRuntimes(tx), new Map((await proofsOfAreas(tx)).map((row) => [`${row.runtimeId} ${row.area}`, row.proofs])), await saidOfThemselves(tx)]
  return runtimes.flatMap((row): StudioRuleSetArea[] => {
    if (['waiting', 'taken_back'].includes(stateOf(row, now)) || !('areas' in row.said)) return []
    const { areas, contentRules } = row.said
    return areas.filter(({ isTest }) => !isTest).map(({ id }) => {
      const proofs = told.get(`${row.id} ${id}`)
      return {
        runtime: { id: row.id, name: row.name, console: back.get(row.id)?.console ?? null }, area: id, number: contentRules?.holds?.number ?? null, proofs: proofs ? proofsJson(proofs) : null,
        why: proofs ? null : back.get(row.id)?.keepsBack?.has('proofs') ? 'kept_back' : 'not_told',
      }
    })
  }).sort((a, b) => byName.compare(a.runtime.name, b.runtime.name) || byName.compare(a.area, b.area)).slice(0, L.areas)
}

export async function projectsSeen(tx: OrgTx): Promise<StudioRuleSetProject[]> {
  return (await groupsOfProjects(tx, L.projects)).map(({ id, title, version, verdicts }) => {
    const [alike, different] = (['alike', 'different'] as const).map((one) => verdicts.filter((verdict) => verdict === one).length) as [number, number]
    return { id, title, version, alike, different, notKnown: verdicts.length - alike - different }
  })
}

export async function setsSeen(env: ReleaseEnv, tx: OrgTx): Promise<StudioRuleSetsSeen> {
  const rows = [await openVersion(tx), await newestSigned(tx)]
  const ids: string[] = []
  for (const row of rows) if (row) ids.push(...namedIn([await rulesOf(env, tx, row)]))
  const names = await namesOf(tx, ids)
  const people = [...new Set(ids)].slice(0, L.people).map((id) => ({ id, name: names.get(id) ?? null }))
  return { people, areas: await areasSeen(tx, env.now()), projects: await projectsSeen(tx) }
}
