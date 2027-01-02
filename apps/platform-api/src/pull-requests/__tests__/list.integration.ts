/** PRQ-4: the list of the open pull requests: how it is read from the Git hosts, what waits for whom, its filters, and what is asked of a host and what not. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { GitHubError, GitHubRateLimitError } from '../../modules/git/github/client.ts'
import type { AllWorkEntry, PullRequestEntry } from '@nexgile/platform-client'
import { takeWork } from '../../cowork/all-work/store.ts'
import { openedByChat } from '../chats.ts'
import { JobRegistry } from '../../jobs/registry.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { look, LOOK_JOB, registerPullRequestJobs, sweep, WORK_MS } from '../jobs.ts'
import { asked, person, pullRequestsWorld, shaOf, type PullRequestsWorld } from './pull-requests-world.ts'

let x: PullRequestsWorld
beforeAll(async () => {
  x = await pullRequestsWorld()
}, 120_000)
afterAll(() => x?.close(), 60_000)

const MINUTE = 60_000
const of = (items: PullRequestEntry[], repositoryId: string) => items.filter((i) => i.repository.id === repositoryId)
const readAll = async (query: string, who = x.P.viewer) => {
  const items: PullRequestEntry[] = []
  for (let cursor: string | null = null; ; ) {
    const page = await x.list(`${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, who)
    items.push(...page.items)
    if (!(cursor = page.nextCursor)) return items
  }
}

describe('reading the hosts', () => {
  test('nobody looked yet: the first look orders one job, says that it reads, and the next one shows what is open', async () => {
    const { id, host } = await x.repository()
    host.open({ title: 'Orders have a state', checks: [{ name: 'build', state: 'failed', url: null }], summary: { checks: 'failing', review: 'review_required' }, additions: 12, deletions: 3, files: 2 })
    host.open({ state: 'draft', title: 'Not ready' })
    host.open({ state: 'merged', title: 'Over', mergedAt: '2026-12-02T08:00:00.000Z' })
    const before = await x.list()
    expect(before.look).toMatchObject({ isReading: true, read: 0, problems: [], at: null })
    expect(of(before.items, id)).toEqual([])
    expect(await x.work()).toBe(1)
    const after = await x.list(`repositoryId=${id}`)
    expect(after.look).toMatchObject({ isReading: false, at: new Date(x.w.clock.now).toISOString() })
    expect(after.look.read).toBe(after.look.repositories)
    expect(after.items.map((i) => [i.title, i.state, i.checks, i.review, i.additions, i.deletions, i.files]).sort()).toEqual([['Not ready', 'draft', 'none', 'none', 1, 0, 1], ['Orders have a state', 'open', 'failing', 'review_required', 12, 3, 2]])
    expect(after.items[0]!.author).toEqual({ name: 'Ada', isProgram: false, isMe: false, agent: null })
    // GitHub says everything with its list
    expect(host.asked).toEqual(['list'])
    expect(await x.jobs()).toBe(0)
  })

  test('another host says less with its list: each new or changed one is asked for once, and again when it changes', async () => {
    const { id, host } = await x.repository({ provider: 'gitlab' })
    const one = host.open({ summary: { checks: 'passing', review: 'approved' }, reviewers: [asked(person('grace'), 'approved')] })
    host.open()
    await x.list()
    await x.work()
    expect(host.asked.sort()).toEqual(['list', 'one 1', 'one 2'])
    expect(of((await x.list()).items, id).find((i) => i.number === one.number)).toMatchObject({ checks: 'passing', review: 'approved' })
    host.asked.length = 0
    x.w.clock.now += 3 * MINUTE
    await x.list()
    await x.work()
    expect(host.asked).toEqual(['list'])
    host.push(1, [])
    x.w.clock.now += 3 * MINUTE
    await x.list()
    await x.work()
    expect(host.asked).toEqual(['list', 'list', 'one 1'])
    // what does not change the time at the host, a check or a vote, is found after half an hour
    host.change(2, { summary: { checks: 'none', review: 'approved' } })
    x.w.clock.now += 31 * MINUTE
    await x.list()
    await x.work()
    expect(of((await x.list()).items, id).find((i) => i.number === 2)!.review).toBe('approved')
  })

  test('checks that run are asked for again soon', async () => {
    const { id, host } = await x.repository({ provider: 'bitbucket' })
    host.open({ summary: { checks: 'pending', review: 'none' } })
    await x.list()
    await x.work()
    host.change(1, { summary: { checks: 'passing', review: 'none' } })
    x.w.clock.now += 3 * MINUTE
    await x.list()
    await x.work()
    expect(of((await x.list()).items, id)[0]!.checks).toBe('passing')
  })

  test('while the answer is new no host is asked; the button asks at once, but not twice in a moment', async () => {
    const { host } = await x.repository()
    host.open()
    await x.list()
    await x.work()
    await x.list()
    expect(await x.jobs()).toBe(0)
    const press = () => x.api.call(x.P.viewer, 'POST', x.listAt().replace('pull-requests', 'pull-requests/look'))
    x.w.clock.now += 20_000
    await press()
    await x.work()
    expect(host.asked).toEqual(['list', 'list'])
    const early = await press()
    expect([early.status, early.body.look.isReading]).toEqual([202, false])
    x.w.clock.now += 20_000
    const [a, b] = await Promise.all([0, 1].map(() => press()))
    expect([a!.status, b!.status, a!.body.look.isReading]).toEqual([202, 202, true])
    expect(await x.work()).toBe(1)
    expect(host.asked).toEqual(['list', 'list', 'list'])
  })

  test('one that is merged or closed at the host is not in the list any more, and one that is opened again is', async () => {
    const { id, host } = await x.repository()
    host.open()
    host.open()
    await x.list()
    await x.work()
    host.change(1, { state: 'merged' })
    x.w.clock.now += 61 * MINUTE
    await x.list()
    await x.work()
    expect(of((await x.list()).items, id).map((i) => i.number)).toEqual([2])
    host.change(1, { state: 'open' })
    x.w.clock.now += 61 * MINUTE
    await x.list()
    await x.work()
    expect(of((await x.list()).items, id).map((i) => i.number).sort()).toEqual([1, 2])
  })

  test('two workers at once ask each repository once, and one that died is taken over', async () => {
    const own = await Promise.all([0, 1, 2, 3, 4, 5].map(() => x.repository()))
    for (const { host } of own) host.open()
    await x.list()
    await x.jobs()
    for (const { host } of own) host.before = () => Bun.sleep(20)
    await Promise.all([look(x.env(), x.A), look(x.env(), x.A)])
    expect(own.map(({ host }) => host.asked.length)).toEqual([1, 1, 1, 1, 1, 1])
    const [first] = own
    await x.w.t.admin`update pull_request_repositories set looked_at = null, held_until = ${new Date(x.w.clock.now + 60_000)} where repository_id = ${first!.id}`
    expect((await x.list()).look.isReading).toBe(true)
    await x.jobs()
    await look(x.env(), x.A)
    expect(first!.host.asked.length).toBe(1)
    x.w.clock.now += 4 * MINUTE
    await x.list()
    await x.work()
    expect(first!.host.asked.length).toBe(2)
  })

  test('many open ones at a slow host: the work gives its place back after seconds, orders itself again, and goes on where it was until all is read', async () => {
    const { id, host } = await x.repository({ provider: 'bitbucket' })
    for (let n = 0; n < 130; n++) host.open()
    const readSoFar = () => host.asked.filter((what) => what.startsWith('one ')).length
    await x.list()
    await x.jobs()
    // the list alone takes longer than the time of one look
    host.before = (what) => Bun.sleep(what === 'list' ? WORK_MS + 200 : 1)
    const registry = new JobRegistry()
    registerPullRequestJobs(registry, () => x.env())
    const at = performance.now()
    await registry.get(LOOK_JOB)!.handler({}, { orgId: x.A, signal: new AbortController().signal } as never)
    expect(performance.now() - at).toBeLessThan(2 * WORK_MS)
    expect(await x.jobs()).toBe(1)
    // at least 40 each time, so that it comes to its end, and no one twice
    const read = [readSoFar()]
    host.before = (what) => Bun.sleep(what === 'list' ? 60 : 1)
    for (let isDone = false; !isDone && read.length < 9; read.push(readSoFar())) isDone = await look(x.env(), x.A, undefined, 50)
    expect(read.slice(0, 4)).toEqual([40, 80, 120, 130])
    expect(read.length).toBeLessThan(7)
    expect(new Set(host.asked.filter((what) => what.startsWith('one '))).size).toBe(130)
    expect((await x.list(`repositoryId=${id}`)).look.isReading).toBe(false)
    // told to stop, it reads none at all
    host.push(1, [])
    x.w.clock.now += 31 * MINUTE
    await x.list()
    await x.jobs()
    host.asked.length = 0
    host.before = null
    await look(x.env(), x.A, AbortSignal.abort())
    expect(host.asked).toEqual([])
    // the others look at their first page
    host.requests.clear()
    await x.w.t.admin`delete from pull_requests where repository_id = ${id}`
  }, 30_000)

  test('something happened while the host was read: it is read once more', async () => {
    const { id, host } = await x.repository()
    host.open()
    await x.list()
    host.before = async () => {
      host.before = null
      x.w.clock.now += 1_000
      await x.w.t.admin`update pull_request_repositories set looked_at = coalesce(looked_at, 'epoch') where repository_id = ${id}`
      await x.tell({ event: 'pull_request', action: 'opened', repositoryId: id, payload: { pull_request: { number: 2 } } })
    }
    await x.work()
    expect(host.asked).toEqual(['list', 'list'])
  })
})

describe('a host in trouble', () => {
  test('it does not answer: what was known stays with its time, the repository is named, and it is tried again later', async () => {
    const { id, host, name } = await x.repository()
    host.open({ title: 'Still here' })
    await x.list()
    await x.work()
    const then = new Date(x.w.clock.now).toISOString()
    host.trouble = () => new GitHubError('pull_requests.list', 503, 'away')
    x.w.clock.now += 61 * MINUTE
    await x.list()
    await x.work()
    const away = await x.list(`repositoryId=${id}`)
    expect(away.items.map((i) => i.title)).toEqual(['Still here'])
    expect(away.look.isReading).toBe(false)
    expect(away.look.problems.find((p) => p.repository.id === id)).toEqual({ repository: { id, name, provider: 'github' }, problem: 'away', at: then })
    // not before a minute
    await x.list()
    expect(await x.jobs()).toBe(0)
    host.trouble = null
    x.w.clock.now += 61_000
    await x.list()
    await x.work()
    expect((await x.list()).look.problems.filter((p) => p.repository.id === id)).toEqual([])
  })

  test('it limits us: it is asked when it said so, also when somebody presses the button', async () => {
    const { id, host } = await x.repository()
    host.trouble = () => new GitHubRateLimitError('pull_requests.list', 403, 'too many', x.w.clock.now + 10 * MINUTE)
    await x.list()
    await x.work()
    expect((await x.list()).look.problems.find((p) => p.repository.id === id)!.problem).toBe('limited')
    x.w.clock.now += 5 * MINUTE
    await x.api.call(x.P.viewer, 'POST', x.listAt().replace('pull-requests', 'pull-requests/look'))
    await x.work()
    expect(host.asked).toEqual(['list'])
    host.trouble = null
    x.w.clock.now += 6 * MINUTE
    await x.list()
    await x.work()
    expect(host.asked).toEqual(['list', 'list'])
  })

  test('one repository in trouble does not hold up the others', async () => {
    const [bad, good] = [await x.repository({ provider: 'gitlab' }), await x.repository({ provider: 'gitlab' })]
    bad.host.open()
    good.host.open({ title: 'Read' })
    bad.host.trouble = () => new TypeError('a mistake of ours')
    await x.list()
    await expect(x.work()).rejects.toThrow('a mistake of ours')
    expect(of((await x.list()).items, good.id).map((i) => i.title)).toEqual(['Read'])
    bad.host.trouble = null
  })
})

describe('what a host tells', () => {
  test('a new commit, a review, a check or somebody who is asked: noted, and read again by the next one who looks; nothing is asked while nobody looks', async () => {
    const { id, host } = await x.repository()
    host.open({ headRef: 'topic' })
    await x.list()
    await x.work()
    const events = [
      { event: 'pull_request', action: 'synchronize', payload: { pull_request: { number: 1 } } }, { event: 'pull_request', action: 'review_requested', payload: { pull_request: { number: 1 } } },
      { event: 'pull_request_review', action: 'submitted', payload: { pull_request: { number: 1 } } }, { event: 'check_run', action: 'completed', payload: { check_run: { pull_requests: [{ number: 1 }] } } },
      { event: 'status', payload: { branches: [{ name: 'topic' }] } }, { event: 'pull_request', action: 'opened', payload: { pull_request: { number: 9 } } },
    ]
    for (const event of events) {
      host.asked.length = 0
      x.w.clock.now += 1_000
      await x.tell({ ...event, repositoryId: id })
      expect(await x.jobs()).toBe(0)
      x.w.clock.now += 2_000
      expect((await x.list()).look.isReading).toBe(true)
      await x.work()
      expect([event.event, host.asked]).toEqual([event.event, ['list']])
    }
    host.asked.length = 0
    await x.tell({ event: 'pull_request', action: 'synchronize', repositoryId: null, payload: { pull_request: { number: 1 } } })
    await x.tell({ event: 'status', repositoryId: id, payload: { branches: [] } })
    await x.list()
    expect(await x.jobs()).toBe(0)
  })

  test('a repository that nobody looked at yet, and an organisation without the switch: nothing is written', async () => {
    const { id } = await x.repository()
    await x.tell({ event: 'pull_request', action: 'opened', repositoryId: id, payload: { pull_request: { number: 1 } } })
    expect((await x.w.t.admin`select 1 from pull_request_repositories where repository_id = ${id}`).length).toBe(0)
  })
})

describe('what waits for whom', () => {
  test('two hosts and three repositories: by the number of the account, by its name where the host gives no number, and never by the name of somebody else', async () => {
    const me = await x.member('viewer', 'waits')
    const [one, two, three] = [await x.repository(), await x.repository({ provider: 'gitlab' }), await x.repository({ provider: 'azure_devops' })]
    await x.account(me, 'github', person('olga', '71'))
    await x.account(me, 'gitlab', person('olga.lab', '72'))
    one.host.open({ title: 'A', reviewers: [asked({ id: '71', login: 'olga-was-renamed', name: 'Olga' })] })
    one.host.open({ title: 'B', reviewers: [asked({ id: '99', login: 'olga', name: 'Another Olga' })] })
    one.host.open({ title: 'C', reviewers: [asked(person('olga', '71'), 'approved')] })
    one.host.open({ title: 'D', reviewers: [{ ...asked(person('olga', '71')), isTeam: true }] })
    one.host.open({ title: 'E', author: person('olga', '71') })
    two.host.open({ title: 'F', reviewers: [asked({ id: null, login: 'Olga.Lab', name: 'Olga' }), asked(person('grace'))] })
    three.host.open({ title: 'G', reviewers: [asked({ id: 'x', login: me.email.toUpperCase(), name: 'Olga' })] })
    await x.list()
    await x.work()
    const waits = await x.list('view=waits', me)
    expect(waits.items.map((i) => i.title).sort()).toEqual(['A', 'F', 'G'])
    expect(waits.items.every((i) => i.waitsForMe)).toBe(true)
    expect(waits.counts).toMatchObject({ waits: 3, mine: 1 })
    expect((await x.list('view=mine', me)).items.map((i) => [i.title, i.author.isMe])).toEqual([['E', true]])
    expect(waits.unknownAt.map((u) => u.provider)).not.toContain('github')
    // the page says the same
    expect((await x.page(one.id, 1, me)).reviewers).toEqual([{ name: 'Olga', state: 'asked', isTeam: false, isMe: true }])
    expect((await x.page(one.id, 1, me)).waitsForMe).toBe(true)
    expect((await x.page(one.id, 2, me)).waitsForMe).toBe(false)
    expect((await x.page(three.id, 1, me)).waitsForMe).toBe(true)
    // nobody else sees them as their own, and somebody without accounts is told where
    const other = await x.list('view=waits', x.P.admin)
    expect(other.counts).toMatchObject({ waits: 0, mine: 0 })
    expect(other.unknownAt).toContainEqual({ provider: 'gitlab', baseUrl: 'https://gitlab.test' })
    expect(other.unknownAt.map((u) => u.provider)).not.toContain('azure_devops')
  })

  test('opened by an agent: for whom, with its thread; a thread that a person starts on the pull request of a colleague did not open it', async () => {
    const me = await x.member('editor', 'agent')
    const { id, host } = await x.repository()
    const workspaceId = Bun.randomUUIDv7()
    await x.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values (${workspaceId}, ${x.A}, 'Pulls', ${me.userId}, 'interactive', 'stopped', 'stopped', 'fake')`
    const thread = async (number: number, at: string, actsFor: string | null) => {
      const threadId = Bun.randomUUIDv7()
      await x.w.t.admin`
        insert into cowork_threads (id, org_id, workspace_id, repository_id, acts_for, door, door_key, title, workspace_choice, budget_usd, state, pr_url, pr_number, created_at)
        values (${threadId}, ${x.A}, ${workspaceId}, ${id}, ${actsFor}, 'app', ${threadId}, 'Do it', 'named', 5, 'working', ${`https://github.com/x/pull/${number}`}, ${number}, ${at})`
      return threadId
    }
    host.open({ title: 'By a thread', openedAt: '2026-12-05T10:00:00.000Z' })
    host.open({ title: 'Of a colleague', openedAt: '2026-12-05T10:00:00.000Z' })
    host.open({ title: 'By our App', author: { id: '5', login: 'nexgile[bot]', name: 'nexgile[bot]' }, isByProgram: true })
    host.open({ title: 'By another program', author: { id: '6', login: 'updates[bot]', name: 'updates[bot]' }, isByProgram: true })
    // GitHub's GraphQL leaves out "[bot]", and a person can have the same name
    host.open({ title: 'By our App, as GraphQL calls it', author: { id: '5', login: 'nexgile', name: 'nexgile' }, isByProgram: true })
    host.open({ title: 'By a person with its name', author: { id: '7', login: 'nexgile', name: 'nexgile' } })
    host.open({ title: 'By a thread of a workspace, in the name of a person', headRef: 'nexgile/thread-voucher-1a2b', author: person('zoe') })
    // #2305: a project can name the branches of its threads otherwise; then the workspace says whose it is
    host.open({ title: 'By a thread whose branch has the name of a company', headRef: 'feature/ABC-1-voucher', author: person('zoe') })
    host.open({ title: 'By a person, with such a name', headRef: 'feature/ABC-2-voucher', author: person('zoe') })
    await x.w.t.admin`insert into runner_watches (org_id, workspace_id, kind, repo, event) select ${x.A}, ${workspaceId}, 'own_branch', lower(full_name), 'feature/ABC-1-voucher' from repositories where id = ${id}`
    const threadId = await thread(1, '2026-12-05T09:00:00Z', me.userId)
    await thread(1, '2026-12-05T09:30:00Z', x.P.admin.userId)
    await thread(2, '2026-12-05T11:00:00Z', me.userId)
    await x.list()
    await x.work()
    const agents = await x.list(`view=agents&repositoryId=${id}`, me)
    const [{ name }] = (await x.w.t.admin`select display_name as name from users where id = ${me.userId}`) as [{ name: string }]
    expect(agents.items.map((i) => [i.title, i.author.agent]).sort()).toEqual([
      ['By a thread of a workspace, in the name of a person', { forName: 'Zoe', threadId: null }],
      ['By a thread whose branch has the name of a company', { forName: 'Zoe', threadId: null }], ['By a thread', { forName: name, threadId }],
      ['By our App, as GraphQL calls it', { forName: null, threadId: null }], ['By our App', { forName: null, threadId: null }],
    ])
    expect((await x.list(`view=mine&repositoryId=${id}`, me)).items.map((i) => i.title)).toEqual(['By a thread'])
    expect((await x.page(id, 1, me)).author.agent).toEqual({ forName: name, threadId })
    expect((await x.page(id, 2, me)).author.agent).toBeNull()
  })

  test('opened by our program for a chat in the app: whose it is, whichever is known first, also after the chat went on with something else', async () => {
    const [me, colleague] = [await x.member('editor', 'chats'), await x.member('editor', 'chats2')]
    const { id, host, name } = await x.repository({ name: 'Northwind/Chats' })
    const workspaceOf = async (who: Person, kind = 'interactive') => {
      const [workspaceId, runnerInstanceId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      await x.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values (${workspaceId}, ${x.A}, 'Chats', ${who.userId}, ${kind}, 'stopped', 'stopped', 'fake')`
      const list = Bun.randomUUIDv7()
      let n = 0
      /** The runner tells its chats: the branch on which each stands, and since when it is there. */
      return (chat: string, branch: string, startedAt: string, repository = name) => {
        const entry: AllWorkEntry = {
          kind: 'chat', id: chat, project: null, title: 'A chat', state: 'finished', isWaiting: false, isInTurn: false, ask: null, doing: null, result: null, repository, folder: null, branch,
          costUsd: 0, pullRequest: null, isClosed: false, startedAt, changedAt: startedAt,
        }
        return x.w.t.db.withOrg(x.A, (tx) => takeWork(tx, { workspaceId, runnerInstanceId }, { list, n: ++n, after: n - 1, isFirst: n === 1, isLast: true, entries: [entry], gone: [] }))
      }
    }
    const bot = { author: { id: '5', login: 'nexgile[bot]', name: 'nexgile' }, isByProgram: true, openedAt: '2026-12-05T10:00:00.000Z' }
    const [mine, theirs, job] = [await workspaceOf(me), await workspaceOf(colleague), await workspaceOf(colleague, 'code_index')]
    // the chat is known before its pull request; the repository's name in other letters is the same one
    await mine('one', 'voucher', '2026-12-05T09:00:00Z', name.toLowerCase())
    host.open({ title: 'The chat first', headRef: 'voucher', ...bot })
    // another way round
    host.open({ title: 'The pull request first', headRef: 'later', ...bot })
    // who looks at the branch afterwards did not write it, and neither did the machine that reads the code, nor a chat in another repository
    host.open({ title: 'Looked at', headRef: 'looked-at', ...bot })
    await theirs('two', 'looked-at', '2026-12-05T11:00:00Z')
    await job('three', 'looked-at', '2026-12-05T08:00:00Z')
    await mine('four', 'looked-at', '2026-12-05T08:00:00Z', 'northwind/other')
    // a person opened it in their own name from a branch on which my chat stood too
    host.open({ title: 'Of a person', headRef: 'person', author: person('zoe'), openedAt: bot.openedAt })
    await mine('five', 'person', '2026-12-05T08:00:00Z')
    await x.list()
    await x.work()
    await mine('six', 'later', '2026-12-05T09:30:00Z')
    await theirs('seven', 'later', '2026-12-05T09:00:00Z')
    // each chat goes on with something else, and the list is read again
    await mine('one', 'main', '2026-12-05T09:00:00Z')
    await mine('six', 'main', '2026-12-05T09:30:00Z')
    host.change(1, { changedAt: '2026-12-06T08:00:00.000Z' })
    x.w.clock.now += 10 * MINUTE
    await x.list()
    await x.work()

    const [{ forName }] = (await x.w.t.admin`select display_name as "forName" from users where id = ${me.userId}`) as [{ forName: string }]
    const agents = await x.list(`view=agents&repositoryId=${id}`, me)
    expect(agents.items.map((i) => [i.title, i.author.agent]).sort()).toEqual([
      ['Looked at', { forName: null, threadId: null }], ['The chat first', { forName, threadId: null }], ['The pull request first', { forName, threadId: null }],
    ])
    expect((await x.list(`view=mine&repositoryId=${id}`, me)).items.map((i) => i.title).sort()).toEqual(['The chat first', 'The pull request first'])
    expect((await x.list(`view=mine&repositoryId=${id}`, colleague)).items).toEqual([])
    expect((await x.page(id, 1, colleague)).author.agent).toEqual({ forName, threadId: null })

    // an agent opened this one in the name of the person who worked in my workspace: it is an agent's, and not mine for that
    const [{ workspaceId }] = (await x.w.t.admin`select agent_workspace_id as "workspaceId" from pull_requests where repository_id = ${id} and number = 1`) as [{ workspaceId: string }]
    host.open({ title: 'In their name', headRef: 'named', author: person('zoe'), openedAt: bot.openedAt })
    await x.w.t.db.withOrg(x.A, (tx) => openedByChat(tx, { workspaceId, repositoryId: id, number: 5, title: 'In their name', body: '', head: 'named', base: 'main', draft: false, url: 'https://github.com/northwind/chats/pull/5', nodeId: null, author: 'zoe' }, new Date(x.w.clock.now)))
    x.w.clock.now += 61 * MINUTE
    await x.list()
    await x.work()
    const named = (await x.list(`view=agents&repositoryId=${id}`, me)).items.find((i) => i.title === 'In their name')
    expect(named?.author).toEqual({ name: 'Zoe', isProgram: false, isMe: false, agent: { forName: 'Zoe', threadId: null } })
    expect((await x.page(id, 5, me)).author.agent).toEqual({ forName: 'Zoe', threadId: null })
    expect((await x.list(`view=mine&repositoryId=${id}`, me)).items.map((i) => i.title)).not.toContain('In their name')
  })
})

