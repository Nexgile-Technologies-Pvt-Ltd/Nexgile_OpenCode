/** CMP-6 (#2438): the list of notes and terms, the word that the map knows already, and the jobs. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { CompanyNotes } from '@nexgile/platform-client'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import { NOTES_DUE_JOB, notesEnv, orderReading, READ_NOTES_JOB, registerCompanyNoteJobs } from '../jobs.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { modelThat, type NotesWorld, notesWorld } from './notes-world.ts'

let n: NotesWorld
let sales: string
beforeAll(async () => {
  n = await notesWorld()
  sales = (await n.connect('Sales')).id
}, 60_000)
beforeEach(() => n.clear())
afterAll(() => n?.close(), 60_000)

test('the list has what is to be decided first, goes on page by page, and finds words', async () => {
  for (let at = 1; at <= 7; at++) await n.term(`word ${at}`, `The meaning of ${at}, within ${at} days.`)
  await n.read()
  await n.approve('word/word-3')
  const note = await n.note(sales, 'word 5', 'The meaning of 5, within 50 days.')
  await n.read()
  await n.term('word 9', 'Nobody has read it yet.')
  const all = await n.list()
  expect(all.items.map(({ about, state }) => `${(about as { word: string }).word} ${state}`)).toEqual([
    'word 5 differs', 'word 1 proposed', 'word 2 proposed', 'word 4 proposed', 'word 5 proposed', 'word 6 proposed', 'word 7 proposed', 'word 3 taken_over', 'word 9 unread',
  ])
  expect(all.counts).toEqual({ differs: 1, proposed: 6, own: 0, taken_over: 1, none: 0, unread: 1 })
  const pages: string[] = []
  for (let cursor: string | null = ''; cursor !== null;) {
    const page: CompanyNotes = CompanyNotes.parse(await n.ok(n.app.call(n.P.admin, 'GET', n.at(`/notes?limit=2${cursor && `&cursor=${encodeURIComponent(cursor)}`}`))))
    expect(page.items.length).toBeLessThanOrEqual(2)
    pages.push(...page.items.map(({ of }) => of))
    cursor = page.nextCursor
  }
  expect(pages).toEqual(all.items.map(({ of }) => of))
  const found = async (query: string) => (await n.list(`&query=${encodeURIComponent(query)}`)).items.length
  expect([await found('50 days'), await found('meaning WORD 5'), await found('%'), await found('Sales'), await found('Project SHOP word 9')]).toEqual([1, 2, 0, 1, 1])
  // only what belongs to one entry: what its page shows
  const ofOne = await n.list('&entry=word/word-5')
  expect([ofOne.items.map(({ of, state }) => [of === note.id, state]), ofOne.counts.differs, ofOne.counts.proposed]).toEqual([[[true, 'differs'], [false, 'proposed']], 1, 1])
  expect((await n.list('&state=taken_over')).items).toHaveLength(1)
})

test('a note is for people who may ask its database, also of one that is open for everybody, and a term for people who read its project', async () => {
  const note = await n.note(sales, 'active customer', 'A customer with a paid order in the last 90 days.')
  const term = await n.term('active customer', 'A customer with a paid order in the last 12 months.')
  const seenBy = async (who: typeof n.P.viewer) => { const { items, counts } = await n.list('', who); return [items.map(({ of }) => (of === note.id ? 'note' : of === term.id ? 'term' : of)).sort(), Object.values(counts).reduce((sum, count) => sum + count, 0)] }
  for (const isRead of [false, true]) {
    if (isRead) await n.read()
    for (const who of [n.P.owner, n.P.admin, n.P.editor, n.P.member]) expect([isRead, await seenBy(who)]).toEqual([isRead, [['note', 'term'], 2]])
    expect([isRead, await seenBy(n.P.viewer)]).toEqual([isRead, [['term'], 1]])
    // who may approve in the map and ask no database reads no note either
    await n.withRights(n.P.viewer, ['company_map.write', 'company_map.approve'], async () => expect([isRead, await seenBy(n.P.viewer)]).toEqual([isRead, [['term'], 1]]))
    await n.withRights(n.P.viewer, ['data.ask'], async () => expect([isRead, await seenBy(n.P.viewer)]).toEqual([isRead, [['note', 'term'], 2]]))
  }
})

test('what is no cursor, no state and no entry is refused, and nothing of another organisation comes', async () => {
  const at = (query: string) => n.refused(n.app.call(n.P.admin, 'GET', n.at(`/notes?${query}`)))
  const broken = [JSON.stringify([1, 'a', "x' or true"]), '[1]', 'null', '{"rank":1}'].map((text) => Buffer.from(text).toString('base64url'))
  for (const query of ['cursor=x', ...broken.map((cursor) => `cursor=${cursor}`), 'state=secret', 'entry=word', 'entry=../x', 'limit=0', 'limit=101', 'what=1']) expect([query, await at(query)]).toEqual([query, '400 validation_failed'])
  await n.term('word 1', 'The meaning of 1.')
  expect(await n.refused(n.app.call(n.outsider, 'GET', n.at('/notes')))).toBe('404 not_found')
  expect(CompanyNotes.parse(await n.ok(n.app.call(n.outsider, 'GET', `/api/v1/orgs/${n.c.orgB.id}/company-map/notes`))).items).toEqual([])
})

test('the map knows a word already: by its title, by another word and in the plural, a draft only for people who write', async () => {
  await n.term('active customer', 'A customer with a paid order in the last 90 days.', { allowed: ['buyer'] })
  await n.read()
  expect([(await n.known('Active  Customers'))?.id, (await n.known('buyer'))?.state, await n.known('customer'), await n.known('active')]).toEqual(['active-customer', 'draft', null, null])
  expect(await n.known('active customer', n.P.viewer)).toBeNull()
  await n.approve('word/active-customer')
  expect(await n.known('active customer', n.P.viewer)).toMatchObject({ id: 'active-customer', title: 'active customer', text: 'A customer with a paid order in the last 90 days.', counts: true })
  for (const word of ['', 'x'.repeat(101)]) expect(await n.refused(n.app.call(n.P.editor, 'GET', n.at(`/known-word?word=${word}`)))).toBe('400 validation_failed')
})

test('while the switch is off every route says so, no job reads anything, and nothing is written', async () => {
  const term = await n.term('active customer', 'A customer with a paid order in the last 90 days.')
  const env = { ...notesEnv(n.w.deps), queue: createJobQueue(n.w.t.db) }
  const registry = new JobRegistry()
  registerCompanyNoteJobs(registry, () => env)
  const run = (kind: string, orgId: string | null) => registry.get(kind)!.handler({} as never, { jobId: Bun.randomUUIDv7(), kind, orgId, attempt: 1, maxAttempts: 1, log: n.w.deps.logger, signal: new AbortController().signal, db: n.w.t.db, queue: env.queue, now: () => new Date(n.w.clock.now) })
  const ordered = async () => ((await n.sql`select count(*)::int as n from jobs where org_id = ${n.A} and kind = ${READ_NOTES_JOB}`) as { n: number }[])[0]!.n
  await n.flag('cloud.company_map', false)
  try {
    for (const [method, path, body] of [['GET', '/notes'], ['GET', '/known-word?word=x'], ['POST', `/notes/${term.id}`, { right: 'entry', expectedVersion: 1 }], ['POST', `/notes/${term.id}/ask`, {}]] as const) expect(await n.refused(n.app.call(n.P.admin, method, n.at(path), body))).toBe('403 feature_disabled')
    await run(NOTES_DUE_JOB, null)
    await run(READ_NOTES_JOB, n.A)
    expect([await ordered(), (await n.sql`select 1 from company_map_notes where org_id = ${n.A}`).length, (await n.sql`select 1 from company_map_entries where org_id = ${n.A}`).length]).toEqual([0, 0, 0])
  } finally {
    await n.flag('cloud.company_map', true)
  }
  await whileShut(n.w.t.admin, n.A, async () => expect(await orderReading(env)).toBe(0))
  // and with it on: one job at a time, however often somebody looks
  await run(NOTES_DUE_JOB, null)
  n.w.clock.now += 61_000
  expect([await orderReading(env), await ordered()]).toEqual([0, 1])
  await run(READ_NOTES_JOB, n.A)
  expect(await n.became(term)).toBe('proposed word/active-customer')
  await n.sql`delete from jobs where kind = ${READ_NOTES_JOB}`
  n.w.clock.now += 61_000
  expect([await orderReading(env), await ordered()]).toEqual([0, 0])
})

test('two programs at once, and a note that changes while a model thinks: each sentence is read once, and as it is now', async () => {
  for (let at = 1; at <= 12; at++) await n.term(`word ${at}`, `The meaning of ${at}.`)
  await Promise.all([n.read(), n.read(), n.read()])
  expect([(await n.keys()).length, (await n.list()).counts.proposed]).toEqual([12, 12])
  const note = await n.note(sales, 'churn', 'Customers who leave within 30 days.')
  const model = modelThat()
  const slow = { ask: async (request: Parameters<typeof model.ask>[0]) => { await n.changeNote(sales, note, 'Customers who leave within 60 days.'); return model.ask(request) } }
  expect(await n.read(slow)).toMatchObject({ read: 0, again: 1 })
  expect(await n.became(note)).toBe('unread')
  await n.read(model)
  expect((await n.entry('word/churn')).content.description).toBe('Customers who leave within 60 days.')
  // a note that is deleted meanwhile is in the way of nobody
  const gone = await n.note(sales, 'margin', 'Turnover without costs.')
  const deletes = { ask: async (request: Parameters<typeof model.ask>[0]) => { await n.sql`delete from data_notes where id = ${gone.id}`; return model.ask(request) } }
  expect(await n.read(deletes)).toMatchObject({ read: 0, again: 1 })
  expect(await n.keys()).not.toContain('word/margin')
  // the entry that it was compared with says something else by now: it is compared again
  await n.approve('word/churn')
  const term = await n.term('churn', 'Whoever has no contract any more.')
  const changes = { ask: async (request: Parameters<typeof model.ask>[0]) => { const { revision, content } = await n.entry('word/churn'); await n.ok(n.app.call(n.P.admin, 'POST', n.at('/entries/word/churn'), { decision: 'change', revision, content: { ...content, description: 'Whoever has no contract any more.' } })); const draft = await n.entry('word/churn'); await n.ok(n.app.call(n.P.owner, 'POST', n.at('/entries/word/churn'), { decision: 'approve', seen: draft.digest, revision: draft.revision })); return model.ask(request) } }
  expect(await n.read(changes)).toMatchObject({ read: 0, again: 1 })
  expect(await n.became(term)).toBe('unread')
  await n.read(model)
  expect(await n.became(term)).toBe('taken_over word/churn')
})

test('a model that is away, or that answers what nobody can read, keeps nothing from being read', async () => {
  await n.term('active customer', 'A customer with a paid order in the last 90 days.')
  const away = await n.read({ ask: async () => { throw new Error('away') } })
  expect([away.entries, away.run?.why]).toEqual([1, 'away'])
  await n.term('lead', 'Somebody who asked for an offer.')
  const unreadable = await n.read({ ask: async () => ({ text: 'Sure! Here is what I think.', model: 'made-up', usage: { input: 1, output: 1 } }) })
  expect([unreadable.entries, unreadable.run?.why]).toEqual([1, 'unreadable'])
})

test('a map that is full takes no more, and what waits is read when there is room', async () => {
  const { COMPANY_MAP_LIMITS } = await import('@nexgile/platform-client')
  const term = await n.term('active customer', 'A customer with a paid order in the last 90 days.')
  await n.write('word/one', { title: 'One', description: 'One.', source: { kind: 'person', ref: 'person:x' } })
  await n.sql`insert into company_map_entries select (jsonb_populate_record(e, jsonb_build_object('entry_id', 'copy-' || i))).* from company_map_entries e, generate_series(1, ${COMPANY_MAP_LIMITS.entries - 1}) i where e.org_id = ${n.A} and e.entry_id = 'one'`
  expect(await n.read()).toMatchObject({ read: 0, again: 0 })
  expect(await n.became(term)).toBe('unread')
  await n.sql`delete from company_map_entries where org_id = ${n.A} and entry_id like 'copy-%'`
  await n.read()
  expect(await n.became(term)).toBe('proposed word/active-customer')
})
