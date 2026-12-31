/**
 * PRQ-6: where a runner's Git pushes in the name of the person who works in a session (docs/security/person-git-tokens.md).
 *
 * `/api/v1/git-person/<repository>.git` stands for the repository at its Git server, for pushes only. The runner comes with an access
 * of the platform (push-token.ts); what the person allowed at the server is added here and never leaves this service.
 *
 * - **Each request** reads the rows again: the organisation's choice, that the person is in the workspace, that the repository is, and
 *   their account. While a long push runs that is read every 15 seconds, and the push ends when one of them does.
 * - **The person's rights and no more**: the server decides what they may push to. A person can often pass by the rules of a branch
 *   where our bot cannot, so nothing is pushed to a branch whose rules could not stop them (`guardOf`).
 * - **Never in another name**: a no is a no, with words that say what to do. Nothing here falls back to the bot. Only the files of
 *   Git LFS go up with the organisation's own access, because the server's answer about them can hold the access that it was asked
 *   with; whoever may not push there is refused before.
 * - **Nothing is kept.** A push goes on as it comes, whatever its size.
 *
 * The route is no part of the client's contract, because its path is Git's.
 */
import type { Context, Hono } from 'hono'
import type { AppEnv } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { gitRefusal, withLastWord } from '../../../relay/git-wire.ts'
import { guardOf } from './guard.ts'
import { GIT_AUTHORIZATION, gitUrlOf, MAX_COMMAND_BYTES, readCommands, refusalOf, type PushCommand } from './host-git.ts'
import { HostAway } from './hosts.ts'
import { readPushToken } from './push-token.ts'
import { accountNeeded, hostName, PersonRefusal } from './words.ts'
import { PERSON_PUSH_PATH, repositoryFor, type PersonRepository, type Worker } from './workspace.ts'

export const PERSON_PUSH_ROUTE_ID = 'git.person.push'
/** Runners of many workspaces may share an address. */
export const PERSON_PUSH_PER_ADDRESS_MINUTE = 3_000
export const PERSON_PUSH_PER_PERSON_MINUTE = 120
/** GitHub takes no more in one push (https://docs.github.com/en/get-started/using-git/troubleshooting-the-2-gb-push-limit). */
export const PERSON_PUSH_MAX_BYTES = 2 * 1024 * 1024 * 1024
/** While a push runs, whether its person still may is read this often; a test reads it sooner. */
export const watching = { everyMs: 15_000 }
const LFS_BODY_BYTES = 1024 * 1024
/** For so long a Git server may say nothing: it looks through a large push before it answers. */
const SILENCE_SECONDS = 255
const FIRST_ANSWER_MS = 30_000
const MAX_REDIRECTS = 3

const RECEIVE = 'git-receive-pack'
const LFS_TYPE = 'application/vnd.git-lfs+json'
/** What Git LFS asks a server before and after it uploads. */
const LFS_PATHS: ReadonlyArray<readonly [method: string, path: RegExp]> = [
  ['POST', /^\/info\/lfs\/objects\/batch$/],
  ['POST', /^\/info\/lfs\/locks(?:\/verify|\/[\w-]{1,100}\/unlock)?$/],
  ['GET', /^\/info\/lfs\/locks$/],
]

/** Git sends its access as a password. */
function tokenIn(headers: Headers): string {
  const basic = /^basic ([A-Za-z0-9+/=]{1,4000})$/i.exec(headers.get('authorization') ?? '')
  if (!basic) return ''
  const given = Buffer.from(basic[1]!, 'base64').toString('utf8')
  return given.slice(given.indexOf(':') + 1)
}

/** What a request does, from its path and nothing else; null: nothing that is done here. */
function askedFor(method: string, below: string, search: string): 'look' | 'push' | 'lfs' | null {
  if (method === 'GET' && below === '/info/refs' && search === `?service=${RECEIVE}`) return 'look'
  if (method === 'POST' && below === `/${RECEIVE}` && search === '') return 'push'
  return LFS_PATHS.some(([m, path]) => m === method && path.test(below)) ? 'lfs' : null
}

/** One person, one repository, and what is needed to speak with its server. */
interface Job {
  deps: AppDeps
  who: Worker
  repository: PersonRepository
  userAgent: string
  /** Ends when the runner goes away, or when the person may not any more. */
  signal: AbortSignal
}

const fetchGit = (job: Job, url: string, token: string, init: RequestInit & { duplex?: 'half' }): Promise<Response> =>
  fetch(url, { ...init, redirect: 'manual', headers: { ...(init.headers as Record<string, string>), authorization: GIT_AUTHORIZATION[job.repository.provider](token), 'user-agent': job.userAgent } })

