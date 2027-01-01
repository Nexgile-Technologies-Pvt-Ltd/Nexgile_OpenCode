/**
 * Trying a draft that begins with a file (FIL-1): a made-up one whose text only is said, as in a test, and one that somebody handed in to Studio. What the
 * agent reads, what the person sees, who may read the file later, and what is refused with a sentence. With a made-up Studio and the running program.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { TEST_VIRUS, testClamd, type TestScanner } from '@nexgile/agent-runtime/files/testing'
import { getFile, getRun, listGivenFilesOfCase } from '@nexgile/agent-runtime/store'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { type MadeUpVendors, pdfFile, startVendors, type VendorPlan } from '@nexgile/agent-runtime/testing'
import { packPackage } from '@nexgile/agent-spec/release'
import { type StudioLinkFile, TryProgress, TryResult, type TrySaid, type TryStep } from '@nexgile/agent-spec/studio-link'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
const READER = `id: claim-reader
title: Reads a claim
role: You read claims.
instructions: Say the sum of the invoice.
model: main
mode: read
tools: []
input:
  type: object
  properties:
    invoice: { type: string, format: file }
    photos: { type: array, items: { type: string, format: file }, maxItems: 3 }
  required: [invoice]
output: { type: object, properties: { sum: { type: string } }, required: [sum] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 2
max_answer_tokens: 200
timeout: 1m
`
const CLAIM = `id: claim
title: Claim
time_zone: UTC
case: { key: "\${input.invoice}" }
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties:
    invoice: { type: string, format: file, title: Invoice, types: [application/pdf], max_bytes: 20000 }
    photos: { type: array, items: { type: string, format: file }, maxItems: 3 }
    note: { type: string }
  required: [invoice]
steps:
  - { id: read, title: Read, kind: agent, agent: claim-reader, with: { invoice: "\${input.invoice}", photos: "\${input.photos}" } }
  - { id: letter, title: Ask for the letter, kind: ask, to: "role:finance-lead", question: Which letter?, deadline: 48h, form: [{ id: letter, label: Letter, kind: file, required: true }, { id: note, label: Note, kind: text }] }
  - { id: again, title: Read the letter, kind: agent, agent: claim-reader, with: { invoice: "\${steps.letter.output.letter}" } }
output: { first: "\${steps.read.output.sum}", second: "\${steps.again.output.sum}" }
deadline: 2d
`
const DELIVERY = `id: delivery
title: Delivery
time_zone: UTC
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string } }, required: [order] }
steps:
  - id: slip
    title: Wait for the delivery slip
    kind: wait
    event: slip-came
    key: "\${input.order}"
    deadline: 1d
    output: { type: object, properties: { slip: { type: string, format: file, types: [application/pdf] }, pieces: { type: integer } }, required: [slip] }
  - { id: read, title: Read, kind: agent, agent: claim-reader, with: { invoice: "\${steps.slip.output.slip}" } }
output: { first: "\${steps.read.output.sum}" }
deadline: 2d
`
const drafted = (change: (files: Map<string, string>) => void = () => {}): Uint8Array => {
  const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\\\', '/'), readFileSync(join(EXAMPLE, file), 'utf8')]))
  files.set('agents/claim-reader.yaml', READER).set('workflows/claim.yaml', CLAIM).set('workflows/delivery.yaml', DELIVERY)
  change(files)
  const packed = packPackage(new Map([...files].map(([path, text]) => [path, new TextEncoder().encode(text)])))
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  return packed.archive
}

let t: TestInstallation
let vendors: MadeUpVendors
let studio: MadeUpStudio
let scanner: TestScanner
let server: ReturnType<MadeUpStudio['serve']>
let program: Program
beforeAll(async () => {
  studio = new MadeUpStudio(systemClock)
  server = studio.serve()
  vendors = await startVendors()
  scanner = await testClamd()
  const model = '{ main: { connection: made-up, model: careful-1, prices: { input: "1.00", output: "5.00" } } }'
  const area = (id: string, more = '') => `  ${id}:
    name: ${id}
    timeZone: Europe/Berlin
    forTests: true
    roles: { administrator: { people: [owner@acme.test] }, finance-lead: { people: [lead@acme.test] } }
    content: { places: { input: { iban: hide } } }
${more}`
  t = await createInstallation((text) => `${text.replace('https://studio.example.com', `${server.url}\n  orders: [releases, try]`)}
${area('with-files', `    features: [files]\n    files: { viruses: { clamd: "${scanner.address}" } }\n`)}${area('without')}
models:
  exchangeRates: { EUR: "1.10" }
  connections: { made-up: { kind: openai-compatible, address: "${vendors.address}/v1", key: none } }
  areas:
    with-files: ${model}
    without: ${model}
`, undefined, { off: { without: ['files'] } })
  program = await t.start({ env: t.env })
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)).toBe(0)
  await until('it is connected', () => studio.open === 1)
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await server?.stop()
  await scanner?.close()
  await vendors?.close()
})
afterEach(() => vendors.reset())

type Order = Extract<Parameters<MadeUpStudio['order']>[0], { do: 'try' }>
const order = (more: Partial<Order> = {}, archive = drafted()): string =>
  studio.order({ do: 'try', id: Bun.randomUUIDv7(), link: 1, area: 'with-files', start: { workflow: 'claim' }, input: {}, ...more }, archive)
const kept = (path: StudioLinkFile['path'], name: string, bytes: Uint8Array): StudioLinkFile => {
  const id = crypto.randomUUID()
  studio.handedIn.set(id, bytes)
  return { path, name, kept: { id, bytes: bytes.length, digest: createHash('sha256').update(bytes).digest('hex') } }
}
function stepsOf(id: string): Map<string, TryStep> {
  const steps = new Map<string, TryStep>()
  for (const said of studio.progress.get(id) ?? []) for (const step of TryProgress.parse(said).steps) steps.set(step.key, step)
  return steps
}
const comesTo = (id: string, what: string, holds: () => boolean) =>
  until(what, () => {
    if (holds()) return true
    if (studio.answers.has(id)) throw new Error(`It is over before this: ${what}. ${JSON.stringify(studio.answers.get(id))}`)
    return false
  })
const answered = async (id: string) => {
  await until('the order is answered', () => studio.answers.has(id), 30_000)
  return studio.answers.get(id)![0]!
}
const refusal = async (id: string): Promise<string> => {
  const answer = await answered(id)
  if (!('failed' in answer)) throw new Error(`It ran: ${JSON.stringify(answer)}`)
  expect(answer.failed).toBe('input_refused')
  return answer.message
}
const resultOf = async (id: string): Promise<TryResult> => {
  const answer = await answered(id)
  if ('failed' in answer) throw new Error(JSON.stringify(answer))
  return TryResult.parse(answer.result)
}
const say = async (id: string, what: TrySaid): Promise<string | null> => {
  const number = studio.say(id, what)
  const said = () => (studio.progress.get(id) ?? []).flatMap((one) => one.said).find((one) => one.number === number)
  await until('the Runtime has heard it', () => said() !== undefined)
  return said()!.problem
}
const asks = async (id: string): Promise<string> => {
  await comesTo(id, 'it asks', () => (stepsOf(id).get('letter')?.asks.length ?? 0) > 0)
  return stepsOf(id).get('letter')!.asks[0]!.id
}
const says = (sum: string): VendorPlan => ({ kind: 'text', text: [JSON.stringify({ sum })] })
/** What the model got in its last question. */
const read = () => JSON.stringify(vendors.seen.at(-1)!.body)
const INVOICE: StudioLinkFile = { path: ['invoice'], name: 'invoice 4711.pdf', text: 'Invoice 4711, sum 120.00 euros' }

