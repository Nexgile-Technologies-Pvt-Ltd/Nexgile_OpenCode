/**
 * PRQ-6: where a runner's Git pushes in the name of the person who works in a session, and fetches from the servers whose accesses
 * cannot be limited to reading (docs/security/person-git-tokens.md).
 *
 * `/api/v1/git-person/<repository>.git` stands for the repository at its Git server, for pushes only, and
 * `/api/v1/git-person/read/<repository>.git` for fetches only. The runner comes with an access of the platform (access.ts); what the
 * person or the organisation has at the server is added here and never leaves this service.
 *
 * - **Each request** reads the rows again: the organisation's choice, that the person is in the workspace, that the repository is, and
 *   their account. While a long push runs that is read every 15 seconds, and the push ends when one of them does.
 * - **The person's rights and no more**: the server decides what they may push to. A person can often pass by the rules of a branch
 *   where our bot cannot, so nothing is pushed to a branch whose rules could not stop them (`guardOf`).
 * - **Nobody without the right "Merge"** pushes to the main branch, from the terminal either (docs/cloud/roles.md).
 * - **A push and nothing else**: an option that has the server do more than that, such as GitLab's for merging by itself, is not passed on.
 * - **Never in another name**: a no is a no, with words that say what to do. Nothing here falls back to the bot. Only the files of
 *   Git LFS go up with the organisation's own access (large-files.ts); whoever may not push there is refused before.
 * - **Fetches** have the organisation's own access, as the runner's had: the workspace reads its repositories, whoever works there.
 * - **Nothing is kept.** What is pushed or fetched goes on as it comes, whatever its size.
 *
 * CTL-5: where people do only what they may at the Git host, our bot's pushes come here too, and go on with the organisation's access once everybody whose work
 * it is may push there (bot-writes.ts).
 *
 * The route is no part of the client's contract, because its path is Git's.
 */
import type { Context, Hono } from 'hono'
import type { AppEnv } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { gitRefusal, withLastWord } from '../../../relay/git-wire.ts'
import { rulesOf } from '../connections.ts'
import { readAccess } from './access.ts'
import { askServer, ownAccess, REFS_MAX_BYTES, wholeAnswer, wordsOfNo, type Asking, type Job } from './at-server.ts'
import { mayAllMerge, mustMayWrite, repositoryOfBot, writersOf } from './bot-writes.ts'
import { branchesOf, guardOf, workAt } from './guard.ts'
import { gitUrlOf, MAX_COMMAND_BYTES, optionNotPassedOn, personAuthorization, readCommands, refusalOf, type PushCommand } from './host-git.ts'
import { HostAway } from './hosts.ts'
import { askAboutFiles, LFS_BODY_BYTES, LFS_TYPE, operationOf, passFile } from './large-files.ts'
import { accountNeeded, hostName, PersonRefusal } from './words.ts'
import { isMainBranch, mayMergeHere, PERSON_PUSH_PATH, repositoryFor, repositoryToRead, type PersonRepository, type Worker } from './workspace.ts'
import { networkOf } from '../../../http/middleware/client-ip.ts'

export const PERSON_PUSH_ROUTE_ID = 'git.person.push'
/** Runners of many workspaces may share an address. */
export const PERSON_PUSH_PER_ADDRESS_MINUTE = 3_000
export const PERSON_PUSH_PER_PERSON_MINUTE = 120
/** Fetches, and files of Git LFS, of which a push or a checkout can have many. */
export const PERSON_READ_PER_WORKSPACE_MINUTE = 600
export const PERSON_FILES_PER_WORKSPACE_MINUTE = 3_000
/** GitHub takes no more in one push (https://docs.github.com/en/get-started/using-git/troubleshooting-the-2-gb-push-limit). */
export const PERSON_PUSH_MAX_BYTES = 2 * 1024 * 1024 * 1024
/** While a push runs, whether its person still may is read this often; a test reads it sooner. */
export const watching = { everyMs: 15_000 }
/** What a fetch says it has and wants. */
const FETCH_BODY_BYTES = 32 * 1024 * 1024
/** For so long a Git server may say nothing: it looks through a large push before it answers. */
const SILENCE_SECONDS = 255
const FIRST_ANSWER_MS = 30_000
const MAX_REDIRECTS = 3

