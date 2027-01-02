/** Messages that bring files (CHT-1 with FIL-1): what the agent reads of them, whose they are, and what stays of them. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Said } from '../../channels/index.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import { ScannerAway, scannerAt, USUAL_FILE_RULES } from '../../files/index.ts'
import { TEST_VIRUS, testClamd } from '../../files/testing/index.ts'
import { pdfFile, type ScriptedModel } from '../../testing/index.ts'
import { conversationAsMarkdown, type MessageTaken, type TalkRefused, talksOf } from '../index.ts'
import { MIA, type MoreOfMessage, TalkWorld, textOf, TOM } from './world.ts'

setDefaultTimeout(60_000)

let t: TalkWorld
let model: ScriptedModel
beforeAll(async () => {
  t = await TalkWorld.open()
  await t.activate()
})
afterAll(() => t?.drop())
beforeEach(() => {
  t.policy = DEFAULT_CONTENT_POLICY
  t.fileRules = USUAL_FILE_RULES
  model = t.says(['I have read it.'])
})
afterEach(() => expect(t.w.warnings).toEqual([]))

const start = (text: string, { person = MIA, ...more }: MoreOfMessage = {}) => t.talks.begin({ areaId: 'finance', person, package: 'refunds', agent: 'refunds', text, ...more })
const why = (result: MessageTaken | TalkRefused) => (result.kind === 'refused' ? [result.reason, ...(result.fields ?? []).map(({ field, code }) => `${field}: ${code}`)] : ['taken'])
const partsOf = async ({ conversation }: Pick<MessageTaken, 'conversation'>) => (await t.talks.messages('finance', MIA.id, conversation, { after: 0 }))!.messages.filter(({ role }) => role === 'person').map(({ parts }) => parts)
/** What the model has read as the words of the person, the newest last. */
const readBy = (asked = model.requests.at(-1)!) => asked.messages.filter(({ role }) => role === 'user').map((one) => (one as { text: string }).text.replaceAll('&#34;', '"'))
const rowOf = async (id: string) => ((await t.w.sql`select state, run_id as run, case_id as "case", field, until from files where id = ${id}`) as Array<Record<string, unknown>>)[0]
const bytesOf = (id: string): number => {
  const folder = join(t.w.t.folder, 'finance', 'files', id)
  return existsSync(folder) ? readdirSync(folder).length : 0
}

