/**
 * Files that a step writes (FIL-4), with the real engine, tables, objects and look into files: which version comes out, that the same data makes no second
 * one, what the area hides, what a case may have, and who gets nothing.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type ContentPolicy, createContentChecks, DEFAULT_CONTENT_POLICY, storedHiddenValues } from '../../content-checks/index.ts'
import type { JsonObject } from '../../contracts/index.ts'
import { createDocumentReader, OfficeAway, type Printed, type Printer } from '../../documents/index.ts'
import { FileParts, MOST_OF_A_MADE_FILE, scannerAt } from '../../files/index.ts'
import { TEST_VIRUS, type TestScanner, testClamd } from '../../files/testing/index.ts'
import { flow, packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { KEYS, RunsWorld } from '../../runs/__tests__/world.ts'
import { type FileRow, listTroubles, listWritten, sha256 } from '../../store/index.ts'
import { idFrom } from '../../calculations/ids.ts'
import { type FileOrder, type FileToWrite, type FileWritten, StoredWrittenFiles, type WrittenBy, type WrittenFilesOptions } from '../index.ts'

setDefaultTimeout(60_000)
const area = 'finance'
let w: RunsWorld
let scanner: TestScanner
beforeAll(async () => {
  w = await RunsWorld.open()
  scanner = await testClamd()
})
afterAll(async () => {
  await scanner?.close()
  await w?.drop()
})
const { outside: usual } = { outside: {} as RunsWorld['outside'] }
beforeAll(() => void Object.assign(usual, w.outside))
beforeEach(() => void (w.outside = { ...usual }))

const LETTER = flow(`- { id: letter, title: Letter, kind: write-file, name: "Letter \${input.invoiceId}", content: "# To {{who}}", with: { who: "\${input.invoiceId}" } }`)
/** All that stands in the run, as the text of its file. */
const textOf = async (file: FileRow): Promise<string> => Buffer.from((await bytesOf(file))!).toString()
const bytesOf = (file: FileRow): Promise<Uint8Array | null> => new FileParts({ objects: w.t.store.objects, keys: KEYS }).whole(area, file)
const versions = (caseId: string, name: string): Promise<FileRow[]> => w.t.store.inArea(area, (tx) => listWritten(tx, { caseId, name }))
const writtenIn = async (runId: string) => (await w.events(runId, 'file.written')).map(({ step, name, version, isNew, template }) => [step, name, version, isNew, template])
/** Every object of the area that is there, whether a row names it or not. */
const stored = (): number => readdirSync(w.t.folder, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(w.t.folder, path)).isFile()).length

