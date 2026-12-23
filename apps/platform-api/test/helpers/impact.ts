/** A finished impact report of a spec (IMP-1) that starts from one name, without the job that makes it: for the role matrix and the isolation suite. */
import { IMPACT_GROUPS } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { insertReport, writeReport, type StoredGroups } from '../../src/specs/impact/store.ts'

export async function anImpactReport(tx: OrgTx, at: { projectId: string; specId: string; askedBy: string; name: string; now: number }): Promise<string> {
  const id = Bun.randomUUIDv7()
  const names = [{ name: at.name }]
  await insertReport(tx, { id, projectId: at.projectId, specId: at.specId, askedBy: at.askedBy, at: new Date(at.now), wake: false, names })
  await writeReport(tx, { id, specId: at.specId }, {
    starts: [{ origin: 'name', name: at.name, state: 'not_asked', repository: null, rule: null, lines: null, things: [], column: null, direct: 0, total: 0, risk: 'unknown', gitRepositoryId: null }],
    groups: Object.fromEntries(IMPACT_GROUPS.map((g) => [g, { total: 0, by: {}, entries: [] }])) as unknown as StoredGroups,
    counts: { files: 0, modules: 0, routes: 0, jobs: 0, rules: 0, rulesWithoutTest: 0, specs: 0 },
    missing: [{ reason: 'no_repository', repository: null }],
    startsKey: '0'.repeat(64),
    designSha: null,
    at: new Date(at.now),
    repositories: [],
    touched: new Map(),
  })
  return id
}
