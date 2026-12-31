/**
 * The six steps to the first change that is built (HLP-1): `GET /api/v1/orgs/:orgId/spec-projects/:projectId/first-steps`
 * (`specs.projects.firstSteps`, `specs.project.view`, session only). What each step means is said at `PROJECT_FIRST_STEPS` of
 * platform-client.
 *
 * - DPH-7: where a feature has one page (`specs.full_depth`), its page counts as the requirements of a spec do (`one-page/steps.ts`).
 * - They stand beside every page of a project, so this is one query, which answers with no text: whether a document is written is a
 *   fact of it (document-facts.ts). When the facts of a spec are behind its text they are caught up, and the query runs once more.
 * - The last step leads to an item that Cowork can build: not to one that is blocked, that is divided into others or that says nothing
 *   yet, unless the project has no other.
 * - Nothing is kept: a step is done because the project says so now, whoever did it and however.
 * - Somebody who got their role when the project had finished work already, or who has none of their own on it, is told so (`cameLater`): the menu does not offer them to build
 *   the first change of a project that runs for a year. Help opens the steps for them as for everybody.
 * - Somebody who may not write in the whole project gets no steps, and no names of its specs and people from here.
 */
import type { OrgTx } from '@nexgile/db'
import { FIRST_STEPS_CONNECTORS, PROJECT_FIRST_STEPS, type ProjectFirstStep, type ProjectFirstSteps, type SPECS_HOME_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { allowedSpecsActions, findLiveProject, ownsProject, projectPeople, type SpecsProjectRef } from './authz.ts'
import { databaseCopySql } from './code-imports/kinds.ts'
import { CATCH_UP_IN_REQUEST, catchUpDocumentFacts, factsBehind } from './document-facts.ts'
import { fullDepthOn } from './full-depth.ts'
import { actorOf, projectResource, READS, traceProject } from './http.ts'
import { pageSteps, type PageSteps } from './one-page/steps.ts'
import { ofToday } from './past-work/today.ts'

type Next = ProjectFirstSteps['next']
interface StepsRow {
  files: number
  code: boolean
  requirement: boolean
  design: boolean
  workItems: boolean
  build: boolean
  /** The next places, one of each. */
  toWrite: Next['requirement']
  toDesign: Next['design']
  toSplit: Next['workItems']
  toBuild: string | null
  /** Documents whose facts are behind their text. */
  behind: number
  cameLater: boolean
}

/** A line of a plan that becomes a work item. The starter text shows one in a comment, which begins otherwise. */
const TASK_LINE = '(^|\\n)[ \\t]*[-*] \\[[ xX]\\] '

/** Finished items that are looked at for one that was finished before somebody came. */
const FINISHED_READ = 50

const NO_STEPS: ProjectFirstSteps = { steps: [], files: 0, next: { requirement: null, design: null, workItems: null, build: null }, connectors: [] }

/** Of a work item `w`: whether it says nothing yet, is divided into others, is built, and is built just now. */
export const itemFacts = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`
        w.purpose !~ '[^[:space:]]' and jsonb_array_length(w.acceptance) = 0 and cardinality(w.requirement_ids) = 0 as empty,
        exists (select 1 from work_items c where c.org_id = w.org_id and c.parent_id = w.id and c.status <> 'canceled') as divided,
        exists (select 1 from work_item_runs r where r.org_id = w.org_id and r.work_item_id = w.id and (r.status = 'finished' or r.pr_url is not null))
          or exists (select 1 from work_item_links l where l.org_id = w.org_id and l.item_id = w.id and l.kind = 'pull_request' and l.unlinked_at is null)
          -- where no agent builds, a person says that it is done
          or (w.status = 'done' and exists (select 1 from org_ai_policies p where p.org_id = w.org_id and not p.uses_ai)) as built,
        exists (select 1 from work_item_runs r where r.org_id = w.org_id and r.work_item_id = w.id and r.status in ('queued', 'starting', 'running', 'needs_you')) as running`
/** Of an item `i` with those facts: Cowork can build it, and which one comes first. */
export const canBeBuilt = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`not i.built and not i.running and i.status not in ('done', 'in_review')`
export const buildFirst = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`i.status = 'blocked', i.divided or i.empty, i.empty, i.divided`

/**
 * An item counts while it is not canceled and its spec is there, as the number of the home counts it (SHL-2). An item that Cowork
 * finished, or that has a pull request, is built; one that a run works on now is nothing to begin.
 */
export async function readFirstSteps(tx: OrgTx, projectId: string, userId: string): Promise<StepsRow> {
  const [row] = await tx.named('specs.home.first_steps')<StepsRow>`
    with written as materialized (
      select s.id, s.slug, left(s.title, 200) as title, s.updated_at,
        coalesce(bool_or(d.is_written) filter (where d.kind <> 'design'), false) or s.workflow -> 'approvals' -> 'requirements' is not null or s.workflow -> 'approvals' -> 'bugfix' is not null as requirement,
        coalesce(bool_or(d.is_written) filter (where d.kind = 'design'), false) or s.workflow -> 'approvals' -> 'design' is not null as design,
        case when bool_or(d.kind = 'bugfix') then 'bugfix' else 'requirements' end as begins,
        count(*) filter (where ${factsBehind(tx)})::int as behind
      from specs s
      left join spec_documents d on d.org_id = s.org_id and d.project_id = s.project_id and d.spec_id = s.id and d.kind in ('requirements', 'bugfix', 'design') and d.deleted_at is null
      where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
      group by s.id
    ), items as materialized (
      select w.id, w.spec_id, w.number, w.status, w.created_at,
        ${itemFacts(tx)}
      from work_items w
      where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.status <> 'canceled' and ${ofToday(tx)} and (w.spec_id is null or w.spec_id in (select id from written))
    )
    select
      (select count(*)::int from knowledge_files f
        where f.org_id = ${tx.orgId} and (f.project_id = ${projectId} or f.source_id in (select g.source_id from knowledge_source_projects g where g.org_id = ${tx.orgId} and g.project_id = ${projectId}))
          and (f.status in ('processing', 'ready') or (f.status = 'uploading' and f.current_version > 1))) as files,
      exists (select 1 from spec_project_repositories c join repositories r on r.id = c.git_repository_id
        where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and not ${databaseCopySql(tx)}) as code,
      exists (select 1 from written where requirement) as requirement,
      exists (select 1 from written where design) as design,
      exists (select 1 from items) as "workItems",
      exists (select 1 from items where built) as build,
      (select jsonb_build_object('slug', slug, 'title', title, 'begins', begins) from written where not requirement order by updated_at desc, id limit 1) as "toWrite",
      (select jsonb_build_object('slug', slug, 'title', title) from written where requirement and not design order by updated_at desc, id limit 1) as "toDesign",
      (select jsonb_build_object('slug', slug, 'title', title, 'hasTasks', exists (select 1 from spec_documents t
            where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.spec_id = s.id and t.kind = 'tasks' and t.deleted_at is null and t.markdown ~ ${TASK_LINE}))
        from written s where requirement and not exists (select 1 from items i where i.spec_id = s.id)
        order by design desc, updated_at desc, id limit 1) as "toSplit",
      (select p.key || '-' || i.number from items i join spec_projects p on p.id = ${projectId}
        where ${canBeBuilt(tx)} order by ${buildFirst(tx)}, i.spec_id is null, i.number limit 1) as "toBuild",
      (select coalesce(sum(behind), 0)::int from written) as behind,
      -- of the oldest finished items one was finished before this person came
      exists (select 1 from (select id, created_at from items where status = 'done' order by number limit ${FINISHED_READ}) f
        where coalesce((select min(e.at) from work_item_events e where e.org_id = ${tx.orgId} and e.item_id = f.id and e.field = 'status' and e.new #>> '{}' = 'done'), f.created_at)
          < coalesce((select pm.created_at from spec_project_members pm where pm.org_id = ${tx.orgId} and pm.project_id = ${projectId} and pm.user_id = ${userId}::uuid), 'infinity')) as "cameLater"`
  return row!
}

/** DPH-7: where a feature has one page, the page is a requirement as a spec is. What somebody began in a spec comes first. */
const withPages = (specs: StepsRow, pages: PageSteps): StepsRow => ({
  ...specs,
  requirement: specs.requirement || pages.requirement,
  design: specs.design || pages.design,
  toWrite: specs.toWrite ?? pages.toWrite,
  toDesign: specs.toDesign ?? pages.toDesign,
  toSplit: specs.toSplit ?? pages.toSplit,
  behind: specs.behind + pages.behind,
})

/** Whoever may connect code, the owners of the project before its admins: people whom somebody without that right can ask. */
async function connectorsOf(tx: OrgTx, project: SpecsProjectRef): Promise<string[]> {
  const people = [...(await projectPeople(tx, project)).values()].filter((p) => p.name && p.actions.has('repositories.manage'))
  return people
    .sort((a, b) => Number(ownsProject(b.role)) - Number(ownsProject(a.role)) || a.name!.localeCompare(b.name!) || (a.id < b.id ? -1 : 1))
    .slice(0, FIRST_STEPS_CONNECTORS)
    .map((p) => p.name!)
}

export function firstStepsHandlers(deps: AppDeps): Handlers<Pick<typeof SPECS_HOME_ROUTES, 'specs.projects.firstSteps'>> {
  return {
    'specs.projects.firstSteps': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        const read = () =>
          deps.db.withOrg(
            params.orgId,
            async (tx) => {
              const project = await findLiveProject(tx, params.projectId)
              if (!project) throw new ApiError('not_found')
              const { role, allowed, guest } = await allowedSpecsActions(tx, actor, project)
              if (!role) throw new ApiError('not_found')
              if (!allowed.includes('spec.create') || guest) return null
              const specs = await readFirstSteps(tx, project.id, actor.userId)
              const row = fullDepthOn(deps.flags, params.orgId, actor.userId) ? withPages(specs, await pageSteps(tx, project.id)) : specs
              return { row, connectors: row.code || allowed.includes('repositories.manage') ? [] : await connectorsOf(tx, project) }
            },
            { userId: actor.userId, name: 'specs.projects.firstSteps.read' },
          )
        let now = await read()
        if (now && now.row.behind > 0) {
          await catchUpDocumentFacts(deps.db, params.orgId, { projectId: params.projectId }, CATCH_UP_IN_REQUEST)
          now = await read()
        }
        if (!now) return NO_STEPS
        const { row, connectors } = now
        const done: Record<ProjectFirstStep, boolean> = { documents: row.files > 0, code: row.code, requirement: row.requirement, design: row.design, work_items: row.workItems, build: row.build }
        return {
          steps: PROJECT_FIRST_STEPS.map((step) => ({ step, done: done[step] })),
          files: row.files,
          next: { requirement: row.toWrite, design: row.toDesign, workItems: row.toSplit, build: row.toBuild },
          connectors,
          ...(row.cameLater ? { cameLater: true as const } : {}),
        }
      },
    },
  }
}
