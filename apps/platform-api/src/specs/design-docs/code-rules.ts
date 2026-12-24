/**
 * CIX-5: which files of a connected repository are its own code, for the code coverage, the drift lists and the
 * project's setting. `RepositoryRules` (`@nexgile/shared/codebase-index/repository-rules`) decides; the code index of a
 * workspace asks the same function about the same files, so both leave out the same ones. What it needs comes from three
 * places:
 *
 * - the Git host's list of the default branch's files (the tree the link checks read) and the texts of the repository's
 *   own rule files, `.gitattributes` and `.nexgileignore` (`ruleFilesOf`: at most 40, each up to 64 KB, read once per
 *   blob);
 * - the project's choices for single folders (`spec_project_repositories.code_folders`);
 * - what only a runner sees, because it reads the files: their first lines say that a tool wrote them, or they are no
 *   text (`workspace_repositories.index_content`, reported to `runner.codeIndex.report`). The project's agent workspace
 *   is asked first, else the workspace that reported last. Before any workspace has indexed the repository those files
 *   still count.
 *
 * `specs.code_rules` (a kill switch) turns all of it off here and, with the heartbeat, on the runners. `specs.code_files`
 * (CIX-9) does the same with the larger limit for source files.
 *
 * Paths are the organisation's data: they are answered to whoever may see the project, and never logged or audited.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { CodeIndexContentReport } from '@nexgile/platform-client/internal'
import type { CodePage } from '@nexgile/platform-client'
import { classifyPath } from '@nexgile/shared/codebase-index/file-rules'
import {
  contentFactsOf,
  RepositoryRules,
  RULE_FILE_MAX_BYTES,
  ruleFilesOf,
  type CodeRules,
  type ContentFacts,
  type FolderChoice,
  type RuleFile,
  type RuleFolder,
  type RuleVerdict,
} from '@nexgile/shared/codebase-index/repository-rules'
import { blobUpTo, type GitHostClient, type RepoRef } from '../repo-sync/git-host.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import type { RepositoryTree, TreeCache } from './tree-cache.ts'
import { knownBlob } from './tree-store.ts'

/** A connected repository with what the project says of its code. */
export interface ProjectRepository extends ConnectedRepository {
  /** The address the host gave for clones; what a submodule's address is compared with (RPO-11). */
  cloneUrl: string
  codeFolders: FolderChoice[]
  /** RPO-6: the folders that are indexed first (code-areas.ts). */
  codeAreas: string[]
  /** The project had it before the rules held, and nobody put the note about its changed figure away. */
  codeRulesNote: boolean
  /** RPO-15: the connection of the repository that this one is a fork of; the documents describe that one. */
  forkOf?: string | null
}

export interface CodeRulesEnv {
  db: Db
  trees: TreeCache
  /** `specs.code_rules` for the organisation. */
  codeRules: (orgId: string) => boolean
  /** `specs.code_files` for the organisation (CIX-9): source files of up to 4 MB are indexed, others up to 512 KB. */
  codeFiles: (orgId: string) => boolean
}

/** What the rules say of the files of one repository at one commit. */
export interface RepositoryCode {
  /** The verdict on a file of the tree, or on one that is not in it (a pull request's new file). */
  of(path: string, size: number | null): RuleVerdict
  /** The folders the rules or the choices speak of, the ones with the most files first. */
  folders(): RuleFolder[]
}

const YIELD_EVERY = 5_000
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

/** The files the rules speak of: no submodule and no symbolic link, as the index's worktree has them. */
const filesOf = (tree: Pick<RepositoryTree, 'files'>): Array<{ path: string; size: number | null; sha: string }> =>
  [...tree.files].filter(([, f]) => f.type === 'blob' && !f.link).map(([path, f]) => ({ path, size: f.size, sha: f.sha }))

// ── what a runner reported ──────────────────────────────────────────────────

/** The parts of a report that are kept. A runner of before does not send every one. */
const STORED = ['generated', 'binary', 'tooLarge', 'unknownType', 'pointers', 'damaged', 'members', 'namesOnly'] as const
export type StoredContent = Required<Pick<CodeIndexContentReport, (typeof STORED)[number]>>