export const RECEIVE = 'git-receive-pack'
const UPLOAD = 'git-upload-pack'
/** What Git LFS asks a server before and after it uploads. */
const LFS_PATHS: ReadonlyArray<readonly [method: string, path: RegExp]> = [
  ['POST', /^\/info\/lfs\/objects\/batch$/],
  ['POST', /^\/info\/lfs\/locks(?:\/verify|\/[\w-]{1,100}\/unlock)?$/],
  ['GET', /^\/info\/lfs\/locks$/],
]

/** Git sends its access as a password. */
function tokenIn(headers: Headers): string {
  const basic = /^basic ([A-Za-z0-9+/=]{1,9000})$/i.exec(headers.get('authorization') ?? '')
  if (!basic) return ''
  const given = Buffer.from(basic[1]!, 'base64').toString('utf8')
  return given.slice(given.indexOf(':') + 1)
}

type Asked = 'look' | 'push' | 'lfs' | 'refs' | 'fetch' | 'files' | 'file'

/** What a request does, from its path and nothing else; null: nothing that is done here. */
function askedFor(method: string, reads: boolean, below: string, search: string): Asked | null {
  if (reads) {
    if (method === 'GET' && below === '/info/refs' && search === `?service=${UPLOAD}`) return 'refs'
    if (method === 'POST' && below === `/${UPLOAD}` && search === '') return 'fetch'
    return method === 'POST' && below === '/info/lfs/objects/batch' ? 'files' : null
  }
  if (method === 'GET' && below === '/info/refs' && search === `?service=${RECEIVE}`) return 'look'
  if (method === 'POST' && below === `/${RECEIVE}` && search === '') return 'push'
  if (/^\/info\/lfs\/files\/[0-9a-f]{64}$/.test(below) && search === '') return 'file'
  return LFS_PATHS.some(([m, path]) => m === method && path.test(below)) ? 'lfs' : null
}

type PushJob = Job<Worker>
/** `asked`: who wrote what the session works on; `writers`: whose right to write counts, the workspace's owner where nobody known asked. */
type BotJob = Job & { asked: readonly string[]; writers: readonly string[] }
type AnyPush = PushJob | BotJob
const isBots = (job: AnyPush): job is BotJob => 'writers' in job
const peopleOf = (job: AnyPush): readonly string[] => (isBots(job) ? job.writers : [job.who.userId])

/** What the server says of itself for a push, and with which access the push goes on. `account`: whose it is, when it is a person's. */
interface Looked {
  answer: Uint8Array
  at: string
  authorization: string
  account: { id: string; token: string; login: string } | null
}

/** The branches and tags of a repository, and where it is now: one that was renamed, before anybody told us, answers from there. */
export async function refsOf(job: Asking, service: typeof RECEIVE | typeof UPLOAD, authorization: string, headers: Record<string, string> = {}): Promise<{ res: Response; at: string }> {
  let at = gitUrlOf(job.repository)
  let res = await askServer(job, `${at}/info/refs?service=${service}`, authorization, { headers })
  for (let hop = 0; hop < MAX_REDIRECTS && [301, 302, 307, 308].includes(res.status); hop++) {
    const next = new URL(res.headers.get('location') ?? '', `${at}/info/refs`)
    const moved = /^(.+)\/info\/refs$/.exec(next.pathname)?.[1]
    if (next.origin !== new URL(at).origin || !moved) break
    await res.body?.cancel().catch(() => {})
    at = `${next.origin}${moved}`
    res = await askServer(job, `${at}/info/refs?service=${service}`, authorization, { headers })
  }
  return { res, at }
}

