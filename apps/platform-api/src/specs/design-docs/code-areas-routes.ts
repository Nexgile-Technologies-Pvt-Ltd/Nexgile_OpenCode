/**
 * RPO-6: which folders of a connected repository are indexed first (`code-areas.ts` has the rules).
 *
 * GET …/spec-projects/:projectId/repositories/:repositoryId/code-areas  specs.codeAreas.get  specs.project.view
 * PUT …/spec-projects/:projectId/repositories/:repositoryId/code-areas  specs.codeAreas.set  specs.repositories.manage
 *
 * The answer has the project's folders, each with its files that count as code (the list and the rules of the code
 * coverage) and how many of them are indexed, and the folders it could put first. The numbers of the index are those of
 * the project's agent workspace, or of the workspace heard last. When the repository's files cannot be read it answers an
 * `error` like the coverage, with the project's folders alone.
 *
 * A save replaces the list. `previous` is the list the person saw: when somebody saved another one meanwhile it answers
 * 409 `conflict` with `details.reason` `changed`, and nothing is overwritten. A folder that is new in the list is looked
 * up: `folder_not_found` (not on the default branch, when its list was read whole) and `never_counted`
 * (`node_modules` and the like), with the folder in `details.folder`. One that was there before is taken as it is: a
 * folder that went from the repository since then must not stop a person from changing the others. While
 * `specs.code_areas` is off a save answers 403 `feature_disabled`.
 *
 * Audit: `specs.repository.code_areas_changed` with how many folders there are; never their names, which are the
 * organisation's data.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_AREA_LIMITS, type CodeArea, type CodeAreas, type CodeCoverageError, type SPECS_DESIGN_DOCS_ROUTES } from '@nexgile/platform-client'
import { skippedDirOf } from '@nexgile/shared/codebase-index/file-rules'
import { cleanFolderPath } from '@nexgile/shared/codebase-index/repository-rules'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { actorOf, OWN_AUDIT, projectResource, specsContext } from '../http.ts'
import { hostFailureOf } from '../repo-sync/host-errors.ts'
import { hostUnavailable } from '../repo-sync/host-refusals.ts'
import { touchProject } from '../store.ts'
import { areaIndexes, filesOfAreas, proposeAreas, roomOf, type AreaIndex } from './code-areas.ts'
import { connection, NOT_CONNECTED } from './code-rules-routes.ts'
import type { ProjectRepository, RepositoryCode } from './code-rules.ts'
import { coverageErrorOf, headCode, hostIn, readProject, unreadable, type CoverageEnv } from './coverage.ts'
import type { RepositoryTree } from './tree-cache.ts'

type CodeAreaRoutes = 'specs.codeAreas.get' | 'specs.codeAreas.set'

/** The coverage's own limit: both read the same tree. */
const AREA_READS: readonly RateLimitRule[] = [{ key: 'user', limit: CODE_AREA_LIMITS.requestsPerMinute, windowSeconds: 60 }]

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** How many files of each of the project's folders are indexed; nulls while the index follows another list. */
function indexedOf(repo: ProjectRepository, files: readonly number[] | null, status: AreaIndex['status']): Array<number | null> {
  if (!status || status.commit === null) return repo.codeAreas.map(() => null)
  if (!status.truncated) return files ? [...files] : repo.codeAreas.map(() => null)
  const first = status.areas.filter((a) => !a.open)
  return sameList(first.map((a) => a.folder), repo.codeAreas) ? first.map((a) => a.indexed) : repo.codeAreas.map(() => null)
}

/** The folders of one connected repository (see the file comment). */
async function codeAreasView(env: CoverageEnv, enabled: boolean, orgId: string, repo: ProjectRepository): Promise<CodeAreas> {
  const { index, linked } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const index = (await areaIndexes(tx, repo.projectId, [repo.gitRepositoryId])).get(repo.gitRepositoryId) ?? { status: null, changes: null }
      return { index, linked: (await readProject(tx, repo.projectId)).links.filter((l) => l.repositoryId === repo.id).map((l) => l.targetPath) }
    },
    { name: 'specs.code_areas.read' },
  )
  const areasOf = (files: readonly number[] | null): CodeArea[] => {
    const indexed = indexedOf(repo, files, index.status)
    return repo.codeAreas.map((path, i) => ({ path, files: files?.[i] ?? null, indexed: enabled ? indexed[i]! : null }))
  }
  const known = {
    repositoryId: repo.id,
    ...hostIn(repo),
    enabled,
    index: index.status && index.status.commit !== null ? { files: index.status.fileCount, truncated: index.status.truncated } : null,
  }
  const none = (error: CodeCoverageError): CodeAreas => ({ ...known, commitSha: null, files: null, areas: areasOf(null), proposed: [], truncated: false, error })
  const why = unreadable(env, orgId, repo)
  if (why) return none(why)
  let read: { tree: RepositoryTree; code: RepositoryCode }
  try {
    read = await headCode(env, orgId, repo, { stale: true })
  } catch (err) {
    const f = coverageErrorOf(err, env.now())
    env.logger.warn('The files of a repository could not be read', { event: 'specs.code_areas.repository_failed', repository_id: repo.id, error: f.error, github_status: f.githubStatus })
    return none(f.error)
  }
  const files: string[] = []
  for (const [path, f] of read.tree.files) if (f.type === 'blob' && !f.link && read.code.of(path, f.size).verdict === 'indexed') files.push(path)
  return {
    ...known,
    commitSha: read.tree.commitSha,
    files: files.length,
    areas: areasOf(filesOfAreas(files, repo.codeAreas)),
    proposed: enabled ? proposeAreas({ files, room: roomOf(index.status), linked, changes: index.changes, chosen: repo.codeAreas }) : [],
    truncated: read.tree.truncated,
    error: null,
  }
}

