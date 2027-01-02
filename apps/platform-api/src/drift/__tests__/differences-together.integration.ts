/**
 * DFT-6 on PostgreSQL, through the routes, with live documents and a scripted agent: the list of all that is out of step, and one answer
 * for several: 13 designs with one press, what was not written, what somebody else decided meanwhile, and what is never answered in a
 * group. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DecideTogetherResult, DIFFERENCE_LIMITS, DifferenceOverview } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { configureAgentJobs } from '../../specs/agent-jobs/service.ts'
import { createSpec } from '../../specs/store.ts'
import { A, actor, app, audited, byAutomation, byPullRequest, commit, counts, decide, failure, gh, git, nextTest, off, one, org, P, path, push, record, reopen, scene, sctx, w, type Scene } from './differences-world.ts'
import { agent, agentWorks, answered, follows, jobsEnv, notified, placesIn, settleSuggestion, startWorkWorld, stopWorkWorld, stored, suggestions, textOf, type Script } from './differences-work-world.ts'

setDefaultTimeout(60_000)

beforeAll(() => startWorkWorld('dfl'), 120_000)
afterAll(stopWorkWorld, 60_000)
beforeEach(async () => {
  await nextTest()
  await w.t.admin`delete from notifications where org_id = ${A}`
})

type Overview = z.infer<typeof DifferenceOverview>
const overview = async (s: Scene, query = '', who = P.owner): Promise<Overview> => {
  const res = await app.call(who, 'GET', path(s, `/overview${query ? `?${query}` : ''}`))
  expect(failure(res)).toEqual([200])
  return DifferenceOverview.parse(res.body)
}
const ask = (s: Scene, answer: string, numbers: ReadonlyArray<number | { number: number; version: number }>, who: Person = P.owner) =>
  app.call(who, 'POST', path(s, '/decide-together'), { answer, differences: numbers.map((n) => (typeof n === 'number' ? { number: n } : n)) })
const together = async (...args: Parameters<typeof ask>) => {
  const res = await ask(...args)
  expect(failure(res)).toEqual([200])
  return DecideTogetherResult.parse(res.body)
}

const NAMES = ['basket', 'order', 'coupon', 'invoice', 'wishlist', 'review', 'address', 'picture', 'export', 'letter', 'return', 'voucher', 'session']
const DESIGN = (name: string, days: number) => `# Design

## Overview

The shop has a store for each ${name}.

## Clean-up of the ${name}

The nightly job deletes each ${name} that nobody opened for ${days} days.
`
const REQUIREMENTS = (name: string, days: number) => `# Requirements

## Requirement 1: Old ${name}

### Acceptance criteria

1.1 The shop SHALL keep each ${name} for ${days} days.
`
interface Many extends Scene {
  /** The designs that say something else than the code, by their numbers from 1. */
  designs: string[]
  codeAt: string
}
/** A project in which `n` designs say 30 days and more, and the code one day less. */
async function outOfStep(n: number, o: { found?: 'pull_request' | 'automation'; merged?: boolean } = {}): Promise<Many> {
  const s = await scene({ live: true })
  const designs = await w.t.db.withOrg(
    A,
    async (tx) => {
      const out: string[] = []
      for (let i = 0; i < n; i++) {
        const { documents } = await createSpec(tx, sctx, actor(), s.projectId, { name: `The ${NAMES[i]}`, type: 'feature', description: `The ${NAMES[i]} of the shop`, markdown: { requirements: REQUIREMENTS(NAMES[i]!, 30 + i), design: DESIGN(NAMES[i]!, 30 + i) } })
        out.push(documents.find((d) => d.kind === 'design')!.id)
      }
      return out
    },
    { userId: P.owner.userId },
  )
  const codeAt = commit('github', { [`${s.dir}/keep.ts`]: `${KEEP(n)}\n` })
  const m: Many = { ...s, designs, codeAt }
  const found = Array.from({ length: n }, (_, i) => foundIn(m, i))
  const by = o.found === 'automation' ? byAutomation(s, { commit: codeAt }) : byPullRequest(s, { commit: codeAt, number: 208, merged: o.merged ?? true })
  // a check reports at most so many at once
  for (let i = 0; i < n; i += 10) await record(s, by, ...found.slice(i, i + 10))
  await follows()
  return m
}
const KEEP = (n: number) => Array.from({ length: n }, (_, i) => `export const KEEP_${NAMES[i]!.toUpperCase()}_DAYS = ${29 + i}`).join('\n')
const foundIn = (s: Many, i: number) => ({
  question: `How long is each ${NAMES[i]} kept?`,
  passages: [{ documentId: s.designs[i]!, anchor: `Clean-up of the ${NAMES[i]}`, says: `The nightly job deletes each ${NAMES[i]} that nobody opened for ${30 + i} days.`, value: `${30 + i} days` }],
  code: [{ repositoryId: git.github, commit: s.codeAt, path: `${s.dir}/keep.ts`, lineFrom: i + 1, code: KEEP(NAMES.length).split('\n')[i]!, value: `${29 + i} days`, file: KEEP(s.designs.length).split('\n') }],
  opinion: { side: 'code' as const, reason: 'The pull request says so.' },
})
/** The agent brings each design it is asked for in line with the code, except of those it is told to leave. */
const oneLess = (...without: number[]): Script => (req) => {
  const left = without.map((i) => `each ${NAMES[i]} `)
  return answered({ places: placesIn(req.prompt).flatMap((p) => (left.some((l) => p.text.includes(l)) ? [] : [{ ...p, text: p.text.replace(/(\d+) days/, (_, d: string) => `${Number(d) - 1} days`) }])), left: [] })
}
const numbers = (all: { items: Array<{ number: number }> }) => all.items.map((d) => d.number).sort((a, b) => a - b)
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const jobs = async (s: Scene) => ((await w.t.admin`select id, status, error_code as "error" from agent_jobs where project_id = ${s.projectId} order by id`) as Array<{ id: string; status: string; error: string | null }>)