describe('a step', () => {
  test('writes a file for the case, and hands on its number, its name and its version', async () => {
    const runId = await w.start(LETTER, { invoiceId: 'R/1' })
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    const { caseId } = await w.row(runId)
    const [file, ...more] = await versions(caseId, 'Letter R-1.docx')
    expect([more, file]).toMatchObject([[], { version: 1, state: 'ready', runId, caseId, step: 'letter', givenBy: { kind: 'workflow', id: 'flow' }, template: null, newer: null, type: expect.stringContaining('wordprocessingml') }])
    expect((await w.steps(runId)).find(({ key }) => key === 'letter')?.output).toMatchObject({ inline: { file: file!.id, name: 'Letter R-1.docx', version: 1 } })
    expect(await w.events(runId, 'file.written')).toEqual([{
      type: 'file.written', v: 2, step: 'letter', file: file!.id, name: 'Letter R-1.docx', mediaType: file!.type, size: file!.size, digest: file!.digest!, lookedBy: null, version: 1, isNew: true, template: null, madeFrom: null, drawn: null,
    }])
    const bytes = (await bytesOf(file!))!
    expect(sha256(bytes)).toBe(file!.digest!)
    expect(await createDocumentReader().read('docx', bytes)).toMatchObject({ kind: 'text', parts: [{ text: 'To R/1' }] })
  })

  test('the same data gives no second version, other data does, and the first one stays as it was', async () => {
    const step = (id: string, who: string) => `- { id: ${id}, title: L, kind: write-file, name: Letter, as: md, content: "To {{who}}", with: { who: "${who}" } }`
    const runId = await w.start(flow([step('one', 'Mia'), step('two', 'Mia'), step('three', 'Lea'), step('four', 'Mia')].join('\n')))
    expect((await w.over(runId)).result).toBe('done')
    expect(await writtenIn(runId)).toEqual([['one', 'Letter.md', 1, true, null], ['two', 'Letter.md', 1, false, null], ['three', 'Letter.md', 2, true, null], ['four', 'Letter.md', 3, true, null]])
    const all = await versions((await w.row(runId)).caseId, 'Letter.md')
    expect([await Promise.all(all.map(textOf)), all.map(({ newer }) => all.findIndex(({ id }) => id === newer))]).toEqual([['To Mia\n', 'To Lea\n', 'To Mia\n'], [1, 2, -1]])
  })

  test('of the rounds of a loop, each that has something else to say writes the next version, and another name begins with 1', async () => {
    const runId = await w.start(flow('- { id: all, title: All, kind: each, items: "${input.list}", at_once: 1, max: 5, steps: [{ id: note, title: N, kind: write-file, name: Note, as: txt, content: "{{of}}", with: { of: "${item}" } }, { id: own, title: O, kind: write-file, name: "Note ${item}", as: txt, content: "{{of}}", with: { of: "${item}" } }] }'), { list: ['A', 'B', 'B', 'C'] })
    expect((await w.over(runId)).result).toBe('done')
    expect((await writtenIn(runId)).map(([step, name, version, isNew]) => `${step} ${name} ${version} ${isNew}`)).toEqual([
      'note/1 Note.txt 1 true', 'own/1 Note A.txt 1 true', 'note/2 Note.txt 2 true', 'own/2 Note B.txt 1 true', 'note/3 Note.txt 2 false', 'own/3 Note B.txt 1 false', 'note/4 Note.txt 3 true', 'own/4 Note C.txt 1 true',
    ])
  })

  test('a list of the run becomes a table, and no cell of it is a formula or two columns', async () => {
    const table = packageWith(workflowFile('flow', `- { id: rows, title: R, kind: data, results: { all: { each: "\${input.list}", fields: { name: "\${item}", length: "len(\${item})" } } } }
- { id: table, title: T, kind: write-file, name: Names, rows: "\${steps.rows.output.all}", columns: [{ field: length, heading: Letters }, { field: name }], as: csv, language: de }`))
    const runId = await w.start(table, { list: ['=HYPERLINK("https://evil.test")', 'Ada;"Example"', '{{length}}'] })
    expect((await w.over(runId)).result).toBe('done')
    const [file] = await versions((await w.row(runId)).caseId, 'Names.csv')
    expect(await textOf(file!)).toBe('\ufeffLetters;name\r\n31;"\'=HYPERLINK(""https://evil.test"")"\r\n13;"Ada;""Example"""\r\n10;{{length}}\r\n')
  })

  test('a value that is missing where the text needs it ends the step with a sentence that names the place, and "on_failure" can answer it', async () => {
    const steps = '- { id: letter, title: L, kind: write-file, name: Letter, content: "To {{who}}", with: { who: "${input.amount}" }, on_failure: { steps: [{ id: note, title: N, kind: write-file, name: Note, content: "No letter.", as: txt }], then: continue } }'
    const runId = await w.start(flow(steps))
    expect((await w.over(runId)).result).toBe('done')
    const [ended] = await w.events(runId, 'step.finished')
    expect(ended).toMatchObject({ step: 'letter', result: 'failed', problem: { code: 'file_not_written', message: expect.stringContaining('who') } })
    expect(await writtenIn(runId)).toEqual([['note', 'Note.txt', 1, true, null]])
    expect(await versions((await w.row(runId)).caseId, 'Letter.docx')).toEqual([])
  })

  test('an area that does not work with files writes none', async () => {
    w.outside.hasNoFiles = true
    const runId = await w.start(LETTER, { invoiceId: 'R-1' })
    expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'files_not_here', message: expect.stringContaining('An operator can switch that on') } })
    expect(await writtenIn(runId)).toEqual([])
  })

  test('what the area hides stands in the file as it is, and nowhere else: not in the record, not in the name', async () => {
    const IBAN = 'DE89370400440532013000'
    const policy: ContentPolicy = DEFAULT_CONTENT_POLICY
    const content = createContentChecks({ values: storedHiddenValues({ store: w.t.store, keys: KEYS }), policyOf: () => policy })
    Object.assign(w.outside, { content: content.check, reveal: content.reveal })
    const steps = '- { id: letter, title: L, kind: write-file, name: "For ${input.invoiceId}", as: txt, content: "Pay to {{account}}", with: { account: "${input.invoiceId}" } }'
    const runId = await w.start(flow(steps), { invoiceId: IBAN }, { isLookedAt: true })
    expect((await w.over(runId)).result).toBe('done')
    const [event] = await w.events(runId, 'file.written')
    expect(event!.name).toMatch(/^For \[iban 1 \w+\]\.txt$/)
    const [file] = await versions((await w.row(runId)).caseId, event!.name)
    expect(await textOf(file!)).toBe(`Pay to ${IBAN}\n`)
    expect(JSON.stringify(await w.kept(runId))).not.toContain(IBAN)
    expect(JSON.stringify(await w.steps(runId))).not.toContain(IBAN)
  })

  test('a file in which the program for viruses finds one is for nobody, and the operators hear of it', async () => {
    w.outside.scanner = scannerAt('clamd', scanner.address)
    const before = stored()
    const steps = '- { id: letter, title: L, kind: write-file, name: Letter, as: txt, content: "{{of}}", with: { of: "${input.invoiceId}" } }'
    const good = await w.start(flow(steps), { invoiceId: 'fine' })
    expect((await w.over(good)).result).toBe('done')
    expect(await w.events(good, 'file.written')).toMatchObject([{ lookedBy: expect.stringContaining('ClamAV') }])
    const bad = await w.start(flow(steps), { invoiceId: TEST_VIRUS.toString() })
    expect(await w.over(bad)).toMatchObject({ result: 'failed', problem: { code: 'file_not_written', message: expect.stringContaining('viruses') } })
    expect(stored()).toBe(before + 1)
    const troubles = await w.t.store.inArea(area, (tx) => listTroubles(tx))
    expect(troubles.filter(({ code }) => code === 'files.virus')).toMatchObject([{ message: expect.stringContaining('the workflow "flow" has written') }])
  })

  test('while the program for viruses gives no answer the step waits for it, and nothing is kept without a look', async () => {
    let isAway = true
    w.outside.scanner = { ...scannerAt('clamd', scanner.address), name: 'ClamAV', look: async (...args) => (isAway ? scannerAt('clamd', 'tcp://127.0.0.1:1').look(...args) : scannerAt('clamd', scanner.address).look(...args)) }
    const runId = await w.start(LETTER, { invoiceId: 'late' })
    await w.until(async () => (await w.states(runId)).letter === 'running', 'the step to begin')
    await Bun.sleep(300)
    expect(await writtenIn(runId)).toEqual([])
    isAway = false
    const goesOn = setInterval(() => w.clock.forward(5_000), 20)
    expect((await w.over(runId)).result).toBe('done')
    clearInterval(goesOn)
    expect(await writtenIn(runId)).toEqual([['letter', 'Letter late.docx', 1, true, null]])
  })
})

