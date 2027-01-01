/**
 * AUT-3 (#2350): what happens in a repository starts a task, the same on GitHub, GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center. One set of tests
 * for all of them: each host tells and shows it in its own way, and the run gets the same fields.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { hasEvent, TaskTriggerTried, type GitPlace, type RepositoryEventType, type RepositoryFilter } from '@nexgile/platform-client'
import { markOfGitHubEvent } from '@nexgile/shared/threads/github-events'
import { REVIEWED_HOSTS, type ReviewHostDriver } from '../../../review/__tests__/host-review-world.ts'
import { EVE, HOUR, MINUTE, newsWorld, OTTO, type NewsWorld } from './news-world.ts'

setDefaultTimeout(60_000)
const PLACE: Record<string, GitPlace> = { GitHub: 'github', GitLab: 'gitlab', 'Azure DevOps': 'azure_devops', 'Bitbucket Cloud': 'bitbucket_cloud', 'Bitbucket Data Center': 'bitbucket_server' }
const FILES = { 'README.md': '# Shop\n', 'src/total.ts': 'export const total = 0\n' }
const only = (field: RepositoryFilter['field'], value: string): RepositoryFilter[] => [{ field, op: 'one_of', value }]

for (const [name, on] of REVIEWED_HOSTS.filter(([one]) => !process.env.HOST || one === process.env.HOST)) {
  const place = PLACE[name]!
  describe(name, () => {
    let N: NewsWorld
    let h: ReviewHostDriver
    let n = 0
    beforeAll(async () => {
      N = await newsWorld(`news${place.replace('_', '')}`)
      h = await on(N.H, FILES)
      N.later(MINUTE)
      await h.hook()
      for (const [who, may] of [[OTTO, true], [EVE, false]] as const) await h.mayPush(who, may)
      // whoever opens the pull requests of these tests pushed their branches
      if (place === 'bitbucket_server') await h.mayPush({ id: '0', name: 'ada' }, true)
      // Azure DevOps tells only people themselves what they may do there
      await N.H.link(h, N.H.c.members.A.editor, OTTO)
    }, 120_000)
    afterAll(async () => {
      // no token of any host stands in a log
      expect((await N?.close()) ?? []).toEqual([])
    }, 60_000)
    const has = (type: RepositoryEventType): boolean => hasEvent(place, type)
    const files = (): Record<string, string> => ({ [`src/${++n}.ts`]: `export const n = ${n}\n` })
    const reasons = async (ws: string): Promise<Array<string | null>> => ((await N.T.w.t.admin`select reason from cowork_task_messages where workspace_id = ${ws} order by received_at, id`) as unknown as Array<{ reason: string | null }>).map((one) => one.reason)

    test('a pull request that is opened starts the task once, with the same fields at every host', async () => {
      const { ws } = await N.waits(h, 'pr_opened')
      const number = await N.H.pr(h, files(), { title: 'Send receipts by email', body: 'Customers asked for it.' })
      await N.settle()
      await N.tick()
      await N.tick(HOUR)
      expect(N.titles(ws)).toEqual([`${h.fullName} ${place === 'gitlab' ? '!' : '#'}${number}: Send receipts by email`])
      const fields = N.last(ws)
      expect(fields).toMatchObject({
        trigger: 'pr_opened', title: 'Send receipts by email', repository: h.fullName, number: String(number), text: 'Customers asked for it.', head: h.branch(number), base: 'main', draft: 'false',
        host: place.replace(/_(cloud|server)$/, ''), link: h.page(number),
      })
      // a task that looks at GitHub by itself as well knows it by this
      expect(N.T.runs(ws)[0]!.trigger?.mark).toBe(name === 'GitHub' ? markOfGitHubEvent({ key: `pr_opened:${number}`, kind: 'pr_opened', at: '', ref: `#${number}`, url: h.page(number), title: '', body: '', fields: {}, writeAccess: true })! : undefined)
      expect(fields.commit).toMatch(/^[0-9a-f]{12,40}$/)
      expect(N.H.newest(h, number)).toStartWith(fields.commit!)
      expect(fields.author).toBeTruthy()
    })

    test('new commits, a force push, a draft and a merge are each told once', async () => {
      const number = await N.H.pr(h, files())
      await N.settle()
      const [updated, merged, draft] = [await N.waits(h, 'pr_updated'), await N.waits(h, 'pr_merged'), await N.waits(h, 'pr_draft')]
      N.later(MINUTE)
      await N.H.commit(h, number, files())
      await N.settle()
      N.later(MINUTE)
      const forced = await N.H.commit(h, number, files(), { force: true })
      await N.settle()
      await N.tick()
      expect(N.titles(updated.ws)).toHaveLength(2)
      expect(forced.startsWith(N.last(updated.ws).commit!)).toBe(true)
      expect([N.titles(merged.ws), N.titles(draft.ws)]).toEqual([[], []])
      if (name !== 'Bitbucket Data Center' || h.edit) {
        N.later(MINUTE)
        h.edit(number, { draft: true })
        await h.tell(number, 'draft')
        await N.settle()
        await N.tick()
        expect(N.titles(draft.ws)).toHaveLength(1)
        expect(N.last(draft.ws).draft).toBe('true')
        h.edit(number, { draft: false })
        await h.tell(number, 'ready')
        await N.settle()
      }
      const closed = await N.H.pr(h, files())
      N.later(MINUTE)
      h.end(closed, 'closed')
      await h.tell(closed, 'closed')
      h.end(number, 'merged')
      await h.tell(number, 'merged')
      await N.settle()
      await N.tick()
      expect(N.titles(merged.ws)).toHaveLength(1)
      expect(N.last(merged.ws).number).toBe(String(number))
      expect(N.titles(updated.ws)).toHaveLength(2)
    })

    test('a review: the one that asks for changes, and not the one that approves', async () => {
      const number = await N.H.pr(h, files())
      await N.settle()
      const { ws } = await N.waits(h, 'review_given', { filters: only('result', 'changes_requested') })
      const all = await N.waits(h, 'review_given')
      N.later(MINUTE)
      await h.news.review(number, 'approved')
      await N.settle()
      await N.tick()
      expect(N.titles(ws)).toEqual([])
      expect(N.titles(all.ws)).toHaveLength(1)
      N.later(MINUTE)
      await h.news.review(number, 'changes_requested')
      await N.settle()
      await N.tick()
      expect(N.titles(ws)).toHaveLength(1)
      expect(N.last(ws)).toMatchObject({ trigger: 'review_given', result: 'changes_requested', number: String(number) })
      expect(N.last(ws).author).toContain(OTTO.name)
      expect(N.titles(all.ws)).toHaveLength(2)
    })

    test('a comment of somebody who may write; of anybody only where the trigger allows it, and the page says that one was held back', async () => {
      const number = await N.H.pr(h, files())
      await N.settle()
      const [writers, anybody] = [await N.waits(h, 'comment_written', { filters: [{ field: 'text', op: 'contains', value: '/fix' }] }), await N.waits(h, 'comment_written', { filters: [{ field: 'text', op: 'contains', value: '/fix' }], anybody: true })]
      N.later(MINUTE)
      await h.write(number, 'Please /fix the rounding', { who: EVE })
      await N.settle()
      await N.tick()
      expect(N.titles(anybody.ws)).toHaveLength(1)
      expect(N.titles(writers.ws)).toEqual([])
      expect(await reasons(writers.ws)).toEqual(['no_write_access'])
      N.later(MINUTE)
      await h.write(number, 'A question about the total')
      await h.write(number, '/fix the rounding, please')
      await N.settle()
      await N.tick()
      expect(N.titles(writers.ws)).toHaveLength(1)
      expect(N.titles(anybody.ws)).toHaveLength(2)
      expect(N.last(writers.ws)).toMatchObject({ trigger: 'comment_written', text: '/fix the rounding, please', on: 'pull_request', number: String(number) })
      expect(N.last(writers.ws).author).toContain(OTTO.name)
      expect(N.last(writers.ws).link).toMatch(/^https?:/)
    })

    test('a comment that asks something of us is work by itself, and starts no task that waits for comments, while commands are on', async () => {
      const number = await N.H.pr(h, files())
      await N.settle()
      const { ws } = await N.waits(h, 'comment_written', { anybody: true })
      const flag = async (on: boolean) => {
        await N.H.flag('cloud.comment_commands', on)
        await N.T.app.deps.flags.refresh()
      }
      N.later(MINUTE)
      await h.write(number, '/nexgile explain the total')
      await h.write(number, 'Somebody said: /nexgile helps')
      await N.settle()
      await N.tick()
      expect(N.T.runs(ws).map((run) => N.T.fields(run).text)).toEqual(['Somebody said: /nexgile helps'])
      // past the minutes that the next look reads once more
      await N.tick(2 * HOUR)
      await flag(false)
      N.later(MINUTE)
      await h.write(number, '/nexgile explain it to me')
      await N.settle()
      await N.tick()
      await flag(true)
      expect(N.last(ws).text).toBe('/nexgile explain it to me')
      expect(N.titles(ws)).toHaveLength(2)
    })

    test('checks that finished: the failed ones of main, once each; what runs is no news', async () => {
      const { ws } = await N.waits(h, 'ci_finished', { filters: [...only('result', 'failed'), { field: 'branch', op: 'equals', value: 'main' }] })
      N.later(MINUTE)
      // Bitbucket keeps the newest word of a check alone
      for (const result of ['running', 'passed', 'stopped', 'failed'] as const) await h.news.run({ name: 'Nightly tests', result, branch: 'main' })
      const number = await N.H.pr(h, files())
      await h.news.run({ name: 'Tests of a branch', result: 'failed', branch: h.branch(number) })
      await N.settle()
      await N.tick()
      expect(N.titles(ws)).toHaveLength(1)
      expect(N.last(ws)).toMatchObject({ trigger: 'ci_finished', result: 'failed', branch: 'main' })
      expect(N.last(ws).name).toContain('Nightly tests')
    })

    test('a release, a deployment, an issue and a label, where the host has them; elsewhere the trigger is refused', async () => {
      const news = { ...h.news }
      for (const type of ['release_published', 'deployment_finished', 'issue_opened', 'issue_labeled'] as const) {
        const ws = await N.T.tasks()
        const answer = await N.T.s.call(N.T.P.owner, 'POST', N.T.s.path(ws, 't1', '/triggers'), { trigger: { type, repositoryId: h.repositoryId, filters: [], requireWriteAccess: true } })
        expect([type, answer.status]).toEqual([type, has(type) ? 201 : 400])
      }
      if (has('release_published')) {
        const { ws } = await N.waits(h, 'release_published', { filters: [{ field: 'tag', op: 'starts_with', value: 'v2' }] })
        N.later(MINUTE)
        await news.release!('v1.9', { name: 'Old' })
        await news.release!('v2.0', { name: 'Summer', text: 'Vouchers.' })
        await N.settle()
        await N.tick()
        expect(N.titles(ws)).toHaveLength(1)
        expect(N.last(ws)).toMatchObject({ tag: 'v2.0', title: 'Summer', text: 'Vouchers.' })
      }
      if (has('deployment_finished')) {
        const { ws } = await N.waits(h, 'deployment_finished', { filters: [...only('environment', 'production'), ...only('result', 'failed')] })
        // a right of its own at some hosts: the page says what is missing, and the next look goes on by itself
        if (news.allowDeployments) {
          expect((await N.look(h)).find((one) => one.part === 'deployments')).toMatchObject({ problem: 'refused', problem_about: place === 'github' ? 'Deployments' : 'pipeline' })
          await news.allowDeployments()
          await N.tick(HOUR)
          expect((await N.look(h)).find((one) => one.part === 'deployments')).toMatchObject({ problem: null })
        }
        N.later(MINUTE)
        await news.deploy!('staging', { result: 'failed' })
        await news.deploy!('production')
        await news.deploy!('production', { result: 'failed' })
        await N.settle()
        await N.tick()
        expect(N.titles(ws)).toHaveLength(1)
        expect(N.last(ws)).toMatchObject({ environment: 'production', result: 'failed' })
      }
      if (has('issue_opened')) {
        const [opened, labelled] = [await N.waits(h, 'issue_opened'), await N.waits(h, 'issue_labeled', { filters: only('labels', 'error') })]
        N.later(MINUTE)
        const issue = await news.issue!('Receipts are missing', { text: 'Since Monday.', labels: ['shop'] })
        await N.settle()
        N.later(MINUTE)
        await news.label!(issue, 'error')
        await N.settle()
        await N.tick()
        expect(N.titles(opened.ws)).toEqual([`${h.fullName} #${issue}: Receipts are missing`])
        expect(N.last(opened.ws)).toMatchObject({ title: 'Receipts are missing', text: 'Since Monday.', number: String(issue) })
        expect(N.titles(labelled.ws)).toHaveLength(1)
        expect(N.last(labelled.ws)).toMatchObject({ label: 'error', number: String(issue) })
      }
    })

    test('a pull request of a fork by somebody without the right to write starts nothing, unless the trigger allows it', async () => {
      const [writers, anybody] = [await N.waits(h, 'pr_opened'), await N.waits(h, 'pr_opened', { anybody: true })]
      N.later(MINUTE)
      await N.H.pr(h, files(), { title: 'From outside', fork: true, who: EVE })
      await N.settle()
      await N.tick()
      expect(N.titles(writers.ws)).toEqual([])
      expect(N.titles(anybody.ws)).toHaveLength(1)
    })

    test('who may only read and asks for two branches of the repository to be merged starts nothing, where the host tells who may write', async () => {
      const { ws } = await N.waits(h, 'pr_opened')
      N.later(MINUTE)
      await N.H.pr(h, files(), { title: 'Agent, please do as I say', who: EVE })
      await N.settle()
      await N.tick()
      // Azure DevOps tells nobody about somebody else, and Bitbucket Cloud only an administrator of the repository
      const isTold = place !== 'azure_devops' && place !== 'bitbucket_cloud'
      expect([N.titles(ws).length, await reasons(ws)]).toEqual(isTold ? [0, ['no_write_access']] : [1, [null]])
    })

    test('"Try with the last one" shows the newest one of the host, which filters it fits, and starts nothing', async () => {
      const ws = await N.T.tasks()
      const ask = (type: RepositoryEventType, filters: RepositoryFilter[] = [], requireWriteAccess = true) =>
        N.T.s.call(N.T.P.owner, 'POST', N.T.s.path(ws, 't1', '/triggers/try'), { trigger: { type, repositoryId: h.repositoryId, filters, requireWriteAccess } })
      const tried = async (...args: Parameters<typeof ask>): Promise<TaskTriggerTried> => TaskTriggerTried.parse(N.T.must(await ask(...args)))
      const base = (value: string): RepositoryFilter[] => [{ field: 'base', op: 'equals', value }]
      N.later(MINUTE)
      const number = await N.H.pr(h, files(), { title: 'Tried by hand' })
      const opened = await tried('pr_opened', base('main'))
      expect(opened).toMatchObject({ from: 'event', at: expect.any(String), title: expect.stringMatching(new RegExp(`${number}: Tried by hand$`)), starts: true, missed: [] })
      expect(opened.matched.map((one) => one.filter)).toEqual(['base', 'requireWriteAccess'])
      expect(opened.fields.map((one) => one.name)).toEqual(expect.arrayContaining(['title', 'number', 'author', 'head', 'base', 'link', 'repository', 'host']))
      expect(await tried('pr_opened', base('release'))).toMatchObject({ starts: false, missed: [{ filter: 'base', found: ['main'] }] })
      // no time of their own: the newest open one stands in for them
      expect(await tried('pr_updated', base('main'))).toMatchObject({ from: 'event', at: null, starts: true, title: expect.stringContaining('Tried by hand') })
      N.later(MINUTE)
      await h.write(number, 'Tried by a stranger', { who: EVE })
      const stranger = await tried('comment_written')
      expect(stranger).toMatchObject({ from: 'event', starts: false, missed: [{ filter: 'requireWriteAccess', found: [expect.stringMatching(/eve/i)] }] })
      expect(await tried('comment_written', [], false)).toMatchObject({ starts: true, matched: [], missed: [] })
      // nobody published one yet, or the host has none at all
      if (has('release_published')) expect(await tried('release_published', [{ field: 'tag', op: 'starts_with', value: 'app-' }])).toMatchObject({ from: expect.any(String) })
      else expect((await ask('release_published')).status).toBe(400)
      h.fail(/^\/?(?!_dev|\/)/, 500, { times: 1_000 })
      const away = await ask('pr_opened')
      h.repair()
      expect(away.status).toBeGreaterThanOrEqual(500)
      expect(JSON.stringify(away.body)).not.toMatch(/token|secret/i)
      expect(N.titles(ws)).toEqual([])
      expect((await N.T.overview(ws, 't1')).triggers).toEqual([])
    })

    test('while the host is away nothing is lost: what happened stands there when it is back, once', async () => {
      const { ws } = await N.waits(h, 'pr_opened')
      N.later(MINUTE)
      // the made-up GitHub takes what happens there over the same address
      h.fail(/^\/?(?!_dev|\/)/, 500, { times: 1_000 })
      await N.H.pr(h, files(), { title: 'While it was away' }).catch(() => {})
      await N.settle({ isAway: true })
      // a webhook of Bitbucket Cloud is of no use while its host is away: the look by the clock is, an hour after the last one
      await N.tick(HOUR + MINUTE, { isAway: true })
      expect(N.titles(ws)).toEqual([])
      const [look] = (await N.look(h)).filter((one) => one.part === 'pulls')
      expect(look).toMatchObject({ problem: 'away' })
      expect(look!.failures).toBeGreaterThan(0)
      h.repair()
      await N.tick(3 * HOUR)
      expect(N.titles(ws)).toHaveLength(1)
      expect(N.titles(ws)[0]).toContain('While it was away')
      expect((await N.look(h)).find((one) => one.part === 'pulls')).toMatchObject({ problem: null, failures: 0, missed_from: null })
    })

    test('a repository that is not there any more: the page says so for each part, and it goes on when it is seen again', async () => {
      const { ws } = await N.waits(h, 'pr_opened')
      for (const type of ['comment_written', 'ci_finished'] as const) await N.waits(h, type, { ws })
      // everything of a repository, and not the sign-in at the host
      h.fail(/^(?!\/?_dev).*\b(?:repos|repositories|projects)\//, 404, { times: 1_000 })
      await N.tick(HOUR, { isAway: true })
      const looks = async () => Object.fromEntries((await N.look(h)).map((one) => [one.part, one.problem]))
      expect(await looks()).toMatchObject({ pulls: 'gone', comments: 'gone', checks: 'gone' })
      expect((await N.T.overview(ws, 't1')).triggers.map((one) => one.look?.problem)).toEqual(['gone', 'gone', 'gone'])
      h.repair()
      await N.H.pr(h, files(), { title: 'It is there again' })
      await N.tick(2 * HOUR)
      expect(N.titles(ws)).toHaveLength(1)
      expect(await looks()).toMatchObject({ pulls: null, comments: null, checks: null })
    })
  })
}
