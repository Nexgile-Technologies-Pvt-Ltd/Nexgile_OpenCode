/**
 * The automatic review on GitHub, GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center (PRQ-3) on PostgreSQL: the same tests on each of them, from
 * the event to the comments beside the lines. Each host is a made-up one with a real Git repository, which refuses what the real one refuses and says at
 * which line a comment really stands (`host-review-world.ts`). What only GitHub has is in the other `review*.integration.ts` files.
 * Run by `bun run test:platform review-hosts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { PullRequestReviewAnswer, ReviewOverview } from '@nexgile/platform-client'
import { threadsWorld, type ThreadsWorld } from '../../../test/helpers/threads-world.ts'
import { WORK_JOB } from '../../cowork/threads/service.ts'
import { FIX_COMMAND_JOB } from '../fix-command.ts'
import { watchFixes } from '../fix.ts'
import { wordsOfHost, type HostWords } from '../hosts/words.ts'
import { reviewsIdle, runReview } from '../run.ts'
import { FIX_SHOW_JOB } from '../store.ts'
import { HostReviewWorld, REVIEWED_HOSTS, type ReviewHostDriver } from './host-review-world.ts'
import { dice, madeUpFile, type MadeUpFile } from './made-up-changes.ts'
import { fencedJson, isLook, type Said } from './review-world.ts'
import { LOOK_JOB } from '../look.ts'
import { enqueuePullRequestJob, PULL_REQUEST_JOB } from '../pull-request-job.ts'

setDefaultTimeout(60_000)

const world = new HostReviewWorld()
const ORDERS = `export interface Order {
  id: string
  price: number
  count: number
}

export function total(orders: Order[]): number {
  let sum = 0
  for (const o of orders) sum += o.price * o.count
  return sum
}

export function first(orders: Order[]): Order {
  return orders[0]!
}
`
const CHANGED = ORDERS.replace('  count: number\n', '  count: number\n  coupon?: { off: number }\n').replace('sum += o.price * o.count', 'sum += o.price * o.count - o.coupon.off')
const LINE = '  for (const o of orders) sum += o.price * o.count - o.coupon.off'
const REPAIRED = CHANGED.replace('o.coupon.off', '(o.coupon?.off ?? 0)')
const MISSING: Said = {
  file: 'src/orders.ts', line: 10, code: LINE, severity: 'must', certainty: 'sure', category: 'correctness', title: 'An order without a coupon crashes the sum',
  reason: '`coupon` may be missing, and `total` reads `off` of it.', failure: 'total([{ id: "1", price: 2, count: 1 }]) throws a TypeError.', suggestion: '  for (const o of orders) sum += o.price * o.count - (o.coupon?.off ?? 0)',
}
const FILES = { 'src/orders.ts': ORDERS, 'README.md': '# Orders\n' }

beforeAll(async () => {
  await world.start('review-hosts')
}, 120_000)
afterAll(async () => {
  // no token of any host in a line of the log
  expect(await world.close()).toEqual([])
}, 60_000)
beforeEach(() => world.clean())

/** What the card of a pull request gets, asked with an address of it. */
async function shownAt(url: string, number: number): Promise<PullRequestReviewAnswer> {
  const res = await world.w.call(world.c.members.A.viewer, 'GET', `/api/v1/orgs/${world.A}/review/pull-request?${new URLSearchParams({ url, number: String(number) })}`)
  expect([res.status, url]).toEqual([200, url])
  return res.body as PullRequestReviewAnswer
}