const storedContent = (c: Partial<StoredContent>): StoredContent => Object.fromEntries(STORED.map((part) => [part, c[part] ?? []])) as unknown as StoredContent

/** The newest usable report about a repository: which one, without its paths. */
async function contentKey(tx: OrgTx, projectId: string, gitRepositoryId: string): Promise<{ workspaceId: string; at: string } | null> {
  const rows = await tx.named('specs.code_rules.content_key')<{ workspaceId: string; at: Date }>`
    select wr.workspace_id as "workspaceId", wr.index_content_at as at
    from workspace_repositories wr
    join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id
    where wr.org_id = ${tx.orgId} and wr.repository_id = ${gitRepositoryId} and wr.index_content_at is not null and w.state not in ('deleting', 'deleted')
    order by (w.spec_project_id is not distinct from ${projectId}::uuid) desc, wr.index_content_at desc
    limit 1`
  return rows[0] ? { workspaceId: rows[0].workspaceId, at: rows[0].at.toISOString() } : null
}

async function readContent(tx: OrgTx, workspaceId: string, gitRepositoryId: string): Promise<StoredContent | null> {
  const rows = await tx.named('specs.code_rules.content')<{ content: Partial<StoredContent> | null }>`
    select index_content as content from workspace_repositories
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and repository_id = ${gitRepositoryId}`
  const c = rows[0]?.content
  return c ? storedContent(c) : null
}

/** Keeps a runner's report; false when the workspace does not check the repository out. */
export async function keepContentReport(tx: OrgTx, workspaceId: string, report: CodeIndexContentReport, at: Date): Promise<boolean> {
  // RPO-6: a runner counts the changes of the folders once a day: a report without them leaves the ones there are
  const changes = report.changes ? JSON.stringify(report.changes) : null
  const content = storedContent(report)
  const rows = await tx.named('specs.code_rules.keep_content')`
    update workspace_repositories
    set index_content = ${content as unknown as Record<string, unknown>}::jsonb, index_content_commit = ${report.commit}, index_content_at = ${at},
      index_changes = coalesce(${changes}::text::jsonb, index_changes)
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and repository_id = ${report.repositoryId}
    returning 1`
  return rows.length > 0
}

// ── the rules of a tree ─────────────────────────────────────────────────────

/** The texts of the tree's rule files; one that is too large is left out, as on the runner. */
export async function ruleFilesIn(trees: TreeCache, host: GitHostClient, ref: RepoRef, tree: Pick<RepositoryTree, 'commitSha' | 'files'>, files: ReadonlyArray<{ path: string }>): Promise<RuleFile[]> {
  const out: RuleFile[] = []
  for (const path of ruleFilesOf(files.map((f) => f.path))) {
    const file = await knownBlob(host, ref, tree, path)
    if (!file?.sha || (file.size !== null && file.size > RULE_FILE_MAX_BYTES)) continue
    const { sha } = file
    let text = trees.text(sha)
    if (text === undefined) {
      const bytes = await blobUpTo(host, ref, sha, RULE_FILE_MAX_BYTES)
      text = !bytes ? '' : new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
      trees.putText(sha, text)
    }
    if (text) out.push({ path, text })
  }
  return out
}

/** What the project says of the repository, with the kill switch. */
export function codeRulesOf(env: Pick<CodeRulesEnv, 'codeRules' | 'codeFiles'>, orgId: string, repo: Pick<ProjectRepository, 'codeFolders'>): CodeRules {
  return { ...(env.codeRules(orgId) ? { choices: repo.codeFolders } : { choices: [], off: true }), ...(env.codeFiles(orgId) ? {} : { plainFiles: true }) }
}

/** Which report of a runner the rules use; none while the switch is off. */
async function reportKey(env: CodeRulesEnv, orgId: string, repo: ProjectRepository): Promise<{ workspaceId: string; at: string } | null> {
  if (!env.codeRules(orgId)) return null
  return env.db.withOrg(orgId, (tx) => contentKey(tx, repo.projectId, repo.gitRepositoryId), { name: 'specs.code_rules.content_key' })
}

