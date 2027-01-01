/**
 * GitHub's Git Data routes over the fake's bare repositories (SPC-13 step 11), so an export commits to the same
 * repository a runner clones: blobs with `git hash-object -w`, trees through a temporary index (`git read-tree`,
 * `git update-index`, `git write-tree`), commits with `git commit-tree` and refs with `git update-ref`.
 *
 * | Route | Answer |
 * |---|---|
 * | `GET /repos/:owner/:repo/git/trees/:sha[?recursive=1]` | the tree (a commit or branch is read as its tree); RPO-6: after 100,000 entries or 7 MB it stops with `truncated: true`, as GitHub does |
 * | `GET …/git/blobs/:sha` | the blob, base64 |
 * | `GET …/contents/:path[?ref=]` | RUL-1: a file at a branch or commit: `sha`, `size` and its content in base64 (over 1 MB `encoding: "none"` and no content, as GitHub's `object` type answers); a folder is `type: "dir"`; 404 for a path or commit that is not there |
 * | `PUT …/contents/:path` `{ message, content, branch?, sha? }` | BLD-8: 201 one file as a commit, also the first one of an empty repository; 422 for a file that is there when `sha` is missing, 404 for a branch that is not there |
 * | `POST …/git/blobs` `{ content, encoding? }` | 201 `{ sha }` |
 * | `POST …/git/trees` `{ base_tree?, tree: [{ path, mode, type, sha \| content }] }` | 201 the new tree (`sha: null` removes a path; 422 for one that the base does not have) |
 * | `GET …/git/commits/:sha` | the commit, with its tree and parents |
 * | `GET …/git/ref/tags/:tag` | RPO-10: the tag's reference: at a commit, or at the tag object of an annotated one |
 * | `GET …/git/tags/:sha` | RPO-10: a tag object, with what it points at |
 * | `POST …/git/commits` `{ message, tree, parents }` | 201 the commit, by the App's bot at the fake's clock |
 * | `POST …/git/refs` `{ ref, sha }` | 201; 422 "Reference already exists" |
 * | `PATCH …/git/refs/heads/:branch` `{ sha, force? }` | 200; without `force`, 422 "Update is not a fast forward" as on GitHub; 422 for a protected branch |
 * | `DELETE …/git/refs/heads/:branch` | BLD-8: 204; 422 "Reference does not exist" and for a protected branch |
 * | `GET …/commits[?sha=&path=&per_page=&page=]` | RPL-4: the commits of a branch or commit, newest first, those that changed `path` when it is given |
 * | `GET …/compare/:base...:head` | BRN-3.2: the files changed from the merge base to `head` (`git diff -M`: `added`, `removed`, `modified`, `renamed` with `previous_filename`, at most 300 on the first page) and the counts; SYNC-1.1: each file's `additions`, `deletions` and `patch` (none for a binary file), and the commits (the newest 250, or a page of them with `per_page` or `page`); 404 for an unknown commit or no common ancestor |
 *
 * Reads need read access to the repository, writes `contents: write`.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gitEnv, isAncestor, movedBy, revParse } from './repos.ts'
import { changedFilesJson, type Bases } from './rest.ts'
import type { Actor, FakeState } from './state.ts'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
const invalid = (message: string, errors?: unknown[]) => json({ message, ...(errors ? { errors } : {}), documentation_url: 'https://docs.github.com/rest/git' }, 422)
const notFound = () => json({ message: 'Not Found', documentation_url: 'https://docs.github.com/rest' }, 404)

const SHA = /^[0-9a-f]{40}$/
/** GitHub gives a file's content with `/contents/` up to 1 MB. */
const CONTENTS_INLINE_BYTES = 1024 * 1024
const MODES = new Set(['100644', '100755', '120000', '160000'])

/** Where GitHub stops with a tree. */
export const TREE_MAX_ENTRIES = 100_000
export const TREE_MAX_BYTES = 7 * 1024 * 1024

interface Ran {
  code: number
  stdout: Buffer
  stderr: string
}

/** What Git said about objects named by their full ids: they never change, and a process for each question makes a long test slow. */
const answers = new Map<string, Ran>()
const ANSWER_MAX_BYTES = 64 * 1024
const isLasting = (args: readonly string[]): boolean => args.slice(1).every((arg) => /^(-|(commit|blob|tree|[0-9a-f]{40}(\.\.[0-9a-f]{40})?)$)/.test(arg)) && args.some((arg) => SHA.test(arg.slice(-40)))

