/**
 * THR-13: a thread across several repositories, and a thread that asks for another folder (the
 * Coding Agent's "Several repositories in one thread" and "When a thread needs another folder").
 *
 * - **Several repositories.** `start_thread` can give a thread more of the project's repositories
 *   (`repositories`, git repositories in the project's folder). The thread gets a worktree and a
 *   branch in each (`ThreadRecord.repos`), opens a pull request in each one it changed, and each
 *   pull request links the others (`withLinkedPullRequests`, kept in each body by the app).
 * - **Folder requests.** A thread asks with `request_folder` (path, reason, read or change) and
 *   waits on the person (Needs you). Before **Allow**, the thread may not read, list or search that
 *   folder (`threadFolderRefusal`), nor anything outside its own folders and those it was given.
 *   **Allow reading** adds it to `readFolders`; **Allow changes** gives a worktree and branch in
 *   that repository (a git repository, to a thread in a worktree), as for several repositories,
 *   and otherwise makes the folder itself one of the thread's session's folders;
 *   **Deny** gives nothing. Only the person answers.
 *
 * Browser-safe: paths are handled as strings (POSIX and Windows separators).
 */

import { prRepoOf } from './pull-requests.ts'
import type { ThreadFolderRequest, ThreadRecord } from './types.ts'

/** A thread may be given at most this many folders to read. */
export const THREAD_READ_FOLDERS_MAX = 20
/** A thread works in at most this many repositories besides its own folder. */
export const THREAD_REPOS_MAX = 5

/** A path without a trailing separator, `\` as `/`. */
export function normalFolder(path: string): string {
  const clean = path.trim().replace(/\\/g, '/')
  return clean.length > 1 ? clean.replace(/\/+$/, '') : clean
}

/** `child` is `parent` or inside it. */
export function folderHolds(parent: string, child: string): boolean {
  const a = normalFolder(parent)
  const b = normalFolder(child)
  if (!a || !b) return false
  if (a === b) return true
  return b.startsWith(a === '/' ? '/' : `${a}/`)
}

/** Whether `path` is the folder of, or in, one of `folders`. */
export function insideAny(path: string, folders: readonly string[]): boolean {
  return folders.some(folder => folderHolds(folder, path))
}

/** `/home/me/x` as `~/x` when it is under `home`. */
export function homeForm(path: string, home: string | undefined): string {
  const p = normalFolder(path)
  const h = home ? normalFolder(home) : ''
  if (h && folderHolds(h, p)) return p === h ? '~' : `~${p.slice(h.length)}`
  return p
}

/** The folders a thread works in: its folder, its worktree(s) and the project's folder. */
export function threadOwnFolders(thread: Pick<ThreadRecord, 'folder' | 'worktree' | 'workDir' | 'repos'>, projectFolder?: string): string[] {
  const own = [thread.folder, thread.worktree, thread.workDir, projectFolder, ...(thread.repos ?? []).flatMap(r => [r.worktree, r.workDir])]
  return [...new Set(own.filter((f): f is string => !!f && f !== 'none').map(normalFolder))]
}

/**
 * Why a thread may not ask for `path`, or null. `path` is absolute (after `~` was expanded). A
 * thread cannot ask for a folder it already works in, one that holds its own folder, the whole
 * disk or the home folder, one it may read already, or more than 20 folders to read.
 */