describe('filters, order and pages', () => {
  test('words, a number, a repository, checks and review; the counts follow the filters, and no word is a pattern', async () => {
    const { id, host, name } = await x.repository({ name: 'northwind/pay-100%_sure' })
    host.open({ title: 'Übergröße für Schuhe 👟', headRef: 'feature/sizes', summary: { checks: 'passing', review: 'approved' } })
    host.open({ title: 'Prices <b>bold</b>', author: person('zoe'), summary: { checks: 'failing', review: 'changes_requested' } })
    host.open({ title: 'A third with 2 in it', summary: { checks: 'passing', review: 'none' } })
    await x.list()
    await x.work()
    const titles = async (query: string) => (await x.list(`repositoryId=${id}&${query}`)).items.map((i) => i.title).sort()
    expect(await titles(`query=${encodeURIComponent('ÜBERgröße')}`)).toEqual(['Übergröße für Schuhe 👟'])
    expect(await titles('query=zoe')).toEqual(['Prices <b>bold</b>'])
    expect(await titles('query=feature/')).toEqual(['Übergröße für Schuhe 👟'])
    expect(await titles('query=%232')).toEqual(['Prices <b>bold</b>'])
    expect(await titles('query=2')).toEqual(['A third with 2 in it', 'Prices <b>bold</b>'])
    expect(await titles('checks=passing')).toHaveLength(2)
    expect(await titles('checks=passing&review=approved')).toEqual(['Übergröße für Schuhe 👟'])
    expect(await titles(`query=${encodeURIComponent('%')}`)).toHaveLength(3)
    expect(await titles(`query=${encodeURIComponent('100%_s')}`)).toHaveLength(3)
    expect(await titles(`query=${encodeURIComponent('1_0')}`)).toEqual([])
    const page = await x.list(`repositoryId=${id}&checks=failing`)
    expect(page.counts).toEqual({ open: 1, waits: 0, mine: 0, agents: 0 })
    expect(page.repositories.find((r) => r.id === id)).toEqual({ id, name, provider: 'github', open: 3 })
  })

  test('a thousand of them: in pages without a gap or a double, by the last change, the age and the size, and each page is there in a moment', async () => {
    const { id, host } = await x.repository({ provider: 'gitlab' })
    const more = await x.repository({ provider: 'gitlab' })
    for (let n = 0; n < 1_000; n++) {
      const to = n % 2 === 0 ? host : more.host
      to.open({ title: `Entry ${n}`, openedAt: new Date(Date.UTC(2026, 10, 1, 0, n % 700)).toISOString(), changedAt: new Date(Date.UTC(2026, 11, 1, 0, (n * 7) % 900)).toISOString(), additions: (n * 13) % 500, deletions: n % 3 }, [])
    }
    await x.list()
    await x.work()
    expect((await x.list(`repositoryId=${id}`)).counts.open).toBe(500)
    for (const [sort, value] of [['changed', (i: PullRequestEntry) => -Date.parse(i.changedAt!)], ['age', (i: PullRequestEntry) => Date.parse(i.openedAt!)], ['size', (i: PullRequestEntry) => i.additions! + i.deletions!]] as const) {
      const items = await readAll(`repositoryId=${id}&sort=${sort}`)
      expect(new Set(items.map((i) => i.number)).size).toBe(500)
      expect(items.map(value)).toEqual(items.map(value).sort((a, b) => a - b))
    }
    const times: number[] = []
    for (let n = 0; n < 12; n++) {
      const at = performance.now()
      await x.list(n % 2 ? 'query=Entry&sort=size' : '')
      times.push(performance.now() - at)
    }
    expect(times.sort((a, b) => a - b).at(-2)!).toBeLessThan(700)
  }, 60_000)

  test('more open ones than are kept: those that changed last, and those that went are not kept open for ever', async () => {
    const { id, host } = await x.repository()
    for (let n = 0; n < 510; n++) host.open({ title: `Many ${n}` }, [])
    await x.list()
    await x.work()
    expect((await x.list(`repositoryId=${id}`)).counts.open).toBe(500)
    // the last ones of the list go to the front, and one of the others is closed
    const order = [...host.requests.values()]
    host.requests.clear()
    for (const r of order.reverse()) host.requests.set(r.number, r.number === 3 ? { ...r, state: 'closed' } : r)
    host.asked.length = 0
    x.w.clock.now += 61 * MINUTE
    await x.list()
    await x.work()
    expect(host.asked).toContain('one 3')
    expect((await x.list(`repositoryId=${id}&query=${encodeURIComponent('#3')}`)).items).toEqual([])
  }, 60_000)

  test('a cursor of another order, a made-up one and wrong words are refused with the name of the field', async () => {
    const { nextCursor } = await x.list('sort=age')
    for (const [query, field] of [[`sort=size&cursor=${nextCursor}`, 'query.cursor'], ['cursor=nonsense', 'query.cursor'], ['view=all', 'query.view'], ['sort=name', 'query.sort'], ['checks=green', 'query.checks'], ['repositoryId=7', 'query.repositoryId'], ['page=2', 'query'], ['query=', 'query.query']]) {
      const res = await x.api.call(x.P.viewer, 'GET', x.listAt(query))
      expect([query, res.status, res.body.error.code]).toEqual([query, 400, 'validation_failed'])
      expect(JSON.stringify(res.body.error.details)).toContain(field!)
    }
  })
})

