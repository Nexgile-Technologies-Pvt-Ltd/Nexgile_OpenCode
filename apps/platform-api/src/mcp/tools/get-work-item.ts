/**
 * `get_work_item` (HND-01 step 4): one item by key or id with what an agent needs to start: its fields, SPC-10's
 * Markdown brief (also the text answer), the acceptance criteria, what it waits for, its links, its Context (WI-3:
 * what the person may read of it), its spec with the spec's documents, and the project's connected repositories.
 *
 * A task of a story names the story with its other tasks, and with `wholeStory` the brief, the criteria and what is waited for
 * are the story's (as a run in the cloud gets them: `handoff/stories.ts`). `cloudRun` says that an agent in the cloud works on
 * it, and `startInCloud` where the person can ask for one: nothing starts from here.
 */
import type { OrgTx } from '@nexgile/db'
import { PROJECT_REPOSITORIES_MAX, WORK_ITEM_LIMITS, workItemKey, type WorkItemCriterion } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { activeRunOfItem } from '../../handoff/store.ts'
import { storyBriefOf } from '../../handoff/stories.ts'
import { effectiveAccess, findLiveProject } from '../../specs/authz.ts'
import { getRepository, listRepositories, specView } from '../../specs/reads.ts'
import { getProject, getSpecRow } from '../../specs/store.ts'
import { contextReader, readContext } from '../../specs/work-items/context.ts'
import { type BriefOptions, buildBrief } from '../../specs/work-items/brief.ts'
import { storiesOfItems, type StoryOfItem } from '../../specs/work-items/plan.ts'
import { acceptanceLines, criterionName, dependenciesOf, itemJson, readItem, readItemsByIds, specInfo, type DependencyView, type WorkItemRow } from '../../specs/work-items/records.ts'
import { listContracts } from '../../specs/contracts/store.ts'
import { twoWaysOn } from '../../specs/two-ways.ts'
import { detailJson } from '../../specs/work-items/routes.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { readsMap } from './list-terms.ts'
import { statusWord } from './list-work-items.ts'
import { authorizeAction, canDo, findOne, findVisibleItem, inOrg, itemUrl, organisationsOf, planUrl, requireScope } from './lookup.ts'

/** The item's own acceptance lines, then each linked criterion as `<id>: <text>` (the id alone when its text is gone). */
export function acceptanceOf(own: readonly string[], criteria: readonly WorkItemCriterion[]): string[] {
  const linked = criteria.map((c) => (c.text ? `${criterionName(c)}: ${c.text}` : c.id))
  return [...own, ...linked].map((t) => t.slice(0, 4000)).slice(0, acceptanceMax)
}

type Answer = SpecsMcpToolOutput<'get_work_item'>

const isOpen = (item: { status: Answer['status'] }): boolean => item.status !== 'done' && item.status !== 'canceled'

const acceptanceMax = WORK_ITEM_LIMITS.acceptanceLines + WORK_ITEM_LIMITS.requirementIds

const dependencyRef = (d: Pick<DependencyView, 'key' | 'title' | 'status' | 'statusName'>) => ({ key: d.key, title: d.title, status: d.status, statusName: d.statusName ?? statusWord(d.status) })

/** What the words of the brief mean goes to whoever may read the company map, as in `list_terms`. */
const briefFor = async (deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx): Promise<Pick<BriefOptions, 'logger' | 'words' | 'twoWays'>> =>
  ({ logger: ctx.log, twoWays: twoWaysOn(deps.app.flags, tx.orgId, ctx.principal.userId), words: (await readsMap(tx, ctx)) ? { flagEnabled: (key, who) => deps.app.flags.isEnabled(key, who), now: deps.app.now } : undefined })

