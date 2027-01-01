/**
 * Bare repositories of the fake GitHub (OPS-01 step 5), in `<git root>/<owner>/<name>.git`, read
 * and written by `git http-backend`. A fixture repository is built from its `source` folder as
 * one commit on its default branch with a fixed author and date, so its commit id is the same on
 * every machine. A file whose name ends in `.fixture` is committed without that suffix (the
 * failing test of hello-world, which this repository's own `bun test` must not run).
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import type { FakeGitHubFixtures, FixtureRepository } from './fixtures.ts'

export const FIXTURE_AUTHOR = { name: 'Nexgile Dev', email: 'dev@nexgile.test', date: '2026-01-01T00:00:00Z' }

/** Git with no system or global configuration, so a developer's hooks, signing or templates never apply. */
export function gitEnv(extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...(process.env as Record<string, string>),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    ...extra,
  }
}

export function git(args: string[], opts: { cwd?: string; env?: Record<string, string>; input?: string } = {}): { code: number; stdout: string; stderr: string } {
  const r = spawnSync('git', args, { cwd: opts.cwd, env: opts.env ?? gitEnv(), input: opts.input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.error) throw r.error
  return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}

function gitOk(args: string[], opts: Parameters<typeof git>[1] = {}): string {
  const r = git(args, opts)
  if (r.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim()}`)
  return r.stdout
}

export function bareRepoPath(gitRoot: string, fullName: string): string {
  return join(gitRoot, `${fullName}.git`)
}

/** Drops the `.fixture` suffix of every file under `dir`. */
function unsuffix(dir: string): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) unsuffix(path)
    else if (name.endsWith('.fixture')) renameSync(path, path.slice(0, -'.fixture'.length))
  }
}

/** Pushes over HTTP are allowed (http-backend also allows them when REMOTE_USER is set), and as on GitHub a clone may leave out the contents of files (`--filter=blob:none`) and ask for them later. */
function serve(dest: string, env: Record<string, string>): void {
  gitOk(['config', 'http.receivepack', 'true'], { cwd: dest, env })
  gitOk(['config', 'uploadpack.allowFilter', 'true'], { cwd: dest, env })
  keepMoves(dest)
}

/** A bare repository without a commit, as `POST /orgs/{org}/repos` makes one (BLD-8). */
export function buildEmptyRepo(dest: string, defaultBranch: string): void {
  mkdirSync(dirname(dest), { recursive: true })
  gitOk(['init', '-q', '--bare', '-b', defaultBranch, dest])
  serve(dest, gitEnv())
}

/** Builds one fixture repository at `dest` (a bare repository). */
export function buildFixtureRepo(repo: FixtureRepository, dest: string, repoRoot: string): void {
  const work = mkdtempSync(join(tmpdir(), 'fake-github-fixture-'))
  try {
    if (repo.source) {
      const source = isAbsolute(repo.source) ? repo.source : join(repoRoot, repo.source)
      if (!existsSync(source)) throw new Error(`fixture repository ${repo.fullName}: source ${repo.source} does not exist`)
      cpSync(source, work, { recursive: true })
      unsuffix(work)
    }
    const date = { GIT_AUTHOR_DATE: FIXTURE_AUTHOR.date, GIT_COMMITTER_DATE: FIXTURE_AUTHOR.date }
    const env = gitEnv({ GIT_AUTHOR_NAME: FIXTURE_AUTHOR.name, GIT_AUTHOR_EMAIL: FIXTURE_AUTHOR.email, GIT_COMMITTER_NAME: FIXTURE_AUTHOR.name, GIT_COMMITTER_EMAIL: FIXTURE_AUTHOR.email, ...date })
    gitOk(['init', '-q', '-b', repo.defaultBranch], { cwd: work, env })
    gitOk(['add', '-A'], { cwd: work, env })
    gitOk(['-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', `Initial commit of ${repo.fullName.split('/')[1]}`], { cwd: work, env })
    mkdirSync(dirname(dest), { recursive: true })
    gitOk(['clone', '-q', '--bare', work, dest], { env })
    serve(dest, env)
    gitOk(['remote', 'remove', 'origin'], { cwd: dest, env })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/**
 * Creates every fixture repository that does not exist yet under `gitRoot`; with `force`, builds
 * them all again (what the `github-fixtures` seed does). Returns the names it built.
 */
export function ensureFixtureRepos(gitRoot: string, fixtures: FakeGitHubFixtures, repoRoot: string, opts: { force?: boolean } = {}): string[] {
  const built: string[] = []
  for (const repo of fixtures.repositories) {
    const dest = bareRepoPath(gitRoot, repo.fullName)
    if (existsSync(dest)) {
      // one from before Git wrote down who moved a branch
      if (!opts.force) { keepMoves(dest); continue }
      rmSync(dest, { recursive: true, force: true })
    }
    buildFixtureRepo(repo, dest, repoRoot)
    built.push(repo.fullName)
  }
  return built
}

// ── who moved a branch ──────────────────────────────────────────────────────

/** From now on Git writes down every change of a branch, whichever program makes it. */
export const keepMoves = (gitDir: string): string => gitOk(['config', 'core.logAllRefUpdates', 'always'], { cwd: gitDir })

/** Whoever moves a branch with this, as `branchMoves` names them. */
export const movedBy = (name: string): Record<string, string> => ({ GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: 'moves@fakes.test' })

/** One change of a branch. `by`: who made it by `movedBy`; null: nobody said so. */
export interface BranchMove { before: string | null; after: string; by: string | null; at: Date }

/** The changes of a branch that is there, the newest first. */
export function branchMoves(gitDir: string, branch: string): BranchMove[] {
  const log = join(gitDir, 'logs', 'refs', 'heads', branch)
  if (!existsSync(log)) return []
  const commit = (sha: string) => (/^0+$/.test(sha) ? null : sha)
  return readFileSync(log, 'utf8').split('\n').flatMap((line): BranchMove[] => {
    const m = /^([0-9a-f]+) ([0-9a-f]+) (.*) <([^>]*)> (\d+) /.exec(line)
    return m ? [{ before: commit(m[1]!), after: m[2]!, by: m[4] === 'moves@fakes.test' ? m[3]! : null, at: new Date(Number(m[5]) * 1000) }] : []
  }).reverse()
}

export interface Branch { name: string; sha: string }

export function listBranches(gitDir: string): Branch[] {
  if (!existsSync(gitDir)) return []
  const out = git(['for-each-ref', '--format=%(refname:lstrip=2) %(objectname)', '--sort=refname', 'refs/heads'], { cwd: gitDir })
  if (out.code !== 0) return []
  return out.stdout.split('\n').filter(Boolean).map((line) => {
    const [name, sha] = line.split(' ')
    return { name: name!, sha: sha! }
  })
}

/** The commit id of `ref` (a branch name or a commit id), or null. */
export function revParse(gitDir: string, ref: string): string | null {
  if (!existsSync(gitDir) || ref.startsWith('-')) return null
  const r = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: gitDir })
  return r.code === 0 ? r.stdout.trim() : null
}

/** The commit a branch stands on. A branch's own file says it without a git process, and `packed-refs` does for a packed one. */
export function branchSha(gitDir: string, branch: string): string | null {
  if (branch.split('/').includes('..')) return null
  try {
    const sha = readFileSync(join(gitDir, 'refs', 'heads', ...branch.split('/')), 'utf8').trim()
    if (/^[0-9a-f]{40}$/.test(sha)) return sha
  } catch {
    // no such file: the branch is packed, or there is none
    try {
      const packed = readFileSync(join(gitDir, 'packed-refs'), 'utf8').split('\n').find((line) => line.endsWith(` refs/heads/${branch}`))
      if (packed && /^[0-9a-f]{40} /.test(packed)) return packed.slice(0, 40)
    } catch {
      // none are packed
    }
  }
  return revParse(gitDir, `refs/heads/${branch}`)
}

export interface CommitInfo {
  sha: string
  tree: string
  parents: string[]
  message: string
  author: { name: string; email: string; date: string }
  committer: { name: string; email: string; date: string }
}

/** The newest `limit` commits reachable from `ref` after the first `skip`, newest first. */
export function commits(gitDir: string, ref: string, limit = 20, skip = 0): CommitInfo[] {
  const r = git(['log', `-${limit}`, `--skip=${skip}`, '--format=%H%x1f%T%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%ce%x1f%cI%x1f%B%x1e', ref, '--'], { cwd: gitDir })
  if (r.code !== 0) return []
  return r.stdout.split('\x1e').map(s => s.trim()).filter(Boolean).map((entry) => {
    const [sha, tree, parents, an, ae, ad, cn, ce, cd, message] = entry.split('\x1f')
    return {
      sha: sha!, tree: tree!, parents: parents ? parents.split(' ').filter(Boolean) : [], message: (message ?? '').trim(),
      author: { name: an!, email: ae!, date: ad! }, committer: { name: cn!, email: ce!, date: cd! },
    }
  })
}

/** Whether `ancestor` is an ancestor of (or equal to) `descendant`. */
export function isAncestor(gitDir: string, ancestor: string, descendant: string): boolean {
  return git(['merge-base', '--is-ancestor', ancestor, descendant], { cwd: gitDir }).code === 0
}