describe('what is kept', () => {
  test('closed ones go after 30 days, also what hangs on them; one that somebody opened since stays, and what nobody looked at goes after 90', async () => {
    const { id, host } = await x.repository()
    for (const _ of [1, 2, 3]) host.open()
    await x.list()
    await x.work()
    for (const number of [1, 2]) await x.page(id, number)
    const day = 86_400_000
    const at = (days: number) => new Date(x.w.clock.now - days * day)
    const [one] = (await x.w.t.admin`update pull_requests set state = 'merged', closed_at = ${at(31)}, read_at = ${at(31)} where repository_id = ${id} and number = 1 returning id`) as [{ id: string }]
    await x.w.t.admin`update pull_requests set state = 'merged', closed_at = ${at(31)}, read_at = ${at(2)} where repository_id = ${id} and number = 2`
    await x.w.t.admin`update pull_requests set read_at = ${at(91)} where repository_id = ${id} and number = 3`
    await sweep(x.env())
    expect((await x.w.t.admin`select number from pull_requests where repository_id = ${id} order by number`).map((r: { number: number }) => r.number)).toEqual([2])
    expect((await x.w.t.admin`select 1 from pull_request_pages where pull_request_id = ${one.id}`).length).toBe(0)
  })

  test('a repository that was taken away is not in the list, and is not read', async () => {
    const { id, host } = await x.repository()
    host.open()
    await x.list()
    await x.work()
    await x.w.t.admin`update repositories set removed_at = now() where id = ${id}`
    expect(of((await x.list()).items, id)).toEqual([])
    host.asked.length = 0
    x.w.clock.now += 61 * MINUTE
    await x.list()
    await x.work()
    expect(host.asked).toEqual([])
  })

  test('titles that no database takes', async () => {
    const { id, host } = await x.repository()
    host.open({ title: `Zero \0 and half a letter \ud83d`, headRef: 'x'.repeat(2_000), author: { id: null, login: null, name: 'N\0' } })
    host.open({ title: 'ل'.repeat(1_200), headSha: shaOf(9) })
    await x.list()
    await x.work()
    expect((await x.list(`repositoryId=${id}`)).items.map((i) => i.title.length).sort((a, b) => a - b)).toEqual([25, 1_000])
  })
})
