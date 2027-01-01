/** RPL-1: what stands in the Word file and the PDF of a parity plan (document.ts), and that both formats hold it. */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'
import type { ParityCounts, ParityEntity, ParityItem, ParityPlan } from '@nexgile/platform-client'
import { documentTree, type TreeBlock, type TreeInline } from '@nexgile/spec-editor'
import type { DocFileJob } from '../../../doc-files/content.ts'
import { inMakerFolder, runMaker } from '../../../doc-files/run-maker.ts'
import { pdfFile, plainText } from '../../../doc-files/__tests__/pdf-files.ts'
import { wordFile } from '../../../doc-files/__tests__/word-files.ts'
import { fileWords, translator } from '../../doc-files/words.ts'
import { VOLUME_CHARS } from '../../doc-files/parity.ts'
import { parityDocument, parityVolumes } from '../document.ts'

setDefaultTimeout(60_000)

const t = translator()
const words = { t, day: (iso: string) => iso.slice(0, 10) }
const entity = (over: Partial<ParityEntity>): ParityEntity => ({ featureId: 'f', ruleId: null, name: 'Zahlung', ref: null, text: null, gone: null, ...over })
const eddie = { id: 'u1', name: 'Eddie Editor' }
const decided = (state: 'kept' | 'changed' | 'dropped', over: Partial<NonNullable<ParityItem['decision']>> = {}): ParityItem['decision'] => ({ state, reason: null, by: eddie, at: '2026-12-19T10:00:00.000Z', second: null, agreedBy: null, agreedAt: null, oldText: null, newTexts: [], ...over })
let n = 0
const item = (over: Partial<ParityItem>): ParityItem => ({
  id: `i${++n}`, level: 'feature', parentId: null, depth: 1, old: null, new: [], state: 'open', decision: null, lookAgain: null, waiting: false, withFeature: false, proved: false,
  proof: { testCase: null, old: null, new: null }, since: '2026-12-01T08:00:00.000Z', late: false, rules: null, proposal: null, compared: null, numbers: null, mayAgree: false, version: 1, ...over,
})
const counts = (over: Partial<ParityCounts> = {}): ParityCounts => ({ total: 0, kept: 0, changed: 0, dropped: 0, open: 0, proved: 0, lookAgain: 0, waiting: 0, late: 0, gone: 0, added: 0, ...over })
const plan = (over: Partial<ParityPlan> = {}): ParityPlan => ({
  id: '01a2273d-97a2-7000-9e62-918f72541cb0',
  name: 'Alt nach neu',
  old: { project: { id: 'p1', key: 'OLD' }, projectName: 'Alter Laden', folder: null, state: 'live', mayRead: true },
  new: { project: { id: 'p2', key: 'NEW' }, projectName: 'Neuer Laden', folder: { id: 'd', title: 'Verkauf' }, state: 'live', mayRead: true },
  features: counts({ total: 3, kept: 1, dropped: 1, open: 1, waiting: 0, added: 1 }),
  rules: counts({ total: 1200, changed: 1200 }),
  agent: { looked: 0, left: 0, proposed: 0, noPartner: 0, next: null },
  full: false, mayDecide: true, mayAgree: false, mayDelete: false, version: 3, createdBy: null, createdAt: '2026-12-01T08:00:00.000Z',
  ...over,
})
const number = (value: number) => value.toLocaleString('en-GB')
const tree = (items: readonly ParityItem[], over: Partial<ParityPlan> = {}) => documentTree(parityDocument(plan(over), items, words, number))
const say = (inline: readonly TreeInline[]) => inline.map((i) => (i.type === 'text' ? i.text : i.type === 'break' ? '\n' : '')).join('')
/** The blocks below the heading `title`, up to the next heading of its level. */
function below(blocks: readonly TreeBlock[], title: string): TreeBlock[] {
  const at = blocks.findIndex((b) => b.type === 'heading' && say(b.inline) === title)
  expect(at, title).toBeGreaterThanOrEqual(0)
  const { level } = blocks[at] as Extract<TreeBlock, { type: 'heading' }>
  const rest = blocks.slice(at + 1)
  const end = rest.findIndex((b) => b.type === 'heading' && b.level <= level)
  return end < 0 ? rest : rest.slice(0, end)
}
const rowsOf = (blocks: readonly TreeBlock[]): string[][] => blocks.flatMap((b) => (b.type === 'table' ? b.rows.map((r) => r.cells.map((cell) => say(cell.inline))) : []))
const paragraphs = (blocks: readonly TreeBlock[]) => blocks.flatMap((b) => (b.type === 'paragraph' ? [say(b.inline)] : []))

