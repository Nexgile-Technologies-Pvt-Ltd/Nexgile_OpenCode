/**
 * GitHub REST shapes of the fake's objects (OPS-01 step 5), with GitHub's JSON field names. `api`
 * is the request's API base (`http://127.0.0.1:4110` or `https://localhost:4112/api/v3`), `web`
 * its web base, so every URL in an answer points back at the listener that was asked.
 */
import { mayMerge } from './git-data.ts'
import type { FixtureAccount, FixtureInstallation, FixtureRepository, FixtureUser } from './fixtures.ts'
import { branchMoves, git, isAncestor } from './repos.ts'
import type { CheckRun, CommitStatus, FakeState, Pull } from './state.ts'

export interface Bases { api: string; web: string }

export const nodeId = (kind: string, id: number) => `${kind}_fake${id}`

/** The API root (`GET /`): GitHub's URL templates, only those the fake serves. */
export function apiRootJson(b: Bases) {
  return {
    current_user_url: `${b.api}/user`,
    repository_url: `${b.api}/repos/{owner}/{repo}`,
    user_url: `${b.api}/users/{user}`,
  }
}

/** `showsEmail` false: the person keeps the address private, and GitHub answers null. */
export function userJson(u: FixtureUser, b: Bases, showsEmail = true) {
  return {
    login: u.login, id: u.id, node_id: nodeId('U', u.id), type: 'User', site_admin: false, name: u.name, email: showsEmail ? u.email : null,
    avatar_url: `${b.web}/avatars/${u.login}`, url: `${b.api}/users/${u.login}`, html_url: `${b.web}/${u.login}`,
  }
}

export function botJson(s: FakeState, b: Bases) {
  return {
    login: s.botLogin, id: s.app.botUserId, node_id: nodeId('BOT', s.app.botUserId), type: 'Bot', site_admin: false, name: s.botLogin, email: null,
    avatar_url: `${b.web}/avatars/${s.app.slug}`, url: `${b.api}/users/${encodeURIComponent(s.botLogin)}`, html_url: `${b.web}/apps/${s.app.slug}`,
  }
}

export function accountJson(a: FixtureAccount, b: Bases) {
  return { login: a.login, id: a.id, node_id: nodeId('O', a.id), type: a.type, site_admin: false, url: `${b.api}/users/${a.login}`, html_url: `${b.web}/${a.login}` }
}

/** The person, bot or account named `login`, as `GET /users/:login` answers. */
export function loginJson(s: FakeState, login: string, b: Bases) {
  if (login.toLowerCase() === s.botLogin.toLowerCase()) return botJson(s, b)
  const u = s.user(login)
  if (u) return userJson(u, b, !s.people.hidesEmail.has(u.login.toLowerCase()))
  const a = s.account(login)
  return a ? accountJson(a, b) : null
}

export function appJson(s: FakeState, b: Bases) {
  const owner = s.account(s.app.ownerLogin)
  return {
    id: s.app.id, slug: s.app.slug, node_id: nodeId('A', s.app.id), client_id: s.app.clientId, name: s.app.name,
    owner: owner ? accountJson(owner, b) : null, description: 'The fake GitHub App of the local cloud stack', external_url: b.web,
    html_url: `${b.web}/apps/${s.app.slug}`, permissions: s.app.permissions, events: s.app.events, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  }
}

export function installationJson(s: FakeState, i: FixtureInstallation, b: Bases) {
  const account = s.account(i.account)!
  return {
    id: i.id, account: accountJson(account, b), repository_selection: i.repositorySelection,
    access_tokens_url: `${b.api}/app/installations/${i.id}/access_tokens`, repositories_url: `${b.api}/installation/repositories`,
    html_url: `${b.web}/organizations/${account.login}/settings/installations/${i.id}`, app_id: s.app.id, app_slug: s.app.slug,
    target_id: account.id, target_type: account.type, permissions: i.permissions ?? s.app.permissions, events: s.app.events,
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', single_file_name: null, suspended_at: null, suspended_by: null,
  }
}

export function repoJson(s: FakeState, r: FixtureRepository, b: Bases, permissions?: { admin: boolean; push: boolean; pull: boolean }) {
  const [owner, name] = r.fullName.split('/')
  const account = s.account(owner!) ?? { login: owner!, id: 0, type: 'Organization' as const }
  return {
    id: r.id, node_id: nodeId('R', r.id), name, full_name: r.fullName, private: r.private, visibility: r.private ? 'private' : 'public',
    owner: accountJson(account, b), html_url: `${b.web}/${r.fullName}`, description: r.description ?? null, fork: false,
    url: `${b.api}/repos/${r.fullName}`, clone_url: `${b.web}/${r.fullName}.git`, default_branch: r.defaultBranch,
    is_template: r.isTemplate === true, ...(r.templateOf ? { template_repository: { full_name: r.templateOf } } : {}),
    archived: r.archived === true, disabled: false, allow_merge_commit: mayMerge(r, 'merge'), allow_squash_merge: mayMerge(r, 'squash'), allow_rebase_merge: mayMerge(r, 'rebase'), allow_auto_merge: true,
    delete_branch_on_merge: r.deletesBranches === true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', pushed_at: r.pushedAt ?? '2026-01-01T00:00:00Z',
    ...(permissions ? { permissions: { ...permissions, maintain: permissions.admin, triage: permissions.push } } : {}),
  }
}