describe.each(REVIEWED_HOSTS)('%s', (_name, connect) => {
  let h: ReviewHostDriver
  let words: HostWords
  const rows = (n: number) => world.rows(n, h.fullName)
  const found = (n: number) => world.found(n, h.fullName)
  const settle = async () => expect(await world.settle()).toEqual([])
  /** A pull request that was reviewed. */
  const reviewed = async (files: Record<string, string | null> = { 'src/orders.ts': CHANGED }, findings: Said[] = [MISSING]) => {
    world.look = () => ({ findings })
    const n = await world.pr(h, files)
    await settle()
    return n
  }

  /** Files on the target branch, which nobody reviews. */
  const onMain = async (files: Record<string, string>) => {
    h.git.write('main', files, { parent: h.git.head('main') })
  }

  beforeAll(async () => {
    h = await connect(world, FILES)
    words = wordsOfHost(h.product)
    await world.turnOn(h.fullName)
    await h.hook()
  }, 60_000)
  beforeEach(() => h.repair())
  afterAll(() => world.leave(h))

  test('a pull request gets its comment beside the line, a summary and a check, without a click', async () => {
    world.look = () => ({ findings: [MISSING], summary: 'Orders may have a coupon now.' })
    const n = await world.pr(h, { 'src/orders.ts': CHANGED })
    await settle()
    const [row, ...more] = await rows(n)
    expect(more).toEqual([])
    expect(row).toMatchObject({ status: 'completed', reason: null, trigger: 'host', tries: 0, costUsd: 0.02, hostError: null, headSha: world.newest(h, n) })
    const [comment, ...others] = h.placed(n)
    expect(others).toEqual([])
    expect(comment).toMatchObject({ path: 'src/orders.ts', side: 'new', line: 10, text: LINE, resolved: false })
    expect(comment!.body).toContain('**Must be fixed** · sure')
    expect(comment!.body).toContain(`\`\`\`${words.suggestion({ line: 10, startLine: null, text: MISSING.suggestion! })}\n${MISSING.suggestion}\n\`\`\``)
    const [summary, ...rest] = world.summariesOf(h, n)
    expect(rest).toEqual([])
    expect(summary).toContain('Orders may have a coupon now.')
    expect(summary).toContain('**1 must be fixed**')
    expect(summary).toContain(h.pageOf(n, comment!.id))
    expect(h.check(n, world.newest(h, n))).toEqual({ state: 'bad', text: expect.stringContaining('1 must be fixed') })
    expect((await found(n)).map((f) => [f.written, f.commentId])).toEqual([['line', comment!.id]])
    // the card of the pull request knows it by its page, whichever part of it is open
    for (const page of [h.page(n), h.pageOf(n, comment!.id), `${h.page(n)}/files?w=1`]) {
      const { repositoryId, isOn, findings } = await shownAt(page, n)
      expect([page, repositoryId, isOn, findings.map((f) => [f.url, f.line, f.canTake])]).toEqual([page, h.repositoryId, true, [[h.pageOf(n, comment!.id), 10, true]]])
    }
  })

  test('the repair marks the comment as solved, closes its conversation, turns the check green, and only the new lines are read', async () => {
    const n = await reviewed({ 'src/orders.ts': CHANGED, 'src/other.ts': 'export const other = 1\n' })
    const before = world.newest(h, n)
    world.look = () => ({ findings: [], earlier: [{ id: 'E1', state: 'solved' }], summary: 'The sum asks for the coupon first.' })
    const after = await world.commit(h, n, { 'src/orders.ts': REPAIRED })
    await settle()
    const look = world.requests.filter(isLook).at(-1)!
    expect(look.prompt).toContain('An order without a coupon crashes the sum')
    expect(look.prompt).not.toContain('export const other')
    const [comment, ...others] = h.placed(n)
    expect(others).toEqual([])
    expect(comment).toMatchObject({ resolved: true })
    expect(comment!.body).toStartWith(`**Solved in ${after.slice(0, 7)}**`)
    expect(comment!.body).not.toContain('```suggestion')
    expect([h.check(n, after)!.state, h.check(n, before)!.state]).toEqual(['good', 'bad'])
    const [summary, ...rest] = world.summariesOf(h, n)
    expect(rest).toEqual([])
    expect(summary).toContain('**No mistakes found.**')
    expect(summary).toContain(`Solved in ${after.slice(0, 7)}: An order without a coupon crashes the sum.`)
    expect((await found(n)).map((f) => [f.status, f.solvedSha])).toEqual([['solved', after]])
  })

  test('three mistakes, in a renamed file, in one with Windows line endings and no last line break, and in one with a space and an umlaut in its name; a second push takes the solved ones back', async () => {
    const old = Array.from({ length: 40 }, (_, i) => `export const n${i} = ${i}`)
    await onMain({ 'src/numbers.ts': `${old.join('\n')}\n`, 'win.ini': 'a=1\r\nb=2\r\nc=3', 'src/Größe der Bestellung.ts': `${old.slice(0, 12).join('\n')}\n` })
    const moved = old.with(19, 'export const n19 = 1 / 0')
    const sized = old.slice(0, 12).toSpliced(7, 2, 'export const size = 0 / 0', 'export const width = size')
    const files = { 'src/numbers.ts': null, 'src/lib/all numbers.ts': `${moved.join('\n')}\n`, 'win.ini': 'a=1\r\nb=22\r\nc=33', 'src/Größe der Bestellung.ts': `${sized.join('\n')}\n` }
    const said = (file: string, line: number, code: string, more: Partial<Said> = {}): Said => ({ ...MISSING, file, line, code, title: `Wrong in ${file}`, suggestion: null, ...more })
    const n = await reviewed(files, [
      said('src/lib/all numbers.ts', 20, 'export const n19 = 1 / 0'),
      said('win.ini', 3, 'c=33', { severity: 'should' }),
      said('src/Größe der Bestellung.ts', 8, 'export const size = 0 / 0', { endLine: 9, severity: 'note', suggestion: 'export const size = 0' }),
    ])
    const where = () => h.placed(n).map((c) => [c.path, c.side, c.line, c.text?.replace(/\r$/, ''), c.resolved]).sort()
    // Bitbucket Data Center has no comment over several lines: it stands at the last one
    expect(where()).toEqual([
      ['src/Größe der Bestellung.ts', 'new', 9, 'export const width = size', false],
      ['src/lib/all numbers.ts', 'new', 20, 'export const n19 = 1 / 0', false],
      ['win.ini', 'new', 3, 'c=33', false],
    ])
    const range = h.placed(n).find((c) => c.path.endsWith('Bestellung.ts'))!
    expect(range.startLine).toBe(words.hasRanges ? 8 : null)
    expect(range.body.includes('```suggestion')).toBe(words.suggestion({ line: 9, startLine: 8, text: 'x' }) !== null)
    // the card offers the change to take over only where the host commits it with a press; two of them propose none
    expect((await shownAt(h.page(n), n)).findings.map((f) => [f.path, f.suggestion !== null, f.canTake]).sort()).toEqual([
      ['src/Größe der Bestellung.ts', true, range.body.includes('```suggestion')], ['src/lib/all numbers.ts', false, false], ['win.ini', false, false],
    ])
    if (!words.hasRanges) expect(range.body).toContain('lines 8 to 9')
    expect(world.summariesOf(h, n)[0]).toContain('**1 must be fixed · 1 should be fixed · 1 note**')
    const ids = h.placed(n).map((c) => c.id)
    // the first two are repaired, and four lines come above the third
    world.look = (req) => ({ findings: [], earlier: [...req.prompt.matchAll(/<untrusted_earlier_finding id="(E\d+)"([^>]*)>/g)].map((m) => ({ id: m[1]!, state: m[2]!.includes('Bestellung') ? 'open' : 'solved' })) })
    await world.commit(h, n, { 'src/lib/all numbers.ts': `${old.join('\n')}\n`, 'win.ini': 'a=1\r\nb=2\r\nc=3', 'src/Größe der Bestellung.ts': `// one\n// two\n// three\n// four\n${sized.join('\n')}\n` })
    await settle()
    expect(h.placed(n).map((c) => c.id)).toEqual(ids)
    expect(h.placed(n).map((c) => [c.path, c.resolved, c.body.startsWith('**Solved in')]).sort()).toEqual([['src/Größe der Bestellung.ts', false, false], ['src/lib/all numbers.ts', true, true], ['win.ini', true, true]])
    expect(h.check(n, world.newest(h, n))).toEqual({ state: 'good', text: expect.stringContaining('1 note') })
  })

  test('the same mistake is not written again, whether the new commit touches its line or not', async () => {
    const n = await reviewed()
    const [first] = h.placed(n)
    world.look = () => ({ findings: [{ ...MISSING, line: 12, title: 'Without a coupon the sum fails' }], earlier: [{ id: 'E1', state: 'open' }] })
    await world.commit(h, n, { 'src/orders.ts': `// Orders\n\n${CHANGED}` })
    await settle()
    expect(h.placed(n).map((c) => c.id)).toEqual([first!.id])
    expect(h.check(n, world.newest(h, n))!.text).toContain('1 must be fixed')
    expect(world.summariesOf(h, n)).toHaveLength(1)
  })

  test('a conversation that a person closed is no finding any more, and one that they open again is', async () => {
    const n = await reviewed()
    const [comment] = h.placed(n)
    h.close(n, comment!.id, true)
    await world.commit(h, n, { 'src/other.ts': 'export const other = 1\n' })
    await settle()
    expect(world.requests.filter(isLook).at(-1)!.prompt).toContain('<untrusted_closed_findings>')
    expect(h.placed(n)).toHaveLength(1)
    expect((await found(n)).map((f) => f.status)).toEqual(['closed'])
    expect(h.check(n, world.newest(h, n))!.state).toBe('good')
    h.close(n, comment!.id, false)
    world.look = () => ({ findings: [], earlier: [{ id: 'E1', state: 'open' }] })
    await world.commit(h, n, { 'src/other.ts': 'export const other = 2\n' })
    await settle()
    expect((await found(n)).map((f) => f.status)).toEqual(['open'])
    expect(h.check(n, world.newest(h, n))!.state).toBe('bad')
    expect(h.placed(n)).toHaveLength(1)
  })

  test('"not a problem" in Nexgile closes the conversation at the host, and "open again" opens it', async () => {
    const n = await reviewed()
    const [f] = await found(n)
    const { editor } = world.c.members.A
    const set = async (how: 'close' | 'reopen') => {
      const res = await world.w.call(editor, 'PATCH', `/api/v1/orgs/${world.A}/review/findings/${f!.id}`, how === 'close' ? { status: 'closed' } : { status: 'open' })
      expect([res.status, res.text.slice(0, 200)]).toEqual([200, expect.any(String)])
      await settle()
    }
    await set('close')
    expect(h.placed(n).map((c) => c.resolved)).toEqual([true])
    expect(h.check(n, world.newest(h, n))!.state).toBe('good')
    await set('reopen')
    expect(h.placed(n).map((c) => c.resolved)).toEqual([false])
    expect(h.check(n, world.newest(h, n))!.state).toBe('bad')
  })

  test('a comment that a person deleted is not written again', async () => {
    const n = await reviewed()
    h.remove(n, h.placed(n)[0]!.id)
    world.look = () => ({ findings: [], earlier: [{ id: 'E1', state: 'solved' }] })
    await world.commit(h, n, { 'src/orders.ts': REPAIRED })
    await settle()
    expect(h.placed(n)).toEqual([])
    expect((await rows(n)).map((r) => r.status)).toEqual(['completed', 'completed'])
    expect((await found(n)).map((f) => f.status)).toEqual(['solved'])
  })

  test('a force push with a renamed file: the comment stands at the new name and the right line', async () => {
    const n = await reviewed({ 'src/orders.ts': ORDERS.replace('let sum = 0', 'let sum = 0 // so far') }, [])
    world.look = () => ({ findings: [{ ...MISSING, file: 'src/sums.ts' }] })
    await world.commit(h, n, { 'src/orders.ts': null, 'src/sums.ts': CHANGED }, { force: true })
    await settle()
    expect(h.placed(n).map((c) => [c.path, c.side, c.line, c.text])).toEqual([['src/sums.ts', 'new', 10, LINE]])
  })

  test('a newer commit ends the review of the older one, and its check says so', async () => {
    world.look = () => null
    const n = await world.pr(h, { 'src/orders.ts': CHANGED })
    const old = world.newest(h, n)
    await world.settle({ idle: false })
    await world.until(() => world.requests.length === 1, 'the agent began')
    await world.settle({ idle: false })
    expect(h.check(n, old)!.state).toBe('running')
    world.look = () => ({ findings: [MISSING] })
    await world.commit(h, n, { 'src/other.ts': 'export const other = 1\n' })
    await settle()
    expect((await rows(n)).map((r) => [r.status, r.reason])).toEqual([['canceled', 'newer_commit'], ['completed', null]])
    // Azure DevOps shows the statuses of the newest iteration alone, and a policy asks for no others
    if (h.product !== 'azure_devops') expect(h.check(n, old)!.state).not.toBe('running')
    expect(h.check(n, world.newest(h, n))!.state).toBe('bad')
    expect(h.placed(n)).toHaveLength(1)
  })

  test('a draft waits until it is ready, one that becomes a draft again is left, and one that is closed in the middle gets no comment', async () => {
    world.look = () => ({ findings: [MISSING] })
    const n = await world.pr(h, { 'src/orders.ts': CHANGED }, { draft: true })
    await settle()
    expect((await rows(n)).filter((r) => r.status !== 'skipped')).toEqual([])
    expect(h.placed(n)).toEqual([])
    h.edit(n, { draft: false })
    await h.tell(n, 'ready')
    await settle()
    expect((await rows(n)).at(-1)!.status).toBe('completed')
    expect(h.placed(n)).toHaveLength(1)

    world.look = () => null
    world.requests.length = 0
    const m = await world.pr(h, { 'src/orders.ts': CHANGED })
    await world.settle({ idle: false })
    await world.until(() => world.requests.length === 1, 'the agent began')
    h.end(m, 'closed')
    await h.tell(m, 'closed')
    await settle()
    expect((await rows(m)).map((r) => [r.status, r.reason])).toEqual([['canceled', 'closed']])
    expect(h.placed(m)).toEqual([])
  })

  test('"closed" and "a draft again" that come late, when it is open again: its review goes on, and one that ended begins again', async () => {
    world.look = () => null
    const n = await world.pr(h, { 'src/orders.ts': CHANGED })
    await world.settle({ idle: false })
    await world.until(() => world.requests.length === 1, 'the agent began')
    const told = (over: 'closed' | 'draft') => enqueuePullRequestJob({ db: world.w.t.db }, world.A, { repositoryId: h.repositoryId, prNumber: n, headSha: null, deliveryId: `late-${over}`, trigger: 'host', requestedBy: null, over })
    for (const over of ['closed', 'draft'] as const) {
      await told(over)
      // the host may still answer with what was before, so it is asked once more a moment later
      expect((await world.settle({ idle: false })).map((e) => e.message)).toEqual(['the code host says that it is open'])
      world.skew += 11_000
      expect(await world.settle({ idle: false })).toEqual([])
    }
    expect((await rows(n)).map((r) => [r.status, r.reason])).toEqual([['running', null]])
    // what the host does not answer is as it told; when it is heard of again, the same commit has its review after all
    h.fail(/./, 500, { times: 50 })
    await enqueuePullRequestJob({ db: world.w.t.db }, world.A, { repositoryId: h.repositoryId, prNumber: n, headSha: null, deliveryId: 'silent', trigger: 'host', requestedBy: null, over: 'closed' })
    await world.run(PULL_REQUEST_JOB)
    h.repair()
    expect((await rows(n)).map((r) => [r.status, r.reason])).toEqual([['canceled', 'closed']])
    world.look = () => ({ findings: [MISSING] })
    await enqueuePullRequestJob({ db: world.w.t.db }, world.A, { repositoryId: h.repositoryId, prNumber: n, headSha: null, deliveryId: 'later', trigger: 'host', requestedBy: null, over: 'closed' })
    await world.settle()
    world.skew += 11_000
    await settle()
    expect((await rows(n)).map((r) => [r.status, r.reason])).toEqual([['completed', null]])
    expect(h.placed(n)).toHaveLength(1)
  })

  test('from a fork only where an admin allowed them; where the host does not give the commit to the workspace, it says so', async () => {
    const isGiven = h.product !== 'bitbucket_cloud'
    const no = await world.pr(h, { 'src/orders.ts': CHANGED }, { fork: true })
    await settle()
    expect((await rows(no)).map((r) => [r.status, r.reason, r.costUsd])).toEqual([['skipped', isGiven ? 'fork_left_out' : 'fork_unreadable', 0]])
    expect(world.requests).toEqual([])
    await world.turnOn(h.fullName, { isOn: true, forks: true })
    try {
      world.look = () => ({ findings: [MISSING] })
      const yes = await world.pr(h, { 'src/orders.ts': CHANGED }, { fork: true })
      await settle()
      expect((await rows(yes)).map((r) => [r.status, r.reason])).toEqual([isGiven ? ['completed', null] : ['skipped', 'fork_unreadable']])
      expect(h.placed(yes).map((c) => c.text)).toEqual(isGiven ? [LINE] : [])
      // the summary promises nothing that the host cannot do
      if (!isGiven) expect(h.check(yes, world.newest(h, yes))!.text).toContain('fork')
    } finally {
      await world.turnOn(h.fullName, { isOn: true, forks: false })
    }
  })

  test('another target branch, then all commits in one: the comments stand at the lines of what is there then', async () => {
    h.git.setRef('refs/heads/release', h.git.head('main'), null)
    const n = await reviewed({ 'src/orders.ts': ORDERS.replace('let sum = 0', 'let sum = 0 // so far') }, [])
    h.git.write('release', { 'src/orders.ts': `// Release\n${ORDERS}` }, { parent: h.git.head('release') })
    h.edit(n, { target: 'release' })
    world.look = () => ({ findings: [MISSING] })
    await world.commit(h, n, { 'src/orders.ts': CHANGED })
    await settle()
    expect(h.placed(n).map((c) => [c.line, c.text])).toEqual([[10, LINE]])
    world.look = () => ({ findings: [], earlier: [{ id: 'E1', state: 'open' }] })
    await world.commit(h, n, { 'src/orders.ts': CHANGED, 'src/more.ts': 'export const more = 1\n' }, { force: true })
    await settle()
    expect((await rows(n)).at(-1)).toMatchObject({ status: 'completed', headSha: world.newest(h, n) })
    expect(h.placed(n)).toHaveLength(1)
    h.end(n, 'closed')
    await h.tell(n, 'closed')
    await settle()
  })

  test('the limit of its cost: the check and the summary say so, without an amount', async () => {
    world.look = () => ({ ok: true, usage: { model: 'deepseek-chat', inputTokens: 1_000, outputTokens: 200, costUsd: 0.12 }, reply: fencedJson({ summary: 'It changes a sum.', findings: [], earlier: [] }) })
    await world.pr(h, { 'src/orders.ts': CHANGED })
    await settle()
    await world.turnOn(h.fullName, { isOn: true, limitMonthUsd: 0.1 })
    try {
      const n = await world.pr(h, { 'src/orders.ts': CHANGED })
      await settle()
      expect((await rows(n)).map((r) => [r.status, r.reason])).toEqual([['skipped', 'repository_month_limit']])
      expect(h.check(n, world.newest(h, n))!.text).toMatch(/^(Nexgile review: )?Not reviewed/)
      expect(world.summariesOf(h, n)[0]).toContain('what they may cost in one month')
      expect(world.summariesOf(h, n)[0]).not.toMatch(/US dollars|USD|\$/)
    } finally {
      await world.turnOn(h.fullName, { isOn: true, limitMonthUsd: null })
    }
  })

  test('the pace of the host is reached: the review waits as long as it says, goes on, and no question is paid twice', async () => {
    world.look = () => ({ findings: [MISSING] })
    const n = await world.pr(h, { 'src/orders.ts': CHANGED })
    // when the comments are written: the agent has answered already
    world.check = (req) => {
      h.fail(/discussions|threads|comments|graphql/, 429, { times: 1, retryAfter: 300 })
      return { findings: [...req.prompt.matchAll(/<untrusted_finding id="(F\d+)"/g)].map((m) => ({ id: m[1]!, holds: true })) }
    }
    await world.settle()
    expect((await rows(n))[0]!.status).not.toBe('completed')
    expect(h.placed(n)).toEqual([])
    const asked = world.requests.length
    for (let i = 0; i < 6 && (await rows(n))[0]!.status !== 'completed'; i++) {
      world.skew += 200_000
      world.tick()
      await world.settle()
    }
    expect((await rows(n)).map((r) => [r.status, r.costUsd])).toEqual([['completed', 0.02]])
    expect(world.requests).toHaveLength(asked)
    expect(h.placed(n)).toHaveLength(1)
    expect(world.summariesOf(h, n)).toHaveLength(1)
  })

  test('100 made-up changes with renames, moved blocks and new commits: no comment stands at a wrong line', async () => {
    const roll = dice(2317)
    const placed: string[] = []
    const wrong: unknown[] = []
    for (let round = 0; round < 5; round++) {
      const files = Array.from({ length: 10 }, (_, i) => madeUpFile(`${h.product}${round}${i}`, roll))
      await onMain(Object.fromEntries(files.map((f) => [f.before.path, f.before.text])))
      // no other file has it, nor another title begins with it
      const titleOf = (code: string) => `Look at ${code.replace(/\W+/g, ' ').trim()}`
      const saysOf = (list: Array<{ path: string; target: MadeUpFile['target'] }>): Said[] =>
        // what an agent copies is right, its number not always
        list.map(({ path, target }, i): Said => ({ ...MISSING, file: path, line: Math.max(1, target.line + [0, 0, 1, -2][i % 4]!), code: target.code, title: titleOf(target.code), suggestion: null, severity: 'note' }))
      const check = (list: Array<{ path: string; target: MadeUpFile['target'] }>, n: number) => {
        const there = h.placed(n)
        for (const { path, target } of list) {
          const title = titleOf(target.code)
          const [c, ...more] = there.filter((x) => x.body.replaceAll('\\', '').includes(`**${title}.`))
          placed.push(title)
          if (!c || more.length > 0 || c.side !== target.side || c.line !== target.line || c.text?.replace(/\r$/, '') !== target.code) wrong.push({ path, target, c: c && { ...c, body: c.body.slice(0, 80) }, more: more.length })
        }
      }
      const change: Record<string, string | null> = {}
      for (const f of files) Object.assign(change, f.before.path === f.after.path ? {} : { [f.before.path]: null }, { [f.after.path]: f.after.text })
      const first = files.map((f) => ({ path: f.after.path, target: f.target }))
      const n = await reviewed(change, saysOf(first))
      check(first, n)
      // a new commit: lines above, and one more mistake in each file
      const open = (req: { prompt: string }) => [...req.prompt.matchAll(/<untrusted_earlier_finding id="(E\d+)"/g)].map((m) => ({ id: m[1]!, state: 'open' }))
      const second = files.map((f, i) => {
        const crlf = f.after.text.includes('\r\n') ? '\r\n' : '\n'
        const lines = f.after.text.split(crlf)
        const at = roll(Math.max(1, lines.length - 1))
        const code = `  const later_${round}_${i} = ${roll(1_000_000)}`
        lines.splice(at, 0, code)
        lines.unshift(...Array.from({ length: roll(4) }, (_, k) => `// above ${round} ${i} ${k}`))
        return { path: f.after.path, text: lines.join(crlf), target: { side: 'new' as const, line: lines.indexOf(code) + 1, code } }
      })
      world.look = (req) => ({ findings: saysOf(second), earlier: open(req) })
      await world.commit(h, n, Object.fromEntries(second.map((f) => [f.path, f.text])))
      await settle()
      check(second, n)
      h.end(n, 'closed')
      await h.tell(n, 'closed')
      await settle()
    }
    expect(wrong).toEqual([])
    expect(placed).toHaveLength(100)
  }, 180_000)

  test('the same event again, ten times at once, and two copies of the service at the same review: one result', async () => {
    const other = (await import(`../run.ts?copy=${h.product}`)) as typeof import('../run.ts')
    world.look = () => ({ findings: [MISSING] })
    const n = await world.pr(h, { 'src/orders.ts': CHANGED })
    if (h.product !== 'github') await Promise.all(Array.from({ length: 10 }, () => h.tell(n, 'opened')))
    for (const kind of ['github.webhook', 'gitlab.webhook', 'azure_devops.webhook', 'bitbucket.webhook']) await world.run(kind, { places: 20 })
    await world.run('review.pull_request', { places: 20 })
    const [{ id }] = (await rows(n)) as unknown as [{ id: string }]
    await Promise.all([runReview(world.env, world.A, id), other.runReview(world.env, world.A, id), runReview(world.env, world.A, id), other.runReview(world.env, world.A, id)])
    await Promise.all([reviewsIdle(), other.reviewsIdle()])
    await settle()
    expect((await rows(n)).map((r) => [r.status, r.costUsd, r.takenOver])).toEqual([['completed', 0.02, 0]])
    expect([h.placed(n).length, world.summariesOf(h, n).length]).toEqual([1, 1])
  })

  test('a review of 20 files takes fewer than 40 calls', async () => {
    const files = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`src/calls/${i}.ts`, `export const a${i} = ${i}\nexport const b${i} = a${i} / 0\n`]))
    const findings = Object.keys(files).map((file, i): Said => ({ ...MISSING, file, line: 2, code: `export const b${i} = a${i} / 0`, title: `Division by nothing ${i}`, suggestion: null, severity: 'should' }))
    world.look = () => ({ findings: findings.slice(0, 10) })
    const n = await world.pr(h, files)
    h.asked()
    await settle()
    const calls = h.asked()
    expect((await rows(n))[0]).toMatchObject({ status: 'completed', counts: { files: 20, filesRead: 20 } })
    expect(h.placed(n)).toHaveLength(10)
    expect(calls.length).toBeLessThan(40)
  })

  test('the token of the connection reaches neither the agent nor the workspace nor the database', async () => {
    await reviewed()
    const secrets = [...world.secrets, ...world.az.secrets, ...world.bb.secrets]
    expect(secrets.length).toBeGreaterThan(h.product === 'github' ? -1 : 0)
    const given = JSON.stringify([world.requests, world.runner.calls ?? [], await world.w.t.admin`select * from pull_request_reviews`, await world.w.t.admin`select * from pull_request_review_findings`, await world.w.t.admin`select * from review_repositories`, await world.w.t.admin`select payload, last_error from jobs`, await world.w.t.admin`select * from audit_events`])
    for (const secret of secrets) expect(given).not.toContain(secret)
  })
})

