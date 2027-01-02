/** The file maker's own parts (SGN-3): its process, where comments go in the accepted text, and the tables of design blocks. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readMark } from '@nexgile/agent-spec/ai-mark'
import { documentTree, parseSpecMarkdown, type TreeBlock } from '@nexgile/spec-editor'
import type { DesignBlock } from '@nexgile/spec-model/design-blocks'
import type { DocFileJob } from '../content.ts'
import { designRows } from '../design-rows.ts'
import { DiagramDrawer, DIAGRAM_LIMITS } from '../diagrams.ts'
import { NO_PLACE, placesOf } from '../items.ts'
import { acceptedComments, withRemarks } from '../maker.ts'
import { inMakerFolder, MakerFailed, runMaker } from '../run-maker.ts'
import { addedByWindows } from '../../__tests__/windows-environment.ts'
import { fileWords, translator } from '../../specs/doc-files/words.ts'
import { pdfFile } from './pdf-files.ts'
import { wordFile } from './word-files.ts'
import { WordEditor } from './word-editor.ts'
import { readReturned } from '../word-returned.ts'

const scripts = await mkdtemp(join(tmpdir(), 'maker-test-'))
afterAll(() => rm(scripts, { recursive: true, force: true }))

/** A maker that runs the given code instead. */
async function standIn(code: string) {
  const file = join(scripts, `${Bun.randomUUIDv7()}.ts`)
  await Bun.write(file, code)
  return [process.execPath, file]
}

const failure = (run: Promise<unknown>) =>
  run.then(
    () => 'made',
    (err: unknown) => (err instanceof MakerFailed ? err.reason : err),
  )

const job = (template: string | null = null): DocFileJob => ({
  format: 'docx',
  head: { title: 'T', subtitles: [], version: 'Version 1', state: '', project: 'P', date: '', label: null, language: 'en-US', words: fileWords(translator()), appendices: [] },
  items: [{ id: 'd0', group: null, title: 'T', kind: 'design', revision: 1, line: null, file: 'd0.json' }],
  template,
})