const BOOKS = `id: books
title: Keeps the books
role: You keep the books of a shop.
instructions: Write the turnover with the tool write-turnover.
model: main
mode: read
tools: []
write_files:
  data:
    - { id: turnover, name: "turnover-\${input.month}", shape: { type: object, properties: { total: { type: string } }, required: [total] } }
input: { type: object, properties: { month: { type: string } }, required: [month] }
output: { type: object, properties: { said: { type: string } }, required: [said] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 4
max_tool_calls: 4
timeout: 1m
`
const MONTH = `id: month
title: Turnover of a month
time_zone: UTC
case: { key: "\${input.month}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { month: { type: string } }, required: [month] }
steps:
  - { id: write, title: Write the books, kind: agent, agent: books, with: { month: "\${input.month}" } }
  - { id: page, title: Page for the shop lead, kind: write-file, name: "Turnover \${input.month}", content: "# {{month}}", as: html, with: { month: "\${input.month}" } }
  - { id: again, title: The same page once more, kind: write-file, name: "Turnover \${input.month}", content: "# The month {{month}}", as: html, with: { month: "\${input.month}" } }
output: { page: "\${steps.again.output.file}" }
deadline: 1d
`

describe('files that it writes', () => {
  test('each step says which ones, those of its agent too, and where they are in the Console. What came in is not among them', async () => {
    vendors.plan({ kind: 'tool', name: 'write-turnover', input: JSON.stringify({ total: '279.60' }) }, { kind: 'text', text: [JSON.stringify({ said: 'It is written.' })] })
    const id = order({ start: { workflow: 'month' }, input: { month: '2026-12' } }, drafted((files) => files.set('agents/books.yaml', BOOKS).set('workflows/month.yaml', MONTH)))
    expect((await resultOf(id)).state).toBe('done')
    const steps = stepsOf(id)
    const written = (key: string) => steps.get(key)!.written
    expect([written('write'), written('page'), written('again')].map((all) => all?.map(({ name }) => name))).toEqual([['turnover-2026-12.json'], ['Turnover 2026-12.html'], ['Turnover 2026-12.html']])
    // the numbers are those under which the Console opens them
    const kept = await program.runtime.store.inArea('with-files', async (tx) => Promise.all([...steps.values()].flatMap((step) => step.written ?? []).map(async ({ run, file, name }) => [(await getRun(tx, run))?.id === run, (await getFile(tx, file))?.name === name])), 'test')
    expect(kept).toEqual([[true, true], [true, true], [true, true]])
    vendors.plan(says('120.00'))
    const other = order({ files: [INVOICE] })
    await asks(other)
    expect([...stepsOf(other).values()].some((step) => step.written !== undefined)).toBe(false)
  }, 60_000)
})