describe('a message with files', () => {
  test('the agent reads them with the message, and again when the person asks back, and they belong to the case of the conversation', async () => {
    const [letter, bill] = [await t.handIn('The parcel was wet.'), await t.handIn(pdfFile([{ lines: ['Invoice INV-7 over 80 euros'] }]), { name: 'bill.pdf' })]
    const first = await t.begin('What is this about?', { files: [letter.id, bill.id] })
    expect(textOf(await t.answer(first))).toBe('I have read it.')
    expect(readBy()).toEqual([expect.stringMatching(/^What is this about\?\n\n[^]*the file "letter\.txt" with this message[^]*The parcel was wet\.[^]*the file "bill\.pdf" with this message[^]*Invoice INV-7 over 80 euros/)])
    expect(await partsOf(first)).toEqual([[{ kind: 'text', text: 'What is this about?' }, { kind: 'file', id: letter.id, name: 'letter.txt', type: 'text/plain', size: 19, isDrawn: false }, { kind: 'file', id: bill.id, name: 'bill.pdf', type: 'application/pdf', size: bill.size, isDrawn: false }]])
    const { caseId } = await t.w.row(first.runId)
    expect([await rowOf(letter.id), await rowOf(bill.id)]).toEqual([1, 2].map((n) => ({ state: 'ready', run: first.runId, case: caseId, field: `files.${n}`, until: null })))

    const more = await t.handIn('It came on Monday.', { name: 'note.txt' })
    const second = await t.send(first.conversation, 'And when?', { files: [more.id] })
    await t.answer(second)
    const [asked, again] = model.requests.slice(-2)
    // the vendor has kept what it read the first time. Word for word the same, it does not cost the full price again
    expect(again!.messages[0]).toEqual(asked!.messages[0]!)
    expect(again!.instructions).toBe(asked!.instructions)
    expect(readBy()[1]).toMatch(/^And when\?\n\n[^]*"note\.txt" with this message[^]*It came on Monday\./)
    expect(readBy()[1]).not.toContain('letter.txt')
    const third = await t.send(first.conversation, 'Thanks')
    await t.answer(third)
    expect(model.requests.at(-1)!.messages.slice(0, 3)).toEqual(again!.messages)
    expect(readBy()[2]).toMatch(/^Thanks\n\n\[Sent on/)
  })

  test('the record names each of them, and what they say stands in no run and in no event', async () => {
    const letter = await t.handIn('The word is Pfefferkuchen.')
    const first = await t.begin('Read this', { files: [letter.id] })
    await t.answer(first)
    const events = await t.w.events(first.runId)
    expect(events.map(({ type }) => type).slice(0, 3)).toEqual(['run.started', 'file.given', 'step.started'])
    expect(events[1]).toMatchObject({ file: letter.id, field: 'files.1', name: 'letter.txt', digest: letter.digest })
    expect((await t.w.row(first.runId)).input).toEqual({ inline: { conversation: first.conversation, turn: 1, first: first.runId, said: expect.any(String), files: [letter.id] } })
    expect(JSON.stringify([events, await t.w.kept(first.runId)])).not.toContain('Pfefferkuchen')
  })

  test('needs no words, and then its first file gives the conversation its name', async () => {
    const letter = await t.handIn('Hello', { name: 'Complaint of May.txt' })
    const first = await t.begin('', { files: [letter.id] })
    await t.answer(first)
    expect(readBy()[0]).toMatch(/^\[The person has sent this without a word\.\]\n\n[^]*Hello/)
    expect(await partsOf(first)).toEqual([[{ kind: 'file', id: letter.id, name: 'Complaint of May.txt', type: 'text/plain', size: 5, isDrawn: false }]])
    expect((await t.talks.get('finance', MIA.id, first.conversation))!.title).toBe('Complaint of May.txt')
    expect(why(await start('', { files: [] }))).toEqual(['empty'])
    await t.answer(await t.send(first.conversation, 'So?'))
    expect(readBy()[0]).toMatch(/^\[The person has sent this without a word\.\]\n\n[^]*"Complaint of May\.txt" with this message[^]*Hello/)
  })

  test('that holds no text is named to the agent, and so is one behind the tenth', async () => {
    const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
    const picture = await t.handIn(png, { name: 'photo.png' })
    const first = await t.begin('What do you see?', { files: [picture.id] })
    await t.answer(first)
    expect(readBy()[0]).toMatch(/the file "photo\.png" with this message[^]*No text of this file is here\./)
    const ten = await Promise.all(Array.from({ length: 10 }, (_, n) => t.handIn(`Text ${n}`, { name: `${n}.txt` })))
    await t.answer(await t.send(first.conversation, 'And these?', { files: ten.map(({ id }) => id) }))
    expect(readBy()[1]).toContain('Text 9')
    expect(readBy()[1]).toContain('[1 more file is not here, because there are too many')
  })
})

describe('a file that cannot come', () => {
  test('is named, and the message leaves nothing', async () => {
    const [used, others, half, program] = [await t.handIn('used'), await t.handIn('of Tom', { person: TOM.id }), await t.files.begin({ areaId: 'finance', by: { kind: 'person', id: MIA.id }, name: 'half.txt', size: 100 }), await t.handIn(new Uint8Array([0x4d, 0x5a, ...new Uint8Array(200)]), { name: 'letter.pdf' })]
    await t.answer(await t.begin('Take it', { files: [used.id] }))
    const rows = () => t.w.sql`select (select count(*)::int from conversations) as talks, (select count(*)::int from runs) as runs`
    const [before, good] = [await rows(), await t.handIn('good')]
    const files = [good.id, used.id, others.id, half.kind === 'begun' ? half.file.id : '', program.id, 'file-0', 'x'.repeat(10_000)]
    expect(why(await start('Hello', { files }))).toEqual(['files_wrong', 'files.1: file_used', 'files.2: file_unknown', 'files.3: file_not_whole', expect.stringMatching(/^files\.4: file_(kind|refused)$/), 'files.5: file_unknown', 'files.6: file_unknown'])
    expect(why(await start('Hello', { files: Array.from({ length: 11 }, () => `file-${crypto.randomUUID()}`) }))).toEqual(['files_wrong'])
    t.fileRules = null
    expect(await start('Hello', { files: [good.id] })).toMatchObject({ reason: 'files_wrong', message: 'This area takes no files in conversations.' })
    expect(await rows()).toEqual(before)
    expect((await rowOf(good.id))!.run).toBeNull()
  })

  test('waits for the program that looks for viruses, and what that finds is refused', async () => {
    const clamd = await testClamd()
    try {
      t.fileRules = { ...USUAL_FILE_RULES, scanner: scannerAt('clamd', clamd.address) }
      const [good, bad] = [await t.handIn('good'), await t.handIn(TEST_VIRUS, { name: 'bad.txt' })]
      expect(why(await start('Hello', { files: [good.id, bad.id] }))).toEqual(['files_wrong', 'files.1: file_refused'])
      t.fileRules = { ...USUAL_FILE_RULES, scanner: { name: 'ClamAV', look: () => Promise.reject(new ScannerAway('It is away')), check: () => Promise.resolve() } }
      const waiting = await t.handIn('later')
      expect(why(await start('Hello', { files: [waiting.id] }))).toEqual(['files_wait'])
      t.fileRules = { ...USUAL_FILE_RULES, scanner: scannerAt('clamd', clamd.address) }
      expect((await rowOf(waiting.id))!.run).toBeNull()
    } finally {
      await clamd.close()
    }
  })

  test('goes to one of two messages that name it at the same moment', async () => {
    const letter = await t.handIn('Once')
    const both = await Promise.all([start('One', { files: [letter.id] }), start('Two', { files: [letter.id] })])
    expect(both.map(why).sort()).toEqual([['files_wrong', 'files.0: file_used'], ['taken']])
  })
})

test('the same message again is known by its files, whatever number they have now, and other files make it another message', async () => {
  const [once, again, other] = [await t.handIn('The same'), await t.handIn('The same', { name: 'again.txt' }), await t.handIn('Another')]
  const first = await t.begin('Read it', { key: 'k-1', files: [once.id] })
  expect(await t.begin('Read it', { key: 'k-1', files: [once.id] })).toEqual({ ...first, isNew: false })
  expect(await t.begin('Read it', { key: 'k-1', files: [again.id] })).toEqual({ ...first, isNew: false })
  expect(why(await start('Read it', { key: 'k-1', files: [other.id] }))).toEqual(['other_message'])
  expect(why(await start('Read it', { key: 'k-1' }))).toEqual(['other_message'])
  await t.answer(first)
  const second = await t.send(first.conversation, '', { key: 'k-2', files: [again.id] })
  expect(await t.send(first.conversation, '', { key: 'k-2', files: [again.id] })).toEqual({ ...second, isNew: false })
  expect((await rowOf(other.id))!.run).toBeNull()
})

test('a number of a card in the name of a file goes to no model and into no table, and the person reads the name as they gave it', async () => {
  const CARD = '4111111111111111'
  t.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, card: 'hide' }, from_outside: { ...DEFAULT_CONTENT_POLICY.places.from_outside, card: 'hide' } } }
  const scan = await t.handIn(`The card is ${CARD}`, { name: `card ${CARD}.txt` })
  const first = await t.begin('Read it', { files: [scan.id] })
  await t.answer(first)
  await t.answer(await t.send(first.conversation, 'And?'))
  expect(JSON.stringify(model.requests)).not.toContain(CARD)
  expect((await partsOf(first))[0]![1]).toMatchObject({ kind: 'file', name: `card ${CARD}.txt` })
  const seen = await t.talks.messagesFor('finance', { kind: 'person', id: TOM.id }, first.conversation)
  expect(JSON.stringify(seen)).not.toContain(CARD)
})