/** Git with bytes in and out (a blob need not be text). */
function gitBytes(dir: string, args: string[], opts: { input?: Uint8Array | string; env?: Record<string, string> } = {}): Ran {
  const key = opts.input === undefined && !opts.env && isLasting(args) ? `${dir} ${args.join(' ')}` : null
  const known = key && answers.get(key)
  if (known) return known
  const r = spawnSync('git', args, { cwd: dir, env: gitEnv(opts.env), input: opts.input, maxBuffer: 256 * 1024 * 1024 })
  if (r.error) throw r.error
  const ran = { code: r.status ?? 1, stdout: r.stdout ?? Buffer.alloc(0), stderr: (r.stderr ?? Buffer.alloc(0)).toString('utf8') }
  if (key && ran.code === 0 && ran.stdout.length <= ANSWER_MAX_BYTES) answers.set(key, ran)
  return ran
}

function ok(dir: string, args: string[], opts: Parameters<typeof gitBytes>[2] = {}): string {
  const r = gitBytes(dir, args, opts)
  if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr.trim()}`)
  return r.stdout.toString('utf8').trim()
}

const typeOf = (dir: string, sha: string): string | null => {
  if (!SHA.test(sha)) return null
  const r = gitBytes(dir, ['cat-file', '-t', sha])
  return r.code === 0 ? r.stdout.toString('utf8').trim() : null
}

/** A safe path inside a tree: relative, no `.`, `..`, `.git` or empty segment. */
const pathProblem = (path: unknown): boolean =>
  typeof path !== 'string' || path.length === 0 || path.length > 4096 || path.split('/').some((p) => p === '' || p === '.' || p === '..' || p.toLowerCase() === '.git') || /[\0\n\r]/.test(path)

interface TreeEntryJson {
  path: string
  mode: string
  type: string
  sha: string
  size?: number
  url: string
}

function treeEntries(dir: string, treeSha: string, recursive: boolean, api: string): TreeEntryJson[] {
  const out = gitBytes(dir, ['ls-tree', '-z', '-l', ...(recursive ? ['-r', '-t'] : []), treeSha])
  if (out.code !== 0) throw new Error(`git ls-tree failed: ${out.stderr.trim()}`)
  return out.stdout
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t')
      const [mode, type, sha, size] = line.slice(0, tab).split(/\s+/) as [string, string, string, string]
      const path = line.slice(tab + 1)
      const kind = type === 'blob' ? 'blobs' : type === 'tree' ? 'trees' : 'commits'
      return { path, mode, type, sha, ...(type === 'blob' ? { size: Number(size) } : {}), url: `${api}/git/${kind}/${sha}` }
    })
}

/** The texts of many commits by one call of Git: a page of 100 takes no longer than one. */
function commitTexts(dir: string, shas: readonly string[]): Buffer[] {
  const out = gitBytes(dir, ['cat-file', '--batch'], { input: `${shas.join('\n')}\n` }).stdout
  let at = 0
  return shas.map(() => {
    const line = out.indexOf(10, at)
    const size = Number(out.subarray(at, line).toString('utf8').split(' ')[2])
    at = line + 1 + size + 1
    return out.subarray(line + 1, line + 1 + size)
  })
}

function commitJson(s: FakeState, dir: string, sha: string, api: string, web: string, raw: Buffer = gitBytes(dir, ['cat-file', 'commit', sha]).stdout) {
  const [head, ...body] = raw.toString('utf8').trim().split('\n\n')
  const lines = (head ?? '').split('\n')
  const tree = lines.find((l) => l.startsWith('tree '))!.slice(5)
  const parents = lines.filter((l) => l.startsWith('parent ')).map((l) => l.slice(7))
  const person = (key: string) => {
    const m = /^(?:author|committer) (.*) <(.*)> (\d+) ([+-]\d{4})$/.exec(lines.find((l) => l.startsWith(`${key} `)) ?? '')
    return m ? { name: m[1]!, email: m[2]!, date: new Date(Number(m[3]) * 1000).toISOString().replace('.000Z', 'Z') } : null
  }
  return {
    sha,
    node_id: `C_fake${sha.slice(0, 12)}`,
    url: `${api}/git/commits/${sha}`,
    html_url: `${web}/commit/${sha}`,
    author: person('author'),
    committer: person('committer'),
    message: body.join('\n\n').replace(/\n$/, ''),
    tree: { sha: tree, url: `${api}/git/trees/${tree}` },
    parents: parents.map((p) => ({ sha: p, url: `${api}/git/commits/${p}`, html_url: `${web}/commit/${p}` })),
    verification: s.signatures.verification(sha, raw),
  }
}

const refJson = (ref: string, sha: string, api: string) => ({ ref, node_id: `REF_fake${sha.slice(0, 12)}`, url: `${api}/git/${ref}`, object: { sha, type: 'commit', url: `${api}/git/commits/${sha}` } })

/** The commit or tree a ref names, read as a tree (GitHub's trees route takes a commit, a branch or a tree). */
function treeOf(dir: string, ref: string): string | null {
  if (ref.startsWith('-')) return null
  const r = gitBytes(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{tree}`])
  return r.code === 0 ? r.stdout.toString('utf8').trim() : null
}