/** What an agent needs to do every task of the story that is left; null when none is. */
async function wholeStoryAnswer(deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, row: WorkItemRow, story: StoryOfItem): Promise<Pick<Answer, 'brief' | 'acceptance' | 'dependencies'> | null> {
  const rows = await readItemsByIds(tx, story.items.map((i) => i.id))
  const items = story.items.flatMap((i) => rows.find((r) => r.id === i.id) ?? [])
  const left = items.filter(isOpen)
  const [first] = left
  if (!first) return null
  const spec = row.specId ? await specInfo(tx, row.specId) : null
  const about = await storyBriefOf(tx, spec, { id: story.id, title: story.title }, first, items)
  const own = new Set(items.map((i) => i.id))
  const waitsFor = new Map<string, DependencyView>()
  for (const item of left) for (const d of (await dependenciesOf(tx, item.id)).waitsFor) if (!own.has(d.id)) waitsFor.set(d.id, d)
  const brief = await buildBrief(tx, { item: itemJson(first), spec, criteria: about.criteria, waitsFor: [...waitsFor.values()], story: about }, ctx.principal.userId, await briefFor(deps, ctx, tx))
  return {
    brief,
    acceptance: acceptanceLines({ criteria: about.criteria, acceptance: [] }, about.tasks).map((t) => t.slice(0, 4000)).slice(0, acceptanceMax),
    dependencies: [...waitsFor.values()].slice(0, WORK_ITEM_LIMITS.dependenciesPerItem).map(dependencyRef),
  }
}

/** The agent in the cloud that has the item, and where the person can ask for one. */
async function cloudAnswer(deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, org: McpOrganisation, row: WorkItemRow, projectKey: string, story: StoryOfItem | undefined): Promise<Pick<Answer, 'cloudRun' | 'startInCloud'>> {
  const run = await activeRunOfItem(tx, row.id)
  if (run) {
    const status = run.status as NonNullable<Answer['cloudRun']>['status']
    return { cloudRun: { status, requestedBy: run.requestedByName ? run.requestedByName.slice(0, 200) : null, createdAt: run.createdAt.toISOString(), waitsFor: run.waitsFor, ...(run.heldBy ? { heldBy: run.heldBy } : {}) } }
  }
  const { userId } = ctx.principal
  if (!isOpen(row) || !deps.app.flags.isEnabled('specs.run_in_cloud', { orgId: org.id, userId })) return {}
  if (!(await canDo(deps, tx, ctx.actor, 'workItem.write', { projectId: row.projectId }))) return {}
  // somebody with a part of the project only gets none of its repositories
  const project = await findLiveProject(tx, row.projectId)
  if (!project || (await effectiveAccess(tx, { userId }, project)).areas) return {}
  return { startInCloud: { item: `${itemUrl(deps, org.slug, projectKey, workItemKey(projectKey, row.number))}?runInCloud=1`, story: story ? planUrl(deps, org.slug, projectKey, story.specSlug, [story.id]) : null } }
}

