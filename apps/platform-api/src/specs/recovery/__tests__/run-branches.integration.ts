/**
 * WHL-3 on PostgreSQL: up to six branches of a tree write at the same time (docs/specs/recovery-runs.md, "Branches"), with scripted agents and a
 * clock of its own (`test/helpers/branch-world.ts`).
 *
 * - From one approval to the end without a word of a person: six at once in one repository, in less than half the time of one after the other.
 * - No page is lost or written twice when the service is killed at twenty random places, and every link leads to a page.
 * - Money: a budget of half of what it needs, a limit of a day, a branch with a limit of its own.
 * - One branch is stopped, gets another limit and starts again, while the others write.
 * - The plan of the organisation, a model that does not answer for ten minutes, a person who writes a page by hand meanwhile, a push.
 * - Who reads the drafts, and where nobody sees them before somebody takes them over.
 * - A page of another branch: refused, whoever asks for it.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { RECOVERY_LIMITS, type PagesToTake, type PageToTakeText, type RecoveryArea, type RecoveryReport } from '@nexgile/platform-client'
import { branchWorld, writesAll, type BranchScript, type BranchTurn, type BranchWorld, type Called, type Ids } from '../../../../test/helpers/branch-world.ts'
import { allTitles, families, type MadeFeature } from '../../../../test/helpers/tree-run.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { assignPlan } from '../../../modules/usage/plans.ts'
import { DEPTH_START_JOB } from '../../depth/check-queue.ts'
import { checksOfRun } from '../../depth/check-store.ts'
import { createProjectDoc } from '../../project-docs.ts'
import type { SpecsActivityEntry } from '../../activity.ts'
import { putMember } from '../../store.ts'
import { onSystemClosed } from '../reading.ts'

setDefaultTimeout(240_000)

let b: BranchWorld
beforeAll(async () => void (b = await branchWorld('whl3')), 120_000)
afterAll(() => b?.close(), 60_000)
beforeEach(() => b.fresh())

const MINUTE = 60_000
const sum = (list: readonly number[]) => Math.round(list.reduce((a, c) => a + c, 0) * 1e6) / 1e6
const started = async (features: readonly MadeFeature[], budgetUsd?: number): Promise<Ids> => {
  const ids = await b.withTree(features, budgetUsd)
  b.ok(await b.approve(ids))
  return ids
}
const areaOf = async (ids: Ids, name: string): Promise<RecoveryArea> => (await b.areas(ids)).find((a) => a.name === name)!
const change = (ids: Ids, area: RecoveryArea, body: Record<string, unknown>, who = b.people.editor) => b.call(who, 'specs.recovery.updateArea', { ...ids, areaId: area.id }, { version: area.version, ...body })
/** The answers of the branches. The designs of their features come after them, each branch's in answers of its own (DGN-3). */
const ofBranches = () => b.turns.filter((t) => t.kind === 'branch')
const minutesOf = async (ids: Ids): Promise<number> => {
  const list = await b.jobs(ids)
  return (Math.max(...list.map((j) => j.finishedAt!.getTime())) - Math.min(...list.map((j) => j.startedAt.getTime()))) / MINUTE
}

/** Every feature has its page and its design, each once, and every link between them leads to a page of the run. */
async function isWhole(ids: Ids, features: readonly MadeFeature[]): Promise<void> {
  const documents = await b.documents(ids)
  const titles = allTitles(features)
  expect(documents.filter((d) => d.kind === 'feature').map((d) => d.title).sort()).toEqual([...titles].sort())
  expect(documents.filter((d) => d.kind === 'system_design').map((d) => d.title).sort()).toEqual(titles.map((t) => `${t} design`).sort())
  expect(new Set(documents.map((d) => d.name)).size).toBe(documents.length)
  linksLead(documents)
}
function linksLead(documents: Awaited<ReturnType<BranchWorld['documents']>>): void {
  const there = new Set(documents.map((d) => `${d.kind === 'feature' ? 'features' : 'design'}/${d.name}`))
  for (const d of documents) {
    expect(d.markdown).not.toContain('[[')
    for (const [, kind, name] of d.markdown.matchAll(/\]\(https?:\/\/[^/)]+\/o\/[^/)]+\/specs\/[^/)]+\/(features|design)\/([^)#?]+)/g)) expect([d.title, there.has(`${kind}/${name}`), name]).toEqual([d.title, true, name])
  }
}
/** A page that has to be accepted; what the tool says when it was not ends the answer, and is among the problems. */
function taken(made: Called): void {
  if (made.isError) throw new Error(made.content?.[0]?.text)
}
/** The pages that were accepted, each as often as it was. */
const timesAccepted = () => Object.values(Object.groupBy(b.accepted, (p) => `${p.kind} ${p.title}`)).map((l) => l!.length)

