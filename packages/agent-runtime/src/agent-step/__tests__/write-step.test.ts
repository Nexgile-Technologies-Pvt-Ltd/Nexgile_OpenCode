/** The tools with which an agent writes files (FIL-4), in the loop of an agent with the real checks of the content and the files in memory. */
import { describe, expect, test } from 'bun:test'
import { p, wordFile } from '@nexgile/file-readers/testing/word-file'
import type { ExprType } from '@nexgile/agent-spec/expr'
import { wordsOf } from '@nexgile/agent-spec/files'
import { type DataSchema, mediaTypeOf } from '@nexgile/agent-spec/schema'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues, parseContentPolicy } from '../../content-checks/index.ts'
import { type Json, type JsonObject, NotNow, type RunEvent, type Stop } from '../../contracts/index.ts'
import { readWhole } from '../../documents/whole/read-whole.ts'
import { MemoryWrittenFiles } from '../../testing/memory-written-files.ts'
import type { FileToWrite, WrittenBy, WrittenFiles } from '../../written-files/index.ts'
import { type AgentStepRequest, type AgentStepServices, type LiveEvent, runAgentStep } from '../index.ts'
import { filledFile, fillTool, ownFile, type StepData, type StepTemplate, type StepWrites, withWritten, writeTool, type WroteFile } from '../write-step.ts'
import { calls, GOOD, KeptRecord, nothingKept, PlayedModel, PlayedStops, ProcessStopped, says, services, stepRequest, TestContext } from './support.ts'

const CLAIM: StepTemplate = {
  id: 'claim.docx', kind: 'docx', words: wordsOf(wordFile({ body: p('To {{supplier}}, about {{order}}') + p('{{free letter}}') })), as: 'docx', free: ['letter'],
  given: { name: 'Letter to Example', data: { supplier: 'Example {{order}} GmbH', order: '4711' }, type: { kind: 'object', fields: { supplier: { type: { kind: 'text' } }, order: { type: { kind: 'text' } }, letter: { type: { kind: 'text' } } } } },
}
const ALL: StepWrites = { kinds: ['docx', 'pdf', 'pptx', 'md', 'txt', 'xlsx', 'csv'], templates: [CLAIM] }

interface Told { text: string; isError: boolean }
/** The step in which the model calls these tools, one answer after the other, and then says that it is done. */
async function run(answers: ReadonlyArray<Parameters<typeof calls>>, { writes = ALL, request: change = {}, ...more }: { writes?: StepWrites; request?: Partial<AgentStepRequest> } & Partial<AgentStepServices> = {}) {
  const files = new MemoryWrittenFiles()
  const model = new PlayedModel([...answers.map((list) => says('', calls(...list))), says(GOOD)])
  const parts = services(model, undefined, { writtenFiles: files, ...more })
  const request = { ...stepRequest({ writes, tools: [] }), ...change }
  const result = await runAgentStep(request, parts)
  const told = result.messages.flatMap((one): Told[] => (one.role === 'tool' ? [{ text: one.text.replaceAll('&#34;', '"'), isError: one.isError }] : []))
  const events = [...parts.record.events.values()]
  return { result, told, files, model, parts, events, written: events.filter((event): event is Extract<RunEvent, { type: 'file.written' }> => event.type === 'file.written') }
}
const textIn = async (bytes: Uint8Array, as = 'docx'): Promise<string> => {
  if (as === 'csv') return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
  const read = await readWhole(bytes, mediaTypeOf(`a.${as}`) as Parameters<typeof readWhole>[1])
  return read.kind === 'text' ? read.parts.map(({ place, text }) => `${place}: ${text}`).join('\n') : JSON.stringify(read)
}
const write = (input: JsonObject): [string, JsonObject] => ['write-file', { name: 'Note', ...input }]