/** What the server says of itself for a push, asked with the person's access: with it, the address where it takes one now. */
async function look(job: Job): Promise<{ answer: Uint8Array; at: string; token: string; accountId: string }> {
  const { deps, who, repository } = job
  const signal = AbortSignal.any([job.signal, AbortSignal.timeout(FIRST_ANSWER_MS)])
  let refused: string | null = null
  for (;;) {
    const access = await deps.personGit.accessOf(who, repository.baseUrl, signal, refused)
    if ('needs' in access) throw accountNeeded(access.needs, repository)
    let at = gitUrlOf(repository)
    let res: Response
    try {
      res = await fetchGit(job, `${at}/info/refs?service=${RECEIVE}`, access.token, { signal })
      // a repository that was renamed, before anybody told us
      for (let hop = 0; hop < MAX_REDIRECTS && [301, 302, 307, 308].includes(res.status); hop++) {
        const next = new URL(res.headers.get('location') ?? '', `${at}/info/refs`)
        await res.body?.cancel().catch(() => {})
        const moved = /^(.+)\/info\/refs$/.exec(next.pathname)?.[1]
        if (next.origin !== new URL(at).origin || !moved) break
        at = `${next.origin}${moved}`
        res = await fetchGit(job, `${at}/info/refs?service=${RECEIVE}`, access.token, { signal })
      }
    } catch (err) {
      if (err instanceof PersonRefusal || job.signal.aborted) throw err
      throw new HostAway('The Git server did not answer.')
    }
    if (res.status === 200 && res.headers.get('content-type')?.startsWith(`application/x-${RECEIVE}-advertisement`)) {
      return { answer: new Uint8Array(await res.arrayBuffer()), at, token: access.token, accountId: access.account.rowId }
    }
    const no = refusalOf(res.status, res.headers, await res.text().catch(() => ''))
    if (no === 'ended') {
      if (refused === null) {
        refused = access.token
        continue
      }
      await deps.personGit.noteRefused(who, repository.baseUrl, access.token, 'ended')
      throw accountNeeded('ended', repository)
    }
    if (no === 'sso') {
      await deps.personGit.noteRefused(who, repository.baseUrl, access.token, 'sso')
      throw accountNeeded('sso', repository)
    }
    if (no) throw new PersonRefusal(403, `${hostName(repository)} does not let ${access.account.login} push to ${repository.fullName}. Nothing was pushed, in nobody's name. Somebody who manages the repository there can give ${access.account.login} the right to write to it.`)
    throw new HostAway('The Git server did not answer usefully.')
  }
}

/** The commands of a push, with everything that was read to find them; null: this is no push that is passed on. */
async function commandsOf(reader: Pick<ReadableStreamDefaultReader<Uint8Array>, 'read'>): Promise<{ commands: PushCommand[]; read: Uint8Array } | null> {
  let read: Uint8Array = new Uint8Array()
  for (;;) {
    const found = readCommands(read)
    if (found === null) return null
    if (found !== 'more') return { commands: found.commands, read }
    if (read.byteLength > MAX_COMMAND_BYTES) return null
    const { done, value } = await reader.read()
    if (done) return null
    read = read.byteLength === 0 ? value : new Uint8Array(Buffer.concat([read, value]))
  }
}

/** Looks from time to time whether the person may still do this, and ends `controller` when not. */
function watch(deps: AppDeps, who: Worker, repository: PersonRepository, accountId: string, controller: AbortController): () => void {
  let isAsking = false
  const timer = setInterval(() => {
    if (isAsking) return
    isAsking = true
    deps.db
      .withOrg(
        who.orgId,
        async (tx) => {
          if (!(await repositoryFor(deps.personGit, tx, who, repository.id, deps.now()))) return false
          return (await deps.personGit.accountsOf(tx, who.userId)).some((a) => a.rowId === accountId && a.state === 'valid')
        },
        { userId: who.userId, name: 'git.person.watch' },
      )
      // the database is away: the next look tells
      .then((may) => { if (!may) controller.abort(new PersonRefusal(403, `This push was ended: the account at ${hostName(repository)} was unlinked, or its person may not push from here any more.`)) }, () => {})
      .finally(() => { isAsking = false })
  }, watching.everyMs)
  timer.unref()
  return () => clearInterval(timer)
}