describe('the process', () => {
  test('makes the file of a folder', () =>
    inMakerFolder(async (folder) => {
      await Bun.write(join(folder, 'job.json'), JSON.stringify(job()))
      await Bun.write(join(folder, 'd0.json'), JSON.stringify({ text: { markdown: '# Hello\n\nworld' }, changes: null, comments: [], pictures: {}, links: {}, videos: [] }))
      expect(await runMaker<unknown>(folder, 'make')).toEqual({ ok: { headings: 1, comments: 0 } })
      expect(wordFile(await Bun.file(join(folder, 'out')).bytes()).text).toContain('world')
    }))

  test('makes a PDF of the same folder, and says when it has no font for the letters', () =>
    inMakerFolder(async (folder) => {
      await Bun.write(join(folder, 'job.json'), JSON.stringify({ ...job(), format: 'pdf' }))
      const write = (markdown: string) => Bun.write(join(folder, 'd0.json'), JSON.stringify({ text: { markdown }, changes: null, comments: [], pictures: {}, links: {}, videos: [] }))
      await write('# Hello\n\nworld')
      expect(await runMaker<unknown>(folder, 'make')).toEqual({ ok: { headings: 1, comments: 0 } })
      expect((await pdfFile(await Bun.file(join(folder, 'out')).bytes())).text).toContain('world')
      await write('# Hello\n\nสวัสดี')
      expect(await runMaker<unknown>(folder, 'make')).toEqual({ refused: 'no_font' })
    }))

  test('a file with words of an agent says so in its properties, which change nothing of what a person reads; any other says nothing', () =>
    inMakerFolder(async (folder) => {
      await Bun.write(join(folder, 'd0.json'), JSON.stringify({ text: { markdown: '# Hello\n\nworld' }, changes: null, comments: [], pictures: {}, links: {}, videos: [] }))
      for (const format of ['docx', 'pdf'] as const) {
        const texts: unknown[] = []
        for (const hasAiWords of [false, true]) {
          await Bun.write(join(folder, 'job.json'), JSON.stringify({ ...job(), format, head: { ...job().head, ...(hasAiWords && { hasAiWords }) } }))
          expect(await runMaker<unknown>(folder, 'make')).toEqual({ ok: { headings: 1, comments: 0 } })
          const bytes = await Bun.file(join(folder, 'out')).bytes()
          expect([format, readMark(bytes)]).toEqual([format, hasAiWords ? { share: 'part', file: null } : null])
          texts.push(format === 'pdf' ? (await pdfFile(bytes)).text : wordFile(bytes).text)
        }
        expect(texts[1]).toEqual(texts[0])
      }
    }))

  test('takes the first of the shorter files that is one page, and the last where none is', () =>
    inMakerFolder(async (folder) => {
      const head = { ...job().head, hasContents: false as const }
      const write = (file: string, lines: number, word: string) =>
        Bun.write(join(folder, file), JSON.stringify({ text: { markdown: Array.from({ length: lines }, (_, i) => `${word} ${i}`).join('\n\n') }, changes: null, comments: [], pictures: {}, links: {}, videos: [] }))
      await Promise.all([write('d0.json', 200, 'everything'), write('s1.json', 100, 'most'), write('s2.json', 9, 'some'), write('s3.json', 3, 'little')])
      const made = async (...shorter: string[]) => {
        await Bun.write(join(folder, 'job.json'), JSON.stringify({ ...job(), format: 'pdf', head, shorter } satisfies DocFileJob))
        expect(await runMaker<unknown>(folder, 'make')).toHaveProperty('ok')
        const { text, pages } = await pdfFile(await Bun.file(join(folder, 'out')).bytes())
        return [pages.length === 1, ['everything', 'most', 'some', 'little'].filter((word) => text.includes(word))]
      }
      expect(await made('s1.json', 's2.json', 's3.json')).toEqual([true, ['some']])
      expect(await made('s1.json')).toEqual([false, ['most']])
    }))

  test('knows no secret of the service: only PATH and its folder', () =>
    inMakerFolder(async (folder) => {
      process.env.MAKER_TEST_SECRET = 'secret'
      try {
        const command = await standIn(`console.log(JSON.stringify({ ok: { env: Object.keys(process.env).sort(), tmp: process.env.TMPDIR, args: process.argv.slice(2) } }))`)
        const answer = await runMaker<{ env: string[]; tmp: string; args: string[] }>(folder, 'template', { command })
        if ('ok' in answer) answer.ok.env = answer.ok.env.filter((name) => !addedByWindows(name))
        expect(answer).toEqual({ ok: { env: ['PATH', 'TMPDIR'], tmp: folder, args: [folder, 'template'] } })
      } finally {
        delete process.env.MAKER_TEST_SECRET
      }
    }))

  test('ends at its time, at its memory, and when the job is stopped', () =>
    inMakerFolder(async (folder) => {
      const forever = await standIn('setInterval(() => {}, 1000)')
      const started = performance.now()
      expect(await failure(runMaker(folder, 'make', { command: forever, timeoutMs: 300 }))).toBe('timeout')
      expect(await failure(runMaker(folder, 'make', { command: forever, signal: AbortSignal.timeout(200) }))).toBe('timeout')
      expect(await failure(runMaker(folder, 'make', { command: forever, signal: AbortSignal.abort() }))).toBe('timeout')
      expect(performance.now() - started).toBeLessThan(5_000)
      if (process.platform !== 'linux') return
      const hungry = await standIn('const kept = []; setInterval(() => kept.push(new Uint8Array(40e6).fill(1)), 20)')
      expect(await failure(runMaker(folder, 'make', { command: hungry, maxRssMb: 300, timeoutMs: 20_000 }))).toBe('too_large')
    }))

  test('a crash, an exit code and an answer that is none are failures without the words of the document', () =>
    inMakerFolder(async (folder) => {
      for (const code of ['throw new Error("quotes the plan")', 'process.exit(3)', 'console.log("hello")', 'console.log("[]")', 'console.error("x".repeat(5e6)); process.exit(1)']) {
        const run = runMaker(folder, 'make', { command: await standIn(code) })
        expect(await failure(run)).toBe('failed')
        await run.catch((err: Error) => expect(err.message).not.toContain('plan'))
      }
      // the same of the real one, for a folder without a job
      expect(await failure(runMaker(folder, 'make'))).toBe('failed')
    }))

  test('its folder goes away whatever happens', async () => {
    let was = ''
    await expect(
      inMakerFolder(async (folder) => {
        was = folder
        await Bun.write(join(folder, 'in'), 'x')
        throw new Error('stopped')
      }),
    ).rejects.toThrow('stopped')
    expect(await readdir(was).catch(() => null)).toBeNull()
  })
})