/** The service alone, for what one run does not do. */
const service = (change: Partial<WrittenFilesOptions> = {}) => new StoredWrittenFiles({ store: w.t.store, keys: KEYS, clock: w.clock, files: w.files, isOn: () => true, office: null, writer: { write: async ({ data }) => ({ ok: true, bytes: Buffer.from(String(data)), holds: [] }) }, ...change })
const file = (data: string, name = 'List'): FileToWrite => ({ name, as: 'txt', template: null, order: { source: { way: 'content', as: 'txt', text: '' }, data, type: { kind: 'unknown' }, timeZone: 'UTC' } })
const EMPTY = flow('- { id: end, title: End, kind: end, result: over }')
async function newCase(): Promise<WrittenBy> {
  const runId = await w.start(EMPTY)
  await w.over(runId)
  return { scope: { areaId: area, runId, caseId: (await w.row(runId)).caseId, releaseDigest: 'd'.repeat(64) }, by: { kind: 'workflow', id: 'flow' }, step: 'write' }
}

describe('the versions of a name', () => {
  test('24 steps side by side, in three programs: each has its version, none is missing or there twice', async () => {
    const by = await newCase()
    const programs = [service(), service(), service()]
    const all = await Promise.all(Array.from({ length: 24 }, (_, at) => programs[at % 3]!.write({ ...by, step: `write/${at}` }, file(`text ${at}`))))
    const numbers = all.map((one) => (one.kind === 'written' ? one.file.version! : 0)).sort((a, b) => a - b)
    expect(numbers).toEqual(Array.from({ length: 24 }, (_, at) => at + 1))
    const rows = await versions(by.scope.caseId, 'List.txt')
    expect(rows.map(({ newer }) => newer)).toEqual([...rows.slice(1).map(({ id }) => id), null])
  })

  test('the same words of 12 steps at the same moment are one version, and no bytes stay that no row names', async () => {
    const by = await newCase()
    const before = stored()
    const all = await Promise.all(Array.from({ length: 12 }, (_, at) => service().write({ ...by, step: `write/${at}` }, file('the same'))))
    expect(new Set(all.map((one) => one.kind === 'written' && one.file.id)).size).toBe(1)
    expect(all.filter((one) => one.kind === 'written' && one.isNew)).toHaveLength(1)
    expect(stored()).toBe(before + 1)
  })

  test('a step that is done once more, because the program ended before it was written down, has the file that it had', async () => {
    const by = await newCase()
    const [first, again] = [await service().write(by, file('one')), await service().write(by, file('one'))]
    expect(again).toEqual(first)
    // also when another step has written the next version meanwhile
    await service().write({ ...by, step: 'other' }, file('two'))
    expect(await service().write(by, file('one'))).toMatchObject({ kind: 'written', isNew: true, file: { version: 1 } })
    expect(await versions(by.scope.caseId, 'List.txt')).toHaveLength(2)
  })

  test('a case has so many files and bytes at most, and a new version of one counts too', async () => {
    const by = await newCase()
    const small = service({ most: { files: 2, bytes: 10 } })
    const before = stored()
    expect([(await small.write(by, file('1234'))).kind, (await small.write({ ...by, step: 'b' }, file('1234567'))).kind, (await small.write({ ...by, step: 'c' }, file('123'))).kind]).toEqual(['written', 'refused', 'written'])
    const refused = await small.write({ ...by, step: 'd' }, file('1'))
    expect(refused).toEqual({ kind: 'refused', code: 'too_many_files', message: expect.stringContaining('as many written files as one may have'), again: false })
    expect(stored()).toBe(before + 2)
    // another case is not full
    expect((await small.write(await newCase(), file('1234'))).kind).toBe('written')
  })

  test('a file has at most 50 MB', async () => {
    const large = service({ writer: { write: async () => ({ ok: true, bytes: new Uint8Array(MOST_OF_A_MADE_FILE + 1), holds: [] }) } })
    expect(await large.write(await newCase(), file(''))).toMatchObject({ kind: 'refused', code: 'file_not_written', message: expect.stringContaining('larger than 50 MB') })
  })

  test('a text without a template has the look of its area, and nothing else has', async () => {
    const orders: FileOrder[] = []
    const withLook = service({ lookOf: (id) => (id === area ? { docx: 'the letter head' } : {}), writer: { write: async (order) => (orders.push(order), { ok: true, bytes: Buffer.from(String(orders.length)), holds: [] }) } })
    const by = await newCase()
    const source = (one: FileOrder['source'], as: FileToWrite['as'], at = by) => withLook.write(at, { ...file('x'), as, order: { ...file('x').order, source: one } })
    await source({ way: 'content', as: 'docx', text: 'a' }, 'docx')
    await source({ way: 'content', as: 'pptx', text: 'a' }, 'pptx')
    await source({ way: 'content', as: 'md', text: 'a' }, 'md')
    await source({ way: 'template', kind: 'docx', words: 'the template' }, 'docx')
    await source({ way: 'rows', as: 'xlsx', name: 'a' }, 'xlsx')
    expect(orders.map(({ source: one }) => ('look' in one ? one.look : null))).toEqual(['the letter head', null, null, null, null])
  })

  test('a stop while it is written leaves nothing', async () => {
    const by = await newCase()
    const stop = new AbortController()
    const before = stored()
    const slow = service({ writer: { write: async (order) => (stop.abort(new Error('The run was stopped.')), { ok: true, bytes: Buffer.from(String(order.data)), holds: [] }) } })
    await expect(slow.write(by, file('late'), stop.signal)).rejects.toThrow('The run was stopped.')
    expect([stored(), await versions(by.scope.caseId, 'List.txt')]).toEqual([before, []])
  })

  test('the number of a file says nothing about what is in it, and another area gets another one', () => {
    expect(idFrom('file', ['finance', 'run', 'step', 'name', 'digest'])).not.toBe(idFrom('file', ['support', 'run', 'step', 'name', 'digest']))
  })
})