const pay = item({ id: 'pay', old: entity({ name: 'Zahlung' }), new: [entity({ name: 'Payment' })], state: 'kept', decision: decided('kept'), proved: true })
const limit = item({ level: 'rule', parentId: 'pay', old: entity({ ruleId: 'r', ref: 'REQ-1', text: 'Höchstens 5 | *Stück*' }), new: [entity({ name: 'Payment', ruleId: 'n', ref: 'REQ-9', text: 'At most 7 pieces' })], state: 'changed', decision: decided('changed', { reason: '5 → 7' }) })
const fax = item({ id: 'fax', old: entity({ name: 'Fax' }), state: 'dropped', decision: decided('dropped', { reason: 'Nobody sends one.', agreedBy: { id: 'u2', name: null }, agreedAt: '2026-12-20T10:00:00.000Z' }) })
const search = item({ id: 'search', old: entity({ name: 'Suche' }), waiting: true, decision: decided('dropped', { reason: 'Later.' }) })
const wish = item({ id: 'wish', new: [entity({ name: 'Wish lists 💛' })], state: 'added' })
const wishRule = item({ level: 'rule', parentId: 'wish', new: [entity({ name: 'Wish lists 💛', ruleId: 'w', ref: null, text: 'Keeps a list' })], state: 'added' })