describe('a file that somebody made up', () => {
  test('the agent reads its text as that of a PDF, the person sees its name, and the question takes one too', async () => {
    vendors.plan(says('120.00'), says('5.00'))
    const id = order({ files: [INVOICE, { path: ['photos', 0], name: 'damage.jpg' }], input: { note: 'n' } })
    const ask = await asks(id)
    expect(read()).toContain('Invoice 4711, sum 120.00 euros')
    expect(read()).toContain('damage.jpg')
    const { input, files, state } = stepsOf(id).get('read')!
    expect(state).toBe('done')
    const value = (input as { value: { invoice: string; photos: string[] } }).value
    expect(files).toEqual({ [value.invoice]: 'invoice 4711.pdf', [value.photos[0]!]: 'damage.jpg' })

    expect(await say(id, { do: 'answer', ask, answer: { note: 'x' }, files: [{ path: ['note'], name: 'a.txt', text: 'x' }] })).toBe('"note": The question has no such field for a file.')
    expect(await say(id, { do: 'answer', ask, answer: {}, files: [{ path: ['letter', 0], name: 'a.txt', text: 'x' }] })).toBe('"letter.1" takes no file.')
    expect(await say(id, { do: 'answer', ask, answer: {} })).toContain('"letter": This needs an answer.')
    expect(await say(id, { do: 'answer', ask, answer: {}, files: [{ path: ['letter'], name: 'letter.docx', text: 'Five euros were wrong.' }] })).toBeNull()
    expect(await resultOf(id)).toMatchObject({ state: 'done', output: { value: { first: '120.00', second: '5.00' } } })
    expect(read()).toContain('Five euros were wrong.')
    expect(Object.values(stepsOf(id).get('again')!.files!)).toEqual(['letter.docx'])
  }, 60_000)

  test('its file belongs to the case of the try, and goes with it', async () => {
    vendors.plan(says('120.00'))
    const id = order({ files: [INVOICE], input: {} })
    await asks(id)
    const { store } = program.runtime
    const run = (await store.inArea('with-files', (tx) => getRun(tx, id)))!
    expect(await store.inArea('with-files', (tx) => listGivenFilesOfCase(tx, run.caseId))).toMatchObject([{ name: 'invoice 4711.pdf', type: 'application/pdf', state: 'ready', told: 'text', field: 'invoice', runId: id, givenBy: { kind: 'api', id: 'studio' } }])
    // whoever may see the values of the runs here gets the text, under a name that says that it is one
    const [{ id: file } = { id: '' }] = await store.inArea('with-files', (tx) => listGivenFilesOfCase(tx, run.caseId))
    const auditor = await addPerson(program, 'Ada', { 'with-files': ['auditor'] })
    const got = await fetch(`${program.url}/api/v1/areas/with-files/files/${file}/content`, { headers: auditor.headers })
    expect([got.status, got.headers.get('content-disposition'), await got.text()]).toEqual([200, expect.stringContaining('invoice 4711.pdf.txt'), INVOICE.text!])
    const other = await addPerson(program, 'Olga', { without: ['auditor'] })
    expect((await fetch(`${program.url}/api/v1/areas/with-files/files/${file}/content`, { headers: other.headers })).status).toBe(404)
    studio.stopOrder(id)
    await until('it is over', async () => (await store.inArea('with-files', (tx) => getRun(tx, id)))!.endedAt !== null)
  }, 60_000)
})