// ── what only the hosts with a connection have ──────────────────────────────

const overviewOf = async (h: ReviewHostDriver) => {
  const res = await world.app.call(world.c.members.A.admin, 'GET', `/api/v1/orgs/${world.A}/review/overview`)
  expect(res.status).toBe(200)
  return (res.body as ReviewOverview).repositories.find((r) => r.fullName === h.fullName)!
}

describe.each(REVIEWED_HOSTS.slice(1))('%s without a webhook', (_name, connect) => {
  let h: ReviewHostDriver
  const rows = (n: number) => world.rows(n, h.fullName)
  const look = async () => expect(await world.lookNow()).toEqual([])

  beforeAll(async () => {
    h = await connect(world, FILES)
  }, 60_000)
  beforeEach(() => h.repair())
  afterAll(() => world.leave(h))

  test('a look every five minutes finds what is new; what was open before is left', async () => {
    const before = await world.pr(h, { 'src/orders.ts': CHANGED })
    world.tick()
    await world.turnOn(h.fullName)
    expect((await overviewOf(h)).start).toEqual({ by: 'look', heardAt: null, lookedAt: null, everyMinutes: 5 })
    await look()
    expect((await overviewOf(h)).start.lookedAt).toBeString()
    expect(await rows(before)).toEqual([])
    world.look = () => ({ findings: [MISSING] })
    const n = await world.pr(h, { 'src/orders.ts': CHANGED })
    await look()
    expect((await rows(n)).map((r) => [r.status, r.trigger])).toEqual([['completed', 'host']])
    expect(h.placed(n).map((c) => [c.line, c.text])).toEqual([[10, LINE]])
    // its own comments changed it; then nothing is new: one call for the list, and no other where the host says when a pull request changed
    await look()
    h.asked()
    await look()
    expect(h.asked()).toHaveLength(h.product === 'azure_devops' ? 3 : 1)
    expect(await rows(n)).toHaveLength(1)
    // a new commit there, and one in the pull request that was left at first
    world.look = () => ({ findings: [], earlier: [{ id: 'E1', state: 'solved' }] })
    await world.commit(h, n, { 'src/orders.ts': REPAIRED })
    await world.commit(h, before, { 'src/other.ts': 'export const other = 1\n' })
    await look()
    expect(h.placed(n).map((c) => c.resolved)).toEqual([true])
    expect((await rows(before)).map((r) => r.status)).toEqual(['completed'])
  })

  test('switched on, and a pull request a moment later: it is new, also when the host was away for the first look', async () => {
    world.look = () => ({ findings: [] })
    for (const isAway of [false, true]) {
      await world.turnOn(h.fullName, { isOn: false })
      const before = await world.pr(h, { 'src/orders.ts': CHANGED })
      world.skew += 60_000
      world.tick()
      if (isAway) h.fail(/merge_requests|pullrequests|pull-requests/, 503, { times: 20 })
      await world.turnOn(h.fullName)
      // nobody waits five minutes for the first look
      expect((await world.run(LOOK_JOB)).filter(Boolean)).toEqual([])
      expect(((await overviewOf(h)).start.lookedAt === null)).toBe(isAway)
      world.skew += 60_000
      world.tick()
      const n = await world.pr(h, { 'src/orders.ts': CHANGED })
      h.repair()
      await look()
      expect([isAway, (await rows(n)).map((r) => r.status), await rows(before)]).toEqual([isAway, ['completed'], []])
    }
  })

  test('a draft, one that is ready, one that is a draft again, and one that was closed', async () => {
    const n = await world.pr(h, { 'src/orders.ts': CHANGED }, { draft: true })
    await look()
    expect((await rows(n)).filter((r) => r.status !== 'skipped')).toEqual([])
    h.edit(n, { draft: false })
    world.look = () => null
    world.skew += 300_000
    await world.w.t.admin`insert into jobs (id, kind, payload, max_attempts, run_at) values (${Bun.randomUUIDv7()}, 'review.look_sweep', '{}'::jsonb, 1, now())`
    await world.run('review.look_sweep')
    await world.run('review.look')
    await world.settle({ idle: false })
    await world.until(() => world.requests.length === 1, 'the agent began')
    h.edit(n, { draft: true })
    await look()
    expect((await rows(n)).at(-1)).toMatchObject({ status: 'canceled', reason: 'draft' })
    world.look = () => ({ findings: [MISSING] })
    h.edit(n, { draft: false })
    await look()
    expect((await rows(n)).at(-1)).toMatchObject({ status: 'completed' })
    expect(h.placed(n)).toHaveLength(1)
    h.end(n, 'closed')
    await look()
    expect(((await world.w.t.admin`select bool_and(is_over) as "isOver" from pull_request_reviews where repository_id = ${h.repositoryId} and pr_number = ${n}`) as unknown as Array<{ isOver: boolean }>)[0]!.isOver).toBe(true)
  })

  test('the host is away for one look: the next one finds everything', async () => {
    world.look = () => ({ findings: [] })
    const n = await world.pr(h, { 'src/orders.ts': CHANGED })
    h.fail(/merge_requests|pullrequests|pull-requests/, 503, { times: 20 })
    await look()
    expect(await rows(n)).toEqual([])
    h.repair()
    await look()
    expect((await rows(n)).map((r) => r.status)).toEqual(['completed'])
  })

  test('"/nexgile fix" under a comment is found too, and answered once', async () => {
    world.look = () => ({ findings: [MISSING] })
    const n = await world.pr(h, { 'src/orders.ts': CHANGED })
    await look()
    const [comment] = h.placed(n)
    world.tick()
    h.answer(n, comment!.id, '/nexgile fix')
    await look()
    expect((await world.run('review.fix_command')).filter(Boolean)).toEqual([])
    const answers = () => h.placed(n)[0]!.answers.map((a) => a.body.split('\n')[0])
    expect(answers()).toEqual(['/nexgile fix', expect.stringContaining('Nexgile does not know who you are there')])
    await look()
    expect(await world.run('review.fix_command')).toEqual([])
    expect(answers()).toHaveLength(2)
  })

  test('as soon as a webhook tells of the repository the looks stop, after one more; when it falls silent for a day they begin again', async () => {
    world.look = () => ({ findings: [] })
    const between = await world.pr(h, { 'src/orders.ts': CHANGED })
    await h.hook()
    const n = await world.pr(h, { 'src/orders.ts': CHANGED })
    await world.settle()
    expect((await rows(n)).map((r) => r.status)).toEqual(['completed'])
    expect((await overviewOf(h)).start).toMatchObject({ by: 'webhook', heardAt: expect.any(String) })
    // the one that came before the webhook was there is not lost
    await look()
    expect((await rows(between)).map((r) => r.status)).toEqual(['completed'])
    expect(await rows(n)).toHaveLength(1)
    h.asked()
    await look()
    await look()
    expect(h.asked()).toEqual([])
    world.skew += 25 * 3_600_000
    world.tick()
    expect((await overviewOf(h)).start.by).toBe('look')
    await look()
    expect(h.asked().length).toBeGreaterThan(0)
  })
})

