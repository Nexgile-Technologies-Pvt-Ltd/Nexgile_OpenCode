import { describe, expect, test } from 'bun:test'
import type { WikiPageKind } from '@nexgile/platform-client'
import { changesOf, isToWrite, shortSha, type KeptPage, type KeptSection } from '../changes.ts'
import type { RepoFile } from '../choose.ts'
import { isIn, linesOf, placeOf, printOf, type KeptLines } from '../lines.ts'

const PAY = ['import a', '', 'export function pay() {', '  ask()', '}', '', 'export function refund() {', '  back()', '}']
const blob = (lines: readonly string[]) => new Bun.CryptoHasher('sha1').update(lines.join('\n')).digest('hex')

/** A repository in memory: what it was, what it is, and what of it was read. */
function world(before: Record<string, readonly string[]>, now: Record<string, readonly string[]>) {
  const reads: string[] = []
  const kept = (path: string, from: number, to: number): KeptLines => ({ path, from, to, blob: blob(before[path]!), print: printOf(before[path]!, { from, to }) })
  const section = (id: string, lines: KeptLines[], isByHand = false): KeptSection => ({ id, heading: id, lines, isByHand })
  const page = (slug: string, kind: WikiPageKind, sections: KeptSection[], files: string[] = [...new Set(sections.flatMap((s) => s.lines.map((l) => l.path)))]): KeptPage => ({ id: slug, slug, kind, files, sections })
  const run = (pages: readonly KeptPage[]) =>
    changesOf({
      pages,
      now: new Map(Object.entries(now).map(([path, lines]) => [path, { path, sha: blob(lines), size: 1 } satisfies RepoFile])),
      before: new Map(Object.entries(before).map(([path, lines]) => [path, shortSha(blob(lines))])),
      read: async (path) => {
        reads.push(path)
        return now[path] ?? null
      },
    })
  return { reads, kept, section, page, run }
}

describe('lines and their place', () => {
  test('a file with every kind of line break', () => {
    expect(linesOf('\uFEFFa\r\nb\rc\n')).toEqual(['a', 'b', 'c'])
    expect(linesOf('')).toEqual([])
    expect(linesOf('a\n\n')).toEqual(['a', ''])
  })

  test('the same place, a new one, the nearest of two, and none', () => {
    const kept = { from: 3, to: 5, print: printOf(PAY, { from: 3, to: 5 }) }
    expect(placeOf(kept, PAY)).toEqual({ from: 3, to: 5 })
    expect(placeOf(kept, ['// new', '// lines', ...PAY])).toEqual({ from: 5, to: 7 })
    expect(placeOf(kept, PAY.slice(2))).toEqual({ from: 1, to: 3 })
    expect(placeOf(kept, PAY.map((line) => `${line}  `))).toEqual({ from: 3, to: 5 })
    expect(placeOf(kept, PAY.map((line) => line.replace('ask', 'beg')))).toBeNull()
    expect(placeOf(kept, [...PAY.slice(2, 5), '', '', '', '', ...PAY.slice(2, 5)])).toEqual({ from: 1, to: 3 })
    expect(placeOf(kept, [])).toBeNull()
  })

  test('a range is one of the file, short enough, and says something', () => {
    expect(isIn(PAY, { from: 1, to: 9 })).toBe(true)
    expect(isIn(PAY, { from: 2, to: 2 })).toBe(false)
    expect(isIn(PAY, { from: 9, to: 10 })).toBe(false)
    expect(isIn(Array.from({ length: 500 }, () => 'x'), { from: 1, to: 400 })).toBe(false)
  })

  test('a file of 20,000 equal lines takes no time', () => {
    const lines = Array.from({ length: 20_000 }, (_, i) => (i === 19_990 ? 'last' : '}'))
    const kept = { from: 5, to: 15, print: printOf([...lines.slice(0, 10), 'gone', ...lines], { from: 5, to: 15 }) }
    const started = performance.now()
    expect(placeOf(kept, lines)).toBeNull()
    expect(performance.now() - started).toBeLessThan(3_000)
  })
})

