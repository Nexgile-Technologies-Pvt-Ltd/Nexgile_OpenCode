/** CMP-6 (#2438): a note and a term whose text was taken over show the words of the entry, and are changed in the map; without the map each says again what it said. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { DataNote, SpecTerm, type OnCompanyMap } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { promptTerms, type TermsEnv, usableTerms } from '../../../specs/terms.ts'
import { DBT } from '../../models/__tests__/models-world.ts'
import { sourceKeyOf } from '../store.ts'
import { modelThat, type NotesWorld, notesWorld } from './notes-world.ts'

const IN_90 = 'A customer with a paid order in the last 90 days.'
const IN_60 = 'A customer with a paid order in the last 60 days.'
const IN_12 = 'Customer with an order in the last 12 months.'
let n: NotesWorld
let sales: string
beforeAll(async () => { n = await notesWorld(); sales = (await n.connect('Sales')).id }, 60_000)
beforeEach(() => n.clear())
afterAll(() => n?.close(), 60_000)

const notes = async (who: Person = n.P.member, connection = sales): Promise<DataNote[]> => ((await n.ok(n.app.call(who, 'GET', `/api/v1/orgs/${n.A}/data-connections/${connection}/notes`))) as { items: unknown[] }).items.map((one) => DataNote.parse(one))
const note = async (id: string, who?: Person) => (await notes(who)).find((one) => one.id === id)!
const terms = async (project: string | null, who: Person = n.P.editor): Promise<SpecTerm[]> => ((await n.ok(n.app.call(who, 'GET', n.terms(project)))) as { items: unknown[] }).items.map((one) => SpecTerm.parse(one))
const term = async (project: string | null, id: string, who?: Person) => (await terms(project, who)).find((one) => one.id === id)!
const saved = ({ id, revision, term: word, language, meaning, allowed, avoid, exceptions, codeName, state, ownerUserId }: SpecTerm, over: Partial<SpecTerm> = {}) => ({ id, body: { revision, term: word, language, meaning, allowed, avoid, exceptions, codeName, state, ownerUserId, ...over } })
const save = (project: string | null, { id, body }: ReturnType<typeof saved>, who: Person = n.P.editor) => n.app.call(who, 'PUT', `${n.terms(project)}/${id}`, body)
const without = async <T>(run: () => Promise<T>): Promise<T> => { await n.flag('cloud.company_map', false); try { return await run() } finally { await n.flag('cloud.company_map', true) } }
/** Changes an entry and approves it, as two people do. */
const change = async (name: string, description: string) => {
  const entry = await n.entry(name)
  await n.ok(n.app.call(n.P.editor, 'POST', n.at(`/entries/${name}`), { decision: 'change', revision: entry.revision, content: { ...entry.content, description } }))
  await approve(name)
}
const short = (map: OnCompanyMap | undefined) => map && [map.state, map.entry, map.text, map.responsible]
/** Somebody else than whoever wrote it approves. */
const approve = async (name: string, who: Person = n.P.owner) => { const now = await n.entry(name); await n.ok(n.app.call(who, 'POST', n.at(`/entries/${name}`), { decision: 'approve', seen: now.digest, revision: now.revision })) }
const env = (isOn = true): TermsEnv => ({ flagEnabled: (key) => key !== 'cloud.company_map' || isOn, now: n.w.deps.now })
const inOrg = <T>(run: Parameters<typeof n.w.t.db.withOrg<T>>[1]) => n.w.t.db.withOrg(n.A, run, { name: 'test.terms' })

test('a note that was taken over shows what the map says, and is changed there', async () => {
  const mine = await n.note(sales, 'active customer', IN_90)
  const before = await note(mine.id)
  expect(before.map).toBeUndefined()
  await n.read()
  expect([short((await note(mine.id)).map), (await note(mine.id)).note]).toEqual([['proposed', 'word/active-customer', null, null], IN_90])
  await approve('word/active-customer')
  await change('word/active-customer', IN_60)
  const now = await note(mine.id)
  expect([now.note, short(now.map)]).toEqual([IN_60, ['taken_over', 'word/active-customer', IN_60, expect.any(String)]])
  // another text is refused, and says where it is changed; the same one is no change
  const patch = (body: object, who: Person = n.P.member) => n.app.call(who, 'PATCH', `/api/v1/orgs/${n.A}/data-connections/${sales}/notes/${mine.id}`, { expectedVersion: now.version, ...body })
  const refused = await patch({ note: 'Whoever paid this year.' })
  expect([refused.status, (refused.body as { error: unknown }).error]).toEqual([409, expect.objectContaining({ code: 'conflict', details: { reason: 'in_company_map', entry: 'word/active-customer' }, message: expect.stringContaining('company map') })])
  for (const same of [IN_60, undefined]) expect(((await n.ok(patch(same === undefined ? {} : { note: same }))) as { note: DataNote }).note).toMatchObject({ note: IN_60, version: now.version })
  // without the map it says again what it said, to the letter
  expect(await without(() => note(mine.id))).toEqual(before)
  // whoever gives it another word saves what they saw
  const renamed = ((await n.ok(patch({ about: { term: 'active client' } }))) as { note: DataNote }).note
  expect([renamed.about, renamed.note]).toEqual([{ term: 'active client' }, IN_60])
  expect(await without(() => note(mine.id))).toMatchObject({ note: IN_60 })
})

