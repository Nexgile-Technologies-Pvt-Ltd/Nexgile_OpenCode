#!/usr/bin/env bun
/**
 * The fake GitHub of the local cloud stack (OPS-01 step 5, service `fake-github`, ports 4110 and
 * 4112). It implements only what PLT-05, RUN-03 and SAG-06 call, with GitHub's JSON field names:
 * the App JWT and installation tokens, the user authorization, repositories, branches, pull
 * requests, check runs and statuses, Git smart HTTP over bare repositories, webhooks with
 * GitHub's signature, and (on the HTTPS listener, for the `gh` CLI) the REST routes under
 * `/api/v3` and GraphQL at `/api/graphql`.
 *
 * Every test uses `startFakeGitHub({ port: 0, fixtures })` with its own fixtures: there is no
 * second fake. Later issues add their routes here (docs/cloud/local-stack.md, "Fake GitHub").
 *
 * Usage: bun infra/dev/fake-github/server.ts [--port 4110] [--tls-port 4112] [--data-dir infra/.data]
 *        [--fixtures infra/dev/fake-github/fixtures.json] [--webhook-target <url>]
 *        [--host 127.0.0.1] [--public-url <url>] (in a container; RUN-16's break-out check 21: 0.0.0.0, http://fake-github:4110)
 * Development and test only.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Server } from 'bun'
import { refuseOutsideDevelopment } from '../guard.ts'
import { sendsWrittenDown, writtenDown } from '../exchanges.ts'
import { loadFixtures, type FakeGitHubFixtures, type FixtureUser } from './fixtures.ts'
import { gitHttpBackend, isPushRequest, parseGitPath } from './git-http.ts'
import { LFS_PATH } from './large-files.ts'
import { checkRunPayload, devPullsRoute, installationOf, issueCommentsRoute, pullRequestPayload } from './dev-pulls.ts'
import { changeTextsRoute, devIssuesRoute } from './issues.ts'
import { devNewsRoute, newsRoute } from './news.ts'
import { gitDataRoute } from './git-data.ts'
import { handleGraphql } from './graphql.ts'
import { INSTALL_PAGE_HEADERS, accountLoginProblem, installRedirect, renderInstallPage, suggestedAccount, type InstallPageRepository } from './install-page.ts'
import { ensureAppKey, publicKeyOf, verifyAppJwt } from './keys.ts'
import { ensureFixtureRepos, git } from './repos.ts'
import { reviewCommentJson, reviewsRoute } from './reviews.ts'
import { activityJson, apiRootJson, appJson, authorJson, botJson, checkRunJson, installationJson, listedPullJson, loginJson, paginate, pullFilesJson, pullCounts, pullJson, pushCommitFiles, repoJson, statusJson, userJson, type Bases } from './rest.ts'
import { newPageValues, renderNewPage } from './new-page.ts'
import { devSigningRoute } from './signatures.ts'
import { accessTokenRoute, applicationRoute, devPeopleRoute, type PersonTokenRoutes, type UserToken } from './person-tokens.ts'
import { FakeGitHubError, FakeState, tokenSecret, type Actor, type CheckRun, type InstallationToken, type PageInstalls, type Pull, type SavedWork } from './state.ts'
import { ensureTlsCert } from './tls.ts'
import { deliveryJson, SentWebhooks } from './deliveries.ts'
import { splitEvent, webhookHeaders, type WebhookDelivery } from './webhooks.ts'

export type { FakeGitHubFixtures } from './fixtures.ts'

const REPO_ROOT = resolve(import.meta.dir, '..', '..', '..')

export interface RecordedRequest {
  method: string
  path: string
  status: number
  /** How the request authenticated (never the token). */
  auth: 'none' | 'jwt' | 'installation' | 'user' | 'invalid'
  at: string
  /** GraphQL: the operation and the error messages of the answer (a field a newer `gh` needs shows up here). */
  operationName?: string
  graphqlErrors?: string[]
  /** GraphQL: the query, kept only when it failed (first 8000 characters), to see what a newer client asked for. */
  graphqlQuery?: string
}

export interface StartFakeGitHubOptions {
  /** 0 picks a free port. */
  port: number
  /** HTTPS listener for `gh` (0 picks a free port); none when undefined, or when openssl is missing. */
  tlsPort?: number
  fixtures?: FakeGitHubFixtures
  /** Where the App key, the certificate and the bare repositories live; a temporary folder (deleted by stop()) by default. */
  dataDir?: string
  /** The address to listen on (default 127.0.0.1; the break-out suite's container listens on 0.0.0.0). */
  hostname?: string
  /** The address clients reach it at, in the URLs it hands out (default `http://127.0.0.1:<port>`). */
  publicUrl?: string
  /** Folder that fixture `source` paths are relative to (default: this repository). */
  repoRoot?: string
  /** Where `sendWebhook` posts (the stack: platform-api's `/api/v1/webhooks/github`); a function for a test whose platform-api has no port. */
  webhookTarget?: string | ((request: Request) => Promise<Response>)
  webhookSecret?: string
  clientSecret?: string
  /** Where the install and authorize pages send the person back (default NEXGILE_DEV_GITHUB_SETUP_URL). */
  callbackUrl?: string
  /** Clock in milliseconds (tests move it to expire tokens). */
  now?: () => number
  /**
   * Build each fixture repository's bare repository on first use instead of at start (tests with hundreds of
   * fixture repositories that only list them).
   */
  lazyRepos?: boolean
  log?: (line: string) => void
}

/**
 * A planned failure (tests only): the next `times` requests matching `method` and `path` get this answer instead
 * of the real one. PLT-05 uses it for a token endpoint that answers 500 and for GitHub's rate limit.
 */
export interface FakeGitHubFault {
  method?: string
  /** A path such as `/app/installations/42/access_tokens`, or a pattern tested against the path. */
  path: string | RegExp
  status: number
  headers?: Record<string, string>
  body?: unknown
  /** How many requests it answers (default: every one until removed). */
  times?: number
  /** The request is done first, and this stands in place of its answer: an answer that got lost (END-5). */
  isDone?: boolean
  /**
   * Wait this long before answering (SPC-12: a GraphQL read that times out). With `status` 0 the request is then
   * answered as usual, so a fault can delay without changing the answer.
   */
  delayMs?: number
}

/**
 * A switched-on failure of one repository (WEB-04 step 10, `POST /_dev/faults`): Git smart HTTP for it answers
 * `status` until the fault is cleared (`DELETE /_dev/faults`, `clearFaults()`). Matched without case.
 */
export interface FakeGitHubRepositoryFault {
  kind: 'git'
  /** `<owner>/<repo>`. */
  repository: string
  /** 400 to 599; 0 with `delayMs`: it answers as usual, only later. */
  status: number
  /** Each Git request waits this long before it is answered (a slow host): 1 to 600000. */
  delayMs?: number
}

export interface FakeGitHub {
  apiUrl: string
  webUrl: string
  appId: string
  appSlug: string
  clientId: string
  clientSecret: string
  privateKeyPem: string
  webhookSecret: string
  /** `localhost:<tls port>` for `GH_HOST`, when the HTTPS listener runs. */
  ghHost?: string
  /** The HTTPS listener's certificate, for `SSL_CERT_FILE`. */
  caFile?: string
  /** Why there is no HTTPS listener, when one was asked for. */
  tlsError?: string
  port: number
  tlsPort?: number
  dataDir: string
  gitRoot: string
  requests: RecordedRequest[]
  deliveries: WebhookDelivery[]
  state: FakeState
  sendWebhook(event: string, payload: unknown): Promise<Response>
  /** Answers matching requests with the fault until it is used up; returns a function that removes it. */
  fault(fault: FakeGitHubFault): () => void
  /** Makes Git smart HTTP for one repository answer a status (replaces that repository's earlier fault). */
  setFault(fault: FakeGitHubRepositoryFault): void
  /** Removes every fault: the repository faults and those of `fault()`. */
  clearFaults(): void
  /** The payload `POST /_dev/webhooks/:event` sends for an event, or an error naming what is missing. */
  webhookPayload(event: string, opts?: { repo?: string; installation?: number; branch?: string; before?: string; number?: number }): unknown
  stop(): Promise<void>
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } })

const notFound = () => json({ message: 'Not Found', documentation_url: 'https://docs.github.com/rest' }, 404)
const unauthorized = (message = 'Requires authentication') => json({ message, documentation_url: 'https://docs.github.com/rest' }, 401)
const forbidden = (message = 'Resource not accessible by integration') => json({ message, documentation_url: 'https://docs.github.com/rest' }, 403)

type Auth =
  | { kind: 'none' }
  | { kind: 'jwt'; token: string }
  | { kind: 'installation'; token: InstallationToken }
  | { kind: 'user'; user: FixtureUser; token: UserToken }
  | { kind: 'invalid'; message: string }

/** Why a `POST /_dev/faults` body is not a repository fault, or null. */
export function repositoryFaultProblem(body: unknown): string | null {
  const f = body as Partial<FakeGitHubRepositoryFault> | null
  if (!f || typeof f !== 'object') return 'the body is not a JSON object'
  if (f.kind !== 'git') return 'kind must be "git"'
  if (typeof f.repository !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(f.repository)) return 'repository must be <owner>/<repo>'
  if (f.delayMs !== undefined && (!Number.isInteger(f.delayMs) || f.delayMs < 1 || f.delayMs > 600_000)) return 'delayMs must be a whole number from 1 to 600000'
  if (f.delayMs !== undefined && f.status === 0) return null
  if (typeof f.status !== 'number' || !Number.isInteger(f.status) || f.status < 400 || f.status > 599) return 'status must be a whole number from 400 to 599 (or 0 with delayMs)'
  return null
}