export function folderRequestRefusal(path: string, input: {
  home?: string
  own: readonly string[]
  readFolders: readonly string[]
  access: 'read' | 'change'
}): string | null {
  const p = normalFolder(path)
  if (!p || !(p.startsWith('/') || /^[A-Za-z]:\//.test(p))) return 'Give the folder\'s full path (or its ~ form).'
  if (p === '/' || /^[A-Za-z]:\/?$/.test(p)) return 'A thread cannot ask for the whole disk.'
  if (input.home && normalFolder(input.home) === p) return 'A thread cannot ask for the whole home folder: ask for the folder inside it that you need.'
  for (const own of input.own) {
    if (folderHolds(own, p)) return `${p} is already one of your folders: you work there.`
    if (folderHolds(p, own)) return `${p} holds your own folder: ask for the folder you need beside it, not one around it.`
  }
  if (input.access === 'read' && insideAny(p, input.readFolders)) return `You may read ${p} already.`
  if (input.access === 'read' && input.readFolders.length >= THREAD_READ_FOLDERS_MAX) return `A thread can be given at most ${THREAD_READ_FOLDERS_MAX} folders to read.`
  return null
}

/**
 * THR-13: the repositories `start_thread` named, as the thread's folders. Each is a path relative
 * to the project's folder (or a full one inside it) and must be a git repository there. When the
 * project's folder is not a repository itself, the first becomes the thread's own folder; the
 * rest each get a worktree and branch of their own. `isRepo` says whether a folder is the top of a
 * git repository.
 */
export function threadRepositories(paths: readonly string[], projectFolder: string, isRepo: (folder: string) => boolean): { folder?: string; repoFolders: string[] } {
  const top = normalFolder(projectFolder)
  if (!top) throw new Error('This project has no folder, so a thread cannot be given repositories.')
  const resolved: string[] = []
  for (const raw of paths) {
    const given = normalFolder(raw)
    if (!given) continue
    const absolute = given.startsWith('/') || /^[A-Za-z]:\//.test(given) ? given : normalFolder(`${top}/${given.replace(/^\.\/?/, '')}`)
    if (!folderHolds(top, absolute)) throw new Error(`${raw} is not in the project's folder (${top}): a thread can be given only repositories there.`)
    if (!isRepo(absolute)) throw new Error(`${raw} is not a git repository (no .git in ${absolute}).`)
    if (!resolved.includes(absolute)) resolved.push(absolute)
  }
  const others = resolved.filter(f => f !== top)
  if (others.length > THREAD_REPOS_MAX) throw new Error(`A thread works in at most ${THREAD_REPOS_MAX} repositories besides its own folder.`)
  if (others.length === 0) return { repoFolders: [] }
  if (isRepo(top)) return { repoFolders: others }
  return { folder: others[0], repoFolders: others.slice(1) }
}

/** The folders the person last allowed changes in themselves, not in a worktree of their repository. */
export function foldersToChange(thread: Pick<ThreadRecord, 'folderGrants'>): string[] {
  const last = new Map((thread.folderGrants ?? []).map(grant => [normalFolder(grant.path), grant]))
  return [...last].filter(([, grant]) => grant.access === 'change' && !grant.worktree).map(([path]) => path)
}

/** The folders beside `folder`, its own, that a thread's work can be in or be about: its worktrees in more repositories, then the folders the person gave it. */
export function foldersBeside(thread: Pick<ThreadRecord, 'repos' | 'readFolders' | 'folderGrants'>, folder: string): string[] {
  const own = (thread.repos ?? []).filter(repo => !repo.removedAt).map(repo => repo.workDir ?? repo.worktree)
  const beside = [...own, ...foldersToChange(thread), ...(thread.readFolders ?? [])].map(normalFolder)
  return [...new Set(beside)].filter(path => !insideAny(path, [folder]))
}

/** Whether the person last allowed changes in `folder` itself. */
export function mayChangeFolder(thread: Pick<ThreadRecord, 'folderGrants'>, folder: string): boolean {
  return foldersToChange(thread).includes(normalFolder(folder))
}

/** Whether a thread may read `folder` with what the person gave it (not its own folders). */
export function mayReadFolder(thread: Pick<ThreadRecord, 'readFolders'>, folder: string): boolean {
  return insideAny(folder, thread.readFolders ?? [])
}

/**
 * Whether the answer at `index` of the thread's grants denied only a change: the person had allowed
 * reading the folder before, and that stays as it was.
 */
export function deniedOnlyChange(thread: Pick<ThreadRecord, 'folderGrants' | 'readFolders'>, index: number): boolean {
  const grants = thread.folderGrants ?? []
  const grant = grants[index]
  if (!grant || grant.access !== 'denied') return false
  const allowed = (some: typeof grants) => new Set(some.filter(g => g.access !== 'denied').map(g => normalFolder(g.path)))
  const before = allowed(grants.slice(0, index))
  const after = allowed(grants.slice(index + 1))
  const readable = (thread.readFolders ?? []).map(normalFolder).filter(path => before.has(path) || !after.has(path))
  return insideAny(grant.path, readable)
}

/**
 * The folders a thread may not use: the one it asked for (still waiting) and those the person
 * denied and never allowed since. A request to change a folder it may read already leaves its
 * reading as it is, while it waits and when it is denied.
 */
export function closedFolders(thread: Pick<ThreadRecord, 'folderRequest' | 'folderGrants' | 'readFolders'>): string[] {
  const last = new Map<string, { access: string; index: number }>()
  for (const [index, grant] of (thread.folderGrants ?? []).entries()) last.set(normalFolder(grant.path), { access: grant.access, index })
  const closed = [...last].filter(([, { access, index }]) => access === 'denied' && !deniedOnlyChange(thread, index)).map(([path]) => path)
  if (thread.folderRequest && !mayReadFolder(thread, thread.folderRequest.path)) closed.push(normalFolder(thread.folderRequest.path))
  return [...new Set(closed)]
}

// ─── What a thread may read (pre-tool-use) ───────────────────────────────────

/** What a thread session may touch: its own folders, those it was given, and those it must not. */
export interface ThreadFolderAccess {
  /** Its folder, worktrees, the project's folder, and worktrees it was given. */
  own: string[]
  /** Folders the person allowed it to read. */
  read: string[]
  /** Folders it asked for and was not allowed (waiting, or denied). */
  closed: string[]
  /** The app's own folders a session may always read (its config and session data, temp). */
  always: string[]
  /**
   * Folders that hold the person's files (their home, the folder the project's own folder is in, a cloud workspace's folder).
   * A shell command that reads there is held to the same rule as the Read tool; the rest of the computer (its programs,
   * `/proc`) is not, and neither are hidden folders of these (`~/.m2`, where tools keep what they need).
   */
  personal?: string[]
}

/** The shell's own ways to read, list and search files, and git, which reads another repository (`git -C`). */
const READING_PROGRAMS = new Set([
  'cat', 'tac', 'nl', 'bat', 'less', 'more', 'head', 'tail', 'ls', 'tree', 'find', 'fd', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'sed', 'awk', 'wc',
  'stat', 'file', 'cut', 'sort', 'uniq', 'diff', 'cmp', 'comm', 'strings', 'od', 'xxd', 'hexdump', 'jq', 'yq', 'cp', 'tar', 'git',
  'type', 'dir', 'get-content', 'gc', 'get-childitem', 'gci', 'select-string', 'sls', 'copy-item',
])

/** A path a shell command names, absolute, and the program it is given to. */
export interface CommandPath {
  path: string
  program?: string
}

/** Whether a command reads `path` of the person's files although the thread was not given it. */
function readsPersonalFile({ path, program }: CommandPath, access: ThreadFolderAccess): boolean {
  if (!program || !READING_PROGRAMS.has(program.toLowerCase().replace(/\.exe$/, ''))) return false
  if (insideAny(path, [...access.own, ...access.read, ...access.always])) return false
  return (access.personal ?? []).some((root) => {
    const inside = folderHolds(root, path) ? normalFolder(path).slice(normalFolder(root).length + 1) : ''
    return inside !== '' && !inside.startsWith('.')
  })
}

/** The tools that only read, list or search files (SDK names and the Pi backend's). */
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'read', 'glob', 'grep', 'ls', 'find'])

