/**
 * CIX-5: which folders of a connected repository count as its own code (`code-rules.ts` has the rules).
 *
 * GET  …/spec-projects/:projectId/repositories/:repositoryId/code-rules            specs.codeRules.get       specs.project.view
 * PUT  …/spec-projects/:projectId/repositories/:repositoryId/code-rules            specs.codeRules.set       specs.repositories.manage
 * POST …/spec-projects/:projectId/repositories/:repositoryId/code-rules/note-seen  specs.codeRules.noteSeen  specs.repositories.manage
 *
 * The list has the folders that the rules or the project's choices speak of on the default branch, at most 200: those
 * with a choice first, then those with the most files. It reads what the code coverage reads (the same cached tree), so
 * it answers an `error` like it, with the project's choices alone, when the repository cannot be read.
 *
 * A choice is for one folder: `count` (whatever the rules say), `leave_out`, or null, which takes the choice back. The
 * deepest folder with a choice decides. At most 100 choices of a repository (422 `limit_reached`). 409 `conflict` with
 * `details.reason`: `folder_not_found` (not on the default branch, when its list was read whole), `never_counted`
 * (`node_modules` and the like, which nothing enters) and `ignore_file` (`.nexgileignore` leaves the folder out, and it
 * wins). While `specs.code_rules` is off a choice answers 403 `feature_disabled`.
 *
 * Audit: `specs.repository.code_rules_changed` with the kind of the choice; never the folder, which is the
 * organisation's data. Both changes also put away the note about the changed coverage figure.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_RULE_LIMITS, type CodeCoverageError, type CodeRuleFolder, type CodeRules, type SPECS_DESIGN_DOCS_ROUTES } from '@nexgile/platform-client'
import { skippedDirOf } from '@nexgile/shared/codebase-index/file-rules'
import { cleanFolderPath, type FolderChoice, type FolderChoiceKind, type RuleFolder } from '@nexgile/shared/codebase-index/repository-rules'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { githubUnavailable } from '../../modules/git/handlers.ts'
import { GitHubNotFoundError } from '../../modules/git/github/client.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { actorOf, OWN_AUDIT, projectResource, specsContext, WRITES } from '../http.ts'
import { touchProject } from '../store.ts'
import type { ProjectRepository, RepositoryCode } from './code-rules.ts'
import { headCode, projectRepositories, type CoverageEnv } from './coverage.ts'
import { failureOf } from './link-check.ts'
import type { RepositoryTree } from './tree-cache.ts'

type CodeRuleRoutes = 'specs.codeRules.get' | 'specs.codeRules.set' | 'specs.codeRules.noteSeen'

/** The coverage's own limit: both read the same tree. */
const RULE_READS: readonly RateLimitRule[] = [{ key: 'user', limit: CODE_RULE_LIMITS.requestsPerMinute, windowSeconds: 60 }]

const NOT_CONNECTED = 'The repository is not connected to this project.'

async function connection(env: CoverageEnv, orgId: string, projectId: string, repositoryId: string): Promise<ProjectRepository> {
  const repositories = await env.db.withOrg(orgId, (tx) => projectRepositories(tx, projectId), { name: 'specs.code_rules.repository' })
  const repo = repositories.find((r) => r.id === repositoryId.toLowerCase())
  if (!repo) throw new ApiError('not_found', NOT_CONNECTED)
  return repo
}

/** Why nothing is read of the repository, before the host is asked; null when it can be. */
function unreadable(env: CoverageEnv, orgId: string, repo: ProjectRepository): CodeCoverageError | null {
  if (!env.enabled(orgId)) return 'paused'
  if (repo.provider !== 'github') return 'not_supported'
  if (repo.removed) return 'repository_removed'
  return env.githubConfigured ? null : 'github_unavailable'
}