async function push(job: Job, controller: AbortController, body: ReadableStream<Uint8Array> | null): Promise<Response> {
  const { deps, who, repository } = job
  const reader = (body ?? new Blob([]).stream()).getReader() as unknown as Pick<ReadableStreamDefaultReader<Uint8Array>, 'read' | 'cancel'>
  const begun = await commandsOf(reader)
  if (!begun) throw new PersonRefusal(400, 'This is not a push that can be passed on. A signed push (git push --signed) is not.')
  // Git asks so whether its access is good before it sends much
  if (begun.commands.length === 0) {
    await reader.cancel().catch(() => {})
    await look(job)
    return new Response(null, { status: 200, headers: { 'content-type': `application/x-${RECEIVE}-result`, 'cache-control': 'no-store' } })
  }
  const { at, token, accountId } = await look(job)
  const guarded = await guardOf({ git: deps.git, repository, token, signal: job.signal }, begun.commands)
  if (guarded) throw new PersonRefusal(403, guarded)
  await deps.db.withOrg(
    who.orgId,
    (tx) => deps.auditSink.record({
      action: 'git.person_push', orgId: tx.orgId, actor: { type: 'user', id: who.userId }, target: { type: 'repository', id: repository.id }, outcome: 'success',
      details: { provider: repository.provider, workspace_id: who.workspaceId, refs: begun.commands.length },
    }, tx),
    { userId: who.userId, name: 'git.person.push_audit' },
  )
  const stopWatching = watch(deps, who, repository, accountId, controller)
  let sent = begun.read.byteLength
  let first: Uint8Array | null = begun.read
  const onward = new ReadableStream<Uint8Array>({
    async pull(c) {
      if (first) {
        c.enqueue(first)
        first = null
        return
      }
      const { done, value } = await reader.read()
      if (done) return c.close()
      sent += value.byteLength
      if (sent > PERSON_PUSH_MAX_BYTES) {
        controller.abort(new PersonRefusal(413, 'A push may have 2 GB at most. Push fewer commits at a time.'))
        return c.error(controller.signal.reason)
      }
      c.enqueue(value)
    },
    cancel: (reason) => reader.cancel(reason),
  }, { highWaterMark: 0 })
  let res: Response
  try {
    res = await fetchGit(job, `${at}/${RECEIVE}`, token, { method: 'POST', headers: { 'content-type': `application/x-${RECEIVE}-request`, accept: `application/x-${RECEIVE}-result` }, body: onward, duplex: 'half', signal: job.signal })
  } catch (err) {
    stopWatching()
    if (controller.signal.reason instanceof PersonRefusal) throw controller.signal.reason
    if (job.signal.aborted) throw err
    throw new HostAway('The Git server ended the push.')
  }
  if (res.status !== 200 || !res.body) {
    stopWatching()
    const no = refusalOf(res.status, res.headers, await res.text().catch(() => ''))
    if (no === 'sso' || no === 'ended') throw accountNeeded(no, repository)
    if (no) throw new PersonRefusal(403, `${hostName(repository)} refused the push to ${repository.fullName}. Nothing was pushed, in nobody's name.`)
    throw new HostAway(`The Git server answered ${res.status}.`)
  }
  const said = (err: unknown) => {
    const why: unknown = controller.signal.aborted ? controller.signal.reason : err
    return why instanceof PersonRefusal ? why.message : `${hostName(repository)} broke off its answer. Look there whether the push arrived before you push again.`
  }
  const answer = withLastWord(res.body, RECEIVE, said).pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ flush: stopWatching, cancel: stopWatching } as Transformer<Uint8Array, Uint8Array>))
  return new Response(answer, { status: 200, headers: { 'content-type': `application/x-${RECEIVE}-result`, 'cache-control': 'no-store' } })
}

/** The files of Git LFS go up with the organisation's own access, for somebody who may push. */
async function largeFiles(job: Job, method: string, below: string, search: string, body: Uint8Array): Promise<Response> {
  const { deps, who, repository } = job
  await look(job)
  if (repository.provider !== 'github' || !deps.git.tokens) throw new PersonRefusal(501, 'Files in Git LFS cannot be pushed in the name of a person here.')
  const { token } = await deps.git.tokens.installationToken({ orgId: who.orgId, installationId: repository.installationId, repositoryIds: [repository.id], permissionSet: 'runner', purpose: 'platform' })
  let res: Response
  try {
    res = await fetchGit(job, `${gitUrlOf(repository)}${below}${search}`, token, {
      method, headers: { accept: LFS_TYPE, 'content-type': LFS_TYPE }, ...(method === 'POST' ? { body: body as Uint8Array<ArrayBuffer> } : {}), signal: AbortSignal.any([job.signal, AbortSignal.timeout(FIRST_ANSWER_MS)]),
    })
  } catch {
    throw new HostAway('The Git server did not answer.')
  }
  const text = await res.text()
  // what it answers is for whoever may push; an access of ours is not
  if (text.includes(token) || text.includes(Buffer.from(`x-access-token:${token}`).toString('base64'))) throw new HostAway('The Git server answered with an access.')
  return new Response(res.status === 204 ? null : text, { status: res.status, headers: { 'content-type': res.headers.get('content-type') ?? LFS_TYPE, 'cache-control': 'no-store' } })
}

