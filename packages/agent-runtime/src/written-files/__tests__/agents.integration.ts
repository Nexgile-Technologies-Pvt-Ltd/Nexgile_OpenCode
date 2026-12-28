/**
 * Files that an agent writes (FIL-4), with the real engine, tables, gateway and people: what the case gets, which version an approval is for, what the area
 * hides, who holds a file back, and what the agent hears.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { writeText } from '@nexgile/agent-spec/file-templates'
import { wordsOf } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { analystPackage, ARCHIVE, COUNTER } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, code, over } from '../../calculations/__tests__/world.ts'
import { DEFAULT_CONTENT_POLICY, parseContentPolicy } from '../../content-checks/index.ts'
import type { Json } from '../../contracts/index.ts'
import { createDocumentReader, OfficeAway } from '../../documents/index.ts'
import { FileParts, scannerAt } from '../../files/index.ts'
import { TEST_VIRUS, type TestScanner, testClamd } from '../../files/testing/index.ts'
import { KEYS } from '../../runs/__tests__/world.ts'
import { type FileRow, listTroubles, listWritten } from '../../store/index.ts'
import type { Reply, ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)
const area = 'finance'
let c: CalculatingWorld
let scanner: TestScanner
beforeAll(async () => {
  c = await CalculatingWorld.open()
  scanner = await testClamd()
}, 30_000)
afterAll(async () => {
  await scanner?.close()
  await c?.w.drop()
})
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

/** A letter head in Word with these paragraphs. */
const word = (markdown: string): Uint8Array => {
  const made = writeText('docx', markdown, { timeZone: 'UTC' })
  if (!made.ok) throw new Error(made.message)
  return made.bytes
}
const withFiles = (field: string, more: Parameters<typeof analystPackage>[0] = {}, templates: Record<string, Uint8Array> = {}): AgentPackage => {
  const pkg = analystPackage({ calculate: null, more: `write_files: ${field}\n`, ...more })
  return { ...pkg, templates: Object.fromEntries(Object.entries(templates).map(([name, bytes]) => [name, wordsOf(bytes)])) }
}
const NOTES = withFiles('{ kinds: [md, docx, csv] }')
const CLAIM = { 'claim.docx': word('Order {{order}}\n\n{{free letter}}\n') }
const FILLS = '{ templates: [{ template: claim.docx, name: "Claim ${input.question}", with: { order: "${input.question}" } }] }'

const writes = (...files: Array<{ name: string; kind: string; text?: string; table?: Json }>): ScriptedAnswer => ({ calls: files.map((input) => ({ name: 'write-file', input })) })
const fills = (letter: string): ScriptedAnswer => ({ calls: [{ name: 'fill-claim', input: { letter } }] })
/** Hands the file that the last answer of a tool named to an action. */
const sends: Reply = ({ messages }) => ({ calls: [{ name: 'put-paper', input: { invoiceId: 'R-1', paper: /takes it as (file-[0-9a-f-]{36})/.exec((messages.at(-1) as { text: string }).text)![1]! } }] })

const versions = async (runId: string, name: string): Promise<FileRow[]> => {
  const { caseId } = await c.w.row(runId)
  return c.w.t.store.inArea(area, (tx) => listWritten(tx, { caseId, name }))
}
const bytesOf = async (file: FileRow): Promise<Uint8Array> => (await new FileParts({ objects: c.w.t.store.objects, keys: KEYS }).whole(area, file))!
const textOf = async (file: FileRow): Promise<string> => Buffer.from(await bytesOf(file)).toString()
const written = async (runId: string) => (await c.w.events(runId, 'file.written')).map(({ step, name, version, isNew, template }) => [step, name, version, isNew, template])