test('a term of a project and one of the organisation show the map, with who is responsible, and keep their own words to use and to avoid', async () => {
  const of = await n.project('SHOP')
  const ours = await n.term('active customer', IN_90, { project: null, allowed: ['active buyer'], avoid: ['regular'] })
  await n.read()
  await approve('word/active-customer')
  const theirs = await n.term('active customer', IN_90, { project: of, allowed: ['buyer'] })
  await n.read()
  await change('word/active-customer', IN_60)
  for (const one of [await term(of, theirs.id), await term(null, ours.id), await term(of, ours.id)]) expect([one.meaning, short(one.map)]).toEqual([IN_60, ['taken_over', 'word/active-customer', IN_60, expect.any(String)]])
  expect((await term(null, ours.id)).allowed).toEqual(['active buyer'])

  const shown = await term(of, theirs.id)
  expect(await n.refused(save(of, saved(shown, { meaning: IN_12 })))).toBe('409 conflict in_company_map')
  // the rest of it is saved as before, with the text that the person saw: it still says the same as its entry
  const more = SpecTerm.parse(await n.ok(save(of, saved(shown, { codeName: 'ActiveCustomer' }))))
  expect([more.codeName, more.meaning, more.revision, more.map?.state]).toEqual(['ActiveCustomer', IN_60, 2, 'taken_over'])
  await n.read()
  expect(await n.became(theirs)).toBe('taken_over word/active-customer')
  // a client that read the term before the map was there sends its own old words back: that is no change of the text
  const old = saved({ ...(await term(null, ours.id)), meaning: IN_90 }, { avoid: ['regular', 'usual customer'] })
  expect(SpecTerm.parse(await n.ok(save(null, old, n.P.admin)))).toMatchObject({ meaning: IN_60, avoid: ['regular', 'usual customer'] })
})

test('without the map nothing is asked of it, and a term is what it was', async () => {
  const of = await n.project('SHOP')
  const own = await n.term('active customer', IN_90, { project: of })
  const before = await without(() => terms(of))
  await n.read()
  await approve('word/active-customer')
  await change('word/active-customer', IN_60)
  expect(await without(() => terms(of))).toEqual(before)
  expect(Object.keys(before[0]!)).not.toContain('map')
  expect(await inOrg((tx) => usableTerms(tx, env(false), of, n.P.editor.userId))).toMatchObject([{ meaning: IN_90 }])
  // and a save there changes the words of the term, as it always did
  expect(SpecTerm.parse(await without(async () => n.ok(save(of, saved(own, { meaning: IN_12 })))))).toMatchObject({ meaning: IN_12, revision: 2 })
})

test('what counts reaches the checks, the glossary and the agents of Specs; a difference that nobody decided only the agents, in words', async () => {
  const of = await n.project('SHOP')
  await n.note(sales, 'net turnover', 'Without tax and shipping.')
  await n.term('active customer', IN_90, { project: null })
  await n.read()
  await approve('word/active-customer')
  await approve('word/net-turnover')
  await change('word/active-customer', IN_60)
  const other = await n.term('active customer', IN_12, { project: of })
  const ofSource = await n.term('net turnover', 'Without tax and shipping.', { project: of })
  await n.read(modelThat({ compares: { [IN_12]: 'other' } }))
  expect([await n.became(other), await n.became(ofSource)]).toEqual(['differs word/active-customer 12 months', 'taken_over word/net-turnover'])
  await change('word/net-turnover', 'Without tax, shipping and returns.')

  const meanings = async (run: () => Promise<{ term: string; meaning: string }[]>) => Object.fromEntries((await run()).map((one) => [one.term, one.meaning]))
  const ask = (userId?: string) => meanings(() => inOrg((tx) => usableTerms(tx, env(), of, userId)))
  const prompt = (userId?: string) => meanings(() => inOrg((tx) => promptTerms(tx, env(), { projectId: of, ...(userId && { userId }), texts: ['An active customer and their net turnover.'] })))
  expect(await ask(n.P.editor.userId)).toEqual({ 'active customer': IN_12, 'net turnover': 'Without tax, shipping and returns.' })
  // what is made for everybody, such as a file in a repository, has nothing out of a source
  expect(await ask()).toEqual({ 'active customer': IN_12, 'net turnover': 'Without tax and shipping.' })
  expect(await prompt(n.P.editor.userId)).toEqual({ 'active customer': `${IN_12} BUT the company map says something else: “${IN_60}” Nobody has decided which of the two is right: ask the person.`, 'net turnover': 'Without tax, shipping and returns.' })
  // somebody decided: it is said no more
  await n.decide(await n.row(other), 'both')
  expect((await prompt(n.P.editor.userId))['active customer']).toBe(IN_12)
  expect(short((await term(of, other.id)).map)).toEqual(['own', 'word/active-customer', IN_60, expect.any(String)])
  await n.decide(await n.row(other), 'entry')
  expect((await prompt(n.P.editor.userId))['active customer']).toBe(IN_60)
  // nobody is to go by the entry any more
  const entry = await n.entry('word/active-customer')
  await n.ok(n.app.call(n.P.admin, 'POST', n.at('/entries/word/active-customer'), { decision: 'stop', revision: entry.revision, note: 'We count by order value now.' }))
  expect((await prompt(n.P.editor.userId))['active customer']).toBe(`The company map says that nobody is to go by this meaning any more: “${IN_12}” Ask the person what counts now.`)
  expect(short((await term(of, other.id)).map)).toEqual(['outdated', 'word/active-customer', null, null])
})

