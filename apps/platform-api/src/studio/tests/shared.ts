/** What every service of a project's tests needs (EVL-4, EVA-6): its files as the tasks read them, a set as a page shows it, and an audit row. */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_TESTS_LIMITS, type StudioTestSet } from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { StudioActor, StudioEnv } from '../projects/service.ts'
import { readFiles, type ProjectRow } from '../projects/store.ts'
import { countRuns, type RunCounts } from './runs/store.ts'
import { type CaseCount, countCases, findSet, type SetRow } from './store.ts'
import type { Overview, Texts } from './tasks.ts'

export function record<A extends AuditAction>(env: Pick<StudioEnv, 'audit'>, tx: OrgTx, actor: StudioActor, action: A, projectId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'studio_project', id: projectId }, outcome: 'success', ...actor.meta, details }, tx)
}

export const refuse = (field: string, message: string): ApiError => new ApiError('validation_failed', message, { details: { field } })
export const tooLarge = (): ApiError => new ApiError('validation_failed', 'Reading this takes too long. Take a smaller file, or a part of the cases.', { details: { reason: 'too_long' } })

export async function textsOf(tx: OrgTx, project: ProjectRow, wanted: (path: string) => boolean = () => true): Promise<Texts> {
  return (await readFiles(tx, project.id, project.version)).filter(({ path }) => wanted(path)).map(({ path, content }) => [path, content])
}
/** What a case needs of the package: the tests of a large one are most of its files. */
export const withoutTests = (path: string): boolean => !path.startsWith('tests/')

export async function knownSet(tx: OrgTx, projectId: string, setId: string): Promise<SetRow> {
  const set = await findSet(tx, projectId, setId)
  if (!set) throw new ApiError('not_found', 'This project has no such set of cases.')
  return set
}

/** A title from outside in one line, without signs that turn the text around it. */
export const setTitle = (text: string): string => text.toWellFormed().replace(/[\p{Cc}\u2028\u2029\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim().slice(0, STUDIO_TESTS_LIMITS.title).toWellFormed()

const NO_RUNS = { toLookAt: 0, decided: 0, rows: 0, files: 0, leftOut: 0 }
export function setJson({ secret: _, createdAt, updatedAt, from, asked, answered, allWithRelease, ...set }: SetRow, counts: readonly CaseCount[], runs: readonly RunCounts[], overview: Overview | null): StudioTestSet {
  const own = counts.filter(({ setId }) => setId === set.id)
  const count = (state: CaseCount['state']) => own.find((one) => one.state === state && !one.locked)?.count ?? 0
  const { setId: __, ...ofRuns } = runs.find(({ setId }) => setId === set.id) ?? { setId: set.id, ...NO_RUNS }
  return {
    ...set,
    isThere: set.tests.kind === 'runs' || (overview?.tested.some(({ kind, id }) => kind === set.tests.kind && id === set.tests.id) ?? true),
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    cases: { ready: count('ready'), open: count('open'), leftOut: count('left_out') },
    locked: own.filter(({ locked }) => locked).reduce((sum, one) => sum + one.count, 0),
    results: overview?.results[set.id] ?? null,
    ...(allWithRelease && { allWithRelease }),
    runs: set.tests.kind === 'runs' ? { from, counts: ofRuns, asked, answered } : null,
  }
}

export async function oneSet(tx: OrgTx, projectId: string, setId: string): Promise<StudioTestSet> {
  return setJson(await knownSet(tx, projectId, setId), await countCases(tx, projectId), await countRuns(tx, projectId), null)
}