test('a deleted conversation takes its files with it, also their bytes', async () => {
  const [letter, note] = [await t.handIn('One'), await t.handIn('Two')]
  const first = await t.begin('Read it', { files: [letter.id] })
  await t.answer(first)
  await t.answer(await t.send(first.conversation, 'And this', { files: [note.id] }))
  expect([bytesOf(letter.id), bytesOf(note.id)]).toEqual([1, 1])
  expect(await t.newProgram({ engine: t.w.engine }).talks.remove('finance', MIA.id, first.conversation)).toBe(true)
  expect({ rows: [await rowOf(letter.id), await rowOf(note.id)], bytes: [bytesOf(letter.id), bytesOf(note.id)] }).toEqual({ rows: [undefined, undefined], bytes: [0, 0] } as never)
})

test('the file that a person takes along names the files of each message', async () => {
  const letter = await t.handIn('One', { name: 'My  letter.txt' })
  const first = await t.begin('Read it', { files: [letter.id] })
  await t.answer(first)
  const whole = (await t.talks.whole('finance', MIA.id, first.conversation))!
  expect(conversationAsMarkdown(whole, { language: 'en', timeZone: 'UTC' })).toContain('Read it\n\nFile: My letter.txt\n\n')
  expect(conversationAsMarkdown(whole, { language: 'de', timeZone: 'UTC' })).toContain('Datei: My letter.txt')
})