const folderJson = (f: RuleFolder): CodeRuleFolder => ({
  path: f.path,
  reason: f.verdict === 'indexed' ? null : f.verdict,
  cause: f.cause as CodeRuleFolder['cause'],
  sign: f.sign,
  files: f.files,
  code: f.code,
  partial: f.partial,
  choice: f.choice,
})

/** A choice where the repository's files are not known. */
const choiceJson = (c: FolderChoice): CodeRuleFolder => ({
  path: c.folder,
  reason: c.choice === 'count' ? null : 'setting',
  cause: 'setting',
  sign: null,
  files: 0,
  code: 0,
  partial: false,
  choice: c.choice,
})

/** The folders of one connected repository (see the file comment). */
export async function codeRulesView(env: CoverageEnv, orgId: string, repo: ProjectRepository): Promise<CodeRules> {
  const enabled = env.codeRules(orgId)
  const none = (error: CodeCoverageError): CodeRules => ({
    repositoryId: repo.id,
    enabled,
    commitSha: null,
    folders: repo.codeFolders.map(choiceJson),
    foldersTruncated: false,
    truncated: false,
    error,
  })
  const why = unreadable(env, orgId, repo)
  if (why) return none(why)
  let read: { tree: RepositoryTree; code: RepositoryCode }
  try {
    read = await headCode(env, orgId, repo)
  } catch (err) {
    const f = failureOf(err, env.now())
    env.logger.warn('The folders of a repository could not be read', { event: 'specs.code_rules.repository_failed', repository_id: repo.id, error: f.error, github_status: f.githubStatus })
    return none(f.error === 'no_repository' ? 'repository_removed' : f.error)
  }
  // while the switch is off no choice holds, but the ones made are kept and shown
  const rows = [...(enabled ? [] : repo.codeFolders.map(choiceJson)), ...read.code.folders().map(folderJson)]
  const ordered = [...rows.filter((f) => f.choice !== null), ...rows.filter((f) => f.choice === null)]
  return {
    repositoryId: repo.id,
    enabled,
    commitSha: read.tree.commitSha,
    folders: ordered.slice(0, CODE_RULE_LIMITS.folders),
    foldersTruncated: ordered.length > CODE_RULE_LIMITS.folders,
    truncated: read.tree.truncated,
    error: null,
  }
}

const refused = (reason: 'folder_not_found' | 'never_counted' | 'ignore_file' | 'repository_removed', message: string) => new ApiError('conflict', message, { details: { reason } })

/** Refuses a choice that could not hold. GitHub's failures are answered: a folder nobody could look up is not saved. */
async function checkFolder(env: CoverageEnv, orgId: string, repo: ProjectRepository, folder: string): Promise<void> {
  if (skippedDirOf(`${folder}/`) !== null) throw refused('never_counted', 'Files in this folder are never read, so there is nothing to choose.')
  const why = unreadable(env, orgId, repo)
  if (why === 'repository_removed') throw refused('repository_removed', 'The repository is not on GitHub any more.')
  // nothing is read from the host now, or it cannot be asked (GitLab): the folder is taken as it was written
  if (why) return
  let read: { tree: RepositoryTree; code: RepositoryCode }
  try {
    read = await headCode(env, orgId, repo)
  } catch (err) {
    if (err instanceof GitHubNotFoundError) throw refused('repository_removed', 'The repository or its default branch is not on GitHub.')
    githubUnavailable(err, env.now())
  }
  if (!read.tree.folders.has(folder) && !read.tree.truncated) throw refused('folder_not_found', 'The default branch has no such folder.')
  if (read.code.folders().some((f) => f.cause === 'ignore_file' && !f.partial && (f.path === folder || folder.startsWith(`${f.path}/`)))) {
    throw refused('ignore_file', 'The repository leaves this folder out in .nexgileignore, which always holds.')
  }
}

