/**
 * PRQ-6: the last commits of an organisation's agents with whose name stands on each (`agent_commits`), for Settings, Git:
 *
 * GET /api/v1/orgs/:orgId/git/commits   git.commits.list   git.installation.manage (owners, admins)
 *
 * The workspaces tell of them with the runner event `session.committed`, once a commit is at the Git server. Their word counts for their
 * own workspace only: the workspace is the credential's, the repository has to be one of it, and the event names a person only while they
 * may open the workspace (runners/events.ts). Nothing is kept while the organisation has our bot, or the switch is off.
 *
 * A chat's title is for the people of its workspace. The daily sweep (jobs.ts) keeps 90 days and the newest 1,000 of each organisation.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { AGENT_COMMITS_PAGE, COMMIT_BOT_REASONS, type AgentCommits, type CommitBotReason, type CommitName, type ROUTES } from '@nexgile/platform-client'
import type { RunnerEventData } from '@nexgile/platform-client/internal'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { orgScope } from '../../../authz/authorize.ts'
import type { HandlerDef } from '../../../http/bind-routes.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { commitPage } from '../../../specs/repo-sync/host-pages.ts'
import { decodeCursor, encodeCursor } from '../../orgs/store.ts'
import { registerRunnerEventSink, type RunnerEvent } from '../../runners/event-sinks.ts'
import type { PersonGit } from './service.ts'
import { managerHere } from './sign-in-handlers.ts'
import { repositoriesHere } from './workspace.ts'

export const COMMITS_KEPT_DAYS = 90
export const COMMITS_KEPT = 1_000

const cutTitle = (title: string | undefined): string | null => {
  const one = redactSecretsInText(title ?? '').replace(/\s+/g, ' ').trim()
  return one === '' ? null : [...one].slice(0, 200).join('').slice(0, 200)
}

/** What a workspace said of commits that were made there. Returns how many are new. */
export async function keepCommits(tx: OrgTx, people: PersonGit, workspaceId: string, event: Pick<RunnerEvent, 'sessionId' | 'title' | 'userId' | 'data'>, now: Date): Promise<number> {
  const said = event.data as RunnerEventData<'session.committed'>
  if (!event.sessionId || (await people.choiceOf(tx)).identity === 'bot') return 0
  const [repository] = await repositoriesHere(tx, people.gitHubUrl(), workspaceId, said.repositoryId.toLowerCase())
  if (!repository) return 0
  const userId = said.as === 'bot' ? null : (event.userId ?? null)
  const why = said.as === 'bot' ? (COMMIT_BOT_REASONS.find((reason) => reason === said.why) ?? null) : null
  const rows = said.commits.map(({ sha, at }) => ({ id: Bun.randomUUIDv7(), sha, at: new Date(Math.min(Date.parse(at), now.getTime())).toISOString() }))
  const added = await tx.named('git.person.commits_keep')`
    insert into agent_commits (org_id, id, workspace_id, repository_id, sha, session_id, title, named_as, user_id, why, committed_at, created_at)
    select ${tx.orgId}, c.id, ${workspaceId}, ${repository.id}, c.sha, ${event.sessionId}, ${cutTitle(event.title)}, ${said.as}, ${userId}::uuid, ${why}, c.at, ${now}
    from jsonb_to_recordset(${rows}::jsonb) as c(id uuid, sha text, at timestamptz)
    on conflict (org_id, repository_id, sha) do nothing returning 1`
  return added.length
}

export function registerCommitsSink(deps: Pick<AppDeps, 'personGit' | 'now'>): () => void {
  return registerRunnerEventSink(['session.committed'], async (event, ctx) => {
    await keepCommits(ctx.tx, deps.personGit, ctx.workspaceId, event, new Date(deps.now()))
  })
}

interface Row {
  id: string
  us: string
  sha: string
  provider: string
  htmlUrl: string
  repository: string
  committedAt: Date
  as: CommitName
  why: CommitBotReason | null
  userId: string | null
  userName: string | null
  workspaceId: string
  workspaceName: string
  sessionId: string
  title: string | null
  mayOpen: boolean
}

