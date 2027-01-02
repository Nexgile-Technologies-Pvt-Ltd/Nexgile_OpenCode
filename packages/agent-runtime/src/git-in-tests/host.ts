/**
 * A Git server that is only in the memory, for the tests of packages (TOL-5): its repositories with their issues, and what it says after a push as the test has
 * written it. It answers as GitHub does (https://docs.github.com/en/rest), because one way is enough to try a package: every other server gives the same
 * to an agent.
 */
import type { TestRepository } from '@nexgile/agent-spec/schema'
import { durationMs } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { Fetch } from '../http/index.ts'
import { RepositoryInMemory } from './repository.ts'

export interface MadeUpPull {
  number: string; title: string; text: string; branch: string; into: string; state: 'open' | 'merged' | 'closed'; at: Date; comments: MadeUpComment[]
  /** Its last commit. It stays when it is closed, whatever becomes of the branch. */
  commit: string
}
export interface MadeUpComment { id: number; author: string; text: string; file: string | null; line: number | null; answers: number | null; at: Date; /** Somebody has deleted it, and some servers still name it. */ isGone?: boolean }
export interface MadeUpCheck { id: number; name: string; state: 'running' | 'green' | 'red'; words: string }

const USUAL_TIME = '1m'
/** Where it is. Nobody has this name. */
export const SITE_IN_TESTS = 'https://git.example.test'

/** A test names files of text. A made-up server for people has pictures, too. */
export type MadeUpRepository = Omit<TestRepository, 'files'> & { files: Readonly<Record<string, string | Uint8Array>> }

export class RepositoryOnHost {
  readonly git: RepositoryInMemory
  readonly pulls: MadeUpPull[] = []
  /** What went to each branch, the first push first. */
  readonly pushes: Array<{ branch: string; commit: string; at: Date }> = []
  private nextId = 1

  constructor(readonly spec: MadeUpRepository, private readonly now: () => Date, begun = now()) {
    this.git = new RepositoryInMemory(spec.files, spec.branch ?? 'main', begun)
  }

  fetch = (body: Uint8Array): Uint8Array => this.git.uploadPack(body)
  push(body: Uint8Array): Uint8Array {
    const { answer, changed } = this.git.receivePack(body)
    for (const { ref, to } of changed) {
      const branch = ref.replace('refs/heads/', '')
      this.pushes.push({ branch, commit: to, at: this.now() })
      for (const one of this.pulls) if (one.state === 'open' && one.branch === branch) one.commit = to
    }
    return answer
  }
  /** The last commit of a pull request. */
  endOf = ({ state, branch, commit }: MadeUpPull): string => (state === 'open' ? (this.tipOf(branch) ?? commit) : commit)
  /** Both sides have changed the same file in different ways since they went apart. A real server looks at the lines. */
  hasConflict(pull: MadeUpPull): boolean {
    const [mine, theirs] = [this.endOf(pull), this.tipOf(pull.into) ?? '']
    let base: string | undefined = theirs
    while (base !== undefined && !this.git.isOn(mine, base)) base = this.git.commit(base).parents[0]
    if (base === undefined || base === theirs) return false
    const [before, here, there] = [base, mine, theirs].map((id) => this.git.filesOf(id)) as [Record<string, string>, Record<string, string>, Record<string, string>]
    return Object.keys({ ...here, ...there }).some((path) => here[path] !== there[path] && here[path] !== before[path] && there[path] !== before[path])
  }
  tipOf = (branch: string): string | null => this.git.refs.get(`refs/heads/${branch}`) ?? null

  open({ title, text, branch, into }: Pick<MadeUpPull, 'title' | 'text' | 'branch' | 'into'>): MadeUpPull | string {
    if (this.pulls.some((one) => one.state === 'open' && one.branch === branch && one.into === into)) return `A pull request already exists for ${branch}.`
    if (this.tipOf(branch) === null || this.tipOf(into) === null) return 'One of the two branches is not there.'
    if (this.git.isOn(this.tipOf(into) ?? '', this.tipOf(branch) ?? '')) return `No commits between ${into} and ${branch}`
    const before = Math.max(0, ...(this.spec.issues ?? []).map((one) => Number(one.number) || 0), ...this.pulls.map((one) => Number(one.number)))
    const pull: MadeUpPull = { number: String(before + 1), title, text, branch, into, state: 'open', at: this.now(), comments: [], commit: this.tipOf(branch)! }
    for (const { author, text: said, file, line } of this.spec.comments ?? []) this.comment(pull, { author, text: said, file: file ?? null, line: line ?? null, answers: null })
    this.pulls.push(pull)
    return pull
  }
  comment(pull: MadeUpPull, said: Omit<MadeUpComment, 'id' | 'at'>): MadeUpComment {
    const one = { ...said, id: this.nextId++, at: this.now() }
    pull.comments.push(one)
    return one
  }