describe.each(REVIEWED_HOSTS.slice(1))('%s: what its token lacks', (_name, connect) => {
  let h: ReviewHostDriver
  beforeAll(async () => {
    h = await connect(world, FILES)
    await world.turnOn(h.fullName)
    await h.hook()
  }, 60_000)
  afterAll(() => world.leave(h))

  test('the page names the missing right in the words of the host, and forgets it when the token has it again', async () => {
    const expected = {
      gitlab: { read: ['api', 'status'], comment: ['api, role Developer', 'status'] },
      azure_devops: { read: ['Contribute to pull requests', 'status'], comment: ['Contribute to pull requests', 'status'] },
      bitbucket_cloud: { read: ['pullrequest', 'read'], comment: null },
      // who reads there may comment and set a build status
      bitbucket_server: { read: null, comment: null },
      github: { read: null, comment: null },
    }[h.product]
    world.look = () => ({ findings: [MISSING] })
    for (const may of ['read', 'comment'] as const) {
      h.weaken(may)
      world.requests.length = 0
      const n = await world.pr(h, { 'src/orders.ts': CHANGED })
      await world.settle()
      const { missingRight } = await overviewOf(h)
      expect([may, missingRight && [missingRight.right, missingRight.for]]).toEqual([may, expected[may]])
      const [row] = await world.rows(n, h.fullName)
      if (expected[may] === null || expected[may]![0] === 'api, role Developer') {
        // the comments are there; where only the status is refused, the page alone says it
        expect([row!.status, h.placed(n).length]).toEqual(['completed', 1])
        expect(h.check(n, world.newest(h, n)) === null).toBe(expected[may] !== null)
      } else if (row) expect([row.status, row.hostError, row.costUsd, world.requests.length]).toEqual(['failed', 'access_lost', 0, 0])
      h.weaken('all')
      const m = await world.pr(h, { 'src/orders.ts': CHANGED })
      await world.settle()
      expect((await world.rows(m, h.fullName)).map((r) => r.status)).toEqual(['completed'])
      expect((await overviewOf(h)).missingRight).toBeNull()
    }
  })
})

