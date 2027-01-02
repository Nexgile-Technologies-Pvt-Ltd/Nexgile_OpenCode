/**
 * A business system says "done", and something else stands there than what was sent, in the whole program (docs/agents/kept-otherwise.md): the agent hears it, a person looks at what is
 * about money, the next one knows it before, whoever says yes sees where the text will end, and operators see it over all runs.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { asksFor, decide, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Heard, type Says, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
/** An email address is hidden from the model, and whoever decides reads it. */
const CONTENT = `    content:
      places: { input: { email: hide }, from_outside: { email: hide }, to_model: { email: hide } }
      shownToPeople: [email]
`
const STANDS = `state: approved
source: { kind: document, ref: returns.md }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`
const CARD = `id: get-card
title: Read the card of a customer
object: invoice
connection: ledgerly
call: { method: GET, path: /cards }
input: { type: object, properties: { customer: { type: string, maxLength: 40 } }, required: [customer] }
output: { type: object, properties: { limit: { type: string, format: decimal, currency: EUR }, contact: { type: string }, note: { type: string } }, required: [limit] }
${STANDS}`
const action = (id: string, title: string, field: string, shape: string, { approval = '{ when: never, reason: It can be set again. }' } = {}): string => `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: POST, path: /cards }
input: { type: object, properties: { customer: { type: string, title: Customer, maxLength: 40 }, ${field}: ${shape} }, required: [customer, ${field}] }
effect: final
undo: null
key: ["\${run.id}", "\${input.customer}", "${id}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-card, with: { customer: "\${input.customer}" }, expect: "true" }
limit: { count_of: actions, max: 400, per: day, for: area }
approval: ${approval}
${STANDS}`

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let emma: Talker
let hana: Talker
let otto: Talker
let ada: Talker
/** What the agent does, one after the other. */
let does: Array<Says | ((heard: Heard) => Says)> = []
const files = helpdeskFiles()
const heard: string[] = []
let customer = ''
let nth = 0

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replace(/^(  finance:\n)/mu, `$1${CONTENT}`))
  program = await t.start({ fetch: world.fetch })
  files.delete('tests/a-talk-about-a-refund.yaml')
  const put = (path: string, text: string) => files.set(path, new TextEncoder().encode(text))
  const change = (path: string, from: string, to: string) => put(path, new TextDecoder().decode(files.get(path)!).replaceAll(from, to))
  put('ontology/reads/get-card.yaml', CARD)
  put('ontology/actions/set-limit.yaml', action('set-limit', 'Set the credit limit', 'limit', '{ type: string, title: Credit limit, format: decimal, currency: EUR }'))
  put('ontology/actions/set-contact.yaml', action('set-contact', 'Set the contact', 'contact', '{ type: string, title: Contact, maxLength: 200 }'))
  put('ontology/actions/write-note.yaml', action('write-note', 'Write a note', 'note', '{ type: string, title: Note, maxLength: 200 }'))
  put('ontology/actions/sign-note.yaml', action('sign-note', 'Write a note that is signed', 'note', '{ type: string, title: Note, maxLength: 200 }', { approval: '{ when: always, by: role:finance-head, deadline: 4h, stand_in: role:head-office }' }))
  change('agents/refunds.yaml', 'read:find-rules, action:', 'read:find-rules, read:get-card, action:set-limit, action:set-contact, action:write-note, action:sign-note, action:')
  change('policies/helpdesk.cedar', 'Action::"book-refund",', 'Action::"book-refund", Action::"get-card", Action::"set-limit", Action::"set-contact", Action::"write-note", Action::"sign-note",')
  await helpdeskIn(program, { files })
  const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles }))
  ;[emma, hana, otto, ada] = await Promise.all([talker('Emma', 'employee'), talker('Hana', 'finance-head'), talker('Otto', 'operator'), talker('Ada', 'auditor')])
  world.script = (now) => {
    heard.push(...now.answers.slice(-1))
    const next = does.shift()
    return next === undefined ? 'It is done.' : typeof next === 'function' ? next(now) : next
  }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  customer = `K-${++nth}`
  world.cards.set(customer, { limit: '500.00', contact: '', note: '' })
  world.cardKeeps = (fields) => fields
  heard.length = 0
})
const cutNote = (most: number) => (fields: JsonObject): JsonObject => (typeof fields.note === 'string' ? { ...fields, note: fields.note.slice(0, most) } : fields)
const NOTE = 'The customer pays late since autumn, please call before each delivery.'
const write = (tool: string, input: JsonObject): Says => ({ tool, input: { customer, ...input } })
const list = async (who = otto) => (await who.ask('GET', '/kept-otherwise')).body
const eventsOf = async (run: string): Promise<any[]> => (await otto.ask('GET', `/runs/${run}/events`)).body.events.map(({ event }: any) => event)
const results = async (): Promise<any[]> => (await otto.ask('GET', '/unknown-results')).body.results