describe('a file that somebody handed in to Studio', () => {
  test('its bytes come from there once, and are looked at as every file: the agent reads the true PDF', async () => {
    vendors.plan(says('77.00'))
    const looked = scanner.seen.length
    const bytes = pdfFile([{ lines: ['Invoice 9, sum 77.00 euros'] }])
    const id = order({ files: [kept(['invoice'], 'real.pdf', bytes)], input: {} })
    const ask = await asks(id)
    expect(read()).toContain('Invoice 9, sum 77.00 euros')
    expect(Buffer.from(scanner.seen.at(-1)!).equals(Buffer.from(bytes))).toBe(true)
    expect(scanner.seen.length).toBe(looked + 1)

    vendors.plan(says('8.00'))
    expect(await say(id, { do: 'answer', ask, answer: {}, files: [kept(['letter'], 'letter.pdf', pdfFile([{ lines: ['Eight euros'] }]))] })).toBeNull()
    expect(await resultOf(id)).toMatchObject({ state: 'done', output: { value: { second: '8.00' } } })
    expect(read()).toContain('Eight euros')
  }, 60_000)

  test('what is wrong with it is said, and no run begins', async () => {
    const pdf = pdfFile([{ lines: ['x'] }])
    const virus = new TextEncoder().encode(`%PDF-1.7\n${TEST_VIRUS}`)
    expect(await refusal(order({ files: [kept(['invoice'], 'a.pdf', virus)] }))).toContain('"invoice": The program that looks for viruses found')
    expect(await refusal(order({ files: [kept(['invoice'], 'a.pdf', new TextEncoder().encode('only text'))] }))).toContain('"invoice": By its content, this file is "text/plain"')
    expect(await refusal(order({ files: [kept(['invoice'], 'a.pdf', pdfFile([{ lines: Array.from({ length: 2_000 }, (_, line) => `line ${line} of a long invoice`) }]))] }))).toContain('"invoice": This file is larger than 20000 bytes.')
    const gone = kept(['invoice'], 'gone.pdf', pdf)
    studio.handedIn.delete(gone.kept!.id)
    expect(await refusal(order({ files: [gone] }))).toBe('"invoice": Studio does not have the file "gone.pdf" any more. Choose it again.')
    const other = kept(['invoice'], 'a.pdf', pdf)
    studio.handedIn.set(other.kept!.id, pdfFile([{ lines: ['y'] }]))
    expect(await refusal(order({ files: [other] }))).toContain('its digest is another one')
    expect(vendors.seen).toEqual([])
  }, 60_000)
})