describe('`/nexgile fix` under a finding, told by the webhook', () => {
  let threads: ThreadsWorld
  let stop: () => void
  beforeAll(async () => {
    threads = await threadsWorld('review-hosts-t', { w: world.w, c: world.c })
    stop = watchFixes()
    await world.flag('cloud.start_outside', true)
  }, 60_000)
  afterAll(async () => {
    stop?.()
    await threads?.close()
  })
  beforeEach(() => {
    threads.starts.length = 0
    threads.flags['cloud.start_outside'] = true
  })

  test.each(REVIEWED_HOSTS.slice(1))('%s: the person whose account it is gets an agent, and one answer that follows it; who is unknown is told; who may only read starts nothing', async (_name, connect) => {
    const h = await connect(world, FILES)
    await world.turnOn(h.fullName)
    await h.hook()
    const { editor, viewer } = world.c.members.A
    const words = wordsOfHost(h.product)
    await threads.workspace(editor, [h.repositoryId])
    // asleep: there is room for three at once
    await world.w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped' where org_id = ${world.A} and state <> 'deleted'`
    const settled = async () => {
      expect(await world.settle()).toEqual([])
      for (const kind of [FIX_COMMAND_JOB, FIX_SHOW_JOB]) expect((await world.run(kind)).filter(Boolean)).toEqual([])
    }
    const linked = async (who: typeof editor | null) => {
      await world.w.t.admin`delete from person_git_accounts where org_id = ${world.A}`
      if (who) await world.w.t.admin`
        insert into person_git_accounts (org_id, id, user_id, provider, base_url, host_user_id, login, display_name, commit_email, state, linked_at, updated_at)
        select org_id, gen_random_uuid(), ${who.userId}, provider, rtrim(base_url, '/'), ${h.accountOf()}, 'octo-owner', 'Otto Owner', 'otto@octo.test', 'identity', now(), now() from (
          select c.org_id, i.provider, c.base_url from git_token_credentials c join git_installations i on i.id = c.installation_id where c.installation_id = ${h.installationId}) c`
    }
    world.look = () => ({ findings: [MISSING] })
    const n = await world.pr(h, { 'src/orders.ts': CHANGED })
    await settled()
    const comment = h.placed(n)[0]!.id
    const talk = () => h.placed(n)[0]!.answers.map((a) => a.body.split('\n')[0]!)
    const say = async (body: string) => {
      world.tick()
      await h.tellComment(n, comment, h.answer(n, comment, body))
      await settled()
    }

    // an ordinary answer is nobody's order
    await say('Is this one really wrong?')
    expect(talk()).toEqual(['Is this one really wrong?'])
    await say('/nexgile fix')
    expect(talk().at(-1)).toContain('Nexgile does not know who you are there')
    await linked(viewer)
    await say('/nexgile fix')
    expect(talk().at(-1)).toContain('Your role in this organisation of Nexgile may not start work')
    const before = talk().length
    expect((await shownAt(h.page(n), n)).findings[0]!.fix).toBeNull()

    await linked(editor)
    await say('/nexgile fix, and keep the name')
    const { id: thread } = ((await world.w.t.admin`select fix_thread_id as id from pull_request_review_findings where repository_id = ${h.repositoryId} and pr_number = ${n}`) as unknown as Array<{ id: string }>)[0]!
    const row = await threads.row(thread)
    expect([row.actsFor, row.door]).toEqual([editor.userId, 'comment'])
    expect(talk().slice(before)).toEqual(['/nexgile fix, and keep the name', 'An agent works on it.'])
    expect((await threads.jobs(WORK_JOB, thread)).filter(Boolean)).toEqual([])
    const { task } = threads.starts[0]!
    expect(task).toContain('keep the name')
    const [kind, sign] = [words.request, h.product === 'gitlab' || h.product === 'azure_devops' ? '!' : '#']
    expect(task).toContain(`Repair what the automatic review found in ${kind} ${sign}${n}. You start from the branch of that ${kind}.`)
    if (kind === 'merge request') expect(task).not.toContain('pull request')
    expect(row.fromName).toBe(`${h.fullName}${sign}${n}`)
    await threads.say(thread, { ...threads.report('finished', 'Repaired.'), pr: { url: h.page(900), number: 900, state: 'open', checks: 'pending' } as never })
    await settled()
    // the same answer goes on, in the words of the host
    expect(talk()).toHaveLength(before + 2)
    expect(talk().at(-1)).toContain('**Finished.** The repair is in')
    expect(talk().at(-1)).toContain(h.page(900))
    expect((await shownAt(h.page(n), n)).findings[0]!.fix).toMatchObject({ state: 'finished', pullRequest: { number: 900, url: h.page(900) } })
    h.end(n, 'closed')
    await h.tell(n, 'closed')
    await say('/nexgile fix')
    expect(talk().at(-1)).toContain(`This ${kind} is closed`)
    await linked(null)
    await world.leave(h)
  })
})