describe('in its own words', () => {
  test('a text and a table are files of the case from this agent, in the record, and the agent hears their numbers', async () => {
    c.says([
      writes({ name: 'Notes', kind: 'md', text: '# What I found\n\nNothing is **missing**.' }, { name: 'Differences', kind: 'csv', table: { columns: [{ heading: 'Order', holds: 'text' }, { heading: 'Open', holds: 'amount' }], rows: [['=1+1', '1234.50'], ['0042', '']] } }),
      over('written'),
    ])
    const { runId, end } = await c.run(NOTES)
    expect(end).toMatchObject({ result: 'done', output: { answer: 'written' } })
    expect(await written(runId)).toEqual([['figures', 'Notes.md', 1, true, null], ['figures', 'Differences.csv', 1, true, null]])
    const [[notes], [table]] = [await versions(runId, 'Notes.md'), await versions(runId, 'Differences.csv')]
    expect(notes).toMatchObject({ givenBy: { kind: 'agent', id: 'analyst' }, step: 'figures', state: 'ready', version: 1, newer: null, template: null })
    expect([await textOf(notes!), await textOf(table!)]).toEqual(['# What I found\n\nNothing is **missing**.\n', "\ufeffOrder,Open\r\n'=1+1,1234.50\r\n0042,\r\n"])
    expect(c.heard()).toEqual([expect.stringContaining(`version 1. A tool that asks for a file takes it as ${notes!.id}.`), expect.stringContaining(`takes it as ${table!.id}.`)])
    const steps = await c.w.kept(runId)
    expect(steps.filter(({ event }) => event.type === 'file.written').map(({ actor }) => actor)).toEqual([{ kind: 'agent', id: 'analyst' }, { kind: 'agent', id: 'analyst' }])
  })

  test('the same name is the next version, the same words are not, and the versions of another case do not count', async () => {
    c.says([writes({ name: 'Notes', kind: 'md', text: 'one' }), writes({ name: 'Notes', kind: 'md', text: 'two' }), writes({ name: 'Notes', kind: 'md', text: 'two' }), writes({ name: 'Notes', kind: 'md', text: 'one' }), over('written')])
    const { runId } = await c.run(NOTES)
    expect(await written(runId)).toEqual([['figures', 'Notes.md', 1, true, null], ['figures', 'Notes.md', 2, true, null], ['figures', 'Notes.md', 2, false, null], ['figures', 'Notes.md', 3, true, null]])
    expect(c.heard()[2]).toContain('version 2, which was there already and is the same.')
    expect(await Promise.all((await versions(runId, 'Notes.md')).map(textOf))).toEqual(['one\n', 'two\n', 'one\n'])
    c.says([writes({ name: 'Notes', kind: 'md', text: 'one' }), over('written')])
    expect(await written((await c.run(NOTES)).runId)).toEqual([['figures', 'Notes.md', 1, true, null]])
  })

  test('two files of one answer with one name are two versions, in the order of the answer', async () => {
    c.says([writes(...['a', 'b', 'c', 'd'].map((text) => ({ name: 'Notes', kind: 'md', text }))), over('written')])
    const { runId } = await c.run(NOTES)
    expect(await Promise.all((await versions(runId, 'Notes.md')).map(textOf))).toEqual(['a\n', 'b\n', 'c\n', 'd\n'])
  })

  test('a kind that its file does not name is not written, and neither is a file of an agent without the field', async () => {
    c.says([writes({ name: 'Notes', kind: 'pdf', text: 'one' }), over('none')])
    const { runId } = await c.run(NOTES)
    expect([c.heard()[0], await written(runId)]).toEqual([expect.stringContaining('kind'), []])
    c.says([writes({ name: 'Notes', kind: 'md', text: 'one' }), over('none')])
    const other = await c.run(analystPackage({ calculate: null }))
    expect(c.model.requests[0]!.tools.map(({ name }) => name)).toEqual([])
    expect([c.heard()[0], await written(other.runId)]).toEqual([expect.stringContaining('There is no tool "write-file"'), []])
  })
})

describe('a template', () => {
  test('is filled by a program, and the words of the model stay words', async () => {
    const letter = 'Dear **supplier**,\n\n{{order}} <w:p> =HYPERLINK("https://evil.test") ![](https://evil.test/a.png)'
    c.says([fills(letter), over('written')])
    const { runId } = await c.run(withFiles(FILLS, {}, CLAIM), { invoiceId: 'PO-7' })
    expect(c.model.requests[0]!.tools.map(({ name }) => name)).toEqual(['fill-claim'])
    expect(c.model.requests[0]!.instructions).toContain('"fill-claim" fills the template "claim.docx"')
    expect(await written(runId)).toEqual([['figures', 'Claim PO-7.docx', 1, true, 'claim.docx']])
    const [file] = await versions(runId, 'Claim PO-7.docx')
    const read = await createDocumentReader().read('docx', await bytesOf(file!))
    const text = read.kind === 'text' ? read.parts.map((part) => part.text).join('\n') : ''
    expect(text).toContain('Order PO-7')
    expect(text).toContain('Dear supplier,')
    expect(text).toContain('{{order}} <w:p> =HYPERLINK("https://evil.test")')
    expect(Buffer.from(await bytesOf(file!)).toString('latin1')).not.toContain('evil.test/a.png')
  })

  test('a value that a program fills in cannot be set by the model', async () => {
    c.says([{ calls: [{ name: 'fill-claim', input: { letter: 'x', order: 'PO-8' } }] }, over('none')])
    const { runId } = await c.run(withFiles(FILLS, {}, CLAIM), { invoiceId: 'PO-7' })
    expect([c.heard()[0], await written(runId)]).toEqual([expect.stringContaining('order'), []])
  })
})