/** GitHub lists at most this many files of a comparison (the first page). */
export const COMPARE_MAX_FILES = 300

/** Commits as a list of them has them. */
function commitsJson(s: FakeState, dir: string, shas: string[], api: string, web: string) {
  const texts = shas.length > 0 ? commitTexts(dir, shas) : []
  return shas.map((sha, i) => {
    const { message, author, committer, tree, parents, verification } = commitJson(s, dir, sha, api, web, texts[i])
    return { sha, url: `${api}/commits/${sha}`, html_url: `${web}/commit/${sha}`, commit: { message, author, committer, tree, verification }, parents }
  })
}

/** `GET /repos/:owner/:repo/compare/:base...:head` (see the file comment). */
function compareJson(s: FakeState, fullName: string, basehead: string, b: Bases, paging: { perPage: number; page: number } | null): Response {
  const dir = s.gitDir(fullName)
  const api = `${b.api}/repos/${fullName}`
  const web = `${b.web}/${fullName}`
  const page = paging?.page ?? 1
  const m = /^(.+?)\.\.\.(.+)$/.exec(basehead)
  if (!m) return notFound()
  const base = revParse(dir, m[1]!)
  const head = revParse(dir, m[2]!)
  if (!base || !head) return json({ message: `No commit found for SHA: ${!base ? m[1] : m[2]}`, documentation_url: 'https://docs.github.com/rest/commits/commits#compare-two-commits' }, 404)
  const mb = gitBytes(dir, ['merge-base', base, head])
  if (mb.code !== 0) return json({ message: 'Not Found', documentation_url: 'https://docs.github.com/rest/commits/commits#compare-two-commits' }, 404)
  const mergeBase = mb.stdout.toString('utf8').trim()
  const count = (range: string) => Number(ok(dir, ['rev-list', '--count', range]))
  const ahead = count(`${mergeBase}..${head}`)
  const behind = count(`${mergeBase}..${base}`)
  const status = ahead === 0 && behind === 0 ? 'identical' : behind === 0 ? 'ahead' : ahead === 0 ? 'behind' : 'diverged'
  // the files are on the first page only, as on GitHub; SYNC-1.1: with their line counts and patches (none for a binary file)
  const files = page <= 1 ? changedFilesJson(s, fullName, mergeBase, head, b, { patches: true }).slice(0, COMPARE_MAX_FILES) : []
  // the commits from the merge base, oldest first: the newest 250 without per_page or page, else that page of them
  const all = ok(dir, ['rev-list', '--reverse', ...(paging ? [] : ['--max-count=250']), `${mergeBase}..${head}`]).split('\n').filter(Boolean)
  const shown = paging ? all.slice((paging.page - 1) * paging.perPage, paging.page * paging.perPage) : all
  const commits = commitsJson(s, dir, shown, api, web)
  return json({
    url: `${api}/compare/${basehead}`,
    html_url: `${web}/compare/${basehead}`,
    base_commit: { sha: base },
    merge_base_commit: { sha: mergeBase },
    status,
    ahead_by: ahead,
    behind_by: behind,
    total_commits: ahead,
    commits,
    files,
  })
}