/** The path arguments of a file tool's input. */
function toolPaths(input: Record<string, unknown>): string[] {
  const keys = ['file_path', 'path', 'notebook_path', 'filePath', 'directory', 'dir', 'cwd']
  return keys.flatMap(key => (typeof input[key] === 'string' && (input[key] as string).trim() ? [input[key] as string] : []))
}

/**
 * Why a thread session may not run this tool, or null. A tool that reads, lists or searches is
 * refused outside the thread's own folders, those it was allowed to read and the app's own; any
 * tool whose paths, or whose command, name a folder it asked for and was not allowed is refused. So is a command that
 * reads, lists or searches the person's files there (`cat ~/notes/plan.md`): `named` are the paths it names.
 * `expand` makes a path absolute (`~`, relative to the working folder).
 */
export function threadFolderRefusal(
  toolName: string,
  input: Record<string, unknown>,
  access: ThreadFolderAccess,
  expand: (path: string) => string,
  named: readonly CommandPath[] = [],
): string | null {
  const paths = toolPaths(input).map(expand)
  for (const path of paths) {
    const closed = access.closed.find(folder => folderHolds(folder, path))
    if (closed) return `${closed} is not yours to use: the person has not allowed it. Wait for their answer to your folder request (or carry on without it).`
  }
  const command = typeof input.command === 'string' ? input.command : ''
  if (command) {
    for (const folder of access.closed) {
      if (commandNames(command, folder)) return `${folder} is not yours to use: the person has not allowed it. Wait for their answer to your folder request (or carry on without it).`
    }
  }
  // A thread with no folder of its own (a Chat thread of a project without one) is not fenced in.
  if (access.own.length === 0) return null
  const allowed = [...access.own, ...access.read, ...access.always]
  const outside = (READ_TOOLS.has(toolName) ? paths.find((path) => !insideAny(path, allowed)) : undefined) ?? named.find((path) => readsPersonalFile(path, access))?.path
  return outside ? `${outside} is outside your folders. If your task needs it, ask the person for it with request_folder (access "read"), then wait for their answer.` : null
}