test('the agent hears that the note was cut, the run says it without the words, and operators see it beside what the package lets in', async () => {
  world.cardKeeps = cutNote(40)
  does = [write('write-note', { note: NOTE }), 'The note is there, but it ends after "please call".']
  const run = await emma.begin(`Write on the card of ${customer}: ${NOTE}`)
  expect(wordsOf(await emma.answer(run))).toContain('ends after')
  expect(world.cards.get(customer)!.note).toBe(NOTE.slice(0, 40))
  expect(heard.join('\n')).toContain('note')
  expect(heard.join('\n')).toContain('40')
  const { kept, total } = await list()
  expect(total).toBe(1)
  expect(kept).toEqual([{
    id: expect.any(String), state: 'now', package: 'helpdesk', action: 'write-note', connection: 'ledgerly', field: 'note', how: 'cut', by: 40, title: 'Write a note', fieldTitle: 'Note', most: 200, times: 1,
    firstAt: expect.any(String), lastAt: expect.any(String), lastRun: expect.any(String), lastAction: expect.any(String), overAt: null, overBy: null,
  }])
  const done = (await eventsOf(kept[0].lastRun)).find(({ type }) => type === 'action.done')
  expect(done.otherwise).toEqual([{ field: 'note', how: 'cut', by: 40, isForPerson: false }])
  expect(JSON.stringify(kept)).not.toContain('autumn')
  // nobody has to look at a text that was cut: it waits for nobody, and whoever wants to see it can
  expect(await results()).toEqual([])
  expect((await otto.ask('GET', `/unknown-results/${kept[0].lastAction}`)).body).toMatchObject({ state: 'done', contradiction: null, otherwise: [{ field: 'note', how: 'cut', by: 40, isForPerson: false, now: NOTE.slice(0, 40), values: 'shown' }] })
})

test('the next one hears it before it is sent, and decides itself', async () => {
  world.cardKeeps = cutNote(40)
  does = [write('write-note', { note: NOTE }), write('write-note', { note: 'Pays late: call before each delivery.' })]
  await emma.answer(await emma.begin(`Write on the card of ${customer}: ${NOTE}`))
  expect(heard.find((text) => text.includes('would_be_cut'))).toContain('Nothing has happened.')
  expect(world.cards.get(customer)!.note).toBe('Pays late: call before each delivery.')
  // whoever wants it all the same says so once more
  does = [write('write-note', { note: NOTE }), write('write-note', { note: NOTE })]
  await emma.answer(await emma.begin(`Write on the card of ${customer}, as it stands: ${NOTE}`))
  expect(world.cards.get(customer)!.note).toBe(NOTE.slice(0, 40))
  expect((await list()).kept[0]).toMatchObject({ times: 2, by: 40 })
})

test('whoever says yes sees where the text will end, before it is sent', async () => {
  world.cardKeeps = cutNote(40)
  does = [write('sign-note', { note: NOTE })]
  const first = await emma.begin(`Write on the card of ${customer}, signed: ${NOTE}`)
  const before = await asksFor(emma, first)
  expect((await hana.ask('GET', `/approvals/${before}`)).body.keepsOtherwise).toEqual([])
  expect((await decide(hana, before, { answer: 'yes', reason: null })).status).toBe(200)
  await emma.answer(first)
  // the agent hears it first, so that nobody is asked about what it writes shorter
  does = [write('sign-note', { note: `${NOTE} Thank you.` }), write('sign-note', { note: `${NOTE} Thank you.` })]
  const second = await emma.begin(`Write on the card of ${customer}, signed, with thanks: ${NOTE}`)
  const id = await asksFor(emma, second)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body.keepsOtherwise).toEqual([{ field: 'note', how: 'cut', by: 40, times: 1, lastAt: expect.any(String), stays: NOTE.slice(0, 40), lost: `${NOTE.slice(40)} Thank you.` }])
  expect((await decide(hana, id, { answer: 'no', reason: 'It has to fit.' })).status).toBe(200)
  await emma.answer(second)
})