describe('what the model is offered', () => {
  const inputOf = (kinds: StepWrites['kinds']) => writeTool(kinds).input as { properties: Record<string, Json>; required: string[] }

  test('says the kinds that the package names, and asks for a text, for a table, or for the one that the kind takes', () => {
    expect([inputOf(['docx', 'pdf']), inputOf(['csv']), inputOf(['md', 'xlsx'])].map(({ properties, required }) => [Object.keys(properties), required])).toEqual([
      [['name', 'kind', 'text'], ['name', 'kind', 'text']], [['name', 'kind', 'table'], ['name', 'kind', 'table']], [['name', 'kind', 'text', 'table'], ['name', 'kind']],
    ])
    expect(inputOf(['docx', 'pdf']).properties.kind).toEqual({ type: 'string', enum: ['docx', 'pdf'], description: '"docx" is Word, "pdf" is PDF.' })
    expect(writeTool(['docx']).description).toStartWith('Writes a file of the kind Word. ')
    expect(writeTool(['pptx', 'csv']).description).toStartWith('Writes a file of the kind PowerPoint or CSV. ')
  })

  test('has a tool for each template that takes nothing but the places that nobody else fills', () => {
    expect(fillTool(CLAIM)).toMatchObject({ description: expect.stringContaining('You write "letter", and a program fills in everything else.'), input: { properties: { letter: { type: 'string' } }, required: ['letter'], additionalProperties: false } })
    expect(fillTool({ ...CLAIM, free: [], as: 'pdf' })).toMatchObject({ description: expect.stringMatching(/a file of the kind PDF\. A program fills in everything, and you write nothing in it\./), input: { properties: {}, required: [], additionalProperties: false } })
  })

  test('gives each tool a name that no other one has, and the instructions say which one is for what', async () => {
    const tool = (id: string) => ({ ref: { kind: 'read' as const, id }, name: id, description: 'Reads.', input: { type: 'object', properties: {}, additionalProperties: false } })
    const long = `${'a'.repeat(61)}.docx`
    const { model } = await run([], {
      writes: { ...ALL, templates: [CLAIM, { ...CLAIM, id: 'claim.xlsx', kind: 'xlsx' }, { ...CLAIM, id: long }, { ...CLAIM, id: `${'a'.repeat(62)}.docx` }] },
      request: { agent: { ...stepRequest({ writes: ALL }).agent, tools: [tool('write-file'), tool('fill-claim')], writes: { ...ALL, templates: [CLAIM, { ...CLAIM, id: 'claim.xlsx', kind: 'xlsx' }, { ...CLAIM, id: long }, { ...CLAIM, id: `${'a'.repeat(62)}.docx` }] } } },
    })
    const names = model.requests[0]!.tools.map(({ name }) => name)
    expect(names).toEqual(['write-file', 'fill-claim', 'write-file-of-case', 'fill-claim-docx', 'fill-claim-xlsx', `fill-${'a'.repeat(59)}`, `fill-${'a'.repeat(54)}-docx`])
    expect(names.every((name) => name.length <= 64)).toBe(true)
    expect(model.requests[0]!.instructions).toContain('# Writing files\n\nYou can write files: "write-file-of-case" writes one in your own words, "fill-claim-docx" fills the template "claim.docx", "fill-claim-xlsx" fills the template "claim.xlsx"')
  })

  test('is nothing for an agent whose file says nothing about files', async () => {
    const { model, told } = await run([[write({ kind: 'txt', text: 'x' })]], { request: { agent: stepRequest({ tools: [] }).agent } })
    expect([model.requests[0]!.tools, model.requests[0]!.instructions.includes('Writing files'), told]).toMatchObject([[], false, [{ isError: true, text: expect.stringContaining('There is no tool "write-file".') }]])
  })
})