describe('the list', () => {
  test('all that is out of step in short lines, by what it is about, with the numbers of the filters', async () => {
    const s = await outOfStep(3)
    // a requirement too, and two documents that contradict each other without any code
    await record(s, byPullRequest(s, { number: 211 }), { question: 'How long is a basket kept?', passages: [{ documentId: s.requirements, anchor: '2.2', value: '90 days' }, { documentId: s.design, anchor: 'Clean-up of baskets', says: 'It deletes baskets that nobody opened for 90 days.', value: '90 days' }], code: [foundIn(s, 0).code[0]!] })
    await record(s, byAutomation(s), { question: 'How long does a session last?', passages: [{ documentId: s.requirements, anchor: '1.1', value: '30 minutes' }, { documentId: s.design, anchor: 'Sign-in', says: 'A session ends after 30 minutes.', value: '30 minutes' }], code: [] })
    // and two designs that contradict each other
    await record(s, byAutomation(s), { question: 'When does the job run?', passages: [{ documentId: s.designs[0]!, anchor: 'Clean-up of the basket', says: 'The nightly job deletes each basket', value: 'nightly' }, { documentId: s.design, anchor: 'Clean-up of baskets', says: 'The job clear-baskets runs every night.', value: 'every night' }], code: [] })
    await follows()
    // the words of a rule can be a paragraph: the line has their beginning, the difference all of them
    const paragraph = 'When a contract is a full year old and its premium was paid in time, the yearly run adds a bonus of 1.25 percent to its amount. '.repeat(4).trim()
    await w.t.admin`update drift_difference_places set anchor_text = ${paragraph} where org_id = ${A} and kind = 'requirement' and anchor = '2.2'`
    const all = await overview(s)
    const heading = all.items.find((d) => d.number === 4)!.sides.find((x) => x.kind === 'requirement')!.heading!
    expect([heading.length <= 200, heading.endsWith('…'), paragraph.startsWith(heading.slice(0, -1))]).toEqual([true, true, true])
    expect(all.items.map((d) => [d.number, d.group])).toEqual([[6, 'documents'], [5, 'requirements'], [4, 'requirements'], [3, 'designs'], [2, 'designs'], [1, 'designs']])
    expect(all.items.at(-1)).toMatchObject({
      question: 'How long is each basket kept?',
      state: 'open',
      waitsForMe: true,
      beforeMerge: false,
      opinion: 'code',
      pullRequest: 208,
      problem: null,
      decided: null,
      ended: null,
      itemKey: null,
      sides: [{ kind: 'design', value: '30 days', readable: true, document: { id: s.designs[0], kind: 'design', specTitle: 'The basket' }, heading: 'Clean-up of the basket' }, { kind: 'code', value: '29 days', readable: true, document: null, anchor: null, heading: null }],
    })
    expect(all.items.at(-1)!.asked).toMatchObject({ userId: P.owner.userId })
    expect(all.counts).toEqual({ mine: 6, waiting: 6, decided: 0, gone: 0 })
    // the same numbers as everywhere else
    const elsewhere = await counts(s, P.owner)
    expect(all.counts).toEqual({ mine: elsewhere.mine, waiting: elsewhere.waiting, decided: elsewhere.decided, gone: elsewhere.gone })
    expect(all.may).toEqual({ changeDesigns: true, makeItems: true })
    expect([(await overview(s, '', P.viewer)).may, (await overview(s, '', P.viewer)).counts.mine]).toEqual([{ changeDesigns: false, makeItems: false }, 0])

    // the filters
    await decide(s, P.owner, { answer: 'not_a_difference', reason: 'Only an example.' }, 5)
    await push(s, { [`${s.dir}/keep.ts`]: KEEP(3).replace('= 29', '= 30') })
    await follows()
    expect(numbers(await overview(s))).toEqual([2, 3, 4, 6])
    const decided = await overview(s, 'show=decided')
    expect(decided.items.map((d) => [d.number, d.state, d.decided?.by.userId])).toEqual([[5, 'not_a_difference', P.owner.userId]])
    const gone = await overview(s, 'show=gone')
    expect(gone.items.map((d) => [d.number, d.state, d.ended?.why])).toEqual([[1, 'gone', 'agree']])
    expect(gone.counts).toEqual({ mine: 4, waiting: 4, decided: 1, gone: 1 })
    expect(numbers(await overview(s, 'show=all'))).toEqual([1, 2, 3, 4, 5, 6])
    expect([numbers(await overview(s, 'show=mine')), numbers(await overview(s, 'show=mine', P.viewer))]).toEqual([[2, 3, 4, 6], []])
    // in pages
    const first = await overview(s, 'show=all&limit=2')
    const next = await overview(s, `show=all&limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`)
    expect([first.items.map((d) => d.number), next.items.map((d) => d.number)]).toEqual([[6, 5], [4, 3]])
  })

  test('only what a check found in a month, as the page of the automations counts it', async () => {
    const s = await outOfStep(2, { found: 'automation' })
    const month = new Date(w.clock.now).toISOString().slice(0, 7)
    const before = new Date(w.clock.now - 40 * 86_400_000).toISOString().slice(0, 7)
    expect([numbers(await overview(s, `show=all&foundIn=${month}`)), numbers(await overview(s, `show=all&foundIn=${before}`))]).toEqual([[1, 2], []])
    await w.t.admin`update drift_differences set created_at = ${new Date(`${before}-15T10:00:00Z`)} where project_id = ${s.projectId} and number = 1`
    expect([numbers(await overview(s, `show=all&foundIn=${month}`)), numbers(await overview(s, `show=all&foundIn=${before}`))]).toEqual([[2], [1]])
    // a link of years ago is still one; what is no month is refused
    expect([numbers(await overview(s, 'show=all&foundIn=2020-01')), numbers(await overview(s, 'show=all&foundIn=2099-12'))]).toEqual([[], []])
    for (const none of ['2026-13', '2026-1', 'soon']) expect(failure(await app.call(P.owner, 'GET', `${path(s, '/overview')}?foundIn=${none}`))).toEqual([400, 'validation_failed'])
    for (const wrong of ['2026-13', '26-01', 'x']) expect(failure(await app.call(P.owner, 'GET', path(s, `/overview?foundIn=${wrong}`)))).toEqual([400, 'validation_failed'])
  })

  test('is searched by the words of the question, of each side, its document and its file, and by the number; the numbers stay those of the project', async () => {
    const s = await outOfStep(3)
    const [basket, order, coupon] = NAMES as [string, string, string]
    const found = async (words: string, more = '') => {
      const all = await overview(s, `q=${encodeURIComponent(words)}${more}`)
      expect([words, all.matching, all.counts.waiting]).toEqual([words, all.items.length, 3])
      return numbers(all)
    }
    expect((await overview(s)).matching).toBeUndefined()
    // the question, what the design says, its document and its heading, what the code says and its file
    expect(await found(`each ${order} kept`)).toEqual([2])
    expect(await found('NIGHTLY 32')).toEqual([3])
    expect(await found(`clean-up ${basket}`)).toEqual([1])
    expect(await found(`KEEP_${coupon.toUpperCase()}`)).toEqual([3])
    expect(await found('keep.ts')).toEqual([1, 2, 3])
    // one word of the design and one of the code, in any order
    expect(await found(`keep.ts  deletes\t${order}`)).toEqual([2])
    expect([await found('#2'), await found(`#2 ${basket}`)]).toEqual([[2], []])
    // a sign of a pattern is a sign
    for (const sign of ['%', '_%', '\\', '"', '*']) expect([sign, await found(sign)]).toEqual([sign, []])
    // an apostrophe does not count (#2512): alone, nothing is typed yet
    expect(await found("'")).toEqual([1, 2, 3])
    expect(await found('_DAYS')).toEqual([1, 2, 3])
    expect(await found('zebra')).toEqual([])
    // with the other filters, and in pages: the number is the one of all pages
    const first = await overview(s, 'q=nightly&limit=2')
    expect([numbers(first), first.matching]).toEqual([[2, 3], 3])
    const second = await overview(s, `q=nightly&limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`)
    expect([numbers(second), second.matching, second.nextCursor]).toEqual([[1], 3, null])
    await decide(s, P.owner, { answer: 'not_a_difference', reason: 'Only an example.' }, 2)
    expect([numbers(await overview(s, 'q=nightly')), numbers(await overview(s, 'q=nightly&show=decided')), numbers(await overview(s, 'q=nightly&show=all')), numbers(await overview(s, 'q=nightly&show=mine', P.viewer))]).toEqual([[1, 3], [2], [1, 2, 3], []])
    // a document that was deleted is not named any more, so its name finds nothing
    const named = async () => numbers(await overview(s, `show=all&q=${encodeURIComponent(`the ${basket}`)}`))
    expect(await named()).toEqual([1])
    await w.t.admin`update spec_documents set title = 'Zebra' where id = ${s.designs[0]!}`
    expect(numbers(await overview(s, 'show=all&q=zebra'))).toEqual([1])
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${s.designs[0]!}`
    expect(numbers(await overview(s, 'show=all&q=zebra'))).toEqual([])
    for (const query of ['q=', 'q=%20%20', `q=${'x'.repeat(101)}`]) expect(failure(await app.call(P.owner, 'GET', path(s, `/overview?${query}`)))).toEqual([400, 'validation_failed'])
    expect(failure(await app.call(P.outsider, 'GET', path(s, '/overview?q=nightly')))).toEqual([404, 'not_found'])
  })

  test('says when a check looked at the code last, and at which commit', async () => {
    expect((await overview(await scene())).checked).toBeNull()
    // what a check found says that it looked, whether or not its run is there
    const s = await outOfStep(1)
    const found = (await overview(s)).checked
    expect(found).toEqual({ at: expect.any(String), commit: s.codeAt, commitUrl: `${gh.webUrl}/octo-org/shop/commit/${s.codeAt}`, repository: 'octo-org/shop', pullRequest: 208 })
    // what a person reported does not
    await w.t.admin`update drift_difference_findings set found_by = 'person', user_id = ${P.owner.userId} where project_id = ${s.projectId}`
    expect((await overview(s)).checked).toBeNull()
    await w.t.admin`update drift_difference_findings set found_by = 'pull_request', user_id = null, found_at = found_at - interval '3 hours' where project_id = ${s.projectId}`
    expect((await overview(s)).checked).toEqual({ ...found!, at: new Date(Date.parse(found!.at) - 3 * 3_600_000).toISOString() })
    const automation = await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/recommended-automations/detect-code-drift/add`, { repositoryId: git.github })
    expect(failure(automation)).toEqual([201])
    const ran = async (status: string, minutes: number, o: { commit?: string; skipped?: string; type?: string } = {}) => {
      const at = new Date(w.clock.now - minutes * 60_000)
      await w.t.admin`insert into automation_runs (id, org_id, automation_id, trigger_summary, effective_permissions, status, skipped_reason, created_at, started_at, finished_at)
        values (${Bun.randomUUIDv7()}, ${A}, ${automation.body.automation.id}, ${{ type: o.type ?? 'code_push', repositoryId: git.github, ...(o.commit ? { commit: o.commit } : {}) }}::jsonb, '{"agentTools":{}}'::jsonb, ${status}, ${o.skipped ?? null}, ${at}, ${at}, ${at})`
      return at.toISOString()
    }
    const first = await ran('succeeded', 90, { commit: s.commit })
    expect((await overview(s)).checked).toEqual({ at: first, commit: s.commit, commitUrl: `${gh.webUrl}/octo-org/shop/commit/${s.commit}`, repository: 'octo-org/shop', pullRequest: null })
    // a push that changed no linked file was looked at too; one that failed or was not looked at says nothing
    const second = await ran('skipped', 60, { commit: s.codeAt, skipped: 'no_linked_documents' })
    await ran('failed', 30, { commit: s.commit })
    await ran('skipped', 20, { commit: s.commit, skipped: 'org_paused' })
    expect((await overview(s)).checked).toMatchObject({ at: second, commit: s.codeAt })
    // the first run of all documents has no commit
    const all = await ran('succeeded', 10, { type: 'first_run' })
    expect((await overview(s)).checked).toEqual({ at: all, commit: null, commitUrl: null, repository: 'octo-org/shop', pullRequest: null })
    // the check of a pull request, once its agent was done
    const [job] = (await w.t.admin`insert into agent_jobs (id, org_id, project_id, kind, status, base_versions, source, max_cost_usd, created_at, finished_at) values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, 'drift_check', 'succeeded', '[]'::jsonb, 'person', 1, now(), now()) returning id`) as Array<{ id: string }>
    const pull = new Date(w.clock.now - 5 * 60_000)
    await w.t.admin`insert into drift_checks (id, org_id, project_id, repository_id, pr_number, head_sha, base_ref, status, repository_private, delivery_id, job_id, completed_at) values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${git.github}, 219, ${s.codeAt}, 'main', 'completed', true, 'dft-6', ${job!.id}, ${pull})`
    expect((await overview(s)).checked).toMatchObject({ at: pull.toISOString(), commit: s.codeAt, pullRequest: 219 })
  })

  test('nobody of another organisation gets it, and nothing answers while the switch is off', async () => {
    const s = await outOfStep(1)
    expect(failure(await app.call(P.outsider, 'GET', path(s, '/overview')))).toEqual([404, 'not_found'])
    expect(failure(await ask(s, 'text_wrong', [1], P.outsider))).toEqual([404, 'not_found'])
    expect((await off.call(P.owner, 'GET', path(s, '/overview'))).status).toBe(403)
    expect((await off.call(P.owner, 'POST', path(s, '/decide-together'), { answer: 'text_wrong', differences: [{ number: 1 }] })).status).toBe(403)
    expect((await one(s)).state).toBe('open')
  })

  test('500 rows are there in less than 300 ms', async () => {
    const s = await outOfStep(1)
    const [row] = (await w.t.admin`select id from drift_differences where project_id = ${s.projectId}`) as Array<{ id: string }>
    const columns = ((await w.t.admin`select column_name as c from information_schema.columns where table_name = 'drift_differences' and is_generated = 'NEVER'`) as Array<{ c: string }>).map((x) => x.c)
    const places = ((await w.t.admin`select column_name as c from information_schema.columns where table_name = 'drift_difference_places' and is_generated = 'NEVER'`) as Array<{ c: string }>).map((x) => x.c)
    const as = (c: string) => (c === 'id' ? 'x.id' : c === 'number' ? 'x.n' : c === 'question' ? "'Is number ' || x.n || ' the same?'" : `d."${c}"`)
    await w.t.admin.unsafe(`
      with x as (select gen_random_uuid() as id, n from generate_series(2, 500) n),
        made as (insert into drift_differences (${columns.map((c) => `"${c}"`).join(', ')}) select ${columns.map(as).join(', ')} from drift_differences d cross join x where d.id = '${row!.id}' returning id)
      insert into drift_difference_places (${places.map((c) => `"${c}"`).join(', ')}) select ${places.map((c) => (c === 'id' ? 'gen_random_uuid()' : c === 'difference_id' ? 'made.id' : `p."${c}"`)).join(', ')} from drift_difference_places p cross join made where p.difference_id = '${row!.id}'`)
    await w.t.admin`analyze drift_differences`
    const took: number[] = []
    for (let i = 0; i < 7; i++) {
      const at = performance.now()
      const all = await overview(s)
      took.push(performance.now() - at)
      expect([all.items.length, all.counts.waiting, all.items.every((d) => d.sides.length === 2)]).toEqual([500, 500, true])
    }
    took.sort((a, b) => a - b)
    console.info(`500 rows: ${took.map((t) => Math.round(t)).join(', ')} ms`)
    expect(took[3]!).toBeLessThan(300)
  })
})

