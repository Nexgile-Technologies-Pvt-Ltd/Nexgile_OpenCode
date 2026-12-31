/**
 * WIS-3, on PLT-15's internal listener under its credential, workspace and rate-limit rules (schemas: `@nexgile/platform-client`
 * internal/repository-wiki.ts):
 *
 * POST /internal/v1/runner/repository-wiki   runner.repositoryWiki   1,200 an hour per runner instance
 *
 * What the wikis of the workspace's own repositories say, for the sessions in it: the first page that a thread starts with, another
 * page, or a search. The workspace and the organisation come from the runner's credential, so no wiki of a repository that is not
 * checked out there is ever given. Where the organisation wants repositories to be read only by people who can open them at the Git
 * host, a wiki is given only for a session that works for somebody known who can (access.ts), as with the routes of the page.
 *
 * Not audited: it changes nothing. The log line has ids and numbers, never a word of a page or of what was searched.
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { RunnerWiki } from '@nexgile/platform-client/internal'
import type { OrgTx } from '@nexgile/db'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { runnerPrincipal, runnerRoute } from '../modules/runners/control-handlers.ts'
import { mayRead } from './access.ts'
import { WIKI_FLAG } from './env.ts'
import { wikiForAgent } from './for-agents.ts'

type Routes = typeof ROUTES

const NOTHING: RunnerWiki = { wikis: [], pages: [], hits: null }

const repositoriesOf = async (tx: OrgTx, workspaceId: string, fullName: string | null) =>
  (await tx.named('wiki.of_workspace')<{ id: string; fullName: string }>`
    select r.id, r.full_name as "fullName" from workspace_repositories w join repositories r on r.org_id = w.org_id and r.id = w.repository_id and r.removed_at is null
    where w.org_id = ${tx.orgId} and w.workspace_id = ${workspaceId} and (${fullName}::text is null or lower(r.full_name) = lower(${fullName}::text)) order by w.position, r.id limit 20`).map((row) => ({ ...row }))

export function wikiRunnerHandlers(deps: AppDeps): { 'runner.repositoryWiki': HandlerDef<Routes['runner.repositoryWiki']> } {
  return {
    'runner.repositoryWiki': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 1_200, windowSeconds: 3600 },
      audit: { none: 'it changes nothing: a session reads pages about the code that it has checked out' },
      async handle(ctx, { body }): Promise<RunnerWiki> {
        const { orgId, homeWorkspaceId: workspaceId, runnerInstanceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (!deps.flags.isEnabled(WIKI_FLAG, { orgId })) return NOTHING
        const all = await deps.db.withOrg(orgId, (tx) => repositoriesOf(tx, workspaceId, body.repository ?? null), { name: 'wiki.of_workspace' })
        const readable = await mayRead(deps, orgId, body.personId, all.map((repository) => repository.id))
        const repositories = all.filter((repository) => readable.has(repository.id))
        if (repositories.length === 0) return NOTHING
        const answer = await deps.db.withOrg(orgId, (tx) => wikiForAgent(tx, repositories, body), { name: 'wiki.for_agent' })
        ctx.log.info('A session read the wiki of its repositories', {
          event: 'wiki.session_read', org_id: orgId, workspace_id: workspaceId, runner_instance_id: runnerInstanceId,
          asked: body.query !== undefined ? 'search' : body.page !== undefined ? 'page' : 'first', wikis: answer.wikis.length, pages: answer.pages.length, ...(answer.hits ? { hits: answer.hits.length } : {}),
        })
        return answer
      },
    },
  }
}
