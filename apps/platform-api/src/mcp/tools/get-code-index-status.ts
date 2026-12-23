/**
 * `get_code_index_status` (BRN-1.1, BRN-1 step 2): whether the code of a project's connected repositories can be read,
 * as the project's agent workspace indexes it (SAG-07, docs/cloud/code-index.md). Reverse engineering reads it first and
 * stops when no repository is connected (saying to connect one) or when one is not indexed yet (naming it).
 *
 * Per connected repository (`spec_project_repositories`, oldest first): its code index state, the files indexed, the
 * commit and the last failure, read as fresh as the runner can say (code-index/status.ts: asked while the agent
 * workspace runs, as during a chat turn; else what platform-api kept, `cached`). A repository the agent workspace does
 * not check out yet is `not_indexed`: the workspace is made on the project's first chat or agent job and takes a
 * repository connected later at its next one. `ready` is true when at least one repository is connected and every one
 * is `ready`. While OPS-16's `specs.code_index` is off the answer is `paused`, with no runner call and nothing ready.
 *
 * CIX-1: a repository with an index also says which files the index did not take, by reason, as the runner counted them
 * (`leftOut`; null until it did).
 *
 * RPO-6: a large repository can be indexed in part (`truncated`): `filesTotal` says of how many files, and `areas` which
 * folders come first. It is ready all the same; the text says what a search does not find.
 *
 * Needs `specs:read` and a role on the project (`specs.project.view`: Viewers and above, as `get_code_coverage`); a
 * project the person cannot see, or another organisation's, is not found. Repository names come from the provider:
 * the text answer gives them as code spans, and the description tells the client to treat them as data. Nothing is logged beyond the call's own record.
 */
import type { SpecsRepositoryProvider } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { codeIndexEnvOf } from '../../code-index/env.ts'
import { freshIndexRows } from '../../code-index/status.ts'
import { indexRows, workspaceState, type IndexRow, type KeptStatus } from '../../code-index/store.ts'
import { defineSpecsTool } from './define.ts'
import { codeSpan } from './code-span.ts'
import { indexedFiles, indexedPartText } from './indexed-part-text.ts'
import { leftOutText } from './left-out-text.ts'
import { findOne, findVisibleProject, inOrg, noteScope, organisationsOf, projectUrl, requireScope } from './lookup.ts'

type ToolState = 'not_indexed' | 'unknown' | 'idle' | 'indexing' | 'ready' | 'error'

interface Connected {
  repositoryId: string
  fullName: string
  provider: SpecsRepositoryProvider
  removed: boolean
}

export interface CodeIndexStatusRepository {
  repositoryId: string
  fullName: string
  provider: SpecsRepositoryProvider
  removed: boolean
  state: ToolState
  filesIndexed: number
  filesTotal: number | null
  truncated: boolean
  areas: KeptStatus['areas']
  leftOut: KeptStatus['leftOut']
  commit: string | null
  pendingPushes: number
  lastError: { code: string; message: string } | null
  indexedAt: string | null
}

/** A connected repository with the agent workspace's row for it, or `not_indexed` without one. */
export function repositoryStatus(repo: Connected, row: IndexRow | undefined): CodeIndexStatusRepository {
  const s = row?.status ?? null
  return {
    repositoryId: repo.repositoryId,
    fullName: repo.fullName,
    provider: repo.provider,
    removed: repo.removed,
    state: row ? (s?.state ?? 'unknown') : 'not_indexed',
    filesIndexed: s?.fileCount ?? 0,
    filesTotal: s?.fileTotal ?? null,
    truncated: s?.truncated ?? false,
    areas: s?.areas ?? [],
    leftOut: s?.leftOut ?? null,
    commit: row?.commit ?? null,
    pendingPushes: row?.pendingCommit ? Math.max(1, row.pendingPushes) : 0,
    lastError: s?.lastError ? { code: s.lastError.code, message: s.lastError.message } : null,
    indexedAt: s?.updatedAt ? new Date(s.updatedAt).toISOString() : null,
  }
}

const files = (n: number) => `${n.toLocaleString('en-US')} file${n === 1 ? '' : 's'}`

const part = (r: CodeIndexStatusRepository) => ({ files: r.filesIndexed, total: r.filesTotal, areas: r.areas })

const sentence = (text: string) => (text ? ` ${text}` : '')