test('for somebody who may not ask the source, and for a guest, a term is what it was', async () => {
  const of = await n.project('SHOP')
  const own = await n.term('net turnover', 'Without tax.', { project: of })
  const closed = (await n.connect('Books')).id
  await n.change(closed, { audience: { of: 'people', people: [n.P.member.userId, n.P.admin.userId] } })
  await n.note(closed, 'net turnover', 'Without tax and shipping.')
  await n.sql`update data_notes set created_at = created_at - interval '1 day' where org_id = ${n.A}`
  await n.read(modelThat({ compares: { 'Without tax.': 'other' } }))
  await approve('word/net-turnover')
  expect(short((await term(of, own.id, n.P.member)).map)).toEqual(['differs', 'word/net-turnover', 'Without tax and shipping.', expect.any(String)])
  const hidden = await term(of, own.id, n.P.editor)
  expect([hidden.meaning, hidden.map]).toEqual(['Without tax.', undefined])
  expect(JSON.stringify(await terms(of, n.P.editor))).not.toContain('net-turnover')
  // they change it as before, and hear nothing of an entry
  expect(SpecTerm.parse(await n.ok(save(of, saved(hidden, { meaning: 'Without any tax.' }))))).toMatchObject({ meaning: 'Without any tax.' })
})

test('a number that names a table nobody goes by any more says nothing, and its term shows its own words again', async () => {
  const of = await n.project('SHOP')
  await n.bring(DBT)
  const order = await n.entry('object/order')
  const key = await inOrg(async (tx) => (await sourceKeyOf(tx, sales))!)
  await n.ok(n.app.call(n.P.editor, 'POST', n.at('/entries/object/order'), { decision: 'change', revision: order.revision, content: { ...order.content, questions: { connection: key, rows: [{ who: 'role:sales', all: true }] } } }))
  for (const name of ['object/order', 'number/turnover']) await n.approve(name)
  const own = await n.term('turnover', 'What all orders bring in.', { project: of })
  await n.read(modelThat({ compares: { 'What all orders bring in.': 'same' } }))
  expect(short((await term(of, own.id)).map)).toEqual(['taken_over', 'number/turnover', expect.any(String), expect.any(String)])
  const { revision } = await n.entry('object/order')
  await n.ok(n.app.call(n.P.admin, 'POST', n.at('/entries/object/order'), { decision: 'stop', revision, note: 'The table is not filled any more.' }))
  const now = await term(of, own.id)
  expect([now.meaning, short(now.map)]).toEqual(['What all orders bring in.', ['proposed', 'number/turnover', null, null]])
})

test('a term that belongs to an entry is in the list "Who uses it" of that one, until it does not any more', async () => {
  const of = await n.project('SHOP')
  const uses = async () => ((await n.ok(n.app.call(n.P.editor, 'GET', n.at('/uses?entries=word/active-customer')))) as { uses: { part: string; id: string; title: string; path: string | null }[] }).uses.map(({ part, title, path }) => [part, title, path])
  await n.term('active customer', IN_90, { project: null })
  await n.read()
  await approve('word/active-customer')
  const ours = ['term', 'active customer', null]
  expect(await uses()).toEqual([ours])
  const other = await n.term('active customer', IN_12, { project: of })
  await n.read(modelThat({ compares: { [IN_12]: 'other' } }))
  expect(await uses()).toEqual([ours])
  await n.decide(await n.row(other), 'entry')
  const theirs = ['term', 'active customer', '/specs/SHOP/settings/terms']
  expect((await uses()).sort()).toEqual([ours, theirs].sort())
  await n.decide(await n.row(other), 'both')
  expect(await uses()).toEqual([ours])
  await n.decide(await n.row(other), 'entry')
  await n.ok(n.app.call(n.P.editor, 'DELETE', `${n.terms(of)}/${other.id}`), 204)
  expect(await uses()).toEqual([ours])
})
