/**
 * The Git credential socket (RUN-03 step 3): a Unix socket, mode 0600, that `git-credential-nexgile` and the `gh`
 * wrapper (`infra/runner/bin/`) ask for the GitHub token, so no token is ever written to a file, a remote URL or
 * the environment of an agent's commands.
 *
 * One JSON line per connection, one JSON line back:
 * - `{ "op": "git", "protocol": "https", "host": "github.com", "path": "owner/repo.git" }` answers
 *   `{ "username": "x-access-token", "password": "<token>" }` only when the protocol and host (with its port, as Git
 *   sends it) are those of `GITHUB_WEB_URL` and the repository is connected to the workspace; otherwise
 *   `{ "error": "not_connected", "message": ... }`. Host and path are compared lower-cased, so
 *   `github.com.evil.example` or `evil.example/github.com` never get a token. The token is the one of the repository's
 *   own App installation: a workspace's repositories can be of several GitHub accounts (RPO-5.1).
 * - The same request for a GitLab or generic host (RUN-19) answers `{ "username": <the connection's, `nexgile` for
 *   GitLab>, "password": "<token>" }` only from the entry whose host and sub-path match and whose repositories name
 *   the repository (`GitHostTokens.forGit`); `http` only in development and test.
 * - `{ "op": "refused", "password": "<token>" }`, what Git says when the host refused a password, answers `{}`: the broker
 *   then asks for a new token before it gives one again (`refused`). The caller has the token already.
 * - `{ "op": "gh" }` answers `{ "token": "<token>", "host": "<host>" }`.
 * - The socket of one session whose commits stand in a person's name (PRQ-6, `person-git/`) answers both from what holds for
 *   the session (`person`): an access to push through the platform, a token that only reads, and for `gh` the folder of its
 *   settings (`config`), which lead it to the session's own socket for the GitHub API, in place of a token.
 *   `{ "op": "commit" }` says that a hook refused a commit for want of an account, and answers `{}`.
 * - Any other `op` (RUN-19's `api` included) is `bad_request`: the runner's GitLab client takes its token from
 *   `GitHostTokens` in the runner's own memory, so no socket hands a GitLab API token to a command.
 * - When the socket was closed between the connection and the request (`renewSocket`): `{ "error": "closed" }`.
 * - When the broker has no valid token: `{ "error": "unavailable", "message": <the broker's text> }`.
 * - Limits: one line of at most 4 KiB, read within 2 s, at most 32 connections at once; anything else gets
 *   `{ "error": "bad_request" }` and the connection is closed. A client keeps its side open until the answer
 *   arrives (Bun closes a Unix socket connection whose client half-closed, so its answer would be lost).
 *
 * Each request is one `git.credential_request` line (op, host, repository, result), never the token.
 */
import { chmodSync, lstatSync, mkdirSync, renameSync, unlinkSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { dirname } from 'node:path'
import { z } from 'zod'
import { logEvent } from '../log.ts'
import { repositoryOfPath, type GitHubHost } from './host.ts'
import { GitHubAccessError, tokenForRepository, UNAVAILABLE_MESSAGE, type GitHubAccess } from './token-broker.ts'
import type { GitHostTokens } from '../gitlab/host-tokens.ts'

export const NOT_CONNECTED_MESSAGE = 'This repository is not connected to this cloud workspace.'
export const MAX_REQUEST_BYTES = 4 * 1024
export const READ_TIMEOUT_MS = 2_000
export const MAX_CONNECTIONS = 32

/** What the socket needs from the broker. */
export interface CredentialSource {
  get(): Promise<GitHubAccess>
  allows(nameWithOwner: string): boolean
  /** The host refused this token; true when a new one is asked for next. */
  refused(token: string): boolean
}

export interface CredentialSocketOptions {
  path: string
  broker: CredentialSource
  host: GitHubHost
  /** `protocol=http` gets a token only when true (development and test, the plain-HTTP fake). */
  allowHttp: boolean
  /** RUN-19: the GitLab and generic connections' tokens, for any host other than GitHub's. */
  hostTokens?: Pick<GitHostTokens, 'forGit'>
  /** PRQ-6: what holds for the session whose socket this is. Null: as without it. */
  person?: SessionCredentials
  maxRequestBytes?: number
  readTimeoutMs?: number
  maxConnections?: number
}

export interface SessionCredentials {
  forGit(protocol: string, host: string, path: string | undefined): Promise<CredentialAnswer | null>
  forGh(): Promise<CredentialAnswer | null>
  commitRefused(): Promise<void>
}

export interface CredentialSocket {
  path: string
  close(): Promise<void>
}

const Request = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('git'),
    protocol: z.string().max(20),
    host: z.string().max(300),
    path: z.string().max(1024).optional(),
  }),
  z.strictObject({ op: z.literal('gh') }),
  z.strictObject({ op: z.literal('commit') }),
  z.strictObject({ op: z.literal('refused'), password: z.string().min(1).max(MAX_REQUEST_BYTES) }),
])