/** A program that prints, as far as a run sees it: the PDF names the file that it was made of. */
const pdfOf = (bytes: Uint8Array): Uint8Array => new TextEncoder().encode(`%PDF-1.7 of ${sha256(bytes)}`)
function printer(answers: Array<Printed | Error> = []): Printer & { asked: string[] } {
  const asked: string[] = []
  return { asked, print: async (type, bytes) => {
    asked.push(type)
    const answer = answers.shift() ?? { ok: true, pdf: pdfOf(bytes) }
    if (answer instanceof Error) throw answer
    return answer
  } }
}

describe('a PDF', () => {
  const PDF = flow(`- { id: letter, title: Letter, kind: write-file, name: Letter, as: pdf, retry: { attempts: 2, wait: 1s }, content: "# To {{who}}", with: { who: "\${input.invoiceId}" } }`)
  const WHO = { invoiceId: 'R-1' }
  /** Two steps write the same letter, or a second version of it. */
  const twice = (...who: string[]) => flow(who.map((one, at) => `- { id: letter-${at}, title: Letter, kind: write-file, name: Letter, as: pdf, content: "{{who}}", with: { who: "${one}" } }`).join('\n'))
  const twins = async (runId: string) => (await w.events(runId, 'file.written')).map(({ name, version, isNew, file, madeFrom }) => ({ name, version, isNew, file, madeFrom }))

  test('stands beside the file that it was made of, and says which one that is', async () => {
    w.outside.printer = printer()
    const runId = await w.start(PDF, WHO)
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    const { caseId } = await w.row(runId)
    const [[word], [pdf]] = [await versions(caseId, 'Letter.docx'), await versions(caseId, 'Letter.pdf')]
    expect(await bytesOf(pdf!)).toEqual(pdfOf((await bytesOf(word!))!))
    expect([word, pdf]).toMatchObject([{ version: 1, madeFrom: null, newer: null }, { version: 1, madeFrom: word!.id, newer: null, type: 'application/pdf', step: 'letter', told: null, digest: sha256(pdfOf((await bytesOf(word!))!)) }])
    expect((await w.steps(runId)).find(({ key }) => key === 'letter')?.output).toMatchObject({ inline: { file: pdf!.id, name: 'Letter.pdf', version: 1, madeFrom: word!.id } })
    expect(await twins(runId)).toEqual([{ name: 'Letter.docx', version: 1, isNew: true, file: word!.id, madeFrom: null }, { name: 'Letter.pdf', version: 1, isNew: true, file: pdf!.id, madeFrom: word!.id }])
  })

  test('has a second version when the letter has one, and is not made again for the same letter', async () => {
    const again = (w.outside.printer = printer())
    const other = await w.start(twice('R-1', 'R-2'), WHO)
    expect(await w.over(other)).toMatchObject({ result: 'done' })
    expect((await twins(other)).map(({ name, version, isNew }) => [name, version, isNew])).toEqual([['Letter.docx', 1, true], ['Letter.pdf', 1, true], ['Letter.docx', 2, true], ['Letter.pdf', 2, true]])
    expect(again.asked).toHaveLength(2)
    const same = await w.start(twice('R-1', 'R-1'), WHO)
    expect(await w.over(same)).toMatchObject({ result: 'done' })
    expect((await twins(same)).map(({ name, version, isNew }) => [name, version, isNew])).toEqual([['Letter.docx', 1, true], ['Letter.pdf', 1, true], ['Letter.docx', 1, false], ['Letter.pdf', 1, false]])
    expect(again.asked).toHaveLength(3)
  })

  test('that takes too long is tried once more, and when it fails for good the letter stays and the step says so', async () => {
    const slow = (w.outside.printer = printer([{ ok: false, why: 'too_much' }, { ok: false, why: 'too_much' }, { ok: false, why: 'too_much' }]))
    const runId = await w.start(PDF, WHO)
    expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'pdf_not_made', message: 'Making the PDF took more time or memory than one file may. “Letter.docx” is there, in the same case.' } })
    expect(slow.asked).toHaveLength(2)
    expect((await twins(runId)).map(({ name }) => name)).toEqual(['Letter.docx'])
    const { caseId } = await w.row(runId)
    expect([(await versions(caseId, 'Letter.docx')).map(({ state }) => state), await versions(caseId, 'Letter.pdf')]).toEqual([['ready'], []])
    // the second attempt takes the letter that is there
    w.outside.printer = printer([{ ok: false, why: 'too_much' }])
    const other = await w.start(PDF, WHO)
    expect(await w.over(other)).toMatchObject({ result: 'done' })
    expect((await twins(other)).map(({ name, version }) => [name, version])).toEqual([['Letter.docx', 1], ['Letter.pdf', 1]])
  })

  test('that nothing here can make fails at once, and a workflow can go on with the letter', async () => {
    const none = (w.outside.printer = printer([{ ok: false, why: 'not_here' }]))
    const runId = await w.start(PDF, WHO)
    expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'pdf_not_made', message: expect.stringContaining('An operator can add the service for files of Office programs.') } })
    expect(none.asked).toHaveLength(1)
  })

  test('is waited for while the service is away', async () => {
    const back = (w.outside.printer = printer([new OfficeAway('the service for it does not answer.'), new OfficeAway('the service for it does not answer.')]))
    const runId = await w.start(PDF, WHO)
    expect(await w.over(runId)).toMatchObject({ result: 'done' })
    expect(back.asked).toHaveLength(3)
    expect((await twins(runId)).map(({ name, version }) => [name, version])).toEqual([['Letter.docx', 1], ['Letter.pdf', 1]])
  })

  test('is looked at as every other file, and a virus in it leaves the letter', async () => {
    w.outside.scanner = scannerAt('clamd', scanner.address)
    w.outside.printer = { print: async () => ({ ok: true, pdf: TEST_VIRUS }) }
    const runId = await w.start(PDF, WHO)
    expect(await w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'file_not_written' } })
    expect((await twins(runId)).map(({ name }) => name)).toEqual(['Letter.docx'])
  })

  test('in a try, a text stands in for one that nothing here can make, and says so', async () => {
    const by = await newCase()
    const letter = (await service().write(by, { ...file('one'), as: 'docx' })) as FileWritten & { bytes: Uint8Array }
    const none = service({ printer: printer([{ ok: false, why: 'not_here' }, { ok: false, why: 'too_much' }]) })
    const pdf = await none.print(by, { ...letter, isTrial: true })
    expect(pdf).toMatchObject({ kind: 'written', isNew: true, file: { name: 'List.pdf', told: 'text', madeFrom: letter.file.id } })
    expect(await textOf((pdf as FileWritten).file)).toContain(`this text stands in for the PDF of “List.docx” (SHA-256 ${letter.file.digest!})`)
    const inTest = service({ isTest: true, printer: printer([{ ok: false, why: 'not_here' }]) })
    expect(await inTest.print({ ...by, step: 'test' }, { ...((await service().write(by, { ...file('three'), as: 'docx' })) as FileWritten & { bytes: Uint8Array }), isTrial: false })).toMatchObject({ kind: 'written', file: { version: 2, told: 'text' } })
    // that it took too long is what a try is for
    const other = (await service().write(by, { ...file('two'), as: 'docx' })) as FileWritten & { bytes: Uint8Array }
    expect(await none.print(by, { ...other, isTrial: true })).toMatchObject({ kind: 'refused', code: 'pdf_not_made', again: true })
  })

  test('has at most 50 MB, counts for what the case may have, and a stop leaves nothing of it', async () => {
    const by = await newCase()
    const letter = (await service().write(by, { ...file('one'), as: 'docx' })) as FileWritten & { bytes: Uint8Array }
    const large = service({ printer: { print: async () => ({ ok: true, pdf: new Uint8Array(MOST_OF_A_MADE_FILE + 1) }) } })
    expect(await large.print(by, { ...letter, isTrial: false })).toMatchObject({ kind: 'refused', code: 'pdf_not_made', message: 'List.pdf would be larger than 50 MB. Give it less data, or write several files.' })
    expect(await service({ printer: printer(), most: { files: 1, bytes: 1000 } }).print(by, { ...letter, isTrial: false })).toMatchObject({ kind: 'refused', code: 'too_many_files' })
    const stop = new AbortController()
    const before = stored()
    const late = service({ printer: { print: async () => (stop.abort(new Error('The run was stopped.')), { ok: true, pdf: Uint8Array.of(1) }) } })
    await expect(late.print(by, { ...letter, isTrial: false }, stop.signal)).rejects.toThrow('The run was stopped.')
    expect([stored(), await versions(by.scope.caseId, 'List.pdf')]).toEqual([before, []])
  })
})