function refJson(s: FakeState, p: Pull, branch: string, sha: string | null, b: Bases, fork?: string) {
  const repo = s.repo(p.repo)!
  if (fork) {
    const at = { ...repoJson(s, { ...repo, id: 900_000 + repo.id, fullName: `${fork}/${repo.fullName.split('/')[1]}` }, b), fork: true }
    return { label: `${fork}:${branch}`, ref: branch, sha, repo: at, user: at.owner }
  }
  return { label: `${p.repo.split('/')[0]}:${branch}`, ref: branch, sha, repo: repoJson(s, repo, b), user: repoJson(s, repo, b).owner }
}

export function authorJson(s: FakeState, login: string, b: Bases) {
  return loginJson(s, login, b) ?? { login, id: 0, type: login.endsWith('[bot]') ? 'Bot' : 'User' }
}

const FILE_STATUS: Record<string, string> = { A: 'added', D: 'removed', M: 'modified', R: 'renamed', C: 'copied', T: 'changed' }

/**
 * `GET /repos/:owner/:repo/pulls/:n/files` (WEB-05's nightly journey on the fake): the files the pull request changes,
 * from the commit where its head left its base to its head, as GitHub lists them (renames found, with the `patch` of each
 * text file: IMP-5 reads it). A pull request whose head or base is gone lists nothing.
 */
export function pullFilesJson(s: FakeState, p: Pull, b: Bases) {
  const head = s.headSha(p)
  const base = s.baseSha(p)
  if (!head || !base) return []
  const cwd = s.gitDir(p.repo)
  const from = git(['merge-base', base, head], { cwd }).stdout.trim() || base
  return changedFilesJson(s, p.repo, from, head, b, { patches: true })
}