/** One repository's line of the text answer. */
function repositoryLine(r: CodeIndexStatusRepository): string {
  const name = codeSpan(r.fullName)
  if (r.removed) return `- ${name}: removed from the organisation's GitHub App installation, so it is not read: an organisation admin reconnects it.`
  const pending = r.pendingPushes > 0 ? ` ${r.pendingPushes} push${r.pendingPushes === 1 ? '' : 'es'} since then wait for the agent workspace to start.` : ''
  switch (r.state) {
    case 'ready':
      return `- ${name}: ready, ${r.truncated ? indexedFiles(part(r)) : files(r.filesIndexed)} indexed${r.commit ? ` at ${r.commit.slice(0, 7)}` : ''}.${r.truncated ? ` ${indexedPartText(part(r))}` : ''}${sentence(leftOutText(r.leftOut, 'indexed'))}${pending}`
    case 'indexing':
      return `- ${name}: still indexing${r.filesIndexed > 0 ? ` (${files(r.filesIndexed)} so far)` : ''}.`
    case 'error':
      return `- ${name}: the last update of its index failed (${r.lastError ? `${r.lastError.code}: ${r.lastError.message}` : 'no reason given'})${r.commit ? `; the index at ${r.commit.slice(0, 7)} still answers` : ''}.`
    case 'not_indexed':
      return `- ${name}: not indexed yet: the project's agent workspace checks it out at the project's next chat turn or agent job, then indexes it.`
    default:
      return `- ${name}: not indexed yet: the project's agent workspace indexes it when it runs.${pending}`
  }
}

/** The Markdown answer: what is connected and ready, and what to do when nothing or not everything is. */
export function codeIndexStatusText(projectKey: string, settingsUrl: string, answer: { ready: boolean; paused: boolean; cached: boolean; repositories: CodeIndexStatusRepository[] }): string {
  if (answer.repositories.length === 0) {
    return `${projectKey} has no connected repository, so there is no code to read. A project admin connects one in the project's settings (${settingsUrl}); its code can be read once it is indexed.`
  }
  const out = [`Code index of the repositories connected to ${projectKey}${answer.cached ? ' (the last status kept: the agent workspace is not running, or did not answer)' : ''}:`]
  for (const r of answer.repositories) out.push(repositoryLine(r))
  if (answer.paused) out.push('The code index is switched off for the organisation, so no repository counts as ready: an operator turns it back on.')
  else if (answer.ready) out.push('Every connected repository is indexed: its code can be read.')
  else {
    const waiting = answer.repositories.filter((r) => r.removed || r.state !== 'ready').map((r) => codeSpan(r.fullName))
    out.push(`Not ready: ${waiting.join(', ')}. Work that reads the whole codebase waits until ${waiting.length === 1 ? 'it is' : 'they are'} indexed.`)
  }
  return out.join('\n')
}

export const getCodeIndexStatusTool = defineSpecsTool('get_code_index_status', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'get_code_index_status', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const project = found.hit
  const paused = !deps.app.flags.isEnabled('specs.code_index', { orgId: found.org.id })
  const seen = await inOrg(deps, ctx, found.org, 'get_code_index_status', async (tx) => {
    const connected = await tx.named('mcp.code_index_status.repositories')<Connected>`
      select r.id as "repositoryId", r.full_name as "fullName", r.provider, (r.removed_at is not null) as removed
      from spec_project_repositories c
      join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
      where c.org_id = ${tx.orgId} and c.project_id = ${project.id}
      order by c.created_at, c.id
      limit ${SPECS_MCP_LIMITS.codeIndexRepositories}`
    const [row] = await tx.named('mcp.code_index_status.workspace')<{ workspaceId: string | null }>`
      select agent_workspace_id as "workspaceId" from spec_projects where org_id = ${tx.orgId} and id = ${project.id}`
    const workspaceId = row?.workspaceId ?? null
    const ws = workspaceId ? await workspaceState(tx, workspaceId) : null
    const rows = ws && workspaceId ? (await indexRows(tx, workspaceId)).filter((r) => !r.removed) : []
    return { connected, workspaceId: ws ? workspaceId : null, running: ws?.state === 'running', rows }
  })
  noteScope(ctx, found.org, project.id)
  let rows = seen.rows
  // paused: the kept states, the runner not asked
  let cached = paused || seen.workspaceId === null || !seen.running
  if (!paused && seen.workspaceId && seen.running && seen.connected.length > 0) {
    const fresh = await freshIndexRows(codeIndexEnvOf(deps.app), deps.app.logger, { orgId: found.org.id, workspaceId: seen.workspaceId, userId: ctx.principal.userId }, { running: true, rows })
    rows = fresh.rows
    cached = fresh.cached
  }
  const repositories = seen.connected.map((c) => repositoryStatus(c, rows.find((r) => r.repositoryId === c.repositoryId)))
  const ready = !paused && repositories.length > 0 && repositories.every((r) => !r.removed && r.state === 'ready')
  const answer = { ready, paused, cached, repositories }
  const settingsUrl = `${projectUrl(deps, found.org.slug, project.key)}/settings/repositories`
  return { result: { project: { id: project.id, key: project.key, name: project.name }, ...answer }, text: codeIndexStatusText(project.key, settingsUrl, answer) }
})