const refused = (reason: 'folder_not_found' | 'never_counted' | 'repository_removed', message: string, folder?: string) => new ApiError('conflict', message, { details: { reason, ...(folder ? { folder } : {}) } })

/** Refuses folders that could not be indexed. The host's failures are answered: a folder nobody could look up is not saved. */
async function checkFolders(env: CoverageEnv, orgId: string, repo: ProjectRepository, folders: readonly string[]): Promise<void> {
  if (folders.length === 0) return
  const never = folders.find((f) => skippedDirOf(`${f}/`) !== null)
  if (never) throw refused('never_counted', 'Files in this folder are never read, so it cannot come first.', never)
  const why = unreadable(env, orgId, repo)
  if (why === 'repository_removed') throw refused('repository_removed', 'The repository is not on its Git host any more.')
  // nothing is read from the host now, or it cannot be asked: the folders are taken as they were written
  if (why) return
  let tree: RepositoryTree
  try {
    // the newest list: a folder that was just added is not refused as unknown
    tree = (await headCode(env, orgId, repo, { stale: false })).tree
  } catch (err) {
    if (hostFailureOf(err)?.kind === 'gone') throw refused('repository_removed', 'The repository or its default branch is not on its Git host.')
    hostUnavailable(err, env.now())
  }
  const missing = tree.truncated ? undefined : folders.find((f) => !tree.folders.has(f))
  if (missing) throw refused('folder_not_found', 'The default branch has no such folder.', missing)
}

/** Writes the list; false when it is there already. The row is locked, so of two people who save at once the second is told. */
async function writeAreas(tx: OrgTx, repo: Pick<ProjectRepository, 'id' | 'projectId'>, folders: readonly string[], previous: readonly string[], at: Date): Promise<boolean> {
  const rows = await tx.named('specs.code_areas.lock')<{ areas: string[] }>`
    select code_areas as areas from spec_project_repositories where org_id = ${tx.orgId} and id = ${repo.id} and project_id = ${repo.projectId} for no key update`
  const current = rows[0]?.areas
  if (!current) throw new ApiError('not_found', NOT_CONNECTED)
  if (sameList(current, folders)) return false
  if (!sameList(current, previous)) throw new ApiError('conflict', 'Somebody changed the folders meanwhile. Read them again, then make your change.', { details: { reason: 'changed' } })
  await tx.named('specs.code_areas.write')`
    update spec_project_repositories set code_areas = ${JSON.stringify(folders)}::text::jsonb, updated_at = greatest(updated_at, ${at})
    where org_id = ${tx.orgId} and id = ${repo.id}`
  return true
}

/** The folders as they are kept, each once. */
function cleanFolders(raw: readonly string[]): string[] {
  const out: string[] = []
  raw.forEach((text, i) => {
    const folder = cleanFolderPath(text)
    if (folder === null) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.folders.${i}`, message: 'Must be a folder of the repository, such as src/billing.' }] })
    if (!out.includes(folder)) out.push(folder)
  })
  return out
}

export function codeAreaHandlers(deps: AppDeps, envOf: () => CoverageEnv): Pick<Handlers<typeof SPECS_DESIGN_DOCS_ROUTES>, CodeAreaRoutes> {
  const enabled = (orgId: string) => deps.flags.isEnabled('specs.code_areas', { orgId })
  return {
    'specs.codeAreas.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: AREA_READS,
      audit: null,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const env = envOf()
        return codeAreasView(env, enabled(params.orgId), params.orgId, await connection(env, params.orgId, params.projectId, params.repositoryId))
      },
    },

    'specs.codeAreas.set': {
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: AREA_READS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const env = envOf()
        const folders = cleanFolders(body.folders)
        const repo = await connection(env, params.orgId, params.projectId, params.repositoryId)
        await checkFolders(env, params.orgId, repo, folders.filter((f) => !repo.codeAreas.includes(f)))
        const at = new Date(deps.now())
        const actor = actorOf(ctx)
        const changed = await env.db.withOrg(
          params.orgId,
          async (tx) => {
            if (!(await writeAreas(tx, repo, folders, body.previous, at))) return false
            await recordSpecsEvent(tx, specsContext(deps, ctx), {
              projectId: params.projectId,
              verb: 'specs.repository.code_areas_changed',
              objectType: 'spec_project_repository',
              objectId: repo.id,
              ...eventActor(actor),
              data: { project_id: params.projectId, git_repository_id: repo.gitRepositoryId, folders: folders.length },
              meta: actor.meta,
            })
            await touchProject(tx, params.projectId, at)
            return true
          },
          { name: 'specs.code_areas.set' },
        )
        if (changed) ctx.log.info('The folders of a repository that are indexed first changed', { event: 'specs.code_areas.changed', project_id: params.projectId, repository_id: repo.id, folders: folders.length })
        return codeAreasView(env, enabled(params.orgId), params.orgId, await connection(env, params.orgId, params.projectId, params.repositoryId))
      },
    },
  }
}