/** Writes one choice; false when nothing changed. The row is locked, so two people's choices are both kept. */
async function writeChoice(tx: OrgTx, repo: Pick<ProjectRepository, 'id' | 'projectId'>, folder: string, choice: FolderChoiceKind | null, at: Date): Promise<boolean> {
  const rows = await tx.named('specs.code_rules.lock')<{ folders: FolderChoice[] }>`
    select code_folders as folders from spec_project_repositories where org_id = ${tx.orgId} and id = ${repo.id} and project_id = ${repo.projectId} for update`
  const current = rows[0]?.folders
  if (!current) throw new ApiError('not_found', NOT_CONNECTED)
  if ((current.find((c) => c.folder === folder)?.choice ?? null) === choice) return false
  const next = [...current.filter((c) => c.folder !== folder), ...(choice ? [{ folder, choice }] : [])]
  if (next.length > CODE_RULE_LIMITS.choices) {
    throw new ApiError('limit_reached', `A repository can have ${CODE_RULE_LIMITS.choices} folder choices; take one back first.`, { details: { limit: 'code_folders', max: CODE_RULE_LIMITS.choices } })
  }
  await tx.named('specs.code_rules.write')`
    update spec_project_repositories
    set code_folders = ${JSON.stringify(next)}::text::jsonb, code_rules_note = false, updated_at = greatest(updated_at, ${at})
    where org_id = ${tx.orgId} and id = ${repo.id}`
  return true
}

export function codeRuleHandlers(deps: AppDeps, envOf: () => CoverageEnv): Pick<Handlers<typeof SPECS_DESIGN_DOCS_ROUTES>, CodeRuleRoutes> {
  return {
    'specs.codeRules.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: RULE_READS,
      audit: null,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const env = envOf()
        return codeRulesView(env, params.orgId, await connection(env, params.orgId, params.projectId, params.repositoryId))
      },
    },

    'specs.codeRules.set': {
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: RULE_READS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const env = envOf()
        const folder = cleanFolderPath(body.folder)
        if (folder === null) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.folder', message: 'Must be a folder of the repository, such as src/vendor.' }] })
        const repo = await connection(env, params.orgId, params.projectId, params.repositoryId)
        if (body.choice) await checkFolder(env, params.orgId, repo, folder)
        const at = new Date(deps.now())
        const actor = actorOf(ctx)
        const changed = await env.db.withOrg(
          params.orgId,
          async (tx) => {
            if (!(await writeChoice(tx, repo, folder, body.choice, at))) return false
            await recordSpecsEvent(tx, specsContext(deps, ctx), {
              projectId: params.projectId,
              verb: 'specs.repository.code_rules_changed',
              objectType: 'spec_project_repository',
              objectId: repo.id,
              ...eventActor(actor),
              data: { project_id: params.projectId, git_repository_id: repo.gitRepositoryId, choice: body.choice ?? 'rules' },
              meta: actor.meta,
            })
            await touchProject(tx, params.projectId, at)
            return true
          },
          { name: 'specs.code_rules.set' },
        )
        if (changed) ctx.log.info('A folder choice of a repository changed', { event: 'specs.code_rules.changed', project_id: params.projectId, repository_id: repo.id, choice: body.choice ?? 'rules' })
        return codeRulesView(env, params.orgId, await connection(env, params.orgId, params.projectId, params.repositoryId))
      },
    },

    'specs.codeRules.noteSeen': {
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: 'puts a note of the Design page away; no setting changes' },
      async handle(_ctx, { params }) {
        const rows = await envOf().db.withOrg(
          params.orgId,
          (tx) => tx.named('specs.code_rules.note_seen')`
            update spec_project_repositories set code_rules_note = false
            where org_id = ${tx.orgId} and project_id = ${params.projectId} and id = ${params.repositoryId} returning 1`,
          { name: 'specs.code_rules.note_seen' },
        )
        if (rows.length === 0) throw new ApiError('not_found', NOT_CONNECTED)
        return undefined
      },
    },
  }
}