describe('under a public repository', () => {
  test.each(REVIEWED_HOSTS.slice(1))('%s: a stranger who writes `/nexgile fix` starts nothing and gets no answer', async (_name, connect) => {
    const h = await connect(world, FILES, { visibility: 'public' })
    await world.turnOn(h.fullName)
    await h.hook()
    world.look = () => ({ findings: [MISSING] })
    const n = await world.pr(h, { 'src/orders.ts': CHANGED })
    expect(await world.settle()).toEqual([])
    const [comment] = h.placed(n)
    await h.tellComment(n, comment!.id, h.answer(n, comment!.id, '/nexgile fix', { id: '7999', name: 'octo-stranger' }))
    expect(await world.settle()).toEqual([])
    expect((await world.run(FIX_COMMAND_JOB)).map((e) => e?.message ?? 'ran')).toEqual(['ran'])
    expect(h.placed(n)[0]!.answers.map((a) => a.body)).toEqual(['/nexgile fix'])
    await world.leave(h)
  })
})

describe('a push while the comments are written', () => {
  // the others take the commit with a comment
  const HOSTS = REVIEWED_HOSTS.filter(([name]) => name.startsWith('Bitbucket'))
  test.each(HOSTS)('%s: what stands at the older commit is taken back, and the review of the newer one writes at its lines', async (_name, connect) => {
    const h = await connect(world, FILES)
    await world.turnOn(h.fullName)
    await h.hook()
    const SECOND: Said = { ...MISSING, line: 5, code: '  coupon?: { off: number }', title: 'What a coupon takes off is not said', suggestion: null, severity: 'should' }
    world.look = () => ({ findings: [MISSING, SECOND] })
    const n = await world.pr(h, { 'src/orders.ts': CHANGED })
    const fake = h.product === 'bitbucket_cloud' ? world.bb.fake : world.bb.dataCenter
    const real = fake.handle
    let written = 0
    fake.handle = async (request) => {
      const answer = await real.call(fake, request)
      if (request.method === 'POST' && /\/comments$/.test(request.url.pathname) && new TextDecoder().decode(request.body).includes('nexgile-review:finding') && ++written === 2) {
        world.look = () => ({ findings: [{ ...MISSING, line: 12 }] })
        await world.commit(h, n, { 'src/orders.ts': `// one\n// two\n${CHANGED}` })
      }
      return answer
    }
    try {
      expect(await world.settle()).toEqual([])
    } finally {
      fake.handle = real
    }
    expect((await world.rows(n, h.fullName)).map((r) => [r.status, r.reason])).toEqual([['canceled', 'newer_commit'], ['completed', null]])
    // two were written, and none of them is left
    expect(written).toBeGreaterThanOrEqual(3)
    expect(h.placed(n).map((c) => [c.line, c.text])).toEqual([[12, LINE]])
    expect(h.check(n, world.newest(h, n))!.state).toBe('bad')
    await world.leave(h)
  })
})