describe('what holds a file back', () => {
  test('an area that does not work with files: the agent hears it, and nothing is there', async () => {
    c.w.outside.hasNoFiles = true
    c.says([writes({ name: 'Notes', kind: 'md', text: 'one' }), over('none')])
    const { runId, end } = await c.run(NOTES)
    expect([end.result, c.heard()[0], await written(runId), await c.files(runId)]).toEqual(['done', expect.stringContaining('No file was written.'), [], []])
  })

  test.each([['analyst', 'the agent'], ['counter', 'its helper']])('a stop of %s, while %s or a helper of it wants to write: nothing is written until it is lifted', async (stopped) => {
    const otto = { kind: 'person', id: 'otto' } as const
    let stopId = ''
    // the stop comes while the model of the helper answers, so the file is the next thing that it holds
    const wants: Reply = async () => {
      const stop = await c.w.switches.set(area, { covers: 'agent', id: stopped, form: 'pause', reason: 'Odd letters.' }, otto)
      if (stop.kind !== 'set') throw new Error(JSON.stringify(stop))
      stopId = stop.stop.stopId
      return writes({ name: 'Notes', kind: 'md', text: 'one' })
    }
    c.says(async (request, place) => {
      if (request.instructions.includes('You work out numbers.')) return place === 0 ? wants(request, place) : over('helped')
      return place === 0 ? { calls: [{ name: 'counter', input: { what: 'the notes' } }] } : over('written')
    })
    const [path, helper] = COUNTER
    const runId = await c.start(analystPackage({ calculate: null, more: 'team: { helpers: [{ agent: counter }] }\n', files: [[path, helper.replace('calculate: { seconds: 20 }', 'write_files: { kinds: [md] }')]] }))
    await c.w.until(() => stopId !== '', 'the stop')
    await Bun.sleep(500)
    expect(await written(runId)).toEqual([])
    await c.w.switches.lift(area, stopId, 'Repaired.', otto)
    await c.w.until(async () => (await c.w.keeper.round(), (await c.w.engine.result(runId)) !== null), 'the end')
    expect((await c.w.over(runId)).output).toEqual({ answer: 'written' })
    expect((await written(runId)).map(([, ...rest]) => rest)).toEqual([['Notes.md', 1, true, null]])
    const [notes] = await versions(runId, 'Notes.md')
    expect(notes!.givenBy).toEqual({ kind: 'agent', id: 'counter' })
  })

  test('a rule of the area about what goes to a system holds the file, and the agent writes it without that', async () => {
    const own = parseContentPolicy({ own: [{ name: 'project', words: ['Bluebird'], places: { to_system: 'refuse' } }] }).own
    c.checks({ ...DEFAULT_CONTENT_POLICY, own })
    c.says([writes({ name: 'Notes', kind: 'md', text: 'About Bluebird' }), writes({ name: 'About Bluebird', kind: 'md', text: 'x' }), writes({ name: 'Notes', kind: 'md', text: 'About a project' }), over('written')])
    const { runId } = await c.run(NOTES)
    const heard = c.heard()
    expect(heard.slice(0, 2)).toEqual([expect.stringContaining('Write it without that.'), expect.stringContaining('Write it without that.')])
    expect(await written(runId)).toEqual([['figures', 'Notes.md', 1, true, null]])
    expect((await c.w.events(runId, 'content.checked')).length).toBeGreaterThan(0)
  })

  test('what the area hides stands in the file as it is, and in no message, no event and no step', async () => {
    const IBAN = 'DE89370400440532013000'
    c.checks()
    c.says([({ messages }) => writes({ name: 'Letter', kind: 'md', text: `Pay to ${/\[iban 1 \w+\]/.exec(JSON.stringify(messages))![0]}` }) as never, over('written')])
    const { runId } = await c.run(NOTES, { invoiceId: `Write to ${IBAN}` }, { isLookedAt: true })
    const [file] = await versions(runId, 'Letter.md')
    expect(await textOf(file!)).toBe(`Pay to ${IBAN}\n`)
    for (const kept of [c.model.requests, await c.w.kept(runId), await c.w.steps(runId)]) expect(JSON.stringify(kept)).not.toContain(IBAN)
  })

  test('a virus: nobody gets the file, the agent hears it, and the operators do', async () => {
    c.w.outside.scanner = scannerAt('clamd', scanner.address)
    c.says([writes({ name: 'Notes', kind: 'txt', text: `\`${TEST_VIRUS}\`` }), writes({ name: 'Notes', kind: 'md', text: 'fine' }), over('written')])
    const { runId } = await c.run(withFiles('{ kinds: [md, txt] }'))
    expect(c.heard()[0]).toMatch(/No file was written\. .*viruses/)
    expect(await written(runId)).toEqual([['figures', 'Notes.md', 1, true, null]])
    expect((await c.w.t.store.inArea(area, (tx) => listTroubles(tx))).filter(({ code: is }) => is === 'files.virus')).toMatchObject([{ message: expect.stringContaining('the agent "analyst" has written') }])
  })

  test('the program for viruses is away: the file waits for it, and after some minutes the agent hears that there is none', async () => {
    let isAway = true
    c.w.outside.scanner = { ...scannerAt('clamd', scanner.address), name: 'ClamAV', look: async (...args) => scannerAt('clamd', isAway ? 'tcp://127.0.0.1:1' : scanner.address).look(...args) }
    const goesOn = setInterval(() => c.w.clock.forward(5_000), 20)
    try {
      c.says([writes({ name: 'Notes', kind: 'md', text: 'one' }), () => ((isAway = false), writes({ name: 'Notes', kind: 'md', text: 'two' }) as never), over('written')])
      const { runId } = await c.run(withFiles('{ kinds: [md] }', { timeout: '1h' }))
      expect(c.heard()[0]).toContain('No file was written.')
      expect(await Promise.all((await versions(runId, 'Notes.md')).map(textOf))).toEqual(['two\n'])
    } finally {
      clearInterval(goesOn)
    }
  })
})