/** The bytes of a body; null when there are more than `max`. */
async function shortBody(stream: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array | null> {
  const read: Uint8Array[] = []
  let size = 0
  for await (const chunk of (stream ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > max) return null
    read.push(chunk)
  }
  return new Uint8Array(Buffer.concat(read))
}

async function answered(deps: AppDeps, c: Context<AppEnv>): Promise<Response> {
  const { raw } = c.req
  const url = new URL(raw.url)
  const [, repositoryId = '', below = ''] = /^\/api\/v1\/git-person\/([0-9a-f-]{36})\.git(\/.*)$/.exec(url.pathname) ?? []
  const what = askedFor(raw.method, below, url.search)
  const no = (status: number, text: string, headers?: Record<string, string>): Response => {
    if (what === 'lfs') return Response.json({ message: text }, { status, headers: { 'Content-Type': LFS_TYPE, 'Cache-Control': 'no-store', ...headers } })
    // whoever is still sending looks at nothing but the number of an answer that comes before they are done
    return gitRefusal(RECEIVE, what !== 'push' || status === 413, status, text, headers)
  }
  const tooMany = async (key: string, limit: number): Promise<Response | null> => {
    const hit = await deps.rateLimitStore.hit(`git.person_push:${key}`, limit, 60)
    if (hit.allowed) return null
    deps.metrics.rateLimitRefusals.inc({ route: PERSON_PUSH_ROUTE_ID })
    return no(429, 'Too many pushes. Try again in a minute.', { 'Retry-After': String(Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))) })
  }
  const flooded = await tooMany(`ip:${c.get('clientIp')}`, PERSON_PUSH_PER_ADDRESS_MINUTE)
  if (flooded) return flooded

  const claims = await readPushToken(deps.keys, deps.config.publicUrl, tokenIn(raw.headers), deps.now())
  // the first no of an exchange asks Git for its credential
  if (!claims) return new Response('This address is for the runners of a workspace, which have an access for it.\n', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Nexgile", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
  c.set('spanAttributes', { ...c.get('spanAttributes'), org_id: claims.orgId, workspace_id: claims.workspaceId, user_id: claims.userId })
  if (claims.repositoryId !== repositoryId) return no(404, 'This access is for another repository.')
  if (!what) return no(403, 'This address takes pushes only.')
  const busy = await tooMany(`person:${claims.orgId}:${claims.userId}`, PERSON_PUSH_PER_PERSON_MINUTE)
  if (busy) return busy

  const repository = await deps.db.withOrg(claims.orgId, (tx) => repositoryFor(deps.personGit, tx, claims, repositoryId, deps.now()), { userId: claims.userId, name: 'git.person.push_place' })
  if (!repository) return no(403, 'Nothing is pushed in this person\'s name from here now: the organisation chose another name for commits, the repository was taken out of the workspace, or the person is not in it.')
  if (Number(raw.headers.get('content-length') ?? 0) > (what === 'push' ? PERSON_PUSH_MAX_BYTES : LFS_BODY_BYTES)) return no(413, what === 'push' ? 'A push may have 2 GB at most. Push fewer commits at a time.' : 'This request is too long.')
  if (raw.headers.has('content-encoding')) return no(415, 'A compressed request is not taken here.')

  c.env?.allowSilence?.(SILENCE_SECONDS)
  const controller = new AbortController()
  const agent = raw.headers.get('user-agent') ?? ''
  const job: Job = { deps, who: claims, repository, userAgent: /^git(?:-lfs)?\/[\x20-\x7e]{1,200}$/.test(agent) ? agent : 'git/2.40.0', signal: AbortSignal.any([raw.signal, controller.signal]) }
  try {
    if (what === 'look') return new Response((await look(job)).answer as Uint8Array<ArrayBuffer>, { headers: { 'content-type': `application/x-${RECEIVE}-advertisement`, 'cache-control': 'no-store' } })
    if (what === 'push') return await push(job, controller, raw.body as ReadableStream<Uint8Array> | null)
    const body = await shortBody(raw.body as ReadableStream<Uint8Array> | null, LFS_BODY_BYTES)
    return body ? await largeFiles(job, raw.method, below, url.search, body) : no(413, 'This request is too long.')
  } catch (err) {
    if (err instanceof PersonRefusal) return no(err.status, err.message)
    if (raw.signal.aborted) return no(499, 'The push was broken off.')
    if (err instanceof HostAway) return no(503, `${hostName(repository)} does not answer now. Nothing was pushed; try again in a minute.`, { 'Retry-After': '30' })
    throw err
  }
}

/** `createPublicApp`: any method, so that Git hears a no in its own words. */
export function addPersonGit(app: Hono<AppEnv>, deps: AppDeps): void {
  app.all(`${PERSON_PUSH_PATH}/*`, (c) => {
    c.set('routeId', PERSON_PUSH_ROUTE_ID)
    return answered(deps, c)
  })
}