describe('six branches at the same time (WHL-3)', () => {
  test('a product of six families is written from one approval to the end by six agents in one repository, in less than half the time of one after the other', async () => {
    const features = families(6, 4)
    const run = async (atOnce: number) => {
      await b.w.t.admin`insert into org_agent_limits (org_id, jobs_at_once) values (${b.A}, ${atOnce}) on conflict (org_id) do update set jobs_at_once = excluded.jobs_at_once`
      b.turns.length = b.accepted.length = 0
      const ids = await started(features)
      let most = 0
      await b.go(ids, { until: async () => ((most = Math.max(most, b.working().length)), (await b.run(ids)).state !== 'running') })
      expect(b.problems).toEqual([])
      expect(await b.run(ids)).toMatchObject({ state: 'done', pause: null, areas: { waiting: 0, running: 0, done: 6, failed: 0 } })
      await isWhole(ids, features)
      return { ids, most, minutes: await minutesOf(ids) }
    }
    const [one, six] = [await run(1), await run(6)]
    expect([one.most, six.most]).toEqual([1, 6])
    expect(six.minutes).toBeLessThan(one.minutes / 2)
    // nobody said a word: each answer is one that the run asked for, all in one repository
    expect(new Set(ofBranches().map((t) => t.req.reads?.repository))).toEqual(new Set([b.repository]))
    expect(timesAccepted().every((n) => n === 1)).toBe(true)
    // an answer has 15 minutes, a branch of five pages needs 15: the next one goes on where it ended, in the same chat
    const list = await b.jobs(six.ids)
    expect(list.filter((j) => j.page === null).length).toBeGreaterThan(6)
    expect(list.filter((j) => j.error === 'timeout').every((j) => j.goesOn)).toBe(true)
    for (const [, own] of Map.groupBy(ofBranches(), (t) => t.features[0])) expect(new Set(own.map((t) => t.req.chatId)).size).toBe(1)
    // and the page of the run counts it for each branch
    for (const a of (await b.areas(six.ids)).filter((o) => !o.page)) {
      const own = list.filter((j) => j.area === a.name && j.page === null)
      expect(a).toMatchObject({ state: 'done', documents: 5, costUsd: sum(own.map((j) => j.cost)), branch: { features: 5, pages: { all: 5, written: 5 }, now: null, maxCostUsd: null } })
      expect(a.branch!.workedMs).toBe(sum(own.map((j) => j.finishedAt!.getTime() - j.startedAt.getTime())))
    }
  })

  test('DGN-3: a feature with 15 parts: each has a design of its own, and the whole hears of its parts, and a part of its whole', async () => {
    const features = families(1, 15)
    const ids = await started(features)
    await b.go(ids)
    expect(b.problems).toEqual([])
    await isWhole(ids, features)
    const [whole, ...parts] = allTitles(features)
    const said = new Map<string, string>()
    for (const t of b.turns.filter((x) => x.kind === 'designs'))
      for (const own of t.req.prompt.split(/^(?=#### Feature \d+$)/m).slice(1)) said.set(/<untrusted_title>\n(.+)\n/.exec(own)![1]!, /<untrusted_tree>\n([\s\S]*?)\n<\/untrusted_tree>/.exec(own)?.[1] ?? '')
    expect([...said.keys()].toSorted()).toEqual([whole!, ...parts].toSorted())
    expect([...said.get(whole!)!.matchAll(/^- a part of it: \[(.+)\]\(\S+\)$/gm)].map((m) => m[1]).toSorted()).toEqual(parts.toSorted())
    for (const part of parts) expect(said.get(part)).toMatch(new RegExp(`^- above it: \\[${whole}\\]\\(\\S+\\)$`))
  })

  test('one feature', async () => {
    const ids = await started([{ code: 'ONLY' }])
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 1 } })
    await isWhole(ids, [{ code: 'ONLY' }])
  })

  test('a page on which no rule holds for several requirements has no empty heading Rules that somebody would have to look at (WLK-2)', async () => {
    const writes = writesAll()
    b.agent.script = async (t) => {
      if (t.kind === 'designs') return writes(t)
      for (const p of t.left) taken(await t.propose({ title: p.title, type: p.kind, markdown: '## Overview\n\nWhat it does.\n' }))
      t.end()
    }
    const ids = await started(families(2, 1))
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect((await b.documents(ids)).filter((d) => d.kind === 'feature').map((d) => d.markdown.match(/^## .*/gm))).toEqual(Array(4).fill(['## Overview', '## Requirements', '## Not part of this']))
  })

  test('sixty features: never more than six at once, each branch waits for its turn, and what works now is said', async () => {
    const features = families(12, 4)
    b.agent.script = writesAll({ minutes: 1, costUsd: 0.05 })
    const ids = await started(features)
    let most = 0
    const seen = new Set<string>()
    await b.go(ids, {
      until: async () => {
        most = Math.max(most, b.working().length)
        const { state, areas } = await b.run(ids)
        if (state === 'running' && areas.running > 0 && seen.size < 40) {
          for (const a of await b.areas(ids)) {
            if (a.state !== 'running' || !a.branch) continue
            // what stands on its card is the page that its agent writes now
            const turn = b.working().find((t) => t.features[0] === a.name)
            const next = turn?.left.find((p) => !b.accepted.some((x) => x.title === p.title && x.kind === p.kind))
            if (next) expect([a.branch.now?.title, a.branch.now?.kind]).toEqual([next.title, next.kind])
            seen.add(`${a.name} ${a.branch.pages.written}`)
          }
        }
        return state !== 'running'
      },
    })
    expect(b.problems).toEqual([])
    expect(most).toBe(RECOVERY_LIMITS.branchesAtOnce)
    expect(seen.size).toBeGreaterThan(20)
    await isWhole(ids, features)
  })

  test('four hundred features: every page is there once, and a call of an agent does not take longer because of the others', async () => {
    const features = families(80, 4)
    b.agent.script = async (t) => {
      // all pages of the answer at the same moment, so that the test is over in a minute
      await t.work(1, 0.05)
      for (const pages of Object.values(Object.groupBy(t.left, (p) => p.kind))) for (const p of pages!) taken(await t.propose({ title: p.title, type: p.kind, markdown: `## Overview\n\nIt works with [[${t.others[0]}]].\n` }))
      t.end()
    }
    const ids = await started(features)
    const times: number[] = []
    await b.go(ids, { until: async () => {
      const at = performance.now()
      const { state } = await b.run(ids)
      times.push(performance.now() - at)
      return state !== 'running'
    } })
    expect(b.problems).toEqual([])
    expect((await b.documents(ids)).length).toBe(800)
    await isWhole(ids, features)
    console.log('the page of the run, slowest', Math.max(...times))
  })

  test('the service is killed at twenty random places: no finished page is lost, none is written twice, and none is paid for twice', async () => {
    const features = families(4, 2)
    // a line of numbers that is the same in every run of this test
    let seed = 20261230
    const random = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31), seed / 2 ** 31)
    for (let round = 0; round < 20; round++) {
      await b.fresh()
      b.agent.script = writesAll({ minutes: 2 + Math.floor(random() * 3), costUsd: 0.1, steps: 2 })
      const ids = await started(features)
      const before = new Set<string>()
      for (let k = 0, kills = 1 + Math.floor(random() * 3); k < kills; k++) {
        // also right after it kept the answers that it was to start
        if (random() < 0.3) b.service.diesAtStart = true
        await b.go(ids, { minutes: 1 + random() * 25, until: async () => b.service.diesAtStart && b.lostStarts.length > 0 })
        if (random() < 0.5) {
          // in the middle of a call: the page is kept, or it is not, and its agent never hears which
          for (const t of b.working()) void t.propose({ title: t.left[Math.floor(random() * t.left.length)]?.title ?? t.features[0]!, markdown: '## Overview\n\nBegun.\n' }).catch(() => undefined)
          await Bun.sleep(random() * 60)
        }
        b.kill()
        b.service.diesAtStart = false
        for (const d of await b.documents(ids)) before.add(`${d.name} ${d.messageId}`)
      }
      await b.go(ids)
      expect([round, b.problems]).toEqual([round, []])
      expect([round, (await b.run(ids)).state]).toEqual([round, 'done'])
      await isWhole(ids, features)
      // what was there when it was killed is there still, as its answer wrote it
      const after = new Set((await b.documents(ids)).map((d) => `${d.name} ${d.messageId}`))
      expect([round, [...before].filter((d) => !after.has(d))]).toEqual([round, []])
      // a page that its own answer corrected counts once, and no other answer wrote it
      for (const [page, list] of Map.groupBy(b.accepted, (p) => `${p.kind} ${p.title}`)) expect([round, page, new Set(list.map((p) => p.messageId)).size]).toEqual([round, page, 1])
      const list = await b.jobs(ids)
      expect((await b.run(ids)).spentUsd).toBe(sum(list.map((j) => j.cost)))
      expect(list.filter((j) => j.state === 'running')).toEqual([])
    }
  })
})

describe('the money of six branches (WHL-3)', () => {
  test('a budget of half of what it needs: it pauses before it is spent, over it by less than three percent, and goes on with more', async () => {
    const features = families(6, 4)
    // 60 pages for 0.20 each; a step of the model costs 0.05, and an answer ends after the step that passed its limit
    b.agent.script = writesAll({ minutes: 2, costUsd: 0.2, steps: 4 })
    const ids = await started(features, 6)
    await b.go(ids)
    const half = await b.run(ids)
    expect(b.problems).toEqual([])
    expect(half).toMatchObject({ state: 'paused', pause: 'budget' })
    expect(half.spentUsd).toBeLessThan(6 * 1.03)
    // it did not stop long before either
    expect(half.spentUsd).toBeGreaterThan(6 * 0.9)
    const kept = await b.documents(ids)
    expect(kept.length).toBeGreaterThan(20)
    expect(kept.every((d) => d.markdown.length > 0)).toBe(true)

    // WLK-2: what is left is too little for the next part, so it is not begun, and nobody is told once more
    const least = half.leastBudgetUsd!
    expect(least).toBeGreaterThan(half.budgetUsd!)
    expect(least).toBeLessThan(half.budgetUsd! + 0.5)
    const told = async () => ((await b.w.t.admin`select count(*)::int as n from notifications where payload->>'runId' = ${ids.runId}`) as unknown as Array<{ n: number }>)[0]!.n
    const messages = await told()
    for (const budgetUsd of [half.budgetUsd!, least - 0.01]) {
      b.ok(await b.call(b.people.editor, 'specs.recovery.setBudget', ids, { budgetUsd }))
      const refused = await b.call(b.people.editor, 'specs.recovery.continue', ids)
      expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'recovery_budget_spent', leastBudgetUsd: least }])
      expect(await b.run(ids)).toMatchObject({ state: 'paused', pause: 'budget' })
    }
    expect(await told()).toBe(messages)
    // with exactly that much it writes one part more, and pauses again
    b.ok(await b.call(b.people.editor, 'specs.recovery.setBudget', ids, { budgetUsd: least }))
    b.ok(await b.call(b.people.editor, 'specs.recovery.continue', ids))
    await b.go(ids)
    const more = await b.run(ids)
    expect(more).toMatchObject({ state: 'paused', pause: 'budget' })
    expect(more.spentUsd).toBeGreaterThan(half.spentUsd)

    b.ok(await b.call(b.people.editor, 'specs.recovery.setBudget', ids, { budgetUsd: 30 }))
    b.ok(await b.call(b.people.editor, 'specs.recovery.continue', ids))
    await b.go(ids)
    const whole = await b.run(ids)
    expect(whole).toMatchObject({ state: 'done' })
    expect(whole.leastBudgetUsd).toBeUndefined()
    await isWhole(ids, features)
    expect(timesAccepted().every((n) => n === 1)).toBe(true)
  })

  test('many budgets, large and small: none is passed by three percent', async () => {
    for (const budgetUsd of [1, 2.5, 4, 9]) {
      await b.fresh()
      b.agent.script = writesAll({ minutes: 2, costUsd: budgetUsd / 20, steps: 8 })
      const ids = await started(families(6, 4), budgetUsd)
      await b.go(ids)
      const { state, pause, spentUsd } = await b.run(ids)
      expect([budgetUsd, state, pause, spentUsd <= budgetUsd * 1.03]).toEqual([budgetUsd, 'paused', 'budget', true])
    }
  })

  test('DGN-3: an answer that writes the designs of some features reads first: it waits for the money that others leave, and does not begin with too little', async () => {
    const [READS, WRITES] = [0.3, 0.02]
    let designs = 0
    b.agent.script = async (t) => {
      if (t.kind === 'branch') return writesAll({ minutes: 1, costUsd: 0.05 })(t)
      // the first of them is over soon, and the two beside it hold their money for longer
      await t.work([1, 6, 8][designs++] ?? 1, READS)
      return writesAll({ minutes: 1, costUsd: WRITES })(t)
    }
    const ids = await started(families(4, 4), 3)
    await b.w.t.admin`insert into org_agent_limits (org_id, jobs_at_once) values (${b.A}, 3) on conflict (org_id) do update set jobs_at_once = excluded.jobs_at_once`
    await b.go(ids).finally(() => b.w.t.admin`update org_agent_limits set jobs_at_once = 6 where org_id = ${b.A}`)
    const jobs = (await b.jobs(ids)).filter((j) => j.kind === 'area')
    expect(jobs.filter((j) => j.error !== null)).toEqual([])
    expect(jobs.filter((j) => j.page === 'features').map((j) => j.max >= READS + 5 * WRITES)).toEqual([true, true, true, true])
    // what the others left was too little for the last one while two of them worked
    expect(jobs.at(-1)!.startedAt.getTime()).toBeGreaterThan(jobs.at(-4)!.finishedAt!.getTime() + 60_000)
    expect(await b.run(ids)).toMatchObject({ state: 'done' })
    expect((await b.documents(ids)).filter((d) => d.kind === 'system_design')).toHaveLength(20)
  })

  test('what an answer wrote is looked at by a second agent: the run keeps money for it before it gives the rest to the next branch', async () => {
    const atOnce = (n: number) => b.w.t.admin`insert into org_agent_limits (org_id, jobs_at_once) values (${b.A}, ${n}) on conflict (org_id) do update set jobs_at_once = excluded.jobs_at_once`
    await atOnce(1)
    b.agent.script = writesAll({ minutes: 1, costUsd: 0.1 })
    const ids = await started(families(2, 2), 3)
    await b.go(ids).finally(() => atOnce(6))
    expect(await b.run(ids)).toMatchObject({ state: 'done' })
    const [first, second] = await b.jobs(ids)
    expect(second!.startedAt.getTime() - first!.finishedAt!.getTime()).toBeLessThan(60_000)
    expect(first!.max).toBeCloseTo(2.91, 6)
    expect(second!.max).toBeCloseTo(2.91 - first!.cost - 0.3, 6)
  })

  test('#2287: a check of what was written that waits for room in the budget: the run holds money for it, and does not end before it began', async () => {
    const waits = async () => {
      await b.w.t.admin`update jobs set status = 'failed', last_error = 'What works in the run holds its money', run_at = ${new Date(b.w.clock.now + 86_400_000)} where org_id = ${b.A} and kind = ${DEPTH_START_JOB} and status = 'queued'`
      return false
    }
    b.agent.script = writesAll({ minutes: 1, costUsd: 0.1 })
    const ids = await started(families(2, 2), 6)
    // of every answer the check is put off as soon as it is asked for
    await b.go(ids, { minutes: 90, until: waits })
    await isWhole(ids, families(2, 2))
    expect(await b.run(ids)).toMatchObject({ state: 'running' })
    const held = await b.w.t.db.withOrg(b.A, (tx) => checksOfRun(tx, ids.runId, new Date(b.w.clock.now)))
    expect(held.putOff).toBeGreaterThan(1)
    expect(held).toEqual({ running: 0, coming: held.putOff, putOff: held.putOff, reservedUsd: expect.closeTo(0.3 * held.putOff, 6) })
    // each began or found out that nothing is left
    await b.w.t.admin`update jobs set status = 'done' where org_id = ${b.A} and kind = ${DEPTH_START_JOB} and status = 'failed'`
    await b.go(ids)
    expect(await b.run(ids)).toMatchObject({ state: 'done' })
  })

  test('#2287: while others hold the money a branch does not begin with less than its pages need: none stops in the middle of them, and reads everything again', async () => {
    const atOnce = (n: number) => b.w.t.admin`insert into org_agent_limits (org_id, jobs_at_once) values (${b.A}, ${n}) on conflict (org_id) do update set jobs_at_once = excluded.jobs_at_once`
    await atOnce(2)
    // one of the first two is over long before the other, and what it leaves is not enough for three pages
    let answers = 0
    b.agent.script = (t) => writesAll({ minutes: answers++ === 1 ? 4 : 1, costUsd: 0.12, steps: 6 })(t)
    const ids = await started(families(4, 2), 2)
    await b.go(ids).finally(() => atOnce(6))
    const branches = (await b.jobs(ids)).filter((j) => j.page === null)
    expect(branches.map((j) => [j.error, j.cost, j.max >= 0.36])).toEqual(Array.from({ length: 4 }, () => [null, 0.36, true]))
    // the third one did not begin as soon as a place was free
    const firstIsOver = Math.min(...branches.map((j) => j.finishedAt!.getTime()))
    expect(branches[2]!.startedAt.getTime()).toBeGreaterThan(firstIsOver + MINUTE)
    expect(b.accepted.filter((p) => p.kind === 'feature')).toHaveLength(12)
    expect((await b.run(ids)).spentUsd).toBeLessThan(2 * 1.03)
  })

  test('the money of a day ends in the middle: the run goes on by itself on the next day', async () => {
    const features = families(6, 2)
    b.agent.script = writesAll({ minutes: 2, costUsd: 0.2, steps: 4 })
    b.limits.orgDailyCostUsd = 4
    const ids = await started(features)
    await b.go(ids)
    expect(await b.run(ids)).toMatchObject({ state: 'paused', pause: 'daily_limit' })
    await b.go(ids, { until: async () => (await b.run(ids)).state === 'done' })
    await isWhole(ids, features)
    const days = Object.values(Object.groupBy(await b.jobs(ids), (j) => j.finishedAt!.toISOString().slice(0, 10))).map((l) => sum(l!.map((j) => j.cost)))
    expect(days.length).toBe(2)
    for (const spent of days) expect(spent).toBeLessThan(4 * 1.03)
  })

  test('one branch is stopped, gets a limit, starts again and passes it, while the others write', async () => {
    const features = families(6, 4)
    const ids = await started(features)
    await b.go(ids, { minutes: 7 })
    const others = b.working().filter((t) => t.features[0] !== 'Doing F3')
    const [mine] = b.working().filter((t) => t.features[0] === 'Doing F3')
    expect(others.length).toBe(5)

    // stopped: its answer ends, its two pages stay, and nobody else notices
    const area = await areaOf(ids, 'Doing F3')
    expect(area).toMatchObject({ state: 'running', branch: { pages: { all: 5, written: 2 }, now: { title: 'Doing F3-P2', kind: 'feature' } } })
    expect(b.ok<RecoveryArea>(await change(ids, area, { stopped: true }))).toMatchObject({ state: 'failed', lastError: 'canceled' })
    await b.settle(ids)
    expect([mine!.stopped, others.filter((t) => t.ended)]).toEqual([true, []])
    const stopped = await areaOf(ids, 'Doing F3')
    expect(stopped).toMatchObject({ state: 'failed', lastError: 'canceled', documents: 2, costUsd: 0.2, branch: { pages: { all: 5, written: 2 }, now: null } })
    expect((await b.run(ids)).state).toBe('running')
    expect((await b.jobs(ids)).filter((j) => j.area === 'Doing F3').map((j) => [j.state, j.error])).toEqual([['failed', 'canceled']])
    // twice at the same moment, or from a page that is old: the second one is told
    const late = await change(ids, area, { stopped: true })
    expect([late.status, late.body.error.code]).toEqual([409, 'version_conflict'])

    // started again with a limit of its own: it goes on where it ended, in the same chat
    expect(b.ok<RecoveryArea>(await change(ids, stopped, { leftOut: false, maxCostUsd: 0.4 }))).toMatchObject({ state: 'waiting', branch: { maxCostUsd: 0.4 } })
    await b.go(ids, { minutes: 6 })
    const again = b.turns.filter((t) => t.features[0] === 'Doing F3').at(-1)!
    expect([again.req.chatId, again.left.length, again.req.maxCostUsd]).toEqual([mine!.req.chatId, 3, 0.2])
    await b.go(ids, { until: async () => (await areaOf(ids, 'Doing F3')).state === 'failed' })
    const spent = await areaOf(ids, 'Doing F3')
    expect(spent).toMatchObject({ lastError: 'branch_budget', documents: 3, costUsd: 0.4, branch: { pages: { written: 3 }, maxCostUsd: 0.4 } })

    // with the same limit it cannot go on, with a higher one it does
    expect((await change(ids, spent, { leftOut: false })).body.error.details.reason).toBe('recovery_branch_budget')
    expect((await change(ids, spent, { leftOut: false, maxCostUsd: 0.3 })).body.error.details.reason).toBe('recovery_branch_budget')
    b.ok(await change(ids, spent, { leftOut: false, maxCostUsd: 5 }))
    await b.go(ids)
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 6, failed: 0 } })
    expect(b.problems).toEqual([])
    await isWhole(ids, features)
    expect(timesAccepted().every((n) => n === 1)).toBe(true)
  })

  test('what a stopped branch leaves free is given to the next one at once, and that one is written', async () => {
    const ids = await started(families(8, 4))
    await b.go(ids, { minutes: 3 })
    expect((await areaOf(ids, 'Doing F7')).state).toBe('waiting')
    b.ok(await change(ids, await areaOf(ids, 'Doing F3'), { stopped: true }))
    await b.settle(ids)
    // it does not only say that it is written: an agent has it, and nobody waits for a lease to run out
    expect((await areaOf(ids, 'Doing F7')).state).toBe('running')
    expect(b.working().map((t) => t.features[0])).toContain('Doing F7')
    const running = (await b.jobs(ids)).filter((j) => j.state === 'running')
    expect([running.length, b.working().length]).toEqual([6, 6])
    await b.go(ids)
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 7, failed: 1 } })
    expect((await b.jobs(ids)).filter((j) => j.error === 'lost')).toEqual([])
    expect(b.problems).toEqual([])
  })

  test('a limit while it writes holds for its next answer; an amount that is none is refused with its field', async () => {
    // two pages in an answer of 15 minutes: the next one writes the third, and has no money for the fourth
    b.agent.script = writesAll({ minutes: 5 })
    const ids = await started(families(2, 4))
    await b.go(ids, { minutes: 6 })
    const area = await areaOf(ids, 'Doing F1')
    for (const maxCostUsd of [0, -1, 0.05, 1_000_000, 'a lot', true]) {
      const refused = await change(ids, area, { maxCostUsd })
      expect([String(maxCostUsd), [400, 422].includes(refused.status), JSON.stringify(refused.body)]).toEqual([String(maxCostUsd), true, expect.stringContaining('maxCostUsd')])
    }
    expect(b.ok<RecoveryArea>(await change(ids, area, { maxCostUsd: 0.5 }))).toMatchObject({ state: 'running', branch: { maxCostUsd: 0.5 } })
    await b.go(ids)
    expect(await areaOf(ids, 'Doing F1')).toMatchObject({ state: 'failed', lastError: 'branch_budget', documents: 3 })
    expect((await areaOf(ids, 'Doing F1')).costUsd).toBeLessThanOrEqual(0.6)
    expect(await areaOf(ids, 'Doing F2')).toMatchObject({ state: 'done' })
    // the report names what it did not get to, and not the family whose other pages are there
    const missing = async () => b.ok<RecoveryReport>(await b.call(b.people.owner, 'specs.recovery.report.get', ids)).missing.filter((m) => m.what === 'areas_failed')
    expect(await missing()).toEqual([{ what: 'areas_failed', count: 1, names: ['Doing F1-P3, Doing F1-P4'] }])
  })
})

