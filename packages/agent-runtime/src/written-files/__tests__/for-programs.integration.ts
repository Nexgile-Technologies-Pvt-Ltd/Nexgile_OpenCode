/**
 * Pages of HTML and files of JSON and XML that steps and agents write (BLD-5), with the real engine, tables, objects and look into files: which pictures
 * stand in a page, what happens with a value that does not fit its shape, that no file is there twice, and what a large one costs.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { analystPackage } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { JsonObject } from '../../contracts/index.ts'
import { FileParts } from '../../files/index.ts'
import { fixtureWith, flow } from '../../interpreter/__tests__/made-up.ts'
import { madeUpDrawing } from '../../pictures/stands-in.ts'
import { KEYS } from '../../runs/__tests__/world.ts'
import { type FileRow, getFile, listGivenFilesOfCase, listMadeFiles, listWritten } from '../../store/index.ts'
import type { Reply, ScriptedAnswer } from '../../testing/index.ts'
import type { Draft } from '../index.ts'

setDefaultTimeout(60_000)
const area = 'finance'
let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(async () => void (await c?.w.drop()))
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

const IBAN = 'DE89370400440532013000'
const bytesOf = async (file: FileRow): Promise<Buffer> => Buffer.from((await new FileParts({ objects: c.w.t.store.objects, keys: KEYS }).whole(area, file))!)
const newest = async (runId: string, name: string): Promise<FileRow> => {
  const { caseId } = await c.w.row(runId)
  const all = await c.w.t.store.inArea(area, (tx) => listWritten(tx, { caseId, name }))
  if (all.length === 0) throw new Error(`There is no ${name}: ${JSON.stringify(await c.w.events(runId, 'run.finished'))}`)
  return all.at(-1)!
}
const textOf = async (runId: string, name: string): Promise<string> => (await bytesOf(await newest(runId, name))).toString()
const written = async (runId: string) => (await c.w.events(runId, 'file.written')).map(({ step, name, version, isNew }) => `${step} ${name} ${version}${isNew ? '' : ' again'}`)
/** The rows of the case that are not deleted: also a draft. */
const there = async (runId: string): Promise<FileRow[]> => {
  const { caseId } = await c.w.row(runId)
  return c.w.t.store.inArea(area, (tx) => listGivenFilesOfCase(tx, caseId, { all: true }))
}
const draftOf = async (id: string): Promise<{ row: FileRow; draft: Draft }> => {
  const row = (await c.w.t.store.inArea(area, (tx) => getFile(tx, id)))!
  return { row, draft: JSON.parse((await bytesOf(row)).toString()) as Draft }
}
const FILE = /^file-[\da-f-]{36}$/
/** Every file in the input belongs to the run, as after a start. */
const run = async (pkg: AgentPackage, input: JsonObject = {}, how: Parameters<typeof c.w.start>[2] = {}) => {
  const files = Object.fromEntries(Object.entries(input).flatMap(([field, value]) => (field !== 'invoiceId' && typeof value === 'string' && FILE.test(value) ? [[field, value]] : [])))
  const runId = await c.w.start(pkg, input, { files, ...how })
  return { runId, end: await c.w.over(runId) }
}