/** The hunks of each text file of `git diff from head` (from its first `@@`), by its path after the change. */
function patchesOf(cwd: string, from: string, head: string): Map<string, string> {
  const out = new Map<string, string>()
  const text = git(['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '-M', from, head], { cwd }).stdout
  for (const section of text.split(/^(?=diff --git )/m)) {
    const lines = section.replace(/\n$/, '').split('\n')
    // Git ends a name that has a space with a tab
    const [plus, minus] = ['+++ ', '--- '].map(sign => lines.find(l => l.startsWith(sign))?.replace(/\t$/, ''))
    const path = plus && plus !== '+++ /dev/null' ? plus.slice('+++ b/'.length) : minus && minus !== '--- /dev/null' ? minus.slice('--- a/'.length) : null
    const hunk = lines.findIndex(l => l.startsWith('@@'))
    // a binary file or a change of mode only has no hunk: GitHub gives no patch for it either
    if (path && hunk >= 0) out.set(path, lines.slice(hunk).join('\n'))
  }
  return out
}

/**
 * The files changed from `from` to `head` of a repository, as GitHub lists them (renames found); with `patches`, the
 * hunks of each text file as GitHub's `patch` (SYNC-1.1's comparisons, IMP-5's pull requests).
 */
export function changedFilesJson(s: FakeState, fullName: string, from: string, head: string, b: Bases, opts: { patches?: boolean } = {}) {
  const cwd = s.gitDir(fullName)
  const patches = opts.patches ? patchesOf(cwd, from, head) : null
  // --raw -z: ":<mode> <mode> <sha> <sha> <status>", then the path, or the old and the new one. It has the sha of each file too: one process, and not one for each file
  const changes = git(['diff', '--raw', '--no-abbrev', '-z', '-M', from, head], { cwd }).stdout.split('\0')
  const counts = git(['diff', '--numstat', '-z', '-M', from, head], { cwd }).stdout.split('\0')
  // --numstat -z: "<added>\t<deleted>\t<path>" or, for a rename, "<added>\t<deleted>\t" then the old and new paths
  const lines = new Map<string, { additions: number; deletions: number }>()
  for (let i = 0; i < counts.length; i++) {
    const [added, deleted, path] = counts[i]!.split('\t')
    if (added === undefined || deleted === undefined) continue
    const name = path || counts[(i += 2)]
    if (name) lines.set(name, { additions: Number(added) || 0, deletions: Number(deleted) || 0 })
  }
  const files: Array<Record<string, unknown>> = []
  for (let i = 0; i < changes.length; i++) {
    const [, , before, after, code] = changes[i]!.split(' ')
    if (!code) continue
    const renamed = code[0] === 'R' || code[0] === 'C'
    const previous = renamed ? changes[++i] : undefined
    const filename = changes[++i]
    if (!filename) continue
    const status = FILE_STATUS[code[0]!] ?? 'modified'
    const [ref, sha] = status === 'removed' ? [from, before] : [head, after]
    const counted = lines.get(filename) ?? { additions: 0, deletions: 0 }
    const encoded = filename.split('/').map(encodeURIComponent).join('/')
    const patch = patches?.get(filename)
    files.push({
      sha, filename, status, additions: counted.additions, deletions: counted.deletions, changes: counted.additions + counted.deletions,
      blob_url: `${b.web}/${fullName}/blob/${ref}/${encoded}`, raw_url: `${b.web}/${fullName}/raw/${ref}/${encoded}`,
      contents_url: `${b.api}/repos/${fullName}/contents/${encoded}?ref=${ref}`,
      ...(previous ? { previous_filename: previous } : {}),
      ...(patch !== undefined ? { patch } : {}),
    })
  }
  return files
}

/**
 * The files of one commit as a push payload lists them (`added`, `removed`, `modified`, renames not found, as GitHub),
 * against its first parent, or the empty tree for a first commit.
 */
export function pushCommitFiles(s: FakeState, fullName: string, sha: string, parent: string | undefined): { added: string[]; removed: string[]; modified: string[] } {
  const out = { added: [] as string[], removed: [] as string[], modified: [] as string[] }
  const from = parent ?? git(['hash-object', '-t', 'tree', '/dev/null'], { cwd: s.gitDir(fullName) }).stdout.trim()
  const parts = git(['diff', '--name-status', '--no-renames', '-z', from, sha], { cwd: s.gitDir(fullName) }).stdout.split('\0')
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const code = parts[i]![0]
    const path = parts[i + 1]!
    if (code === 'A') out.added.push(path)
    else if (code === 'D') out.removed.push(path)
    else if (path) out.modified.push(path)
  }
  return out
}

/** How much a pull request changes, as GitHub counts it (`changed_files`, `additions`, `deletions`, `commits`). */
export function pullCounts(s: FakeState, p: Pull, b: Bases): PullCounts {
  const at = `${p.repo} ${s.baseSha(p)} ${s.headSha(p)}`
  const kept = counted.get(s) ?? new Map<string, PullCounts>()
  counted.set(s, kept)
  if (!kept.has(at)) kept.set(at, countPull(s, p, b))
  return kept.get(at)!
}
/** Two commits always differ by the same, and each count is several `git` processes: a list of 50 asks for each number of each one. */
const counted = new WeakMap<FakeState, Map<string, PullCounts>>()
interface PullCounts { changed_files: number; additions: number; deletions: number; commits: number }

function countPull(s: FakeState, p: Pull, b: Bases): PullCounts {
  const files = pullFilesJson(s, p, b) as Array<{ additions: number; deletions: number }>
  const head = s.headSha(p)
  const base = s.baseSha(p)
  const commits = head && base ? Number(git(['rev-list', '--count', `${base}..${head}`], { cwd: s.gitDir(p.repo) }).stdout.trim()) || 0 : 0
  return { changed_files: files.length, additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0), commits }
}

export function pullJson(s: FakeState, p: Pull, b: Bases) {
  const mergeable = s.mergeable(p)
  return {
    url: `${b.api}/repos/${p.repo}/pulls/${p.number}`, id: p.id, node_id: p.nodeId, html_url: `${b.web}/${p.repo}/pull/${p.number}`,
    number: p.number, state: p.state, locked: false, title: p.title, body: p.body, user: authorJson(s, p.author, b),
    created_at: p.createdAt, updated_at: p.updatedAt, closed_at: p.closedAt, merged_at: p.mergedAt, merge_commit_sha: p.mergeCommitSha,
    draft: p.draft, labels: p.labels.map((name) => ({ name })), head: refJson(s, p, p.head, s.headSha(p), b, p.fork), base: refJson(s, p, p.base, s.baseSha(p), b),
    merged: p.merged, mergeable: p.state === 'open' ? mergeable === 'MERGEABLE' : null,
    mergeable_state: p.state !== 'open' ? 'unknown' : mergeable === 'CONFLICTING' ? 'dirty' : p.draft ? 'draft' : 'clean',
    requested_reviewers: (p.asked ?? []).filter((who) => !who.startsWith('team/')).map((who) => authorJson(s, who, b)),
    requested_teams: (p.asked ?? []).filter((who) => who.startsWith('team/')).map((who) => ({ slug: who.slice(5), name: who.slice(5) })),
    comments: p.comments.length, review_comments: p.reviewComments.length, auto_merge: p.autoMerge ? { merge_method: p.autoMerge.toLowerCase() } : null,
  }
}