describe('an event that the person tells', () => {
  const waitsFor = async (more: object = {}): Promise<string> => {
    const id = order({ start: { workflow: 'delivery' }, input: { order: 'O-1' }, files: undefined, ...more })
    await comesTo(id, 'it waits', () => stepsOf(id).get('slip')?.waits != null)
    return id
  }
  const slip = (more: object = {}): TrySaid => ({ do: 'go_on', step: 'slip', brings: { pieces: 2 }, files: [{ path: ['slip'], name: 'slip.pdf', text: 'Two lamps came' }], ...more })

  test('brings a file: a made-up one, and one that was handed in', async () => {
    for (const files of [undefined, [kept(['slip'], 'slip.pdf', pdfFile([{ lines: ['Two lamps came'] }]))]]) {
      vendors.plan(says('2'))
      const id = await waitsFor()
      expect(await say(id, slip(files && { files }))).toBeNull()
      expect(await resultOf(id)).toMatchObject({ state: 'done', output: { value: { first: '2' } } })
      expect(read()).toContain('Two lamps came')
      const step = stepsOf(id).get('slip')!
      expect(Object.values(step.files ?? {})).toEqual(['slip.pdf'])
    }
  }, 60_000)

  test('one of another kind, one that is missing, and an area that takes none: a sentence, and the try still waits', async () => {
    const id = await waitsFor()
    expect(await say(id, slip({ files: [{ path: ['slip'], name: 'slip.jpg' }] }))).toContain('"slip": By its')
    expect(await say(id, slip({ files: [] }))).toContain('The event does not bring what the step takes from it')
    expect(await say(id, slip({ files: [{ path: ['pieces'], name: 'slip.pdf' }] }))).toBe('"pieces" takes no file.')
    expect(stepsOf(id).get('slip')!.waits).toMatchObject({ for: 'event' })
    studio.stopOrder(id)
    const without = await waitsFor({ area: 'without' })
    expect(await say(without, slip())).toBe('The settings of this area do not take files yet.')
    studio.stopOrder(without)
  }, 60_000)
})

describe('an order that does not fit', () => {
  test('a file where none goes, one that is missing, two at one place, and a number of a file of somebody else', async () => {
    expect(await refusal(order({ files: [{ path: ['note'], name: 'a.txt', text: 'x' }] }))).toBe('"note" takes no file.')
    expect(await refusal(order({ files: [INVOICE, { path: ['__proto__', 'x'], name: 'a.txt' }] }))).toBe('"__proto__.x" takes no file.')
    expect(await refusal(order({ files: [INVOICE, INVOICE] }))).toBe('"invoice" takes no file.')
    expect(await refusal(order({ files: [] }))).toContain('The field "invoice" is missing.')
    expect(await refusal(order({ files: [{ ...INVOICE, name: 'invoice.txt' }] }))).toContain('"invoice": By its content, this file is "text/plain"')
    expect(await refusal(order({ files: [INVOICE, ...[0, 1, 2, 3].map((n): StudioLinkFile => ({ path: ['photos', n], name: 'a.jpg' }))] }))).toContain('At most 3 are possible.')
  }, 60_000)

  test('an area that takes no files says so, before Studio is asked for one, and Studio knows it before', async () => {
    const seen = studio.seen.length
    expect(await refusal(order({ area: 'without', files: [kept(['invoice'], 'a.pdf', pdfFile([{ lines: ['x'] }]))] }))).toBe('The input has a file, and the settings of the area "without" do not take files yet.')
    expect(studio.seen.slice(seen).some(({ url }) => url.includes('/files/'))).toBe(false)
    expect(studio.asked.at(-1)!.areas.filter(({ isTest }) => isTest).map(({ id, files }) => [id, files])).toEqual([['with-files', true], ['without', false]])
    expect(studio.asked.at(-1)!.areas.find(({ isTest }) => !isTest)!.files).toBeUndefined()
  }, 60_000)

  test('words in the field of a file go to the agent as they are, as before, in both areas', async () => {
    for (const area of ['with-files', 'without']) {
      vendors.plan(says('1.00'))
      const id = order({ area, input: { invoice: 'Invoice 12 in words' } })
      await asks(id)
      expect(read()).toContain('Invoice 12 in words')
      studio.stopOrder(id)
    }
  }, 60_000)
})

