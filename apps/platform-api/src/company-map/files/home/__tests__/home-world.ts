/**
 * An organisation whose company map has its home in a repository of the fake GitHub (USE-9): the routes, the jobs and the webhooks as in production, and a person who works in the repository with Git.
 */
import { expect } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { CompanyMapHomeAnswer, type CompanyMapHome, type CompanyMapHomeChoose } from '@nexgile/platform-client'
import { startFakeGitHub } from '../../../../../../../infra/dev/fake-github/server.ts'
import { gitPerson, type GitPerson } from '../../../../../test/helpers/git-person.ts'
import { githubConfigOf } from '../../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../../test/helpers/github-world.ts'
import { BASE, type OrgsWorld, type Person } from '../../../../../test/helpers/two-orgs.ts'
import { JobRegistry, type JobContext } from '../../../../jobs/registry.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../../../../modules/git/github/webhooks.ts'
import { createCapturingLogger } from '../../../../observability/logger.ts'
import { filesWorld, type FilesWorld } from '../../__tests__/files-world.ts'
import { MapFiles } from '../../thread.ts'
import { homeEnv, type HomeEnv } from '../env.ts'
import { HOME_DUE_JOB, HOME_JOB, registerHomeJobs } from '../jobs.ts'
import { registerHomePushes } from '../pushes.ts'

export const REPO = 'octo-org/alpha'
export const FOLDER = 'company/map'
const PERMISSIONS = { contents: 'write', metadata: 'read', pull_requests: 'write' }