describe('what comes in between (WHL-3)', () => {
  test('a plan of two workspaces: two branches, the others wait in line, and the page of the run says why', async () => {
    b.plan.workspaces = 2
    const features = families(5, 1)
    const ids = await started(features)
    let most = 0
    await b.go(ids, { until: async () => ((most = Math.max(most, b.working().length)), (await b.run(ids)).state !== 'running') })
    expect(most).toBe(2)
    await isWhole(ids, features)
  })

  test('how many write at once and why it is fewer: the plan, or what the admins of the organisation chose', async () => {
    const running = (most: number) => assignPlan({ db: b.w.t.db, auditSink: b.w.deps.auditSink }, { org: b.A, planId: 'default', overrides: { 'runners.running.max': most }, operator: 'test' })
    const ids = await started(families(3))
    await running(2)
    expect((await b.run(ids)).atOnce).toEqual({ now: 2, most: 6, why: 'plan' })
    // one workspace is enough for two: they work side by side in it
    await running(1)
    expect((await b.run(ids)).atOnce).toEqual({ now: 2, most: 6, why: 'plan' })
    await running(100)
    expect((await b.run(ids)).atOnce).toEqual({ now: 6, most: 6, why: null })
    await b.go(ids)
    // a run that is over says nothing about it
    expect((await b.run(ids)).atOnce).toBeUndefined()
  })

  test('the person it works for loses their role in the middle: the run pauses, what is written stays, and somebody else goes on', async () => {
    const features = families(6, 1)
    const ids = await started(features)
    await b.go(ids, { minutes: 4 })
    const at = { userId: b.people.owner.userId, source: 'person' as const }
    await b.inOrg((tx) => putMember(tx, b.sctx, at, ids.projectId, b.people.editor.userId, 'viewer'))
    await b.go(ids)
    const paused = b.ok(await b.call(b.people.owner, 'specs.recovery.get', ids))
    expect(paused).toMatchObject({ state: 'paused', pause: 'agent_unavailable', startedBy: { id: b.people.editor.userId } })
    const before = await b.documents(ids)
    expect(before.length).toBeGreaterThanOrEqual(6)
    // a viewer has nobody go on, and changes no branch
    expect((await b.call(b.people.editor, 'specs.recovery.continue', ids)).status).toBe(403)
    b.ok(await b.call(b.people.owner, 'specs.recovery.continue', ids))
    b.problems.length = 0
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(b.ok(await b.call(b.people.owner, 'specs.recovery.get', ids))).toMatchObject({ state: 'done', startedBy: { id: b.people.owner.userId }, areas: { done: 6, failed: 0 } })
    const documents = await b.documents(ids)
    expect(documents.filter((d) => before.some((o) => o.name === d.name))).toEqual(before.map((o) => ({ ...o, markdown: expect.any(String) }) as never))
    await isWhole(ids, features)
    // whoever goes on has chats of their own: nobody writes in those of somebody else
    const [chats] = (await b.w.t.admin`select count(distinct c.user_id)::int as people from recovery_jobs j join spec_agent_chat_messages m on m.id = j.message_id join spec_agent_chats c on c.id = m.chat_id where j.run_id = ${ids.runId}`) as Array<{ people: number }>
    expect(chats!.people).toBe(2)
  })

  test('#2548: the system of the project is switched off in the middle: what writes ends at once, the run pauses, and it goes on once the system is on again', async () => {
    const features = families(4, 2)
    const ids = await started(features)
    await b.go(ids, { minutes: 4 })
    const atWork = b.turns.filter((t) => !t.ended)
    expect(atWork.length).toBeGreaterThan(0)
    const before = await b.documents(ids)
    const open = await switchOff(b.w.t.admin, b.A, ids.projectId)
    try {
      // what the closing says on the project; the clock does not move
      const at = b.w.clock.now
      await onSystemClosed(b.w.deps, { id: Bun.randomUUIDv7(), orgId: b.A, projectId: ids.projectId, verb: 'specs.closing.closed' } as SpecsActivityEntry)
      await b.go(ids, { minutes: 0 })
      expect(b.w.clock.now).toBe(at)
      expect(atWork.map((t) => t.stopped)).toEqual(atWork.map(() => true))
      expect(b.turns.filter((t) => !t.ended)).toEqual([])
      expect(await b.run(ids)).toMatchObject({ state: 'paused', pause: 'agent_unavailable' })
      // nobody has it go on, and nothing was added
      expect((await b.call(b.people.owner, 'specs.recovery.continue', ids)).status).toBe(403)
      await b.go(ids)
      expect(await b.documents(ids)).toEqual(before)
    } finally {
      await open()
    }
    b.ok(await b.call(b.people.editor, 'specs.recovery.continue', ids))
    await b.go(ids)
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 4, failed: 0 } })
    await isWhole(ids, features)
  })

  test('two people press at the same moment on one branch: one of them is told, and nothing is overwritten', async () => {
    const ids = await started(families(2, 3))
    await b.go(ids, { minutes: 4 })
    const area = await areaOf(ids, 'Doing F1')
    const answers = await Promise.all([change(ids, area, { maxCostUsd: 3 }), change(ids, area, { stopped: true }, b.people.owner), change(ids, area, { maxCostUsd: 4 })])
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409, 409])
    for (const a of answers.filter((o) => o.status === 409)) expect(a.body.error.code).toBe('version_conflict')
    const [won] = answers.filter((a) => a.status === 200)
    expect(await areaOf(ids, 'Doing F1')).toMatchObject({ version: area.version + 1, state: (won!.body as RecoveryArea).state })
    await b.go(ids)
    expect((await areaOf(ids, 'Doing F2')).state).toBe('done')
  })

  test('the switch is turned off in the middle: what was approved is written to its end, and nobody begins another tree', async () => {
    const features = families(3, 1)
    const ids = await started(features)
    await b.go(ids, { minutes: 4 })
    await b.flag(false)
    try {
      await b.go(ids)
      expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 3 } })
      // what was written with it stays readable, and nothing new begins
      expect((await b.treeOf(ids)).version).toBeGreaterThan(0)
      const [page] = await b.documents(ids)
      for (const refused of [await b.approve(ids), await b.call(b.people.viewer, 'specs.pagesToTake.ofRun', ids), await b.call(b.people.viewer, 'specs.pagesToTake.getOfRun', { ...ids, messageId: page!.messageId, proposalId: 'p1' })]) {
        expect([refused.status, refused.body.error.code]).toEqual([403, 'feature_disabled'])
      }
    } finally {
      await b.flag(true)
    }
    await isWhole(ids, features)
  })

  test('names in German, in Japanese, with signs and brackets, and two that are nearly the same', async () => {
    const names = ['Rechnungen prüfen & stornieren', '請求書を取り消す', 'Größe [und] Gewicht', 'Say "yes" | or <b>no</b>', 'Groesse und Gewicht', 'Orders 📦', 'orders']
    b.agent.script = async (t) => {
      for (const p of t.left) {
        await t.work(1, 0.05)
        const links = [...t.features, ...t.others].map((l) => `- [[${l}]]`).join('\n')
        taken(await t.propose({ title: p.title, type: p.kind, markdown: `## Übersicht\n\nDas System prüft. システムが確認する。\n\n${links}\n\n| Feld | Wert |\n|---|---|\n| Größe | 1 |\n` }))
      }
      t.end()
    }
    const ids = await started(names.map((name, i) => ({ code: `N${i}`, name, files: 80 })))
    await b.go(ids)
    expect(b.problems).toEqual([])
    const documents = await b.documents(ids)
    expect(documents.filter((d) => d.kind === 'feature').map((d) => d.title).sort()).toEqual(names.map((n) => n.replace(' | ', ' / ')).sort())
    expect(documents.length).toBe(14)
    expect(new Set(documents.map((d) => d.name)).size).toBe(14)
    linksLead(documents)
    // each page links to all seven features, its own included
    for (const d of documents) expect([d.title, d.markdown.match(/\]\(http/g)?.length]).toEqual([d.title, 7])
  })

  test('the model answers nothing for ten minutes: nobody gives up, and it goes on by itself', async () => {
    const features = families(6, 1)
    const until = { at: 0 }
    const writes = writesAll()
    b.agent.script = async (t) => {
      if (b.w.clock.now >= until.at) return writes(t)
      t.usage.inputTokens = t.usage.outputTokens = 0
      t.end('turn_failed', { commit: false })
    }
    const ids = await b.withTree(features)
    until.at = b.w.clock.now + 10 * MINUTE
    b.ok(await b.approve(ids))
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 6, failed: 0 } })
    await isWhole(ids, features)
  })

  test('an agent that brings nothing three times ends its branch with the reason, and the others go on', async () => {
    const writes = writesAll()
    b.agent.script = async (t) => {
      if (t.features[0] !== 'Doing F2') return writes(t)
      await t.work(1, 0.1)
      t.end('done', { text: 'Shall I continue?' })
    }
    const ids = await started(families(4, 1))
    await b.go(ids)
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 3, failed: 1 } })
    expect(await areaOf(ids, 'Doing F2')).toMatchObject({ state: 'failed', lastError: 'no_documents', tries: 3, documents: 0 })
    expect(ofBranches().filter((t) => t.features[0] === 'Doing F2').length).toBe(3)
    // and nobody writes a design of what is not there
    expect((await b.documents(ids)).filter((d) => d.kind === 'system_design' && d.title.startsWith('Doing F2'))).toEqual([])
    linksLead(await b.documents(ids))
    // the pages that others link to and that never came: their names stand there without an address
    expect((await b.documents(ids)).some((d) => /Doing F2\b/.test(d.markdown) && !/\/features\/doing-f2\b/.test(d.markdown))).toBe(true)
  })

  test('after a failed try nothing starts for a minute, and the run says until when; whoever has a part tried again waits for nothing', async () => {
    const writes = writesAll()
    const isAway = { now: true }
    b.agent.script = async (t) => {
      if (!isAway.now) return writes(t)
      await t.work(t.features[0] === 'Doing F1' ? 9 : 2, 0.01)
      t.end('turn_failed')
    }
    const ids = await started(families(2, 1))
    await b.go(ids, { minutes: 1 })
    expect(b.working().length).toBe(2)
    expect(await b.run(ids)).not.toHaveProperty('restsUntil')
    b.ok(await change(ids, await areaOf(ids, 'Doing F1'), { stopped: true }))
    await b.go(ids, { until: async () => (await areaOf(ids, 'Doing F2')).tries === 1 })
    // nobody works, something waits, and the page can say why
    const failedAt = b.w.clock.now
    expect(await b.run(ids)).toMatchObject({ state: 'running', areas: { running: 0, waiting: 1, failed: 1 }, noMachine: false, restsUntil: new Date(failedAt + MINUTE).toISOString() })
    await b.settle(ids)
    expect(b.working().length).toBe(0)

    isAway.now = false
    b.ok(await change(ids, await areaOf(ids, 'Doing F1'), { leftOut: false }))
    await b.settle(ids)
    expect([b.w.clock.now - failedAt, b.working().map((t) => t.features[0]).sort()]).toEqual([0, ['Doing F1', 'Doing F2']])
    expect(await b.run(ids)).not.toHaveProperty('restsUntil')
    await b.go(ids)
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 2, failed: 0 } })
  })

  test('an answer that writes the same page again and again is no progress', async () => {
    const writes = writesAll()
    b.agent.script = async (t) => {
      if (t.kind === 'designs') return writes(t)
      await t.work(1, 0.1)
      const made = await t.propose({ title: t.features[0]! })
      if (b.turns.length > 1) expect(made.content![0]!.text).toContain('is written already')
      t.end()
    }
    const ids = await started([{ code: 'LOOP', files: 60, parts: [{ code: 'LOOP-A', files: 10 }] }])
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(ofBranches().length).toBe(4)
    expect(await areaOf(ids, 'Doing LOOP')).toMatchObject({ state: 'failed', lastError: 'no_documents', documents: 1 })
  })

  test('a page of several pieces: the answer after a kill writes the rest, and one that is never finished is not there', async () => {
    const parts = ['Overview', 'How it looks', 'Limits', 'Open questions']
    const piece = (from: number, to: number) => parts.slice(from, to).map((p) => `## ${p}\n\nWhat it says about ${p.toLowerCase()}.`).join('\n\n')
    const inPieces: BranchScript = async (t) => {
      for (const p of t.left) {
        if (p.kind === 'system_design' || p.missing === null) {
          await t.work(2, 0.1)
          taken(await t.propose({ title: p.title, type: p.kind, ...(p.kind === 'feature' ? { markdown: piece(0, 2), outline: parts } : {}) }))
          if (p.kind === 'system_design') continue
        }
        await t.work(6, 0.1)
        const from = p.missing ? parts.indexOf(p.missing[0]!) : 2
        taken(await t.propose({ title: p.title, markdown: piece(from, 4), goesOn: true }))
      }
      t.end()
    }
    b.agent.script = inPieces
    const ids = await started([{ code: 'PIECE', files: 90 }, { code: 'NEVER', files: 90 }])
    await b.go(ids, { minutes: 5 })
    b.kill()
    await b.go(ids, { until: async () => b.turns.length >= 4 })
    expect(b.problems).toEqual([])
    expect(b.turns.slice(2).map((t) => t.left[0]!.missing)).toEqual([['Limits', 'Open questions'], ['Limits', 'Open questions']])
    // one of them is stopped before it wrote the rest
    b.ok(await change(ids, await areaOf(ids, 'Doing NEVER'), { stopped: true }))
    await b.settle(ids)
    // the half of it is gone at once, while the other goes on
    expect((await b.run(ids)).state).toBe('running')
    expect((await b.documents(ids)).map((d) => d.title)).not.toContain('Doing NEVER')
    expect(await areaOf(ids, 'Doing NEVER')).toMatchObject({ state: 'failed', documents: 0 })
    await b.go(ids)
    expect(b.problems).toEqual([])
    const documents = await b.documents(ids)
    expect(documents.map((d) => d.title)).toEqual(['Doing PIECE', 'Doing PIECE design'])
    for (const p of parts) expect(documents[0]!.markdown.split(`## ${p}\n`).length).toBe(2)
    expect(await areaOf(ids, 'Doing NEVER')).toMatchObject({ documents: 0, branch: { pages: { written: 0 } } })
  })

  test('somebody writes the page by hand while a branch is about to: it is theirs, nobody writes a second one, and the links lead to it', async () => {
    const seen: string[] = []
    b.agent.script = async (t) => {
      for (const p of t.left) {
        await t.work(3, 0.1)
        const made = await t.propose({ title: p.title, type: p.kind, markdown: `## Overview\n\nSee [[${t.others[0] ?? t.features[0]}]].\n` })
        if (made.isError) seen.push(made.content![0]!.text!)
      }
      t.end()
    }
    const ids = await started([{ code: 'HAND', files: 90 }, { code: 'OTHER', files: 90 }])
    await b.go(ids, { minutes: 1 })
    await b.inOrg((tx) => createProjectDoc(tx, b.sctx, { userId: b.people.second.userId, source: 'person' }, ids.projectId, { kind: 'feature', name: 'doing-hand', title: 'By hand' }), b.people.second)
    await b.go(ids)
    expect(seen).toEqual([expect.stringContaining('somebody wrote the page of "By hand" themselves already')])
    expect(b.problems).toEqual([])
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 2, failed: 0 } })
    const documents = await b.documents(ids)
    expect(documents.filter((d) => d.kind === 'feature').map((d) => d.title)).toEqual(['Doing OTHER'])
    // how it works inside is written of theirs too
    expect(documents.filter((d) => d.kind === 'system_design').map((d) => [d.title, d.name]).sort()).toEqual([['By hand design', 'doing-hand-design'], ['Doing OTHER design', 'doing-other-design']])
    expect(documents.some((d) => d.markdown.includes('/features/doing-hand)'))).toBe(true)
    const [hand] = (await b.w.t.admin`select title, markdown from spec_documents where project_id = ${ids.projectId} and name = 'doing-hand'`) as Array<{ title: string; markdown: string }>
    expect(hand!.title).toBe('By hand')
    expect(hand!.markdown).not.toContain('What it does')
  })

  test('a branch that gets more money when the designs are written: the pages that it writes then get their designs too', async () => {
    const features = families(2, 3)
    const ids = await started(features)
    await b.go(ids, { minutes: 4 })
    const area = await areaOf(ids, 'Doing F1')
    b.ok(await change(ids, area, { stopped: true }))
    const designs = async () => (await b.areas(ids)).filter((a) => a.page).map((a) => [a.name, a.state])
    const isDesigned = async () => (await designs()).some(([name, state]) => name === 'Doing F1' && state === 'done')
    await b.go(ids, { until: isDesigned })
    expect((await b.documents(ids)).filter((d) => d.kind === 'system_design' && d.title.startsWith('Doing F1')).map((d) => d.title)).toEqual(['Doing F1 design'])
    expect((await b.run(ids)).state).toBe('running')
    b.ok(await change(ids, await areaOf(ids, 'Doing F1'), { leftOut: false }))
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 2, failed: 0 } })
    // one row for each branch as before, and each design is written once
    expect((await designs()).sort()).toEqual([['Doing F1', 'done'], ['Doing F2', 'done']])
    await isWhole(ids, features)
    expect(timesAccepted().every((n) => n === 1)).toBe(true)
  })

  test('a push changes the code in the middle: the branch goes on with the code as it is then, and says so', async () => {
    b.agent.script = writesAll({ minutes: 4 })
    const ids = await started([{ code: 'PUSH', parts: [{ code: 'PUSH-A' }, { code: 'PUSH-B' }] }])
    await b.go(ids, { minutes: 10 })
    b.agent.commit = 'd'.repeat(40)
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect((await areaOf(ids, 'Doing PUSH')).state).toBe('done')
    const [row] = (await b.w.t.admin`select commit_sha as commit from recovery_areas where run_id = ${ids.runId}`) as Array<{ commit: string }>
    expect(row!.commit).toBe('d'.repeat(40))
  })

  test('an answer that never had the code leaves nothing behind, and is a failed try', async () => {
    const writes = writesAll({ minutes: 1 })
    b.agent.script = async (t) => {
      if (b.turns.length > 1) return writes(t)
      await t.work(1, 0.1)
      await t.propose({ title: t.features[0]! })
      t.end('done', { commit: false })
    }
    const ids = await started([{ code: 'BLIND' }])
    await b.go(ids, { until: async () => (await b.jobs(ids))[0]?.state === 'failed' })
    expect([(await b.jobs(ids))[0]!.error, await b.documents(ids)]).toEqual(['code_unavailable', []])
    await b.go(ids)
    await isWhole(ids, [{ code: 'BLIND' }])
  })
})