describe('a file in its own words', () => {
  test('is made by a program: headings, lists and tables of the text, and nothing in it is a place, a mark or a formula', async () => {
    const text = '# Result\n\nThe {{supplier}} owes <w:p>12.50</w:p> &amp; more.\n\n- one\n- =HYPERLINK("https://evil.test")\n\n![a picture](https://evil.test/a.png)\n\n| Part | Price |\n| - | - |\n| Bolt | 2.10 |'
    const { told, files, written, result } = await run([[write({ kind: 'docx', text })]])
    expect(result).toMatchObject({ kind: 'done', receipts: [] })
    expect(told).toEqual([{ isError: false, text: expect.stringMatching(/^The file is written\.\n<(data-[\da-f]{16}) source="written files">\nNote\.docx \(\d+ KB\): version 1\. A tool that asks for a file takes it as file-case-1-Note\.docx-1\.\n<\/\1>$/) }])
    const [{ file, bytes }] = files.all as [(typeof files.all)[number]]
    const said = await textIn(bytes)
    for (const one of ['Result', 'The {{supplier}} owes <w:p>12.50</w:p> & more.', '=HYPERLINK("https://evil.test")', 'Bolt', '2.10']) expect(said).toContain(one)
    expect(new TextDecoder('latin1').decode(bytes)).not.toContain('Target="https://evil.test/a.png"')
    expect(file).toMatchObject({ step: 'check', requestKey: 'check/tool-1', givenBy: { kind: 'agent', id: 'refund-agent' }, template: null })
    expect(written).toEqual([{ type: 'file.written', v: 2, step: 'check', file: file.id, name: 'Note.docx', mediaType: file.type, size: bytes.length, digest: file.digest!, lookedBy: null, version: 1, isNew: true, template: null, madeFrom: null, drawn: null }])
  })

  test('with the same name is its next version, also in one answer, and the same words make no new one', async () => {
    const note = (text: string) => write({ kind: 'txt', text })
    const { told, written, files } = await run([[note('one'), note('two')], [note('two')], [note('one')]])
    expect(written.map(({ version, isNew, file }) => [version, isNew, file])).toEqual([1, 2, 2, 3].map((version, at) => [version, at !== 2, `file-case-1-Note.txt-${version}`]))
    expect(files.all.map(({ bytes }) => new TextDecoder().decode(bytes))).toEqual(['one\n', 'two\n', 'one\n'])
    expect(told.map(({ text }) => /version \d[^.]*/.exec(text)![0])).toEqual(['version 1', 'version 2', 'version 2, which was there already and is the same', 'version 3'])
  })

  test('of another attempt of the step is the next version of the one before', async () => {
    const files = new MemoryWrittenFiles()
    for (const [key, text] of [['check', 'one'], ['check/attempt-2', 'two']] as const) await run([[write({ kind: 'txt', text })]], { writtenFiles: files, request: { key } })
    expect(files.all.map(({ file }) => [file.step, file.requestKey, file.version])).toEqual([['check', 'check/tool-1', 1], ['check', 'check/attempt-2/tool-1', 2]])
  })

  test('as a PDF is a file of Word with a PDF beside it', async () => {
    const { told, files, written } = await run([[write({ kind: 'pdf', text: 'To you' })]])
    expect(files.all.map(({ file }) => [file.name, file.madeFrom])).toEqual([['Note.docx', null], ['Note.pdf', 'file-case-1-Note.docx-1']])
    expect(written.map(({ name }) => name)).toEqual(['Note.docx', 'Note.pdf'])
    expect(told[0]!.text).toMatch(/Note\.docx [^]*Note\.pdf /)
  })

  test('that comes without its text or with a table for a text is not written, and the model hears what is missing', async () => {
    const table = { columns: [{ heading: 'A', holds: 'text' }], rows: [['1']] }
    const { told, files } = await run([[write({ kind: 'docx' })], [write({ kind: 'docx', text: 'a', table })], [write({ kind: 'csv', text: 'a' })], [write({ kind: 'xlsx', text: 'a', table })], [write({ kind: 'exe', text: 'a' })], [write({ kind: 'docx', text: '  ' })]])
    expect(told.map(({ isError }) => isError)).toEqual(Array(6).fill(true))
    expect(told.map(({ text }) => text)).toEqual([
      'No file was written. A file of the kind Word has a "text", and no "table". A table can stand in the text, as Markdown.', 'No file was written. A file of the kind Word has a "text", and no "table". A table can stand in the text, as Markdown.',
      'No file was written. A file of the kind CSV has a "table", and no "text".', 'No file was written. A file of the kind Excel has a "table", and no "text".', expect.stringContaining('kind'), expect.stringContaining('text'),
    ])
    expect(files.all).toEqual([])
    expect(ownFile(['docx', 'csv'], { name: 'a', kind: 'pdf', text: 'a' })).toEqual({ problem: 'You may write files of the kind Word or CSV.' })
  })

  test('with a name of which nothing is left is not written', async () => {
    const { told, files } = await run([[write({ name: '///', kind: 'txt', text: 'a' })]])
    expect([told, files.all]).toEqual([[{ isError: true, text: 'No file was written. The name of the file is empty.' }], []])
  })
})

describe('a table', () => {
  const columns = [{ heading: 'Order', holds: 'text' }, { heading: 'Pieces', holds: 'number' }, { heading: 'Price', holds: 'amount' }, { heading: 'Due', holds: 'day' }]

  test('has a column of each kind: a number of an order keeps its zeros, amounts stay exact, and an empty text leaves the cell empty', async () => {
    const rows = [['0042', '3', '1234567890123456.70', '2026-12-28'], ['=1+1', ' -2.5 ', '', '']]
    const { files } = await run([[write({ kind: 'csv', table: { columns, rows } })]], { writes: { ...ALL, language: 'de' } })
    expect(await textIn(files.all[0]!.bytes, 'csv')).toBe("\ufeffOrder;Pieces;Price;Due\r\n0042;3;1.234.567.890.123.456,70;28.12.2026\r\n'=1+1;-2,5;;\r\n")
  })

  test('is a sheet of Excel with values that Excel calculates with', async () => {
    const { files } = await run([[write({ name: 'Differences', kind: 'xlsx', table: { columns, rows: [['0042', '3', '12.50', '2026-12-28']] } })]])
    expect(await textIn(files.all[0]!.bytes, 'xlsx')).toMatch(/Differences[^]*0042[^]*3[^]*12\.5[^]*2026-12-28/)
  })

  test('with rows that do not fit its columns is not written, and the first five mistakes are said', async () => {
    const rows = [['a', '1', '1', '2026-02-30'], ['a', 'three', '1 EUR', '28.12.2026'], ['a'], ['a', '1', '1', '1'], ['a', '1,5', '', '']]
    const { told, files } = await run([[write({ kind: 'xlsx', table: { columns, rows } })]])
    expect(files.all).toEqual([])
    expect(told[0]!.text.split('\n')).toEqual([
      'No file was written. Row 1: "2026-02-30" in the column "Due" is no day such as 2026-12-28.', 'Row 2: "three" in the column "Pieces" is no number such as 1234.5.', 'Row 2: "1 EUR" in the column "Price" is no amount such as 1234.50.',
      'Row 2: "28.12.2026" in the column "Due" is no day such as 2026-12-28.', 'Row 3 has 1 value, and there are 4 columns.', 'There are 2 more of these.',
    ])
  })

  test('without rows has its headings, and two columns can have the same heading', async () => {
    const { files } = await run([[write({ kind: 'csv', table: { columns: [{ heading: 'A', holds: 'text' }, { heading: 'A', holds: 'number' }], rows: [] } })], [write({ name: 'Two', kind: 'xlsx', table: { columns: [{ heading: 'A', holds: 'text' }, { heading: 'A', holds: 'text' }], rows: [['x', 'y']] } })]])
    expect(await textIn(files.all[0]!.bytes, 'csv')).toBe('\ufeffA,A\r\n')
    expect(await textIn(files.all[1]!.bytes, 'xlsx')).toMatch(/x[^]*y/)
  })
})