/** Whether a shell command names `folder` (its path, as is or in `~` form). */
function commandNames(command: string, folder: string): boolean {
  const f = normalFolder(folder)
  const text = command.replace(/\\/g, '/')
  const at = (needle: string) => {
    let i = text.indexOf(needle)
    while (i >= 0) {
      const after = text[i + needle.length]
      if (after === undefined || /[\s/'"`;|&)]/.test(after)) return true
      i = text.indexOf(needle, i + 1)
    }
    return false
  }
  return at(f)
}

// ─── Answers and texts ───────────────────────────────────────────────────────

export type FolderAnswer = 'read' | 'change' | 'deny'

/** What the thread is told once the person answered its folder request (`mayRead`: it could read the folder before it asked to change it). */
export function folderAnswerText(request: Pick<ThreadFolderRequest, 'path'>, answer: FolderAnswer, given?: { worktree: string; branch: string; base: string }, mayRead = false): string {
  if (answer === 'read') {
    return `The person allowed you to read ${request.path}. You may read, list and search files there now; editing there and running commands there still ask. Carry on with your task.`
  }
  if (answer === 'change' && given) {
    return [
      `The person allowed changes in ${request.path}. You have a git worktree of your own in that repository: ${given.worktree}, on the branch \`${given.branch}\` (made from \`${given.base}\`).`,
      `Edit there by its full path, never in ${request.path} itself, and commit there on that branch. It is one more repository of your thread: open a pull request for it too, and link the other pull requests in each one's body.`,
      'Carry on with your task.',
    ].join('\n\n')
  }
  if (answer === 'change') {
    return `The person allowed changes in ${request.path}. You may read, search and edit files there by their full path and run commands there, as in your own folder. It is the folder itself, not a copy: change only what your task needs. Carry on with your task.`
  }
  if (mayRead) {
    return `The person did not allow changes in ${request.path}. You may still read, list and search files there, as before. Carry on without changing it, and say in your report what you could not do.`
  }
  return `The person did not allow ${request.path}. Carry on without it, and say in your report what you could not reach.`
}

/** The words a request waits with (the tool's answer to the thread). */
export function folderRequestWaitText(path: string, mayRead = false): string {
  return `Your request for ${path} is waiting for the person. End your turn now: you are told their answer when they give it. Until then you may ${mayRead ? 'read that folder, as before, but not change it' : 'not use that folder'}.`
}

// ─── Several repositories: pull requests that link each other ───────────────

/** A pull request of a thread across several repositories. */
export interface LinkedPullRequest {
  repo: string
  number: number
  url: string
}

const LINKS_START = '<!-- nexgile-linked-prs -->'
const LINKS_END = '<!-- /nexgile-linked-prs -->'

/** `acme/app#5` */
export function prName(pr: Pick<LinkedPullRequest, 'repo' | 'number'>): string {
  return `${pr.repo}#${pr.number}`
}

/**
 * A pull request's body with a section linking the thread's other pull requests (replacing the
 * one the app wrote before). Unchanged when it has no other.
 */
export function withLinkedPullRequests(body: string, self: Pick<LinkedPullRequest, 'repo' | 'number'>, all: readonly LinkedPullRequest[]): string {
  const others = all.filter(pr => !(pr.repo === self.repo && pr.number === self.number))
  const start = body.indexOf(LINKS_START)
  const end = body.indexOf(LINKS_END)
  const without = start >= 0 && end > start ? (body.slice(0, start) + body.slice(end + LINKS_END.length)).trimEnd() : body.trimEnd()
  if (others.length === 0) return without
  const section = [
    LINKS_START,
    '**Part of one change across several repositories.** The other pull requests:',
    ...others.map(pr => `- ${prName(pr)}: ${pr.url}`),
    LINKS_END,
  ].join('\n')
  return without ? `${without}\n\n${section}` : section
}

/** Whether `body` links every other pull request of `all`. */
export function linksAll(body: string, self: Pick<LinkedPullRequest, 'repo' | 'number'>, all: readonly LinkedPullRequest[]): boolean {
  return withLinkedPullRequests(body, self, all) === body.trimEnd()
}

/** The first message's lines for a thread across several repositories. */
export function threadReposText(repos: ReadonlyArray<{ folder: string; worktree: string; branch: string; base: string }>): string {
  if (repos.length === 0) return ''
  return [
    '## Your other repositories',
    'This task spans several repositories. Besides your own worktree you have a worktree and branch in each of these:',
    ...repos.map(r => `- ${r.folder}: work in ${r.worktree}, on the branch \`${r.branch}\` (made from \`${r.base}\`)`),
    '',
    'Edit each by its worktree\'s full path, and commit in each on its branch. Open one pull request in each repository you changed, and in each one\'s body link the others; the app adds the links too. Say in your report which pull request should merge first and why (what the others depend on).',
  ].join('\n')
}

/** The pull requests of a thread across several repositories: its own, then each other repository's. */
export function threadPullRequests(thread: Pick<ThreadRecord, 'pr' | 'repos'>): LinkedPullRequest[] {
  const prs = [thread.pr, ...(thread.repos ?? []).map(r => r.pr)]
  const out: LinkedPullRequest[] = []
  for (const pr of prs) {
    if (!pr) continue
    const repo = pr.repo || prRepoOf(pr.url)
    if (repo && !out.some(o => o.repo === repo && o.number === pr.number)) out.push({ repo, number: pr.number, url: pr.url })
  }
  return out
}

/**
 * #337: why a Queued thread cannot start on its own: the project has no folder (and the thread is
 * not a Chat thread, the one kind that runs without one), or its folder is not trusted. Null: the
 * folder does not hold it back. The runner starts threads by the same rule (`workFolder`).
 */
export type ThreadFolderWait = 'no_folder' | 'not_trusted'

export function threadFolderWait(input: { folder: string | undefined; chatMode: boolean; trusted: (folder: string) => boolean }): ThreadFolderWait | null {
  const raw = (input.folder ?? '').trim()
  if (!raw) return input.chatMode ? null : 'no_folder'
  return input.trusted(raw) ? null : 'not_trusted'
}

/**
 * What `start_thread` tells the coordinator about a thread its folder holds back, so it never tells
 * the person the thread "starts by itself" (#337). Work that needs no folder (an artifact, an answer)
 * it can do itself, or give a Chat thread.
 */
export function threadFolderWaitText(title: string, wait: ThreadFolderWait): string {
  const why = wait === 'no_folder'
    ? 'this project has no folder, and a thread that is not a Chat thread needs one to work in. It starts only after the person sets the project\'s folder in Workstream settings > Environment'
    : 'the project\'s folder is not trusted yet. It starts only after the person trusts the folder'
  return `Thread "${title}" is Queued and cannot start: ${why}. Do not tell the person it starts by itself: tell them what it waits for. Work that needs no folder, such as an artifact (create_artifact) or an answer, you can do yourself now, or give to a thread with mode "chat", which runs without a folder.`
}