describe('parityDocument', () => {
  const blocks = tree([pay, limit, fax, search, wish, wishRule])

  test('the two systems and the numbers come first; what is none is left out where it does not add to the total', () => {
    expect(paragraphs(below(blocks, 'The two systems'))).toEqual(['Old: Alter Laden\nNew: Neuer Laden, Verkauf'])
    expect(rowsOf(below(blocks, 'Numbers'))).toEqual([
      ['', 'Features', 'Rules'],
      ['In all', '3', '1,200'],
      ['Kept', '1', '0'],
      ['Changed', '0', '1,200'],
      ['Dropped', '1', '0'],
      ['Open', '1', '0'],
      ['Proved by a test on both systems', '0', '0'],
      ['On the new system only', '1', '0'],
    ])
  })

  test('what is open is named, with the drop that waits', () => {
    const list = below(blocks, 'Still open')[0] as Extract<TreeBlock, { type: 'list' }>
    expect(list.items.map((i) => paragraphs(i))).toEqual([['Suche (a second person has to agree to drop it)']])
    expect(paragraphs(below(tree([pay, limit]), 'Still open'))).toEqual(['Nothing is open: every feature and every rule of the old system is decided.'])
  })

  test('a decided feature with rules nobody decided is still open; a rule of the new system only is not', () => {
    const undecided = (id: string, over: Partial<ParityItem> = {}) => item({ level: 'rule', parentId: 'pay', old: entity({ ruleId: id, ref: id, text: 'Rounds up' }), ...over })
    const newOnly = item({ level: 'rule', parentId: 'pay', new: [entity({ name: 'Payment', ruleId: 'x', ref: 'REQ-12', text: 'Pays by card' })], state: 'added' })
    const openOf = (...rules: ParityItem[]) => (below(tree([pay, limit, ...rules, fax]), 'Still open')[0] as Extract<TreeBlock, { type: 'list' }>).items.map((i) => paragraphs(i))
    expect(openOf(undecided('REQ-2'), newOnly)).toEqual([['Zahlung: 1 rule is open']])
    expect(openOf(undecided('REQ-2'), undecided('REQ-3', { waiting: true, decision: decided('dropped') }))).toEqual([['Zahlung: 2 rules are open']])
  })

  test('each feature with its pair, its decision and who made it, and its rules; text is never read as Markdown', () => {
    const payment = below(blocks, 'Zahlung')
    expect(paragraphs(payment)).toEqual(['New: Payment\nKept\nEddie Editor, 2026-12-19\nProved: the tests of all its kept rules passed on both systems.'])
    expect(rowsOf(payment)).toEqual([['Old rule', 'New rule', 'Decision'], ['REQ-1 Höchstens 5 | *Stück*', 'REQ-9 At most 7 pieces', 'Changed\n5 → 7\nEddie Editor, 2026-12-19']])
    expect(paragraphs(below(blocks, 'Fax'))).toEqual(['Nothing on the new system is paired with it.\nDropped\nNobody sends one.\nEddie Editor, 2026-12-19\nAgreed: Former member, 2026-12-20'])
    expect(paragraphs(below(blocks, 'Suche'))).toEqual(['Nothing on the new system is paired with it.\nOpen\nSomeone wants to drop it, and a second person has to agree.\nLater.\nEddie Editor, 2026-12-19'])
  })

  test('what is on the new system only is a table of its own, and none without any', () => {
    expect(rowsOf(below(blocks, 'On the new system only'))).toEqual([['New feature', 'Rules'], ['Wish lists 💛', 'Keeps a list']])
    expect(tree([pay]).some((b) => b.type === 'heading' && say(b.inline) === 'On the new system only')).toBe(false)
  })

  test('a decision that no longer holds, a late feature, one that is gone, a rule of another feature, and a rule dropped with its feature', () => {
    const at = '2026-12-21T10:00:00.000Z'
    const again = item({ id: 'again', old: entity({ name: 'Versand', gone: { why: 'deleted', at } }), new: [entity({ name: 'Shipping' })], decision: decided('kept'), lookAgain: { why: ['old_gone'], at }, late: true, since: '2026-12-15T10:00:00.000Z' })
    const far = item({ level: 'rule', parentId: 'again', old: entity({ ref: null, text: 'Same day' }), new: [entity({ name: 'Couriers', ref: 'REQ-4', text: 'By noon', gone: { why: 'left', at } })], state: 'dropped', withFeature: true })
    const fresh = item({ level: 'rule', parentId: 'again', new: [entity({ name: 'Shipping', ref: 'REQ-5', text: 'Tracks it' })], state: 'added' })
    const shipping = below(tree([again, far, fresh]), 'Versand')
    expect(paragraphs(shipping)).toEqual(['New: Shipping\nOpen\nDecided before: Kept. It needs another look.\nEddie Editor, 2026-12-19\nCame up later, on 2026-12-15.\nNo longer on the old system since 2026-12-21.'])
    expect(rowsOf(shipping).slice(1)).toEqual([
      ['Same day', 'In Couriers:\nREQ-4 By noon\nNo longer there since 2026-12-21.', 'Dropped, with its feature'],
      ['On the new system only', 'REQ-5 Tracks it', 'Added'],
    ])
  })

  test('without the old rules it says so and names them only', () => {
    const hidden = tree([pay, { ...limit, old: { ...limit.old!, text: null } }], { old: { ...plan().old, mayRead: false } })
    expect(paragraphs(below(hidden, 'The two systems'))[1]).toBe('You have no role on Alter Laden, so this file names its rules without their words.')
    expect(rowsOf(below(hidden, 'Zahlung'))[1]![0]).toBe('REQ-1 The words of this rule are not shown to you.')
  })

  test('an empty plan is a file too', () => {
    const empty = tree([], { features: counts(), rules: counts(), full: true })
    expect(paragraphs(below(empty, 'Features'))).toEqual(['The old system has no features in this plan.'])
    expect(paragraphs(below(empty, 'The two systems'))).toHaveLength(2)
  })
})