/** One of a list (`pull-request-simple` of GitHub's description): only the answer for a single one says whether it can be merged, is merged, and how much was said. */
export function listedPullJson(s: FakeState, p: Pull, b: Bases) {
  const { merged: _merged, mergeable: _mergeable, mergeable_state: _state, comments: _comments, review_comments: _reviewComments, ...listed } = pullJson(s, p, b)
  return listed
}

export function checkRunJson(s: FakeState, c: CheckRun, b: Bases) {
  return {
    id: c.id, node_id: nodeId('CR', c.id), name: c.name, head_sha: c.headSha, status: c.status, conclusion: c.conclusion,
    external_id: c.externalId, details_url: c.detailsUrl, html_url: `${b.web}/${c.repo}/runs/${c.id}`, url: `${b.api}/repos/${c.repo}/check-runs/${c.id}`,
    started_at: c.startedAt, completed_at: c.completedAt, output: { title: c.output?.title ?? null, summary: c.output?.summary ?? null, text: c.output?.text ?? null, annotations_count: 0 },
    app: { id: s.app.id, slug: c.appSlug, name: s.app.name }, pull_requests: [],
  }
}

export function statusJson(c: CommitStatus, b: Bases) {
  return { id: c.id, node_id: nodeId('SC', c.id), url: `${b.api}/repos/${c.repo}/statuses/${c.sha}`, state: c.state, context: c.context, description: c.description, target_url: c.targetUrl, created_at: c.createdAt, updated_at: c.createdAt }
}

/**
 * `GET /repos/:owner/:repo/activity?ref=` (PRQ-9): who moved a branch, the newest first; without `ref` every branch that is there. Its pages have a cursor, not a number.
 * https://docs.github.com/en/rest/repos/repos#list-repository-activities
 */
export function activityJson(s: FakeState, repo: string, url: URL, b: Bases): { page: unknown[]; link: string | null } {
  const ref = (url.searchParams.get('ref') ?? '').replace(/^refs\/heads\//, '')
  const dir = s.gitDir(repo)
  const moves = (ref ? [ref] : s.branches(repo).map((branch) => branch.name))
    .flatMap((branch) => branchMoves(dir, branch).map((m, i, all) => ({ ...m, branch, step: all.length - i })))
    .sort((one, other) => other.at.getTime() - one.at.getTime() || one.branch.localeCompare(other.branch) || other.step - one.step)
  // the number of a change stays when another branch gets one, or goes: the watcher of scheduled tasks knows it by that
  const numberOf = (i: number): number => moves[i]!.at.getTime() + moves.slice(i + 1).filter((m) => m.at.getTime() === moves[i]!.at.getTime()).length
  const all = moves.map((m, i) => ({
    id: numberOf(i), node_id: nodeId('PSH', numberOf(i)), before: m.before ?? '0'.repeat(40), after: m.after, ref: `refs/heads/${m.branch}`, timestamp: m.at.toISOString(),
    activity_type: m.before === null ? 'branch_creation' : isAncestor(dir, m.before, m.after) ? 'push' : 'force_push', actor: m.by === null ? null : authorJson(s, m.by, b),
  }))
  const most = Math.min(100, Math.max(1, Number(url.searchParams.get('per_page')) || 30))
  const cursor = /^C(\d+)$/.exec(url.searchParams.get('after') ?? '')
  const from = cursor ? all.findIndex((m) => m.id < Number(cursor[1])) : 0
  const page = from < 0 ? [] : all.slice(from, from + most)
  const next = new URL(url)
  next.searchParams.set('after', `C${page.at(-1)?.id ?? 0}`)
  return { page, link: from >= 0 && from + most < all.length ? `<${next}>; rel="next"` : null }
}

/** GitHub's pagination: `per_page` (default 30, at most 100) and `page`, with a `Link` header. */
export function paginate<T>(items: T[], url: URL): { page: T[]; link: string | null } {
  const perPage = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('per_page') ?? '30', 10) || 30))
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1)
  const last = Math.max(1, Math.ceil(items.length / perPage))
  const at = (n: number) => { const u = new URL(url); u.searchParams.set('per_page', String(perPage)); u.searchParams.set('page', String(n)); return u.toString() }
  const links: string[] = []
  if (page < last) links.push(`<${at(page + 1)}>; rel="next"`, `<${at(last)}>; rel="last"`)
  if (page > 1) links.push(`<${at(1)}>; rel="first"`, `<${at(page - 1)}>; rel="prev"`)
  return { page: items.slice((page - 1) * perPage, page * perPage), link: links.length ? links.join(', ') : null }
}