/** The facts of that report, as the rules take them. */
async function reportedContent(env: CodeRulesEnv, orgId: string, repo: ProjectRepository, reported: { workspaceId: string } | null): Promise<{ content?: ContentFacts }> {
  if (!reported) return {}
  const c = await env.db.withOrg(orgId, (tx) => readContent(tx, reported.workspaceId, repo.gitRepositoryId), { name: 'specs.code_rules.content' })
  return c ? { content: contentFactsOf({ generated: c.generated, binary: c.binary, too_large: c.tooLarge, unknown_type: c.unknownType, pointer: c.pointers, damaged: c.damaged, member: c.members, names_only: c.namesOnly }) } : {}
}

/** The texts of the tree's rule files; none while the switch is off: the figures are then the ones of before. */
async function ruleTexts(env: CodeRulesEnv, orgId: string, host: GitHostClient, repo: ProjectRepository, tree: RepositoryTree, files: ReturnType<typeof filesOf>): Promise<RuleFile[]> {
  if (!env.codeRules(orgId)) return []
  return ruleFilesIn(env.trees, host, { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, tree, files)
}

/**
 * What the rules say of each file of `tree`, the default branch's. Reads the rule files it does not have yet from the
 * host: the host's failures are thrown, because a figure without the repository's own rules would be another one.
 */
export async function repositoryCode(env: CodeRulesEnv, orgId: string, host: GitHostClient, repo: ProjectRepository, tree: RepositoryTree): Promise<RepositoryCode> {
  const rules = codeRulesOf(env, orgId, repo)
  const reported = await reportKey(env, orgId, repo)
  const key = `${repo.id}:${tree.commitSha}:${JSON.stringify([rules, reported])}`
  const hit = env.trees.codeOf(key)
  if (hit) return hit
  const files = filesOf(tree)
  const repository = new RepositoryRules({
    files: files.map((f) => f.path),
    ruleFiles: await ruleTexts(env, orgId, host, repo, tree, files),
    rules,
    blobs: true,
    ...(await reportedContent(env, orgId, repo, reported)),
  })
  // one object per different verdict, so that a tree of 100,000 files costs little to keep
  const distinct = new Map<string, RuleVerdict>()
  const verdicts = new Map<string, RuleVerdict>()
  let seen = 0
  for (const f of files) {
    if (++seen % YIELD_EVERY === 0) await breathe()
    const v = repository.verdict(f.path, f.size)
    const same = `${v.cause}\u0000${v.verdict}\u0000${v.label}\u0000${v.folder ?? ''}\u0000${v.asText ?? ''}`
    let kept = distinct.get(same)
    if (!kept) distinct.set(same, (kept = v))
    verdicts.set(f.path, kept)
  }
  let folders: RuleFolder[] | undefined
  const code: RepositoryCode = {
    of: (path, size) => verdicts.get(path) ?? repository.verdict(path, size),
    folders: () => (folders ??= repository.ruleFolders(files)),
  }
  env.trees.putCode(key, code)
  return code
}

/**
 * What the rules say of the files a change touches: the repository's files and rule files as they are on the default
 * branch, with the files the change adds, so that a library copied in by the change itself is seen as one.
 */
export async function codeOfChange(env: CodeRulesEnv, orgId: string, host: GitHostClient, repo: ProjectRepository, tree: RepositoryTree, changed: readonly string[]): Promise<Pick<RepositoryCode, 'of'>> {
  const files = filesOf(tree)
  const repository = new RepositoryRules({
    files: [...files.map((f) => f.path), ...changed.filter((p) => !tree.files.has(p))],
    ruleFiles: await ruleTexts(env, orgId, host, repo, tree, files),
    rules: codeRulesOf(env, orgId, repo),
    blobs: true,
    ...(await reportedContent(env, orgId, repo, await reportKey(env, orgId, repo))),
  })
  return { of: (path, size) => repository.verdict(path, size) }
}

/** The same where the repository's list cannot be read: the changed files' own names, the choices and the runner's report. */
export async function codeOfPaths(env: CodeRulesEnv, orgId: string, repo: ProjectRepository, changed: readonly string[]): Promise<Pick<RepositoryCode, 'of'>> {
  const repository = new RepositoryRules({ files: changed, rules: codeRulesOf(env, orgId, repo), ...(await reportedContent(env, orgId, repo, await reportKey(env, orgId, repo))) })
  return { of: (path, size) => repository.verdict(path, size) }
}

/**
 * What of a repository's figure is new since the rules hold: the whole folders that were counted before and are not any
 * more, and all files that are not. Null when nothing is.
 */
export function noLongerCounted(tree: Pick<RepositoryTree, 'files'>, code: RepositoryCode): { folders: number; files: number } | null {
  let files = 0
  for (const f of filesOf(tree)) {
    const v = code.of(f.path, f.size)
    // a file that is too large was not counted before either
    if (v.verdict !== 'indexed' && v.verdict !== 'too_large' && v.cause !== 'setting' && classifyPath(f.path, f.size) === 'indexed') files++
  }
  if (files === 0) return null
  const folders = code.folders().filter((r) => r.cause !== 'setting' && r.cause !== 'always' && !r.partial && r.code > 0).length
  return { folders, files }
}

// ── the choices of a workspace's repositories ───────────────────────────────

/**
 * The folder choices each repository of a workspace is indexed with, by its id. A project's agent workspace follows its
 * project. Any other workspace serves whoever opens it, so it follows a choice only when every project that has the
 * repository made the same one.
 */
export async function codeFoldersOfWorkspace(tx: OrgTx, workspaceId: string): Promise<Map<string, FolderChoice[]>> {
  const rows = await tx.named('specs.code_rules.workspace_folders')<{ repositoryId: string; folders: FolderChoice[] }>`
    select c.git_repository_id as "repositoryId", c.code_folders as folders
    from workspaces w
    join workspace_repositories wr on wr.org_id = w.org_id and wr.workspace_id = w.id
    join spec_project_repositories c on c.org_id = w.org_id and c.git_repository_id = wr.repository_id and (w.spec_project_id is null or c.project_id = w.spec_project_id)
    join spec_projects p on p.org_id = c.org_id and p.id = c.project_id and p.archived_at is null
    where w.org_id = ${tx.orgId} and w.id = ${workspaceId}
    order by c.git_repository_id, c.id`
  const byRepository = new Map<string, FolderChoice[][]>()
  for (const r of rows) byRepository.set(r.repositoryId, [...(byRepository.get(r.repositoryId) ?? []), r.folders])
  const out = new Map<string, FolderChoice[]>()
  for (const [repositoryId, lists] of byRepository) {
    const agreed = lists[0]!.filter((c) => lists.every((other) => other.some((o) => o.folder === c.folder && o.choice === c.choice)))
    if (agreed.length > 0) out.set(repositoryId, agreed)
  }
  return out
}

/**
 * The EBCDIC code page each repository of a workspace is read with (CIX-9), by its id. A workspace that is not a
 * project's own follows a page only when all the projects of the repository that named one named the same.
 */
export async function codePagesOfWorkspace(tx: OrgTx, workspaceId: string): Promise<Map<string, CodePage>> {
  const rows = await tx.named('specs.code_rules.workspace_code_pages')<{ repositoryId: string; pages: CodePage[] }>`
    select c.git_repository_id as "repositoryId", jsonb_agg(distinct c.code_page) as pages
    from workspaces w
    join workspace_repositories wr on wr.org_id = w.org_id and wr.workspace_id = w.id
    join spec_project_repositories c on c.org_id = w.org_id and c.git_repository_id = wr.repository_id and (w.spec_project_id is null or c.project_id = w.spec_project_id)
    join spec_projects p on p.org_id = c.org_id and p.id = c.project_id and p.archived_at is null
    where w.org_id = ${tx.orgId} and w.id = ${workspaceId} and c.code_page is not null
    group by c.git_repository_id`
  return new Map(rows.flatMap((r) => (r.pages.length === 1 && r.pages[0] ? [[r.repositoryId, r.pages[0]] as const] : [])))
}