/** The file as the job makes it, in the maker's own process. */
async function made(format: 'docx' | 'pdf', items: readonly ParityItem[], json = parityDocument(plan(), items, words, number)): Promise<Uint8Array> {
  return inMakerFolder(async (folder) => {
    await Bun.write(join(folder, 'document-1.json'), JSON.stringify({ text: { json }, changes: null, comments: [], pictures: {}, links: {}, videos: [] }))
    const job: DocFileJob = {
      format,
      head: { title: 'Alt nach neu', subtitles: ['Neuer Laden'], version: '', state: '', project: 'Neuer Laden', date: '23 December 2026', label: null, language: 'de-DE', words: fileWords(t), appendices: [] },
      items: [{ id: 'p', group: null, title: 'Alt nach neu', kind: 'product', revision: 3, line: null, file: 'document-1.json' }],
      template: null,
    }
    await Bun.write(join(folder, 'job.json'), JSON.stringify(job))
    expect(await runMaker(folder, 'make', {})).toHaveProperty('ok')
    return Bun.file(join(folder, 'out')).bytes()
  })
}

describe('the file', () => {
  const items = [pay, limit, fax, search, wish, wishRule]
  test('Word has every feature, rule and decision, umlauts as they are', async () => {
    const { text } = wordFile(await made('docx', items))
    for (const s of ['Alt nach neu', 'Höchstens 5 | *Stück*', 'At most 7 pieces', '5 → 7', 'Nobody sends one.', 'Wish lists 💛', 'Suche (a second person has to agree to drop it)']) expect(text).toContain(s)
  })

  test('the PDF too, with a bookmark for each feature', async () => {
    const pdf = await pdfFile(await made('pdf', items))
    const text = plainText(pdf.pages.map((p) => p.text).join('\n'))
    for (const s of ['Höchstens 5 | *Stück*', 'At most 7 pieces', 'Nobody sends one.']) expect(text.replace(/\s+/g, ' ')).toContain(s)
    expect(JSON.stringify(pdf.bookmarks)).toContain('Zahlung')
  })

  test('1,000 features with 12,000 rules: one Word file, and a PDF in volumes that each fit into its maker', async () => {
    const many = Array.from({ length: 1_000 }, (_, f) => [{ ...pay, id: `f${f}`, old: entity({ name: `Funktion ${f}` }) }, ...Array.from({ length: 12 }, (_, r) => ({ ...limit, id: `f${f}r${r}`, parentId: `f${f}`, old: entity({ ref: `REQ-${f}-${r}`, text: `Höchstens ${r} Stück` }) }))]).flat()
    const word = wordFile(await made('docx', many))
    expect(word.text).toContain('REQ-999-11 Höchstens 11 Stück')
    expect(word.text.match(/REQ-\d+-\d+ /g)).toHaveLength(12_000)
    const volumes = parityVolumes(parityDocument(plan(), many, words, number), VOLUME_CHARS)
    expect(volumes.length).toBeGreaterThan(1)
    // the largest one, whose maker is ended when it takes more than 1 GB
    const largest = volumes.toSorted((a, b) => JSON.stringify(b.json).length - JSON.stringify(a.json).length)[0]!
    expect((await made('pdf', many, largest.json)).length).toBeGreaterThan(100_000)
    expect(volumes.flatMap((v) => JSON.stringify(v.json).match(/REQ-\d+-\d+ /g) ?? [])).toHaveLength(12_000)
  })
})

