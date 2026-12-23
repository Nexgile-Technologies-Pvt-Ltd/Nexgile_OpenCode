/**
 * RPL-4: the next step of each area of a product that is partly built and partly new, on the project's home. Get started
 * asks what happens with each area (`GetStartedState.areas`, kept in `spec_workflow_runs`), and the home shows one step
 * for each until it is done or a person dismisses it:
 *
 * | The person said | The next step | It is done once |
 * |---|---|---|
 * | `stays` | write its documents from its code (Reverse engineering) | its folder holds a feature, or the design `<folder>-design` is there, or a Reverse engineering run of that area finished |
 * | `replaced` | list what the old one does; once its folder holds a feature, the parity plan that compares it (RPL-1) | a parity plan of the project has it on its old side |
 * | `new` | its first spec | a live spec is linked to its folder or a feature in it, or a live spec has the area's name |
 * | `unknown` | none: the home names it as not decided | they answer |
 *
 * An area's folder is the feature document the run names (`document`), else the one with the name or title the area's
 * name gives. A dismissal is of the area with its answer (`spec_workflow_runs.dismissed`, migration 0177): when the
 * person asks Get started again and answers something else, the new step shows. It is for the whole project, needs
 * `document.edit`, and is recorded (`specs.area_step.dismissed` and `specs.area_step.restored`: the answer, never the
 * area's name).
 *
 * The home's answer is for people who may suggest (`document.suggest`, as Get started itself), while
 * `specs.agent_workflows` is on.
 */
import type { OrgTx } from '@nexgile/db'
import { PROJECT_HOME_LIMITS, type ProjectAreas, type ProjectAreaStep, type SPECS_HOME_ROUTES } from '@nexgile/platform-client'
import { GetStartedState, ReverseEngineeringState, sameName, WORKFLOW_STATE_LIMITS, type ProductArea } from '@nexgile/platform-client/schemas/specs-workflows'

import { projectDocNameOf } from '@nexgile/spec-model/project-docs'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { findLiveProject } from './authz.ts'
import { actorOf, OWN_AUDIT, projectResource, specsContext, WRITES } from './http.ts'

/** The switch that gates guided workflows, and so the areas a run saved. */
export const AREAS_FLAG = 'specs.agent_workflows'

type StepAnswer = ProjectAreaStep['answer']

interface Dismissed {
  name: string
  answer: string
  at: string
}

interface FeatureRow {
  id: string
  name: string
  title: string
  parentId: string | null
}

/** What the project holds that says whether a step is done. */
export interface AreaFacts {
  features: readonly FeatureRow[]
  /** The feature documents a live spec is linked to. */
  withSpec: ReadonlySet<string>
  /** The live specs' titles. */
  specTitles: readonly string[]
  /** The live system design documents' names. */
  designs: ReadonlySet<string>
  /** The areas a Reverse engineering run that finished analysed. */
  analysed: readonly string[]
  /** The old sides of the project's parity plans: a folder (null: a whole project) here or in another project. */
  parity: readonly { here: boolean; folderId: string | null; folder: string | null }[]
}

/** The area's folder in the feature tree: the document the run names, else the one its name gives (by name, then title). */
export function folderOf(area: Pick<ProductArea, 'name' | 'document'>, features: readonly FeatureRow[]): FeatureRow | null {
  const names = [area.document?.toLowerCase(), projectDocNameOf(area.name)].filter((n): n is string => !!n)
  for (const name of names) {
    const hit = features.find((f) => f.name.toLowerCase() === name)
    if (hit) return hit
  }
  return features.find((f) => sameName(f.title, area.document ?? area.name) || sameName(f.title, area.name)) ?? null
}

/** The feature and every feature under it. */
function withDescendants(id: string, features: readonly FeatureRow[]): Set<string> {
  const out = new Set([id])
  // the tree is at most five levels deep; a set that stops growing has them all
  for (let size = 0; size !== out.size; ) {
    size = out.size
    for (const f of features) if (f.parentId && out.has(f.parentId)) out.add(f.id)
  }
  return out
}