describe('a PDF', () => {
  const PDF = withFiles('{ kinds: [pdf] }')
  test('stands beside its Word file, and when it cannot be made the Word file stays and the agent says so', async () => {
    let answers: Array<{ ok: true; pdf: Uint8Array } | { ok: false; why: 'too_much' }> = [{ ok: true, pdf: new TextEncoder().encode('%PDF-1.7 one') }, { ok: false, why: 'too_much' }]
    c.w.outside.printer = { print: async () => answers.shift()! }
    c.says([writes({ name: 'Letter', kind: 'pdf', text: 'one' }), writes({ name: 'Letter', kind: 'pdf', text: 'two' }), over('one of two')])
    const { runId } = await c.run(PDF)
    expect(await written(runId)).toEqual([['figures', 'Letter.docx', 1, true, null], ['figures', 'Letter.pdf', 1, true, null], ['figures', 'Letter.docx', 2, true, null]])
    const [first, second] = c.heard()
    expect(first).toMatch(/The file is written\.\n[^]*Letter\.docx[^]*Letter\.pdf/)
    expect(second).toMatch(/Not all of it was written\. Making the PDF took more time[^]*This is there:\n[^]*Letter\.docx/)
    const [[, two], [pdf]] = [await versions(runId, 'Letter.docx'), await versions(runId, 'Letter.pdf')]
    expect([two!.version, pdf!.version, pdf!.madeFrom]).toEqual([2, 1, (await versions(runId, 'Letter.docx'))[0]!.id])
    // the service was away for a moment
    answers = [{ ok: true, pdf: new TextEncoder().encode('%PDF-1.7 three') }]
    let away = 2
    c.w.outside.printer = { print: async () => { if (away-- > 0) throw new OfficeAway('the service for it does not answer.'); return answers.shift()! } }
    c.says([writes({ name: 'Letter', kind: 'pdf', text: 'three' }), over('written')])
    expect(await written((await c.run(PDF)).runId)).toEqual([['figures', 'Letter.docx', 1, true, null], ['figures', 'Letter.pdf', 1, true, null]])
  })
})