  /** What the checks say about a commit. The first pushes to a branch are red, as many as the test says. */
  checksOf(commit: string): MadeUpCheck[] {
    const push = this.pushes.find((one) => one.commit === commit)
    if (!push) return []
    const nth = this.pushes.filter(({ branch }) => branch === push.branch).indexOf(push) + 1
    const since = this.now().getTime() - push.at.getTime()
    return (this.spec.checks ?? []).map(({ name, red_first: red = 0, words = '', takes = USUAL_TIME, never_answers: never }, at) => ({
      id: this.pushes.indexOf(push) * 100 + at + 1, name,
      state: never || since < (durationMs(takes) ?? 0) ? 'running' : nth <= red ? 'red' : 'green',
      words: nth <= red ? words : '',
    }))
  }
  checkOf = (id: number): MadeUpCheck | null => this.checksOf(this.pushes[Math.floor((id - 1) / 100)]?.commit ?? '').find((one) => one.id === id) ?? null
}

export interface MadeUpGitHost {
  fetch: Fetch
  /** What stands in it now, for whoever looks at how a test has ended. */
  repository(name: string): RepositoryOnHost | null
  /** One more, or a new one in the place of an old one. */
  add(repository: MadeUpRepository): RepositoryOnHost
  all(): RepositoryOnHost[]
}

/** Whoever asks may read and write in all of them: the rules of the connection stand before it. */
export function createGitHost(repositories: readonly MadeUpRepository[], { now = () => new Date(), site = SITE_IN_TESTS, begun }: { now?: () => Date; site?: string; /** When the first commits were made. The same time gives the same commits. */ begun?: Date } = {}): MadeUpGitHost {
  const all = new Map<string, RepositoryOnHost>()
  const add: MadeUpGitHost['add'] = (spec) => {
    const one = new RepositoryOnHost(spec, now, begun)
    all.set(spec.name.toLowerCase(), one)
    return one
  }
  for (const spec of repositories) add(spec)
  const repository: MadeUpGitHost['repository'] = (name) => all.get(name.toLowerCase()) ?? null
  const answer = async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const path = decodeURIComponent(url.pathname)
    const git = /^\/(.+)\.git\/(info\/refs|git-upload-pack|git-receive-pack)$/.exec(path)
    if (git) {
      const at = repository(git[1]!)
      const service = git[2] === 'info/refs' ? url.searchParams.get('service') : git[2]!
      if (!at || (service !== 'git-upload-pack' && service !== 'git-receive-pack')) return new Response('Repository not found.', { status: 404 })
      const kind = `application/x-${service}`
      if (git[2] === 'info/refs') return new Response(Buffer.from(at.git.advertised(service)), { headers: { 'content-type': `${kind}-advertisement`, 'cache-control': 'no-cache' } })
      const body = await bytesOf(request)
      return new Response(Buffer.from(service === 'git-upload-pack' ? at.fetch(body) : at.push(body)), { headers: { 'content-type': `${kind}-result`, 'cache-control': 'no-cache' } })
    }
    const api = /^\/api\/v3\/repos\/([^/]+\/[^/]+)\/(.+)$/.exec(path)
    const at = api && repository(api[1]!)
    if (!at) return json({ message: 'Not Found' }, 404)
    return rest(at, `${site}/${at.spec.name}`, request.method, api[2]!, url.searchParams, request.method === 'POST' ? ((await request.json()) as JsonObject) : {})
  }
  return { repository, add, all: () => [...all.values()], fetch: (input, init) => answer(new Request(input as string, init as RequestInit)) }
}

async function bytesOf(request: Request): Promise<Uint8Array> {
  const bytes = Buffer.from(await request.arrayBuffer())
  // a program of Git packs what is long
  return request.headers.get('content-encoding') === 'gzip' ? Bun.gunzipSync(bytes) : bytes
}
const json = (value: Json, status = 200): Response => Response.json(value, { status })

/** One page of a list, and what the header `Link` of GitHub and GitLab says about the others. No page holds more than 100. */
export function inPages<One>(all: readonly One[], query: URLSearchParams, address = ''): { some: One[]; links: string | null } {
  const [size, page] = [Math.min(100, Number(query.get('per_page') ?? 30)), Number(query.get('page') ?? 1)]
  const last = Math.max(1, Math.ceil(all.length / size))
  const to = (number: number, rel: string): string => `<${address}?per_page=${size}&page=${number}>; rel="${rel}"`
  return { some: all.slice((page - 1) * size, page * size), links: page < last ? `${to(page + 1, 'next')}, ${to(last, 'last')}` : null }
}

