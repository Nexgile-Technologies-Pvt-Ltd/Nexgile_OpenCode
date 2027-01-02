/**
 * Messages with files (#1983 with #2022), over HTTP: an employee hands in a file and sends it with a message. The rules of the messages are
 * tested in packages/agent-runtime/src/conversations; here stands who may hand in a file, who gets it back, and what an area without this part says.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, type Says, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let mia: Talker
let tom: Talker
let lena: Talker
let olga: Talker
let aldo: Talker
/** She may read the texts. */
let rita: Talker
let nobody: TestCaller

beforeAll(async () => {
  // `replace` changes the first area only: `sales` takes no files
  t = await createInstallation((text) => world.settings(text).replace('  finance:\n', '  finance:\n    conversations: { textsFor: [builder] }\n').replace('features: [chat]', 'features: [chat, files]'))
  program = await t.start({ fetch: world.fetch })
  await helpdeskIn(program)
  const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles, ...(name === 'Mia' && { sales: roles }) }))
  ;[mia, tom, lena, olga, aldo, rita] = await Promise.all([talker('Mia', 'employee'), talker('Tom', 'employee'), talker('Lena', 'finance-lead'), talker('Olga', 'operator'), talker('Aldo', 'auditor'), talker('Rita', 'builder')])
  nobody = await addPerson(program, 'Nobody', { finance: ['warehouse'] })
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.script = () => 'I have read it.'
  world.heard.length = 0
})

const hand = (who: TestCaller, text: string, name = 'letter.txt', area = 'finance') => call(program, who, 'POST', `/api/v1/areas/${area}/files?name=${encodeURIComponent(name)}`, new Blob([text], { type: 'application/octet-stream' }))
const content = (who: TestCaller, id: string) => call(program, who, 'GET', `/api/v1/areas/finance/files/${id}/content`)

test('an employee hands in a file, sends it with a message, and gets it back from the conversation', async () => {
  const { status, body: file } = await hand(mia.who, 'The lamp was broken.', 'Brief für Mia.txt')
  expect([status, file.state]).toEqual([201, 'ready'])
  const sent = await mia.ask('POST', '/conversations', { package: 'helpdesk', agent: 'refunds', text: 'What is wrong with it?', files: [file.id] })
  expect(sent.status).toBe(201)
  expect(wordsOf(await mia.answer(sent.body))).toBe('I have read it.')
  expect(world.heard[0]!.asked[0]).toContain('The lamp was broken.')
  const { body: page } = await mia.ask('GET', `/conversations/${sent.body.conversation}/messages`)
  expect(page.messages[0].parts).toEqual([{ kind: 'text', text: 'What is wrong with it?' }, { kind: 'file', id: file.id, name: 'Brief für Mia.txt', type: 'text/plain', size: 20, isDrawn: false }])
  const back = await content(mia.who, file.id)
  expect([back.status, back.headers.get('content-disposition')]).toEqual([200, expect.stringContaining(`filename*=UTF-8''Brief%20f%C3%BCr%20Mia.txt`)])
  // without a word, and for the next message of the same conversation
  const more = (await hand(mia.who, 'It is green.')).body
  const next = await mia.ask('POST', `/conversations/${sent.body.conversation}/messages`, { files: [more.id] })
  expect(next.status).toBe(201)
  await mia.answer(next.body)
  // the one from before stands where the person has sent it
  expect(world.heard.at(-1)!.asked).toEqual([expect.stringContaining('The lamp was broken.'), expect.stringContaining('It is green.')])
  const { body: talk } = await mia.ask('GET', `/conversations/${sent.body.conversation}/export`)
  expect(talk.messages.flatMap(({ parts }: { parts: Array<{ kind: string; name?: string }> }) => parts.filter(({ kind }) => kind === 'file').map(({ name }) => name))).toEqual(['Brief für Mia.txt', 'letter.txt'])
})

test('nobody else gets the file: not another employee, not who looks after the area, and not who may read the texts', async () => {
  const { body: file } = await hand(mia.who, 'Only for the agent')
  expect((await content(tom.who, file.id)).status).toBe(404)
  const { body: sent } = await mia.ask('POST', '/conversations', { package: 'helpdesk', agent: 'refunds', text: 'Read this', files: [file.id] })
  await mia.answer(sent)
  for (const other of [tom, lena, olga, aldo, rita]) {
    expect((await call(program, other.who, 'GET', `/api/v1/areas/finance/files/${file.id}`)).status).toBe(404)
    expect((await content(other.who, file.id)).status).toBe(404)
  }
  // the record of the run says to an operator that there is something, and not what
  const { body: events } = await olga.ask('GET', `/runs/${sent.run}/events`)
  const given = events.events.find(({ event }: { event: { type: string } }) => event.type === 'file.given')
  expect(given.values).not.toBe('shown')
  expect(JSON.stringify(events)).not.toContain('letter.txt')
  const { body: read } = await rita.ask('GET', `/all-conversations/${sent.conversation}/messages`)
  expect(read.messages[0].parts[1]).toMatchObject({ kind: 'file', name: 'letter.txt' })
  expect((await mia.ask('DELETE', `/conversations/${sent.conversation}`)).status).toBe(204)
  expect((await content(mia.who, file.id)).status).toBe(404)
  expect(await t.owner`select id from files where id = ${file.id}`).toHaveLength(0)
})

