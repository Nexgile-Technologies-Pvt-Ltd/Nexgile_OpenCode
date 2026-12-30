/**
 * What the steps of a run have put into knowledge bases and taken out of them (KNW-10), for the page of the run, and from which run a document came,
 * for the page of the document. A run is named only to whoever may open it.
 */
import { listRuns, listStepsInBases, type BaseDocumentRow, type StepInBase } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { Id, RunNames, runNames, Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'
import { rolesOf, runsOf } from './may-see.ts'
import { packagesForTitles, titlesIn } from './workflow-titles.ts'

export const KeptInBase = z.object({
  /** Its key in the run. */
  step: z.string(),
  at: Time,
  base: z.string(),
  /** Null: the base is deleted, or it is not there for the caller. */
  baseTitle: z.string().nullable(),
  /** `reads`: the documents are being read. `waits`: a version with them waits for the owner of the base. `answers`: they could be found from `version` on. `refused`: the owner has said no. `unreadable`: nobody could read some of them, and `why` says it. `replaced`: somebody took one of them out before it could be found. `gone`: the base was deleted before. */
  state: z.enum(['reads', 'waits', 'answers', 'refused', 'unreadable', 'replaced', 'gone']),
  /** Of the base. Null: not all of it is read. */
  version: z.int().nullable(),
  /** So many documents came or went. */
  count: z.int(),
  /** Empty for whoever sees neither the values of the run nor all documents of the base. */
  documents: z.array(z.object({ name: z.string(), title: z.string().nullable(), what: z.enum(['put', 'remove']), /** There was one with this name before. */ wasThere: z.boolean(), why: z.string().nullable() })),
  /** The caller may open the documents in the base. */
  mayOpen: z.boolean(),
})

const stateOf = ({ result, needs }: StepInBase): z.infer<typeof KeptInBase>['state'] => result ?? (needs === null ? 'reads' : 'waits')

export async function keptByRun(runtime: Runtime, area: string, caller: Caller, runId: string, seesValues: boolean): Promise<Array<z.input<typeof KeptInBase>>> {
  const steps = await runtime.store.inArea(area, (tx) => listStepsInBases(tx, [runId]), 'runs.kept_in_bases')
  if (steps.length === 0) return []
  const asker = caller.kind === 'person' || caller.kind === 'access_key' ? { kind: caller.kind, id: caller.id, roles: rolesOf(caller, area) } : null
  const bases = new Map(asker ? (await runtime.bases.list(area, asker)).map((base) => [base.id, base]) : [])
  return steps.map((step) => {
    const base = bases.get(step.base)
    const seesAll = seesValues || base?.may.change === true
    return {
      step: step.step, at: step.madeAt, base: step.base, baseTitle: base?.title ?? null, state: stateOf(step), version: step.needs, count: step.documents.length,
      documents: seesAll ? step.documents.map(({ name, title, what, wasThere, why = null }) => ({ name, title, what, wasThere, why })) : [],
      mayOpen: base !== undefined && (base.may.search || base.may.change),
    }
  })
}

export const CameFrom = z.object({
  package: z.string(),
  /** As a release that is in use has it. Null: none has it any more. */
  packageTitle: z.string().nullable(),
  /** Null: a person has put another text there since. */
  workflow: z.string().nullable(),
  workflowTitle: z.string().nullable(),
  /** Null: the run is deleted, or the caller may not see it. */
  run: z.object({ id: Id, ...RunNames, createdAt: Time }).nullable(),
})

/** By the names of the documents: those that a step of a workflow has brought. */
export async function cameFrom({ runtime, area, caller }: { runtime: Runtime; area: string; caller: Caller }, documents: readonly BaseDocumentRow[]): Promise<Map<string, z.input<typeof CameFrom>>> {
  const brought = documents.flatMap(({ name, about: { kept } }) => (kept ? [{ name, kept }] : []))
  if (brought.length === 0) return new Map()
  const titleOf = titlesIn(await packagesForTitles(runtime, area))
  const ids = [...new Set(brought.flatMap(({ kept: { run } }) => (run === undefined ? [] : [run])))]
  const runs = new Map(ids.length === 0 ? [] : (await runtime.store.inArea(area, (tx) => listRuns(tx, { ids, limit: ids.length, ...runsOf(caller, area) }), 'bases.came_from')).map((run) => [run.id, run]))
  return new Map(brought.map(({ name, kept: { package: pack, workflow = null, run: id } }) => {
    const run = runs.get(id ?? '')
    return [name, { package: pack, packageTitle: titleOf.package(pack), workflow, workflowTitle: workflow === null ? null : titleOf.workflow(pack, workflow), run: run ? { id: run.id, ...runNames(run), createdAt: run.createdAt } : null }]
  }))
}
