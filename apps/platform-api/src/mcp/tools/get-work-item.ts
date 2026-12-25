/**
 * `get_work_item` (HND-01 step 4): one item by key or id with what an agent needs to start: its fields, SPC-10's
 * Markdown brief (also the text answer), the acceptance criteria, what it waits for, its links, its Context (WI-3:
 * what the person may read of it), its spec with the spec's documents, and the project's connected repositories.
 */
import type { OrgTx } from '@nexgile/db'
import { WORK_ITEM_LIMITS, type WorkItemCriterion } from '@nexgile/platform-client'
import type { SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { getRepository, listRepositories, specView } from '../../specs/reads.ts'
import { getProject, getSpecRow } from '../../specs/store.ts'
import { contextReader, readContext } from '../../specs/work-items/context.ts'
import { criterionName, readItem } from '../../specs/work-items/records.ts'
import { listContracts } from '../../specs/contracts/store.ts'
import { detailJson } from '../../specs/work-items/routes.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { statusWord } from './list-work-items.ts'
import { authorizeAction, findOne, findVisibleItem, inOrg, itemUrl, organisationsOf, requireScope } from './lookup.ts'

/** The item's own acceptance lines, then each linked criterion as `<id>: <text>` (the id alone when its text is gone). */
export function acceptanceOf(own: readonly string[], criteria: readonly WorkItemCriterion[]): string[] {
  const linked = criteria.map((c) => (c.text ? `${criterionName(c)}: ${c.text}` : c.id))
  return [...own, ...linked].map((t) => t.slice(0, 4000)).slice(0, WORK_ITEM_LIMITS.acceptanceLines + WORK_ITEM_LIMITS.requirementIds)
}

/** The item `itemId` of `org` as `get_work_item` answers it (in `tx`, checked already). */
export async function workItemAnswer(deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, org: McpOrganisation, itemId: string): Promise<SpecsMcpToolOutput<'get_work_item'>> {
  const row = await readItem(tx, itemId)
  const project = row ? await getProject(tx, row.projectId) : null
  if (!row || !project) throw new McpToolFailure('not_found', 'The work item was not found, or you cannot open it.')
  const detail = await detailJson(tx, row, { brief: { viewerId: ctx.principal.userId, logger: ctx.log } })
  const spec = row.specId ? await getSpecRow(tx, row.specId) : null
  const specDocs = spec ? (await specView(tx, spec)).documents : []
  const contracts = spec ? await listContracts(tx, spec.id) : []
  const specRepo = spec?.repositoryId ? await getRepository(tx, spec.repositoryId) : null
  const repos = await listRepositories(tx, row.projectId, { limit: 100 })
  // WI-3: the Context the person may read (the brief's "Context" and "Reference files" name the same)
  const context = await readContext(tx, await contextReader(tx, ctx.principal.userId, row.projectId), { id: row.id, projectId: row.projectId })
  const key = detail.key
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
    brief: detail.brief ?? '',
    acceptance: acceptanceOf(row.acceptance, detail.criteria ?? []),
    dependencies: (detail.waitsFor ?? []).map((d) => ({ key: d.key, title: d.title, status: d.status, statusName: d.statusName ?? statusWord(d.status) })),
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
    repositories: repos.items.filter((r) => !r.removed).map((r) => ({ fullName: r.fullName, defaultBranch: r.defaultBranch })),
    url: itemUrl(deps, org.slug, project.key, key),
    version: row.version,
  }
}

export const getWorkItemTool = defineSpecsTool('get_work_item', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'get_work_item', `The work item ${input.item}`, (tx) => findVisibleItem(deps, tx, ctx.actor, input.item))
  const result = await inOrg(deps, ctx, found.org, 'get_work_item', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'project.view', { projectId: found.hit.projectId })
    return workItemAnswer(deps, ctx, tx, found.org, found.hit.id)
  })
  return { result, text: result.brief || `**${result.key}** ${result.title}` }
})
