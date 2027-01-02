/**
 * Where a workspace has its repositories, and that a folder stays where it is when its repository is renamed (LST, #2305).
 */
import type { OrgTx } from '@nexgile/db'
import type { EarlierName } from '../git/renamed.ts'

/** Where a runner finds its repositories (RUN-03 checks out `<mountPath>`). */
export const REPOSITORY_MOUNT_ROOT = '/data/workspace'

/** A clone URL's host as one folder name (`git.example.com_8443`); `_` when the URL cannot be read. */
const hostFolder = (cloneUrl: string): string => {
  try {
    return new URL(cloneUrl).host.toLowerCase().replace(/[[\]:]/g, '_') || '_'
  } catch {
    return '_'
  }
}

/**
 * Where a runner checks each repository out: `/data/workspace/<full name>` (RUN-03; GitLab's and generic servers' paths
 * too, so the features that name `<REPOSITORY_MOUNT_ROOT>/<full name>` reach them). A GitLab or generic repository whose
 * folder would be, contain or sit inside another repository's (GitHub's `acme/api` and GitLab's `acme/api`, or GitLab's
 * `acme/platform/api` beside GitHub's `acme/platform`; Azure DevOps' and Bitbucket's likewise) goes to `/data/workspace/<host>/<path>` instead (RUN-19; GitHub's
 * owners have no dot, and a host's `:port` becomes `_port`). GitHub's repositories keep theirs.
 *
 * LST: a repository that was renamed since keeps the folder of its earlier name (`folderName`), and another one that has that name now goes
 * under its host, also on GitHub.
 */
export function repositoryMountPaths(repos: ReadonlyArray<{ provider: string; fullName: string; folderName?: string | null; cloneUrl: string }>): string[] {
  const claimed: string[] = []
  const clashes = (path: string) => claimed.some((c) => c === path || c.startsWith(`${path}/`) || path.startsWith(`${c}/`))
  const out = new Map<number, string>()
  const turn = ({ provider, folderName }: (typeof repos)[number]) => (provider === 'github' ? 0 : 2) + (folderName ? 0 : 1)
  for (const [i, r] of [...repos.entries()].sort(([i, a], [j, b]) => turn(a) - turn(b) || i - j)) {
    const name = r.folderName ?? r.fullName
    let path = `${REPOSITORY_MOUNT_ROOT}/${name}`
    // a host folder can clash too (a GitHub owner named like a host without a dot): then `<host>_2`, `<host>_3`...
    for (let n = 1; clashes(path.toLowerCase()); n++) path = `${REPOSITORY_MOUNT_ROOT}/${hostFolder(r.cloneUrl)}${n > 1 ? `_${n}` : ''}/${name}`
    claimed.push(path.toLowerCase())
    out.set(i, path)
  }
  return repos.map((_, i) => out.get(i)!)
}

/**
 * Keeps the folders of repositories that have another name from now on, in the workspaces of people: chats, workstreams, threads and what nobody
 * has committed yet live in them. So does the machine that builds an environment, whose disk others begin with (`takeFolders`). A workspace of the
 * platform's own agents clones again, under the new name.
 */
export async function keepFolders(tx: OrgTx, earlier: readonly EarlierName[]): Promise<void> {
  if (earlier.length === 0) return
  await tx.named('runners.keep_folders')`
    update workspace_repositories wr set folder_name = x.full_name
    from jsonb_to_recordset((${{ rows: earlier.map((e) => ({ id: e.id, full_name: e.fullName })) }}::jsonb) -> 'rows') as x(id uuid, full_name text), workspaces w, repositories r
    where wr.org_id = ${tx.orgId} and wr.repository_id = x.id and wr.folder_name is null
      and w.org_id = wr.org_id and w.id = wr.workspace_id and w.kind in ('interactive', 'environment_build') and r.org_id = wr.org_id and r.id = x.id and r.full_name <> x.full_name`
}

/** MCH-3: a disk that begins as the one of a build has the folders that its repositories had there; an empty one (null) has none yet. */
export async function takeFolders(tx: OrgTx, workspaceId: string, buildId: string | null): Promise<void> {
  await tx.named('runners.take_folders')`
    update workspace_repositories wr set folder_name = built.folder_name
    from workspace_repositories mine left join environment_builds b on b.org_id = mine.org_id and b.id = ${buildId}::uuid
      left join workspace_repositories built on built.org_id = b.org_id and built.workspace_id = b.disk_of and built.repository_id = mine.repository_id
    where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and mine.org_id = wr.org_id and mine.workspace_id = wr.workspace_id and mine.repository_id = wr.repository_id
      and wr.folder_name is distinct from built.folder_name`
}

/** The folder of a repository in a workspace of people, as its runner gets it. */
export async function repositoryFolder(tx: OrgTx, workspaceId: string, repository: { id: string; fullName: string }): Promise<string> {
  const there = await tx.named('runners.repository_folders')<{ id: string; provider: string; fullName: string; folderName: string | null; cloneUrl: string }>`
    select r.id, r.provider, r.full_name as "fullName", wr.folder_name as "folderName", r.clone_url as "cloneUrl"
    from workspaces w join workspace_repositories wr on wr.org_id = w.org_id and wr.workspace_id = case when w.thread_of is null then w.id else w.thread_of end join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id
    where w.org_id = ${tx.orgId} and w.id = ${workspaceId} and r.removed_at is null
    order by wr.reading, wr.position, r.id`
  const at = there.findIndex((r) => r.id === repository.id)
  return repositoryMountPaths(there)[at] ?? `${REPOSITORY_MOUNT_ROOT}/${repository.fullName}`
}
