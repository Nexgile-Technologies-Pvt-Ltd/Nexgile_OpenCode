/**
 * QAL-2 on PostgreSQL, through the routes, with the fake GitHub: one mistake of the code is one piece of work (same-lines.ts), whether
 * two differences are about it, or a decision about a rule filed a bug for its lines before the answer or after it. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { OpenPointDetail, TestBug, WorkItemDetail, type OpenPoint } from '@nexgile/platform-client'
import { wordingKey } from '../../specs/rule-certainty.ts'
import { settleBugsOfItem } from '../../testing/bugs.ts'
import { testsJobEnv } from '../../testing/routes.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import type { WorldApp } from '../../../test/helpers/two-orgs.ts'
import { A, app, basket, byAutomation, code, CODE, commit, decide, deps, design, failure, nextTest, one, org, P, path, push, record, reopen, requirement, scene, w, write, DESIGN, REQUIREMENTS, type Diff, type Scene } from './differences-world.ts'
import { follows, later, startWorkWorld, stopWorkWorld } from './differences-work-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => startWorkWorld('dfl'), 120_000)
afterAll(stopWorkWorld, 60_000)
beforeEach(nextTest)

// ── helpers ─────────────────────────────────────────────────────────────────

const ok = (res: { status: number; body: any }, status = 200) => {
  expect([res.status, res.body?.error ?? null]).toEqual([status, null])
  return res.body
}
const codeWrong = async (s: Scene, number = 1, more: object = {}, who = P.editor): Promise<Diff> => ok(await decide(s, who, { answer: 'code_wrong', ...more }, number))
const itemOf = async (key: string) => WorkItemDetail.parse((await app.call(P.viewer, 'GET', `${org()}/work-items/${key}`)).body)
const change = async (key: string, body: object) => ok(await app.call(P.owner, 'PATCH', `${org()}/work-items/${key}`, { version: (await itemOf(key)).version, ...body }))
const comments = async (key: string) => ((await app.call(P.viewer, 'GET', `${org()}/work-items/${key}/comments`)).body.items as Array<{ body: string }>).map((c) => c.body)
const items = async (s: Scene) => ((await w.t.admin`select number, status from work_items where project_id = ${s.projectId} order by number`) as Array<{ number: number; status: string }>).map((i) => `${i.number} ${i.status}`)
const bugOf = async (id: string) => TestBug.parse((await app.call(P.viewer, 'GET', `${org()}/test-bugs/${id}`)).body.bug)
/** How a bug stands: its status, and the work items it is planned in. */
const planned = async (id: string) => {
  const b = await bugOf(id)
  return [b.status, ...b.workItems.map((i) => i.key)]
}
const appWithout = async (flag: string): Promise<WorldApp> => {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[flag, { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  return w.app({ deps: { gitTokens: deps.gitTokens, flags } })
}

const RIGHT = 'Saved baskets are kept for 90 days'
const points = (s: Scene, rest = '') => `${org()}/spec-projects/${s.projectId}/open-points${rest}`
const decidePoint = async (s: Scene, point: OpenPoint, body: Record<string, unknown>): Promise<OpenPoint> =>
  OpenPointDetail.parse(ok(await app.call(P.editor, 'POST', points(s, `/${point.number}/decisions`), { updatedAt: point.updatedAt, reason: 'The law', ...body }))).point
/** "Fix the code" at an oddity whose lines are those of the constant: its bug. */
async function fixed(s: Scene, o: { right?: string; code?: Record<string, unknown> } = {}): Promise<{ id: string; key: string; point: number }> {
  const made = ok(await app.call(P.editor, 'POST', points(s), { kind: 'oddity', title: 'The night job counts sixty days', sides: [], code: [{ path: s.file, lineFrom: 6, lineTo: 6, ...o.code }] }), 201)
  const done = await decidePoint(s, OpenPointDetail.parse(made).point, { outcome: 'fix', right: o.right ?? RIGHT })
  return { id: done.fix!.bug!.id, key: done.fix!.bug!.key, point: done.number }
}
/** A rule of a feature that rests on the whole job, as an agent that read the code writes it down. */
async function ruleOnLines(s: Scene, o: { text?: string; path?: string } = {}): Promise<{ id: string; documentId: string; text: string }> {
  const text = 'Saved baskets are deleted after 60 days.'
  const name = `clean-up-${Bun.randomUUIDv7().slice(-6)}`
  const documentId = ok(await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/documents`, { kind: 'feature', name, title: 'Clean-up' }), 201).id as string
  await write(documentId, `# Clean-up\n\n## Requirements\n\n- REQ-CLN-001: ${text}\n`)
  const rules = (await app.call(P.viewer, 'GET', `${org()}/documents/${documentId}/rules`)).body.items as Array<{ id: string }>
  const source = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  await w.t.admin`
    insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
    values (${source}, ${A}, ${s.projectId}, ${documentId}, 'REQ-CLN-001', ${text}, 'code', ${wordingKey(text)}, 'agent', ${at}, ${at})`
  await w.t.admin`
    insert into requirement_source_code (source_id, org_id, project_id, repository, repository_id, path, line_from, line_to, commit_sha, lines, state, checked_at)
    values (${source}, ${A}, ${s.projectId}, 'octo-org/shop', ${s.at}, ${o.path ?? s.file}, 4, 12, ${s.commit}, ${o.text ?? CODE().split('\n').slice(3, 12).join('\n')}, 'checked', ${at})`
  return { id: rules[0]!.id, documentId, text }
}
/** Number 1: the second criterion and the constant, which is wrong. Nothing of it was answered. */
async function first(): Promise<Scene> {
  const s = await scene()
  expect((await record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))).map((r) => r.is)).toEqual(['new'])
  return s
}
/** Number 2: the same criterion, and the same wrong value in another file. */
async function second(s: Scene): Promise<string> {
  const file = `${s.dir}/letters.ts`
  const at = commit(s.host, { [file]: 'export const LETTER_DAYS = 60\n' })
  const lines = { repositoryId: code(s).repositoryId, commit: at, path: file, lineFrom: 1, code: 'export const LETTER_DAYS = 60', value: '60 days' }
  expect((await record(s, byAutomation(s, { commit: at }), basket(s, { question: 'When is the letter sent?', passages: [requirement(s)], code: [lines] }))).map((r) => [r.is, 'number' in r && r.number])).toEqual([['new', 2]])
  return file
}

// ── two differences ─────────────────────────────────────────────────────────

describe('two differences about one mistake', () => {
  test('the second answer joins the bug of the first one: its page says so before, and the bug gets what it is about', async () => {
    const s = await first()
    const file = await second(s)
    expect((await one(s, 2, P.editor)).plan).toMatchObject({ item: null })
    expect((await one(s, 2, P.editor)).plan).not.toHaveProperty('joins')
    const made = await codeWrong(s)
    expect((await one(s, 2, P.editor)).plan).toMatchObject({ item: null, joins: { key: made.item!.key, difference: 1 } })
    const d = await codeWrong(s, 2)
    expect([d.item!.key, d.state]).toEqual([made.item!.key, 'code_wrong'])
    expect(await items(s)).toEqual(['1 backlog'])
    const [said, ...more] = await comments(made.item!.key)
    expect(more).toEqual([])
    for (const words of ['[Difference 2](', '/differences/2)', 'When is the letter sent?', '> The shop SHALL keep a saved basket for 90 days.', `[\`${file}\`, line 1](`, 'decided that the code is wrong']) expect(said).toContain(words)
    // its own words and its criterion stay, and there is one draft of a test
    expect(await itemOf(made.item!.key)).toMatchObject({ title: made.item!.title, requirementIds: ['2.2'] })
    expect([d.test?.id, (await w.t.admin`select 1 from test_cases where project_id = ${s.projectId}`).length]).toEqual([made.test!.id, 1])
  })

  test('of two criteria: the bug names both, and each has its draft of a test', async () => {
    const s = await first()
    // the third criterion said something else when it was found
    await write(s.requirements, REQUIREMENTS().replace('2.3 The shop SHALL delete a saved basket 90 days', '2.3 The shop SHALL delete a saved basket 80 days'))
    expect((await record(s, byAutomation(s), basket(s, { question: 'When is it deleted?', passages: [requirement(s, '2.3', { value: '80 days' })] }))).map((r) => 'number' in r && r.number)).toEqual([2])
    const made = await codeWrong(s)
    expect((await one(s, 2, P.editor)).plan).not.toHaveProperty('joins')
    await write(s.requirements, REQUIREMENTS())
    await follows()
    expect((await one(s, 2, P.editor)).places[0]).toMatchObject({ value: '90 days' })
    expect((await one(s, 2, P.editor)).plan).toMatchObject({ joins: { key: made.item!.key, difference: 1 }, test: 'draft' })
    const d = await codeWrong(s, 2)
    expect(d.item!.key).toBe(made.item!.key)
    expect((await itemOf(d.item!.key)).requirementIds).toEqual(['2.2', '2.3'])
    expect([d.test === null, d.test?.id === made.test!.id, (await w.t.admin`select 1 from test_cases where project_id = ${s.projectId}`).length]).toEqual([false, false, 2])
  })

  test('one is taken back: the bug stays for the other, with a word about it; answered again, it joins again', async () => {
    const s = await first()
    await second(s)
    const key = (await codeWrong(s)).item!.key
    await codeWrong(s, 2)
    expect((await reopen(s, P.editor, 2)).status).toBe(200)
    expect(await items(s)).toEqual(['1 backlog'])
    expect((await comments(key)).at(-1)).toMatch(/\[difference 2\]\(\S+\/differences\/2\) is open again\. \[Difference 1\]\(\S+\/differences\/1\) is about the same mistake and still waits for this item\.$/)
    expect((await one(s, 2, P.editor)).plan).toMatchObject({ item: null, joins: { key, difference: 1 } })
    expect((await codeWrong(s, 2)).item!.key).toBe(key)
    // the one it was made for is taken back too: the other one still needs it
    expect((await reopen(s, P.editor, 1)).status).toBe(200)
    expect((await comments(key)).at(-1)).toContain('[Difference 2](')
    expect(await items(s)).toEqual(['1 backlog'])
    expect(await one(s, 2)).toMatchObject({ state: 'code_wrong', item: { key } })
    // and its own bug is there for it still
    expect((await one(s, 1, P.editor)).plan).toMatchObject({ item: { key } })
    expect((await codeWrong(s)).item!.key).toBe(key)
    expect(await items(s)).toEqual(['1 backlog'])
  })

  test('all are taken back: the last one takes the bug and the drafts of tests along, in either order; a word of a person keeps it', async () => {
    for (const [order, says] of [[[1, 2], false], [[2, 1], false], [[1, 2], true]] as const) {
      const s = await first()
      await write(s.requirements, REQUIREMENTS().replace('2.3 The shop SHALL delete a saved basket 90 days', '2.3 The shop SHALL delete a saved basket 80 days'))
      await record(s, byAutomation(s), basket(s, { question: 'When is it deleted?', passages: [requirement(s, '2.3', { value: '80 days' })] }))
      await write(s.requirements, REQUIREMENTS())
      await follows()
      const key = (await codeWrong(s)).item!.key
      expect((await codeWrong(s, 2)).item!.key).toBe(key)
      const drafts = async () => (await w.t.admin`select 1 from test_cases where project_id = ${s.projectId} and deleted_at is null`).length
      expect(await drafts()).toBe(2)
      if (says) ok(await app.call(P.editor, 'POST', `${org()}/work-items/${key}/comments`, { body: 'I look at it today' }), 201)
      expect((await reopen(s, P.editor, order[0])).status).toBe(200)
      expect([await items(s), await drafts()]).toEqual([['1 backlog'], 2])
      expect((await reopen(s, P.editor, order[1])).status).toBe(200)
      expect([await items(s), await drafts()]).toEqual(says ? [['1 backlog'], 2] : [['1 canceled'], 0])
      if (says) expect((await comments(key)).at(-1)).toMatch(/\[difference 2\]\(\S+\) is open again\. Wait for the new answer before you go on\.$/)
      // the one it was made for takes it up again, the other one joins
      expect([(await codeWrong(s)).item!.key, (await codeWrong(s, 2)).item!.key, await items(s)]).toEqual([key, key, ['1 backlog']])
    }
  })

  test('the first is answered with other words now: its bug belongs to the other one, so it gets one of its own', async () => {
    const s = await scene()
    await write(s.design, DESIGN('80 days'))
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s), design(s, { value: '80 days', says: 'It deletes baskets that nobody opened for 80 days.' })] }))
    await second(s)
    const key = (await codeWrong(s, 1, { right: 1 })).item!.key
    expect((await codeWrong(s, 2)).item!.key).toBe(key)
    const title = (await itemOf(key)).title
    expect((await reopen(s, P.editor, 1)).status).toBe(200)
    const again = await codeWrong(s, 1, { right: 2 })
    expect([again.item!.key === key, again.item!.title]).toEqual([false, 'The code says 60 days, not 80 days: How long is a basket kept?'])
    expect([(await itemOf(key)).title, await items(s)]).toEqual([title, ['1 backlog', '2 backlog']])
  })

  test('how it ends: canceled, both are open again; done, the one that is not repaired is open again', async () => {
    const s = await first()
    await second(s)
    const key = (await codeWrong(s)).item!.key
    await codeWrong(s, 2)
    await change(key, { status: 'canceled' })
    await follows()
    expect([(await one(s, 1)).state, (await one(s, 2)).state]).toEqual(['open', 'open'])

    const again = (await codeWrong(s)).item!.key
    expect((await codeWrong(s, 2)).item!.key).toBe(again)
    await change(again, { status: 'in_progress' })
    await push(s, { [s.file]: CODE(90) })
    await change(again, { status: 'done' })
    await follows()
    expect([(await one(s, 1)).state, (await one(s, 2)).state]).toEqual(['gone', 'code_wrong'])
    await later()
    expect(await one(s, 2)).toMatchObject({ state: 'open', waits: true })
    // that one is done: the next answer makes a new bug
    expect((await one(s, 2, P.editor)).plan).not.toHaveProperty('joins')
    expect((await codeWrong(s, 2)).item!.key).not.toBe(again)
  })

  test('one that somebody works on is joined, one that is done or canceled is not; and its own canceled one is left for it', async () => {
    const s = await first()
    await second(s)
    const own = (await codeWrong(s, 2)).item!.key
    expect((await reopen(s, P.editor, 2)).status).toBe(200)
    expect(await items(s)).toEqual(['1 canceled'])
    const key = (await codeWrong(s)).item!.key
    // without the other one its own came back
    expect(key).not.toBe(own)
    await change(key, { status: 'in_progress' })
    expect((await one(s, 2, P.editor)).plan).toMatchObject({ item: null, joins: { key, status: 'in_progress', difference: 1 } })
    expect((await codeWrong(s, 2)).item!.key).toBe(key)
    expect(await items(s)).toEqual(['1 canceled', '2 in_progress'])
  })

  test('answered together, or by two people at one moment: one bug', async () => {
    const s = await first()
    await second(s)
    const out = ok(await app.call(P.editor, 'POST', path(s, '/decide-together'), { answer: 'code_wrong', differences: [{ number: 1 }, { number: 2 }] }))
    expect(out).toMatchObject({ done: [1, 2] })
    expect([(await one(s, 1)).item!.key, await items(s)]).toEqual([(await one(s, 2)).item!.key, ['1 backlog']])
    for (let i = 0; i < 4; i++) {
      const t = await first()
      await second(t)
      const both = await Promise.all([codeWrong(t), codeWrong(t, 2, {}, P.owner)])
      expect(new Set(both.map((d) => d.item!.key)).size).toBe(1)
      expect(await items(t)).toEqual(['1 backlog'])
    }
  })

  /** Each is another mistake than that of number 1. */
  const OTHER: Record<string, (s: Scene) => Promise<number>> = {
    'another passage beside another place': async (s) => {
      const at = commit(s.host, { [`${s.dir}/other.ts`]: 'export const OTHER_DAYS = 60\n' })
      const [r] = await record(s, byAutomation(s, { commit: at }), basket(s, { passages: [requirement(s, '2.3')], code: [{ ...code(s, { commit: at }), path: `${s.dir}/other.ts`, lineFrom: 1, code: 'export const OTHER_DAYS = 60', file: undefined }] }))
      return (r as { number: number }).number
    },
    'the same lines, of which nobody said what the passage comes to': async (s) => ((await record(s, byAutomation(s), basket(s, { passages: [requirement(s, '2.3', { value: null })] })))[0] as { number: number }).number,
    'the same passage beside another wrong value': async (s) => {
      const at = commit(s.host, { [`${s.dir}/other.ts`]: 'export const OTHER_DAYS = 45\n' })
      const [r] = await record(s, byAutomation(s, { commit: at }), basket(s, { passages: [requirement(s)], code: [{ ...code(s, { commit: at }), path: `${s.dir}/other.ts`, lineFrom: 1, code: 'export const OTHER_DAYS = 45', value: '45 days', file: undefined }] }))
      return (r as { number: number }).number
    },
  }
  test.each(Object.keys(OTHER))('another mistake has a bug of its own: %s', async (name) => {
    const s = await first()
    expect(await OTHER[name]!(s)).toBe(2)
    const key = (await codeWrong(s)).item!.key
    expect((await one(s, 2, P.editor)).plan).not.toHaveProperty('joins')
    expect((await codeWrong(s, 2)).item!.key).not.toBe(key)
    expect(await items(s)).toEqual(['1 backlog', '2 backlog'])
  })

  test('where people see code by their own access, the word about it names no file', async () => {
    const s = await first()
    const file = await second(s)
    await w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access, updated_at) values (${A}, true, now()) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      const key = (await codeWrong(s)).item!.key
      await codeWrong(s, 2)
      const [said] = await comments(key)
      expect([said!.includes(file), said!.includes('LETTER_DAYS'), said!.includes('/differences/2)')]).toEqual([false, false, true])
    } finally {
      await w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${A}`
    }
  })
})

// ── the bug of a decision ───────────────────────────────────────────────────

describe('a decision filed a bug for these lines', () => {
  test('before the answer: the bug is planned in the work item of the answer, and is resolved with it', async () => {
    const s = await first()
    const bug = await fixed(s)
    expect(await planned(bug.id)).toEqual(['unresolved'])
    const { plan } = await one(s, 1, P.editor)
    expect(plan).toMatchObject({ item: null, bugs: [{ id: bug.id, key: bug.key, openPoint: bug.point }], plansBugs: true })
    expect(plan).not.toHaveProperty('joins')
    const d = await codeWrong(s)
    expect(await planned(bug.id)).toEqual(['planned', d.item!.key])
    await change(d.item!.key, { status: 'done' })
    expect(await w.t.db.withOrg(A, (tx) => settleBugsOfItem(tx, testsJobEnv(deps), d.item!.id, { chainDepth: 0 }))).toBe(1)
    expect((await bugOf(bug.id)).status).toBe('resolved')
  })

  test('taken back at once: the work item is canceled, and the bug is planned nowhere, since its decision still counts', async () => {
    const s = await first()
    const bug = await fixed(s)
    const d = await codeWrong(s)
    expect((await reopen(s, P.editor)).status).toBe(200)
    expect([await planned(bug.id), await items(s)]).toEqual([['unresolved'], ['1 canceled']])
    // answered the same way again: both are back
    expect((await codeWrong(s)).item!.key).toBe(d.item!.key)
    expect([await planned(bug.id), await items(s)]).toEqual([['planned', d.item!.key], ['1 backlog']])
  })

  test('a person planned a bug of their own in it: it is not canceled with the answer', async () => {
    const s = await first()
    const d = await codeWrong(s)
    const own = ok(await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/test-bugs`, { title: 'Gone too early', description: 'My basket went' }), 201).bug as { id: string }
    ok(await app.call(P.editor, 'POST', `${org()}/test-bugs/${own.id}/work-items`, { workItem: d.item!.key }), 201)
    expect((await reopen(s, P.editor)).status).toBe(200)
    expect([await planned(own.id), await items(s)]).toEqual([['planned', d.item!.key], ['1 backlog']])
  })

  test('it is planned already: the answer joins that work item, whose words stay', async () => {
    const s = await first()
    const bug = await fixed(s)
    ok(await app.call(P.editor, 'POST', `${org()}/test-bugs/${bug.id}/work-items`, { create: true }), 201)
    const [, key] = await planned(bug.id)
    const before = await itemOf(key!)
    expect((await one(s, 1, P.editor)).plan).toMatchObject({ joins: { key, difference: null }, bugs: [{ key: bug.key }] })
    const d = await codeWrong(s)
    expect([d.item!.key, await items(s)]).toEqual([key!, ['1 backlog']])
    expect(await itemOf(key!)).toMatchObject({ title: before.title, description: before.description })
    expect((await comments(key!))[0]).toContain('[Difference 1](')
    // taken back: what it was made for is still to be done
    expect((await reopen(s, P.editor)).status).toBe(200)
    expect([await planned(bug.id), await items(s)]).toEqual([['planned', key!], ['1 backlog']])
    expect((await comments(key!)).at(-1)).toMatch(/is open again\. What else this item is for is still to be done\.$/)
  })

  test('after the answer: the new bug is planned in the work item that is there', async () => {
    const s = await first()
    const { item } = await codeWrong(s)
    const bug = await fixed(s)
    expect(await planned(bug.id)).toEqual(['unresolved'])
    await follows()
    expect(await planned(bug.id)).toEqual(['planned', item!.key])
    // a bug that a person files is theirs to plan
    const own = ok(await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/test-bugs`, { title: RIGHT, description: 'const KEEP_DAYS = 60' }), 201).bug as { id: string }
    await follows()
    expect(await planned(own.id)).toEqual(['unresolved'])
  })

  test('a rule that rests on the whole routine: by "Fix the code" at its open point, and by "The handbook is right"', async () => {
    const s = await first()
    const rule = await ruleOnLines(s)
    const point = OpenPointDetail.parse(ok(await app.call(P.editor, 'POST', points(s), { kind: 'behaviour', title: 'Sixty or ninety?', ruleId: rule.id, sides: [{ target: { kind: 'statement', statement: 'The law says ninety' } }] }), 201)).point
    const done = await decidePoint(s, point, { outcome: 'fix', rule: rule.text, right: 'Saved baskets are deleted after ninety days.' })
    const bug = done.fix!.bug!
    expect((await one(s, 1, P.editor)).plan).toMatchObject({ bugs: [{ id: bug.id, key: bug.key, openPoint: point.number }] })
    const d = await codeWrong(s)
    expect(await planned(bug.id)).toEqual(['planned', d.item!.key])

    // a decision about an old document has no open point
    const t = await first()
    const old = await ruleOnLines(t)
    const filed = ok(await app.call(P.editor, 'POST', `${org()}/spec-projects/${t.projectId}/test-bugs`, { title: 'The code should do what the handbook says: a basket is kept for 90 days', description: 'Decided in Old specs' }), 201).bug as { id: string; key: string }
    await w.t.admin`
      insert into old_spec_decisions (id, org_id, project_id, kind, outcome, reason, old_keys, now_side, rule_id, document_id, bug_id, decided_by)
      values (${Bun.randomUUIDv7()}, ${A}, ${t.projectId}, 'value', 'handbook', 'The law', '{a}', 'said', ${old.id}, ${old.documentId}, ${filed.id}, ${P.editor.userId})`
    expect((await one(t, 1, P.editor)).plan).toMatchObject({ bugs: [{ id: filed.id, openPoint: null }] })
    const e = await codeWrong(t)
    expect(await planned(filed.id)).toEqual(['planned', e.item!.key])
  })

  /** Each filed a bug that is about something else, or that nobody waits for. */
  const NOT: Record<string, (s: Scene) => Promise<unknown>> = {
    'something else is right there': (s) => fixed(s, { right: 'Saved baskets are kept for 80 days' }),
    'other lines of the file': (s) => fixed(s, { code: { lineFrom: 4, lineTo: 4 } }),
    'the same lines in another file': async (s) => {
      const file = `${s.dir}/copy.ts`
      commit(s.host, { [file]: CODE() })
      return fixed(s, { code: { path: file } })
    },
    'the bug is resolved': async (s) => {
      const { id } = await fixed(s)
      ok(await app.call(P.editor, 'PATCH', `${org()}/test-bugs/${id}`, { version: (await bugOf(id)).version, status: 'resolved' }))
    },
    'the bug is declined': async (s) => {
      const { id } = await fixed(s)
      ok(await app.call(P.editor, 'PATCH', `${org()}/test-bugs/${id}`, { version: (await bugOf(id)).version, status: 'declined', declinedReason: 'No' }))
    },
    'the bug was deleted': async (s) => expect((await app.call(P.owner, 'DELETE', `${org()}/test-bugs/${(await fixed(s)).id}`)).status).toBe(200),
    'the decision was to keep it': async (s) => {
      const made = ok(await app.call(P.editor, 'POST', points(s), { kind: 'oddity', title: `${RIGHT} in one country`, sides: [], code: [{ path: s.file, lineFrom: 6, lineTo: 6 }] }), 201)
      await decidePoint(s, OpenPointDetail.parse(made).point, { outcome: 'keep' })
    },
    'a rule whose lines say something else': async (s) => {
      const rule = await ruleOnLines(s, { text: 'const DAY_MS = 24 * 60 * 60 * 1000' })
      const point = OpenPointDetail.parse(ok(await app.call(P.editor, 'POST', points(s), { kind: 'behaviour', title: 'Sixty or ninety?', ruleId: rule.id, sides: [{ target: { kind: 'statement', statement: 'The law says ninety' } }] }), 201)).point
      await decidePoint(s, point, { outcome: 'fix', rule: rule.text, right: 'Saved baskets are deleted after 90 days.' })
    },
  }
  test.each(Object.keys(NOT))('is left alone: %s', async (name) => {
    const s = await first()
    await NOT[name]!(s)
    expect((await one(s, 1, P.editor)).plan).not.toHaveProperty('bugs')
    const d = await codeWrong(s)
    await follows()
    expect((await w.t.admin`select 1 from test_bug_work_items where project_id = ${s.projectId}`).length).toBe(0)
    expect([d.item === null, (await items(s)).length]).toEqual([false, 1])
  })

  test('tests are off for the person: the page names the bug and does not promise more; the answer makes its work item', async () => {
    const s = await first()
    const bug = await fixed(s)
    const without = await appWithout('specs.tests')
    const plan = (await without.call(P.editor, 'GET', path(s, '/1'))).body.plan
    expect(plan).toMatchObject({ bugs: [{ key: bug.key }], plansBugs: false, test: null })
    expect(failure(await without.call(P.editor, 'POST', path(s, '/1/decide'), { answer: 'code_wrong' }))).toEqual([200])
    expect([await planned(bug.id), await items(s)]).toEqual([['unresolved'], ['1 backlog']])
  })
})