describe('the volumes of a large PDF', () => {
  const feature = (f: number, rules: number) => [{ ...pay, id: `f${f}`, old: entity({ name: `Funktion ${f}` }) }, ...Array.from({ length: rules }, (_, r) => ({ ...limit, id: `f${f}r${r}`, parentId: `f${f}`, old: entity({ ref: `REQ-${f}-${r}`, text: 'Höchstens' }) }))]
  const whole = (items: readonly ParityItem[]) => parityDocument(plan(), items, words, number)
  const size = (json: unknown) => JSON.stringify(json).length

  test('a plan that fits is one volume, as it is', () => {
    const json = whole([...feature(1, 3), fax, wish, wishRule])
    expect(parityVolumes(json, 1_000_000).map((v) => v.json)).toEqual([json])
    expect(parityVolumes({ type: 'doc' }, 100)).toHaveLength(1)
  })

  test('a feature stays with its rules, no heading stands alone at an end, and each volume says what it goes on with', () => {
    const items = [...Array.from({ length: 12 }, (_, f) => feature(f, 3)).flat(), ...Array.from({ length: 5 }, (_, f) => ({ ...wish, id: `w${f}` }))]
    const json = whole(items)
    const most = Math.ceil(size(json) / 4)
    const volumes = parityVolumes(json, most)
    expect(volumes.length).toBeGreaterThan(3)
    for (const [i, v] of volumes.entries()) {
      const content = v.json.content!
      expect(content.at(-1)!.type).not.toBe('heading')
      expect(content[0]).toMatchObject({ type: 'heading', attrs: { level: 1 } })
      expect(size(v.json)).toBeLessThan(most * 1.1 + 200)
      if (i > 0) expect(v.first).not.toBe('')
      for (const f of JSON.stringify(v.json).matchAll(/REQ-(\d+)-0 /g)) expect(JSON.stringify(v.json)).toContain(`REQ-${f[1]}-2 `)
    }
    expect([volumes[0]!.first, volumes[1]!.first.startsWith('Funktion '), volumes.at(-1)!.last]).toEqual(['The two systems', true, 'On the new system only'])
    // nothing is lost and nothing stands twice, but for the heading that a volume goes on with
    const again = volumes.flatMap((v, i) => (i > 0 && v.first.startsWith('Funktion ') ? v.json.content!.slice(1) : v.json.content!))
    expect(again).toEqual(json.content!)
  })

  test('one table that is larger than a volume is divided between its rows, each part below the names of its columns', () => {
    const json = whole(feature(7, 90))
    const table = json.content!.find((b) => JSON.stringify(b).includes('REQ-7-0 '))!
    const volumes = parityVolumes(json, Math.ceil(size(table) / 3))
    const tables = volumes.flatMap((v) => v.json.content!.filter((b) => JSON.stringify(b).includes('REQ-7-')))
    expect(tables.length).toBeGreaterThan(2)
    for (const own of tables) expect(own.content![0]).toEqual(table.content![0])
    expect(tables.flatMap((own) => own.content!.slice(1))).toEqual(table.content!.slice(1))
    expect(volumes.at(-1)).toMatchObject({ first: 'Funktion 7', last: 'Funktion 7' })
  })
})

test('features and people with names in Arabic keep their place beside our words and numbers (#2509)', () => {
  const [name, sign] = ['الدفع', '\u200e']
  const blocks = tree([item({ id: 'a', old: entity({ name }), new: [entity({ name })], state: 'changed', decision: decided('changed', { by: { id: 'u', name } }) }), item({ level: 'rule', parentId: 'a', old: entity({ ruleId: 'r', name, ref: null, text: name }) })])
  expect(blocks.flatMap((b) => (b.type === 'list' ? b.items.map((i) => paragraphs(i)[0]) : []))).toEqual([`${sign}${name}${sign}: 1 rule is open`])
  // the heading is the name alone, as somebody typed it
  expect(paragraphs(below(blocks, name))[0]!.split('\n')).toEqual(expect.arrayContaining([`New: ${name}`, `${sign}${name}${sign}, 2026-12-19`]))
})