function rest(at: RepositoryOnHost, page: string, method: string, path: string, query: URLSearchParams, body: JsonObject): Response {
  const [what, name, more, last, end] = path.split('/')
  const none = json({ message: 'Not Found' }, 404)
  const pullOf = (one: MadeUpPull): JsonObject => ({
    number: Number(one.number), title: one.title, body: one.text, state: one.state === 'open' ? 'open' : 'closed', merged_at: one.state === 'merged' ? one.at.toISOString() : null, draft: false,
    html_url: `${page}/pull/${one.number}`, head: { ref: one.branch, sha: at.endOf(one) }, base: { ref: one.into, sha: at.tipOf(one.into) ?? '' }, mergeable: !at.hasConflict(one),
  })
  const commentOf = (one: MadeUpComment, pull: MadeUpPull): JsonObject => ({ id: one.id, user: { login: one.author }, body: one.text, path: one.file, line: one.line, created_at: one.at.toISOString(), html_url: `${page}/pull/${pull.number}#comment-${one.id}` })
  const paged = (all: Json[]): Json[] => inPages(all, query).some
  /** A list that stands by itself also says in a header which page is the last one. */
  const listed = (all: Json[]): Response => {
    const { some, links } = inPages(all, query, `${page}/api/${path}`)
    return Response.json(some, { headers: links === null ? {} : { link: links } })
  }
  const pull = (number: string | undefined): MadeUpPull | undefined => at.pulls.find((one) => one.number === number)

  if (what === 'issues' && more === undefined) {
    const one = at.spec.issues?.find((each) => each.number === name)
    return one ? json({ number: Number(one.number), title: one.title, body: one.text ?? '', state: 'open', html_url: `${page}/issues/${one.number}` }) : none
  }
  if (what === 'pulls' && name === undefined) {
    if (method !== 'POST') {
      const branch = query.get('head')?.split(':').slice(1).join(':')
      return listed(at.pulls.filter((one) => (branch === undefined || one.branch === branch) && (query.get('state') === 'all' || one.state === 'open')).reverse().map(pullOf))
    }
    const opened = at.open({ title: String(body.title), text: String(body.body ?? ''), branch: String(body.head), into: String(body.base) })
    return typeof opened === 'string' ? json({ message: 'Validation Failed', errors: [{ message: opened }] }, 422) : json(pullOf(opened), 201)
  }
  if ((what === 'pulls' || what === 'issues') && name !== undefined) {
    const one = pull(name)
    if (!one) return none
    if (more === undefined) return json(pullOf(one))
    if (more === 'reviews') return json([])
    if (more !== 'comments') return none
    // beside a line stand those of the page of the change, and all others below the talk
    const isOfLine = what === 'pulls'
    if (method !== 'POST') {
      const said = one.comments.filter((each) => (each.file !== null) === isOfLine)
      // those below the talk come only the oldest first, whatever is asked
      return listed((isOfLine && query.get('sort') === 'created' && query.get('direction') === 'desc' ? said.toReversed() : said).map((each) => commentOf(each, one)))
    }
    const to = end === 'replies' ? one.comments.find((each) => each.id === Number(last)) : undefined
    if (isOfLine && !to) return none
    return json(commentOf(at.comment(one, { author: 'agent', text: String(body.body), file: to?.file ?? null, line: to?.line ?? null, answers: to?.id ?? null }), one), 201)
  }
  if (what === 'commits' && more === 'check-runs') {
    const runs = at.checksOf(name!).map((one) => ({
      id: one.id, name: one.name, status: one.state === 'running' ? 'in_progress' : 'completed', conclusion: one.state === 'running' ? null : one.state === 'green' ? 'success' : 'failure',
      html_url: `${page}/runs/${one.id}`, output: { title: one.state === 'red' ? one.words : null, summary: null, annotations_count: 0 }, app: { slug: 'made-up' },
    }))
    return json({ total_count: runs.length, check_runs: paged(runs) })
  }
  if (what === 'commits' && more === 'status') return json({ state: 'success', statuses: [] })
  if (what === 'compare') {
    const [from, to] = path.slice('compare/'.length).split('...') as [string, string]
    const [before, after] = [at.tipOf(from) ?? from, at.tipOf(to) ?? to]
    return at.git.has(before) && at.git.has(after) ? json({ status: before === after ? 'identical' : at.git.isOn(after, before) ? 'ahead' : 'diverged' }) : none
  }
  return none
}