export type CredentialAnswer = Record<string, string | boolean>
type Answer = CredentialAnswer
type Result = 'ok' | 'not_connected' | 'unavailable' | 'bad_request'

export async function startCredentialSocket(opts: CredentialSocketOptions): Promise<CredentialSocket> {
  const maxBytes = opts.maxRequestBytes ?? MAX_REQUEST_BYTES
  const timeoutMs = opts.readTimeoutMs ?? READ_TIMEOUT_MS
  const maxConnections = opts.maxConnections ?? MAX_CONNECTIONS
  const webProtocol = opts.host.protocol.replace(/:$/, '')
  let open = 0

  mkdirSync(dirname(opts.path), { recursive: true, mode: 0o700 })
  isSocketThere(opts.path)

  const log = (fields: { op: string; host?: string; repository?: string | null; result: Result; reason?: string }) => {
    logEvent('git.credential_request', {
      op: fields.op.slice(0, 20),
      host: fields.host === undefined ? null : fields.host.slice(0, 120),
      repository: fields.repository ? fields.repository.slice(0, 200) : null,
      result: fields.result,
      ...(fields.reason ? { reason: fields.reason } : {}),
    }, fields.result === 'ok' ? 'info' : 'warn')
  }

  async function answer(line: string): Promise<Answer> {
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch {
      log({ op: 'unknown', result: 'bad_request', reason: 'invalid_json' })
      return { error: 'bad_request' }
    }
    const parsed = Request.safeParse(raw)
    if (!parsed.success) {
      const op = raw && typeof raw === 'object' && typeof (raw as { op?: unknown }).op === 'string' ? (raw as { op: string }).op : 'unknown'
      log({ op, result: 'bad_request', reason: 'invalid_request' })
      return { error: 'bad_request' }
    }
    const req = parsed.data
    if (req.op === 'refused') {
      opts.broker.refused(req.password)
      return {}
    }
    if (req.op === 'commit') {
      await opts.person?.commitRefused().catch(() => undefined)
      return {}
    }
    const own = await personsAnswer(req)
    if (own) return own
    if (req.op === 'gh') {
      try {
        const access = await opts.broker.get()
        log({ op: 'gh', host: opts.host.host, result: 'ok' })
        return { token: access.token, host: opts.host.host, enterprise: !opts.host.isDotCom && !opts.host.hostname.endsWith('.ghe.com') }
      } catch (error) {
        log({ op: 'gh', host: opts.host.host, result: 'unavailable' })
        return { error: 'unavailable', message: error instanceof GitHubAccessError ? error.message : UNAVAILABLE_MESSAGE }
      }
    }
    const protocol = req.protocol.toLowerCase()
    const host = req.host.toLowerCase()
    if (host !== opts.host.host && opts.hostTokens) {
      let found
      try {
        found = await opts.hostTokens.forGit(protocol, host, req.path)
      } catch {
        found = { kind: 'unavailable' as const, message: UNAVAILABLE_MESSAGE, repository: null }
      }
      if (found.kind === 'ok') {
        log({ op: 'git', host, repository: found.repository, result: 'ok' })
        return { username: found.entry.username, password: found.entry.token }
      }
      if (found.kind === 'unavailable') {
        log({ op: 'git', host: req.host, repository: found.repository, result: 'unavailable' })
        return { error: 'unavailable', message: found.message }
      }
      log({ op: 'git', host: req.host, repository: found.repository, result: 'not_connected', reason: found.reason })
      return { error: 'not_connected', message: NOT_CONNECTED_MESSAGE }
    }
    const repository = req.path === undefined ? null : repositoryOfPath(req.path)
    const notConnected = (reason: string): Answer => {
      log({ op: 'git', host: req.host, repository, result: 'not_connected', reason })
      return { error: 'not_connected', message: NOT_CONNECTED_MESSAGE }
    }
    if (protocol !== webProtocol || (protocol === 'http' && !opts.allowHttp)) return notConnected('protocol')
    if (host !== opts.host.host) return notConnected('host')
    if (!repository) return notConnected('path')
    if (!opts.broker.allows(repository)) return notConnected('repository')
    try {
      const access = await opts.broker.get()
      log({ op: 'git', host, repository, result: 'ok' })
      return { username: 'x-access-token', password: tokenForRepository(access, repository) }
    } catch (error) {
      log({ op: 'git', host, repository, result: 'unavailable' })
      return { error: 'unavailable', message: error instanceof GitHubAccessError ? error.message : UNAVAILABLE_MESSAGE }
    }
  }

  /** Null: the session has none of its own for this. */
  async function personsAnswer(req: Extract<z.infer<typeof Request>, { op: 'git' | 'gh' }>): Promise<Answer | null> {
    if (!opts.person) return null
    const host = req.op === 'gh' ? opts.host.host : req.host.toLowerCase()
    let found: Answer | null
    try {
      found = await (req.op === 'gh' ? opts.person.forGh() : opts.person.forGit(req.protocol.toLowerCase(), host, req.path))
    } catch (error) {
      found = { error: 'unavailable', message: error instanceof GitHubAccessError ? error.message : UNAVAILABLE_MESSAGE }
    }
    if (found) log({ op: req.op, host, result: found.error === undefined ? 'ok' : 'unavailable', reason: 'person' })
    return found
  }

  const onConnection = (socket: Socket) => {
    open++
    let counted = true
    // Counted until answered or gone (Bun does not always emit `close` on the server side after `end`).
    const release = () => {
      if (!counted) return
      counted = false
      open--
    }
    let done = false
    let buffered = Buffer.alloc(0)
    const finish = (body: Answer) => {
      if (done) return
      done = true
      clearTimeout(timer)
      release()
      socket.end(`${JSON.stringify(body)}\n`)
    }
    const refuse = (reason: string) => {
      if (done) return
      log({ op: 'unknown', result: 'bad_request', reason })
      finish({ error: 'bad_request' })
    }
    socket.on('close', release)
    socket.on('error', release)
    const timer = setTimeout(() => refuse('timeout'), timeoutMs)
    if (open > maxConnections) {
      // Answered on the next turn: a write inside the connection callback can be lost.
      setImmediate(() => refuse('too_many_connections'))
      return
    }
    const handle = (line: string) => {
      if (done) return
      clearTimeout(timer)
      // One that connected before the socket was closed gets no token after it: `git-credential-nexgile` asks again at the address
      if (isClosed) return finish({ error: 'closed' })
      socket.pause()
      void answer(line).then(finish, () => finish({ error: 'bad_request' }))
    }
    socket.on('data', (chunk: Buffer) => {
      if (done) return
      buffered = Buffer.concat([buffered, chunk])
      const newline = buffered.indexOf(0x0a)
      if (newline >= 0) {
        if (newline > maxBytes) return refuse('too_large')
        return handle(buffered.subarray(0, newline).toString('utf8'))
      }
      if (buffered.length > maxBytes) refuse('too_large')
    })
    socket.on('end', () => {
      if (done) return
      if (buffered.length === 0) return refuse('empty')
      handle(buffered.toString('utf8'))
    })
  }

  let isClosed = false
  const server: Server = createServer({ allowHalfOpen: true }, onConnection)
  // It listens under a name of its own and then takes the address in one step, also from the socket before it: whoever asks finds
  // either the old one or the new one, never nothing. And Bun removes the name that a server listened on when it closes: the end
  // of the old one must not take the address away.
  const ownName = `${opts.path}.${(++sockets).toString(36)}`
  if (isSocketThere(ownName)) unlinkSync(ownName)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(ownName, () => {
      server.off('error', reject)
      resolve()
    })
  })
  chmodSync(ownName, 0o600)
  const { ino } = lstatSync(ownName)
  renameSync(ownName, opts.path)
  logEvent('git.credential_socket', { result: 'listening', path: opts.path })

  return {
    path: opts.path,
    close: () => new Promise<void>(resolve => {
      isClosed = true
      // Bun does not always call close's callback once the last connection is gone; do not wait for it long.
      const timer = setTimeout(resolve, 200)
      server.close(() => { clearTimeout(timer); resolve() })
      try {
        // the address may be another socket's by now
        if (lstatSync(opts.path).ino === ino) unlinkSync(opts.path)
      } catch { /* already gone */ }
    }),
  }
}

/** How many this process has opened: no two of them have the same name of their own. */
let sockets = 0

/** Whether a socket is there, such as the one of a runner that was killed; anything else at that path is not touched. */
function isSocketThere(path: string): boolean {
  let stat
  try {
    stat = lstatSync(path)
  } catch {
    return false
  }
  if (!stat.isSocket()) throw new Error(`NEXGILE_GIT_CREDENTIAL_SOCKET: ${path} exists and is not a socket`)
  return true
}
