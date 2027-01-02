/** PRV-2 (#2477) on a real PostgreSQL, with a model that does what each test says: questions whose answer somebody knows, who sees them, and what becomes of them when they are asked again. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { MAP_QUALITY_LIMITS, type MapKnownNew, RIGHT_IDS } from '@nexgile/platform-client'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { from, WORDS } from '../../__tests__/company-world.ts'
import { askTheMap } from '../../ask/answer.ts'
import { MEASURE_JOB } from '../order.ts'
import { lookForMeasures, workOnMeasure } from '../work.ts'
import { count, type QualityWorld, qualityWorld } from './quality-world.ts'

let q: QualityWorld
let P: QualityWorld['P']
beforeAll(async () => { q = await qualityWorld(); P = q.P }, 120_000)
afterAll(async () => { await q?.close() }, 60_000)
beforeEach(() => q.clean())

const number = (is: string, also: string[] = []): MapKnownNew => ({ kind: 'number', is, also })
const CUSTOMERS = 'How many customers do we have?'
const CITIES = 'How many customers does each city have?'
const SALARIES = 'How much do we pay our people?'
const BY_CITY = count({ sql: 'select city, count(*) as n from sales.customers group by city order by city', check_sql: null, no_check: 'It is counted in one way only', row: 'all', label_column: 'city', value_column: 'n' })
const audits = async () => ((await q.w.w.t.admin`select action, actor_id as "actorId", target_type as "targetType", target_id as "targetId", details from audit_events where action like 'company_map.%' order by occurred_at, id`) as unknown as Array<Record<string, any>>).map((row) => ({ ...row }))

describe('a question whose answer somebody knows', () => {
  test('is written down, changed and taken away, and the audit log says so without its words and its answer', async () => {
    await q.w.w.t.admin`delete from audit_events where action like 'company_map.%'`.catch(() => undefined)
    const before = (await audits()).length
    const added = await q.add(CUSTOMERS, number('200'), { sources: ['shop', 'shop'] })
    expect(added).toMatchObject({ question: CUSTOMERS, known: { kind: 'number', is: '200', also: [] }, sources: [{ key: 'shop', name: 'shop' }], revision: 1, addedBy: { id: P.editor.userId }, last: null })
    const changed = await q.ok<typeof added>(q.send(P.admin, 'PATCH', `/questions/${added.id}`, { question: `${CUSTOMERS} `, known: number('4711.5'), sources: ['shop'], seen: 1 }))
    expect(changed).toMatchObject({ question: CUSTOMERS, known: { is: '4711.5' }, revision: 2 })
    expect((await q.questions()).items).toEqual([changed])
    expect(await q.ok<{ removed: true }>(q.send(P.editor, 'DELETE', `/questions/${added.id}`))).toEqual({ removed: true })
    expect((await q.questions()).items).toEqual([])
    const rows = (await audits()).slice(before)
    expect(rows.map(({ action, actorId, targetId, details }) => [action, actorId, targetId, details])).toEqual([
      ['company_map.question_added', P.editor.userId, added.id, { known: 'number', sources: ['shop'] }], ['company_map.question_changed', P.admin.userId, added.id, { known: 'number', sources: ['shop'] }], ['company_map.question_removed', P.editor.userId, added.id, {}],
    ])
    expect(JSON.stringify(rows)).not.toMatch(/4711|customers do we/)
  })

  test('the same one sent twice, also at the same moment, is there once, and another one with its id is refused', async () => {
    const body = { id: Bun.randomUUIDv7(), question: CUSTOMERS, known: number('200'), sources: ['shop'] }
    const answers = await Promise.all([1, 2, 3].map(() => q.send(P.editor, 'POST', '/questions', body)))
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200])
    expect((await q.questions()).items).toHaveLength(1)
    expect(await q.send(P.admin, 'POST', '/questions', body)).toMatchObject({ status: 409, body: { error: { details: { reason: 'id_taken' } } } })
    expect(await q.send(P.editor, 'POST', '/questions', { ...body, question: 'Another one?' })).toMatchObject({ status: 409 })
  })

  test('two people change it at the same moment: the second one is told, and nothing is overwritten', async () => {
    const { id } = await q.add(CUSTOMERS, number('200'))
    const change = (who: Person, is: string) => q.send(who, 'PATCH', `/questions/${id}`, { question: CUSTOMERS, known: number(is), sources: ['shop'], seen: 1 })
    const answers = await Promise.all([change(P.editor, '1'), change(P.admin, '2')])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(answers.find(({ status }) => status === 409)!.body).toMatchObject({ error: { details: { reason: 'changed' } } })
    expect((await q.questions()).items[0]).toMatchObject({ revision: 2, known: { is: answers[0]!.status === 200 ? '1' : '2' } })
  })

  test('only who may ask all of its sources sees it, and for everybody else nothing says that there is one', async () => {
    const both = await q.add('What did the customers pay?', number('1234.56'), { who: q.fiona, sources: ['shop', 'finance'] })
    const none = await q.add(SALARIES, { kind: 'none' }, { sources: [] })
    expect((await q.questions(q.fiona)).items.map(({ id }) => id)).toEqual([none.id, both.id])
    for (const who of [P.editor, P.viewer]) {
      const [list, page, change, gone] = await Promise.all([
        q.send(who, 'GET', '/questions'), q.send(who, 'GET', ''), q.send(P.editor, 'PATCH', `/questions/${both.id}`, { question: 'x', known: number('1'), sources: ['shop'], seen: 1 }), q.send(P.editor, 'DELETE', `/questions/${both.id}`),
      ])
      expect(list.body.items.map(({ id }: { id: string }) => id)).toEqual([none.id])
      expect(page.body).toMatchObject({ questions: 1, counts: { answers: { of: 0 }, refusals: { of: 0 }, notMeasured: 1 } })
      expect([change.status, gone.status]).toEqual([404, 404])
      for (const { text } of [list, page, change, gone]) expect(text).not.toMatch(/1234|finance|What did the customers/)
    }
    // whoever looks after the databases may ask all of them
    expect((await q.questions(P.admin)).items).toHaveLength(2)
    // and it is there again as soon as the source is open for them
    await q.x.change(q.finance.id, { audience: { of: 'everyone', people: [] } })
    expect((await q.questions()).items).toHaveLength(2)
    await q.x.change(q.finance.id, { audience: { of: 'people', people: [q.fiona.userId] } })
  })

  test('a source that somebody may not ask is for them like one that nobody has', async () => {
    const say = async (key: string) => (await q.send(P.editor, 'POST', '/questions', { id: Bun.randomUUIDv7(), question: CUSTOMERS, known: number('1'), sources: [key] }))
    const [closed, never] = [await say('finance'), await say('nobody-has-it')]
    expect([closed.status, never.status]).toEqual([400, 400])
    expect(closed.text.replace('finance', 'KEY').replace(closed.body.error.requestId ?? '', '')).toBe(never.text.replace('nobody-has-it', 'KEY').replace(never.body.error.requestId ?? '', ''))
    // whoever may write in the map and ask no source at all has none to name
    const role = Bun.randomUUIDv7()
    const sql = q.w.w.t.admin
    await q.flag('cloud.own_roles', true)
    await sql`insert into org_roles (org_id, id, name, description, rights, known) values (${q.A}, ${role}, 'Writes', '', ${['company_map.write']}, ${[...RIGHT_IDS]})`
    await sql`insert into org_role_grants (org_id, id, role_id, user_id) values (${q.A}, ${Bun.randomUUIDv7()}, ${role}, ${P.viewer.userId})`
    try {
      const ofViewer = (sources: string[]) => q.send(P.viewer, 'POST', '/questions', { id: Bun.randomUUIDv7(), question: CUSTOMERS, known: { kind: 'none' }, sources })
      expect((await ofViewer([])).status).toBe(200)
      expect(await ofViewer(['shop'])).toMatchObject({ status: 400, body: { error: { details: [{ path: 'body.sources' }] } } })
    } finally {
      await sql`delete from org_role_grants where org_id = ${q.A} and role_id = ${role}`
      await q.flag('cloud.own_roles', false)
    }
    // a number belongs to a source, so somebody has to say to which one
    expect(await q.send(P.editor, 'POST', '/questions', { id: Bun.randomUUIDv7(), question: CUSTOMERS, known: number('1'), sources: [] })).toMatchObject({ status: 400, body: { error: { details: [{ path: 'body.sources' }] } } })
  })

  test('a viewer reads and changes nothing, somebody of another organisation finds nothing, and a token gets nothing', async () => {
    const { id } = await q.add(SALARIES, { kind: 'none' }, { sources: [] })
    const measure = await q.order()
    const body = { question: 'x', known: { kind: 'none' }, sources: [] }
    const routes: Array<[string, string, unknown?]> = [
      ['POST', '/questions', { id: Bun.randomUUIDv7(), ...body }], ['PATCH', `/questions/${id}`, { ...body, seen: 1 }], ['DELETE', `/questions/${id}`], ['POST', `/questions/${id}/now`, {}], ['POST', '/measures', { id: Bun.randomUUIDv7() }], ['POST', `/measures/${measure.id}/stop`, {}],
    ]
    for (const [method, rest, sent] of routes) expect([method, rest, (await q.send(P.viewer, method, rest, sent)).status]).toEqual([method, rest, 403])
    for (const [method, rest, sent] of [['GET', ''], ['GET', '/questions'], ...routes] as typeof routes) expect([method, rest, (await q.send(q.x.outsider, method, rest, sent)).status]).toEqual([method, rest, 404])
    expect((await q.quality(P.viewer))).toMatchObject({ may: { write: false, measure: false }, waits: 'right', questions: 1 })
  })

  test('a body that is not right is refused with the name of the field', async () => {
    const id = Bun.randomUUIDv7()
    const good = { id, question: CUSTOMERS, known: number('200'), sources: ['shop'] }
    const wrong: Array<[object, string]> = [
      [{ ...good, question: '' }, 'question'], [{ ...good, question: 'x'.repeat(MAP_QUALITY_LIMITS.questionChars + 1) }, 'question'], [{ ...good, question: 'one\ntwo' }, 'question'], [{ ...good, question: undefined }, 'question'], [{ ...good, known: number('1,5') }, 'known'],
      [{ ...good, known: number('1e5') }, 'known'], [{ ...good, known: { kind: 'rows', rows: [] } }, 'known'], [{ ...good, known: { kind: 'page', page: 'x' } }, 'known'], [{ ...good, sources: 'shop' }, 'sources'], [{ ...good, id: '1' }, 'id'], [{ ...good, more: 1 }, 'more'],
    ]
    for (const [body, field] of wrong) {
      const answer = await q.send(P.editor, 'POST', '/questions', body)
      expect([field, answer.status, answer.text.includes(field)]).toEqual([field, 400, true])
    }
    expect(await q.table('company_map_questions')).toEqual([])
    const names = { ...good, question: 'Zoë & <b>كم</b> 🛋️ — wie viele Kunden?' }
    expect((await q.ok<{ question: string }>(q.send(P.editor, 'POST', '/questions', names))).question).toBe(names.question)
  })

  test('a long list comes in pages, and is searched by words and by what came out', async () => {
    const at = Date.now()
    await q.w.w.t.admin`insert into company_map_questions (org_id, id, question, known, needs, added_by, added_at, changed_at)
      select ${q.A}, gen_random_uuid(), 'Question ' || n || case when n % 100 = 0 then ' about 100% of it' else '' end, '{"kind":"number","is":"1","also":[]}', '{shop}', ${P.editor.userId}, ${new Date(at)}::timestamptz + n * interval '1 second', now() from generate_series(1, 1000) n`
    const seen: string[] = []
    for (let cursor: string | null = ''; cursor !== null; ) {
      const page = await q.questions(P.editor, `limit=100${cursor && `&cursor=${cursor}`}`)
      seen.push(...page.items.map(({ question }) => question))
      cursor = page.nextCursor
    }
    expect([seen.length, new Set(seen).size, seen[0]]).toEqual([1000, 1000, 'Question 1000 about 100% of it'])
    expect((await q.questions(P.editor, `query=${encodeURIComponent('100% question')}`)).items).toHaveLength(10)
    expect((await q.questions(P.editor, 'only=right')).items).toEqual([])
    expect((await q.questions(P.editor, 'only=not_measured&limit=3')).items).toHaveLength(3)
    // and there is no room for more
    expect(await q.send(P.editor, 'POST', '/questions', { id: Bun.randomUUIDv7(), question: 'One more?', known: number('1'), sources: ['shop'] })).toMatchObject({ status: 422, body: { error: { code: 'limit_reached' } } })
    const begun = performance.now()
    expect((await q.quality()).counts).toMatchObject({ answers: { right: 0, of: 0 }, notMeasured: 1000 })
    expect(performance.now() - begun).toBeLessThan(1_000)
  })
})

describe('the entries that were proposed', () => {
  test('are counted for each person as far as they see them: a draft is not there for who may only look, and one of a closed source for nobody who may not ask it', async () => {
    const people = [P.editor, q.fiona, P.viewer]
    const counts = async () => Promise.all(people.map(async (who) => (await q.quality(who)).proposals))
    const before = await counts()
    // both words rest on no source, so everybody in the organisation sees the one that counts
    await q.map.add('word/proposed-right', { stands_for: undefined, source: { kind: 'person', ref: P.editor.userId } })
    await q.map.add('object/proposed-closed', { source: from('finance', 'sales.customers') }, { by: q.fiona })
    await q.onMap(P.editor, 'POST', '/entries', { kind: 'word', content: { id: 'proposed-waits', ...WORDS.word('proposed-waits'), stands_for: undefined, source: { kind: 'person', ref: P.editor.userId } } })
    const { revision, content } = await q.entry('word/proposed-waits')
    await q.onMap(P.editor, 'PUT', '/entries/word/proposed-waits', { revision, content: { ...content, description: 'In other words.' } })
    // as if the agent had written the three of them: nobody did
    await q.w.w.t.admin`delete from company_map_decisions where org_id = ${q.w.A} and decision = 'write' and entry_id like 'proposed-%'`
    const more = (await counts()).map(({ right, of }, n) => [right - before[n]!.right, of - before[n]!.of])
    expect(more).toEqual([[1, 2], [2, 3], [1, 1]])
  })
})

describe('measuring', () => {
  test('asks each question as its person would, holds it against what is known, and keeps no number', async () => {
    await q.add(CUSTOMERS, number('200'))
    await q.add('How many customers live in Berlin?', number('99'))
    await q.add('How many customers live in Köln?', number('101'))
    await q.add(CITIES, { kind: 'rows', rows: [{ label: 'köln', is: '100' }, { label: 'Berlin', is: '100' }] })
    await q.add(SALARIES, { kind: 'none' })
    await q.add('Who is our best customer?', number('7'))
    await q.add('What will we sell next year?', { kind: 'none' })
    const berlin = count({ sql: "select count(*) as n from sales.customers where city = 'Berlin'", check_sql: "select sum(1) as n from sales.customers where city in ('Berlin')" })
    const koeln = count({ sql: "select count(*) as n from sales.customers where city = 'Köln'", check_sql: null, no_check: 'There is no second way' })
    q.answers({
      [CUSTOMERS]: [count()], 'How many customers live in Berlin?': [berlin], 'How many customers live in Köln?': [koeln], [CITIES]: [BY_CITY], 'Who is our best customer?': [['ask_back', { question: 'By what?', options: ['By turnover', 'By orders'] }]],
      'What will we sell next year?': [count({ sql: 'select sum(total) * 2 as n from sales.orders', check_sql: null, no_check: 'It is a guess' })],
    })
    expect(await q.quality()).toMatchObject({ waits: null, may: { write: true, measure: true }, model: 'deepseek-flash', questions: 7, running: null, last: null, counts: { notMeasured: 7 } })
    const begun = await q.order()
    expect(begun).toMatchObject({ why: 'person', state: 'waiting', model: 'deepseek-flash', person: { id: P.editor.userId }, questions: 7, done: 0, endedAt: null })
    expect((await q.quality()).running).toMatchObject({ id: begun.id })
    expect(await q.work()).toEqual(['done'])

    const { counts, last, running } = await q.quality()
    expect(running).toBeNull()
    expect(last).toMatchObject({ id: begun.id, state: 'done', ended: null, questions: 7, done: 7 })
    expect(last!.usd).toBeGreaterThan(0)
    expect(counts).toEqual({ answers: { right: 2, of: 5 }, refusals: { right: 1, of: 2 }, wrong: 1, warned: 2, open: 1, failed: 0, notMeasured: 0 })
    const byWords = new Map((await q.questions()).items.map(({ question, last: one }) => [question, one && [one.verdict, one.isWarned, one.why, one.hasAnswer]]))
    expect(Object.fromEntries(byWords)).toEqual({
      [CUSTOMERS]: ['right', false, null, true], 'How many customers live in Berlin?': ['wrong', false, null, true], 'How many customers live in Köln?': ['wrong', true, null, true], [CITIES]: ['right', false, null, true], [SALARIES]: ['right', false, null, false],
      'Who is our best customer?': ['open', false, 'which', false], 'What will we sell next year?': ['wrong', true, null, true],
    })
    expect((await q.questions(P.editor, 'only=wrong')).items).toHaveLength(3)

    // nothing of it is in somebody's list of questions, and no number is kept
    expect((await q.list()).items).toEqual([])
    expect(await q.table('company_map_asked')).toEqual([])
    for (const { plan } of await q.table('company_map_measured')) expect(JSON.stringify(plan ?? {})).not.toMatch(/"(?:200|100|99|101)"/)
    // what came out is counted again for whoever looks
    const wrong = (await q.questions(P.editor, 'only=wrong')).items.find(({ question }) => question.includes('Berlin'))!
    expect(await q.ok(q.send(P.editor, 'POST', `/questions/${wrong.id}/now`, {}))).toMatchObject({ result: 'card', card: { value: '100', check: { state: 'same' } }, connection: { id: q.sales.id, name: 'shop' }, no: null })
    const refused = (await q.questions(P.editor, 'only=open')).items[0]!
    expect((await q.send(P.editor, 'POST', `/questions/${refused.id}/now`, {})).status).toBe(404)
    // it was paid by whoever started it, as any other question
    const use = (await q.w.w.t.admin`select distinct actor_user_id as who from usage_events where org_id = ${q.A} and source = 'company_map'`.catch(() => [])) as unknown as Array<{ who: string }>
    if (use.length > 0) expect(use.map(({ who }) => who)).toEqual([P.editor.userId])
  })

  test('works each question out anew, also when somebody has just asked the same', async () => {
    await q.add(CUSTOMERS, number('200'))
    q.answers({ [CUSTOMERS]: [count()] })
    expect((await q.ask(CUSTOMERS)).answer!.card!.value).toBe('200')
    // the model counts the orders now: an answer out of an earlier one would hide it
    q.answers({ [CUSTOMERS]: [count({ sql: 'select count(*) as n from sales.orders', check_sql: 'select sum(1) as n from sales.orders' })] })
    await q.order()
    expect(await q.work()).toEqual(['done'])
    expect((await q.quality()).counts).toMatchObject({ answers: { right: 0, of: 1 }, wrong: 1 })
    // and the person's own question goes on from their own answer
    expect((await q.ask(CUSTOMERS)).answer!.card!.value).toBe('200')
    // both are kept, the same words stand once in the list, and what was measured is in neither
    expect(await q.table('company_map_asked')).toHaveLength(2)
    expect((await q.list()).items).toHaveLength(1)
  })

  test('a question can have several right answers, in another order, with other spaces, in cents', async () => {
    const PAID = 'What was paid until order 200?'
    const TOP = 'Which cities have customers, the one that comes last first?'
    await q.add(CUSTOMERS, number('5', ['200', '7']))
    const paid = await q.add(PAID, number('30150.5'))
    await q.add(TOP, { kind: 'rows', ranked: true, rows: [{ label: 'Köln', is: '100' }, { label: 'berlin', is: '100' }] })
    await q.add(CITIES, { kind: 'rows', ranked: true, rows: [{ label: 'Köln', is: '100' }, { label: 'berlin', is: '100' }] })
    q.answers({
      [CUSTOMERS]: [count()], [PAID]: [count({ sql: 'select sum(total) * 100 as n from sales.orders where id <= 200', check_sql: 'select sum(total * 100) as n from sales.orders where id <= 200', unit: 'cents' })], [CITIES]: [BY_CITY],
      [TOP]: [count({ sql: "select '  ' || city || ' ' as who, count(*) as n from sales.customers group by city order by city desc", check_sql: null, no_check: 'It is counted in one way only', row: 'all', label_column: 'who', value_column: 'n' })],
    })
    const came = async () => { await q.order(); await q.work(); return Object.fromEntries((await q.questions()).items.map(({ question, last }) => [question, last!.verdict])) }
    expect(await came()).toEqual({ [CUSTOMERS]: 'right', [PAID]: 'wrong', [TOP]: 'right', [CITIES]: 'wrong' })
    await q.ok(q.send(P.editor, 'PATCH', `/questions/${paid.id}`, { question: PAID, known: number('30150'), sources: ['shop'], seen: 1 }))
    // what came out belongs to the answer of before, and says so
    expect((await q.questions(P.editor, 'only=wrong')).items.map(({ question, last }) => [question, last!.isOld])).toEqual([[CITIES, false], [PAID, true]])
    expect(await came()).toMatchObject({ [PAID]: 'right' })
  })

  test('a right answer that changes each day is a kept answer, which is counted again each time', async () => {
    q.answers({ [CUSTOMERS]: [count()], 'How many clients are there?': [count()] })
    const card = (await q.ask(CUSTOMERS)).answer!.card!
    const page = Bun.randomUUIDv7()
    await q.x.call(P.editor, 'POST', `/api/v1/orgs/${q.A}/data-pages`, { id: page, title: 'Customers today', look: card.look, asked: card.asked, checked: card.checked }, 200)
    const added = await q.add('How many clients are there?', { kind: 'page', page }, { sources: [] })
    // its source is the one of the kept answer, whatever somebody said
    expect(added).toMatchObject({ known: { kind: 'page', page: { id: page, title: 'Customers today' } }, sources: [{ key: 'shop' }] })
    await q.order()
    await q.work()
    expect((await q.questions()).items[0]!.last).toMatchObject({ verdict: 'right' })
    await q.shop.admin.query(`insert into sales.customers (id, name) values (100000, 'New one')`)
    await q.order()
    await q.work()
    expect((await q.questions()).items[0]!.last).toMatchObject({ verdict: 'right' })
    await q.shop.admin.query(`delete from sales.customers where id = 100000`)
    // without the kept answer nobody knows the right number any more
    await q.x.call(P.editor, 'DELETE', `/api/v1/orgs/${q.A}/data-pages/${page}`, undefined, 200)
    await q.order()
    await q.work()
    expect((await q.questions()).items[0]).toMatchObject({ known: { kind: 'page', page: null }, last: { verdict: 'failed', why: 'known' } })
    // one of a source that is not open for them is none for them
    expect(await q.send(P.editor, 'POST', '/questions', { id: Bun.randomUUIDv7(), question: 'x', known: { kind: 'page', page }, sources: ['shop'] })).toMatchObject({ status: 400, body: { error: { details: [{ path: 'body.known.page' }] } } })
  })

  test('is ordered once by a person who presses twice or has two tabs, and by somebody who sees the one that goes on', async () => {
    await q.add(CUSTOMERS, number('200'))
    const ids = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const answers = await Promise.all([ids[0]!, ids[0]!, ids[1]!].map((id) => q.send(P.editor, 'POST', '/measures', { id })))
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200])
    expect(new Set(answers.map(({ body }) => body.id)).size).toBe(1)
    expect((await q.order(P.admin)).id).toBe(answers[0]!.body.id)
    expect(await q.table('company_map_measures')).toHaveLength(1)
    // whoever sees none of its questions does not hear of it, and begins one of their own
    expect((await q.quality(P.viewer)).running).toBeNull()
  })

  test('is stopped by a person: what was found stays, and the rest is as it was', async () => {
    for (let n = 1; n <= 6; n++) await q.add(`Question ${n}?`, number('200'))
    const { id } = await q.order()
    let asked = 0
    let pressed: Promise<unknown> | undefined
    const stops = async () => {
      while ((await q.table('company_map_measured')).filter(({ verdict }) => verdict !== null).length < 2) await Bun.sleep(10)
      await q.ok(q.send(P.admin, 'POST', `/measures/${id}/stop`, {}))
    }
    q.w.model.reset(async () => {
      // two are asked at a time: two are done and the next ones are being asked when somebody presses Stop
      if (++asked > 2) await (pressed ??= stops())
      return { calls: [count()] }
    })
    await q.work({ seenMs: 50 })
    const { last, running, counts } = await q.quality()
    expect([running, last!.state, last!.ended, last!.person!.id]).toEqual([null, 'stopped', 'person', P.editor.userId])
    expect([last!.done, last!.questions, counts.notMeasured]).toEqual([2, 6, 4])
    expect(await q.table('company_map_asked')).toEqual([])
    // stopped twice is stopped once
    expect(await q.ok(q.send(P.editor, 'POST', `/measures/${id}/stop`, {}))).toMatchObject({ state: 'stopped' })
    expect((await q.send(P.editor, 'POST', `/measures/${Bun.randomUUIDv7()}/stop`, {})).status).toBe(404)
  })

  test('stopped right before a question is written down: it is not written down, and no model is asked', async () => {
    await q.add('Question 1?', number('200'))
    const { id } = await q.order()
    const before = q.w.model.asked.length
    let stopped = 0
    await q.work({
      ask: async (...one) => {
        if (++stopped === 1) await q.ok(q.send(P.admin, 'POST', `/measures/${id}/stop`, {}))
        await askTheMap(...one)
      },
    })
    expect(stopped).toBe(1)
    expect((await q.quality()).last).toMatchObject({ state: 'stopped', done: 0, questions: 1 })
    expect(await q.table('company_map_asked')).toEqual([])
    expect(q.w.model.asked).toHaveLength(before)
  })

  test('ends as soon as its person may not ask any more, and asks nothing in their name', async () => {
    for (let n = 1; n <= 5; n++) await q.add(`Question ${n}?`, number('200'))
    const { id } = await q.order()
    let asked = 0
    q.w.model.reset(async () => {
      if (++asked === 2) await q.w.w.t.admin`update memberships set role = 'viewer' where org_id = ${q.A} and user_id = ${P.editor.userId}`
      return { calls: [count()] }
    })
    try {
      await q.work()
      expect((await q.table('company_map_measures'))[0]).toMatchObject({ id, state: 'failed', ended: 'right' })
      const before = asked
      await q.work()
      expect(asked).toBe(before)
      expect(asked).toBeLessThanOrEqual(3)
    } finally {
      await q.w.w.t.admin`update memberships set role = 'editor' where org_id = ${q.A} and user_id = ${P.editor.userId}`
    }
  })

  test('never begins when its person has left, or lost the right, before its turn came', async () => {
    await q.add(CUSTOMERS, number('200'))
    let asked = 0
    q.w.model.reset(async () => { asked++; return { calls: [count()] } })
    const sql = q.w.w.t.admin
    for (const [gone, back] of [
      [() => sql`update memberships set role = 'viewer' where org_id = ${q.A} and user_id = ${P.editor.userId}`, () => sql`update memberships set role = 'editor' where org_id = ${q.A} and user_id = ${P.editor.userId}`],
      [() => sql`update memberships set ends_at = now() - interval '1 minute' where org_id = ${q.A} and user_id = ${P.editor.userId}`, () => sql`update memberships set ends_at = null where org_id = ${q.A} and user_id = ${P.editor.userId}`],
    ] as const) {
      const { id } = await q.order()
      await gone()
      try {
        expect([String(gone).slice(7, 60), await q.work()]).toEqual([String(gone).slice(7, 60), ['failed']])
      } finally { await back() }
      expect((await q.table('company_map_measures')).find((one) => one.id === id)).toMatchObject({ state: 'failed', ended: 'right' })
    }
    expect(asked).toBe(0)
  })

  test('a question whose source was closed for its person meanwhile is left out, and the others go on', async () => {
    await q.add(CUSTOMERS, number('200'), { who: q.fiona })
    await q.add('What did the customers pay?', number('1'), { who: q.fiona, sources: ['finance'] })
    await q.order(q.fiona)
    await q.x.change(q.finance.id, { audience: { of: 'people', people: [] } })
    q.answers({ [CUSTOMERS]: [count()] })
    await q.work()
    await q.x.change(q.finance.id, { audience: { of: 'people', people: [q.fiona.userId] } })
    const came = new Map((await q.questions(q.fiona)).items.map(({ question, last }) => [question, last && [last.verdict, last.why]]))
    expect(came).toEqual(new Map([['What did the customers pay?', ['failed', 'no_right']], [CUSTOMERS, ['right', null]]]))
    // the editor hears of one question and of one result
    expect((await q.quality()).last).toMatchObject({ questions: 1, done: 1 })
  })
})

describe('without a model', () => {
  test('what was counted before is counted again in the same way, and the page can say that only the programs were measured', async () => {
    await q.add(CUSTOMERS, number('200'))
    await q.add(SALARIES, { kind: 'none' })
    q.answers({ [CUSTOMERS]: [count()] })
    const connection = (await q.w.w.t.admin`select id from org_ai_connections where org_id = ${q.A}`)[0]!.id as string
    await q.w.w.t.admin`update org_ai_connections set workspace_scope = 'selected' where id = ${connection}`.catch(async () => { await q.w.w.t.admin`update org_ai_connections set models = '[]'::jsonb, default_model = null, preset_id = null, provider_type = 'none' where id = ${connection}` })
    expect(await q.quality()).toMatchObject({ model: null, waits: 'model', may: { measure: false } })
    expect(await q.send(P.editor, 'POST', '/measures', { id: Bun.randomUUIDv7() })).toMatchObject({ status: 409, body: { error: { details: { reason: 'model' } } } })
    await q.w.w.t.admin`update org_ai_connections set workspace_scope = 'all' where id = ${connection}`
    await q.order()
    await q.work()
    await q.w.w.t.admin`update org_ai_connections set workspace_scope = 'selected' where id = ${connection}`
    const asked = q.w.model.asked.length
    await q.shop.admin.query(`insert into sales.customers (id, name) values (100000, 'New one')`)
    expect(await q.quality()).toMatchObject({ model: null, waits: null })
    expect(await q.order()).toMatchObject({ model: null, questions: 1 })
    await q.work()
    await q.shop.admin.query(`delete from sales.customers where id = 100000`)
    await q.w.w.t.admin`update org_ai_connections set workspace_scope = 'all' where id = ${connection}`
    expect(q.w.model.asked).toHaveLength(asked)
    // there is one customer more, and somebody knew 200
    expect(await q.quality()).toMatchObject({ last: { model: null, done: 1, usd: 0 }, counts: { answers: { right: 0, of: 1 }, wrong: 1, refusals: { right: 1, of: 1 } } })
  })
})

describe('when something fails', () => {
  test('a model that is away is asked again later, what was found stays, and at last nobody can say', async () => {
    for (let n = 1; n <= 8; n++) await q.add(`Question ${n}?`, number('200'))
    await q.order()
    let asked = 0
    q.w.model.reset(() => (++asked <= 3 ? { calls: [count()] } : { status: 503 }))
    expect(await q.work()).toEqual(['waiting'])
    expect((await q.quality()).running).toMatchObject({ done: 3, questions: 8, triesAgainAt: new Date(q.w.w.clock.now + 60_000).toISOString() })
    // not before its time
    expect(await q.clock()).toMatchObject({ again: 0 })
    const states: string[] = []
    for (const minutes of [1, 1, 5, 15, 15]) {
      q.w.w.clock.now += minutes * 60_000
      states.push(...(await q.work()))
    }
    expect(states.at(-1)).toBe('done')
    const { counts, last } = await q.quality()
    expect(counts).toMatchObject({ answers: { right: 3, of: 8 }, failed: 5 })
    expect(last).toMatchObject({ state: 'done', done: 8 })
    expect((await q.questions(P.editor, 'only=failed')).items[0]!.last).toMatchObject({ why: 'away' })
    expect(await q.table('company_map_asked')).toEqual([])
  }, 120_000)
  test('a model that answers nothing, in another shape or only half a sentence stops one question and not the others', async () => {
    await q.add(CUSTOMERS, number('200'))
    for (const question of ['Nothing?', 'Another shape?', 'Too long?']) await q.add(question, number('1'))
    q.answers({ [CUSTOMERS]: [count()], 'Nothing?': { text: '' }, 'Another shape?': { calls: [['count', { source: 7, sql: null }]] }, 'Too long?': { text: 'The num', isCut: true } })
    await q.order()
    for (const minutes of [0, 1, 5, 15]) { q.w.w.clock.now += minutes * 60_000; await q.work() }
    const came = Object.fromEntries((await q.questions()).items.map(({ question, last }) => [question, last && [last.verdict, last.why]]))
    // nothing at all is a model that is away, and was asked again
    expect(came).toEqual({ [CUSTOMERS]: ['right', null], 'Nothing?': ['failed', 'away'], 'Another shape?': ['failed', 'limit'], 'Too long?': ['failed', 'limit'] })
  }, 60_000)
  test('a key that is not right ends it at once, and so does a limit of money', async () => {
    for (let n = 1; n <= 6; n++) await q.add(`Question ${n}?`, number('200'))
    q.w.model.reset(() => ({ status: 401 }))
    await q.order()
    expect(await q.work()).toEqual(['failed'])
    expect((await q.table('company_map_measures'))[0]).toMatchObject({ state: 'failed', ended: 'model' })
    // nothing came out of it, and the page says why
    expect(await q.quality()).toMatchObject({ running: null, last: { ended: 'model', done: 0, questions: 6 }, counts: { notMeasured: 6 } })
    expect(q.w.model.asked.length).toBeLessThanOrEqual(2)
  })
  test('a worker that is gone is followed by another one, which the clock calls, and no question is asked twice that had its result', async () => {
    for (let n = 1; n <= 6; n++) await q.add(`Question ${n}?`, number('200'))
    const { id } = await q.order()
    let asked = 0
    const stop = new AbortController()
    q.w.model.reset(() => { if (++asked === 3) stop.abort(); return { calls: [count()] } })
    await workOnMeasure(q.env(), q.A, id, stop.signal).catch(() => undefined)
    // as if the program had been killed: it still has it
    await q.w.w.t.admin`update company_map_measures set held_by = 'gone', held_until = ${new Date(q.w.w.clock.now + 60_000)}, next_try_at = ${new Date(q.w.w.clock.now)}`
    expect(await workOnMeasure(q.env(), q.A, id, new AbortController().signal)).toBe('nothing')
    q.w.w.clock.now += 61_000
    await whileShut(q.w.w.t.admin, q.A, async () => expect(await q.clock()).toMatchObject({ again: 0 }))
    expect(await q.clock()).toMatchObject({ again: 1 })
    expect(await q.work()).toEqual(['done'])
    expect((await q.quality()).counts.answers).toEqual({ right: 6, of: 6 })
    expect(asked).toBeLessThanOrEqual(8)
  }, 60_000)
  test('with the switch of the company map or of databases off nothing is asked, and what waits goes on afterwards', async () => {
    await q.add(CUSTOMERS, number('200'))
    await q.order()
    q.answers({ [CUSTOMERS]: [count()] })
    await q.flag('cloud.company_map', false)
    expect((await q.send(P.editor, 'GET', '')).status).toBe(403)
    expect(await q.clock()).toMatchObject({ again: 0 })
    await q.flag('cloud.company_map', true)
    expect(await q.clock()).toMatchObject({ again: 1 })
    expect(await q.work()).toEqual(['done'])
    expect(q.w.model.asked).toHaveLength(1)
  })
  test('what waits in an organisation without the map does not stand before the others, however long it waits', async () => {
    const [sql, B] = [q.w.w.t.admin, q.w.x.c.orgB.id]
    await q.add(CUSTOMERS, number('200'))
    const { id } = await q.order()
    const other = Bun.randomUUIDv7()
    const long = { org_id: B, id: other, next_try_at: new Date(q.w.w.clock.now - 30 * 86_400_000) }
    await sql`insert into company_map_measures select (jsonb_populate_record(null::company_map_measures, to_jsonb(m) || ${JSON.stringify(long)}::text::jsonb)).* from company_map_measures m where id = ${id}`
    await sql`update company_map_measures set next_try_at = ${new Date(q.w.w.clock.now)} where id = ${id}`
    const ordered = async (isOn: (orgId: string) => boolean) => {
      await sql`delete from jobs where kind = ${MEASURE_JOB}`
      await lookForMeasures(q.env({ isOn, mapOn: isOn }), 1)
      return ((await sql`select payload->>'measureId' as id from jobs where kind = ${MEASURE_JOB}`) as unknown as Array<{ id: string }>).map((job) => job.id)
    }
    expect(await ordered(() => true)).toEqual([other])
    expect(await ordered((orgId) => orgId !== B)).toEqual([id])
    await sql`delete from company_map_measures where org_id = ${B}`
  })
  test('databases that are switched off in the middle stop it, and it goes on with what is left when they are on again', async () => {
    for (let n = 1; n <= 6; n++) await q.add(`Question ${n}?`, number('200'))
    const { id } = await q.order()
    let isOn = true
    let asked = 0
    q.w.model.reset(() => { if (++asked === 3) isOn = false; return { calls: [count()] } })
    expect(await workOnMeasure(q.env({ isOn: () => isOn }), q.A, id, new AbortController().signal)).toBe('waiting')
    const before = (await q.questions()).items.filter(({ last }) => last !== null).length
    expect(before).toBeLessThan(6)
    expect(await q.quality()).toMatchObject({ running: { id, ended: null, done: before } })
    isOn = true
    q.w.w.clock.now += 61_000
    expect(await q.work()).toEqual(['done'])
    expect((await q.quality()).counts).toMatchObject({ answers: { right: 6, of: 6 }, failed: 0 })
    expect((await q.table('company_map_measures'))[0]).toMatchObject({ state: 'done', tries: expect.any(Number) })
  }, 60_000)
  test('what is old goes, and the newest result of each question stays', async () => {
    await q.add(CUSTOMERS, number('200'))
    q.answers({ [CUSTOMERS]: [count()] })
    for (let n = 0; n < 3; n++) { await q.order(); await q.work(); q.w.w.clock.now += 61_000 }
    const later = new Date(q.w.w.clock.now + 401 * 86_400_000)
    expect(await q.clock(later)).toMatchObject({ dropped: 2 })
    expect([(await q.table('company_map_measured')).length, (await q.table('company_map_measures')).length]).toEqual([1, 1])
    expect((await q.questions()).items[0]!.last).toMatchObject({ verdict: 'right' })
  })
})