describe('which pages change', () => {
  const before = { 'src/pay.ts': PAY, 'src/mail.ts': ['mail()', 'send()'], 'README.md': ['# Shop', '', 'It sells.'] }

  test('nothing changed: nothing is read and nothing is written', async () => {
    const w = world(before, before)
    const { pages, unplaced } = await w.run([w.page('flow', 'flow', [w.section('a', [w.kept('src/pay.ts', 3, 5)])])])
    expect(pages.map(isToWrite)).toEqual([false])
    expect(w.reads).toEqual([])
    expect(unplaced).toEqual([])
  })

  test('only the page whose lines read otherwise, and of it only the part', async () => {
    const w = world(before, { ...before, 'src/pay.ts': PAY.map((line) => line.replace('back()', 'giveBack()')) })
    const pages = [
      w.page('refund', 'flow', [w.section('intro', [w.kept('README.md', 3, 3)]), w.section('back', [w.kept('src/pay.ts', 7, 9)])]),
      w.page('paid', 'flow', [w.section('pay', [w.kept('src/pay.ts', 3, 5)])]),
      w.page('mail', 'flow', [w.section('mail', [w.kept('src/mail.ts', 1, 2)])]),
    ]
    const changes = await w.run(pages)
    expect(changes.pages.map((page) => [page.page.slug, page.again])).toEqual([['refund', ['back']], ['paid', []], ['mail', []]])
    expect(changes.pages.map(isToWrite)).toEqual([true, false, false])
    expect(changes.pages[0]!.sections[1]!.changed).toEqual([{ path: 'src/pay.ts', from: 7, to: 9 }])
    expect(w.reads).toEqual(['src/pay.ts'])
  })

  test('lines that moved, and a file with another name, need no model', async () => {
    const w = world(before, { 'src/pay.ts': ['// a', '// b', ...PAY], 'src/post/mail.ts': before['src/mail.ts'], 'README.md': before['README.md'] })
    const { pages, unplaced } = await w.run([w.page('p', 'flow', [w.section('s', [w.kept('src/pay.ts', 3, 5), w.kept('src/mail.ts', 1, 1)])])])
    expect(isToWrite(pages[0]!)).toBe(false)
    expect(pages[0]!.sections[0]!.moved).toEqual([
      { from: { path: 'src/pay.ts', from: 3, to: 5 }, to: { path: 'src/pay.ts', from: 5, to: 7 } },
      { from: { path: 'src/mail.ts', from: 1, to: 1 }, to: { path: 'src/post/mail.ts', from: 1, to: 1 } },
    ])
    expect(unplaced).toEqual([])
  })

  test('a file that is gone', async () => {
    const w = world(before, { 'src/pay.ts': PAY })
    const { pages } = await w.run([w.page('mail', 'flow', [w.section('mail', [w.kept('src/mail.ts', 1, 2)])])])
    expect(pages[0]!.again).toEqual(['mail'])
  })

  test('a part that a person wrote is offered when its lines changed, or those of its page when it has none', async () => {
    const w = world(before, { ...before, 'src/pay.ts': PAY.map((line) => line.replace('ask()', 'beg()')) })
    const { pages } = await w.run([
      w.page('p', 'flow', [w.section('own', [w.kept('src/pay.ts', 3, 5)], true), w.section('words', [], true), w.section('other', [w.kept('src/pay.ts', 7, 9)], true), w.section('agent', [w.kept('src/mail.ts', 1, 1)])]),
      w.page('q', 'flow', [w.section('words', [], true), w.section('mail', [w.kept('src/mail.ts', 1, 1)])]),
    ])
    expect(pages.map((page) => page.byHand)).toEqual([['own', 'words'], []])
    expect(pages[0]!.again).toEqual(['own', 'words'])
  })

  test('a new file goes to the page of its folder, a test and a text to none, a new part is given back', async () => {
    const w = world(before, { ...before, 'src/voucher.ts': ['v()'], 'src/voucher.test.ts': ['t()'], 'docs/new.md': ['x'], 'billing/a.ts': ['b()'] })
    const { pages, unplaced } = await w.run([w.page('start', 'overview', [w.section('s', [w.kept('README.md', 1, 1), w.kept('src/pay.ts', 1, 1)])]), w.page('paid', 'flow', [w.section('p', [w.kept('src/pay.ts', 3, 5)])])])
    expect(pages.map((page) => page.newFiles)).toEqual([[], ['src/voucher.ts']])
    expect(unplaced).toEqual(['billing/a.ts'])
  })
})