describe('one try after another', () => {
  test('a try that goes on from a step reads the files of the first one, and the step can get another file', async () => {
    vendors.plan(says('120.00'))
    const first = order({ files: [INVOICE], input: {} })
    await asks(first)
    vendors.plan(says('5.00'))
    expect(await say(first, { do: 'answer', ask: await asks(first), answer: {}, files: [{ path: ['letter'], name: 'letter.txt', text: 'The first letter' }] })).toBeNull()
    await resultOf(first)

    // the step before is taken over, and what it gave names a file of the first try
    vendors.plan(says('6.00'))
    const second = order({ files: [INVOICE], from: { order: first, step: 'again' } })
    expect(await resultOf(second)).toMatchObject({ state: 'done', output: { value: { second: '6.00' } } })
    expect(read()).toContain('The first letter')

    vendors.plan(says('7.00'))
    const third = order({ files: [INVOICE], from: { order: second, step: 'again', files: [{ path: ['invoice'], name: 'other.txt', text: 'Another letter' }] } })
    expect(await resultOf(third)).toMatchObject({ state: 'done', output: { value: { second: '7.00' } } })
    expect(read()).toContain('Another letter')
    expect(read()).not.toContain('The first letter')

    vendors.plan(says('8.00'))
    const fourth = order({ files: [INVOICE], from: { order: third, step: 'read' } })
    await asks(fourth)
    expect(read()).toContain('Invoice 4711')
    studio.stopOrder(fourth)
  }, 60_000)

  test('another program goes on with the try after a stop: with the same file, which is brought in once', async () => {
    vendors.plan(says('77.00'))
    const id = order({ files: [kept(['invoice'], 'real.pdf', pdfFile([{ lines: ['Invoice 9, sum 77.00 euros'] }]))], input: {} })
    const ask = await asks(id)
    const fetched = () => studio.seen.filter(({ url }) => url.includes(`/orders/${id}/files/`)).length
    expect(fetched()).toBe(1)
    expect(await program.stop()).toEqual([])
    program = await t.start({ env: t.env })
    studio.endLeases()
    vendors.plan(says('5.00'))
    expect(await say(id, { do: 'answer', ask, answer: {}, files: [{ path: ['letter'], name: 'letter.txt', text: 'Five euros' }] })).toBeNull()
    expect(await resultOf(id)).toMatchObject({ state: 'done', output: { value: { first: '77.00', second: '5.00' } } })
    expect(fetched()).toBe(1)
    const { store } = program.runtime
    const caseId = (await store.inArea('with-files', (tx) => getRun(tx, id)))!.caseId
    expect((await store.inArea('with-files', (tx) => listGivenFilesOfCase(tx, caseId))).map(({ name }) => name)).toEqual(['real.pdf'])
  }, 60_000)

  test('an agent alone gets a file too', async () => {
    vendors.plan(says('120.00'))
    const id = order({ start: { agent: 'claim-reader' }, files: [INVOICE], input: {} })
    expect(await resultOf(id)).toMatchObject({ state: 'done', output: { value: { answer: { sum: '120.00' } } } })
    expect(read()).toContain('Invoice 4711')
  }, 60_000)
})