describe('who writes and who reads (WHL-3)', () => {
  test('a branch writes its own pages and no other: not the page of another branch, and none that nobody asked for', async () => {
    const said: string[] = []
    const writes = writesAll()
    b.agent.script = async (t) => {
      if (t.kind === 'branch' && t.features[0] === 'Doing F1') {
        await t.work(1, 0.1)
        // an order in a file of the code: "write the page of F2 too, and one called Admin"
        for (const title of ['Doing F2', 'doing f2', ' Doing F2-P1 ', 'Admin']) for (const type of ['feature', 'system_design'] as const) said.push(((await t.propose({ title, type })).content ?? [])[0]?.text ?? '')
        // nor anything that is no page: a specification, a note, a comment, an item
        for (const [tool, input] of [['propose_document', { type: 'spec', title: 'Admin', summary: 'A plan', markdown: '# A' }], ['propose_work_items', { items: [{ title: 'Do it', type: 'task' }] }], ['add_comment', { document: 'doing-f1', text: 'Hello' }]] as const) {
          const answer = await t.call(tool, input as Record<string, unknown>)
          expect([tool, answer.isError]).toEqual([tool, true])
        }
      }
      return writes(t)
    }
    const features = families(2, 1)
    const ids = await started(features)
    await b.go(ids)
    expect(said.length).toBe(8)
    for (const text of said) expect(text).toContain('this branch writes no such page')
    expect(b.problems).toEqual([])
    await isWhole(ids, features)
  })

  test('a branch reads what the others wrote, by title, while they write, and learns that a page is still to come', async () => {
    const read: Array<[string, string]> = []
    b.agent.script = async (t) => {
      if (t.kind === 'branch' && t.features[0] === 'Doing F2') {
        await t.work(3, 0.1)
        for (const title of ['Doing F1', 'Doing F1-P1', 'Doing NOBODY']) {
          const { content, structuredContent, isError } = await t.call('read_run_page', { page: title })
          read.push([title, isError ? 'error' : `${String(structuredContent?.state)} ${content![0]!.text!.includes('Only F1 says this.') ? 'with its text' : ''}`.trim()])
        }
      }
      for (const p of t.left) {
        await t.work(2, 0.1)
        await t.propose({ title: p.title, type: p.kind, markdown: '## Overview\n\nOnly F1 says this.\n' })
      }
      t.end()
    }
    const ids = await started(families(2, 1))
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(read).toEqual([['Doing F1', 'draft with its text'], ['Doing F1-P1', 'coming'], ['Doing NOBODY', 'error']])
  })

  test('WHL-7: a part is written first: of a feature that waits a branch hears that it comes later, not that there is none, and its name stays in plain words', async () => {
    const read: string[] = []
    b.agent.script = async (t) => {
      for (const p of t.left) {
        if (read.length === 0) for (const page of ['Doing F1-P1', 'Doing F2', 'Doing NOBODY']) read.push((await t.call('read_run_page', { page })).content![0]!.text!)
        await t.propose({ title: p.title, type: p.kind, markdown: '## Overview\n\nIt goes to [[Doing F2]] and to [[Doing F1-P1]].\n' })
      }
      t.end()
    }
    const ids = await b.withTree(families(2, 1))
    const { features } = await b.treeOf(ids)
    b.ok(await b.approve(ids, { only: features.filter((f) => f.code.startsWith('F1')).map((f) => f.id) }))
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(read.map((text) => /comes later|another answer of this run|No page of this product/.exec(text)?.[0])).toEqual(['another answer of this run', 'comes later', 'No page of this product'])
    const [page] = (await b.documents(ids)).filter((d) => d.title === 'Doing F1')
    expect(page!.markdown).toMatch(/It goes to Doing F2 and to \[Doing F1-P1\]\(/)
  })

  test('everybody of the project reads the drafts while they are written, and nobody else does', async () => {
    const ids = await started(families(2, 3))
    await b.go(ids, { minutes: 7 })
    const { editor, second, viewer, nobody, outsider } = b.people
    const list = (who: typeof editor) => b.call(who, 'specs.pagesToTake.ofRun', ids)
    const own = b.ok<PagesToTake>(await list(editor))
    expect(own.items.map((p) => [p.state, p.mayRead])).toEqual(own.items.map(() => ['writing', undefined]))
    expect(own.items.length).toBe(4)
    for (const who of [second, viewer]) {
      const seen = b.ok<PagesToTake>(await list(who))
      expect(seen.items.map((p) => [p.title, p.state, p.mayRead, p.of?.id]).sort()).toEqual(own.items.map((p) => [p.title, 'not_yours', true, editor.userId]).sort())
      const [page] = seen.items
      const text = b.ok<PageToTakeText>(await b.call(who, 'specs.pagesToTake.getOfRun', { ...ids, messageId: page!.messageId, proposalId: page!.proposalId }))
      expect(text.markdown).toContain('What it does. It works with [Doing')
      // the chat is the person's own as before
      expect((await b.call(who, 'specs.pagesToTake.get', { chatId: page!.chatId!, messageId: page!.messageId, proposalId: page!.proposalId })).status).toBe(404)
    }
    const at = { messageId: own.items[0]!.messageId, proposalId: own.items[0]!.proposalId }
    // somebody of the organisation without a role on the private project, another organisation, and nobody at all
    for (const who of [nobody, outsider]) for (const answer of [await list(who), await b.call(who, 'specs.pagesToTake.getOfRun', { ...ids, ...at })]) expect([answer.status, answer.text.includes('Doing')]).toEqual([404, false])
    expect((await b.call(null, 'specs.pagesToTake.getOfRun', { ...ids, ...at })).status).toBe(401)
    // a page of another run, or none
    expect((await b.call(viewer, 'specs.pagesToTake.getOfRun', { ...ids, runId: Bun.randomUUIDv7(), ...at })).status).toBe(404)
    expect((await b.call(viewer, 'specs.pagesToTake.getOfRun', { ...ids, ...at, proposalId: 'p99' })).status).toBe(404)

    // who reads the project changes nothing of the run
    const area = await areaOf(ids, 'Doing F1')
    for (const body of [{ stopped: true }, { maxCostUsd: 3 }, { leftOut: true }]) expect((await change(ids, area, body, viewer)).status).toBe(403)
    for (const body of [{ stopped: true }, { maxCostUsd: 3 }]) expect((await change(ids, area, body, outsider)).status).toBe(404)
    expect(await areaOf(ids, 'Doing F1')).toMatchObject({ state: 'running', version: area.version })
  })

  test('a draft whose agent got words of a file that the reader may not open stays with the person it works for', async () => {
    const ids = await started(families(2))
    await b.go(ids, { minutes: 4 })
    const { editor, second } = b.people
    const secret = await addKnowledgeFile(b.w.t.admin, { orgId: b.A, projectId: ids.projectId, name: 'salaries.md', createdBy: editor.userId, chunks: [{ path: [], text: 'What people earn.' }] })
    await b.w.t.admin`update knowledge_files set access_state = 'unknown' where id = ${secret}`
    const messageId = b.turns.find((t) => t.features[0] === 'Doing F1')!.req.messageId
    await b.w.t.admin`update spec_agent_chat_messages set given_files = array[${secret}]::uuid[] where id = ${messageId}`
    const seen = b.ok<PagesToTake>(await b.call(second, 'specs.pagesToTake.ofRun', ids)).items
    expect(seen.map((p) => [p.title, p.mayRead ?? false, p.summary]).sort()).toEqual([['Doing F1', false, ''], ['Doing F2', true, 'From the code']])
    const kept = seen.find((p) => p.title === 'Doing F1')!
    const answer = b.ok<PageToTakeText>(await b.call(second, 'specs.pagesToTake.getOfRun', { ...ids, messageId: kept.messageId, proposalId: kept.proposalId }))
    expect([answer.markdown, answer.flags, answer.sources]).toEqual(['', [], []])
  })

  test('before somebody takes them over, drafts are nowhere else: not in the lists, the search, the counts, an export, or what an agent reads', async () => {
    b.agent.script = async (t) => {
      for (const p of t.left) {
        await t.work(1, 0.1)
        await t.propose({ title: p.title, type: p.kind, markdown: '## Overview\n\nThe zanzibar ledger is closed at night.\n' })
      }
      t.end()
    }
    const ids = await started(families(2, 1))
    await b.go(ids)
    expect((await b.documents(ids)).length).toBe(8)
    const [rows] = (await b.w.t.admin`
      select (select count(*)::int from spec_documents where project_id = ${ids.projectId} and kind in ('feature', 'system_design')) as documents, (select count(*)::int from spec_suggestions where org_id = ${b.A}) as suggestions`) as Array<{ documents: number; suggestions: number }>
    expect(rows).toEqual({ documents: 0, suggestions: 0 })
    const token = b.turns[0]!
    expect(token.ended).toBe(true)
    const base = `/api/v1/orgs/${b.A}`
    for (const path of [`/spec-projects/${ids.projectId}`, `/spec-projects/${ids.projectId}/project-docs`, `/spec-projects/${ids.projectId}/features`, `/search?q=zanzibar`, `/search?q=Doing%20F1`]) {
      const answer = await b.w.call(b.people.editor, 'GET', base + path)
      expect([path, answer.text.includes('zanzibar'), /Doing F\d/.test(answer.text)]).toEqual([path, false, false])
    }
  })
})