test('Azure DevOps: a pull request with 200 pushes is reviewed at its newest one', async () => {
  const h = await world.onAzureDevOps(FILES)
  await world.turnOn(h.fullName)
  await h.hook()
  const n = await world.pr(h, { 'src/orders.ts': ORDERS.replace('0', '1') })
  expect(await world.settle()).toEqual([])
  // nobody looked while they came
  for (let i = 0; i < 198; i++) await h.push(n, { 'src/orders.ts': `// push ${i}\n${ORDERS}` }, {})
  world.look = () => ({ findings: [MISSING] })
  const sha = await world.commit(h, n, { 'src/orders.ts': CHANGED })
  h.asked()
  expect(await world.settle()).toEqual([])
  const calls = h.asked()
  expect(calls.length).toBeLessThan(40)
  expect(calls.filter((c) => c.includes(`/pullRequests/${n}/iterations/200/changes`)).length).toBeGreaterThan(0)
  const rows = await world.rows(n, h.fullName)
  expect(rows.at(-1)).toMatchObject({ status: 'completed', headSha: sha })
  expect(h.placed(n).map((c) => [c.line, c.text])).toEqual([[10, LINE]])
  expect(h.check(n, sha)!.state).toBe('bad')
  await world.leave(h)
})

describe('the page of a pull request', () => {
  const ask = (query: Record<string, string>) => world.w.call(world.c.members.A.viewer, 'GET', `/api/v1/orgs/${world.A}/review/pull-request?${new URLSearchParams(query)}`)

  test('tells two servers apart that have a repository of the same name, and finds a server below a path', async () => {
    const [gitlab, bitbucket] = [await world.onGitLab(FILES), await world.onBitbucketCloud(FILES)]
    const { admin } = world.w.t
    const set = (h: ReviewHostDriver, name: string, page: string) => admin`update repositories set full_name = ${name}, html_url = ${page} where id = ${h.repositoryId}`
    await set(gitlab, 'acme/same', 'https://git.acme.test/code/acme/same')
    await set(bitbucket, 'Acme/Same', 'https://bitbucket.org/Acme/Same')
    expect((await shownAt('https://git.acme.test/code/acme/same/-/merge_requests/3', 3)).repositoryId).toBe(gitlab.repositoryId)
    expect((await shownAt('https://bitbucket.org/acme/same/pull-requests/3', 3)).repositoryId).toBe(bitbucket.repositoryId)
    // one whose name only begins alike, another server, a page of the repository of nobody
    for (const url of ['https://git.acme.test/code/acme/same-too/-/merge_requests/3', 'https://git.other.test/code/acme/same/-/merge_requests/3', 'https://github.com/acme/same/pull/3'])
      expect([url, (await ask({ url, number: '3' })).status]).toEqual([url, 404])
    // another organisation finds nothing by it
    const other = await world.w.call(world.c.members.B.owner, 'GET', `/api/v1/orgs/${world.c.orgB.id}/review/pull-request?${new URLSearchParams({ url: 'https://bitbucket.org/acme/same/pull-requests/3', number: '3' })}`)
    expect(other.status).toBe(404)
  })

  test('Azure DevOps has more than one address for a repository', async () => {
    const h = await world.onAzureDevOps(FILES)
    const [org, project, repository] = h.fullName.split('/').map(encodeURIComponent) as [string, string, string]
    const at = async (...urls: string[]) => {
      for (const url of urls) expect([url, (await shownAt(url, 3)).repositoryId]).toEqual([url, h.repositoryId])
    }
    await at(h.page(3), `https://dev.azure.com/${org}/${project}/_git/${repository}/pullrequest/3?_a=files`, `https://${org}.visualstudio.com/${project}/_git/${repository}/pullrequest/3`)
  })

  test('GitHub is one server, which a workspace may know under another name', async () => {
    const h = await world.onGitHub(FILES)
    for (const url of [h.page(3), `https://host.docker.internal:4112/${h.fullName}/pull/3`, `https://github.com/${h.fullName.toUpperCase()}/pull/3/files`]) expect([url, (await shownAt(url, 3)).repositoryId]).toEqual([url, h.repositoryId])
    expect((await ask({ url: `https://github.com/${h.fullName}-too/pull/3`, number: '3' })).status).toBe(404)
  })

  test('is told which way of three to name the repository, and takes only one of them', async () => {
    const id = Bun.randomUUIDv7()
    const url = 'https://github.com/acme/shop/pull/3'
    for (const query of [{ number: '3' }, { number: '3', url, repositoryId: id }, { number: '3', url, repository: 'acme/shop' }, { number: '3', url: `https://github.com/${'x'.repeat(5_000)}` }] as Array<Record<string, string>>) {
      const res = await ask(query)
      expect([Object.keys(query).join(), res.status, res.body.error?.code]).toEqual([Object.keys(query).join(), 400, 'validation_failed'])
    }
    expect((await ask({ number: '3', url: 'javascript:alert(1)' })).status).toBe(404)
  })
})