/** The same for our bot: everybody whose work it is may push there themselves, and then the organisation's own access is asked with. */
async function lookAsBot(job: BotJob): Promise<Looked> {
  const { deps, who, repository } = job
  await mustMayWrite(deps, who.orgId, job.writers, repository, job.asked)
  const { authorization } = await ownAccess(job)
  const { res, at } = await refsOf({ ...job, signal: AbortSignal.any([job.signal, AbortSignal.timeout(FIRST_ANSWER_MS)]) }, RECEIVE, authorization)
  if (res.status === 200 && res.headers.get('content-type')?.startsWith(`application/x-${RECEIVE}-advertisement`)) return { answer: await wholeAnswer(res, REFS_MAX_BYTES), at, authorization, account: null }
  if (refusalOf(res.status, res.headers, await wordsOfNo(res))) throw new PersonRefusal(403, `${hostName(repository)} does not let the organisation's connection push to ${repository.fullName}. Nothing was pushed. An Owner or Admin can change that (Settings, Git).`)
  throw new HostAway('The Git server did not answer usefully.')
}

/** What the server says of itself for a push, asked with the person's access: with it, the address where it takes one now. */
async function look(job: AnyPush): Promise<Looked> {
  if (isBots(job)) return lookAsBot(job)
  const { deps, who, repository } = job
  const signal = AbortSignal.any([job.signal, AbortSignal.timeout(FIRST_ANSWER_MS)])
  let refused: string | null = null
  for (;;) {
    const access = await deps.personGit.accessOf(who, repository.baseUrl, signal, refused)
    if ('needs' in access) throw accountNeeded(access.needs, repository)
    const { res, at } = await refsOf({ ...job, signal }, RECEIVE, personAuthorization(repository, access.token))
    if (res.status === 200 && res.headers.get('content-type')?.startsWith(`application/x-${RECEIVE}-advertisement`)) {
      return { answer: await wholeAnswer(res, REFS_MAX_BYTES), at, authorization: personAuthorization(repository, access.token), account: { id: access.account.rowId, token: access.token, login: access.account.login } }
    }
    const no = refusalOf(res.status, res.headers, await wordsOfNo(res))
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
async function commandsOf(reader: Pick<ReadableStreamDefaultReader<Uint8Array>, 'read'>): Promise<{ commands: PushCommand[]; options: string[]; read: Uint8Array } | null> {
  let read: Uint8Array = new Uint8Array()
  for (;;) {
    const found = readCommands(read)
    if (found === null) return null
    if (found !== 'more') return { ...found, read }
    if (read.byteLength > MAX_COMMAND_BYTES) return null
    const { done, value } = await reader.read()
    if (done) return null
    read = read.byteLength === 0 ? value : new Uint8Array(Buffer.concat([read, value]))
  }
}

/** Looks from time to time whether the person may still do this, and ends `controller` when not. */
function watch(job: AnyPush, accountId: string | null, controller: AbortController): () => void {
  const { deps, who, repository } = job
  let isAsking = false
  const timer = setInterval(() => {
    if (isAsking) return
    isAsking = true
    deps.db
      .withOrg(
        who.orgId,
        async (tx) => {
          if (isBots(job)) return (await repositoryOfBot(deps.personGit, tx, who, repository.id)) !== null && (await writersOf(tx, who, job.writers)) !== null
          if (!(await repositoryFor(deps.personGit, tx, job.who, repository.id, deps.now()))) return false
          return (await deps.personGit.accountsOf(tx, job.who.userId)).some((a) => a.rowId === accountId && a.state === 'valid')
        },
        { ...userOf(job), name: 'git.person.watch' },
      )
      // the database is away: the next look tells
      .then((may) => { if (!may) controller.abort(new PersonRefusal(403, `This push was ended: the account at ${hostName(repository)} was unlinked, or its person may not push from here any more.`)) }, () => {})
      .finally(() => { isAsking = false })
  }, watching.everyMs)
  timer.unref()
  return () => clearInterval(timer)
}

const userOf = (job: AnyPush): { userId?: string } => (isBots(job) ? {} : { userId: job.who.userId })

/** The line in the log of the organisation: in whose name, or for whom, and why it was refused. */
async function audited(job: AnyPush, refs: number, refused: 'right_missing' | 'no_write' | 'push_option' | null = null): Promise<void> {
  const { deps, who, repository } = job
  const details = { provider: repository.provider, workspace_id: who.workspaceId, refs }
  const people = peopleOf(job)
  await deps.db.withOrg(
    who.orgId,
    async (tx) => {
      const event = { orgId: tx.orgId, target: { type: 'repository', id: repository.id }, outcome: refused ? 'denied' : 'success' } as const
      if (isBots(job)) await deps.auditSink.record({ ...event, action: 'git.bot_push', actor: people.length === 1 ? { type: 'user', id: people[0]! } : { type: 'system', id: 'git' }, details: { ...details, people: people.length, ...(refused ? { reason: refused } : {}) } }, tx)
      else await deps.auditSink.record({ ...event, action: 'git.person_push', actor: { type: 'user', id: job.who.userId }, details: { ...details, ...(refused && refused !== 'no_write' ? { reason: refused } : {}) } }, tx)
    },
    { ...userOf(job), name: 'git.person.push_audit' },
  )
}

/** Whoever has no right to merge tried it: the log of the organisation says so. */
async function mayNotMerge(job: AnyPush, branch: string, refs: number): Promise<PersonRefusal> {
  await audited(job, refs, 'right_missing')
  return new PersonRefusal(403, `Your roles in the organisation do not have the right "Merge", so nothing is pushed to ${branch} from here. Push to a branch of its own, and somebody with this right merges it.`)
}

async function push(job: AnyPush, controller: AbortController, body: ReadableStream<Uint8Array> | null): Promise<Response> {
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
  const option = optionNotPassedOn(begun.options)
  if (option !== null) {
    await audited(job, begun.commands.length, 'push_option')
    throw new PersonRefusal(403, `A push from here changes branches and tags and does nothing else at ${hostName(repository)}, so its option "${option}" is not passed on. Nothing was pushed. Push without it, and look for push.pushOption in the settings of Git when you did not write it. A pull request is opened and merged on its own.`)
  }
  const main = branchesOf(begun.commands).find((branch) => isMainBranch(repository, branch))
  if (main && !(await deps.db.withOrg(who.orgId, (tx) => (isBots(job) ? mayAllMerge(tx, who, job.writers) : mayMergeHere(tx, job.who)), { ...userOf(job), name: 'git.person.may_merge' }))) throw await mayNotMerge(job, main, begun.commands.length)
  const { at, authorization, account } = await look(job).catch(async (err: unknown) => {
    if (isBots(job) && err instanceof PersonRefusal) await audited(job, begun.commands.length, 'no_write')
    throw err
  })
  // our bot cannot pass by the rules of a branch as a person often can
  const guarded = account && (await guardOf(workAt(repository.provider, deps.git, rulesOf(deps.gitTokens)), { repository, token: account.token, login: account.login, signal: job.signal }, begun.commands))
  if (guarded) throw new PersonRefusal(403, guarded)
  await audited(job, begun.commands.length)
  const stopWatching = watch(job, account?.id ?? null, controller)
  const onward = noMoreThan(PERSON_PUSH_MAX_BYTES, TOO_LONG, controller, reader, begun.read)
  let res: Response
  try {
    res = await askServer(job, `${at}/${RECEIVE}`, authorization, { method: 'POST', headers: { 'content-type': `application/x-${RECEIVE}-request`, accept: `application/x-${RECEIVE}-result` }, body: onward, duplex: 'half' })
  } catch (err) {
    stopWatching()
    if (controller.signal.reason instanceof PersonRefusal) throw controller.signal.reason
    throw err
  }
  if (res.status !== 200 || !res.body) {
    stopWatching()
    const no = refusalOf(res.status, res.headers, await wordsOfNo(res))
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

/** Where the repositories that were fetched last are at their servers, by the address that we have. */
const foundAt = new Map<string, string>()
const FOUND_MAX = 1_000
function remember(url: string, at: string): void {
  foundAt.delete(url)
  foundAt.set(url, at)
  if (foundAt.size > FOUND_MAX) foundAt.delete(foundAt.keys().next().value!)
}

/** A fetch, or what it begins with, with the organisation's own access. */
async function read(job: Job, what: 'refs' | 'fetch', headers: Headers, body: ReadableStream<Uint8Array> | null, controller: AbortController): Promise<Response> {
  const { repository } = job
  const { authorization } = await ownAccess(job)
  const version = /^version=[012]$/.exec(headers.get('git-protocol') ?? '')?.[0]
  const asks: Record<string, string> = version ? { 'git-protocol': version } : {}
  const coding = headers.get('content-encoding')
  // a fetch begins with the refs, so where the repository is now was found a moment ago
  const url = gitUrlOf(repository)
  let at = what === 'fetch' ? foundAt.get(url) : undefined
  let told: Response | null = null
  if (!at) {
    const found = await refsOf(job, UPLOAD, authorization, asks)
    told = found.res
    at = found.at
    if (told.status === 200) remember(url, at)
  }
  if (what === 'fetch' && (told === null || told.status === 200)) {
    await told?.body?.cancel().catch(() => {})
    const reader = (body ?? new Blob([]).stream()).getReader() as unknown as Pick<ReadableStreamDefaultReader<Uint8Array>, 'read' | 'cancel'>
    told = await askServer(job, `${at}/${UPLOAD}`, authorization, {
      method: 'POST', duplex: 'half', body: noMoreThan(FETCH_BODY_BYTES, 'This request is too long.', controller, reader),
      headers: { ...asks, ...(coding ? { 'content-encoding': coding } : {}), 'content-type': `application/x-${UPLOAD}-request`, accept: `application/x-${UPLOAD}-result` },
    })
  }
  const type = `application/x-${UPLOAD}-${what === 'refs' ? 'advertisement' : 'result'}`
  if (!told) throw new HostAway('The Git server did not answer.')
  if (told.status !== 200 || !told.body || !told.headers.get('content-type')?.startsWith(type)) {
    foundAt.delete(url)
    await told.body?.cancel().catch(() => {})
    if (told.status === 401 || told.status === 403 || told.status === 404 || told.status === 203) throw new PersonRefusal(403, `${hostName(repository)} does not let the organisation's connection read ${repository.fullName}: an owner or admin must look after it (Settings, Git).`)
    throw new HostAway(`The Git server answered ${told.status}.`)
  }
  const answer = what === 'fetch' ? withLastWord(told.body, UPLOAD, () => `${hostName(repository)} broke off its answer. Try again.`) : told.body
  return new Response(answer, { status: 200, headers: { 'content-type': type, 'cache-control': 'no-store' } })
}

const TOO_LONG = 'A push may have 2 GB at most. Push fewer commits at a time.'

/** A body that goes on as it comes, and ends `controller` when it is longer than `max`. `begun`: what was read of it already. */
function noMoreThan(max: number, words: string, controller: AbortController, reader: Pick<ReadableStreamDefaultReader<Uint8Array>, 'read' | 'cancel'>, begun: Uint8Array | null = null): ReadableStream<Uint8Array> {
  let sent = begun?.byteLength ?? 0
  let first = begun
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      if (first) {
        c.enqueue(first)
        first = null
        return
      }
      const { done, value } = await reader.read()
      if (done) return c.close()
      sent += value.byteLength
      if (sent > max) {
        controller.abort(new PersonRefusal(413, words))
        return c.error(controller.signal.reason)
      }
      c.enqueue(value)
    },
    cancel: (reason) => reader.cancel(reason),
  }, { highWaterMark: 0 })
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

const NOT_HERE = {
  bot: 'Nothing is pushed for this session from here now: the organisation changed what people may do in its repositories, the repository was taken out of the workspace, or one of the people whose work it is may do no work here. Push again.',
  push: 'Nothing is pushed in this person\'s name from here now: the organisation chose another name for commits, the repository was taken out of the workspace, or the person is not in it.',
  read: 'This repository is not fetched through this address now: it was taken out of the workspace, or its Git server is switched off.',
}

/** For whom a request comes, by the access that it has. Null: it has none that is good here. */
async function callerOf(deps: AppDeps, headers: Headers, what: Asked | null, reads: boolean): Promise<{ orgId: string; workspaceId: string; repositoryId: string; userId: string | null; for?: string[]; file?: { at: string; way: string } } | null> {
  const token = tokenIn(headers)
  const { keys, config } = deps
  if (what === 'file') {
    const claims = await readAccess(keys, config.publicUrl, 'file', token, deps.now())
    return claims && { ...claims, file: { at: claims.at, way: claims.way } }
  }
  if (reads) return readAccess(keys, config.publicUrl, 'read', token, deps.now()).then((claims) => claims && { ...claims, userId: null })
  return (await readAccess(keys, config.publicUrl, 'push', token, deps.now())) ?? readAccess(keys, config.publicUrl, 'bot', token, deps.now()).then((claims) => claims && { ...claims, userId: null })
}

async function answered(deps: AppDeps, c: Context<AppEnv>): Promise<Response> {
  const { raw } = c.req
  const url = new URL(raw.url)
  const [, forReading, repositoryId = '', below = ''] = /^\/api\/v1\/git-person\/(read\/)?([0-9a-f-]{36})\.git(\/.*)$/.exec(url.pathname) ?? []
  const reads = forReading !== undefined
  const what = askedFor(raw.method, reads, below, url.search)
  const isLfs = what === 'lfs' || what === 'files' || what === 'file'
  const no = (status: number, text: string, headers?: Record<string, string>): Response => {
    if (isLfs) return Response.json({ message: text }, { status, headers: { 'Content-Type': LFS_TYPE, 'Cache-Control': 'no-store', ...headers } })
    // whoever is still sending looks at nothing but the number of an answer that comes before they are done
    return gitRefusal(reads ? UPLOAD : RECEIVE, (what !== 'push' && what !== 'fetch') || status === 413, status, text, headers)
  }
  const tooMany = async (key: string, limit: number): Promise<Response | null> => {
    const hit = await deps.rateLimitStore.hit(`git.person_push:${key}`, limit, 60)
    if (hit.allowed) return null
    deps.metrics.rateLimitRefusals.inc({ route: PERSON_PUSH_ROUTE_ID })
    return no(429, 'Too many requests. Try again in a minute.', { 'Retry-After': String(Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))) })
  }
  const flooded = await tooMany(`ip:${networkOf(c.get('clientIp'))}`, PERSON_PUSH_PER_ADDRESS_MINUTE)
  if (flooded) return flooded

  const caller = await callerOf(deps, raw.headers, what, reads)
  // the first no of an exchange asks Git for its credential
  if (!caller) return new Response('This address is for the runners of a workspace, which have an access for it.\n', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Nexgile", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
  const { orgId, workspaceId, userId, file, for: asked } = caller
  c.set('spanAttributes', { ...c.get('spanAttributes'), org_id: orgId, workspace_id: workspaceId, ...(userId ? { user_id: userId } : {}) })
  if (caller.repositoryId !== repositoryId) return no(404, 'This access is for another repository.')
  if (!what || (file && file.way !== raw.method)) return no(403, reads ? 'This address takes fetches only.' : 'This address takes pushes only.')
  const busy = await (file ? tooMany(`files:${workspaceId}`, PERSON_FILES_PER_WORKSPACE_MINUTE) : userId ? tooMany(`person:${orgId}:${userId}`, PERSON_PUSH_PER_PERSON_MINUTE) : asked ? tooMany(`bot:${workspaceId}`, PERSON_PUSH_PER_PERSON_MINUTE) : tooMany(`read:${workspaceId}`, PERSON_READ_PER_WORKSPACE_MINUTE))
  if (busy) return busy

  const who = { orgId, workspaceId }
  let writers: string[] | null = null
  const repository = await deps.db.withOrg(
    orgId,
    async (tx) => {
      if (asked) {
        writers = await writersOf(tx, who, asked)
        return writers && repositoryOfBot(deps.personGit, tx, who, repositoryId)
      }
      if (!userId) return repositoryToRead(deps.personGit, tx, who, repositoryId)
      const found = await repositoryFor(deps.personGit, tx, { ...who, userId }, repositoryId, deps.now())
      // a file goes up for somebody whose account was looked at when it was asked for
      return found && file && !(await deps.personGit.accountsOf(tx, userId)).some((a) => a.baseUrl === found.baseUrl && a.state === 'valid') ? null : found
    },
    { ...(userId ? { userId } : {}), name: 'git.person.push_place' },
  )
  if (!repository) return no(403, userId ? NOT_HERE.push : asked ? NOT_HERE.bot : NOT_HERE.read)
  const longest = what === 'push' || what === 'file' ? PERSON_PUSH_MAX_BYTES : what === 'fetch' ? FETCH_BODY_BYTES : LFS_BODY_BYTES
  if (Number(raw.headers.get('content-length') ?? 0) > longest) return no(413, what === 'push' ? TOO_LONG : 'This request is too long.')
  if (raw.headers.has('content-encoding') && !(what === 'fetch' && raw.headers.get('content-encoding') === 'gzip')) return no(415, 'A compressed request is not taken here.')

  c.env?.allowSilence?.(SILENCE_SECONDS)
  const controller = new AbortController()
  const agent = raw.headers.get('user-agent') ?? ''
  const job: Job = { deps, who, repository, userAgent: /^git(?:-lfs)?\/[\x20-\x7e]{1,200}$/.test(agent) ? agent : 'git/2.40.0', signal: AbortSignal.any([raw.signal, controller.signal]) }
  const pushes: AnyPush | null = userId ? { ...job, who: { ...who, userId } } : asked && writers ? { ...job, asked, writers } : null
  const body = raw.body as ReadableStream<Uint8Array> | null
  try {
    if (what === 'refs' || what === 'fetch') return await read(job, what, raw.headers, body, controller)
    if (file) return await passFile(job, file, raw.headers, body && noMoreThan(PERSON_PUSH_MAX_BYTES, 'A file of Git LFS may have 2 GB at most.', controller, body.getReader() as never))
    if (what === 'files' || what === 'lfs') {
      const question = await shortBody(body, LFS_BODY_BYTES)
      if (!question) return no(413, 'This request is too long.')
      if (below === '/info/lfs/objects/batch' && operationOf(question) !== (reads ? 'download' : 'upload')) return no(403, reads ? 'This address takes fetches only.' : 'This address takes pushes only.')
      if (pushes) await look(pushes)
      return await askAboutFiles(job, userId ? { userId } : asked ? { for: asked } : null, { method: raw.method, below, search: url.search, body: question })
    }
    if (!pushes) return no(403, NOT_HERE.push)
    if (what === 'look') return new Response((await look(pushes)).answer as Uint8Array<ArrayBuffer>, { headers: { 'content-type': `application/x-${RECEIVE}-advertisement`, 'cache-control': 'no-store' } })
    return await push(pushes, controller, body)
  } catch (err) {
    if (err instanceof PersonRefusal) return no(err.status, err.message)
    if (raw.signal.aborted) return no(499, 'The request was broken off.')
    if (err instanceof HostAway) return no(503, `${hostName(repository)} does not answer now. ${pushes ? 'Nothing was pushed; try' : 'Try'} again in a minute.`, { 'Retry-After': '30' })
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