/** The feature and every folder above it. */
function withFolders(id: string, features: readonly FeatureRow[]): Set<string> {
  const byId = new Map(features.map((f) => [f.id, f]))
  const out = new Set<string>()
  for (let at: string | null = id; at !== null && !out.has(at); at = byId.get(at)?.parentId ?? null) out.add(at)
  return out
}

/** Whether a parity plan compares the area: its folder, one above it or the whole project; or another project, whole or its folder of that name. */
function compared(area: Pick<ProductArea, 'name'>, folder: FeatureRow | null, facts: AreaFacts): boolean {
  const mine = folder ? withFolders(folder.id, facts.features) : new Set<string>()
  return facts.parity.some((p) => (p.here ? (p.folderId === null ? p.folder === null : mine.has(p.folderId)) : p.folder === null || sameName(p.folder, area.name)))
}

/** Whether the area's next step is done (see the table above). Pure. */
export function stepDone(area: Pick<ProductArea, 'name' | 'document'> & { answer: StepAnswer }, facts: AreaFacts): boolean {
  const folder = folderOf(area, facts.features)
  switch (area.answer) {
    case 'stays': {
      const base = folder?.name ?? projectDocNameOf(area.name)
      return (folder !== null && facts.features.some((f) => f.parentId === folder.id)) || (base !== null && facts.designs.has(`${base}-design`)) || facts.analysed.some((a) => sameName(a, area.name))
    }
    case 'new':
      return (folder !== null && [...withDescendants(folder.id, facts.features)].some((id) => facts.withSpec.has(id))) || facts.specTitles.some((t) => sameName(t, area.name))
    case 'replaced':
      return compared(area, folder, facts)
  }
}

const isDismissed = (area: ProductArea, dismissed: readonly Dismissed[]) => dismissed.some((d) => d.answer === area.answer && sameName(d.name, area.name))

/** The steps to show and the areas not decided, in the run's order. Pure. */
export function areasView(areas: readonly ProductArea[], dismissed: readonly Dismissed[], facts: AreaFacts): ProjectAreas {
  const steps: ProjectAreaStep[] = []
  for (const area of areas) {
    const { answer } = area
    if (answer === 'unknown' || isDismissed(area, dismissed) || stepDone({ ...area, answer }, facts)) continue
    const folder = folderOf(area, facts.features)
    steps.push({ name: area.name, answer, paths: (area.paths ?? []).slice(0, PROJECT_HOME_LIMITS.areaPaths), folder: folder ? { name: folder.name, title: folder.title } : null, listed: answer === 'replaced' && folder !== null && facts.features.some((f) => f.parentId === folder.id) })
  }
  return { steps, undecided: areas.filter((a) => a.answer === 'unknown').map((a) => a.name) }
}

// ---- reading ----

interface AreaRun {
  areas: ProductArea[]
  dismissed: Dismissed[]
}

/** The areas Get started saved for the project, with what was dismissed; null when it saved none. */
async function readAreas(tx: OrgTx, projectId: string, forUpdate = false): Promise<AreaRun | null> {
  const rows = await tx.named('specs.area_steps.read')<{ state: unknown; dismissed: Dismissed[] }>`
    select state, dismissed from spec_workflow_runs
    where org_id = ${tx.orgId} and project_id = ${projectId} and workflow = 'get_started' and state ? 'areas'
    ${forUpdate ? tx.fragment`for update` : tx.fragment``}`
  const row = rows[0]
  if (!row) return null
  // a state this release cannot read (written by a later one) shows nothing
  const state = GetStartedState.safeParse(row.state)
  if (!state.success || !state.data.areas?.length) return null
  return { areas: state.data.areas, dismissed: row.dismissed }
}