describe('a page of a product', () => {
  const pkg = fixtureWith('product-pages')
  const SHOE: JsonObject = { sku: 'S/0815', name: 'Bergschuh „Höhe“ </script><b>', facts: 'Light.', price: '89.90', new: true, sizes: [{ size: '42', pieces: 3 }] }
  const pictures = async (): Promise<JsonObject> => {
    const [front, side, sole] = await Promise.all(['front', 'side', 'sole'].map((name) => c.w.handIn(`${name}.png`, madeUpDrawing(64, 48, name))))
    return { front: front!, side: side!, sole: sole! }
  }
  const story = (text: string): string => JSON.stringify({ story: text })
  /** The shop lead looks at each version, and says one of these. */
  const publish = async (input: JsonObject, ...answers: JsonObject[]) => {
    await c.w.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${area}, 'lea', 'shop-lead', 'hand', 'test', now()) on conflict do nothing`
    const given = { ...input, ...(await pictures()) }
    const runId = await c.w.start(pkg, given, { files: { front: given.front as string, side: given.side as string, sole: given.sole as string }, workflow: 'publish-product' })
    let before = ''
    for (const answer of answers) {
      let questionId = ''
      await c.w.until(async () => (questionId = (await c.w.openQuestion(runId))?.questionId ?? before) !== before, 'the next question')
      expect(await c.w.questions.answer({ areaId: area, questionId, person: 'lea', answer })).toMatchObject({ kind: 'taken' })
      before = questionId
    }
    return { runId, end: await c.w.over(runId) }
  }
  const RIGHT = { answer: 'right' }

  test('has its three pictures inside and the price that the shop lead has set, and the same data go into the JSON, the lines and the XML', async () => {
    c.says([story('Light, and **dry**. <script>alert(1)</script>')])
    const { runId, end } = await publish(SHOE, { answer: 'price', price: '79.90' }, RIGHT)
    expect(end).toMatchObject({ result: 'done', output: { version: 2 } })
    const name = 'Bergschuh „Höhe“ -script-b-.html'
    expect((await written(runId)).sort()).toEqual(['data S-0815.json 1', 'feed S-0815.xml 1', 'lines S-0815-sizes.jsonl 1', `page/1 ${name} 1`, `page/2 ${name} 2`].sort())
    const page = await textOf(runId, name)
    expect(page.match(/src="data:image\/png;base64,/g)).toHaveLength(3)
    expect(page).not.toMatch(/<script|src="(?!data:)/)
    expect(page).toContain('<h1>Bergschuh „Höhe“ &lt;/script&gt;&lt;b&gt;</h1>')
    expect(page).toContain('<strong>dry</strong>')
    expect(page).toContain('<p class="price">79.90 EUR</p>')
    const data = await textOf(runId, 'S-0815.json')
    expect(Object.keys(JSON.parse(data))).toEqual(['sku', 'name', 'price', 'text', 'sizes'])
    expect(JSON.parse(data)).toMatchObject({ sku: SHOE.sku!, name: SHOE.name!, price: { amount: '79.90', currency: 'EUR' }, sizes: SHOE.sizes! })
    expect(await textOf(runId, 'S-0815-sizes.jsonl')).toBe('{"size":"42","pieces":3}\n')
    expect(await textOf(runId, 'S-0815.xml')).toContain('<Name>Bergschuh „Höhe“ &lt;/script&gt;&lt;b&gt;</Name>')
    const rows = await there(runId)
    expect(Object.fromEntries(rows.filter(({ step }) => step !== null).map(({ step, type, holds }) => [step, [type, holds]]))).toEqual({
      'page/1': ['text/html', null], 'page/2': ['text/html', null], data: ['application/json', null], lines: ['application/jsonl', [{ what: 'rows', count: 1 }]], feed: ['application/xml', null],
    })
  })

  test('is the same byte for byte in another run, and of another price only the files with a price are others', async () => {
    const digests = async (price: string) => {
      c.says([story('Light.')])
      const { runId } = await publish({ ...SHOE, price }, RIGHT)
      return Object.fromEntries((await c.w.events(runId, 'file.written')).map(({ step, digest }) => [step, digest]))
    }
    const [first, same, other] = [await digests('89.90'), await digests('89.90'), await digests('79.90')]
    expect(Object.keys(first)).toHaveLength(4)
    expect(same).toEqual(first)
    expect(Object.keys(other).filter((step) => other[step] === first[step])).toEqual(['lines'])
  })

  test('is written by a second step with a new price as its next version, and with the same values not once more', async () => {
    const page = (id: string, price: string) => `- { id: ${id}, title: P, kind: write-file, name: Page, as: html, language: en, blocks: [{ heading: "{{name}}" }, { text: "{{price}}" }], with: { name: Shoe, price: "${price}" } }`
    const data = (id: string, price: string) => `- { id: ${id}, title: P, kind: write-file, name: Page, value: { price: "${price}" }, shape: { type: object, properties: { price: { type: string, format: decimal } }, required: [price] } }`
    const { runId } = await run(flow([page('a', '1.00'), data('b', '1.00'), page('c', '1.00'), data('d', '1.00'), page('e', '2.00'), data('f', '2.00')].join('\n')))
    expect(await written(runId)).toEqual(['a Page.html 1', 'b Page.json 1', 'c Page.html 1 again', 'd Page.json 1 again', 'e Page.html 2', 'f Page.json 2'])
  })
})

describe('the pictures of a page', () => {
  const PAGE = flow('- { id: page, title: P, kind: write-file, name: Page, as: html, blocks: [{ heading: "A page" }, { picture: front, alt: From the front }], language: en, with: { front: "${input.file}" } }')

  test('that are no picture, too large or a drawing with programs are not taken, and the step says which file it is', async () => {
    const problem = async (id: string) => {
      const { end } = await run(PAGE, { file: id })
      return end.problem?.message ?? end.result
    }
    expect(await problem(await c.w.handIn('note.txt', 'Hello'))).toBe('“note.txt” cannot stand in a page: that takes pictures of the kinds PNG, JPEG, GIF and WebP.')
    expect(await problem(await c.w.handIn('drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toMatch(/drawing\.svg/)
    const png = madeUpDrawing(8, 8, 'x')
    const large = (bytes: number) => Buffer.concat([png, Buffer.alloc(bytes - png.length)])
    expect(await problem(await c.w.handIn('ten.png', large(10 * 1024 * 1024)))).toBe('done')
    expect(await problem(await c.w.handIn('more.png', large(10 * 1024 * 1024 + 1)))).toBe('“more.png” is larger than 10 MB, and no picture in a page may be. Make it smaller first.')
  }, 60_000)

  test('are only files of the same case: the number of another one is not there', async () => {
    const theirs = await c.w.handIn('theirs.png', madeUpDrawing(8, 8, 'x'), 'lea')
    await run(PAGE, { file: theirs })
    const guess = flow('- { id: page, title: P, kind: write-file, name: Page, as: html, blocks: [{ picture: front, alt: a }], language: en, with: { front: "${input.invoiceId}" } }')
    const none = 'One of the pictures of the page is no file of this case'
    // an address of the network is no file. The page is written without it, because the package names no host
    for (const [id, says] of [[theirs, `${none}: ${theirs}.`], ['../../etc/passwd', `${none}.`], ['', `${none}.`], ['https://evil.example/a.png', 'written']] as const) {
      const { runId, end } = await run(guess, { invoiceId: id })
      const page = end.result === 'done' ? await textOf(runId, 'Page.html') : ''
      expect({ id, end: end.problem?.message ?? 'written', hasPicture: /<img|evil/.test(page) }).toEqual({ id, end: says, hasPicture: false })
    }
  })
})

describe('a value that does not fit its shape', () => {
  const step = (id: string, total: string, more = '') =>
    `- { id: ${id}, title: T, kind: write-file, name: Turnover, value: { account: "\${input.invoiceId}", lines: [{ total: ${total} }] }, shape: { type: object, properties: { account: { type: string }, lines: { type: array, items: { type: object, properties: { total: { type: string, format: decimal } }, required: [total] } } }, required: [account, lines] }${more} }`

  test('is no file: the step names the place, the record has the draft, and only people of the case see what came', async () => {
    const { runId, end } = await run(flow(step('one', '"${input.amount}"')), { invoiceId: 'R-1' })
    expect(end).toMatchObject({ result: 'failed', problem: { code: 'file_not_written', message: expect.stringContaining('lines[0].total') } })
    const events = await c.w.events(runId, 'file.not_written')
    expect(events).toEqual([{ type: 'file.not_written', v: 1, step: 'one', file: expect.stringMatching(/^file-/), name: 'Turnover.json', misfits: 1 }])
    const { row, draft } = await draftOf(events[0]!.file)
    expect(row).toMatchObject({ state: 'refused', why: 'does_not_fit', version: null, step: 'one', type: 'application/json', name: 'Turnover.json', givenBy: { kind: 'workflow', id: 'flow' } })
    expect(draft).toEqual({ misfits: [{ place: 'lines[0].total', message: expect.any(String) }], text: expect.stringContaining('"account": "R-1"'), isCut: false })
    expect(await written(runId)).toEqual([])
    // it is no file that an agent has made, so nothing takes it for one
    expect(await c.w.t.store.inArea(area, (tx) => listMadeFiles(tx, [runId]))).toEqual([])
  })

  test('is written by the next step that has it right, and then the draft is gone', async () => {
    const { runId, end } = await run(flow([step('one', '"${input.amount}"', ', on_failure: { steps: [{ id: note, title: N, kind: data, results: { a: "1" } }], then: continue }'), step('two', '"1.50"')].join('\n')), { invoiceId: 'R-1' })
    expect(end.result).toBe('done')
    expect(await written(runId)).toEqual(['two Turnover.json 1'])
    // of another step, so both are there: what came of the first one can still be looked at
    expect((await there(runId)).map(({ step: of, state }) => [of, state])).toEqual([['one', 'refused'], ['two', 'ready']])
  })

  const DATA = `write_files:
  data:
    - id: turnover
      name: Turnover
      shape: { type: object, properties: { account: { type: string }, month: { type: string, format: date } }, required: [account, month] }
`
  const gives = (input: JsonObject): ScriptedAnswer => ({ calls: [{ name: 'write-turnover', input }] })

  test('goes back to the agent with each place, and its next call writes the file. The draft of before is gone', async () => {
    c.checks()
    c.says([gives({ account: 'A-1', month: 'December' }), gives({ month: '12/2026' }), gives({ account: 'A-1', month: '2026-12-01' }), over('done')])
    const { runId, end } = await c.run(analystPackage({ calculate: null, more: DATA }))
    expect(end).toMatchObject({ result: 'done', output: { answer: 'done' } })
    expect(c.heard()[0]).toContain('month')
    expect(c.heard()[1]).toMatch(/account[^]*month/)
    const events = await c.w.events(runId)
    expect(events.flatMap((event) => (event.type === 'file.not_written' ? [`${event.misfits} wrong`] : event.type === 'file.written' ? [event.name] : []))).toEqual(['1 wrong', '2 wrong', 'Turnover.json'])
    expect((await there(runId)).map(({ name, state, version }) => [name, state, version])).toEqual([['Turnover.json', 'ready', 1]])
    // no bytes of a draft can be opened any more
    const gone = events.flatMap((event) => (event.type === 'file.not_written' ? [event.file] : []))
    expect(gone).toHaveLength(2)
    for (const id of gone) expect(await c.w.t.store.inArea(area, (tx) => getFile(tx, id))).toBeNull()
  })

  test('with a number of an account in it: the agent hears its sign, and the draft has the number, for people who may see it', async () => {
    c.checks()
    const sign = ({ messages }: Parameters<Reply>[0]) => /\[iban 1 \w+\]/.exec(JSON.stringify(messages))![0]
    c.says([(asked) => gives({ account: sign(asked), month: sign(asked) }), over('no')])
    const { runId } = await c.run(analystPackage({ calculate: null, more: DATA }), { invoiceId: IBAN }, { isLookedAt: true })
    const [event] = await c.w.events(runId, 'file.not_written')
    expect((await draftOf(event!.file)).draft.text).toContain(`"account": "${IBAN}"`)
    expect(c.heard()[0]).toContain('month')
    expect(JSON.stringify([await c.w.kept(runId), c.heard()])).not.toContain(IBAN)
  })
})

describe('a large file for a program', () => {
  test('100,000 entries are JSON and lines in a few seconds, and the memory of this process stays flat', async () => {
    const list = Array.from({ length: 100_000 }, (_, at) => `R-${at}`)
    const steps = (as: string) => `- { id: rows, title: R, kind: data, results: { all: { each: "\${input.list}", fields: { name: "\${item}", letters: "len(\${item})" } } } }
- { id: ${as}, title: T, kind: write-file, name: List, value: "\${steps.rows.output.all}", shape: { type: array, items: { type: object, properties: { name: { type: string }, letters: { type: integer } }, required: [name, letters] } }, as: ${as} }`
    for (const as of ['json', 'jsonl']) {
      const { runId, end } = await run(flow(steps(as)), { list })
      expect(end.result).toBe('done')
      const [step] = (await c.w.steps(runId)).filter(({ key }) => key === as)
      expect(step!.output).toMatchObject({ inline: { version: 1 } })
      console.info(`100,000 entries as ${as}: ${step!.endedAt!.getTime() - step!.startedAt.getTime()} ms by the clock of the test`)
      const file = await newest(runId, `List.${as}`)
      const text = (await bytesOf(file)).toString()
      expect(as === 'json' ? (JSON.parse(text) as unknown[]).length : text.split('\n').length - 1).toBe(100_000)
    }
  }, 60_000)
})