export async function commitsShown(tx: OrgTx, userId: string, cursor: string | undefined): Promise<AgentCommits> {
  const after = decodeCursor(cursor)
  const rows = await tx.named('git.person.commits')<Row>`
    select c.id, (extract(epoch from c.committed_at) * 1000000)::bigint::text as us, c.sha, r.provider, r.html_url as "htmlUrl", r.full_name as repository, c.committed_at as "committedAt",
      c.named_as as "as", c.why, m.user_id as "userId", u.display_name as "userName", w.id as "workspaceId", w.name as "workspaceName", c.session_id as "sessionId", c.title,
      exists (select 1 from workspace_access a where a.org_id = c.org_id and a.workspace_id = c.workspace_id and a.user_id = ${userId}) as "mayOpen"
    from agent_commits c
      join workspaces w on w.id = c.workspace_id and w.state not in ('deleting', 'deleted')
      join repositories r on r.org_id = c.org_id and r.id = c.repository_id
      left join memberships m on m.org_id = c.org_id and m.user_id = c.user_id
      left join users u on u.id = m.user_id
    where c.org_id = ${tx.orgId}
      and (${after?.us ?? null}::bigint is null or (c.committed_at, c.id) < (timestamptz 'epoch' + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by c.committed_at desc, c.id desc limit ${AGENT_COMMITS_PAGE + 1}`
  const page = rows.slice(0, AGENT_COMMITS_PAGE)
  const last = page.at(-1)
  return {
    items: page.map((row) => ({
      id: row.id,
      sha: row.sha,
      url: commitPage(row, row.sha),
      repository: row.repository,
      committedAt: row.committedAt.toISOString(),
      as: row.as,
      why: row.why,
      person: row.userId ? { id: row.userId, name: row.userName ?? '' } : null,
      workspace: { id: row.workspaceId, name: row.workspaceName },
      chat: row.mayOpen ? { sessionId: row.sessionId, title: row.title } : null,
    })),
    nextCursor: rows.length > AGENT_COMMITS_PAGE && last ? encodeCursor(last.us, last.id) : null,
  }
}

/** The organisation chose our bot again. */
export async function forgetCommits(tx: OrgTx): Promise<void> {
  await tx.named('git.person.commits_forget')`delete from agent_commits where org_id = ${tx.orgId}`
}

/** Those that are too old or too many, of a workspace that is gone, or of an organisation that has our bot again. */
export async function dropCommits(tx: Tx, now: Date): Promise<number> {
  const old = await tx.named('git.person.commits_old')`
    delete from agent_commits c where c.committed_at < ${new Date(now.getTime() - COMMITS_KEPT_DAYS * 86_400_000)}
      or not exists (select 1 from org_git_settings s where s.org_id = c.org_id and s.commit_identity <> 'bot')
      or exists (select 1 from workspaces w where w.id = c.workspace_id and w.state = 'deleted') returning 1`
  const many = await tx.named('git.person.commits_many')`
    delete from agent_commits c using (
      select org_id, id from (select org_id, id, row_number() over (partition by org_id order by committed_at desc, id desc) as n from agent_commits) k where n > ${COMMITS_KEPT}
    ) k where c.org_id = k.org_id and c.id = k.id returning 1`
  return old.length + many.length
}

export function gitCommitHandlers(deps: AppDeps): { 'git.commits.list': HandlerDef<(typeof ROUTES)['git.commits.list']> } {
  return {
    'git.commits.list': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId' },
      rateLimit: { key: 'user', limit: 120, windowSeconds: 60 },
      audit: null,
      async handle(ctx, { params, query }) {
        const { userId } = managerHere(deps.personGit, ctx, params.orgId)
        return commitsShown(orgScope(ctx).tx, userId, query.cursor)
      },
    },
  }
}