/** The Git Data routes (see the file comment); null when `rest` is not one of them. */
export async function gitDataRoute(s: FakeState, actor: Actor, req: Request, fullName: string, rest: string[], b: Bases, url: URL): Promise<Response | null> {
  // "Git Database API: 409 Conflict if the Git repository is empty", and so does the list of commits
  if ((rest[0] === 'git' || (rest[0] === 'commits' && rest.length === 1)) && gitBytes(s.gitDir(fullName), ['for-each-ref', '--count=1']).stdout.length === 0) {
    return json({ message: 'Git Repository is empty.', documentation_url: 'https://docs.github.com/rest/git' }, 409)
  }
  if (req.method === 'GET' && rest[0] === 'commits' && rest.length === 1) {
    const dir = s.gitDir(fullName)
    const ref = url.searchParams.get('sha') || 'HEAD'
    if (!revParse(dir, ref)) return json({ message: 'Not Found', documentation_url: 'https://docs.github.com/rest/commits/commits#list-commits' }, 404)
    const path = url.searchParams.get('path')
    const perPage = Math.min(100, Math.max(1, Number(url.searchParams.get('per_page')) || 30))
    const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
    const log = ok(dir, ['--literal-pathspecs', 'log', `-${perPage}`, `--skip=${(page - 1) * perPage}`, '--format=%H', ref, '--', ...(path ? [path] : [])])
    const api = `${b.api}/repos/${fullName}`
    const web = `${b.web}/${fullName}`
    const shas = log.split('\n').filter(Boolean)
    return json(commitsJson(s, dir, shas, api, web))
  }

  if (req.method === 'GET' && rest[0] === 'compare' && rest.length >= 2) {
    const perPage = url.searchParams.get('per_page')
    const page = url.searchParams.get('page')
    const paging = perPage === null && page === null ? null : { perPage: Math.min(100, Math.max(1, Number(perPage) || 30)), page: Math.max(1, Number(page) || 1) }
    return compareJson(s, fullName, rest.slice(1).join('/'), b, paging)
  }
  if (req.method === 'GET' && rest[0] === 'contents' && rest.length >= 2) {
    const dir = s.gitDir(fullName)
    const path = rest.slice(1).join('/')
    const ref = url.searchParams.get('ref') ?? s.repo(fullName)?.defaultBranch ?? 'main'
    const tree = treeOf(dir, ref)
    if (!tree) return json({ message: `No commit found for the ref ${ref}`, documentation_url: 'https://docs.github.com/v3/repos/contents/' }, 404)
    if (pathProblem(path)) return notFound()
    const [entry] = gitBytes(dir, ['--literal-pathspecs', 'ls-tree', '-z', '-l', tree, '--', path]).stdout.toString('utf8').split('\0').filter(Boolean)
    if (!entry) return notFound()
    const [mode, kind, sha] = entry.split(/\s+/) as [string, string, string]
    const shared = { name: path.split('/').at(-1), path, sha, url: `${b.api}/repos/${fullName}/contents/${path}?ref=${ref}` }
    if (kind !== 'blob' || mode === '120000') return json({ ...shared, type: kind === 'tree' ? 'dir' : kind === 'commit' ? 'submodule' : 'symlink', size: 0, ...(kind === 'tree' ? { entries: [] } : {}) })
    const bytes = gitBytes(dir, ['cat-file', 'blob', sha]).stdout
    const large = bytes.byteLength > CONTENTS_INLINE_BYTES
    const content = large ? '' : (bytes.toString('base64').match(/.{1,60}/g) ?? []).map((line) => `${line}\n`).join('')
    return json({ ...shared, type: 'file', size: bytes.byteLength, encoding: large ? 'none' : 'base64', content })
  }
  if (req.method === 'PUT' && rest[0] === 'contents' && rest.length >= 2) return await putFile(s, req, fullName, rest.slice(1).join('/'), actor, b)
  if (rest[0] !== 'git') return null
  const dir = s.gitDir(fullName)
  const api = `${b.api}/repos/${fullName}`
  const web = `${b.web}/${fullName}`
  const method = req.method
  const write = () => (s.canWrite(actor, fullName, 'contents') ? null : json({ message: 'Resource not accessible by integration', documentation_url: 'https://docs.github.com/rest' }, 403))
  const body = async () => (await req.json().catch(() => ({}))) as Record<string, unknown>

  if (method === 'GET' && rest[1] === 'trees' && rest.length >= 3) {
    const tree = treeOf(dir, rest.slice(2).join('/'))
    if (!tree) return notFound()
    const recursive = !!url.searchParams.get('recursive') && url.searchParams.get('recursive') !== '0' && url.searchParams.get('recursive') !== 'false'
    const all = treeEntries(dir, tree, recursive, api)
    let bytes = 0
    const over = all.findIndex((e, i) => i >= TREE_MAX_ENTRIES || (bytes += JSON.stringify(e).length + 1) > TREE_MAX_BYTES)
    return json({ sha: tree, url: `${api}/git/trees/${tree}`, tree: over < 0 ? all : all.slice(0, over), truncated: over >= 0 })
  }

  if (method === 'GET' && rest[1] === 'blobs' && rest.length === 3) {
    if (typeOf(dir, rest[2]!) !== 'blob') return notFound()
    const bytes = gitBytes(dir, ['cat-file', 'blob', rest[2]!]).stdout
    // GitHub wraps base64 at 60 characters
    const content = (bytes.toString('base64').match(/.{1,60}/g) ?? []).join('\n')
    return json({ sha: rest[2], node_id: `B_fake${rest[2]!.slice(0, 12)}`, size: bytes.byteLength, url: `${api}/git/blobs/${rest[2]}`, content: content ? `${content}\n` : '', encoding: 'base64' })
  }

  if (method === 'POST' && rest[1] === 'blobs' && rest.length === 2) {
    const denied = write()
    if (denied) return denied
    const b0 = await body()
    if (typeof b0.content !== 'string') return invalid('Invalid request.\n\n"content" wasn\'t supplied.')
    const bytes = b0.encoding === 'base64' ? Buffer.from(b0.content, 'base64') : Buffer.from(b0.content, 'utf8')
    const sha = ok(dir, ['hash-object', '-w', '--stdin'], { input: bytes })
    return json({ sha, url: `${api}/git/blobs/${sha}` }, 201)
  }

  if (method === 'POST' && rest[1] === 'trees' && rest.length === 2) {
    const denied = write()
    if (denied) return denied
    const b0 = await body()
    const entries = Array.isArray(b0.tree) ? (b0.tree as Array<Record<string, unknown>>) : null
    if (!entries) return invalid('Invalid tree info')
    const base = typeof b0.base_tree === 'string' ? b0.base_tree : null
    if (base !== null && typeOf(dir, base) !== 'tree') return invalid('base_tree is not a valid tree oid')
    // `update-index --index-info` (mode 0 removes a path) works without a work tree, as a bare repository has none
    const work = mkdtempSync(join(tmpdir(), 'fake-github-index-'))
    const env = { GIT_INDEX_FILE: join(work, 'index') }
    try {
      const lines: string[] = []
      // the new files' text: written as blobs with one git call after the loop (a call for each took minutes for 20,000)
      const contents: Array<{ at: number; mode: string; path: string; file: string }> = []
      for (const e of entries) {
        if (pathProblem(e.path)) return invalid('Invalid tree info', [{ resource: 'Tree', field: 'path', code: 'invalid' }])
        const path = e.path as string
        if (e.sha === null) {
          // GitHub takes away only what the base has
          if (base === null || !gitBytes(dir, ['ls-tree', base, '--', path]).stdout.length) return invalid('GitRPC::BadObjectState')
          lines.push(`0 ${'0'.repeat(40)}\t${path}`)
          continue
        }
        const mode = String(e.mode ?? '')
        if (!MODES.has(mode) || (e.type !== 'blob' && e.type !== 'commit')) return invalid('Invalid tree info', [{ resource: 'Tree', field: 'mode', code: 'invalid' }])
        if (typeof e.content === 'string') {
          const file = join(work, `blob-${contents.length}`)
          writeFileSync(file, e.content, 'utf8')
          contents.push({ at: lines.length, mode, path, file })
          lines.push('')
        } else if (typeof e.sha === 'string' && (e.type === 'commit' ? SHA.test(e.sha) : typeOf(dir, e.sha) === 'blob')) lines.push(`${mode} ${e.sha}\t${path}`)
        else return invalid('Invalid tree info', [{ resource: 'Tree', field: 'sha', code: 'invalid' }])
      }
      if (contents.length > 0) {
        // `--no-filters`: the bytes as given, as `hash-object --stdin` writes them; one sha a line, in the paths' order
        const shas = ok(dir, ['hash-object', '-w', '--no-filters', '--stdin-paths'], { input: contents.map((c) => `${c.file}\n`).join('') }).split('\n')
        if (shas.length !== contents.length) throw new Error(`git hash-object wrote ${shas.length} blobs of ${contents.length}`)
        contents.forEach((c, i) => (lines[c.at] = `${c.mode} ${shas[i]}\t${c.path}`))
      }
      ok(dir, base ? ['read-tree', base] : ['read-tree', '--empty'], { env })
      if (lines.length > 0) ok(dir, ['update-index', '-z', '--index-info'], { env, input: lines.map((l) => `${l}\0`).join('') })
      const written = gitBytes(dir, ['write-tree'], { env })
      // a file where a folder is (or the reverse): GitHub refuses the tree too
      if (written.code !== 0) return invalid('Invalid tree info', [{ resource: 'Tree', field: 'path', code: 'invalid' }])
      const tree = written.stdout.toString('utf8').trim()
      return json({ sha: tree, url: `${api}/git/trees/${tree}`, tree: treeEntries(dir, tree, false, api), truncated: false }, 201)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }

  if (method === 'GET' && rest[1] === 'commits' && rest.length === 3) {
    if (typeOf(dir, rest[2]!) !== 'commit') return notFound()
    return json(commitJson(s, dir, rest[2]!, api, web))
  }

  if (method === 'GET' && rest[1] === 'ref' && rest[2] === 'tags' && rest.length >= 4) {
    const ref = `refs/tags/${rest.slice(3).join('/')}`
    const r = gitBytes(dir, ['rev-parse', '--verify', '--quiet', ref])
    const sha = r.stdout.toString('utf8').trim()
    const type = r.code === 0 ? typeOf(dir, sha) : null
    return type ? json({ ...refJson(ref, sha, api), object: { sha, type, url: `${api}/git/${type}s/${sha}` } }) : notFound()
  }

  if (method === 'GET' && rest[1] === 'tags' && rest.length === 3) {
    if (typeOf(dir, rest[2]!) !== 'tag') return notFound()
    const [head, ...message] = ok(dir, ['cat-file', 'tag', rest[2]!]).split('\n\n')
    const field = (name: string) => head!.split('\n').find((l) => l.startsWith(`${name} `))!.slice(name.length + 1)
    const object = { sha: field('object'), type: field('type'), url: `${api}/git/${field('type')}s/${field('object')}` }
    return json({ sha: rest[2], url: `${api}/git/tags/${rest[2]}`, tag: field('tag'), message: message.join('\n\n'), object })
  }

  if (method === 'POST' && rest[1] === 'commits' && rest.length === 2) {
    const denied = write()
    if (denied) return denied
    const b0 = await body()
    if (typeof b0.message !== 'string' || typeof b0.tree !== 'string') return invalid('Invalid request.\n\n"message" and "tree" are required.')
    if (typeOf(dir, b0.tree) !== 'tree') return invalid('Tree SHA does not exist')
    const parents = Array.isArray(b0.parents) ? (b0.parents as unknown[]) : []
    if (parents.some((p) => typeof p !== 'string' || typeOf(dir, p) !== 'commit')) return invalid('Parent SHA does not exist or is not a commit object')
    const who = { name: s.botLogin, email: `${s.app.botUserId}+${s.botLogin}@users.noreply.github.com` }
    const date = `${Math.floor(s.now() / 1000)} +0000`
    const env = { GIT_AUTHOR_NAME: who.name, GIT_AUTHOR_EMAIL: who.email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: 'noreply@github.com', GIT_COMMITTER_DATE: date }
    const sha = ok(dir, ['commit-tree', b0.tree, ...(parents as string[]).flatMap((p) => ['-p', p]), '-F', '-'], { input: b0.message, env })
    return json(commitJson(s, dir, s.signatures.byGitHub(sha), api, web), 201)
  }

  if (method === 'POST' && rest[1] === 'refs' && rest.length === 2) {
    const denied = write()
    if (denied) return denied
    const b0 = await body()
    const ref = typeof b0.ref === 'string' ? b0.ref : ''
    // what Git takes as the name of a branch, letters of every script too, without the names that GitHub refuses itself: those that look like the
    // number of a commit or begin with `refs/` (https://docs.github.com/en/get-started/using-git/dealing-with-special-characters-in-branch-and-tag-names)
    if (!ref.startsWith('refs/heads/') || /^refs\/heads\/(?:[0-9a-f]{40}$|refs\/)/i.test(ref) || gitBytes(dir, ['check-ref-format', ref]).code !== 0) return invalid(`${ref || 'ref'} is not a valid ref name.`)
    if (typeof b0.sha !== 'string' || typeOf(dir, b0.sha) !== 'commit') return invalid('Object does not exist')
    if (revParse(dir, ref)) return invalid('Reference already exists')
    // the empty old value: only when the ref does not exist (two creates at once: one 422)
    const r = gitBytes(dir, ['update-ref', ref, b0.sha, ''], { env: movedBy(s.actorLogin(actor)) })
    if (r.code !== 0) return invalid('Reference already exists')
    return json(refJson(ref, b0.sha, api), 201)
  }

  if (method === 'PATCH' && rest[1] === 'refs' && rest[2] === 'heads' && rest.length >= 4) {
    const denied = write()
    if (denied) return denied
    const ref = `refs/heads/${rest.slice(3).join('/')}`
    const b0 = await body()
    const current = revParse(dir, ref)
    if (!current) return invalid('Reference does not exist')
    if (typeof b0.sha !== 'string' || typeOf(dir, b0.sha) !== 'commit') return invalid('Object does not exist')
    if (b0.force !== true && !isAncestor(dir, current, b0.sha)) return invalid('Update is not a fast forward')
    const branch = rest.slice(3).join('/')
    if (s.repo(fullName)?.protectedBranches?.includes(branch)) return invalid('Changes must be made through a pull request.')
    const r = gitBytes(dir, ['update-ref', ref, b0.sha, current], { env: movedBy(s.actorLogin(actor)) })
    // the ref moved meanwhile: GitHub answers the same
    if (r.code !== 0) return invalid('Update is not a fast forward')
    return json(refJson(ref, b0.sha, api))
  }

  if (method === 'DELETE' && rest[1] === 'refs' && rest[2] === 'heads' && rest.length >= 4) {
    const denied = write()
    if (denied) return denied
    const branch = rest.slice(3).join('/')
    const current = revParse(dir, `refs/heads/${branch}`)
    if (!current) return invalid('Reference does not exist')
    if (s.repo(fullName)?.protectedBranches?.includes(branch)) return invalid('Cannot delete a protected branch')
    return gitBytes(dir, ['update-ref', '-d', `refs/heads/${branch}`, current]).code === 0 ? new Response(null, { status: 204 }) : invalid('Reference does not exist')
  }

  return null
}

/** One file as a commit on a branch (`PUT …/contents/:path`). In an empty repository it is the first commit, on the default branch. */
async function putFile(s: FakeState, req: Request, fullName: string, path: string, actor: Actor, b: Bases): Promise<Response> {
  if (!s.canWrite(actor, fullName, 'contents')) return json({ message: 'Resource not accessible by integration', documentation_url: 'https://docs.github.com/rest' }, 403)
  const { message, content, branch, sha } = (await req.json().catch(() => ({}))) as Record<string, unknown>
  if (typeof message !== 'string' || typeof content !== 'string' || pathProblem(path)) return invalid('Invalid request.\n\n"message" and "content" are required.')
  const dir = s.gitDir(fullName)
  const defaultBranch = s.repo(fullName)?.defaultBranch ?? 'main'
  const name = typeof branch === 'string' ? branch : defaultBranch
  const ref = `refs/heads/${name}`
  const parent = revParse(dir, ref)
  if (!parent && (name !== defaultBranch || s.branches(fullName).length > 0)) return json({ message: `Branch ${name} not found`, documentation_url: 'https://docs.github.com/rest/repos/contents#create-or-update-file-contents' }, 404)
  if (parent && s.repo(fullName)?.protectedBranches?.includes(name)) return json({ message: 'Changes must be made through a pull request.', documentation_url: 'https://docs.github.com/rest' }, 409)
  const there = parent ? gitBytes(dir, ['rev-parse', '-q', '--verify', `${parent}:${path}`]).stdout.toString('utf8').trim() : ''
  if (there && sha === undefined) return invalid('Invalid request.\n\n"sha" wasn\'t supplied.')
  if (there && sha !== there) return json({ message: `${path} does not match ${String(sha)}`, documentation_url: 'https://docs.github.com/rest' }, 409)
  const work = mkdtempSync(join(tmpdir(), 'fake-github-file-'))
  try {
    writeFileSync(join(work, 'blob'), Buffer.from(content, 'base64'))
    const blob = ok(dir, ['hash-object', '-w', '--no-filters', join(work, 'blob')])
    const index = { GIT_INDEX_FILE: join(work, 'index') }
    if (parent) ok(dir, ['read-tree', parent], { env: index })
    ok(dir, ['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], { env: index })
    const date = `${Math.floor(s.now() / 1000)} +0000`
    const author = { GIT_AUTHOR_NAME: s.botLogin, GIT_AUTHOR_EMAIL: `${s.app.botUserId}+${s.botLogin}@users.noreply.github.com`, GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: 'noreply@github.com', GIT_COMMITTER_DATE: date }
    const commit = s.signatures.byGitHub(ok(dir, ['commit-tree', ok(dir, ['write-tree'], { env: index }), ...(parent ? ['-p', parent] : []), '-F', '-'], { input: message, env: author }))
    // the ref moved meanwhile: GitHub answers 409
    if (gitBytes(dir, ['update-ref', ref, commit, parent ?? ''], { env: movedBy(s.actorLogin(actor)) }).code !== 0) return json({ message: `is at another commit than expected`, documentation_url: 'https://docs.github.com/rest' }, 409)
    const api = `${b.api}/repos/${fullName}`
    return json({ content: { name: path.split('/').at(-1), path, sha: blob, url: `${api}/contents/${path}?ref=${name}` }, commit: commitJson(s, dir, commit, api, `${b.web}/${fullName}`) }, there ? 200 : 201)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** The tree of `ours` with what `theirs` changed since `from` (since the two parted, when it is not said), or null when they conflict. */
function joinedTree(dir: string, ours: string, theirs: string, from?: string): string | null {
  if (!from && isAncestor(dir, ours, theirs)) return ok(dir, ['rev-parse', `${theirs}^{tree}`])
  const merged = gitBytes(dir, ['merge-tree', '--write-tree', ...(from ? [`--merge-base=${from}`] : []), ours, theirs])
  return merged.code === 0 ? merged.stdout.toString('utf8').split('\n')[0]!.trim() : null
}

/** The commits of a branch that are not verified, while the branch it goes to wants signed commits (`required_signatures`). */
export function unverifiedFor(s: FakeState, fullName: string, base: string, headSha: string | null): string[] {
  if (headSha === null || !s.rulesets.has(fullName, base, 'required_signatures')) return []
  const dir = s.gitDir(fullName)
  const baseSha = revParse(dir, `refs/heads/${base}`)
  const shas = ok(dir, ['rev-list', headSha, ...(baseSha ? [`^${baseSha}`] : [])]).split('\n').filter(Boolean)
  const texts = shas.length > 0 ? commitTexts(dir, shas) : []
  return shas.filter((sha, i) => !s.signatures.verification(sha, texts[i]!).verified)
}

/** What a merge at GitHub is made of. */
export interface MergeOf {
  base: string
  headSha: string
  number: number
  title: string
  /** The name of the head branch, for the text of the merge commit. */
  head: string
}

export type MergeMethod = 'merge' | 'squash' | 'rebase'

/** Whether the settings of the repository allow it. */
export const mayMerge = (repo: { mergeMethods?: MergeMethod[] } | undefined, method: MergeMethod): boolean => !repo?.mergeMethods || repo.mergeMethods.includes(method)
export const notAllowed = (method: MergeMethod): string => `${{ merge: 'Merge commits', squash: 'Squash merges', rebase: 'Rebase merges' }[method]} are not allowed on this repository.`

/**
 * The merged pull request as a commit that no branch has yet, in one of the three ways of GitHub: a merge commit with the base and the head
 * as parents; one commit with the texts of all of them (`squash`); or each commit made again on the base, with its author and its text
 * (`rebase`). Null when the two conflict or a branch is gone.
 */
export function mergedCommit(s: FakeState, fullName: string, of: MergeOf, method: MergeMethod): { sha: string; onto: string } | null {
  const dir = s.gitDir(fullName)
  const baseSha = revParse(dir, `refs/heads/${of.base}`)
  if (!baseSha || typeOf(dir, of.headSha) !== 'commit') return null
  const date = `${Math.floor(s.now() / 1000)} +0000`
  const byGitHub = { GIT_AUTHOR_NAME: 'GitHub', GIT_AUTHOR_EMAIL: 'noreply@github.com', GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: 'noreply@github.com', GIT_COMMITTER_DATE: date }
  const commitOf = (tree: string, parents: string[], message: string, env = byGitHub): string => s.signatures.byGitHub(ok(dir, ['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-F', '-'], { input: message, env }))
  const commits = method === 'merge' ? [] : ok(dir, ['rev-list', '--reverse', '--no-merges', `${baseSha}..${of.headSha}`]).split('\n').filter(Boolean)
  const textOf = (commit: string): string => ok(dir, ['show', '-s', '--format=%B', commit]).trim()

  let sha = baseSha
  if (method === 'rebase') {
    for (const commit of commits) {
      const tree = joinedTree(dir, sha, commit, `${commit}^`)
      if (!tree) return null
      const [name = '', email = '', at = ''] = ok(dir, ['show', '-s', '--format=%an%x00%ae%x00%ad', '--date=raw', commit]).split('\0')
      sha = commitOf(tree, [sha], textOf(commit), { ...byGitHub, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: at })
    }
  } else {
    const tree = joinedTree(dir, baseSha, of.headSha)
    if (!tree) return null
    const [first = '', ...more] = commits.length === 1 ? textOf(commits[0]!).split('\n') : [of.title, '', ...commits.flatMap((commit) => [`* ${textOf(commit)}`, ''])]
    sha = method === 'squash'
      ? commitOf(tree, [baseSha], `${first} (#${of.number})\n${more.join('\n')}`)
      : commitOf(tree, [baseSha, of.headSha], `Merge pull request #${of.number} from ${fullName.split('/')[0]}/${of.head}\n\n${of.title}`)
  }
  return { sha, onto: baseSha }
}

/**
 * Moves the base branch to the merged pull request (SPC-13 step 11: after `POST /_dev/pulls/:owner/:repo/:number/merge`, `main` holds the
 * merged files). Returns its new head, or null when there is none (the base is left as it was).
 */
export function mergeIntoBase(s: FakeState, fullName: string, of: MergeOf, method: MergeMethod = 'merge'): string | null {
  const merged = mergedCommit(s, fullName, of, method)
  const dir = s.gitDir(fullName)
  // the old value: a base that moved meanwhile is not overwritten
  if (!merged || gitBytes(dir, ['update-ref', `refs/heads/${of.base}`, merged.sha, merged.onto]).code !== 0) return null
  if (s.repo(fullName)?.deletesBranches) gitBytes(dir, ['update-ref', '-d', `refs/heads/${of.head}`, of.headSha])
  return merged.sha
}
