/**
 * The GitHub world of PLT-05's integration tests: OPS-01's fake GitHub (`startFakeGitHub`, the only fake) with the
 * test fixtures below, an in-process platform-api on a test database configured with the fake's App (orgsWorld), a
 * real worker running the Git jobs, an organisation with a member of every role, and helpers for the install flow,
 * signed webhooks and the log and table scan.
 *
 * Fixtures: installation 42 on `octo-org` (3 repositories, seen by `octo-owner`); 43 on `octo-hidden` (seen only by
 * `octo-hidden-user`, the `not_owner` case); 44 on `octo-big` (250 repositories, three pages).
 */
import { createHmac } from 'node:crypto'
import { ORG_ROLES, type OrgRole } from '@nexgile/platform-client'
import { startFakeGitHub, type FakeGitHub, type FakeGitHubFixtures } from '../../../../infra/dev/fake-github/server.ts'
import { JobRegistry } from '../../src/jobs/registry.ts'
import { startWorker, type WorkerHandle } from '../../src/jobs/worker.ts'
import { Lifecycle } from '../../src/lifecycle.ts'
import { LOST_DELIVERIES_JOB } from '../../src/modules/git/github/lost-deliveries.ts'
import { registerGitJobs, registerGitOrgHooks } from '../../src/modules/git/jobs.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { githubConfigOf } from './github.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person } from './two-orgs.ts'

export const BIG_REPOS = 250