describe('one answer for several designs', () => {
  test('13 designs with one press: one agent job, a suggestion for each, one review, and the list is empty', async () => {
    const s = await outOfStep(13)
    const before = await Promise.all(s.designs.map(textOf))
    const all = await overview(s)
    expect([all.items.length, all.items.every((d) => d.group === 'designs')]).toEqual([13, true])
    const asked = agent.requests.length
    const out = await together(s, 'text_wrong', all.items.map(({ number, version }) => ({ number, version })))
    expect([out.done.sort((a, b) => a - b), out.left, (await jobs(s)).map((j) => [j.id, j.status])]).toEqual([range(1, 13), [], [[out.jobId!, 'queued']]])
    const writing = await overview(s)
    // nothing waits for a decision, and still the sides say different things
    expect(writing.toPutRight).toEqual({ code: 0, documents: 13 })
    expect([writing.items, writing.counts, writing.atWork]).toEqual([[], { mine: 0, waiting: 0, decided: 13, gone: 0 }, [{ jobId: out.jobId!, by: { userId: P.owner.userId, name: expect.any(String) }, at: expect.any(String), status: 'writing', differences: 13, suggestions: 0, documents: 0, first: null, others: [], moreOthers: 0 }]])
    expect((await audited(s)).filter((x) => x.action === 'decided').map((x) => [x.actor, x.details.answer])).toEqual(range(1, 13).map(() => [P.owner.userId, 'text_wrong']))

    await agentWorks(oneLess())
    expect(agent.requests.length).toBe(asked + 1)
    const made = await suggestions(s)
    expect([made.length, new Set(made.map((x) => x.documentId)).size, made.every((x) => x.status === 'pending' && x.source === 'agent')]).toEqual([13, 13, true])
    // nothing changes by itself
    expect(await Promise.all(s.designs.map(textOf))).toEqual(before)
    const ready = await overview(s)
    expect(ready.atWork).toMatchObject([{ jobId: out.jobId!, status: 'waiting', differences: 13, suggestions: 13, documents: 13 }])
    expect(s.designs).toContain(ready.atWork[0]!.first!.id)
    // the requirements say the old thing too: nobody changes one in a group, and each is named
    const { others, moreOthers } = ready.atWork[0]!
    expect([others.length, moreOthers, others.every((o) => o.document!.kind === 'requirements' && o.test === null)]).toEqual([10, 3, true])
    expect((await one(s, others[0]!.number, P.owner)).changes!.left).toEqual([{ document: others[0]!.document!, why: '', isRequirement: true }])

    // the review goes through the documents of this job only
    const [other] = await suggestedByHand(s)
    const next = async (after?: string) => (await app.call(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/pending-suggestions?job=${out.jobId}&limit=1${after ? `&after=${after}` : ''}`)).body
    let at = await next()
    expect([at.total, at.place]).toEqual([13, null])
    const seen: string[] = []
    while (at.documents[0]) {
      const id = at.documents[0].documentId as string
      seen.push(id)
      for (const x of made.filter((m) => m.documentId === id)) await settleSuggestion(P.owner, x.id, 'accept')
      at = await next(id)
      expect(at.place).toEqual({ position: seen.length, documents: 13 })
    }
    expect([seen.sort(), seen.includes(other!)]).toEqual([[...s.designs].sort(), false])
    await stored()
    await follows()
    const end = await overview(s)
    expect([end.items, end.atWork, end.counts, end.toPutRight]).toEqual([[], [], { mine: 0, waiting: 0, decided: 0, gone: 13 }, { code: 0, documents: 0 }])
    expect((await Promise.all(s.designs.map(textOf))).every((text, i) => text.includes(`for ${29 + i} days`))).toBe(true)
  })

  test('2 of 13 could not be written: 11 are there, 2 are open again with the reason', async () => {
    const s = await outOfStep(13)
    await together(s, 'text_wrong', range(1, 13))
    await notified('specs.drift.differences_waiting')
    await agentWorks(oneLess(3, 7))
    const all = await overview(s)
    expect(all.items.map((d) => [d.number, d.state, d.problem])).toEqual([[8, 'open', 'nothing_written'], [4, 'open', 'nothing_written']])
    expect([all.counts, all.atWork.map((j) => [j.status, j.differences, j.suggestions])]).toEqual([{ mine: 2, waiting: 2, decided: 11, gone: 0 }, [['waiting', 11, 11]]])
    const again = await one(s, 4, P.owner)
    expect([again.openedAgain, again.changes, again.decision]).toEqual([{ by: 'suggestions', at: expect.any(String), problem: 'nothing_written' }, null, null])
    // they are answered again, and the reason goes
    expect(await together(s, 'text_wrong', [4, 8])).toMatchObject({ done: [4, 8], left: [] })
    expect((await overview(s, 'show=decided')).items.filter((d) => [4, 8].includes(d.number)).map((d) => d.problem)).toEqual([null, null])
    await agentWorks(oneLess())
    expect([(await suggestions(s)).length, (await overview(s)).items]).toEqual([13, []])
  })

  test('the agent fails, or somebody stops it: all of them are open again', async () => {
    const s = await outOfStep(3)
    await together(s, 'text_wrong', [1, 2, 3])
    await agentWorks(() => ({ reply: 'I could not do it.' }))
    const [failed] = await jobs(s)
    expect(failed).toMatchObject({ status: 'failed', error: 'no_verdict' })
    expect((await overview(s)).items.map((d) => [d.number, d.state, d.problem])).toEqual([[3, 'open', 'no_verdict'], [2, 'open', 'no_verdict'], [1, 'open', 'no_verdict']])
    expect((await one(s, 1, P.owner)).decision).toBeNull()

    const { jobId } = await together(s, 'text_wrong', [1, 2])
    expect(failure(await app.call(P.owner, 'POST', `${org()}/agent-jobs/${jobId}/cancel`))).toEqual([200])
    await follows()
    expect((await overview(s)).items.map((d) => [d.number, d.problem])).toEqual([[3, 'no_verdict'], [2, 'canceled'], [1, 'canceled']])
    expect(await suggestions(s)).toEqual([])
    // the answer for a single one stays, as before
    expect(failure(await decide(s, P.owner, { answer: 'text_wrong' }, 3))).toEqual([200])
    await agentWorks(() => ({ reply: 'I could not do it.' }))
    expect(await one(s, 3, P.owner)).toMatchObject({ state: 'text_wrong', changes: { status: 'failed' } })
  })

  test('one that is taken back while the agent writes gets nothing', async () => {
    const s = await outOfStep(3)
    await together(s, 'text_wrong', [1, 2, 3])
    expect(failure(await reopen(s, P.owner, 2))).toEqual([200])
    await follows()
    await agentWorks(oneLess())
    expect((await overview(s)).items.map((d) => [d.number, d.problem])).toEqual([[2, null]])
    expect((await suggestions(s)).filter((x) => x.status === 'pending').map((x) => x.documentId).sort()).toEqual([s.designs[0]!, s.designs[2]!].sort())
  })

  test('the same twice, and two people at the same moment: one answer, one job', async () => {
    const s = await outOfStep(5)
    const all = await Promise.all([ask(s, 'text_wrong', range(1, 5)), ask(s, 'text_wrong', range(1, 5)), ask(s, 'text_wrong', [5, 4, 3, 2, 1], P.admin), ask(s, 'text_wrong', [2, 3], P.editor)])
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200])
    const own = (await jobs(s)).map((j) => j.id)
    expect((await overview(s)).items).toEqual([])
    // whoever came first has all of them, or the other one what was left
    expect(own.length).toBeLessThanOrEqual(2)
    expect((await audited(s)).filter((x) => x.action === 'decided')).toHaveLength(5)
    for (const r of all) expect(r.body.left).toEqual([])
    const again = await together(s, 'text_wrong', range(1, 5))
    expect([again.done, own.includes(again.jobId!), (await jobs(s)).length]).toEqual([range(1, 5), true, own.length])
  })

  test('what somebody decided, what ended and what changed meanwhile is left, by name; the others are answered', async () => {
    const s = await outOfStep(6)
    const seen = new Map((await overview(s)).items.map((d) => [d.number, d.version]))
    expect(failure(await decide(s, P.admin, { answer: 'code_wrong' }, 1))).toEqual([200])
    await push(s, { [`${s.dir}/keep.ts`]: KEEP(6).replace('= 30', '= 31') })
    await follows()
    await w.t.admin`update drift_differences set version = version + 1 where project_id = ${s.projectId} and number = 3`
    const out = await together(s, 'text_wrong', [1, 2, 3, 4, 5, 99].map((number) => ({ number, version: seen.get(number) ?? 1 })))
    expect(out.done).toEqual([4, 5])
    expect(out.left).toEqual([
      { number: 1, reason: 'decided', by: expect.any(String) },
      { number: 2, reason: 'gone', by: null },
      { number: 3, reason: 'changed', by: null },
      { number: 99, reason: 'not_found', by: null },
    ])
    expect((await overview(s)).items.map((d) => d.number)).toEqual([6, 3])
    // none of them is left to answer
    const none = await together(s, 'text_wrong', [1, 2])
    expect([none.done, none.left.map((l) => l.reason), none.jobId, (await jobs(s)).length]).toEqual([[], ['decided', 'gone'], null, 1])
  })

  test('the agent cannot be asked: nothing is decided, and the person reads why', async () => {
    const s = await outOfStep(2)
    configureAgentJobs({ ...jobsEnv, config: { ...jobsEnv.config, orgDailyCostUsd: 0 } })
    try {
      const res = await ask(s, 'text_wrong', [1, 2])
      expect([res.status >= 400 && res.status < 500, typeof res.body.error.message]).toEqual([true, 'string'])
    } finally {
      configureAgentJobs(jobsEnv)
    }
    configureAgentJobs(null)
    try {
      expect(failure(await ask(s, 'text_wrong', [1, 2]))[1]).toBe('feature_disabled')
    } finally {
      configureAgentJobs(jobsEnv)
    }
    expect([(await overview(s)).items.map((d) => [d.state, d.problem]), await jobs(s)]).toEqual([[['open', null], ['open', null]], []])
    expect((await audited(s)).filter((x) => x.action === 'decided')).toEqual([])
  })

  test('what a pull request would bring is answered, and changed when it is merged', async () => {
    const s = await outOfStep(2, { merged: false })
    // it waits on the pull request, not in the list
    expect(numbers(await overview(s))).toEqual([])
    const all = await overview(s, 'show=all')
    expect(all.items.map((d) => [d.number, d.beforeMerge])).toEqual([[2, true], [1, true]])
    const out = await together(s, 'text_wrong', [1, 2])
    expect([out, await jobs(s)]).toEqual([{ done: [1, 2], left: [], jobId: null }, []])
  })

  test('a requirement never follows the code in a group, nor are contradicting documents decided in one', async () => {
    const s = await outOfStep(2)
    await record(s, byPullRequest(s, { number: 211 }), { question: 'How long is a basket kept?', passages: [{ documentId: s.requirements, anchor: '2.2', value: '90 days' }], code: [foundIn(s, 0).code[0]!] })
    await record(s, byAutomation(s), { question: 'How long does a session last?', passages: [{ documentId: s.requirements, anchor: '1.1', value: '30 minutes' }, { documentId: s.design, anchor: 'Sign-in', says: 'A session ends after 30 minutes.', value: '30 minutes' }], code: [] })
    const res = await ask(s, 'text_wrong', [1, 3, 2])
    expect([failure(res), res.body.error.details]).toEqual([[400, 'validation_failed'], [{ path: 'body.differences.1.number', message: expect.stringContaining('decided by itself') }]])
    expect(failure(await ask(s, 'text_wrong', [4]))).toEqual([400, 'validation_failed'])
    expect(failure(await ask(s, 'code_wrong', [1, 4]))).toEqual([400, 'validation_failed'])
    expect([numbers(await overview(s)), await jobs(s)]).toEqual([[1, 2, 3, 4], []])

    // items are made for all of them, the requirement among them
    const out = await together(s, 'code_wrong', [1, 2, 3])
    expect([out.done, out.left, out.jobId]).toEqual([[1, 2, 3], [], null])
    const decided = await overview(s, 'show=decided')
    expect(decided.items.map((d) => [d.number, d.state])).toEqual([[3, 'code_wrong'], [2, 'code_wrong'], [1, 'code_wrong']])
    expect(new Set(decided.items.map((d) => d.itemKey)).size).toBe(3)
    expect(decided.items.every((d) => /^DF\d+-\d+$/.test(d.itemKey!))).toBe(true)
    const again = await together(s, 'code_wrong', [1, 2, 3])
    expect([again.done, ((await w.t.admin`select count(*)::int as n from work_items where project_id = ${s.projectId}`) as Array<{ n: number }>)[0]!.n]).toEqual([[1, 2, 3], 3])
  })

  test('who may not answer one may not answer several; and wrong, empty and too large input is refused', async () => {
    const s = await outOfStep(1)
    for (const answer of ['text_wrong', 'code_wrong']) expect(failure(await ask(s, answer, [1], P.viewer))).toEqual([403, 'forbidden'])
    // a commenter answers what is about the work or the documents, as far as their role goes, in a group as for one
    for (const who of [P.commenter, P.editor, P.admin, P.owner, P.viewer]) {
      const alone = (await one(s, 1, who)).may
      expect((await overview(s, '', who)).may).toEqual({ changeDesigns: alone.textWrong, makeItems: alone.codeWrong })
    }
    for (const body of [{}, { answer: 'text_wrong', differences: [] }, { answer: 'not_a_difference', differences: [{ number: 1 }] }, { answer: 'text_wrong', differences: [{ number: 1 }, { number: 1 }] }, { answer: 'text_wrong', differences: [{ number: 0 }] }, { answer: 'text_wrong', differences: range(1, DIFFERENCE_LIMITS.together + 1).map((number) => ({ number })) }, { answer: 'text_wrong', differences: [{ number: 1 }], reason: 'x' }]) {
      expect(failure(await app.call(P.owner, 'POST', path(s, '/decide-together'), body))).toEqual([400, 'validation_failed'])
    }
    expect([(await one(s)).state, await jobs(s)]).toEqual(['open', []])
  })
})

/** A suggestion that is not of the group. */
async function suggestedByHand(s: Scene): Promise<string[]> {
  const res = await app.call(P.editor, 'POST', `${org()}/documents/${s.design}/suggestions`, { kind: 'replace', anchor: { quote: { exact: '90 days' } }, text: '80 days' })
  expect(failure(res)).toEqual([201])
  return [s.design]
}