describe('a template of the package', () => {
  test('is filled by a program with the data of the case, and only the free place has the words of the model', async () => {
    const { files, written, told } = await run([[['fill-claim', { letter: 'We ask for **40** {{supplier}}.\n\n- one\n- two' }]]])
    const said = await textIn(files.all[0]!.bytes)
    expect(said).toContain('To Example {{order}} GmbH, about 4711')
    expect(said).toContain('We ask for 40 {{supplier}}.')
    expect(written).toMatchObject([{ name: 'Letter to Example.docx', template: 'claim.docx', version: 1 }])
    expect(told[0]!.isError).toBe(false)
  })

  test('takes no other value from the model than its free places', async () => {
    const { files, told } = await run([[['fill-claim', { letter: 'a', supplier: 'Another one' }]], [['fill-claim', {}]]])
    expect([files.all, told.map(({ isError, text }) => [isError, text.includes('The input does not fit')])]).toEqual([[], [[true, true], [true, true]]])
  })

  test('becomes a PDF when the package says so, and what cannot be filled in this case is said', async () => {
    const { files } = await run([[['fill-claim', { letter: 'a' }]]], { writes: { kinds: [], templates: [{ ...CLAIM, as: 'pdf' }] } })
    expect(files.all.map(({ file }) => [file.name, file.template])).toEqual([['Letter to Example.docx', 'claim.docx'], ['Letter to Example.pdf', 'claim.docx']])
    expect(filledFile({ ...CLAIM, given: 'Its name cannot be written: ${input.supplier} is missing.' }, { letter: 'a' })).toEqual({ problem: 'The template "claim.docx" cannot be filled in this case. Its name cannot be written: ${input.supplier} is missing.' })
  })

  test('with a value that is not there is not written, and the sentence names the place', async () => {
    const given = { name: 'Letter', data: { supplier: 'Example' }, type: (CLAIM.given as { type: ExprType }).type }
    const { told, files } = await run([[['fill-claim', { letter: 'a' }]]], { writes: { kinds: [], templates: [{ ...CLAIM, given }] } })
    expect([told, files.all]).toMatchObject([[{ isError: true, text: expect.stringMatching(/^No file was written\.[^]*order/) }], []])
  })
})

