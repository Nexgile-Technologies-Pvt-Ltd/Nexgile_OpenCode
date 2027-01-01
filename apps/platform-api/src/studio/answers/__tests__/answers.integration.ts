/**
 * People say whether an answer out of the tables was right (DAT-6), on PostgreSQL through platform-api with a made-up Runtime: a right one becomes a draft in
 * the business map that waits for an approval, one that was not right goes to whoever answers for the meaning of its number, and nobody can say anything
 * about an answer that is not there, not over, or not out of a table. Run by `bun run test:platform studio/answers` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { ORG_ROLES, STUDIO_ANSWER_LIMITS as L, STUDIO_ANSWER_ROUTES as ROUTES } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { SALES } from '../../ontology/__tests__/map-world.ts'
import { answerWorld, BY_REGION, type AnswerWorld } from './answer-world.ts'

setDefaultTimeout(120_000)

let a: AnswerWorld
let id = ''
beforeAll(async () => {
  a = await answerWorld('dat6')
}, 120_000)
beforeEach(async () => {
  a.w.clock.now += 130_000
  await a.program.news()
  id = await a.project()
})
afterAll(() => a?.close(), 60_000)

const QUESTION = 'Which regions brought us the most turnover last month?'
const people = () => a.c.members.A
const marksOf = async (chat: string, who: Person = people().viewer) => ROUTES['studio.answers.ofChat'].response.parse((await a.w.call(who, 'GET', a.api(id, `/tries/chats/${chat}/marks`))).body).marks
const notRight = async (about?: string, who: Person = people().viewer) => ROUTES['studio.answers.notRight'].response.parse((await a.w.call(who, 'GET', a.api(id, `/answers/not-right${about ? `?about=${about}` : ''}`))).body)
const examples = async (query = '', who: Person = people().viewer) => ROUTES['studio.examples.list'].response.parse((await a.w.call(who, 'GET', a.api(id, `/examples${query}`))).body)
const takeBack = (tryId: string, who: Person = a.editor, read = 'read-1') => a.w.call(who, 'DELETE', a.api(id, `/tries/${tryId}/mark?read=${read}`))
const told = async () => (await a.w.t.admin`select user_id::text as who, payload from notifications where type = 'studio.answer.not_right' and payload->>'projectId' = ${id} order by created_at, user_id`) as Array<{ who: string; payload: Record<string, unknown> }>
const refusal = (sent: { status: number; body: any }) => [sent.status, sent.body?.error?.code, sent.body?.error?.details?.reason ?? sent.body?.error?.details?.flag ?? null]
const without = SALES.filter(({ path }) => !path.startsWith('ontology/examples/'))
const ownedBy = (email: string) => SALES.map((file) => (file.path === 'ontology/numbers/turnover.yaml' ? { ...file, content: file.content.replace('owner: role:finance-head', `owner: person:${email}`) } : file))

test('its limits are not above those of the format', () => {
  expect(L.question).toBe(PACKAGE_LIMITS.exampleQuestion)
})

describe('an answer that was right', () => {
  test('its question and its query wait in the business map, for whoever answers for the number, and an approved one is used by nobody before', async () => {
    const { id: tryId, chat } = await a.talk(id, `  ${QUESTION}\n`, [{ query: ` ${BY_REGION} ` }])
    const mark = await a.marked(id, tryId, { right: true })
    expect(mark).toMatchObject({ tryId, read: 'read-1', right: true, what: null, words: '', mine: true, about: [], goesTo: [], done: null, by: { id: a.editor.userId } })
    expect(mark.example).toEqual({ kind: 'example', id: 'which-regions-brought-us-the-most-turnover-last-month', title: QUESTION, state: 'draft', isNew: true })

    const entry = await a.entry(id, `example/${mark.example!.id}`)
    expect(entry).toMatchObject({ title: QUESTION, state: 'draft', blocks: [], problems: [], owner: 'role:finance-head', origins: [{ kind: 'person', place: `try ${tryId}`, quote: 'This answer was right.' }], names: [{ kind: 'number', id: 'turnover', state: 'draft' }, { kind: 'object', id: 'order', state: 'draft' }] })
    // from today on by every clock, so that it holds at once in America too
    expect(entry.content).toMatchObject({ question: QUESTION, query: BY_REGION, valid: { from: new Date(a.w.clock.now - 12 * 3_600_000).toISOString().slice(0, 10), until: null } })
    // nothing stands in the package before somebody approved it
    expect(await a.file(id, `ontology/examples/${mark.example!.id}.yaml`)).toBeUndefined()
    expect(await examples()).toMatchObject({ total: 2, waiting: 2, examples: [{ state: 'draft', used: 0, fits: true }, { state: 'draft', used: 0, fits: true }] })

    await a.approve(id, `example/${mark.example!.id}`)
    expect(await a.file(id, `ontology/examples/${mark.example!.id}.yaml`)).toContain('state: approved')
    expect(await examples()).toMatchObject({ total: 2, waiting: 1, examples: [{ id: mark.example!.id, state: 'approved' }, { state: 'draft' }] })
    expect(await marksOf(chat)).toEqual([{ ...mark, mine: false, example: { ...mark.example!, state: 'approved', isNew: false } }])
    expect(await told()).toEqual([])
  })

  test('the same press twice, a press of somebody else and the same query in another conversation make one draft', async () => {
    const { id: tryId, chat } = await a.talk(id, QUESTION, [{ query: BY_REGION }])
    const presses = await Promise.all([a.editor, a.editor, a.editor, people().admin, people().owner, people().admin].map((who) => a.say(id, tryId, { right: true }, who)))
    expect(presses.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 200])
    expect(presses.filter(({ body }) => body.example.isNew)).toHaveLength(1)
    expect((await marksOf(chat)).map(({ by, example }) => [by!.id, example!.id]).toSorted()).toEqual([a.editor, people().admin, people().owner].map((one) => [one.userId, presses[0]!.body.example.id]).toSorted())
    const again = await a.talk(id, 'And the turnover of the regions?', [{ query: BY_REGION.replaceAll(' ', '  ') }])
    expect((await a.marked(id, again.id, { right: true })).example).toMatchObject({ id: presses[0]!.body.example.id, isNew: false })
    expect((await examples()).total).toBe(2)
  })

  test('an answer that followed an example already strengthens it and makes no other', async () => {
    const { id: tryId } = await a.talk(id, 'Turnover by region last week', [{ query: BY_REGION.replace('last month', 'last week'), example: 'turnover-by-region' }])
    expect((await a.marked(id, tryId, { right: true })).example).toMatchObject({ id: 'turnover-by-region', title: 'Turnover by region', isNew: false })
    expect(await examples()).toMatchObject({ total: 1, examples: [{ id: 'turnover-by-region', used: 1 }] })
  })

  test('of a later message somebody says what a person asks who has said nothing before', async () => {
    const first = await a.talk(id, QUESTION, [{ query: BY_REGION }])
    const later = await a.talk(id, 'And the week before?', [{ query: BY_REGION.replace('last month', 'last week') }], { after: first.group })
    const { example } = await a.marked(id, later.id, { right: true, question: '  Turnover of each region\n last week ' })
    expect((await a.entry(id, `example/${example!.id}`)).content).toMatchObject({ question: 'Turnover of each region last week', title: 'Turnover of each region last week' })
    // and says it better: the draft that nobody has touched is replaced
    const better = await a.marked(id, later.id, { right: true, question: 'Which region sold the most last week?' })
    expect(better.example).toMatchObject({ id: 'which-region-sold-the-most-last-week', isNew: true })
    expect((await examples()).total).toBe(2)
  })

  test('taking it back takes the draft away, but never one that somebody worked on, approved, or says too', async () => {
    const { id: tryId, chat } = await a.talk(id, QUESTION, [{ query: BY_REGION }])
    const { example } = await a.marked(id, tryId, { right: true })
    await a.marked(id, tryId, { right: true }, people().admin)
    expect((await takeBack(tryId)).status).toBe(200)
    expect((await examples()).total).toBe(2)
    expect((await takeBack(tryId, people().admin)).status).toBe(200)
    expect((await examples()).total).toBe(1)
    expect(await marksOf(chat)).toEqual([])
    // a second time says nothing new
    expect((await takeBack(tryId)).status).toBe(200)

    const { example: next } = await a.marked(id, tryId, { right: true })
    expect(next).toMatchObject({ id: example!.id, isNew: true })
    await a.approve(id, `example/${next!.id}`)
    expect((await takeBack(tryId)).status).toBe(200)
    expect((await examples()).examples[0]).toMatchObject({ id: next!.id, state: 'approved' })
  })

  test('that turns out to be wrong takes the draft away and goes to whoever answers for the number', async () => {
    const { id: tryId, chat } = await a.talk(id, QUESTION, [{ query: BY_REGION }])
    const first = await a.marked(id, tryId, { right: true })
    const second = await a.marked(id, tryId, { right: false, what: 'time', words: 'It is January, and I asked for December.' })
    expect(second).toMatchObject({ id: first.id, right: false, what: 'time', example: null })
    expect((await examples()).total).toBe(1)
    const third = await a.marked(id, tryId, { right: true })
    expect(third).toMatchObject({ id: first.id, right: true, what: null, words: '', example: { isNew: true } })
    expect(await marksOf(chat)).toHaveLength(1)
    expect((await notRight()).total).toBe(0)
  })

  test('a draft that somebody rejected stays rejected, for the same answer and for the same question with the same query', async () => {
    const { id: tryId } = await a.talk(id, QUESTION, [{ query: BY_REGION }])
    const { example } = await a.marked(id, tryId, { right: true })
    const entry = await a.entry(id, `example/${example!.id}`)
    await a.decide(id, `example/${example!.id}`, { decision: 'reject', means: entry.rejectMeans, note: 'No.', revision: entry.revision })
    const again = await a.talk(id, QUESTION, [{ query: BY_REGION }])
    for (const [tryId2, who] of [[tryId, people().admin], [again.id, a.editor], [again.id, people().owner]] as const) {
      expect((await a.marked(id, tryId2, { right: true }, who)).example).toMatchObject({ id: example!.id, state: 'removed', isNew: false })
    }
    expect((await examples()).total).toBe(1)
    // another question with that query is another example
    const other = await a.talk(id, 'How much did each country buy last month?', [{ query: BY_REGION }])
    expect((await a.marked(id, other.id, { right: true })).example).toMatchObject({ id: 'how-much-did-each-country-buy-last-month', state: 'draft', isNew: true })
    expect((await examples()).total).toBe(2)
  })

  test('questions in other letters, very long ones and ones with odd signs become drafts that somebody can approve', async () => {
    const long = `Turnover ${'of each region '.repeat(200)}`.slice(0, 1_990)
    for (const [index, text] of ['Umsatz je Region im letzten Monat – „netto“?', '上個月每個地區的營業額？', '=cmd|calc', '<b>Turnover</b> & "more": yes # no', '- a\n- b', long].entries()) {
      const { id: tryId } = await a.talk(id, text, [{ query: BY_REGION.replace('last month', `last ${index + 2} months`) }])
      const { example } = await a.marked(id, tryId, { right: true })
      const entry = await a.entry(id, `example/${example!.id}`)
      expect([text.slice(0, 20), entry.problems, entry.blocks]).toEqual([text.slice(0, 20), [], []])
      expect(entry.content).toMatchObject({ question: text.replace(/\s+/g, ' ').trim() })
      await a.approve(id, `example/${example!.id}`)
      a.w.clock.now += 60_000
      await a.program.news()
    }
  })

  test('an example whose query does not fit the map any more says so', async () => {
    const order = 'ontology/objects/order.yaml'
    await a.save(id, [{ path: order, content: (await a.file(id, order))!.replace(/column: ctry_cd\n( +also.*\n) +agents_may: \[show, group\]/, 'column: ctry_cd\n$1    agents_may: never') }])
    expect((await examples()).examples).toEqual([expect.objectContaining({ id: 'turnover-by-region', fits: false })])
  })
})

describe('an answer that was not right', () => {
  test('goes to whoever answers for the number, with the words of the person, until somebody has looked at it', async () => {
    id = await a.project(ownedBy(people().admin.email))
    const { id: tryId, chat } = await a.talk(id, QUESTION, [{ query: BY_REGION }])
    const mark = await a.marked(id, tryId, { right: false, what: 'number', words: ' It is much too high. ' })
    expect(mark).toMatchObject({ right: false, what: 'number', words: 'It is much too high.', example: null, about: [{ kind: 'number', id: 'turnover', title: 'Turnover' }], done: null })
    expect(mark.goesTo.map((one) => one.id)).toEqual([people().admin.userId])
    // neither the question nor the words go out with the message
    expect(await told()).toEqual([{ who: people().admin.userId, payload: { projectId: id, name: expect.any(String), actorName: expect.any(String), what: 'number', kind: 'number', entryId: 'turnover', entryTitle: 'Turnover' } }])
    // the same words again tell nobody twice
    await a.marked(id, tryId, { right: false, what: 'number', words: 'It is much too high.' })
    expect(await told()).toHaveLength(1)

    const list = await notRight('number/turnover')
    expect(list).toEqual({ answers: [{ id: mark.id, by: mark.by, at: mark.at, what: 'number', words: 'It is much too high.', question: QUESTION, query: BY_REGION, version: 1, chatId: chat, about: mark.about }], total: 1, mayEnd: false })
    expect((await notRight('object/order')).total).toBe(0)
    expect((await notRight(undefined, people().admin)).mayEnd).toBe(true)
    const done = (who: Person) => a.w.call(who, 'POST', a.api(id, `/answers/not-right/${mark.id}/done`), {})
    expect((await done(a.editor)).status).toBe(403)
    expect((await done(people().admin)).status).toBe(200)
    expect((await done(people().owner)).status).toBe(200)
    expect((await notRight()).total).toBe(0)
    expect(await marksOf(chat)).toMatchObject([{ done: { by: { id: people().admin.userId } } }])
    // whoever says more about it opens it again
    await a.marked(id, tryId, { right: false, what: 'time', words: 'And it is the wrong month.' })
    expect((await notRight()).answers).toMatchObject([{ what: 'time' }])
    expect(await told()).toHaveLength(2)
  })

  test('about wrong rows it goes to the table, and where nobody answers for that, to those who may approve', async () => {
    const { id: tryId } = await a.talk(id, QUESTION, [{ query: BY_REGION }])
    const mark = await a.marked(id, tryId, { right: false, what: 'rows' })
    expect(mark.about).toEqual([{ kind: 'object', id: 'order', title: 'Orders' }])
    expect(mark.goesTo.map((one) => one.id).toSorted()).toEqual([people().owner.userId, people().admin.userId].toSorted())
    expect((await told()).map(({ who }) => who).toSorted()).toEqual([people().owner.userId, people().admin.userId].toSorted())
    expect((await notRight('object/order')).total).toBe(1)
  })

  test('nobody is told of what they say themselves', async () => {
    id = await a.project(ownedBy(people().admin.email))
    const { id: tryId } = await a.talk(id, QUESTION, [{ query: BY_REGION }])
    expect((await a.marked(id, tryId, { right: false, what: 'number' }, people().admin)).goesTo).toHaveLength(1)
    expect(await told()).toEqual([])
  })

  test('without a number, it is about the tables', async () => {
    const { id: tryId } = await a.talk(id, 'How many orders?', [{ query: 'SELECT count(*) AS n FROM order', numbers: [] }])
    expect((await a.marked(id, tryId, { right: false, what: 'number' })).about).toEqual([{ kind: 'object', id: 'order', title: 'Orders' }])
    // a table that the map does not have any more keeps its name
    const gone = await a.talk(id, 'How many trucks?', [{ query: 'SELECT count(*) AS n FROM truck', numbers: [], tables: ['truck'] }])
    expect((await a.marked(id, gone.id, { right: false, what: 'number' })).about).toEqual([{ kind: 'object', id: 'truck', title: null }])
  })

  test('two questions about tables in one answer are said to be right or wrong each for itself', async () => {
    const { id: tryId, chat } = await a.talk(id, QUESTION, [{ query: BY_REGION }, { key: 'read-2', query: 'SELECT count(*) AS n FROM order', numbers: [] }])
    await a.marked(id, tryId, { right: true })
    await a.marked(id, tryId, { right: false, what: 'rows', read: 'read-2' })
    expect((await marksOf(chat)).map(({ read, right }) => [read, right])).toEqual([['read-1', true], ['read-2', false]])
  })
})

describe('refused', () => {
  test('an answer that is not there, not over, or not out of a table', async () => {
    const { id: tryId, group } = await a.talk(id, QUESTION, [{ query: BY_REGION }, { key: 'bare', query: BY_REGION, bare: true }, { key: 'bad', query: BY_REGION, state: 'failed' }])
    const open = await a.talk(id, 'And now?', [{ query: BY_REGION }], { after: group, isOpen: true })
    expect(refusal(await a.say(id, open.id, { right: true }))).toEqual([409, 'conflict', 'try_not_over'])
    for (const read of ['bare', 'bad']) expect(refusal(await a.say(id, tryId, { right: true, read }))).toEqual([409, 'conflict', 'no_query'])
    expect(refusal(await a.say(id, tryId, { right: true, read: 'nothing' }))).toEqual([404, 'not_found', null])
    expect(refusal(await a.say(id, tryId, { right: true, step: 'nothing' }))).toEqual([404, 'not_found', null])
    expect(refusal(await a.say(id, crypto.randomUUID(), { right: true }))).toEqual([404, 'not_found', null])
    expect((await a.say(await a.project(), tryId, { right: true })).status).toBe(404)
    for (const body of [{}, { right: 'yes' }, { right: false }, { right: false, what: 'colour' }, { right: false, what: 'time', words: 'x'.repeat(L.words + 1) }, { right: true, question: 'x'.repeat(L.question + 1) }, { right: true, query: 'SELECT 1' }]) {
      expect((await a.say(id, tryId, body as never)).status).toBe(400)
    }
    expect((await examples()).total).toBe(1)
  })

  test('without the switch nobody says anything, and what was said is still read', async () => {
    const { id: tryId, chat } = await a.talk(id, QUESTION, [{ query: BY_REGION }])
    await a.marked(id, tryId, { right: true })
    await a.flag(false)
    try {
      expect(refusal(await a.say(id, tryId, { right: false, what: 'time' }))).toEqual([403, 'feature_disabled', 'studio.gaps.dat'])
      expect(await marksOf(chat)).toHaveLength(1)
    } finally {
      await a.flag(true)
    }
  })

  test('a project that somebody locked takes no new draft, and hears all the same that an answer was not right', async () => {
    const { id: tryId } = await a.talk(id, QUESTION, [{ query: BY_REGION }])
    const { example } = await a.marked(id, tryId, { right: true })
    const { id: other } = await a.talk(id, 'And last week?', [{ query: BY_REGION.replace('month', 'week') }])
    const locked = await a.w.call(people().admin, 'POST', a.api(id, '/locks'), { path: '', reason: 'The books are closed.' })
    expect(locked.status).toBe(201)
    expect(refusal(await a.say(id, other, { right: true }))).toEqual([409, 'conflict', 'locked'])
    await a.marked(id, other, { right: false, what: 'time' })
    await a.marked(id, tryId, { right: false, what: 'number' })
    expect((await examples()).examples.map((one) => one.id)).toContain(example!.id)
    expect((await notRight()).total).toBe(2)
  })

  test('to whoever may not change the package, and nobody of another organisation hears of it', async () => {
    const { id: tryId, chat } = await a.talk(id, QUESTION, [{ query: BY_REGION }])
    for (const role of ORG_ROLES) {
      const [mine, theirs] = [a.c.members.A[role], a.c.members.B[role]]
      const mayWrite = role !== 'viewer'
      expect([role, (await a.say(id, tryId, { right: false, what: 'time', words: 'a secret' }, mine)).status]).toEqual([role, mayWrite ? 200 : 403])
      expect([role, (await a.say(id, tryId, { right: true }, theirs)).status]).toEqual([role, 404])
      for (const rest of [`/tries/chats/${chat}/marks`, '/answers/not-right', '/examples']) {
        expect((await a.w.call(mine, 'GET', a.api(id, rest))).status).toBe(200)
        const foreign = await a.w.call(theirs, 'GET', a.api(id, rest))
        expect([role, rest, foreign.status]).toEqual([role, rest, 404])
        expect(foreign.text).not.toContain('secret')
        expect((await a.w.call(theirs, 'GET', a.api(id, rest, a.c.orgB.id))).status).toBe(404)
      }
      expect((await takeBack(tryId, mine)).status).toBe(mayWrite ? 200 : 403)
      expect((await takeBack(tryId, theirs)).status).toBe(404)
    }
  })
})

test('how often an example was used, the most used one first, and a search in the questions', async () => {
  id = await a.project(without)
  const file = SALES.find(({ path }) => path.startsWith('ontology/examples/'))!.content
  const made = [...Array(60).keys()].map((n) => ({ path: `ontology/examples/one-${n}.yaml`, content: file.replace('id: turnover-by-region', `id: one-${n}`).replace('title: Turnover by region', `title: Number ${n}`).replace("'last quarter'", `'last ${n + 2} months'`).replace('last quarter?', n === 42 ? 'the 100% year?' : 'last quarter?') }))
  await a.save(id, made)
  for (const example of ['one-7', 'one-7', 'one-42']) await a.talk(id, QUESTION, [{ query: BY_REGION, example }, { key: 'again', query: BY_REGION, example }])
  const all = await examples()
  expect([all.examples.length, all.total, all.waiting]).toEqual([L.examples, 60, 60])
  expect(all.examples.slice(0, 2).map((one) => [one.id, one.used])).toEqual([['one-7', 2], ['one-42', 1]])
  expect((await examples('?search=NUMBER%2042')).examples.map((one) => one.id)).toEqual(['one-42'])
  expect((await examples('?search=100%25')).examples.map((one) => one.id)).toEqual(['one-42'])
  expect(await examples('?search=nothing')).toEqual({ examples: [], total: 0, waiting: 60 })
  expect((await examples('?limit=3')).examples).toHaveLength(3)
})