export async function startFakeGitHub(opts: StartFakeGitHubOptions): Promise<FakeGitHub> {
  // A copy: the install page adds accounts, repositories and installations, which must not reach the caller's object.
  const fixtures = structuredClone(opts.fixtures ?? loadFixtures())
  const ownDataDir = !opts.dataDir
  const dataDir = opts.dataDir ?? mkdtempSync(join(tmpdir(), 'fake-github-'))
  const gitRoot = join(dataDir, 'git')
  mkdirSync(gitRoot, { recursive: true })
  if (!opts.lazyRepos) ensureFixtureRepos(gitRoot, fixtures, opts.repoRoot ?? REPO_ROOT)
  const privateKeyPem = ensureAppKey(join(dataDir, 'fake-github', 'app-key.pem'))
  const publicKey = publicKeyOf(privateKeyPem)
  const now = opts.now ?? (() => Date.now())
  const state = new FakeState(fixtures, gitRoot, now, opts.lazyRepos ? (opts.repoRoot ?? REPO_ROOT) : undefined)
  const webhookSecret = opts.webhookSecret || process.env.NEXGILE_DEV_GITHUB_WEBHOOK_SECRET || tokenSecret()
  const clientSecret = opts.clientSecret || process.env.GITHUB_APP_CLIENT_SECRET || tokenSecret()
  const callbackUrl = opts.callbackUrl ?? process.env.NEXGILE_DEV_GITHUB_SETUP_URL ?? 'http://localhost:5180/api/v1/git/github/callback'
  const requests: RecordedRequest[] = []
  const deliveries: WebhookDelivery[] = []
  const sentWebhooks = new SentWebhooks()
  const faults: Array<FakeGitHubFault & { left: number }> = []
  const repositoryFaults = new Map<string, FakeGitHubRepositoryFault>()
  const log = opts.log ?? (() => {})

  // The install page's repositories: the fixture repositories, one per name (a copy is named <account>/<name>).
  const installable = fixtures.repositories.filter((r, i, all) => all.findIndex(x => x.fullName.split('/')[1]!.toLowerCase() === r.fullName.split('/')[1]!.toLowerCase()) === i)
  // What the install page made survives a restart of the fake (the stack runs it with `bun --watch`, and platform-api
  // keeps the installation it attached).
  const installsFile = join(dataDir, 'fake-github', 'installs.json')
  if (existsSync(installsFile)) {
    try {
      const restored = state.restorePageInstalls(JSON.parse(readFileSync(installsFile, 'utf8')) as PageInstalls)
      if (restored > 0) log(`restored ${restored} installation(s) made on the install page (${installsFile})`)
    } catch (error) {
      log(`could not read ${installsFile}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  // So does the work on it: a pull request that the fake forgot is a 404 for the thread that opened it, and a token that it
  // forgot is refused until the runner asks for the next one.
  const workFile = join(dataDir, 'fake-github', 'work.json')
  if (!ownDataDir && existsSync(workFile)) {
    try {
      const pulls = state.restoreWork(JSON.parse(readFileSync(workFile, 'utf8')) as SavedWork)
      if (pulls > 0) log(`restored ${pulls} pull request(s) (${workFile})`)
    } catch (error) {
      log(`could not read ${workFile}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  let savedWork = JSON.stringify(state.work())
  const saveWork = () => {
    const work = JSON.stringify(state.work())
    if (ownDataDir || work === savedWork) return
    mkdirSync(join(dataDir, 'fake-github'), { recursive: true })
    writeFileSync(workFile, work, { mode: 0o600 })
    savedWork = work
  }
  const clearFaults = (): number => {
    const cleared = repositoryFaults.size + faults.filter(f => f.left > 0).length
    repositoryFaults.clear()
    for (const f of faults) f.left = 0
    faults.length = 0
    return cleared
  }
  const saveInstalls = () => {
    mkdirSync(join(dataDir, 'fake-github'), { recursive: true })
    writeFileSync(installsFile, JSON.stringify(state.pageInstalls(), null, 2))
  }

  const authOf = (req: Request): Auth => {
    const header = req.headers.get('authorization')
    if (!header) return { kind: 'none' }
    const basic = /^basic\s+(.+)$/i.exec(header)
    const token = basic ? Buffer.from(basic[1]!, 'base64').toString('utf8').split(':').slice(1).join(':') : /^(?:token|bearer)\s+(\S+)$/i.exec(header)?.[1]
    if (!token) return { kind: 'invalid', message: 'Bad credentials' }
    // Before the JWT test: a stateless installation token `ghs_<app id>_<JWT>` has two dots too.
    if (token.startsWith('ghs_')) {
      const t = state.installationToken(token)
      return t ? { kind: 'installation', token: t } : { kind: 'invalid', message: 'Bad credentials' }
    }
    if (token.split('.').length === 3 && !basic) return { kind: 'jwt', token }
    const u = state.people.find(token)
    const user = u && state.user(u.login)
    return user ? { kind: 'user', user, token: u } : { kind: 'invalid', message: 'Bad credentials' }
  }
  const actorOf = (auth: Auth): Actor | null => auth.kind === 'installation' ? { kind: 'installation', token: auth.token } : auth.kind === 'user' ? { kind: 'user', user: auth.user, token: auth.token } : null

  const sends = sendsWrittenDown('github')
  /** Sends one webhook, or one of before once more, with what became of it: several tests send theirs at the same time. */
  const post = async (event: string, headers: Record<string, string>, body: string): Promise<{ res: Response; delivery: WebhookDelivery }> => {
    const target = opts.webhookTarget
    const place = typeof target === 'function' ? 'the test' : target ?? ''
    const delivery: WebhookDelivery = { id: headers['x-github-delivery']!, event: headers['x-github-event']!, target: place, status: null, at: state.iso() }
    deliveries.push(delivery)
    sends(delivery.event, body)
    if (!target) {
      delivery.error = 'no webhook target is set'
      return { res: json({ message: delivery.error }, 502), delivery }
    }
    const started = performance.now()
    const sent = (answer: { status: number } | { error: string }) => sentWebhooks.add({ headers, body, at: delivery.at, durationSeconds: Math.round(performance.now() - started) / 1000, answer })
    const init = { method: 'POST', headers, body, redirect: 'manual' as const }
    try {
      const res = typeof target === 'function' ? await target(new Request('http://platform.test/api/v1/webhooks/github', init)) : await fetch(target, init)
      delivery.status = res.status
      sent({ status: res.status })
      log(`webhook ${event} ${delivery.id} -> ${place}: ${res.status}`)
      return { res, delivery }
    } catch (error) {
      delivery.error = error instanceof Error ? error.message : String(error)
      sent({ error: delivery.error })
      log(`webhook ${event} ${delivery.id} -> ${place}: ${delivery.error}`)
      return { res: json({ message: `could not reach ${place}: ${delivery.error}` }, 502), delivery }
    }
  }
  const deliver = (event: string, payload: unknown): Promise<{ res: Response; delivery: WebhookDelivery }> => {
    const body = JSON.stringify(payload)
    return post(event, webhookHeaders(splitEvent(event).event, body, webhookSecret, fixtures.app), body)
  }
  const sendWebhook = async (event: string, payload: unknown): Promise<Response> => (await deliver(event, payload)).res

  /** Each pull request as GitHub last told it: closed (merged or not), a draft, or ready for review. */
  const toldPulls = new Map<string, 'closed' | 'draft' | 'ready'>()
  /**
   * After a request that may have changed pull requests: as on GitHub, one made through its API (the REST routes, and
   * the GraphQL mutations of `gh` and of a workspace's "Merge it") sends `pull_request` too. The `_dev` routes send
   * their own webhook, so a change made there is only noted.
   */
  const tellPulls = (by?: { sender: string; b: Bases }): void => {
    const changed: { p: Pull; action: string }[] = []
    for (const p of state.pulls) {
      const key = `${p.repo}#${p.number}`
      const now = p.state === 'closed' ? 'closed' : p.draft ? 'draft' : 'ready'
      const was = toldPulls.get(key)
      if (was === now) continue
      toldPulls.set(key, now)
      changed.push({ p, action: !was ? 'opened' : now === 'closed' ? 'closed' : was === 'closed' ? 'reopened' : now === 'ready' ? 'ready_for_review' : 'converted_to_draft' })
    }
    if (!by || !opts.webhookTarget) return
    for (const { p, action } of changed) void sendWebhook('pull_request', pullRequestPayload(state, p, action, by.b, by.sender))
  }
  tellPulls()

  /** The commits of the open pull requests that a request may move: those of its repository, or of all of them when `gh` asks for a merge. */
  const headsBefore = (repo: string | null): Map<Pull, string | null> => new Map(state.pulls.filter(p => p.state === 'open' && (repo === null || p.repo.toLowerCase() === repo.toLowerCase())).map(p => [p, state.headSha(p)]))
  /** As on GitHub, `pull_request` `synchronize` for each open one whose branch moved: by a `git push`, by the API, or because another one was merged into it. */
  const tellMoved = (before: ReadonlyMap<Pull, string | null>, by: { sender: string; b: Bases }): void => {
    for (const [p, was] of before) {
      const now = p.state === 'open' ? state.headSha(p) : null
      if (now === null || now === was) continue
      state.syncPullRef(p)
      p.updatedAt = state.iso()
      if (opts.webhookTarget) void sendWebhook('pull_request', pullRequestPayload(state, p, 'synchronize', by.b, by.sender))
    }
  }

  /**
   * After an App made a check run or ended one through the REST API: as on GitHub, `check_run` `created` and `completed`, also to the App that did it,
   * naming the open pull requests of that commit. Whoever read a pull request while a check of their own ran learns this way that it is over.
   * The `_dev` routes send their own webhook.
   */
  const tellCheckRun = async (run: CheckRun, actions: Array<'created' | 'completed'>, by: { sender: string; b: Bases }): Promise<void> => {
    if (!opts.webhookTarget) return
    const pulls = state.pulls.filter(p => p.repo === run.repo && p.state === 'open' && state.headSha(p) === run.headSha)
    for (const p of pulls) for (const action of actions) await sendWebhook('check_run', checkRunPayload(state, p, run, action, by.b, by.sender))
  }

  const webhookPayload = (name: string, o: { repo?: string; installation?: number; branch?: string; before?: string; number?: number } = {}, b: Bases = { api: apiUrl, web: webUrl }): unknown => {
    const { event, action } = splitEvent(name)
    const sender = fixtures.users[0] ? userJson(fixtures.users[0], b) : botJson(state, b)
    const installationFor = (repo?: string) => {
      if (o.installation) return state.installation(o.installation)
      if (repo) return fixtures.installations.find(i => state.installationRepos(i).some(r => r.fullName.toLowerCase() === repo.toLowerCase()))
      return fixtures.installations[0]
    }
    const shortRepo = (r: { id: number; fullName: string; private: boolean }) => ({ id: r.id, node_id: `R_fake${r.id}`, name: r.fullName.split('/')[1], full_name: r.fullName, private: r.private })
    if (event === 'installation' || event === 'installation_repositories') {
      const inst = installationFor()
      if (!inst) throw new FakeGitHubError(400, 'the fixtures have no installation')
      const repos = state.installationRepos(inst).map(shortRepo)
      if (event === 'installation') return { action: action ?? 'created', installation: installationJson(state, inst, b), repositories: repos, requester: null, sender }
      return { action: action ?? 'added', installation: installationJson(state, inst, b), repository_selection: inst.repositorySelection, repositories_added: action === 'removed' ? [] : repos, repositories_removed: action === 'removed' ? repos : [], requester: null, sender }
    }
    const repoName = o.repo ?? fixtures.repositories[0]?.fullName
    const repo = repoName ? state.repo(repoName) : undefined
    if (!repo) throw new FakeGitHubError(400, `unknown repository ${repoName ?? '(none in the fixtures)'}`)
    const inst = installationFor(repo.fullName)
    const installation = inst ? { id: inst.id, node_id: `MDIzOkludGVncmF0aW9uSW5zdGFsbGF0aW9u${inst.id}` } : undefined
    if (event === 'push') {
      // RPO-14: a push to another branch; one that is not there (any more) was deleted by the push
      const branch = o.branch ?? repo.defaultBranch
      const [head] = state.sha(repo.fullName, branch) ? state.commits(repo.fullName, branch, 1) : []
      const NONE = '0'.repeat(40)
      const pushed = { ref: `refs/heads/${branch}`, base_ref: null, repository: repoJson(state, repo, b), sender, ...(installation ? { installation } : {}) }
      if (!head && o.branch && o.before) {
        return { ...pushed, before: o.before, after: NONE, created: false, deleted: true, forced: false, compare: `${b.web}/${repo.fullName}/compare/${o.before.slice(0, 12)}...${NONE.slice(0, 12)}`, commits: [], head_commit: null, pusher: { name: 'fake' } }
      }
      if (!head) throw new FakeGitHubError(400, `${repo.fullName} has no commit on ${branch}`)
      // SYNC-1.1: each commit lists its files as GitHub's payload does, so a code push trigger with linkedFilesOnly can read them
      const commitJson = (c: typeof head) => ({
        id: c.sha, tree_id: c.tree, distinct: true, message: c.message, timestamp: c.committer.date, url: `${b.web}/${repo.fullName}/commit/${c.sha}`,
        author: { name: c.author.name, email: c.author.email }, committer: { name: c.committer.name, email: c.committer.email }, ...pushCommitFiles(state, repo.fullName, c.sha, c.parents[0]),
      })
      return {
        ...pushed, before: o.before ?? head.parents[0] ?? NONE, after: head.sha,
        created: (o.before ?? head.parents[0] ?? NONE) === NONE, deleted: false, forced: false, compare: `${b.web}/${repo.fullName}/commit/${head.sha}`,
        commits: [commitJson(head)], head_commit: commitJson(head),
        pusher: { name: head.committer.name, email: head.committer.email },
      }
    }
    if (event === 'pull_request') {
      // `number` names one; without it, the newest
      const pr = [...state.pullsOf(repo.fullName)].filter((x) => o.number === undefined || x.number === o.number).sort((x, y) => y.number - x.number)[0]
      if (!pr) throw new FakeGitHubError(400, `${repo.fullName} has no pull request ${o.number === undefined ? 'yet' : o.number}: open one first`)
      return { action: action ?? 'opened', number: pr.number, pull_request: pullJson(state, pr, b), repository: repoJson(state, repo, b), sender, ...(installation ? { installation } : {}) }
    }
    if (event === 'ping') return { zen: 'Keep it logically awesome.', hook_id: 1, hook: { type: 'App', id: 1, active: true, events: fixtures.app.events, app_id: fixtures.app.id }, sender }
    throw new FakeGitHubError(400, `no default payload for ${name}: send one in the body as { "payload": { ... } } (defaults exist for installation.*, installation_repositories.*, push, pull_request.*, ping)`)
  }

  const people = (b: Bases): PersonTokenRoutes => ({
    tokens: state.people, clientId: fixtures.app.clientId, clientSecret, user: login => state.user(login), userJson: u => loginJson(state, u.login, b),
    permissions: account => { const inst = fixtures.installations.find(i => i.account.toLowerCase() === account.toLowerCase()); return inst ? state.installationPermissions(inst) : {} },
    reach: (login, account) => {
      const inst = state.userInstallations(login).find(i => i.account.toLowerCase() === account.toLowerCase())
      const user = state.user(login)
      return inst && user ? state.reposOf({ kind: 'user', user }).filter(r => r.fullName.split('/')[0]!.toLowerCase() === account.toLowerCase()).map(r => ({ id: r.id, fullName: r.fullName })) : null
    },
  })
  /** An organisation that enforces SAML SSO, and a person's token from before they signed in there. */
  const samlRefusal = (actor: Actor, fullName: string, b: Bases): { message: string; headers: Record<string, string> } | null => {
    const account = fullName.split('/')[0]!
    if (actor.kind !== 'user' || !actor.token || !state.people.needsSaml(actor.token, account)) return null
    return { message: 'Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization.', headers: { 'x-github-sso': `required; url=${b.web}/orgs/${account}/sso?authorization_request=fake` } }
  }

  // ─── routes ───────────────────────────────────────────────────────────

  const route = async (req: Request, url: URL, path: string, b: Bases, auth: Auth): Promise<Response> => {
    const method = req.method
    const seg = path.split('/').filter(Boolean).map(decodeURIComponent)
    const needActor = (): Actor | Response => {
      if (auth.kind === 'none') return unauthorized()
      if (auth.kind === 'invalid') return unauthorized(auth.message)
      if (auth.kind === 'jwt') return unauthorized('A JSON web token cannot be used here: use an installation access token')
      return actorOf(auth)!
    }
    const needJwt = (): Response | null => {
      if (auth.kind === 'none') return unauthorized('A JSON web token could not be decoded')
      if (auth.kind !== 'jwt') return unauthorized(auth.kind === 'invalid' ? auth.message : 'A JSON web token could not be decoded')
      const check = verifyAppJwt(auth.token, publicKey, fixtures.app, Math.floor(now() / 1000))
      return check.ok ? null : unauthorized(check.message)
    }

    if (method === 'GET' && path === '/healthz') return json({ ok: true, tls: !!tlsServer, ...(tlsError ? { tlsError } : {}) })

    // The API root (`/`, or `/api/v3/` on the HTTPS listener as on GitHub Enterprise Server, where it needs a token):
    // `gh auth status` reads it to check the token, and calls a 404 an invalid token. As on GitHub, an App or user
    // token answers no X-OAuth-Scopes.
    if (method === 'GET' && path === '/') {
      if (auth.kind === 'invalid') return unauthorized(auth.message)
      return json(apiRootJson(b))
    }

    // The App (JWT).
    if (seg[0] === 'app') {
      const bad = needJwt()
      if (bad) return bad
      if (method === 'GET' && seg.length === 1) return json(appJson(state, b))
      // what the App was sent, and one of them once more: GitHub does that only when it is asked
      if (seg[1] === 'hook' && seg[2] === 'deliveries') {
        if (method === 'GET' && seg.length === 3) {
          const status = url.searchParams.get('status')
          if (status !== null && status !== 'success' && status !== 'failure') return json({ message: 'Validation Failed' }, 422)
          const { items, next } = sentWebhooks.page({ status, perPage: Math.min(100, Math.max(1, Number(url.searchParams.get('per_page')) || 30)), cursor: url.searchParams.get('cursor') })
          const to = new URL(url)
          if (next !== null) to.searchParams.set('cursor', next)
          return json(items.map(deliveryJson), 200, next !== null ? { link: `<${to.href}>; rel="next"` } : {})
        }
        const sent = seg[4] === 'attempts' && seg.length === 5 && method === 'POST' ? sentWebhooks.get(Number(seg[3])) : undefined
        if (!sent) return notFound()
        void post(sent.event, sent.headers, sent.body)
        return json({}, 202)
      }
      if (method === 'GET' && seg[1] === 'installations' && seg.length === 2) {
        const { page, link } = paginate(fixtures.installations.map(i => installationJson(state, i, b)), url)
        return json(page, 200, link ? { link } : {})
      }
      const inst = seg[1] === 'installations' ? state.installation(Number(seg[2])) : undefined
      if (seg[1] === 'installations' && !inst) return notFound()
      if (method === 'GET' && inst && seg.length === 3) return json(installationJson(state, inst, b))
      // OPS-07: the deletion job uninstalls a deleted organisation's installations (GitHub answers 204).
      if (method === 'DELETE' && inst && seg.length === 3) {
        state.uninstall(inst.id)
        log(`installation ${inst.id} uninstalled`)
        return new Response(null, { status: 204 })
      }
      if (method === 'POST' && inst && seg[3] === 'access_tokens' && seg.length === 4) {
        const body = await req.json().catch(() => ({})) as { repositories?: string[]; repository_ids?: number[]; permissions?: Record<string, string> }
        const reachable = state.installationRepos(inst)
        let names: string[] | undefined
        if (body.repositories || body.repository_ids) {
          names = [
            ...(body.repositories ?? []).map(n => reachable.find(r => r.fullName.split('/')[1]!.toLowerCase() === n.toLowerCase() || r.fullName.toLowerCase() === n.toLowerCase())?.fullName),
            ...(body.repository_ids ?? []).map(id => reachable.find(r => r.id === id)?.fullName),
          ].filter((n): n is string => !!n)
          if (names.length !== (body.repositories?.length ?? 0) + (body.repository_ids?.length ?? 0)) {
            return json({ message: 'There is at least one repository that does not exist or is not accessible to the parent installation.', documentation_url: 'https://docs.github.com/rest' }, 422)
          }
        }
        const t = state.createInstallationToken(inst.id, names, body.permissions)
        const repos = names ? reachable.filter(r => names!.includes(r.fullName)) : undefined
        return json({
          token: t.token, expires_at: new Date(t.expiresAt).toISOString().replace(/\.\d{3}Z$/, 'Z'), permissions: t.permissions,
          repository_selection: names ? 'selected' : inst.repositorySelection, ...(repos ? { repositories: repos.map(r => repoJson(state, r, b)) } : {}),
        }, 201)
      }
      return notFound()
    }

    // The App's install page (PLT-05 step 11, WEB-04 step 10). With `?installation=<id>` there is no page: it sends
    // the person straight back to the callback URL as GitHub does after an installation with "Request user
    // authorization (OAuth) during installation": a new user-authorization code, the installation,
    // `setup_action=install` and the same `state`; `?user=<login>` picks who installed it (default the first fixture
    // user). Without `installation` it shows the install page (an account and the fixture repositories); its Install
    // posts back here, makes the installation and redirects the same way.
    if ((method === 'GET' || method === 'POST') && seg[0] === 'apps' && seg[2] === 'installations' && seg[3] === 'new' && seg.length === 4) {
      if (seg[1] !== fixtures.app.slug) return notFound()
      const form = method === 'POST' ? new URLSearchParams(await req.text()) : url.searchParams
      const stateParam = form.get('state') || null
      const userParam = form.get('user') || null
      const login = userParam ?? fixtures.users[0]?.login
      const user = login ? state.user(login) : undefined
      if (!user) return json({ message: `unknown person ${login}` }, 400)
      const redirect = (installationId: number, setupAction: 'install' | 'update') => {
        const code = state.people.code(user.login, null)
        return installRedirect(callbackUrl, { code, installationId, setupAction, state: stateParam })
      }
      if (method === 'GET' && url.searchParams.has('installation')) {
        const instParam = url.searchParams.get('installation')!
        const inst = state.installation(Number(instParam))
        if (!inst) return json({ message: `unknown installation ${instParam}` }, 400)
        return redirect(inst.id, 'install')
      }
      const chosen = method === 'POST' ? form.getAll('repository') : null
      const page = (status: number, account: string, error?: string) => new Response(renderInstallPage({
        appName: fixtures.app.name, action: url.pathname, state: stateParam, user: userParam, account, error,
        repositories: installable.map((r): InstallPageRepository => ({
          fullName: r.fullName, name: r.fullName.split('/')[1]!, description: r.description,
          checked: chosen ? chosen.includes(r.fullName) : !!r.source,
        })),
      }), { status, headers: INSTALL_PAGE_HEADERS })
      if (method === 'GET') return page(200, suggestedAccount())
      const account = (form.get('account') ?? '').trim()
      const problem = accountLoginProblem(account)
        ?? (chosen!.length === 0 ? 'Choose at least one repository.' : null)
        ?? (chosen!.find(n => !installable.some(r => r.fullName === n)) ? 'Choose repositories from the list.' : null)
      if (problem) return page(400, account, problem)
      let made: ReturnType<FakeState['installOnAccount']>
      try {
        made = state.installOnAccount(account, chosen!)
      } catch (error) {
        if (error instanceof FakeGitHubError) return page(error.status, account, error.message)
        throw error
      }
      saveInstalls()
      log(`install page: installation ${made.installation.id} on ${made.installation.account} (${made.created ? 'new' : 'changed'}) with ${made.installation.repositories.join(', ')}`)
      return redirect(made.installation.id, made.created ? 'install' : 'update')
    }

    // SCP-9: the page to create a repository, which a person opens from Nexgile with the template and the name filled in
    if ((method === 'GET' || method === 'POST') && path === '/new') {
      const values = newPageValues(method === 'POST' ? new URLSearchParams(await req.text()) : url.searchParams, method === 'POST')
      const page = (status: number, o: { error?: string; created?: string } = {}) =>
        new Response(renderNewPage({ appName: fixtures.app.name, values, templates: fixtures.repositories.filter(r => r.isTemplate).map(r => r.fullName), ...o }), { status, headers: INSTALL_PAGE_HEADERS })
      if (method === 'GET') return page(200)
      try {
        const made = state.createRepository({ owner: values.owner, name: values.name, template: values.template || null, description: values.description, private: values.private, grant: values.grant })
        saveInstalls()
        log(`new page: ${made.fullName}${made.templateOf ? ` from ${made.templateOf}` : ''}`)
        return page(201, { created: made.fullName })
      } catch (error) {
        if (error instanceof FakeGitHubError) return page(error.status, { error: error.message })
        throw error
      }
    }
    // SCP-9: whether people may create repositories in an account, and whether a repository is a template
    if (seg[0] === '_dev' && seg[1] === 'accounts' && seg[3] === 'repository-creation' && seg.length === 4) {
      if (method !== 'POST') return json({ message: 'Use POST.' }, 405)
      const body = (await req.json().catch(() => ({}))) as { allowed?: unknown }
      if (typeof body.allowed !== 'boolean') return json({ message: 'allowed must be true or false' }, 400)
      const login = seg[2]!.toLowerCase()
      if (body.allowed) state.creationRefused.delete(login)
      else state.creationRefused.add(login)
      return json({ account: seg[2], allowed: body.allowed })
    }
    if (seg[0] === '_dev' && seg[1] === 'repos' && seg[4] === 'dismissals' && seg.length === 5) {
      if (method !== 'POST') return json({ message: 'Use POST.' }, 405)
      const repo = state.repo(`${seg[2]}/${seg[3]}`)
      if (!repo) return json({ message: `unknown repository ${seg[2]}/${seg[3]}` }, 404)
      const body = (await req.json().catch(() => ({}))) as { allowed?: unknown }
      if (typeof body.allowed !== 'boolean') return json({ message: 'allowed must be true or false' }, 400)
      state.dismissalsRefused[body.allowed ? 'delete' : 'add'](repo.fullName.toLowerCase())
      return json({ repository: repo.fullName, allowed: body.allowed })
    }
    if (seg[0] === '_dev' && seg[1] === 'repos' && seg[4] === 'template' && seg.length === 5) {
      if (method !== 'POST') return json({ message: 'Use POST.' }, 405)
      const repo = state.repo(`${seg[2]}/${seg[3]}`)
      if (!repo) return json({ message: `unknown repository ${seg[2]}/${seg[3]}` }, 404)
      const body = (await req.json().catch(() => ({}))) as { template?: unknown }
      if (typeof body.template !== 'boolean') return json({ message: 'template must be true or false' }, 400)
      repo.isTemplate = body.template
      saveInstalls()
      return json({ repository: repo.fullName, template: repo.isTemplate })
    }
    if (seg[0] === '_dev' && seg[1] === 'repos' && seg[4] === 'protected-branches' && seg.length === 5) {
      if (method !== 'POST') return json({ message: 'Use POST.' }, 405)
      const repo = state.repo(`${seg[2]}/${seg[3]}`)
      if (!repo) return json({ message: `unknown repository ${seg[2]}/${seg[3]}` }, 404)
      const body = (await req.json().catch(() => ({}))) as { branches?: unknown }
      if (!Array.isArray(body.branches) || !body.branches.every(name => typeof name === 'string')) return json({ message: 'branches must be a list of names' }, 400)
      repo.protectedBranches = body.branches
      saveInstalls()
      return json({ repository: repo.fullName, protected: repo.protectedBranches })
    }
    if (seg[0] === '_dev' && seg[1] === 'repos' && seg[4] === 'rulesets' && seg.length === 5) {
      if (method !== 'POST') return json({ message: 'Use POST.' }, 405)
      const repo = state.repo(`${seg[2]}/${seg[3]}`)
      if (!repo) return json({ message: `unknown repository ${seg[2]}/${seg[3]}` }, 404)
      const body = (await req.json().catch(() => ({}))) as { rulesets?: unknown }
      if (!Array.isArray(body.rulesets)) return json({ message: 'rulesets must be a list' }, 400)
      return json({ rulesets: state.rulesets.set(repo.fullName, body.rulesets) })
    }

    // SCN-3: what GitHub itself found in a repository, the results of its pipelines, and the rights that the App has for them
    if (seg[0] === '_dev' && seg[1] === 'repos' && seg[4] === 'alerts' && seg.length === 5) {
      if (method !== 'POST') return json({ message: 'Use POST.' }, 405)
      const repo = state.repo(`${seg[2]}/${seg[3]}`)
      if (!repo) return json({ message: `unknown repository ${seg[2]}/${seg[3]}` }, 404)
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
      const installation = fixtures.installations.find((one) => one.account.toLowerCase() === seg[2]!.toLowerCase())
      if (body.permissions && installation) {
        installation.permissions = { ...state.installationPermissions(installation), ...(body.permissions as Record<string, string>) }
        saveInstalls()
      }
      return state.alerts.dev(repo.fullName, body, state.sha(repo.fullName, repo.defaultBranch) ?? undefined)
    }
    // the packed results of a pipeline: the address is the right
    if (method === 'GET' && seg[0] === '_nexgile' && seg[1] === 'stores' && seg.length === 3) return state.alerts.stored(seg[2]!)

    // Repository faults (WEB-04 step 10): Git smart HTTP for one repository answers a status until cleared.
    if (seg[0] === '_dev' && seg[1] === 'faults' && seg.length === 2) {
      if (method === 'GET') return json({ faults: [...repositoryFaults.values()] })
      if (method === 'POST') {
        const body = await req.json().catch(() => null)
        const problem = repositoryFaultProblem(body)
        if (problem) return json({ message: problem }, 400)
        const f = body as FakeGitHubRepositoryFault
        repositoryFaults.set(f.repository.toLowerCase(), { kind: 'git', repository: f.repository, status: f.status, ...(f.delayMs ? { delayMs: f.delayMs } : {}) })
        log(`fault: Git for ${f.repository} answers ${f.status || 'as usual'}${f.delayMs ? ` after ${f.delayMs} ms` : ''}`)
        return json({ faults: [...repositoryFaults.values()] }, 201)
      }
      if (method === 'DELETE') {
        // one repository's, so that a test does not take away the fault of a test beside it
        const one = url.searchParams.get('repository')
        return json({ cleared: one ? Number(repositoryFaults.delete(one.toLowerCase())) : clearFaults() })
      }
      return json({ message: 'Use GET, POST or DELETE.' }, 405)
    }

    // The user authorization PLT-05 uses during installation.
    if (method === 'GET' && path === '/login/oauth/authorize') {
      const login = url.searchParams.get('login') ?? url.searchParams.get('login_hint') ?? fixtures.users[0]?.login
      const user = login ? state.user(login) : undefined
      if (!user) return json({ message: `unknown person ${login}` }, 400)
      if (url.searchParams.has('client_id') && url.searchParams.get('client_id') !== fixtures.app.clientId) return notFound()
      const challenge = url.searchParams.get('code_challenge')
      if (challenge && url.searchParams.get('code_challenge_method') !== 'S256') return json({ message: 'code_challenge_method must be S256' }, 400)
      const code = state.people.code(user.login, challenge)
      const back = new URL(url.searchParams.get('redirect_uri') || callbackUrl)
      back.searchParams.set('code', code)
      if (url.searchParams.get('state')) back.searchParams.set('state', url.searchParams.get('state')!)
      return new Response(null, { status: 302, headers: { location: back.toString() } })
    }
    if (method === 'POST' && path === '/login/oauth/access_token') return accessTokenRoute(people(b), req, url)
    const application = await applicationRoute(people(b), req, seg)
    if (application) return application
    const devSigning = await devSigningRoute(state.signatures, req, seg)
    if (devSigning) return json(devSigning.body, devSigning.status)
    const devPeople = await devPeopleRoute(people(b), req, seg)
    if (devPeople) return devPeople

    if (method === 'POST' && seg[0] === '_dev' && seg[1] === 'webhooks' && seg.length === 3) {
      const body = await req.json().catch(() => ({})) as { payload?: unknown; repo?: string; installation?: number; branch?: string; before?: string; number?: number }
      let payload: unknown
      try {
        payload = body.payload ?? webhookPayload(seg[2]!, { repo: body.repo ?? url.searchParams.get('repo') ?? undefined, installation: body.installation, branch: body.branch, before: body.before, number: body.number }, b)
      } catch (error) {
        if (error instanceof FakeGitHubError) return json({ message: error.message }, error.status)
        throw error
      }
      const { res, delivery } = await deliver(seg[2]!, payload)
      const text = await res.text().catch(() => '')
      return json({ event: delivery.event, delivery: delivery.id, target: delivery.target, status: delivery.status, error: delivery.error, response: text.slice(0, 500) }, res.ok ? 200 : 502)
    }

    // SAG-06 step 9: a repository made public or private (`repository.private` of its webhooks and REST answers)
    if (seg[0] === '_dev' && seg[1] === 'repos' && seg[4] === 'visibility' && seg.length === 5) {
      if (method !== 'POST') return json({ message: 'Use POST.' }, 405)
      const repo = state.repo(`${seg[2]}/${seg[3]}`)
      if (!repo) return json({ message: `unknown repository ${seg[2]}/${seg[3]}` }, 404)
      const body = (await req.json().catch(() => ({}))) as { private?: unknown }
      if (typeof body.private !== 'boolean') return json({ message: 'private must be true or false' }, 400)
      repo.private = body.private
      log(`repository ${repo.fullName} is now ${repo.private ? 'private' : 'public'}`)
      return json({ repository: repo.fullName, private: repo.private })
    }

    // QAL-1: what somebody does to a repository in its settings on GitHub: another name or account, another default branch, archived, deleted. Tells the App.
    if (seg[0] === '_dev' && seg[1] === 'repos' && seg[4] === 'change' && seg.length === 5) {
      if (method !== 'POST') return json({ message: 'Use POST.' }, 405)
      const repo = state.repo(`${seg[2]}/${seg[3]}`)
      if (!repo) return json({ message: `unknown repository ${seg[2]}/${seg[3]}` }, 404)
      const body = (await req.json().catch(() => ({}))) as { full_name?: unknown; default_branch?: unknown; rename_default_branch?: unknown; archived?: unknown; deleted?: unknown; merge_methods?: unknown; delete_branch_on_merge?: unknown }
      const told: string[] = []
      try {
        if (typeof body.full_name === 'string' && body.full_name !== repo.fullName) {
          const isMoved = body.full_name.split('/')[0]!.toLowerCase() !== repo.fullName.split('/')[0]!.toLowerCase()
          state.renameRepository(repo, body.full_name)
          told.push(isMoved ? 'transferred' : 'renamed')
        }
      } catch (error) {
        if (error instanceof FakeGitHubError) return json({ message: error.message }, error.status)
        throw error
      }
      if (typeof body.default_branch === 'string' && body.default_branch !== repo.defaultBranch) {
        if (!state.sha(repo.fullName, body.default_branch)) return json({ message: `${repo.fullName} has no branch ${body.default_branch}` }, 422)
        repo.defaultBranch = body.default_branch
        // What `git clone` checks out
        git(['symbolic-ref', 'HEAD', `refs/heads/${body.default_branch}`], { cwd: state.gitDir(repo.fullName) })
        told.push('edited')
      }
      // The pencil beside a branch on GitHub: the earlier name is gone, and the open pull requests go into the new one
      if (typeof body.rename_default_branch === 'string') {
        const [was, now] = [repo.defaultBranch, body.rename_default_branch]
        if (state.sha(repo.fullName, now)) return json({ message: `${repo.fullName} has a branch ${now} already` }, 422)
        git(['branch', '-m', was, now], { cwd: state.gitDir(repo.fullName) })
        for (const pull of state.pulls) if (pull.repo.toLowerCase() === repo.fullName.toLowerCase() && pull.state === 'open' && pull.base === was) pull.base = now
        repo.defaultBranch = now
        told.push('edited')
      }
      const methods = Array.isArray(body.merge_methods) ? (['merge', 'squash', 'rebase'] as const).filter(one => (body.merge_methods as unknown[]).includes(one)) : []
      if (methods.length > 0) repo.mergeMethods = methods
      if (typeof body.delete_branch_on_merge === 'boolean') repo.deletesBranches = body.delete_branch_on_merge
      if (typeof body.archived === 'boolean' && body.archived !== (repo.archived === true)) {
        repo.archived = body.archived
        told.push(body.archived ? 'archived' : 'unarchived')
      }
      if (body.deleted === true) told.push('deleted')
      const inst = state.fixtures.installations.find(i => state.installationRepos(i).some(r => r.id === repo.id))
      // Gone before anybody hears of it, as there
      if (body.deleted === true) state.fixtures.repositories.splice(state.fixtures.repositories.indexOf(repo), 1)
      if (inst) for (const action of told) await sendWebhook(`repository.${action}`, { action, repository: repoJson(state, repo, b), installation: { id: inst.id }, sender: { login: 'acme-owner' } })
      log(`repository ${repo.fullName}: ${told.join(', ') || 'as it was'}`)
      return json({ repository: repo.fullName, default_branch: repo.defaultBranch, archived: repo.archived === true, told })
    }

    // SYNC-6: a person's role on a repository, which the collaborator permission route answers
    if (seg[0] === '_dev' && seg[1] === 'repos' && seg[4] === 'collaborators' && seg.length === 5) {
      if (method !== 'POST') return json({ message: 'Use POST.' }, 405)
      const repo = state.repo(`${seg[2]}/${seg[3]}`)
      if (!repo) return json({ message: `unknown repository ${seg[2]}/${seg[3]}` }, 404)
      const body = (await req.json().catch(() => ({}))) as { login?: unknown; role?: unknown }
      if (typeof body.login !== 'string' || !body.login || typeof body.role !== 'string' || !['admin', 'maintain', 'write', 'triage', 'read', 'none'].includes(body.role)) {
        return json({ message: "login and a role ('admin', 'maintain', 'write', 'triage', 'read' or 'none') are needed" }, 400)
      }
      const key = repo.fullName.toLowerCase()
      const roles = state.collaboratorRoles.get(key) ?? new Map<string, string>()
      state.collaboratorRoles.set(key, roles)
      roles.set(body.login.toLowerCase(), body.role)
      return json({ repository: repo.fullName, login: body.login, role: body.role })
    }

    // SPC-12 step 9: pull requests changed by hand, each with its signed webhook (dev-pulls.ts)
    if (seg[0] === '_dev' && seg[1] === 'pulls') {
      const author = fixtures.users[0]?.login ?? state.botLogin
      const answered = await devPullsRoute({ state, author, deliver }, req, seg, b)
      if (answered) return answered
    }

    // AUT-3: workflow runs, releases, deployments and issues made by hand, each with its signed webhook (news.ts)
    const devNews = await devNewsRoute({ state, author: fixtures.users[0]?.login ?? state.botLogin, deliver }, installationOf, req, seg, b)
    if (devNews) return devNews

    // DBR-3.2: issues made by hand (issues.ts)
    const devIssue = await devIssuesRoute(state, fixtures.users[0]?.login ?? state.botLogin, req, seg, b)
    if (devIssue) return devIssue

    if (method === 'GET' && seg[0] === 'users' && seg.length === 2) {
      const found = loginJson(state, seg[1]!, b)
      return found ? json(found) : notFound()
    }
    if (method === 'GET' && path === '/meta') return notFound()

    const actorOrResponse = needActor()
    if (actorOrResponse instanceof Response) return actorOrResponse
    const actor = actorOrResponse

    if (method === 'GET' && path === '/user') return json(actor.kind === 'installation' ? botJson(state, b) : loginJson(state, actor.user.login, b))
    if (method === 'GET' && path === '/user/installations') {
      if (actor.kind !== 'user') return forbidden('You must authenticate with an access token authorized to a GitHub App in order to list installations')
      const list = state.userInstallations(actor.user.login).map(i => installationJson(state, i, b))
      const { page, link } = paginate(list, url)
      return json({ total_count: list.length, installations: page }, 200, link ? { link } : {})
    }
    if (method === 'GET' && path === '/user/memberships/orgs') {
      if (actor.kind !== 'user') return forbidden()
      const list = state.memberships(actor.user.login).map(({ account, role }) => ({
        url: `${b.api}/orgs/${account.login}/memberships/${actor.user.login}`, state: 'active', role, organization_url: `${b.api}/orgs/${account.login}`,
        organization: { login: account.login, id: account.id, url: `${b.api}/orgs/${account.login}` }, user: loginJson(state, actor.user.login, b),
      }))
      const { page, link } = paginate(url.searchParams.get('state') === 'pending' ? [] : list, url)
      return json(page, 200, link ? { link } : {})
    }
    // CTL-5: "The authenticated user has explicit permission to access repositories they own, repositories where they are a collaborator, and repositories that they can access through an organization membership."
    if (method === 'GET' && seg[0] === 'user' && seg[1] === 'installations' && seg[3] === 'repositories' && seg.length === 4) {
      if (actor.kind !== 'user') return forbidden('You must authenticate with an access token authorized to a GitHub App in order to list installations')
      const inst = state.userInstallations(actor.user.login).find(i => String(i.id) === seg[2])
      if (!inst) return notFound()
      const saml = samlRefusal(actor, `${inst.account}/`, b)
      if (saml) return json({ message: saml.message, documentation_url: 'https://docs.github.com/articles/authenticating-to-a-github-organization-with-saml-single-sign-on/' }, 403, saml.headers)
      const there = state.installationRepos(inst)
      const list = state.reposOf(actor).filter(r => there.includes(r)).map(r => repoJson(state, r, b, { admin: state.roleOf(actor.user.login, r.fullName) === 'admin', push: state.canWrite(actor, r.fullName), pull: true }))
      const { page, link } = paginate(list, url)
      return json({ total_count: list.length, repositories: page }, 200, link ? { link } : {})
    }
    if (method === 'GET' && path === '/installation/repositories') {
      if (actor.kind !== 'installation') return forbidden('This endpoint requires an installation access token')
      const inst = state.installation(actor.token.installationId)!
      const repos = state.reposOf(actor)
      const { page, link } = paginate(repos.map(r => repoJson(state, r, b)), url)
      return json({ total_count: repos.length, repository_selection: actor.token.repositories ? 'selected' : inst.repositorySelection, repositories: page }, 200, link ? { link } : {})
    }

    // BLD-8: a repository made with the App's right "Repository creation"; the installation sees it at once
    if (method === 'POST' && seg[0] === 'orgs' && seg[2] === 'repos' && seg.length === 3) {
      const org = state.account(seg[1]!)
      if (!org || org.type !== 'Organization') return notFound()
      if (actor.kind !== 'installation' || state.installation(actor.token.installationId)?.account.toLowerCase() !== org.login.toLowerCase()) return forbidden()
      if (actor.token.permissions.repository_creation !== 'write' && actor.token.permissions.administration !== 'write') return forbidden()
      if (state.creationRefused.has(org.login.toLowerCase())) return forbidden('Organization members are not allowed to create repositories.')
      const wanted = await req.json().catch(() => ({})) as { name?: unknown; private?: unknown }
      const failed = (message: string) => json({ message: 'Repository creation failed.', errors: [{ resource: 'Repository', code: 'custom', field: 'name', message }], documentation_url: 'https://docs.github.com/rest/repos/repos#create-an-organization-repository' }, 422)
      if (typeof wanted.name !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(wanted.name)) return failed('name is invalid')
      if (state.repo(`${org.login}/${wanted.name}`)) return failed('name already exists on this account')
      return json(repoJson(state, state.createRepository({ owner: org.login, name: wanted.name, template: null, private: wanted.private === true, grant: true, empty: true }), b, { admin: false, push: true, pull: true }), 201)
    }

    if (seg[0] === 'repos' && seg.length >= 3) {
      const fullName = `${seg[1]}/${seg[2]}`
      const repo = state.repo(fullName)
      const now = repo ? undefined : state.repoBefore(fullName)
      if (now && state.canRead(actor, now.fullName)) {
        const to = new URL(url)
        to.pathname = to.pathname.replace(/(\/repos\/)[^/]+\/[^/]+/, `$1${now.fullName}`)
        return json({ message: 'Moved Permanently', url: to.href, documentation_url: 'https://docs.github.com/rest/guides/best-practices-for-using-the-rest-api#follow-redirects' }, 301, { location: to.href })
      }
      if (!repo || !state.canRead(actor, fullName)) return notFound()
      const saml = samlRefusal(actor, repo.fullName, b)
      if (saml) return json({ message: saml.message, documentation_url: 'https://docs.github.com/articles/authenticating-to-a-github-organization-with-saml-single-sign-on/' }, 403, saml.headers)
      if (repo.archived && method !== 'GET' && method !== 'HEAD') return forbidden('Repository was archived so is read-only.')
      const rest = seg.slice(3)
      const write = (permission: Parameters<FakeState['canWrite']>[2]) => state.canWrite(actor, fullName, permission) ? null : forbidden()
      const paged = (items: unknown[]) => { const { page, link } = paginate(items, url); return json(page, 200, link ? { link } : {}) }
      if (method === 'GET' && rest.length === 0) {
        const push = state.canWrite(actor, fullName)
        return json(repoJson(state, repo, b, { admin: false, push, pull: true }))
      }
      // SYNC-6: a person's permission (GitHub's `permission` is admin, write, read or none; maintain reads write and
      // triage read; `role_name` is the role itself). An unknown login is 404, as GitHub answers for no such user.
      if (method === 'GET' && rest[0] === 'collaborators' && rest[2] === 'permission' && rest.length === 3) {
        const login = decodeURIComponent(rest[1]!)
        const known = fixtures.users.some(u => u.login.toLowerCase() === login.toLowerCase())
        const role = state.collaboratorRoles.get(repo.fullName.toLowerCase())?.get(login.toLowerCase()) ?? null
        if (!known && !role) return notFound()
        const name = role && role !== 'none' ? role : repo.private ? 'none' : 'read'
        const permission = name === 'maintain' ? 'write' : name === 'triage' ? 'read' : name
        return json({ permission, role_name: name, user: authorJson(state, login, b) })
      }
      // PRQ-9: with `contents: read`, as the documents say
      if (method === 'GET' && rest[0] === 'activity' && rest.length === 1) {
        if (actor.kind === 'installation' && !actor.token.permissions.contents) return json({ message: 'Resource not accessible by integration', documentation_url: 'https://docs.github.com/rest' }, 403)
        const { page, link } = activityJson(state, repo.fullName, url, b)
        return json(page, 200, link ? { link } : {})
      }
      // SCN-3: what GitHub itself found, and what a pipeline left there (alerts.ts)
      const alerts = await state.alerts.answer(req, repo.fullName, rest, actor.kind === 'installation' ? actor.token.permissions : null, b)
      if (alerts) return alerts
      if (method === 'GET' && (rest[0] === 'rules' || rest[0] === 'rulesets')) {
        const found = state.rulesets.answer(repo.fullName, rest, url.searchParams, state.actorLogin(actor))
        if (found) return json(found)
      }
      if (method === 'GET' && rest[0] === 'branches' && rest.length === 1) {
        return paged(state.branches(fullName).map(br => ({ name: br.name, commit: { sha: br.sha, url: `${b.api}/repos/${repo.fullName}/commits/${br.sha}` }, protected: repo.protectedBranches?.includes(br.name) ?? false })))
      }
      if (method === 'GET' && rest[0] === 'branches' && rest.length >= 2) {
        const name = rest.slice(1).join('/')
        const br = state.branches(fullName).find(x => x.name === name)
        if (!br) return json({ message: 'Branch not found', documentation_url: 'https://docs.github.com/rest' }, 404)
        const c = state.commits(fullName, br.sha, 1)[0]
        const tree = git(['rev-parse', `${br.sha}^{tree}`], { cwd: state.gitDir(fullName) }).stdout.trim()
        return json({ name: br.name, protected: repo.protectedBranches?.includes(br.name) ?? false, commit: { sha: br.sha, url: `${b.api}/repos/${repo.fullName}/commits/${br.sha}`, commit: c ? { message: c.message, author: c.author, committer: c.committer, tree: { sha: tree, url: `${b.api}/repos/${repo.fullName}/git/trees/${tree}` } } : null } })
      }
      if (rest[0] === 'pulls' && rest.length === 1) {
        if (method === 'GET') {
          const st = url.searchParams.get('state') ?? 'open'
          const head = url.searchParams.get('head')
          const base = url.searchParams.get('base')
          const list = state.pullsOf(fullName)
            .filter(p => st === 'all' || p.state === st)
            .filter(p => !head || p.head === (head.includes(':') ? head.split(':').slice(1).join(':') : head))
            .filter(p => !base || p.base === base)
            .sort((x, y) => y.number - x.number)
          // PAS-1: those that changed last first
          if (url.searchParams.get('sort') === 'updated') list.sort((x, y) => Date.parse(y.updatedAt) - Date.parse(x.updatedAt))
          if (url.searchParams.get('direction') === 'asc') list.reverse()
          return paged(list.map(p => listedPullJson(state, p, b)))
        }
        if (method === 'POST') {
          const denied = write('pull_requests')
          if (denied) return denied
          const body = await req.json().catch(() => ({})) as { title?: string; body?: string; head?: string; base?: string; draft?: boolean }
          const p = state.createPull(fullName, { title: body.title ?? '', body: body.body, head: body.head ?? '', base: body.base, draft: body.draft, author: state.actorLogin(actor) })
          return json(pullJson(state, p, b), 201)
        }
      }
      // `pulls/comments`, those of all pull requests, stands in news.ts
      if (method === 'GET' && rest[0] === 'pulls' && rest.length === 2 && rest[1] !== 'comments') {
        const p = /^[1-9]\d*$/.test(rest[1]!) ? state.pull(fullName, Number(rest[1])) : undefined
        // SAG-06: refs/pull/<n>/head follows a push made through Git too
        if (p && p.state === 'open') state.syncPullRef(p)
        return p ? json({ ...pullJson(state, p, b), ...pullCounts(state, p, b) }) : notFound()
      }
      if (method === 'PATCH' && rest[0] === 'pulls' && rest.length === 2) {
        // SPC-13: an export's next commit updates its pull request's description
        const p = /^[1-9]\d*$/.test(rest[1]!) ? state.pull(fullName, Number(rest[1])) : undefined
        if (!p) return notFound()
        const denied = write('pull_requests')
        if (denied) return denied
        const body = await req.json().catch(() => ({})) as { title?: string; body?: string; base?: string; state?: 'open' | 'closed' }
        return json(pullJson(state, state.updatePull(p, { title: body.title, body: body.body, base: body.base, state: body.state }), b))
      }
      if (method === 'GET' && rest[0] === 'pulls' && rest[2] === 'files' && rest.length === 3) {
        const p = /^[1-9]\d*$/.test(rest[1]!) ? state.pull(fullName, Number(rest[1])) : undefined
        return p ? paged(pullFilesJson(state, p, b)) : notFound()
      }
      if (method === 'GET' && rest[0] === 'pulls' && rest[2] === 'comments' && rest.length === 3) {
        const p = state.pull(fullName, Number(rest[1]))
        if (!p) return notFound()
        // by when they were written; `direction` counts only beside `sort`
        const list = p.reviewComments.map(c => reviewCommentJson(state, p, c, b))
        return paged(url.searchParams.get('sort') && url.searchParams.get('direction') === 'desc' ? list.reverse() : list)
      }
      // PRQ-1: reviews with comments beside the lines (reviews.ts)
      const reviews = await reviewsRoute(state, actor, req, repo.fullName, rest, b, paged)
      if (reviews) return reviews
      const news = newsRoute(state, actor, req, repo.fullName, rest, b, paged)
      if (news) return news
      const texts = changeTextsRoute(state, actor, req, repo.fullName, rest, b)
      if (texts) return texts
      const comments = await issueCommentsRoute(state, actor, req, repo.fullName, rest, b, url)
      if (comments) return comments
      const gitData = await gitDataRoute(state, actor, req, repo.fullName, rest, b, url)
      if (gitData) return gitData
      if (rest[0] === 'check-runs') {
        if (method === 'POST' && rest.length === 1) {
          const denied = write('checks')
          if (denied) return denied
          const body = await req.json().catch(() => ({})) as Parameters<FakeState['createCheckRun']>[1]
          const made = state.createCheckRun(fullName, body)
          void tellCheckRun(made, made.status === 'completed' ? ['created', 'completed'] : ['created'], { sender: state.actorLogin(actor), b })
          return json(checkRunJson(state, made, b), 201)
        }
        const run = state.checkRuns.find(c => c.id === Number(rest[1]) && c.repo === repo.fullName)
        if (!run) return notFound()
        if (method === 'PATCH' && rest.length === 2) {
          const denied = write('checks')
          if (denied) return denied
          const body = await req.json().catch(() => ({})) as Parameters<FakeState['updateCheckRun']>[1]
          const before = run.status
          state.updateCheckRun(run, body)
          if (before !== 'completed' && run.status === 'completed') void tellCheckRun(run, ['completed'], { sender: state.actorLogin(actor), b })
          return json(checkRunJson(state, run, b))
        }
        if (method === 'GET' && rest.length === 2) return json(checkRunJson(state, run, b))
      }
      if (method === 'GET' && rest[0] === 'commits' && rest.length >= 3 && (rest.at(-1) === 'check-runs' || rest.at(-1) === 'status')) {
        const ref = rest.slice(1, -1).join('/')
        const sha = state.sha(fullName, ref)
        if (!sha) return json({ message: `No commit found for SHA: ${ref}`, documentation_url: 'https://docs.github.com/rest' }, 422)
        if (rest.at(-1) === 'check-runs') {
          const runs = state.checkRunsFor(fullName, sha).map(c => checkRunJson(state, c, b))
          const { page, link } = paginate(runs, url)
          return json({ total_count: runs.length, check_runs: page }, 200, link ? { link } : {})
        }
        const statuses = state.statusesFor(fullName, sha)
        return json({ state: state.combinedState(statuses), sha, total_count: statuses.length, statuses: statuses.map(s => statusJson(s, b)), repository: repoJson(state, repo, b), commit_url: `${b.api}/repos/${repo.fullName}/commits/${sha}`, url: `${b.api}/repos/${repo.fullName}/commits/${sha}/status` })
      }
      if (method === 'POST' && rest[0] === 'statuses' && rest.length === 2) {
        const denied = write('statuses')
        if (denied) return denied
        const sha = state.sha(fullName, rest[1]!)
        if (!sha) return json({ message: `No commit found for SHA: ${rest[1]}`, documentation_url: 'https://docs.github.com/rest' }, 422)
        const body = await req.json().catch(() => ({})) as { state?: string; context?: string; description?: string; target_url?: string }
        if (!['error', 'failure', 'pending', 'success'].includes(body.state ?? '')) return json({ message: 'Validation Failed', errors: [{ resource: 'Status', field: 'state', code: 'custom' }] }, 422)
        const s = { id: state.id(), repo: repo.fullName, sha, state: body.state as 'success', context: body.context || 'default', description: body.description ?? null, targetUrl: body.target_url ?? null, createdAt: state.iso() }
        state.statuses.push(s)
        return json(statusJson(s, b), 201)
      }
      return notFound()
    }
    return notFound()
  }

  const handle = async (req: Request): Promise<Response> => {
    const url = new URL(req.url)
    const web = `${url.protocol}//${url.host}`
    let path = url.pathname.replace(/\/+$/, '') || '/'
    const apiV3 = path === '/api/v3' || path.startsWith('/api/v3/')
    if (apiV3) path = path.slice('/api/v3'.length) || '/'
    const b: Bases = { api: apiV3 ? `${web}/api/v3` : web, web }
    const auth = authOf(req)
    const record: RecordedRequest = { method: req.method, path: url.pathname, status: 0, auth: auth.kind, at: state.iso() }
    requests.push(record)
    let res: Response
    let heads: ReadonlyMap<Pull, string | null> = new Map()
    const mayMove = (repo: string | null): void => { if (!path.startsWith('/_dev/')) heads = headsBefore(repo) }
    const fault = faults.find(f => f.left > 0 && (!f.method || f.method === req.method) && (typeof f.path === 'string' ? f.path === path : f.path.test(path)))
    try {
      const gitPath = parseGitPath(url.pathname)
      if (fault) fault.left -= 1
      if (fault?.delayMs) await Bun.sleep(fault.delayMs)
      const onRepository = gitPath && !fault ? repositoryFaults.get(gitPath.fullName.toLowerCase()) : undefined
      if (onRepository?.delayMs) await Bun.sleep(onRepository.delayMs)
      const failed = () => json(fault!.body ?? { message: `fault ${fault!.status}`, documentation_url: 'https://docs.github.com/rest' }, fault!.status, fault!.headers ?? {})
      if (fault && fault.status !== 0 && !fault.isDone) {
        res = failed()
      } else if (gitPath && onRepository?.status) {
        const f = onRepository
        res = new Response(`fault ${f.status} for ${f.repository} (POST /_dev/faults; DELETE /_dev/faults clears it)\n`, { status: f.status, headers: { 'content-type': 'text/plain' } })
      } else if (gitPath) {
        if (req.method === 'POST' && gitPath.pathInfo.endsWith('/git-receive-pack')) mayMove(gitPath.fullName)
        res = await serveGit(req, url, gitPath, auth)
      }
      else if (url.pathname.startsWith('/_lfs/')) res = await state.largeFiles.place(req, url.pathname)
      else if (LFS_PATH.test(url.pathname)) {
        const [, owner, name, rest] = LFS_PATH.exec(url.pathname)!
        const actor = actorOf(auth)
        const repo = state.repo(`${owner}/${name}`)
        if (!actor) res = new Response('Authentication required\n', { status: 401, headers: { 'www-authenticate': 'Basic realm="GitHub"' } })
        else if (!repo || !state.canRead(actor, repo.fullName)) res = notFound()
        else res = await state.largeFiles.answer(req, repo.fullName, rest!, state.canWrite(actor, repo.fullName), b.web)
      }
      else if (req.method === 'POST' && (path === '/graphql' || url.pathname === '/api/graphql')) {
        if (auth.kind === 'none') res = unauthorized('This endpoint requires you to be authenticated.')
        else if (auth.kind === 'invalid' || auth.kind === 'jwt') res = unauthorized('Bad credentials')
        else {
          const body = await req.json().catch(() => null) as { query?: string; variables?: Record<string, unknown>; operationName?: string } | null
          if (/\bmergePullRequest\b/.test(body?.query ?? '')) mayMove(null)
          const out = await handleGraphql(state, actorOf(auth)!, body, b)
          record.operationName = out.operationName
          if (out.errors.length) { record.graphqlErrors = out.errors; record.graphqlQuery = body?.query?.slice(0, 8000); log(`graphql ${out.operationName ?? '(anonymous)'}: ${out.errors.join('; ')}`) }
          res = json(out.body)
        }
      } else if (apiV3 && auth.kind === 'none' && path !== '/meta') res = unauthorized()
      else {
        const [, onRepo] = /^\/repos\/([^/]+\/[^/]+)\//.exec(path) ?? []
        if (req.method !== 'GET' && onRepo) mayMove(onRepo)
        res = await route(req, url, path, b, auth)
      }
      if (fault?.isDone) res = failed()
    } catch (error) {
      if (error instanceof FakeGitHubError) res = json({ message: error.message, ...(error.errors ? { errors: error.errors } : {}), documentation_url: 'https://docs.github.com/rest' }, error.status)
      else {
        log(`error on ${req.method} ${url.pathname}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
        res = json({ message: error instanceof Error ? error.message : String(error) }, 500)
      }
    }
    record.status = res.status
    if (req.method !== 'GET') {
      const actor = path.startsWith('/_dev/') ? null : actorOf(auth)
      tellPulls(actor ? { sender: state.actorLogin(actor), b } : undefined)
      if (actor) tellMoved(heads, { sender: state.actorLogin(actor), b })
      saveWork()
    }
    return res
  }

  const serveGit = async (req: Request, url: URL, gitPath: NonNullable<ReturnType<typeof parseGitPath>>, auth: Auth): Promise<Response> => {
    const challenge = { 'www-authenticate': 'Basic realm="GitHub"', 'content-type': 'text/plain' }
    const actor = actorOf(auth)
    if (!actor) return new Response(auth.kind === 'none' ? 'Authentication required\n' : 'Invalid username or token. Password authentication is not supported for Git operations.\n', { status: 401, headers: challenge })
    const hasMoved = !state.repo(gitPath.fullName)
    const repo = state.repo(gitPath.fullName) ?? state.repoBefore(gitPath.fullName)
    if (!repo || !state.canRead(actor, repo.fullName)) return new Response('Repository not found.\n', { status: 404, headers: { 'content-type': 'text/plain' } })
    // as on GitHub, Git is led on from a name of before, and goes on at the new one
    if (hasMoved) {
      const to = new URL(url)
      to.pathname = to.pathname.replace(`/${gitPath.fullName}.git/`, `/${repo.fullName}.git/`)
      return new Response(null, { status: 301, headers: { location: to.href } })
    }
    const saml = samlRefusal(actor, repo.fullName, { api: '', web: `${url.protocol}//${url.host}` })
    if (saml) return new Response(`The '${repo.fullName.split('/')[0]}' organization has enabled or enforced SAML SSO.\nTo access this repository, visit the URL below and try again.\n`, { status: 403, headers: { 'content-type': 'text/plain', ...saml.headers } })
    if (isPushRequest(url.pathname, url.searchParams) && !state.canWrite(actor, repo.fullName)) {
      return new Response(`Permission to ${repo.fullName}.git denied to ${state.actorLogin(actor)}.\n`, { status: 403, headers: { 'content-type': 'text/plain' } })
    }
    if (repo.archived && isPushRequest(url.pathname, url.searchParams)) return new Response('This repository was archived so it is read-only.\n', { status: 403, headers: { 'content-type': 'text/plain' } })
    const pathInfo = gitPath.pathInfo.replace(`/${gitPath.fullName}.git`, `/${repo.fullName}.git`)
    // with `lazyRepos`, the bare repository is built on its first use, Git's included
    state.gitDir(repo.fullName)
    const [names, messages] = [state.rulesets.pattern(repo.fullName, 'branch_name_pattern'), state.rulesets.pattern(repo.fullName, 'commit_message_pattern')]
    return gitHttpBackend(req, { gitRoot, pathInfo, remoteUser: state.actorLogin(actor), ...(repo.protectedBranches ? { protectedBranches: repo.protectedBranches } : {}), ...(names ? { names } : {}), ...(messages ? { messages } : {}) })
  }

  const hostname = opts.hostname ?? '127.0.0.1'
  // A push of a large repository with its history is one request (Bun's own limit is 128 MB)
  const maxRequestBodySize = 2 * 1024 ** 3
  const answers = writtenDown('github', handle)
  const httpServer = Bun.serve({ port: opts.port, hostname, maxRequestBodySize, fetch: answers, idleTimeout: 120 })
  let tlsServer: Server<undefined> | undefined
  let caFile: string | undefined
  let tlsError: string | undefined
  if (opts.tlsPort !== undefined) {
    const files = ensureTlsCert(join(dataDir, 'fake-github', 'tls'))
    if ('error' in files) tlsError = files.error
    else {
      tlsServer = Bun.serve({ port: opts.tlsPort, hostname, maxRequestBodySize, fetch: answers, idleTimeout: 120, tls: { cert: Bun.file(files.certFile), key: Bun.file(files.keyFile) } })
      caFile = files.certFile
    }
  }
  const apiUrl = opts.publicUrl?.replace(/\/+$/, '') ?? `http://127.0.0.1:${httpServer.port}`
  const webUrl = apiUrl

  return {
    apiUrl, webUrl, appId: String(fixtures.app.id), appSlug: fixtures.app.slug, clientId: fixtures.app.clientId, clientSecret, privateKeyPem, webhookSecret,
    ghHost: tlsServer ? `localhost:${tlsServer.port}` : undefined, caFile, tlsError,
    port: httpServer.port!, tlsPort: tlsServer?.port, dataDir, gitRoot, requests, deliveries, state,
    sendWebhook, webhookPayload: (event, o) => webhookPayload(event, o),
    fault(f) {
      const entry = { ...f, left: f.times ?? Number.POSITIVE_INFINITY }
      faults.push(entry)
      return () => { entry.left = 0 }
    },
    setFault(f) {
      const problem = repositoryFaultProblem(f)
      if (problem) throw new Error(`setFault: ${problem}`)
      repositoryFaults.set(f.repository.toLowerCase(), { kind: 'git', repository: f.repository, status: f.status })
    },
    clearFaults() { clearFaults() },
    async stop() {
      httpServer.stop(true)
      tlsServer?.stop(true)
      if (ownDataDir) rmSync(dataDir, { recursive: true, force: true })
    },
  }
}

export type { Pull }

// ─── the stack's service ──────────────────────────────────────────────────

if (import.meta.main) {
  refuseOutsideDevelopment('fake-github')
  const args = process.argv.slice(2)
  const flag = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
  const port = Number(flag('port') ?? process.env.NEXGILE_DEV_GITHUB_PORT ?? 4110)
  const tlsPort = Number(flag('tls-port') ?? process.env.NEXGILE_DEV_GITHUB_TLS_PORT ?? 4112)
  const dataDir = resolve(flag('data-dir') ?? join(REPO_ROOT, 'infra', '.data'))
  const fixturesFile = flag('fixtures')
  const hostname = flag('host')
  const publicUrl = flag('public-url')
  const target = flag('webhook-target') ?? process.env.NEXGILE_DEV_GITHUB_WEBHOOK_TARGET ?? `http://127.0.0.1:${process.env.NEXGILE_DEV_PLATFORM_PORT ?? 4100}/api/v1/webhooks/github`
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true })
  const gh = await startFakeGitHub({
    port, tlsPort, dataDir, fixtures: fixturesFile ? loadFixtures(resolve(fixturesFile)) : undefined, webhookTarget: target,
    ...(hostname ? { hostname } : {}), ...(publicUrl ? { publicUrl } : {}),
    log: line => console.log(`[fake-github] ${line}`),
  })
  console.log(`[fake-github] API and Git on ${gh.apiUrl} (clone ${gh.webUrl}/git/<owner>/<repo>.git with x-access-token:<installation token>)`)
  console.log(gh.ghHost ? `[fake-github] gh: GH_HOST=${gh.ghHost} SSL_CERT_FILE=${gh.caFile}` : `[fake-github] no HTTPS listener for gh: ${gh.tlsError}`)
  console.log(`[fake-github] App ${gh.appSlug} (${gh.appId}, client ${gh.clientId}); webhooks to ${target}`)
  const stop = async () => { await gh.stop(); process.exit(0) }
  // The root @types/node and bun-types disagree on process.on's overloads (apps/platform-api type-checks this file).
  const signals = process as unknown as { on(event: 'SIGTERM' | 'SIGINT', listener: () => void): void }
  signals.on('SIGTERM', () => { void stop() })
  signals.on('SIGINT', () => { void stop() })
}
