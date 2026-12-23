/**
 * IMP-8: what a customer measured of the system that runs today, and targets set from it (docs/specs/measurements.md).
 *
 * - **An import** keeps what each name of a file came to, and holds the project's targets of those names against it. The same
 *   rows again change nothing. A target whose value got worse, or is beyond its limit, becomes one of the sources to check,
 *   and who looks after the document is told once (source-changes/tell.ts).
 * - DBR-6 (#1017) reads how long a customer's jobs take out of their scheduler. It has the same values, so it hands its rows to
 *   `importMeasurements` with `seriesOf` as a file does.
 * - Audit entries and activity hold counts and days, never a name or a value.
 */
import type { OrgTx } from '@nexgile/db'
import { MEASUREMENT_LIMITS as LIMITS, type ImportedMeasurements, type Measurements } from '@nexgile/platform-client'
import { changeBetween, type MeasuredSeries } from '@nexgile/spec-model/measurements'
import { ApiError } from '../../http/errors.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { peopleOf } from '../parity/reads.ts'
import { measurementChangesShown } from '../source-changes/switch.ts'
import { tellOfChanges } from '../source-changes/tell.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import type { MeasurementFile } from './read-file.ts'
import * as store from './store.ts'

export const MEASUREMENTS_FLAG = 'specs.measurements'

const compared = (series: MeasuredSeries, before: MeasuredSeries | null) => {
  const change = before && changeBetween(before, series)
  return { series, before: change ? before : null, change }
}

export async function measurementsOfProject(tx: OrgTx, projectId: string, may: Pick<Measurements, 'enabled' | 'mayEdit'>): Promise<Measurements> {
  const newest = await store.readNewest(tx, projectId, { limit: LIMITS.listed })
  const places = await store.placesOf(tx, projectId, newest.list.map((n) => n.series))
  const imports = await store.readImports(tx, projectId, LIMITS.importsListed)
  const person = await peopleOf(tx, imports.map((i) => i.by))
  return {
    ...may,
    items: newest.list.map((n) => ({ importId: n.importId, importedAt: n.importedAt.toISOString(), ...compared(n.series, n.before), places: places.get(n.series.key) ?? [] })),
    itemsInAll: newest.total,
    imports: imports.map(({ by, importedAt, ...i }) => ({ ...i, importedAt: importedAt.toISOString(), by: person(by) })),
    importsInAll: await store.countImports(tx, projectId),
  }
}

/** The newest series of each name now, for the comparison of a file that is brought. */
async function known(tx: OrgTx, projectId: string, series: readonly MeasuredSeries[]): Promise<Map<string, MeasuredSeries>> {
  const { list } = await store.readNewest(tx, projectId, { keys: series.map((s) => s.key), limit: LIMITS.names })
  return new Map(list.map((n) => [n.series.key, n.series]))
}

export type ImportedFile = Pick<MeasurementFile, 'rows' | 'from' | 'to' | 'series' | 'digest'>

/** Compares a file with what there is, and keeps it; with `check` it keeps nothing. */
export async function importMeasurements(tx: OrgTx, ctx: SpecsContext, notifier: SpecsNotifier | undefined, actor: SpecsChangeActor, projectId: string, file: ImportedFile, check: boolean): Promise<ImportedMeasurements> {
  await store.lockMeasurements(tx, projectId)
  const { rows, from, to } = file
  const same = await store.findImport(tx, projectId, file.digest)
  const before = await known(tx, projectId, file.series)
  // of the same file again, or of one about earlier days, what is there already is not "before"
  const items = file.series.map((s) => compared(s, same === null && (before.get(s.key)?.to ?? '') <= s.to ? (before.get(s.key) ?? null) : null))
  const answer = { rows, from, to, items }
  if (same !== null) return { ...answer, importId: same, already: true, marked: 0 }
  if ((await store.countImports(tx, projectId)) >= LIMITS.imports) throw limitReached(ctx, 'measurement_imports', LIMITS.imports)
  if (check) return { ...answer, importId: null, already: false, marked: 0 }
  const at = new Date(ctx.now())
  const importId = await store.insertImport(tx, projectId, { ...file, by: actor.userId, at })
  await record(tx, ctx, actor, projectId, 'specs.measurement.imported', importId, { rows, names: file.series.length })
  return { ...answer, importId, already: false, marked: await mark(tx, ctx, notifier, projectId, file.series.map((s) => s.key), at) }
}

export async function deleteMeasurements(tx: OrgTx, ctx: SpecsContext, notifier: SpecsNotifier | undefined, actor: SpecsChangeActor, projectId: string, importId: string): Promise<void> {
  await store.lockMeasurements(tx, projectId)
  const names = await store.deleteImport(tx, projectId, importId)
  if (!names) throw new ApiError('not_found')
  await record(tx, ctx, actor, projectId, 'specs.measurement.deleted', importId, { names: names.length })
  await mark(tx, ctx, notifier, projectId, names, new Date(ctx.now()))
}

async function mark(tx: OrgTx, ctx: SpecsContext, notifier: SpecsNotifier | undefined, projectId: string, names: readonly string[], at: Date): Promise<number> {
  const marked = await store.markTargets(tx, projectId, names, at)
  if (marked === 0 || !measurementChangesShown(tx.orgId)) return marked
  await tellOfChanges(tx, { events: ctx, ...(notifier ? { notifier } : {}), now: ctx.now }, { measuredIn: projectId })
  return marked
}

async function record<V extends 'specs.measurement.imported' | 'specs.measurement.deleted'>(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, verb: V, importId: string, counts: { rows?: number; names: number }): Promise<void> {
  await recordSpecsEvent(tx, ctx, { projectId, verb, objectType: 'measurement_import', objectId: importId, eventType: 'measurements.changed', ...eventActor(actor), data: { project_id: projectId, ...counts }, meta: actor.meta } as Parameters<typeof recordSpecsEvent>[2])
}
