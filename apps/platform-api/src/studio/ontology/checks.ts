/**
 * What the checks of `map check` said about the entries of a project (#1460, docs/agents/map-checks.md). They ran beside the company's own
 * data, and a person brings the results here. A result is for exactly the content that was checked: an entry that says something else by now
 * gets none. Only `recordChecks` of `@nexgile/agent-ontology/entry` makes an entry `tested`, and nothing here approves one.
 */
import type { OrgTx } from '@nexgile/db'
import { withResults, type Looks } from '@nexgile/agent-ontology/checks'
import { entryKey, keyOf, type CheckReport } from '@nexgile/agent-ontology/entry'
import type { StudioMapChecked, StudioMapChecks } from '@nexgile/platform-client'
import { holdProject, type StudioEnv } from '../projects/service.ts'
import { holdMap } from './catch-up.ts'
import { record, type MapActor } from './service.ts'
import { readEntries, writeAbout, writeEntries, type NewRow } from './store.ts'

const SHOWN = 50

const saysTheSame = (before: CheckReport | undefined, now: CheckReport): boolean => before !== undefined && before.digest === now.digest && Bun.deepEquals(before.results, now.results)

export async function putChecks(env: StudioEnv, tx: OrgTx, actor: MapActor, projectId: string, { from, at, entries }: StudioMapChecks): Promise<StudioMapChecked> {
  const project = await holdProject(tx, projectId)
  await holdMap(tx, project)
  const now = new Date(env.now())
  // the clock of the machine that checked can be ahead
  const checkedAt = new Date(Math.min(Date.parse(at), now.getTime())).toISOString()
  const rows = new Map((await readEntries(tx, projectId, entries.map(({ kind, id }) => ({ kind, id })))).map((row) => [keyOf(row.entry), row]))

  const notTaken: StudioMapChecked['notTaken'] = []
  const looks: Looks = new Map()
  for (const { kind, id, digest, results } of entries) {
    const row = rows.get(entryKey(kind, id))
    const why = !row || row.removed ? 'not_there' : row.digest !== digest ? 'changed' : (row.entry.checks?.at ?? '') > checkedAt ? 'newer' : null
    if (why) notTaken.push({ kind, id, why })
    else looks.set(entryKey(kind, id), { digest, results })
  }

  const counts = { passed: 0, failed: 0, notKnown: 0 }
  const [written, asBefore]: [NewRow[], NewRow[]] = [[], []]
  const { entries: next } = await withResults({ entries: [...looks.keys()].map((key) => rows.get(key)!.entry), removed: [] }, looks, { kind: 'program', name: from }, checkedAt)
  for (const entry of next) {
    const { removed: _removed, ...row } = rows.get(keyOf(entry))!
    const { results } = entry.checks!
    counts[results.some(({ outcome }) => outcome === 'failed') ? 'failed' : results.some(({ outcome }) => outcome === 'not_run') ? 'notKnown' : 'passed']++
    if (!saysTheSame(row.entry.checks, entry.checks!)) written.push({ ...row, entry })
    else if (row.entry.checks!.at !== checkedAt) asBefore.push({ ...row, entry })
  }
  await writeEntries(tx, projectId, written, now)
  // somebody who has one of these open can still decide: only the time of its checks is another
  await writeAbout(tx, projectId, asBefore)
  await record(env, tx, actor, 'studio.map.checks_put', projectId, { from, ...counts, leftOut: notTaken.length })
  return { ...counts, leftOut: notTaken.length, notTaken: notTaken.slice(0, SHOWN) }
}