export function testFixtures(opts: { statelessTokens?: boolean } = {}): FakeGitHubFixtures {
  const big = Array.from({ length: BIG_REPOS }, (_, i) => ({ fullName: `octo-big/repo-${String(i).padStart(3, '0')}`, id: 60_000 + i, private: i % 2 === 0, defaultBranch: 'main' }))
  return {
    app: {
      id: 100001,
      slug: 'nexgile-test',
      name: 'Nexgile Test',
      clientId: 'Iv1.nexgiletest0001',
      ownerLogin: 'octo-org',
      botUserId: 100001042,
      permissions: { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' },
      events: ['check_run', 'check_suite', 'pull_request', 'pull_request_review', 'pull_request_review_comment', 'push', 'repository', 'status'],
    },
    users: [
      { login: 'octo-owner', id: 5001, name: 'Octo Owner', email: 'owner@octo.test' },
      { login: 'octo-hidden-user', id: 5002, name: 'Hidden Person', email: 'hidden@octo.test' },
    ],
    accounts: [
      { login: 'octo-org', id: 7001, type: 'Organization' },
      { login: 'octo-hidden', id: 7002, type: 'Organization' },
      { login: 'octo-big', id: 7003, type: 'Organization' },
    ],
    installations: [
      { id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: ['octo-org/alpha', 'octo-org/beta', 'octo-org/gamma'], users: ['octo-owner'] },
      { id: 43, account: 'octo-hidden', repositorySelection: 'selected', repositories: ['octo-hidden/secret'], users: ['octo-hidden-user'] },
      { id: 44, account: 'octo-big', repositorySelection: 'all', repositories: big.map((r) => r.fullName), users: ['octo-owner'] },
    ],
    repositories: [
      { fullName: 'octo-org/alpha', id: 50_001, private: true, defaultBranch: 'main' },
      { fullName: 'octo-org/beta', id: 50_002, private: false, defaultBranch: 'main' },
      { fullName: 'octo-org/gamma', id: 50_003, private: true, defaultBranch: 'trunk' },
      { fullName: 'octo-org/delta', id: 50_004, private: true, defaultBranch: 'main' },
      { fullName: 'octo-hidden/secret', id: 50_101, private: true, defaultBranch: 'main' },
      ...big,
    ],
    ...(opts.statelessTokens ? { statelessTokens: true } : {}),
  }
}

export interface GitHubWorld {
  w: OrgsWorld
  fake: FakeGitHub
  /** The fixtures the fake answers from (`fake.state.fixtures`): changing them changes what GitHub answers. */
  fixtures: FakeGitHubFixtures
  org: OrgRef
  members: Record<OrgRole, Person>
  worker: WorkerHandle
  /** Log lines of the worker. */
  workerLines: string[]
  /** Every App JWT the service signed (for the scan). */
  jwts: Set<string>
  /** A new organisation of `owner` (a new owner by default). */
  newOrg(tag: string, owner?: Person): Promise<{ org: OrgRef; owner: Person }>
  /** The install flow as `who` for `orgId`; returns where the callback sent the browser. */
  install(who: Person, orgId: string, opts?: { installation?: number; user?: string; query?: Record<string, string> }): Promise<{ location: string; callback: string; answer: Answer }>
  /** Starts an install; returns GitHub's install URL. */
  startInstall(who: Person, orgId: string): Promise<string>
  /** A signed delivery to the webhook route. */
  webhook(event: string, payload: unknown, opts?: { deliveryId?: string; secret?: string; body?: string; headers?: Record<string, string> }): Promise<Answer & { deliveryId: string }>
  /** Waits until `check` is true (polling every 50 ms); returns the time it took, or throws after `ms`. */
  until(ms: number, check: () => Promise<boolean>, what: string): Promise<number>
  /**
   * Makes every waiting job of these kinds due now (retries are minutes away otherwise), after waiting up to 5 s for
   * running ones to record their result.
   */
  dueNow(kinds?: string[]): Promise<void>
  /** Secret values of this world that no log line, answer or database row may hold. */
  secrets(): string[]
  /** Log lines, answers and every row of every table, searched for the secrets; returns what was found where. */
  scan(): Promise<{ searched: Record<string, number>; found: string[] }>
  close(): Promise<void>
}

export function sign(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

export async function githubWorld(opts: { statelessTokens?: boolean; previousSecret?: string; fixtures?: FakeGitHubFixtures; /** Where the fake sends its webhooks (by default nowhere: a test sends its own, `webhook`). */ webhookTarget?: (request: Request) => Promise<Response>; /** Nobody asks GitHub by the clock for webhooks that got lost: the test does. */ withoutLostDeliveries?: true; /** More jobs for the worker. */ jobs?: (registry: JobRegistry, w: OrgsWorld) => void } = {}): Promise<GitHubWorld> {
  const fixtures = opts.fixtures ?? testFixtures(opts)
  const fake = await startFakeGitHub({ port: 0, fixtures, callbackUrl: `${BASE}/api/v1/git/github/callback`, lazyRepos: true, ...(opts.webhookTarget ? { webhookTarget: opts.webhookTarget } : {}) })
  const w = await orgsWorld({ config: { github: githubConfigOf(fake, { previousSecret: opts.previousSecret ?? null }) } })
  const git = w.deps.git
  const jwts = new Set<string>()
  const signer = git.signer!
  const sign0 = signer.jwt.bind(signer)
  signer.jwt = async () => {
    const jwt = await sign0()
    jwts.add(jwt)
    return jwt
  }
  const registry = new JobRegistry()
  if (opts.withoutLostDeliveries) registry.register(LOST_DELIVERIES_JOB, { samplePayload: {}, handler: async () => {} })
  registerGitJobs(registry, git)
  opts.jobs?.(registry, w)
  const removeOrgHook = registerGitOrgHooks(git)
  const { logger, lines: workerLines } = createCapturingLogger({ env: 'test', version: 'test' })
  const lifecycle = new Lifecycle()
  const worker = startWorker({ logger, lifecycle, db: w.t.db, jobs: { pollMs: 50, concurrency: 8, lockSeconds: 30 }, registry })

  const people: Person[] = []
  const signInNew = async (name: string) => {
    const p = await w.signIn(uniqueEmail(name, 'octo.test'))
    people.push(p)
    return p
  }
  const owner = await signInNew('owner')
  const org = await createOrg(w, owner, 'Octo', `octo-${Date.now().toString(36)}`)
  const members = { owner } as Record<OrgRole, Person>
  for (const role of ORG_ROLES) {
    if (role === 'owner') continue
    members[role] = await signInNew(role)
    await addMember(w, org.id, members[role], role)
  }

  const answers: string[] = []
  const answer = async (res: Response): Promise<Answer> => {
    const text = await res.text()
    answers.push(text, res.headers.get('location') ?? '')
    let body: unknown = {}
    try {
      body = text ? JSON.parse(text) : {}
    } catch {
      body = {}
    }
    return { status: res.status, body, text, headers: res.headers }
  }

  const world: GitHubWorld = {
    w,
    fake,
    // The fake's own copy: startFakeGitHub clones what it is given (WEB-04, 125a0adf), so a test that changes an
    // installation's repositories must change this one for the fake to answer with them.
    fixtures: fake.state.fixtures,
    org,
    members,
    worker,
    workerLines,
    jwts,
    async newOrg(tag, who) {
      const o = who ?? (await signInNew(`${tag}-owner`))
      return { org: await createOrg(w, o, `Octo ${tag}`, `octo-${tag}-${Date.now().toString(36)}`), owner: o }
    },
    async startInstall(who, orgId) {
      const res = await w.call(who, 'POST', `/api/v1/orgs/${orgId}/git/github/install`)
      answers.push(res.text)
      if (res.status !== 200) throw new Error(`install answered ${res.status} ${res.text}`)
      return res.body.url as string
    },
    async install(who, orgId, o = {}) {
      const url = new URL(await world.startInstall(who, orgId))
      url.searchParams.set('installation', String(o.installation ?? 42))
      url.searchParams.set('user', o.user ?? 'octo-owner')
      const page = await fetch(url, { redirect: 'manual' })
      const callback = new URL(page.headers.get('location') ?? '')
      for (const [k, v] of Object.entries(o.query ?? {})) {
        if (v === '') callback.searchParams.delete(k)
        else callback.searchParams.set(k, v)
      }
      const res = await answer(await w.fetch(callback.toString(), { headers: { cookie: who.cookie } }))
      return { location: res.headers.get('location') ?? '', callback: callback.toString(), answer: res }
    },
    async webhook(event, payload, o = {}) {
      const deliveryId = o.deliveryId ?? Bun.randomUUIDv7()
      const body = o.body ?? JSON.stringify(payload)
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        'x-github-event': event,
        'x-github-delivery': deliveryId,
        'x-hub-signature-256': sign(o.secret ?? fake.webhookSecret, body),
        'user-agent': 'GitHub-Hookshot/test',
        ...o.headers,
      }
      for (const [k, v] of Object.entries(headers)) if (v === '') delete headers[k]
      const res = await answer(await w.fetch(`${BASE}/api/v1/webhooks/github`, { method: 'POST', headers, body }))
      return { ...res, deliveryId }
    },
    async until(ms, check, what) {
      const started = Date.now()
      while (Date.now() - started < ms) {
        if (await check()) return Date.now() - started
        await Bun.sleep(50)
      }
      throw new Error(`${what}: not within ${ms} ms`)
    },
    async dueNow(kinds) {
      // A job still running records its failure after the handler did (packages/db's jobs.ts), with its own retry time
      // (10 s × 2^attempts away), which would replace the run_at set here: wait until none of these kinds runs.
      const running = async () => {
        const rows = (kinds
          ? await w.t.admin`select count(*)::int as n from jobs where status = 'running' and kind in ${w.t.admin(kinds)}`
          : await w.t.admin`select count(*)::int as n from jobs where status = 'running'`) as Array<{ n: number }>
        return rows[0]?.n ?? 0
      }
      const deadline = Date.now() + 5000
      while ((await running()) > 0 && Date.now() < deadline) await Bun.sleep(20)
      if (kinds) await w.t.admin`update jobs set run_at = now() where status in ('queued', 'failed') and kind in ${w.t.admin(kinds)}`
      else await w.t.admin`update jobs set run_at = now() where status in ('queued', 'failed')`
    },
    secrets() {
      const pemBody = fake.privateKeyPem.split('\n').filter((l) => l && !l.startsWith('-----'))
      return [
        fake.clientSecret,
        fake.webhookSecret,
        ...(opts.previousSecret ? [opts.previousSecret] : []),
        ...fake.state.installationTokens.keys(),
        ...fake.state.people.issued,
        ...jwts,
        // Any 40-character run of the private key's base64.
        ...pemBody.filter((l) => l.length >= 40).map((l) => l.slice(0, 40)),
      ].filter((s) => s.length >= 16)
    },
    async scan() {
      const secrets = world.secrets()
      const searched: Record<string, number> = {}
      const found: string[] = []
      const search = (where: string, texts: readonly string[]) => {
        searched[where] = (searched[where] ?? 0) + texts.length
        for (const t of texts) {
          for (const s of secrets) if (t.includes(s)) found.push(`${where}: ${s.slice(0, 8)}…`)
          // No installation or user token of any shape, even one this world did not see issued.
          const m = /\bgh[sur]_(?!\[REDACTED)[A-Za-z0-9_]{8}/.exec(t)
          if (m) found.push(`${where}: a token shape ${m[0].slice(0, 8)}…`)
        }
      }
      search('logs', [...w.lines, ...workerLines])
      search('answers', answers)
      const tables = (await w.t.admin`select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as Array<{ t: string }>
      for (const { t } of tables) {
        // `x.*` is the whole row; `x` alone would be the column `x` in a table that has one
        const rows = (await w.t.admin.unsafe(`select row_to_json(x.*)::text as r from "${t.replaceAll('"', '')}" x`)) as Array<{ r: string }>
        search(`table ${t}`, rows.map((r) => r.r))
      }
      return { searched, found: [...new Set(found)] }
    },
    async close() {
      await worker.stop()
      removeOrgHook()
      await fake.stop()
      await w.close()
    },
  }
  return world
}
