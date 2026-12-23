/** A finished impact report of a spec (IMP-1), without the job that makes it: for the marks and approvals, the role matrix and the isolation suite. */
import { IMPACT_GROUPS, type ImpactGroupName } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { groupOf, keyOf, type StoredEntry } from '../../src/specs/impact/join.ts'
import { ruleKeyOf } from '../../src/specs/impact/read.ts'
import { startsOf } from '../../src/specs/impact/starts.ts'
import { designSha, insertReport, writeReport, type StoredGroups } from '../../src/specs/impact/store.ts'

/** An entry of the spec's own project; the key goes by the name. */
export const anEntry = (name: string, over: Partial<StoredEntry> = {}): StoredEntry => ({
  key: keyOf('test', name), print: 'p1', name, what: '', how: 'same_feature', steps: 1, through: null, in: null, repository: null, file: null, line: null, url: null, target: null, project: null, tested: null, from: [], projectId: null, gitRepositoryId: null, ...over,
})

/** A rule of the spec's own project, as its feature document has it. */
export const aRuleEntry = (rule: { id: string; documentId: string; ref: string | null; text: string }, over: Partial<StoredEntry> = {}): StoredEntry =>
  anEntry(rule.text, { key: ruleKeyOf(rule.id), what: rule.ref ?? '', how: 'changes', steps: 0, tested: false, testsInCode: 0, target: { kind: 'document', id: rule.documentId, documentKind: 'feature', project: 'IMP', name: 'feature', spec: null, number: null }, ...over })

export interface MadeReport {
  projectId: string
  specId: string
  askedBy: string
  /** What it starts from. */
  name: string
  now: number
  /** Made for other starting points than the spec has now. */
  isOld?: boolean
  groups?: Partial<Record<ImpactGroupName, readonly StoredEntry[]>>
}

export async function anImpactReport(tx: OrgTx, at: MadeReport): Promise<string> {
  const id = Bun.randomUUIDv7()
  const names = [{ name: at.name }]
  const groups = Object.fromEntries(IMPACT_GROUPS.map((g) => [g, groupOf(at.groups?.[g] ?? [], (e) => e.gitRepositoryId ?? e.projectId ?? at.projectId)])) as unknown as StoredGroups
  await insertReport(tx, { id, projectId: at.projectId, specId: at.specId, askedBy: at.askedBy, at: new Date(at.now), wake: false, names })
  await writeReport(tx, { id, specId: at.specId }, {
    starts: [{ origin: 'name', name: at.name, state: 'not_asked', repository: null, rule: null, lines: null, things: [], column: null, direct: 0, total: 0, risk: 'unknown', gitRepositoryId: null }],
    groups,
    counts: { files: 0, modules: 0, routes: groups.routes.total, jobs: groups.jobs.total, rules: groups.rules.total, rulesWithoutTest: 0, rulesTestUnknown: 0, specs: groups.specs.total },
    missing: [{ reason: 'no_repository', repository: null }],
    startsKey: at.isOld ? '0'.repeat(64) : (await startsOf(tx, { id: at.specId }, names)).key,
    designSha: await designSha(tx, at.specId),
    at: new Date(at.now),
    repositories: [],
    touched: new Map(),
  })
  return id
}