describe('from a chat program', () => {
  const desk = () => talksOf({ conversations: t.talks, files: { isOn: () => t.fileRules !== null, begin: (...args) => t.files.begin(...args), receive: (...args) => t.files.receive(...args), drop: (...args) => t.files.drop(...args), named: (...args) => t.files.named(...args), whole: (...args) => t.files.whole(...args) }, linkTo: () => 'https://runtime.test/chat' })
  const file = (text: string, name = 'letter.txt', size: number | null = null) => ({ name, type: 'text/plain', size, bytes: () => Promise.resolve(new TextEncoder().encode(text)) })
  const say = (files: Said['files'], more: Partial<Said> = {}) => desk().say({ areaId: 'finance', person: MIA, agent: 'refunds.refunds', conversation: null, key: crypto.randomUUID(), text: 'Read it', files, seenBy: 'asker', channel: 'made-up', ...more })
  const unused = async () => ((await t.w.sql`select count(*)::int as n from files where run_id is null and state <> 'gone'`) as Array<{ n: number }>)[0]!.n

  test('a file comes in as if the person had handed it in, and the same message again brings nothing twice', async () => {
    const before = await unused()
    const taken = await say([file('From the chat')], { key: 'event-1' })
    if (taken.kind === 'refused') throw new Error(taken.message)
    await t.w.over((await t.w.sql`select run_id from conversation_turns where conversation_id = ${taken.conversation}` as Array<{ run_id: string }>)[0]!.run_id)
    expect(readBy()[0]).toContain('From the chat')
    expect(await say([file('From the chat')], { key: 'event-1' })).toEqual(taken)
    expect(await unused()).toBe(before)
  })

  test('one that cannot come is said in a sentence, and nothing of the message stays', async () => {
    const before = await unused()
    expect(await say([file('Good'), file('', 'empty.txt')])).toMatchObject({ kind: 'refused', message: expect.stringMatching(/^"empty\.txt" cannot come in here\. /) })
    expect(await say([file('Large', 'film.mp4', 26 * 1024 * 1024)])).toEqual({ kind: 'refused', message: 'A file for this conversation has at most 25 MB.' })
    expect(await say(Array.from({ length: 11 }, () => file('x')))).toEqual({ kind: 'refused', message: 'At most 10 files come with one message.' })
    t.fileRules = null
    expect(await say([file('Good')])).toEqual({ kind: 'refused', message: 'I cannot read files here. Write in words what is in it.' })
    expect(await unused()).toBe(before)
  })
})