/** What people write for themselves in a file stays there, and the map does not know it. The same for the order of the areas. */
export const withoutRemarks = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([path, text]) => { const plain = text.replace(/^#.*\n/gm, ''); return [path, path === 'company-map.yaml' ? plain.split('\n').sort().join('\n') : plain] }))

export type Pull = { number: number; title: string; body: string; head: string; base: string; state: string; merged: boolean }

export async function homeWorld(tag: string) {
  let w: OrgsWorld
  const forwarder = Bun.serve({
    port: 0,
    async fetch(req) {
      const headers: Record<string, string> = {}
      for (const name of ['content-type', 'x-github-event', 'x-github-delivery', 'x-hub-signature-256', 'user-agent']) headers[name] = req.headers.get(name) ?? ''
      const answer = await w.fetch(`${BASE}/api/v1/webhooks/github`, { method: 'POST', headers, body: await req.text() })
      return new Response(await answer.text(), { status: answer.status })
    },
  })
  const gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true, webhookTarget: `http://127.0.0.1:${forwarder.port}/` })
  const m: FilesWorld = await filesWorld(tag, { config: { github: githubConfigOf(gh) } })
  ;({ w } = m)
  const A = m.c.orgA.id
  const queue = createJobQueue(w.t.db)
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  const files = new MapFiles()

  const [installation, repositoryId, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date()]
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${m.owner.userId}, ${at}, ${at})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repositoryId}, ${A}, ${installation}, 'github', '50001', ${REPO}, 'main', true, ${`${gh.webUrl}/${REPO}`}, ${`${gh.webUrl}/${REPO}.git`}, ${at})`

  // as main.ts does it
  const env: HomeEnv = { ...homeEnv(w.deps, files), log: log.logger, isOn: () => true }
  const registry = new JobRegistry()
  registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, ctx) => runWebhookJob(w.deps.git, payload, ctx) })
  registerHomeJobs(registry, () => env)
  const removePushes = registerHomePushes({ bus: w.deps.git.bus, db: w.t.db, queue, now: w.deps.now, isOn: (orgId) => env.isOn(orgId) })
  const git = gitPerson(gh, REPO)
  // two pushes in the same thousandth of a second are one
  const person: GitPerson = { ...git, push: (...all) => { w.clock.now += 1_000; return git.push(...all) } }
  const claimAndRun = async (kinds: string[]): Promise<Array<Error | null>> => {
    const out: Array<Error | null> = []
    for (const job of await queue.claim('home-test', kinds, 100, 60)) {
      const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
      try {
        await registry.get(job.kind)!.handler(job.payload, ctx)
        await queue.complete(job.id, 'home-test')
        out.push(null)
      } catch (err) {
        await queue.fail(job.id, 'home-test', err)
        out.push(err as Error)
      }
    }
    return out
  }

  const world = {
    ...m, A, gh, env, files, queue, repositoryId, installation, person, log,
    home: (rest = '', orgId = A) => m.url(`/home${rest}`, orgId),
    async ask(who: Person = m.admin): Promise<CompanyMapHomeAnswer> {
      const answer = await w.call(who, 'GET', world.home())
      if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text}`)
      return CompanyMapHomeAnswer.parse(answer.body)
    },
    async shown(who?: Person): Promise<CompanyMapHome> {
      const { home } = await world.ask(who)
      if (!home) throw new Error('the map has no home')
      return home
    },
    choose(body: Partial<CompanyMapHomeChoose> = {}, who: Person = m.admin, orgId = A) {
      w.clock.now += 1_000
      return w.call(who, 'PUT', world.home('', orgId), { repositoryId, folder: FOLDER, ...body })
    },
    async chosen(body?: Partial<CompanyMapHomeChoose>): Promise<void> {
      const answer = await world.choose(body)
      expect([answer.status, answer.text.slice(0, 600)]).toEqual([200, expect.any(String)])
      await world.work()
    },
    /** What is due now, until nothing is. */
    async work(): Promise<void> {
      for (let round = 0; round < 20; round++) {
        const done = await claimAndRun([WEBHOOK_JOB, HOME_JOB])
        expect(done.filter(Boolean)).toEqual([])
        if (done.length === 0) return
      }
      throw new Error('the jobs ask for each other for ever')
    },
    /** So much later, with what is due by then. */
    async later(minutes = 3): Promise<void> {
      w.clock.now += minutes * 60_000
      await registry.get(HOME_DUE_JOB)!.handler({}, { jobId: 'due', kind: HOME_DUE_JOB, orgId: null, attempt: 1, maxAttempts: 1, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) } as JobContext)
      await world.work()
    },
    /** Somebody works in the folder of the map. */
    push: (changes: Record<string, string | Uint8Array | { link: string } | null>, options?: Parameters<GitPerson['push']>[1]) => person.push(Object.fromEntries(Object.entries(changes).map(([path, edit]) => [`${FOLDER}/${path}`, edit])), options),
    folder: (ref?: string) => person.folder(FOLDER, ref),
    pulls: () => gh.state.pullsOf(REPO).map((pull) => ({ number: pull.number, title: pull.title, body: pull.body, head: pull.head, base: pull.base, state: pull.state, merged: pull.merged }) as Pull),
    async merge(number: number, method: 'merge' | 'squash' = 'merge'): Promise<void> {
      w.clock.now += 1_000
      const answer = await fetch(`${gh.apiUrl}/_dev/pulls/${REPO}/${number}/merge`, { method: 'POST', body: JSON.stringify({ method }) })
      if (!answer.ok) throw new Error(`${answer.status} ${await answer.text()}`)
    },
    async close(number: number): Promise<void> {
      w.clock.now += 1_000
      const answer = await fetch(`${gh.apiUrl}/_dev/pulls/${REPO}/${number}/close`, { method: 'POST', body: '{}' })
      if (!answer.ok) throw new Error(`${answer.status} ${await answer.text()}`)
    },
    open: () => world.pulls().filter(({ state }) => state === 'open'),
    /** The home holds what the map says, and there is nothing to merge. */
    async inStep(): Promise<void> {
      if (!(await world.ask()).home) await world.chosen()
      for (const { number } of world.open()) await world.merge(number)
      await world.work()
      expect(withoutRemarks(world.folder())).toEqual(withoutRemarks(await world.out()))
      expect(await world.shown()).toMatchObject({ waits: 0, problem: null })
      expect(world.open()).toEqual([])
    },
    /** Somebody changes an entry on its page, and somebody else approves that. */
    async approved(key: string, more: Record<string, unknown>): Promise<void> {
      const { content, revision } = await m.entry(key)
      await m.decide(key, { decision: 'change', content: { ...content, ...more }, revision }, m.admin)
      await m.approve(key, m.owner)
    },
    /** Somebody changes the words of an entry in the repository. */
    say: (path: string, words: string, options?: Parameters<GitPerson['push']>[1]) => world.push({ [path]: world.folder(options?.branch)[path]!.replace(/^description: .*(\n .*)*$/m, `description: ${words}`) }, options),
    /** The words under `title`, in the folder of a branch. */
    said: (path: string, ref?: string): string | undefined => /^description: (.*)$/m.exec(world.folder(ref)[path] ?? '')?.[1],
    audits: async (action: string) => ((await w.t.admin`select details from audit_events where org_id = ${A} and action = ${action} order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>).map(({ details }) => details),
    async end(): Promise<void> {
      removePushes()
      files.close()
      // no token and no word of an entry is ever in a line of the log
      expect(log.lines.join('\n')).not.toMatch(/ghs_[A-Za-z0-9]{20,}|All invoices/)
      person.close()
      await w.close()
      await gh.stop()
      forwarder.stop(true)
    },
  }
  return world
}
export type HomeWorld = Awaited<ReturnType<typeof homeWorld>>
