/** What holds for each test before it leaves the Runtime, whether it goes alone or with others (QUA-3, EVA-6): nothing real is left in it, and the rules of the area let it go. */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ClassDesk } from '../classes/index.ts'
import { MeaningsAway } from '../content-checks/index.ts'
import { CONTENT_MEANINGS, type ContentChecks, type JsonObject } from '../contracts/index.ts'
import { type AreaTx, asRuntime, type CaseTestRow, getRelease, getRun, type Store } from '../store/index.ts'
import type { AskedFor } from './body.ts'
import { type Finder, NotLookedAt } from './finder.ts'
import type { MadeUpCase, Right } from './made-up-case.ts'
import { mapTexts, partsOf } from './marks.ts'
import { PackageTexts } from './package-texts.ts'

/** A rule of the area does not let it leave. `by`: the server or the topic that said it. */
export interface Refused {
  problem: 'refused'
  by: string | null
  reason: string | null
}

/**
 * Which of these runs belong to a case with a class from which something follows (GRD-3): its texts stay in it, and nothing of it is given out. Work that finds no such case (`openOnly`) asks here
 * too, so that it can say why one is missing.
 */
export const classedOf = ({ store, classes }: { store: Store; classes?: Pick<ClassDesk, 'closedRuns'> }, areaId: string, runIds: readonly string[]): Promise<ReadonlySet<string>> =>
  asRuntime(() => store.inArea(areaId, async (tx) => (await classes?.closedRuns(tx, runIds)) ?? new Set<string>(), 'case_tests.classed'))

/** What the area lets leave to a system, its own words and the servers of the company count here too. That kinds of data stand in it is no matter: they are made up. */
export async function lookedAtByRules({ store, content, classes }: { store: Store; content: Pick<ContentChecks, 'check'>; classes?: Pick<ClassDesk, 'closedRuns'> }, areaId: string, { runId, id }: Pick<CaseTestRow, 'runId' | 'id'>, value: JsonObject, signal: AbortSignal): Promise<{ asks: AskedFor[] } | Refused | { problem: 'gone' | 'classed' }> {
  if ((await classedOf({ store, classes }, areaId, [runId])).has(runId)) return { problem: 'classed' }
  const run = await store.inArea(areaId, (tx) => getRun(tx, runId), 'case_tests.run')
  if (!run) return { problem: 'gone' }
  const { found, checks = [], harms = [], refusedBy } = await content.check({ areaId, caseId: run.caseId, place: 'to_system', value, about: { run: runId, workflow: run.workflow, tool: { kind: 'action', id: `case-test:${id}` } } }, signal)
  if (refusedBy) return { problem: 'refused', by: refusedBy.name, reason: refusedBy.reason }
  const no = checks.find(({ says }) => says === 'refuse')
  if (no) return { problem: 'refused', by: no.check, reason: no.reason }
  const own = found.find(({ kind, rule }) => kind === 'own' && rule !== 'note' && rule !== 'let_through')
  if (own) return { problem: 'refused', by: own.by ?? null, reason: null }
  const harm = harms.find(({ rule }) => rule === 'refuse')
  if (harm) return { problem: 'refused', by: `harm:${harm.harm}`, reason: null }
  return { asks: [...checks.flatMap(({ says, check, reason }) => (says === 'ask' ? [{ check, reason }] : [])), ...harms.flatMap(({ rule, harm: subject }) => (rule === 'ask' ? [{ check: `harm:${subject}`, reason: null }] : []))] }
}

/** Where the record of a run says what was given out of it. Null: its data is deleted. */
export async function scopeOf(tx: AreaTx, runId: string) {
  const run = await getRun(tx, runId)
  const release = run && (await getRelease(tx, run.releaseId))
  return release && { areaId: tx.area, runId, caseId: run.caseId, releaseDigest: release.digest }
}

/** Where something could not be looked through, nothing of the case is given out. */
export async function whenLookedAt<T extends object>(look: () => Promise<T>): Promise<T | { problem: 'not_looked_at' }> {
  try {
    return await look()
  } catch (error) {
    if (error instanceof NotLookedAt || error instanceof MeaningsAway) return { problem: 'not_looked_at' }
    throw error
  }
}

/**
 * What has the form of personal data and is not made up: the last look before it leaves. The made-up values are taken out before, so whatever is found
 * was there in the case. Names have no form, and were looked for where they stood.
 */
export async function leftIn(texts: PackageTexts, { data }: Pick<MadeUpCase, 'data'>, right: Right, find: Finder, signal: AbortSignal): Promise<string[]> {
  const open = mapTexts({ data, right: right.text, actions: right.actions.map(({ with: given = {} }) => given) }, (text) => partsOf(text).map((part) => (typeof part === 'string' ? part : ' … ')).join(''))
  const { values } = await find(open, signal)
  const byForm = [...values.values()].filter(({ kind, real }) => !(CONTENT_MEANINGS as readonly string[]).includes(kind) && kind !== 'birth_date' && !texts.has(real))
  return [...new Set(byForm.map(({ real }) => real))]
}

export const titleOfCase = (pkg: AgentPackage, workflow: string): string => `From a real case: ${pkg.workflows[workflow]!.title}`
