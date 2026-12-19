/**
 * CAG-1: what the five write tools for coding agents share (`create_work_item`, `update_work_item`,
 * `create_knowledge_note`, `suggest_knowledge_change`, `create_feedback_theme`).
 *
 * - The kill switch `specs.coding_agent_writes` (per organisation and person): while it is off each of them answers
 *   `feature_disabled` before it reads or writes anything. The other tools, and the same changes in the web app, keep
 *   working.
 * - They are every client's but the Ask the agent chat's: its allow-list (client-tools.ts) does not hold them, so a
 *   chat turn, an automation's run and a test agent turn are refused (`forbidden`). The chat proposes instead (AGT-2.2).
 * - A work item as the two work item tools answer it (`workItemWritten`).
 *
 * Every change goes through the service the web app's routes use, as the person through the client: source `mcp`, the
 * client's name on the history, the comment or the suggestion, the person's role on the project, SPC-04's and SPC-10's
 * limits, and the endpoint's 60 writes an hour of a sign-in (limits.ts). Each call is audited as `mcp.tool_called`
 * (audit.ts), besides the audit rows the services write.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { ApiError } from '../../http/errors.ts'
import { dependenciesOf, keyOf, type WorkItemRow } from '../../specs/work-items/records.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'
import { statusWord } from './list-work-items.ts'
import { itemUrl } from './lookup.ts'

export const CODING_AGENT_WRITES_FLAG = 'specs.coding_agent_writes'

/** `feature_disabled` while the kill switch is off for the organisation and the person. */
export function requireCodingAgentWrites(deps: McpToolDeps, ctx: McpToolContext, org: Pick<McpOrganisation, 'id'>): void {
  if (!deps.app.flags.isEnabled(CODING_AGENT_WRITES_FLAG, { orgId: org.id, userId: ctx.principal.userId })) {
    throw new McpToolFailure('feature_disabled', 'Writing work items, knowledge notes and feedback themes through MCP is turned off for now: ask a person to make the change in the web app.', {
      flag: CODING_AGENT_WRITES_FLAG,
    })
  }
}

type WorkItemWritten = SpecsMcpToolOutput<'create_work_item'>['item']

/** The item as the work item tools answer it: its fields, the keys it waits for and its page. */
export async function workItemWritten(deps: McpToolDeps, tx: OrgTx, org: Pick<McpOrganisation, 'slug'>, row: WorkItemRow): Promise<WorkItemWritten> {
  const specs = row.specId ? await tx.named('mcp.coding_agent.spec_slug')<{ slug: string }>`select slug from specs where id = ${row.specId} and org_id = ${tx.orgId}` : []
  const { waitsFor } = await dependenciesOf(tx, row.id)
  const key = keyOf(row)
  return {
    id: row.id,
    key,
    title: row.title,
    status: row.status,
    statusName: row.statusName ?? statusWord(row.status),
    type: row.type,
    priority: row.priority,
    spec: specs[0]?.slug ?? null,
    labels: row.labels.map((l) => l.name),
    dependsOn: waitsFor.map((d) => d.key),
    version: row.version,
    url: itemUrl(deps, org.slug, row.projectKey, key),
  }
}

/**
 * SPC-10's field refusals (400 `validation_failed` naming `body.<field>`, such as a title of an item a task line owns
 * or a parent of another project) as `invalid_input` under the tool's own argument names; anything else is passed on.
 */
export function asToolArguments(err: unknown, names: Readonly<Record<string, string>> = {}): unknown {
  if (!(err instanceof ApiError) || err.code !== 'validation_failed' || !Array.isArray(err.details)) return err
  const issues = (err.details as Array<{ path?: unknown; message?: unknown }>).map((issue) => {
    const field = typeof issue.path === 'string' ? issue.path.replace(/^body\./, '').replace(/^description\./, '') : ''
    return `${names[field] ?? field}: ${typeof issue.message === 'string' ? issue.message : 'is not valid'}`
  })
  return new McpToolFailure('invalid_input', `The arguments are not valid: ${issues.join('; ')}. Nothing was changed.`, { issues })
}

/**
 * SPC-10's dependency refusals as tool errors: a loop (`dependency_cycle`, the path in `details.path`) and an item of
 * another project are the arguments' fault (`invalid_input`); anything else is passed on.
 */
export function dependencyFailure(err: unknown, ref: string, argument: 'dependsOn' | 'addDependencies'): unknown {
  if (err instanceof ApiError && err.code === 'dependency_cycle') {
    const path = Array.isArray((err.details as { path?: unknown } | undefined)?.path) ? ((err.details as { path: string[] }).path) : []
    return new McpToolFailure('invalid_input', `Waiting for ${ref} would make a loop${path.length > 0 ? ` (${path.join(' → ')})` : ''}: nothing was changed.`, { reason: 'dependency_cycle', path })
  }
  return asToolArguments(err, { waitsFor: `${argument} (${ref})` })
}