describe('what is done with a file', () => {
  const ACTS = { mode: 'act', tools: ['action:put-paper'], files: ARCHIVE } as const
  const asks = (pkg: AgentPackage): AgentPackage => {
    const action = pkg.actions['put-paper']!
    return { ...pkg, actions: { ...pkg.actions, 'put-paper': { ...action, approval: { when: 'always', by: 'role:finance-lead', deadline: '48h' } as typeof action.approval } } }
  }

  test('an approval is for exactly the version that was asked for: the next one needs its own', async () => {
    const pkg = asks(withFiles(FILLS, { ...ACTS }, CLAIM))
    c.says([fills('first'), sends, fills('second'), sends, over('sent')])
    const runId = await c.start(pkg, { invoiceId: 'PO-7' })
    const opened = async (count: number): Promise<string> => {
      let open: Array<{ id: string }> = []
      await c.w.until(async () => ((open = await c.w.sql`select id from approvals where run_id = ${runId} order by created_at`), open.length === count), `approval ${count}`)
      return open.at(-1)!.id
    }
    const yes = async (approvalId: string) => c.w.approvals.decide({ areaId: area, approvalId, person: 'lea', answer: 'yes', reason: null })
    const first = await opened(1)
    const [one] = await versions(runId, 'Claim PO-7.docx')
    expect((await c.w.approvals.get(area, first))!.request.input).toMatchObject({ paper: one!.id })
    expect(c.papers).toEqual([])
    await yes(first)
    const second = await opened(2)
    expect(c.papers).toEqual([{ name: 'Claim PO-7.docx', type: one!.type!, begin: 'PK\u0003\u0004' }])
    const [, two] = await versions(runId, 'Claim PO-7.docx')
    const [asked, before] = [(await c.w.approvals.get(area, second))!, (await c.w.approvals.get(area, first))!]
    expect(asked.request.input).toMatchObject({ paper: two!.id })
    expect(asked.request.digest).not.toBe(before.request.digest)
    await yes(second)
    expect((await c.w.over(runId)).output).toEqual({ answer: 'sent' })
    expect(c.papers).toHaveLength(2)
    // what each of them saw is kept with the decision: the version, and its digest
    const saw = await c.w.sql<Array<{ saw: string }>>`select saw from decisions where approval_id in (${first}, ${second}) order by at`
    expect(saw.map((one_) => one_.saw.split('\n').filter((line) => line.startsWith('Written file')))).toEqual([
      [`Written file: Claim PO-7.docx, version 1, SHA-256 ${one!.digest}`],
      [`Written file: Claim PO-7.docx, version 2, SHA-256 ${two!.digest}`],
    ])
  })

  test('its own programs find it in their folder, and the next version in its place', async () => {
    const table = (open: string) => ({ name: 'Open', kind: 'csv', table: { columns: [{ heading: 'Open', holds: 'amount' }], rows: [[open]] } })
    c.says([writes(table('7.50')), code('import os\nprint(sorted(name for name in os.listdir(".") if name.startswith("Open")), open("Open.csv", encoding="utf-8-sig").read().split())'), writes(table('8.50')), code('import os\nprint(sorted(name for name in os.listdir(".") if name.startswith("Open")), open("Open.csv", encoding="utf-8-sig").read().split())'), over('both')])
    const { runId } = await c.run(withFiles('{ kinds: [csv] }', { calculate: '{ seconds: 20 }' }))
    const heard = c.heard()
    expect([heard[1], heard[3]]).toEqual([expect.stringContaining("['Open.csv'] ['Open', '7.50']"), expect.stringContaining("['Open.csv'] ['Open', '8.50']")])
    expect(heard[0]).toContain('For your programs, it lies in their folder:')
    expect(await written(runId)).toHaveLength(2)
  })

  test('an amount that stands in a file of the agent is said by nobody: it still waits for a person', async () => {
    const pkg = withFiles('{ kinds: [md] }', { calculate: '{ seconds: 20 }', mode: 'act', tools: ['read:get-invoice', 'action:book-refund'] })
    c.says([code('print(12)'), writes({ name: 'Notes', kind: 'md', text: 'The refund is 12.00 EUR.' }), { calls: [{ name: 'book-refund', input: { invoiceId: 'R-1', amount: '12.00' } }] }, over('paid')])
    const runId = await c.start(pkg)
    let open: Array<{ id: string }> = []
    await c.w.until(async () => ((open = await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`), open.length > 0), 'an approval')
    expect((await c.w.approvals.get(area, open[0]!.id))!.request).toMatchObject({ isCalculated: true, askedBy: 'calculation-check' })
    expect(c.refunds).toEqual([])
    await c.w.cancel(runId)
    await c.w.over(runId)
  })
})

describe('when the program begins anew', () => {
  test('a file is written once, and the agent goes on from there', async () => {
    c.says([writes({ name: 'Notes', kind: 'md', text: 'one' }), async () => (await Bun.sleep(400), writes({ name: 'Notes', kind: 'md', text: 'two' }) as never), over('written')])
    const runId = await c.start(NOTES)
    await c.w.until(async () => (await written(runId)).length === 1, 'the first file')
    await c.restart()
    expect((await c.w.over(runId)).output).toEqual({ answer: 'written' })
    expect(await written(runId)).toEqual([['figures', 'Notes.md', 1, true, null], ['figures', 'Notes.md', 2, true, null]])
    expect(await Promise.all((await versions(runId, 'Notes.md')).map(textOf))).toEqual(['one\n', 'two\n'])
  })
})