test('a hundred times the amount is a matter for a person, who sees both, and takes note of it', async () => {
  world.cardKeeps = (fields) => (fields.limit === undefined ? fields : { ...fields, limit: `${String(fields.limit).replace('.', '')}.00` })
  does = [write('set-limit', { limit: '1250.50' })]
  await emma.answer(await emma.begin(`Please set the limit of ${customer} to 1,250.50.`))
  expect(world.cards.get(customer)!.limit).toBe('125050.00')
  const [line, ...others] = await results()
  expect(others).toEqual([])
  expect(line).toMatchObject({ kind: 'kept_otherwise', action: 'set-limit', title: 'Set the credit limit' })
  const { body } = await otto.ask('GET', `/unknown-results/${line.id}`)
  expect(body).toMatchObject({ state: 'done', input: { limit: '1250.50' }, contradiction: { kind: 'kept_otherwise', times: 1, isNoted: false }, you: { mayAnswer: false, mayNote: true } })
  expect(body.otherwise).toEqual([{ field: 'limit', how: 'larger', by: 100, isForPerson: true, now: '125050.00', values: 'shown' }])
  expect((await otto.ask('POST', `/unknown-results/${line.id}/note`)).body.outcome).toBe('taken')
  expect(await results()).toEqual([])
  expect((await list()).kept.find(({ action }: any) => action === 'set-limit')).toMatchObject({ how: 'larger', by: 100, fieldTitle: 'Credit limit', most: null })
})

test('a value that is hidden stays hidden: for the model, in the list and in the record', async () => {
  world.cardKeeps = (fields) => (typeof fields.contact === 'string' ? { ...fields, contact: fields.contact.slice(0, 18) } : fields)
  does = [({ asked }) => write('set-contact', { contact: /\[email \d \w{5}\]/u.exec(asked.at(-1)!)![0] })]
  const run = await emma.begin(`Write to ${customer}: the.new.office@customer.test is the contact.`)
  await emma.answer(run)
  expect(world.cards.get(customer)!.contact).toBe('the.new.office@cus')
  expect(heard.join('\n')).toContain('contact')
  expect(heard.join('\n')).not.toContain('the.new.office')
  const line = (await list()).kept.find(({ action }: any) => action === 'set-contact')
  expect(line).toMatchObject({ field: 'contact', how: 'cut', by: 18 })
  expect(JSON.stringify(await eventsOf(line.lastRun))).not.toContain('the.new.office')
})

test('it is put right: an operator says so once, and nobody hears it any more until it happens again', async () => {
  const line = (await list()).kept.find(({ action }: any) => action === 'write-note')
  for (const who of [emma, ada, hana]) expect((await who.ask('POST', `/kept-otherwise/${line.id}/end`)).status).toBe(403)
  expect((await emma.ask('GET', '/kept-otherwise')).status).toBe(403)
  expect((await ada.ask('GET', '/kept-otherwise')).status).toBe(200)
  expect((await call(program, otto.who, 'GET', '/api/v1/areas/support/kept-otherwise')).status).toBe(404)
  expect((await otto.ask('POST', `/kept-otherwise/${line.id}/end`)).status).toBe(204)
  const again = await otto.ask('POST', `/kept-otherwise/${line.id}/end`)
  expect([again.status, again.body.error.code]).toEqual([409, 'conflict'])
  const { kept } = await list()
  expect(kept.at(-1)).toMatchObject({ id: line.id, state: 'over', overAt: expect.any(String), overBy: 'Otto' })
  does = [write('write-note', { note: NOTE })]
  await emma.answer(await emma.begin(`Write on the card of ${customer}: ${NOTE}`))
  expect(world.cards.get(customer)!.note).toBe(NOTE)
  // and it has not been put right after all
  world.cardKeeps = cutNote(40)
  customer = `K-${++nth}`
  world.cards.set(customer, { limit: '500.00', contact: '', note: '' })
  does = [write('write-note', { note: NOTE })]
  await emma.answer(await emma.begin(`Write on the card of ${customer}: ${NOTE}`))
  expect((await list()).kept.find(({ id }: any) => id === line.id)).toMatchObject({ times: 3, overAt: null, overBy: null })
})

test('the next release lets in only what the system keeps: nothing is cut any more, and what has not shown for 90 days is told to nobody', async () => {
  const noteLine = async () => (await list()).kept.find(({ action }: any) => action === 'write-note')
  expect(await noteLine()).toMatchObject({ state: 'now', by: 40, most: 200 })
  const path = 'ontology/actions/write-note.yaml'
  const fitting = new TextDecoder().decode(files.get(path)!).replace('title: Note, maxLength: 200', 'title: Note, maxLength: 40')
  await helpdeskIn(program, { files: new Map([...files, [path, new TextEncoder().encode(fitting)]]), version: '1.0.1' })
  expect(await noteLine()).toMatchObject({ state: 'fits', most: 40, fieldTitle: 'Note' })
  const limit = async () => (await list()).kept.find(({ field }: any) => field === 'limit')
  expect((await limit()).state).toBe('now')
  await t.owner`update kept_otherwise set last_at = last_at - interval '91 days' where field = 'limit'`
  expect((await limit()).state).toBe('old')
})
