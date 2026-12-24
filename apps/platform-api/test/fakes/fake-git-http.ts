/**
 * A Git smart HTTP server for tests (PLT-06): `GET <repo>/info/refs?service=git-upload-pack|git-receive-pack` with
 * HTTP Basic authentication, answering the ref advertisement with the `symref=HEAD:` capability. Only what the
 * platform reads (no pack transfer). Fake GitLab serves its projects' clone URLs with the same code.
 */
export interface FakeRepository {
  /** `refs/heads/<name>` → object id. */
  branches: Record<string, string>
  /** The branch HEAD points at; null for an empty repository. */
  head: string | null
  /** `user:token` pairs that may read; `push` ones may also push. */
  readers: Set<string>
  pushers: Set<string>
}

export interface FakeGitHttp {
  readonly port: number
  /** Adds a repository at `path` (e.g. `team/app.git`). */
  addRepository(path: string, repo: Partial<FakeRepository> & { branches?: Record<string, string> }): FakeRepository
  /** Deletes a repository: it then answers 404, as a host's does. */
  removeRepository(path: string): void
  /** Grants `username:token` read (and push) on a repository. */
  grant(path: string, username: string, token: string, opts?: { push?: boolean }): void
  /** Answers every request with this status (null: normal). */
  failWith(status: number | null): void
  readonly requests: Array<{ path: string; service: string; user: string | null }>
  stop(): void
}

const pkt = (line: string) => `${(Buffer.byteLength(line) + 4).toString(16).padStart(4, '0')}${line}`

/** The advertisement Git sends for `service`. */
export function advertisement(service: string, repo: FakeRepository): string {
  const caps = ['report-status', 'delete-refs', 'side-band-64k', 'quiet', 'ofs-delta', 'agent=git/2.47.0', ...(repo.head && repo.branches[repo.head] ? [`symref=HEAD:refs/heads/${repo.head}`] : [])]
  const lines: string[] = []
  const refs = Object.entries(repo.branches).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  if (refs.length === 0) lines.push(pkt(`${'0'.repeat(40)} capabilities^{}\0${caps.join(' ')}\n`))
  else {
    const headSha = repo.head ? repo.branches[repo.head] : undefined
    let first = true
    if (headSha && service === 'git-upload-pack') {
      lines.push(pkt(`${headSha} HEAD\0${caps.join(' ')}\n`))
      first = false
    }
    for (const [name, sha] of refs) {
      lines.push(pkt(first ? `${sha} refs/heads/${name}\0${caps.join(' ')}\n` : `${sha} refs/heads/${name}\n`))
      first = false
    }
  }
  return `${pkt(`# service=${service}\n`)}0000${lines.join('')}0000`
}

/** The user and token of a Basic header, or null. */
export function basicOf(header: string | null): { user: string; token: string } | null {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header ?? '')
  if (!m) return null
  const text = Buffer.from(m[1]!, 'base64').toString('utf8')
  const colon = text.indexOf(':')
  return colon < 0 ? null : { user: text.slice(0, colon), token: text.slice(colon + 1) }
}

/**
 * The answer to an `info/refs` request of `repo`, or null when the path is not one: 401 with a Basic challenge
 * without credentials or with wrong ones, 403 for receive-pack without push.
 */
export function infoRefsAnswer(url: URL, req: Request, find: (path: string) => FakeRepository | undefined, allowed?: (repo: FakeRepository, cred: { user: string; token: string }, push: boolean) => boolean): Response | null {
  const m = /^\/(.+?)\/info\/refs$/.exec(url.pathname)
  if (!m) return null
  const service = url.searchParams.get('service') ?? ''
  if (service !== 'git-upload-pack' && service !== 'git-receive-pack') return new Response('dumb HTTP is not served', { status: 403 })
  const repo = find(m[1]!) ?? find(`${m[1]!}.git`)
  const cred = basicOf(req.headers.get('authorization'))
  const challenge = { status: 401, headers: { 'www-authenticate': 'Basic realm="fake-git"' } }
  if (!cred) return new Response('authentication required', challenge)
  // like GitLab and Gitea: an unknown repository and a refused credential look the same
  if (!repo) return new Response('not found', { status: 404 })
  const push = service === 'git-receive-pack'
  const ok = allowed ? allowed(repo, cred, push) : (push ? repo.pushers : repo.readers).has(`${cred.user}:${cred.token}`) || (!push && repo.pushers.has(`${cred.user}:${cred.token}`))
  if (!ok) {
    if (push && (allowed ? allowed(repo, cred, false) : repo.readers.has(`${cred.user}:${cred.token}`))) return new Response('push refused', { status: 403 })
    return new Response('authentication failed', challenge)
  }
  return new Response(advertisement(service, repo), { headers: { 'content-type': `application/x-${service}-advertisement`, 'cache-control': 'no-cache' } })
}

export function createFakeGitHttp(): FakeGitHttp {
  const repos = new Map<string, FakeRepository>()
  const requests: FakeGitHttp['requests'] = []
  let failStatus: number | null = null
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const url = new URL(req.url)
      requests.push({ path: url.pathname, service: url.searchParams.get('service') ?? '', user: basicOf(req.headers.get('authorization'))?.user ?? null })
      if (failStatus !== null) return new Response('failing', { status: failStatus })
      return infoRefsAnswer(url, req, (p) => repos.get(p)) ?? new Response('not found', { status: 404 })
    },
  })
  return {
    port: server.port!,
    requests,
    addRepository(path, r) {
      const repo: FakeRepository = { branches: r.branches ?? { main: 'a'.repeat(40) }, head: r.head === undefined ? 'main' : r.head, readers: r.readers ?? new Set(), pushers: r.pushers ?? new Set() }
      repos.set(path.replace(/^\/+/, ''), repo)
      return repo
    },
    removeRepository(path) {
      repos.delete(path.replace(/^\/+/, ''))
    },
    grant(path, username, token, opts = {}) {
      const repo = repos.get(path.replace(/^\/+/, ''))
      if (!repo) throw new Error(`fake-git-http: no repository ${path}`)
      repo.readers.add(`${username}:${token}`)
      if (opts.push) repo.pushers.add(`${username}:${token}`)
    },
    failWith(status) {
      failStatus = status
    },
    stop() {
      server.stop(true)
    },
  }
}