test('a finance lead who decides about an action opens a file only when the action names it', async () => {
  world.script = ({ answers }): Says => (answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-1' } } : answers.length === 1 ? { tool: 'book-refund', input: { invoiceId: 'INV-1', amount: '10.00' } } : 'Booked.')
  const { body: file } = await hand(mia.who, 'Please pay it back')
  const { body: sent } = await mia.ask('POST', '/conversations', { package: 'helpdesk', agent: 'refunds', text: 'Pay INV-1 back', files: [file.id] })
  expect((await mia.answer(sent, ['waits'])).state).toBe('waits')
  expect((await content(lena.who, file.id)).status).toBe(404)
})

test('wrong files are refused with a sentence that names each of them, and the same request once more is one message', async () => {
  const [ofTom, mine] = [(await hand(tom.who, 'Mine')).body, (await hand(mia.who, 'Hello')).body]
  const begin = (body: object, key?: string) => mia.ask('POST', '/conversations', { package: 'helpdesk', agent: 'refunds', ...body }, key ? { 'idempotency-key': key } : {})
  const wrong = await begin({ text: 'Read it', files: [mine.id, ofTom.id] })
  expect([wrong.status, wrong.body.error]).toMatchObject([400, { reason: 'files_wrong', fields: [{ field: 'files.1', code: 'file_unknown', message: expect.stringMatching(/^You gave no such file here/) }] }])
  for (const files of ['x', [1], [''], {}]) expect((await begin({ text: 'Read it', files })).status).toBe(400)
  expect((await begin({ files: [] })).body.error).toMatchObject({ reason: 'empty', fields: [{ field: 'text' }] })
  const taken = await begin({ files: [mine.id] }, 'one')
  const again = await begin({ files: [mine.id] }, 'one')
  expect([taken.status, again.status, again.body]).toEqual([201, 200, { ...taken.body, isNew: false }])
  expect((await begin({ files: [mine.id] })).body.error).toMatchObject({ reason: 'files_wrong', fields: [{ code: 'file_used' }] })
})

test('who may talk with an agent may hand in files, and nobody without a start or an agent; an area without files takes none', async () => {
  expect((await hand(nobody, 'Hello')).status).toBe(404)
  expect((await hand(mia.who, 'Hello', 'letter.txt', 'sales')).status).toBe(404)
  const many = await mia.ask('POST', '/conversations', { package: 'helpdesk', agent: 'refunds', text: 'Hello', files: Array.from({ length: 11 }, () => `file-${crypto.randomUUID()}`) })
  expect([many.status, many.body.error.fields]).toEqual([400, [{ field: 'files', code: 'files_wrong', message: 'At most 10 files come with one message.' }]])
})

test('in the list of all files, an operator sees the name and the size of one of a conversation and cannot open it; a hold keeps the conversation, also from the person who had it', async () => {
  const { body: file } = await hand(mia.who, 'The lamp was broken.', 'about a lamp.txt')
  const { body: sent } = await mia.ask('POST', '/conversations', { package: 'helpdesk', agent: 'refunds', text: 'Read this', files: [file.id] })
  await mia.answer(sent)
  const listed = async (who: Talker) => (await who.ask('GET', '/files?search=about%20a%20lamp')).body.files
  for (const who of [olga, aldo]) expect(await listed(who)).toMatchObject([{ id: file.id, name: 'about a lamp.txt', size: 20, who: { kind: 'person', name: 'Mia' }, mayOpen: false }])
  for (const who of [mia, tom, rita, lena]) expect((await who.ask('GET', '/files')).status).toBe(403)

  const [{ case: { id: caseId } }] = await listed(olga)
  expect((await olga.ask('POST', '/holds', { case: caseId, reason: 'Court file 7' })).status).toBe(204)
  const kept = await mia.ask('DELETE', `/conversations/${sent.conversation}`)
  expect([kept.status, kept.body.error.reason]).toEqual([409, 'held'])
  expect(kept.body.error.message).toMatch(/legal/)
  expect((await mia.ask('GET', `/conversations/${sent.conversation}/messages`)).body.messages[0].parts[1].id).toBe(file.id)
  // it is still a conversation: work goes on
  await mia.answer((await mia.ask('POST', `/conversations/${sent.conversation}/messages`, { text: 'And now?' })).body)

  const [hold] = (await olga.ask('GET', '/holds')).body.holds
  expect((await olga.ask('POST', `/holds/${hold.id}/end`, { reason: 'It is over' })).status).toBe(204)
  expect((await mia.ask('DELETE', `/conversations/${sent.conversation}`)).status).toBe(204)
})