/** What the project holds now, read only for the kinds of step there are. */
async function readFacts(tx: OrgTx, projectId: string, areas: readonly ProductArea[]): Promise<AreaFacts> {
  const some = (answer: ProductArea['answer']) => areas.some((a) => a.answer === answer)
  const features = await tx.named('specs.area_steps.features')<FeatureRow>`
    select id, name, title, parent_id as "parentId" from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null
    order by created_at, id`
  const linked = some('new')
    ? await tx.named('specs.area_steps.linked')<{ id: string }>`
        select distinct l.document_id as id from spec_feature_links l
        join specs s on s.org_id = l.org_id and s.id = l.spec_id and s.deleted_at is null
        where l.org_id = ${tx.orgId} and l.project_id = ${projectId}`
    : []
  const specs = some('new')
    ? await tx.named('specs.area_steps.specs')<{ title: string }>`
        select distinct left(title, ${WORKFLOW_STATE_LIMITS.nameChars}) as title from specs where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null`
    : []
  const designs = some('stays')
    ? await tx.named('specs.area_steps.designs')<{ name: string }>`
        select name from spec_documents
        where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'system_design' and spec_id is null and deleted_at is null and name like '%-design'`
    : []
  const runs = some('stays')
    ? await tx.named('specs.area_steps.reverse_engineering')<{ state: unknown }>`
        select state from spec_workflow_runs
        where org_id = ${tx.orgId} and project_id = ${projectId} and workflow = 'reverse_engineering' and state ->> 'step' = 'done'
          and state ->> 'mode' is distinct from 'prototype'`
    : []
  const parity = some('replaced')
    ? await tx.named('specs.area_steps.parity')<AreaFacts['parity'][number]>`
        select old_project_id is not distinct from project_id as here, old_feature_id as "folderId", old_feature_title as folder from parity_plans
        where org_id = ${tx.orgId} and project_id = ${projectId}`
    : []
  const run = runs[0] ? ReverseEngineeringState.safeParse(runs[0].state) : null
  return {
    features,
    withSpec: new Set(linked.map((r) => r.id)),
    specTitles: specs.map((r) => r.title),
    designs: new Set(designs.map((r) => r.name)),
    analysed: run?.success ? (run.data.scope?.areas ?? []).map((a) => a.name) : [],
    parity,
  }
}

/** The home's areas: null when Get started saved none for this project. */
export async function areaStepsFor(tx: OrgTx, projectId: string): Promise<ProjectAreas | null> {
  const run = await readAreas(tx, projectId)
  return run ? areasView(run.areas, run.dismissed, await readFacts(tx, projectId, run.areas)) : null
}

// ---- dismissing ----

export function areaStepHandlers(deps: AppDeps): Pick<Handlers<typeof SPECS_HOME_ROUTES>, 'specs.projects.areaStep'> {
  return {
    'specs.projects.areaStep': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        if (!deps.flags.isEnabled(AREAS_FLAG, { orgId: tx.orgId, userId: actor.userId })) throw new ApiError('not_found')
        const project = await findLiveProject(tx, params.projectId)
        const run = project ? await readAreas(tx, project.id, true) : null
        const area = run?.areas.find((a) => a.answer === body.answer && sameName(a.name, body.area))
        // the answers changed since the page was read, or the area is gone: the page reads the home again
        if (!project || !run || !area) throw new ApiError('not_found', 'This area is no longer among the next steps.')
        const others = run.dismissed.filter((d) => !(d.answer === area.answer && sameName(d.name, area.name)))
        const was = others.length !== run.dismissed.length
        if (was !== body.dismissed) {
          // what the run no longer names is forgotten here
          const kept = others.filter((d) => run.areas.some((a) => sameName(a.name, d.name)))
          run.dismissed = body.dismissed ? [...kept, { name: area.name, answer: area.answer, at: new Date(deps.now()).toISOString() }] : kept
          await tx.named('specs.area_steps.dismiss')`
            update spec_workflow_runs set dismissed = ${JSON.stringify(run.dismissed)}::text::jsonb
            where org_id = ${tx.orgId} and project_id = ${project.id} and workflow = 'get_started'`
          await recordSpecsEvent(tx, specsContext(deps, ctx), {
            projectId: project.id,
            verb: body.dismissed ? 'specs.area_step.dismissed' : 'specs.area_step.restored',
            objectType: 'spec_project',
            objectId: project.id,
            data: { answer: body.answer },
            ...eventActor(actor),
          })
        }
        return areasView(run.areas, run.dismissed, await readFacts(tx, project.id, run.areas))
      },
    },
  }
}