describe('the example package', () => {
  const FOLDER = join(import.meta.dir, '../../../../agent-spec/fixtures/v1/supplier-claims')
  const read = (): AgentPackage => {
    const files = new Map(readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(FOLDER, path)).isFile()).map((path) => [relative(FOLDER, join(FOLDER, path)).replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, path)))]))
    const result = readPackage(files)
    if (!result.ok) throw new Error(JSON.stringify(result.problems))
    return result.package.model
  }

  test('slides and a list have the same bytes in each run, also when the process ends in between', async () => {
    const claims = Array.from({ length: 14 }, (_, at) => ({ order: `PO-${at}`, supplier: at === 3 ? 'مورد <w:p>' : `Supplier ${at}`, missing: at, value: `${at * 11}.50` }))
    const input: JsonObject = { from: '2027-01-04', until: '2027-01-08', claims, plan: '- Call **Contoso**' }
    const pkg = read()
    const written = async (ends: boolean) => {
      const runId = await w.start(pkg, input, { workflow: 'claims-of-the-week' })
      if (ends) await w.restart()
      expect(await w.over(runId)).toMatchObject({ result: 'done' })
      return (await w.events(runId, 'file.written')).map(({ name, digest, template, version }) => [name, digest, template, version])
    }
    const first = await written(false)
    expect(first).toEqual([['Claims from 2027-01-04.pptx', expect.any(String), 'week.pptx', 1], ['Claims from 2027-01-04.csv', expect.any(String), null, 1]])
    for (let round = 0; round < 5; round++) expect(await written(true)).toEqual(first)
  })
})