test('a comment stays on its words when the insertions before them are left out', () => {
  const insertion = { type: 'suggestionInsert', attrs: { suggestionId: 's1' } }
  const blocks = documentTree({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Pay ' }, { type: 'text', text: 'right ', marks: [insertion] }, { type: 'text', text: 'now' }] }] })
  const on = (from: number | null, to: number | null, place: number | null = 0) => ({ place, from, to, entries: [] })
  expect(acceptedComments(blocks, [on(10, 13), on(0, 3), on(4, 9), on(null, null), on(null, null, null), on(1, 2, 7)])).toEqual([on(4, 7), on(0, 3), on(4, 4), on(null, null), on(null, null, null), on(1, 2, 7)])
  expect(acceptedComments(blocks, [])).toEqual([])
})

test('a design block shows what it says, in rows, and nothing for what it does not say', () => {
  const words = fileWords(translator())
  const integration = {
    kind: 'integration',
    name: 'Bank',
    purpose: 'Pays out',
    owner: null,
    contact: null,
    contract: null,
    signIn: 'OAuth',
    testSystem: null,
    testData: null,
    limits: '10 a second',
    personalData: null,
    whenSlow: null,
    whenWrong: null,
    whenDown: 'Wait',
    costs: null,
    contractEnd: null,
    found: [{ date: '2026-12-01', note: 'Answers 500 on Sundays' }],
  } as unknown as DesignBlock
  const { head, rows } = designRows(integration, words)
  expect(head).toEqual([words.integrationName, 'Bank'])
  expect(rows).toEqual([
    [words.integration.purpose, 'Pays out'],
    [words.integration.signIn, 'OAuth'],
    [words.integration.limits, '10 a second'],
    [words.integration.whenDown, 'Wait'],
    [words.integration.found, '2026-12-01: Answers 500 on Sundays'],
  ])
})

test('a component shows its name, kind, place and code too, and what it needs the others for (MAP-1)', () => {
  const words = fileWords(translator())
  const component = { kind: 'component', name: 'ClearingJob', title: 'Clearing job', part: 'job', partOf: 'Checkout service', concludedFrom: ['jobs/clearing.ts:3'], responsibility: 'Removes old baskets', interfaces: [], dependsOn: ['Orders', 'Mail'], dependsFor: [{ on: 'Mail', word: 'tells the customer' }], code: ['services/checkout', 'jobs/clearing.ts'], owner: null } as DesignBlock
  expect(designRows(component, words)).toEqual({
    head: [words.component, 'ClearingJob'],
    rows: [[words.title, 'Clearing job'], [words.part, 'Job in the background'], [words.partOf, 'Checkout service'], [words.concludedFrom, 'jobs/clearing.ts:3'], [words.responsibility, 'Removes old baskets'], [words.dependsOn, 'Orders\nMail: tells the customer'], [words.code, 'services/checkout\njobs/clearing.ts']],
  })
  // a block without them has the rows it had
  expect(designRows({ kind: 'component', name: 'Orders', responsibility: 'Keeps orders', interfaces: [], dependsOn: [], owner: null } as DesignBlock, words).rows).toEqual([[words.responsibility, 'Keeps orders']])
})

test('a diagram is drawn once; one that is too long, too slow or in letters no font has is not', async () => {
  const drawer = new DiagramDrawer()
  const slow = new DiagramDrawer({ timeMs: 1 })
  try {
    const drawn = await drawer.draw('flowchart TD\n  A[Zahlung läuft] --> B[支払い]\n  B --> C[مرحبا]\n  C --> D[Оплата ✓ नमस्ते]')
    expect(drawn!.width).toBeGreaterThan(50)
    expect([...drawn!.bytes.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47])
    expect(await drawer.draw('flowchart TD\n  A[Zahlung läuft] --> B[支払い]\n  B --> C[مرحبا]\n  C --> D[Оплата ✓ नमस्ते]')).toBe(drawn)
    // two words of the same length: as empty boxes they would be the same picture
    const [order, coupon] = [await drawer.draw('flowchart TD\n  A[订单]'), await drawer.draw('flowchart TD\n  A[优惠]')]
    expect(order!.width).toBe(coupon!.width)
    expect(Buffer.from(order!.bytes).equals(coupon!.bytes)).toBe(false)
    for (const source of ['flowchart TD\n  A[결제]', 'flowchart TD\n  A[שלום]', 'flowchart TD\n  A[ชำระเงิน]', 'gantt\n  title Plan', '', `flowchart TD\n  A[${'x'.repeat(DIAGRAM_LIMITS.sourceChars)}]`]) {
      expect([source.slice(0, 30), await drawer.draw(source)]).toEqual([source.slice(0, 30), null])
    }
    expect(await slow.draw('flowchart TD\n  A --> B')).toBeNull()
    // the next one is drawn by a new worker
    expect(await drawer.draw('flowchart LR\n  A --> B')).not.toBeNull()
  } finally {
    drawer.close()
    slow.close()
  }
})

describe('remarks below the words of a document (QAL-2)', () => {
  const MARKDOWN = '# Dues\n\nWhen people pay.\n\n- REQ-DUE-001: A bill is due after 30 days.\n- REQ-DUE-002: The first reminder goes out after 21 days.\n\n| Id | Rule |\n| --- | --- |\n| REQ-DUE-003 | The second one after 35 days. |\n\n> REQ-DUE-004: Nobody is called.\n'
  const blocks = documentTree(parseSpecMarkdown(MARKDOWN, 'feature').doc)
  const remark = (place: number, id: string | null, ...lines: string[]) => ({ place, id, label: 'Careful', lines })
  const REMARKS = [remark(0, null, 'The code is older.'), remark(3, 'REQ-DUE-002', 'The code does 14 days.', 'It is to be changed with DUE-7.'), remark(7, 'REQ-DUE-003', 'The code does 45 days.'), remark(8, 'REQ-DUE-004', 'The code calls.')]
  const outline = (all: readonly TreeBlock[]): unknown[] =>
    all.map((b) => (b.type === 'quote' ? ['quote', ...outline(b.blocks)] : b.type === 'list' ? ['list', ...b.items.map(outline)] : 'inline' in b ? b.inline.map((i) => ('text' in i ? i.text : '')).join('') : b.type))

  test('each stands right below its block: in the point of a list, below a table with the number in front, in a quote', () => {
    expect(outline(withRemarks(blocks, REMARKS))).toEqual([
      'Dues',
      ['quote', 'Careful: The code is older.'],
      'When people pay.',
      ['list', ['REQ-DUE-001: A bill is due after 30 days.'], ['REQ-DUE-002: The first reminder goes out after 21 days.', ['quote', 'Careful: The code does 14 days.', 'It is to be changed with DUE-7.']]],
      'table',
      ['quote', 'REQ-DUE-003: Careful: The code does 45 days.'],
      ['quote', 'REQ-DUE-004: Nobody is called.', ['quote', 'Careful: The code calls.']],
    ])
    // the blocks of the document keep their numbers, on which its comments are
    expect(placesOf(withRemarks(blocks, REMARKS)).filter((place) => place !== NO_PLACE)).toEqual(placesOf(blocks))
    expect(withRemarks(blocks, [])).toBe(blocks)
    expect(withRemarks(blocks, [remark(99, null, 'Nowhere.')])).toEqual([...blocks])
  })

  test('are in the Word file and in the PDF, and the Word file that comes back has them neither as text nor as a change', () =>
    inMakerFolder(async (folder) => {
      const content = { text: { markdown: MARKDOWN }, changes: null, comments: [{ place: 3, from: 13, to: 31, entries: [{ author: 'Eddie Editor', at: '2026-12-20T15:10:12.000Z', when: '20 December 2026', text: 'Who says so?' }] }], pictures: {}, links: {}, videos: [], remarks: REMARKS }
      const make = async (format: 'docx' | 'pdf') => {
        await Bun.write(join(folder, 'job.json'), JSON.stringify({ ...job(), items: [{ ...job().items[0]!, kind: 'feature' }], format }))
        await Bun.write(join(folder, 'd0.json'), JSON.stringify(content))
        expect(await runMaker<unknown>(folder, 'make')).toEqual({ ok: { headings: 1, comments: 1 } })
        return Bun.file(join(folder, 'out')).bytes()
      }
      const bytes = await make('docx')
      const [word, pdf] = [wordFile(bytes), await pdfFile(await make('pdf'))]
      const inOrder = ['Dues', 'Careful: The code is older.', 'goes out after 21 days.', 'Careful: The code does 14 days.', 'It is to be changed with DUE-7.', 'The second one after 35 days.', 'REQ-DUE-003: Careful: The code does 45 days.', 'Nobody is called.', 'Careful: The code calls.']
      for (const text of [word.text, pdf.text].map((t) => t.replace(/\s+/g, ' '))) { const at = inOrder.map((words) => text.indexOf(words)); expect([at, at.includes(-1) && text]).toEqual([at.toSorted((a, b) => a - b), false]) }
      expect(word.comments.map((c) => c.on)).toEqual(['The first reminder'])

      // somebody works on it in Word; a remark is no paragraph of the document
      expect(() => new WordEditor(bytes).replace('14 days', '15 days')).toThrow('the file does not say')
      const back = readReturned(new WordEditor(bytes).replace('21 days', '28 days').save())
      expect(back.marks.some((m) => m.place === NO_PLACE)).toBe(false)
      expect(back.marks).toHaveLength(placesOf(blocks).length)
      expect(back.items.map((i) => [i.kind, i.words])).toEqual([['comment', 'The first reminder'], ['replace', '21 days']])
    }))
})