/** The item `itemId` of `org` as `get_work_item` answers it (in `tx`, checked already). */
export async function workItemAnswer(deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, org: McpOrganisation, itemId: string, opts: { wholeStory?: boolean } = {}): Promise<Answer> {
  const row = await readItem(tx, itemId)
  const project = row ? await getProject(tx, row.projectId) : null
  if (!row || !project) throw new McpToolFailure('not_found', 'The work item was not found, or you cannot open it.')
  const detail = await detailJson(tx, row, { brief: { viewerId: ctx.principal.userId, ...(await briefFor(deps, ctx, tx)) } })
  const spec = row.specId ? await getSpecRow(tx, row.specId) : null
  const specDocs = spec ? (await specView(tx, spec)).documents : []
  const contracts = spec ? await listContracts(tx, spec.id) : []
  const specRepo = spec?.repositoryId ? await getRepository(tx, spec.repositoryId) : null
  const repos = await listRepositories(tx, row.projectId, { limit: PROJECT_REPOSITORIES_MAX })
  // WI-3: the Context the person may read (the brief's "Context" and "Reference files" name the same)
  const context = await readContext(tx, await contextReader(tx, ctx.principal.userId, row.projectId), { id: row.id, projectId: row.projectId })
  const key = detail.key
  const story = spec ? (await storiesOfItems(tx, [spec.id])).get(row.id) : undefined
  const whole = opts.wholeStory && story ? await wholeStoryAnswer(deps, ctx, tx, row, story) : null
  const cloud = await cloudAnswer(deps, ctx, tx, org, row, project.key, story)
  return {
    organisation: org.slug,
    project: { id: project.id, key: project.key, name: project.name },
    id: row.id,
    key,
    title: row.title,
    status: row.status,
    statusName: row.statusName ?? statusWord(row.status),
    priority: row.priority,
    type: row.type,
    assignee: row.assigneeId ? { id: row.assigneeId, name: row.assigneeName ? row.assigneeName.slice(0, 200) : null } : null,
    blockedReason: row.blockedReason,
    labels: row.labels.map((l) => l.name),
    startDate: row.startDate,
    dueDate: row.dueDate,
    ...(row.fromPast ? { fromPast: true as const } : {}),
    brief: detail.brief ?? '',
    acceptance: acceptanceOf(row.acceptance, detail.criteria ?? []),
    dependencies: (detail.waitsFor ?? []).map(dependencyRef),
    links: (detail.links ?? []).map((l) =>
      l.kind === 'pull_request'
        ? { kind: l.kind, url: l.ref.url, state: l.ref.state ?? null, title: l.ref.title ?? null }
        : l.kind === 'external'
          ? { kind: l.kind, url: l.ref.url, state: null, title: l.ref.title }
          : { kind: l.kind, url: l.ref.url ?? null, state: null, title: null },
    ),
    context: context.links.map((l) => ({
      kind: l.kind,
      id: l.targetId,
      title: l.title,
      key: l.key,
      status: l.status,
      documentKind: l.document?.kind ?? null,
      spec: l.document?.specSlug ?? null,
      heading: l.heading?.text ?? null,
    })),
    spec: spec
      ? {
          slug: spec.slug,
          title: spec.title,
          repository: specRepo && !specRepo.removed ? specRepo.fullName : null,
          // DSI-1: its API contracts follow, by file name
          documents: [...specDocs.map((d) => ({ id: d.id, kind: d.kind, revision: d.revision })), ...contracts.map((c) => ({ id: c.id, kind: 'contract' as const, name: c.name, revision: c.revision }))],
        }
      : null,
    ...(story
      ? {
          story: {
            id: story.id,
            title: story.title,
            tasks: story.items.slice(0, SPECS_MCP_LIMITS.storyTasks).map((i) => ({
              ...dependencyRef(i),
              assignee: i.assigneeId ? { id: i.assigneeId, name: i.assigneeName ? i.assigneeName.slice(0, 200) : null } : null,
            })),
            ...(story.items.length > SPECS_MCP_LIMITS.storyTasks ? { moreTasks: story.items.length - SPECS_MCP_LIMITS.storyTasks } : {}),
          },
        }
      : {}),
    ...cloud,
    repositories: repos.items.filter((r) => !r.removed).map((r) => ({ fullName: r.fullName, defaultBranch: r.defaultBranch })),
    url: itemUrl(deps, org.slug, project.key, key),
    version: row.version,
    ...whole,
  }
}

export const getWorkItemTool = defineSpecsTool('get_work_item', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'get_work_item', `The work item ${input.item}`, (tx) => findVisibleItem(deps, tx, ctx.actor, input.item))
  const result = await inOrg(deps, ctx, found.org, 'get_work_item', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'project.view', { projectId: found.hit.projectId })
    return workItemAnswer(deps, ctx, tx, found.org, found.hit.id, { wholeStory: input.wholeStory === true })
  })
  return { result, text: result.brief || `**${result.key}** ${result.title}` }
})