describe('a page, a file of XML and one of JSON', () => {
  const PAGE = `<!DOCTYPE html><html lang="en"><head><title>{{name}}</title></head><body><h1>{{name}}</h1>{{free story}}<img src="{{front}}" alt="Front"><script>track()</script></body></html>`
  const text: ExprType = { kind: 'text' }
  const SHOE: StepTemplate = {
    id: 'page.html', kind: 'html', words: PAGE, as: 'html', free: ['story'],
    given: { name: 'Shoe', data: { name: 'Shoe <b>', front: 'file-front' }, type: { kind: 'object', fields: { name: { type: text }, front: { type: text }, story: { type: text } } } },
  }
  const shape: DataSchema = {
    type: 'object',
    properties: { sku: { type: 'string' }, price: { type: 'string', format: 'decimal' }, sizes: { type: 'array', items: { type: 'object', properties: { size: { type: 'integer' }, isLeft: { type: 'boolean' } }, required: ['size'] } } },
    required: ['sku', 'price'],
  }
  const LISTING: StepData = { id: 'listing', description: 'What the shop imports.', as: 'json', shape, given: { name: 'Listing SH-1', data: { sku: 'SH-1' } }, filled: ['sku'] }
  const writes: StepWrites = { kinds: ['html', 'txt'], templates: [SHOE], data: [LISTING] }

  test('in its own words, a page has headings and tables, and no link, picture or script', async () => {
    const story = '# Result\n\nSee [here](https://evil.example/?q=secret).\n\n![x](https://evil.example/a.png)\n\n<script>alert(1)</script>\n\n| Size | Left |\n| - | - |\n| 41 | 3 |'
    const { files, written } = await run([[write({ kind: 'html', text: story })]], { writes })
    const page = new TextDecoder().decode(files.all[0]!.bytes)
    expect(page).toStartWith('<!DOCTYPE html>')
    for (const part of ['<title>Note</title>', '<h1>Result</h1>', '<td>41</td>', '&lt;script&gt;']) expect(page).toContain(part)
    expect(page).not.toMatch(/<(?:a|img|script)\b|href=|src=/)
    expect(written).toMatchObject([{ name: 'Note.html', mediaType: 'text/html', template: null }])
  })

  test('a template of a page has its places filled by a program, its words by the agent, and its pictures inside', async () => {
    const { files, written } = await run([[['fill-page', { story: 'Light, and **dry**. <img src=x onerror=alert(1)>' }]]], { writes })
    const page = new TextDecoder().decode(files.all[0]!.bytes)
    for (const part of ['<h1>Shoe &lt;b&gt;</h1>', '<strong>dry</strong>', '&lt;img src=x onerror=alert(1)&gt;', 'src="data:image/png;base64,']) expect(page).toContain(part)
    expect(page).not.toContain('<script')
    expect(written).toMatchObject([{ name: 'Shoe.html', template: 'page.html' }])
    // what the package lets stand stays
    const kept = await run([[['fill-page', { story: 'a' }]]], { writes: { ...writes, templates: [{ ...SHOE, html: { scripts: true } }] } })
    expect(new TextDecoder().decode(kept.files.all[0]!.bytes)).toContain('<script>track()</script>')
  })

  test('the tool of a file of JSON asks for its shape without what a program fills, and the instructions say what it is for', async () => {
    const { model } = await run([], { writes })
    expect(model.requests[0]!.tools.map(({ name }) => name)).toEqual(['write-file', 'fill-page', 'write-listing'])
    const { description, input } = model.requests[0]!.tools[2]!
    expect(description).toMatch(/^Writes the file "listing" for a program, as JSON\. What the shop imports\. [^]*A program fills in "sku"\./)
    expect(input).toMatchObject({ type: 'object', properties: { price: { type: 'string' }, sizes: { type: 'array' } }, required: ['price'], additionalProperties: false })
    expect(JSON.stringify(input)).not.toContain('sku')
    expect(model.requests[0]!.instructions).toContain('"write-listing" writes the file "listing" for a program')
    expect(model.requests[0]!.instructions).toContain('Never invent a value to make it fit.')
  })

  test('JSON has what a program fills and what the agent says, in the order of the shape', async () => {
    const { files, written, told } = await run([[['write-listing', { sizes: [{ size: 41, isLeft: true }], price: '119.90' }]]], { writes })
    expect(JSON.parse(new TextDecoder().decode(files.all[0]!.bytes))).toEqual({ sku: 'SH-1', price: '119.90', sizes: [{ size: 41, isLeft: true }] })
    expect(new TextDecoder().decode(files.all[0]!.bytes)).toMatch(/^\{\n {2}"sku": "SH-1",\n {2}"price": "119\.90",/)
    expect(written).toMatchObject([{ name: 'Listing SH-1.json', mediaType: 'application/json', template: null, version: 1 }])
    expect(told[0]).toMatchObject({ isError: false, text: expect.stringContaining('Listing SH-1.json') })
  })

  test('what does not fit is no file: the agent hears each place, the record has the draft, and the next call writes it', async () => {
    const { files, told, events } = await run([[['write-listing', { price: '119,90 €', sizes: [{ size: 41 }, { isLeft: true }] }]], [['write-listing', { price: '119.90', sizes: [{ size: 41 }] }]]], { writes })
    expect(told.map(({ isError }) => isError)).toEqual([true, false])
    expect(told[0]!.text).toMatch(/^No file was written\. [^]*price[^]*sizes\[1\]\.size/)
    expect(files.all.map(({ file }) => file.name)).toEqual(['Listing SH-1.json'])
    expect(events.filter(({ type }) => type.startsWith('file.'))).toMatchObject([
      { type: 'file.not_written', v: 1, step: 'check', name: 'Listing SH-1.json', misfits: 2, file: expect.stringMatching(/^file-/) }, { type: 'file.written', name: 'Listing SH-1.json', version: 1 },
    ])
  })

  test('a list stands under "entries", each entry on a line, and a value that nobody has asked for is a mistake', async () => {
    const entries: StepData = { id: 'stock', as: 'jsonl', shape: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' }, left: { type: 'integer' } }, required: ['sku', 'left'] } }, given: { name: 'Stock', data: {} }, filled: [] }
    const only: StepWrites = { kinds: [], templates: [], data: [entries] }
    const { files, told, model } = await run([[['write-stock', { entries: [{ sku: 'a', left: 1, note: 'x' }] }]], [['write-stock', { entries: [{ sku: 'a', left: 1 }, { sku: 'b', left: 2 }] }]], [['write-stock', {}]]], { writes: only })
    expect(model.requests[0]!.tools.map(({ name }) => name)).toEqual(['write-stock'])
    expect(told.map(({ isError }) => isError)).toEqual([true, false, true])
    expect(told[0]!.text).toContain('[0].note')
    expect(files.all.map(({ file, bytes }) => [file.name, new TextDecoder().decode(bytes)])).toEqual([['Stock.jsonl', '{"sku":"a","left":1}\n{"sku":"b","left":2}\n']])
  })

  test('what a program cannot fill in this case is said, and nothing is written', async () => {
    const { files, told } = await run([[['write-listing', { price: '1.00' }]]], { writes: { ...writes, data: [{ ...LISTING, given: '"sku" is missing: ${input.sku}.' }] } })
    expect([files.all, told]).toEqual([[], [{ isError: true, text: 'No file was written. The file "listing" cannot be written in this case. "sku" is missing: ${input.sku}.' }]])
  })
})

describe('the rules of the area hold', () => {
  const IBAN = 'DE89370400440532013000'
  const checks = (policy = DEFAULT_CONTENT_POLICY) => {
    const content = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => policy })
    return { content, hide: async (text: string) => (await content.check({ areaId: 'finance', caseId: 'case-1', place: 'from_outside', value: text })).value as string }
  }

  test('a hidden value stands in the file, and only there: the model, the record and the name have its sign', async () => {
    const { content, hide } = checks()
    const sign = await hide(IBAN)
    expect(sign).toMatch(/^\[iban 1 /)
    const { files, told, written } = await run([[write({ name: `For ${sign}`, kind: 'txt', text: `Pay to ${sign}.` })], [['fill-claim', { letter: `Pay to ${sign}.` }]]], { content })
    expect(new TextDecoder().decode(files.all[0]!.bytes)).toBe(`Pay to ${IBAN}.\n`)
    expect(await textIn(files.all[1]!.bytes)).toContain(`Pay to ${IBAN}.`)
    expect(written[0]!.name).toBe(`For ${sign}.txt`)
    expect(JSON.stringify([told, written])).not.toContain(IBAN)
  })

  test('what a program fills in has its values back too, and a sign that the model has made up is no value', async () => {
    const { content, hide } = checks()
    const sign = await hide(IBAN)
    const template = { ...CLAIM, given: { ...(CLAIM.given as { name: string; data: JsonObject; type: ExprType }), data: { supplier: sign, order: '4711' } } }
    const { files, told } = await run([[['fill-claim', { letter: 'a' }]], [write({ kind: 'txt', text: 'Pay to [iban 7 kfzqt].' })]], { content, writes: { ...ALL, templates: [template] } })
    expect(await textIn(files.all[0]!.bytes)).toContain(`To ${IBAN}, about 4711`)
    expect(files.all).toHaveLength(1)
    expect(told[1]).toMatchObject({ isError: true, text: expect.stringMatching(/^No file was written\.[^]*\[iban 7 kfzqt\]/) })
  })

  test('a hidden value in a file of JSON stands there as it is. When it does not fit, the model hears its sign again and not the value', async () => {
    const { content, hide } = checks()
    const sign = await hide(IBAN)
    const shape: DataSchema = { type: 'object', properties: { account: { type: 'string', maxLength: 30 }, at: { type: 'string', format: 'date' } }, required: ['account', 'at'] }
    const data: StepData = { id: 'payment', as: 'json', shape, given: { name: 'Payment', data: {} }, filled: [] }
    const { files, told, events } = await run([[['write-payment', { account: sign, at: `on ${sign}` }]], [['write-payment', { account: sign, at: '2027-01-04' }]]], { content, writes: { kinds: [], templates: [], data: [data] } })
    expect(told.map(({ isError }) => isError)).toEqual([true, false])
    expect(told[0]!.text).toContain('at')
    expect(JSON.parse(new TextDecoder().decode(files.all[0]!.bytes))).toEqual({ account: IBAN, at: '2027-01-04' })
    expect(JSON.stringify([told, events])).not.toContain(IBAN)
  })

  test('words that the area does not let out are in no file, the model hears why, and the record says that it was held', async () => {
    const { content } = checks({ ...DEFAULT_CONTENT_POLICY, own: parseContentPolicy({ own: [{ name: 'Secret project', words: ['Bluebird'], places: { input: 'note', from_outside: 'note', to_model: 'note', to_system: 'refuse' } }] }).own })
    const table = { columns: [{ heading: 'Bluebird', holds: 'text' }], rows: [['a']] }
    const { files, told, events } = await run([[write({ kind: 'txt', text: 'About Bluebird.' })], [write({ name: 'Bluebird', kind: 'txt', text: 'a' })], [write({ kind: 'csv', table })], [write({ kind: 'txt', text: 'About it.' })]], { content })
    expect(files.all.map(({ bytes }) => new TextDecoder().decode(bytes))).toEqual(['About it.\n'])
    expect(told.map(({ isError }) => isError)).toEqual([true, true, true, false])
    expect(told[0]!.text).toMatch(/^No file was written\. The file holds what the area does not let out: [^]*Secret project[^]*Write it without that\.$/)
    expect(events.filter((event) => event.type === 'content.checked' && event.place === 'to_system')).toMatchObject([1, 2, 3].map((at) => ({ step: `check/tool-${at}`, place: 'to_system', verdict: 'refuse' })))
  })

  test('a stop of the agent or of the one that asked it holds the file, and it is written when the stop is over', async () => {
    const stops = new PlayedStops([null, { stopId: 'stop-1' } as Stop, null, null, null, null])
    const ctx = new TestContext(nothingKept())
    const files = new MemoryWrittenFiles()
    const model = new PlayedModel([says('', calls(write({ kind: 'txt', text: 'a' }))), says(GOOD)])
    const asked: Array<[string | undefined, boolean | undefined]> = []
    const covering = stops.covering.bind(stops)
    stops.covering = async (question, place) => {
      const isFile = place?.step === 'check/tool-1'
      if (isFile) asked.push([question.agentId, place?.again])
      return isFile ? covering(question, place) : null
    }
    ctx.kept.signals.set('stop:stop-1:check/tool-1', [null])
    const result = await runAgentStep({ ...stepRequest({ writes: ALL, tools: [] }), calledBy: 'lead', until: new Date('2027-01-04T19:00:00Z') }, services(model, undefined, { ctx, stops, writtenFiles: files }))
    expect(result.kind).toBe('done')
    // the second one that was asked about is the agent that asked this one
    expect(asked).toEqual([['refund-agent', false], ['lead', false], ['refund-agent', true], ['lead', true]])
    expect(ctx.waits).toHaveLength(1)
    expect(files.all).toHaveLength(1)
  })

  test('on a server that writes no files, the agent hears it and goes on', async () => {
    const { result, told } = await run([[write({ kind: 'txt', text: 'a' })]], { writtenFiles: undefined })
    expect([result.kind, told]).toEqual(['done', [{ isError: true, text: 'No file was written. Files cannot be written on this server.' }]])
  })
})

describe('when something is away or fails', () => {
  /** Files in memory, for which something is away so many times first. */
  function away(times: number, what: 'write' | 'print' = 'write'): WrittenFiles & { asked: number; all: MemoryWrittenFiles['all'] } {
    const files = new MemoryWrittenFiles()
    const parts = {
      asked: 0, all: files.all, keepPictures: files.keepPictures.bind(files), picturesOf: files.picturesOf.bind(files),
      write: async (by: WrittenBy, file: FileToWrite) => (what === 'write' ? late(() => files.write(by, file)) : files.write(by, file)),
      print: async (...args: Parameters<WrittenFiles['print']>) => (what === 'print' ? late(() => files.print(...args)) : files.print(...args)),
    }
    const late = async <T>(work: () => Promise<T>): Promise<T> => {
      if (parts.asked++ < times) throw new NotNow('The file cannot be looked at now.')
      return work()
    }
    return parts
  }

  test('the step waits for it, longer and longer, and then the file is written once', async () => {
    const files = away(3, 'print')
    const { told, parts, written, result } = await run([[write({ kind: 'pdf', text: 'a' })]], { writtenFiles: files })
    expect(parts.ctx.sleeps).toEqual([500, 1000, 2000])
    expect(files.all.map(({ file }) => file.name)).toEqual(['Note.docx', 'Note.pdf'])
    expect(written.map(({ name, version, isNew }) => [name, version, isNew])).toEqual([['Note.docx', 1, true], ['Note.pdf', 1, true]])
    expect([told[0]!.isError, result.use.activeMs < 5_000]).toEqual([false, true])
  })

  test('after five minutes the agent goes on without the file', async () => {
    const { told, parts, result } = await run([[write({ kind: 'txt', text: 'a' })]], { writtenFiles: away(Number.MAX_SAFE_INTEGER) })
    const waited = parts.ctx.sleeps.reduce((sum, ms) => sum + ms, 0)
    expect([result.kind, waited >= 300_000 && waited < 331_000]).toEqual(['done', true])
    expect(told).toEqual([{ isError: true, text: 'No file was written. The file cannot be looked at now.' }])
  })

  test('it never waits longer than the run may take', async () => {
    const { parts, result } = await run([[write({ kind: 'txt', text: 'a' })]], { writtenFiles: away(Number.MAX_SAFE_INTEGER), request: { until: new Date('2027-01-04T09:00:02Z') } })
    expect(parts.ctx.sleeps).toEqual([500, 1000, 500])
    expect(result).toMatchObject({ kind: 'failed', code: 'overdue' })
  })

  test('a PDF that cannot be made leaves the file of Word, and the model hears both', async () => {
    const files = new MemoryWrittenFiles()
    const broken: WrittenFiles = { keepPictures: files.keepPictures.bind(files), picturesOf: files.picturesOf.bind(files), write: (...args) => files.write(...args), print: async () => ({ kind: 'refused', code: 'pdf_not_made', message: 'Making the PDF took more time or memory than one file may. “Note.docx” is there, in the same case.', again: true }) }
    const { told, written } = await run([[write({ kind: 'pdf', text: 'a' })]], { writtenFiles: broken })
    expect(told[0]).toMatchObject({ isError: true, text: expect.stringMatching(/^Not all of it was written\. Making the PDF took[^]*This is there:\n[^]*Note\.docx/) })
    expect(written.map(({ name }) => name)).toEqual(['Note.docx'])
  })

  test('a process that stops right before the result is kept writes the same file again, and no second version', async () => {
    const kept = nothingKept()
    const files = new MemoryWrittenFiles()
    const record = new KeptRecord()
    const model = new PlayedModel([says('', calls(write({ kind: 'txt', text: 'a' }))), says(GOOD)])
    const request = stepRequest({ writes: ALL, tools: [] })
    for (let after = 1, isDone = false; !isDone; after++) {
      const ctx = new TestContext(kept, { after: 1, result: after % 2 === 1 ? 'lost' : 'kept' })
      isDone = await runAgentStep(request, services(model, undefined, { ctx, writtenFiles: files, record })).then(({ kind }) => kind === 'done', (error) => {
        if (error instanceof ProcessStopped) return false
        throw error
      })
      expect(after).toBeLessThan(30)
    }
    expect(files.all).toHaveLength(1)
    expect([...record.events.values()].filter(({ type }) => type === 'file.written')).toMatchObject([{ version: 1, isNew: true }])
  })
})

describe('who hears of it', () => {
  test('the person of a conversation hears that a file is being written, and which template', async () => {
    const said: LiveEvent[] = []
    const reader = { enough: new AbortController().signal, begins: async () => {}, tell: async (event: LiveEvent) => void said.push(event), text: async () => {}, sources: async () => {} }
    const files = new MemoryWrittenFiles()
    const model = new PlayedModel([says('', calls(write({ kind: 'txt', text: 'a' }), ['fill-claim', { letter: 'b' }])), says('It is below.')])
    const chat = { history: [], sources: [], text: 'Write it.', sentAt: '2027-01-04T09:00:00Z' }
    const result = await runAgentStep({ ...stepRequest({ writes: ALL, tools: [] }), chat, reader: reader as never }, services(model, undefined, { writtenFiles: files }))
    expect(result.kind).toBe('done')
    expect(said.filter(({ type }) => type.startsWith('tool.'))).toMatchObject([
      { type: 'tool.began', tool: { kind: 'write', id: 'write-file' }, title: 'Write a file' }, { type: 'tool.ended', state: 'done', id: null },
      { type: 'tool.began', tool: { kind: 'write', id: 'claim.docx' }, title: 'claim.docx' }, { type: 'tool.ended', state: 'done', id: null },
    ])
    expect(model.requests[0]!.instructions).toContain('The person sees it below your answer: name it there, and write no link.')
  })

  test('its programs find the file in their folder, and the next version in the place of the one before', () => {
    const made = (id: string, name: string, more: Partial<WroteFile> = {}): WroteFile => ({ id, name, size: 3, digest: `d-${id}`, version: 1, isNew: true, isTold: false, ...more })
    const given = { name: 'List.csv', bytes: 1, digest: 'd', from: { kind: 'case' as const, id: 'given' } }
    const last = new Map<string, string>()
    const first = withWritten([given], [made('one', 'List.csv'), made('pdf', 'Letter.pdf', { isTold: true })], last)
    expect(first.files.map(({ name, from }) => [name, 'id' in from && from.id])).toEqual([['List.csv', 'given'], ['List-2.csv', 'one'], ['Letter.pdf.txt', 'pdf']])
    expect(first.lines).toEqual(['List-2.csv: the file "List.csv" (3 bytes)', 'Letter.pdf.txt: the file "Letter.pdf", only its text (3 bytes)'])
    const second = withWritten(first.files, [made('two', 'List.csv', { version: 2 })], last)
    expect(second.files.map(({ name, from }) => [name, 'id' in from && from.id])).toEqual([['List.csv', 'given'], ['Letter.pdf.txt', 'pdf'], ['List-2.csv', 'two']])
  })
})
