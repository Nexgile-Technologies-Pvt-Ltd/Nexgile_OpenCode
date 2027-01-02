/**
 * Git smart HTTP for the fake GitHub (OPS-01 step 5): runs `git http-backend` (CGI) for one
 * request over the bare repositories under the git root. Clone, fetch and push work; the caller
 * checks the Basic credentials first.
 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { gitEnv, movedBy } from './repos.ts'

/** `/<owner>/<repo>.git/<rest>` (also under the `/git/` alias): the repository and the CGI path. */
export function parseGitPath(pathname: string): { fullName: string; pathInfo: string; push: boolean } | null {
  const m = /^(?:\/git)?\/([\w.-]+)\/([\w.-]+?)\.git(\/(?:info\/refs|git-upload-pack|git-receive-pack|HEAD|objects\/.*))$/.exec(pathname)
  if (!m) return null
  const [, owner, repo, rest] = m
  return { fullName: `${owner}/${repo}`, pathInfo: `/${owner}/${repo}.git${rest}`, push: rest === '/git-receive-pack' }
}

/** Whether the request is the push half of the protocol (`info/refs?service=git-receive-pack` or the pack itself). */
export function isPushRequest(pathname: string, search: URLSearchParams): boolean {
  return pathname.endsWith('/git-receive-pack') || (pathname.endsWith('/info/refs') && search.get('service') === 'git-receive-pack')
}

/** `protectedBranches`: a push to one of them is refused, as on GitHub; `names`, `messages`: what a ruleset says of the name of a branch and of each commit's message (`hooks/update`). */
export async function gitHttpBackend(req: Request, opts: { gitRoot: string; pathInfo: string; remoteUser: string; protectedBranches?: readonly string[]; names?: string; messages?: string }): Promise<Response> {
  const url = new URL(req.url)
  const body = req.method === 'GET' || req.method === 'HEAD' ? new Uint8Array() : new Uint8Array(await req.arrayBuffer())
  const env = gitEnv({
    GIT_PROJECT_ROOT: opts.gitRoot,
    GIT_HTTP_EXPORT_ALL: '1',
    PATH_INFO: opts.pathInfo,
    REQUEST_METHOD: req.method,
    QUERY_STRING: url.search.replace(/^\?/, ''),
    CONTENT_TYPE: req.headers.get('content-type') ?? '',
    CONTENT_LENGTH: String(body.byteLength),
    REMOTE_USER: opts.remoteUser,
    REMOTE_ADDR: '127.0.0.1',
    SERVER_PROTOCOL: 'HTTP/1.1',
    ...movedBy(opts.remoteUser),
    ...(req.headers.get('git-protocol') ? { GIT_PROTOCOL: req.headers.get('git-protocol')! } : {}),
    ...(opts.protectedBranches?.length || opts.names || opts.messages
      ? { FAKE_GITHUB_PROTECTED: opts.protectedBranches?.join('\n') ?? '', FAKE_GITHUB_BRANCH_NAMES: opts.names ?? '', FAKE_GITHUB_MESSAGES: opts.messages ?? '', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: join(import.meta.dir, 'hooks') }
      : {}),
    ...(req.headers.get('content-encoding') ? { HTTP_CONTENT_ENCODING: req.headers.get('content-encoding')! } : {}),
  })
  const child = spawn('git', ['http-backend'], { env, stdio: ['pipe', 'pipe', 'pipe'] })
  const chunks: Buffer[] = []
  const errors: Buffer[] = []
  child.stdout.on('data', (d: Buffer) => chunks.push(d))
  child.stderr.on('data', (d: Buffer) => errors.push(d))
  child.stdin.on('error', () => { /* the backend may stop reading early on an error */ })
  child.stdin.end(body)
  const code = await new Promise<number>((resolvePromise) => {
    child.on('error', () => resolvePromise(127))
    child.on('close', c => resolvePromise(c ?? 1))
  })
  const out = Buffer.concat(chunks)
  const split = out.indexOf('\r\n\r\n') >= 0 ? out.indexOf('\r\n\r\n') : out.indexOf('\n\n')
  if (split < 0) {
    const detail = Buffer.concat(errors).toString('utf8').trim() || `git http-backend exited with code ${code}`
    return new Response(`${detail}\n`, { status: 500, headers: { 'content-type': 'text/plain' } })
  }
  const sepLength = out[split] === 13 ? 4 : 2
  const headers = new Headers()
  let status = 200
  for (const line of out.subarray(0, split).toString('latin1').split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i <= 0) continue
    const name = line.slice(0, i).trim()
    const value = line.slice(i + 1).trim()
    if (name.toLowerCase() === 'status') status = Number.parseInt(value, 10) || 200
    else headers.append(name, value)
  }
  return new Response(out.subarray(split + sepLength), { status, headers })
}
