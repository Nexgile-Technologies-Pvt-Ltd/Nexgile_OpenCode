/**
 * Files while other people write, as the test by chance (../../__tests__/life-by-chance.integration.ts) found it: an entry that counts while somebody writes a change of it that is not for everybody, a
 * thing with a part that somebody may not see, what waits beside an entry and says what it says by now, and entries that no file of the set is about.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { from } from '../../__tests__/company-world.ts'
import { counted, filesWorld, smallMap, type FilesWorld } from './files-world.ts'

let m: FilesWorld
let program: string
beforeAll(async () => {
  m = await filesWorld('beside')
  await smallMap(m)
  program = await m.token(m.owner, ['company_map:read', 'company_map:write'])
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const change = async (key: string, content: Record<string, unknown>, who: Person = m.owner) => { const now = await m.entry(key, who); await m.decide(key, { decision: 'change', revision: now.revision, content: { ...now.content, ...content }, note: '' }, who) }
const decide = async (key: string, body: Record<string, unknown>, who: Person = m.admin) => m.decide(key, { ...body, revision: (await m.entry(key, who)).revision } as Parameters<FilesWorld['decide']>[1], who)
const ids = async (kind: string) => (await m.list(`?state=all&limit=100&kind=${kind}`)).entries.map(({ id }) => id).sort()
const revisions = async () => Object.fromEntries((await m.list('?state=all&limit=100')).entries.map(({ kind, id, revision }) => [`${kind}/${id}`, revision]))
/** When the versions of the map were made, the newest one first. */
const versions = async () => ((await m.w.call(m.owner, 'GET', m.url('/versions'))).body as { versions: Array<{ version: { at: string } }> }).versions.map(({ version }) => version.at)
const back = async (to: string, who: Person) => { const [seen] = await versions(); expect((await m.w.call(who, 'POST', m.url('/versions/back'), { to, seen, note: 'Too early' })).status).toBe(200) }
const NUMBER = 'ontology/numbers/turnover.yaml'

test('the files of an entry that counts, while somebody writes a change of it over a table that is not for everybody: sent back they change nothing, and nobody gets a second one', async () => {
  const mine = await m.out(m.editor)
  await change('number/turnover', { object: 'order', title: 'Turnover of the orders' })
  expect((await m.entry('number/turnover', m.editor)).title).not.toBe('Turnover of the orders')
  const all = Object.keys(mine).length - 1
  const writes = await m.writes()
  expect(await m.out(m.editor)).toEqual(mine)
  expect(await m.take(mine)).toEqual(counted({ same: all }))
  expect([await ids('number'), await m.writes()]).toEqual([['in-stock', 'turnover'], writes])

  // another text is refused, and the answer says nothing about what somebody else writes
  const { mistakes } = await m.compare({ ...mine, [NUMBER]: mine[NUMBER]!.replace(/^title: .*$/m, 'title: Sales') })
  expect(mistakes).toEqual([expect.objectContaining({ file: NUMBER, message: 'There is more in this entry than you may see, so you cannot change it. Somebody who may ask all of its sources can.' })])
  expect(await m.writes()).toBe(writes)
  await decide('number/turnover', { decision: 'reject', means: 'back', note: 'No' })
})

test('a proposal for a thing with a part that somebody may not see is not shown to them, and nobody sends a part that they may not ask', async () => {
  const files = await m.out(m.owner)
  const thing = 'ontology/things/customer.yaml'
  const shop = files[thing]!.replace(/^in:\n(?: .*\n)+/m, 'in:\n  crm: { object: customer, key: number }\n  erp: { object: customer, key: number }\n')
  expect(await m.take({ [thing]: shop }, program)).toMatchObject({ changed: 1 })
  expect((await m.entry('thing/customer', m.owner)).proposals).toHaveLength(1)
  const theirs = await m.w.call(m.editor, 'GET', m.url('/entries/thing/customer'))
  expect([theirs.body.proposals, theirs.body.more, theirs.text.includes('erp')]).toEqual([[], true, false])
  const { digest } = (await m.entry('thing/customer', m.owner)).proposals[0]!
  await decide('thing/customer', { decision: 'turn_down', proposal: digest, note: 'No' }, m.owner)

  const { mistakes } = await m.compare({ [thing]: shop.replace('title: ', 'title: My ') }, m.editor)
  expect(mistakes.map(({ message }) => message)).toEqual(['There is no source "erp" that you can ask. Leave this file out, or let somebody bring it in who can.'])
})

test('what waits beside an entry goes when the entry says the same by now, and what says what counts is no change that somebody has to approve', async () => {
  const file = (await m.out())[NUMBER]!
  const { title } = await m.entry('number/turnover')
  const named = (title: string) => ({ [NUMBER]: file.replace(/^title: .*$/m, `title: ${title}`) })
  await m.take(named('Net sales'), program)
  expect((await m.entry('number/turnover')).proposals).toHaveLength(1)
  // somebody writes the same by hand, and another one approves it
  await change('number/turnover', { title: 'Net sales' })
  expect((await m.entry('number/turnover')).proposals).toEqual([])
  await m.approve('number/turnover')
  expect((await m.list('?state=open')).entries).toEqual([])

  // while a change is written a program sends the words of before, and somebody goes back to the version with them
  await change('number/turnover', { title: 'Gross sales' })
  await m.take({ [NUMBER]: file }, program, { again: true })
  const { digest } = (await m.entry('number/turnover')).proposals[0]!
  await back((await versions())[1]!, m.owner)
  expect(await m.entry('number/turnover')).toMatchObject({ title: 'Gross sales', state: 'draft', proposals: [{ digest }] })
  await decide('number/turnover', { decision: 'take', proposal: digest })
  expect(await m.entry('number/turnover')).toMatchObject({ title, state: 'approved', proposals: [] })
  expect((await m.list('?state=open')).entries).toEqual([])
})

test('files of some entries leave the others as they are, also after somebody went back to an older version, and a program moves nothing to an area', async () => {
  const before = (await versions())[0]!
  await change('word/client', { title: 'Client of the house' })
  await m.approve('word/client')
  await back(before, m.admin)
  const now = await revisions()
  const head = 'format: nexgile.company-map/v1\nareas:\n  object/invoice: Finance\n'
  const invoice = (await m.out())['ontology/objects/invoice.yaml']!.replace(/^title: .*$/m, 'title: Bill')
  expect(await m.take({ 'company-map.yaml': head, 'ontology/objects/invoice.yaml': invoice }, program)).toMatchObject({ changed: 1, areas: 0 })
  expect(await revisions()).toEqual({ ...now, 'object/invoice': now['object/invoice']! + 1 })
  expect((await m.entry('object/invoice')).area).toBeNull()
  // whoever has open what nobody sent still decides about it
  await m.decide('word/client', { decision: 'stop', revision: now['word/client'], note: 'Nobody says it' }, m.admin)
})
