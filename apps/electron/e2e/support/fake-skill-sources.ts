/**
 * A local GitHub (API + raw files) and Smithery for the Skills Marketplace preview and
 * install tests (SKL-02, SKL-03). Repositories are file maps that a test can change:
 * commit shas come from the content, so an edit upstream is a new commit, and a folder's
 * tree sha changes exactly when something under it changes.
 *
 * Point the app at it with NEXGILE_GITHUB_API_URL=`${url}/api`,
 * NEXGILE_GITHUB_RAW_URL=`${url}/raw` and NEXGILE_SMITHERY_REGISTRY_URL=`${url}/smithery`.
 */
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export type RepoFiles = Record<string, string>

export interface FakeSkillSources {
  url: string
  repos: Record<string, RepoFiles>
  smithery: unknown[]
  requests: string[]
  /** GitHub's API answers that its hourly limit is reached, until it is set back */
  rateLimited: boolean
  /** While set, the files of a repository whose path holds this text are not answered */
  heldFiles: string | null
  env(): Record<string, string>
  close(): Promise<void>
}

const blobSha = (content: Buffer) => createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex')
const sha1 = (text: string) => createHash('sha1').update(text).digest('hex')

function digest(files: RepoFiles, prefix: string): string {
  return Object.keys(files).filter(p => p.startsWith(prefix)).sort().map(p => `${p}\0${blobSha(Buffer.from(files[p]!))}`).join('\n')
}

export async function startFakeSkillSources(repos: Record<string, RepoFiles>, smithery: unknown[] = []): Promise<FakeSkillSources> {
  const state: FakeSkillSources = {
    url: '',
    repos,
    smithery,
    requests: [],
    rateLimited: false,
    heldFiles: null,
    env: () => ({
      NEXGILE_GITHUB_API_URL: `${state.url}/api`,
      NEXGILE_GITHUB_RAW_URL: `${state.url}/raw`,
      NEXGILE_SMITHERY_REGISTRY_URL: `${state.url}/smithery`,
    }),
    close: async () => {},
  }
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    state.requests.push(url.pathname + url.search)
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close', ...headers })
      res.end(JSON.stringify(body))
    }
    if (state.rateLimited && url.pathname.startsWith('/api/')) {
      return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1900000000' })
    }
    const files = (m: RegExpMatchArray) => state.repos[`${m[1]}/${m[2]}`]
    let m = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/commits\/([^/]+)$/)
    if (m) return files(m) ? json(200, { sha: sha1(digest(files(m)!, '')) }) : json(404, { message: 'Not Found' })
    m = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/git\/trees\/([^/]+)$/)
    if (m) return files(m) ? json(200, { sha: m[3], tree: Object.keys(files(m)!).map(path => ({ path, type: 'blob' })) }) : json(404, {})
    m = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/git\/commits\/([^/]+)$/)
    if (m) return files(m) ? json(200, { sha: m[3], tree: { sha: sha1(`tree:${digest(files(m)!, '')}`) } }) : json(404, {})
    m = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/contents\/?(.*)$/)
    if (m) {
      const repo = files(m)
      if (!repo) return json(404, { message: 'Not Found' })
      const dir = decodeURIComponent(m[3] ?? '').replace(/\/+$/, '')
      const prefix = dir ? `${dir}/` : ''
      const entries = new Map<string, unknown>()
      for (const [path, content] of Object.entries(repo)) {
        if (!path.startsWith(prefix)) continue
        const [name, ...rest] = path.slice(prefix.length).split('/')
        if (rest.length === 0) {
          const buffer = Buffer.from(content)
          entries.set(name!, { name, path, type: 'file', size: buffer.length, sha: blobSha(buffer) })
        } else if (!entries.has(name!)) {
          entries.set(name!, { name, path: `${prefix}${name}`, type: 'dir', size: 0, sha: sha1(`tree:${digest(repo, `${prefix}${name}/`)}`) })
        }
      }
      return entries.size ? json(200, [...entries.values()]) : json(404, { message: 'Not Found' })
    }
    if (url.pathname === '/api/search/repositories') return json(200, { total_count: 0, items: [] })
    m = url.pathname.match(/^\/raw\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/)
    if (m) {
      if (state.heldFiles && url.pathname.includes(state.heldFiles)) return
      const content = files(m)?.[decodeURIComponent(m[4]!)]
      res.writeHead(content === undefined ? 404 : 200, { 'Content-Type': 'text/plain', Connection: 'close' })
      return res.end(content ?? '404: Not Found')
    }
    if (url.pathname === '/smithery/skills') {
      return json(200, { skills: state.smithery, pagination: { currentPage: 1, pageSize: 20, totalPages: 1, totalCount: state.smithery.length } })
    }
    json(404, {})
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  state.close = () => new Promise<void>(resolve => {
    server.closeAllConnections?.()
    server.close(() => resolve())
  })
  return state
}
