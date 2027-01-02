/**
 * #2560: small links that stand in two lines are far enough from each other for an unsteady hand. A link of our small
 * text is 18 pixels high, and WCAG 2.2 (2.5.8) wants 24 from one to the next. Whether a row wraps depends on the
 * language, the font and the width, so a look at a page does not find all of them: this reads the code. A row that may
 * wrap (`flex-wrap`) and holds two or more links or buttons without a height of their own has `gap-y-1.5` at least;
 * we write `gap-y-2`. A list whose lines are one such link each needs the same: `gap-1.5` or `space-y-1.5` at least.
 */
import { expect, test } from 'bun:test'
import { dirname, join } from 'node:path'

const ROOT = join(import.meta.dir, '../../../..')
/** What the smallest line of a link is high, in pixels, and what it needs with the gap below it. */
const LINE = 18, NEEDS = 24
const CONTROL = /<(?:button|a|[A-Z]\w*Link|OpenAtSource)\b/

const last = <T,>(all: readonly T[]): T | undefined => all.at(-1)
/** The pixels of the last class of these names, such as `gap-y-1`, which is for every window and every pointer. */
const pixels = (classes: readonly string[], ...names: string[]): number | undefined => {
  for (const name of names) {
    const found = last(classes.filter((one) => one.startsWith(`${name}-`) && /^[\d.]+$/.test(one.slice(name.length + 1))))
    if (found) return Number(found.slice(name.length + 1)) * 4
  }
}

/** The texts of the constants that a file writes or brings, such as `SPECS_LINK`. */
async function textsOf(file: string, source: string): Promise<Map<string, string>> {
  const texts = new Map<string, string>()
  const take = (code: string, of?: ReadonlySet<string>) => {
    for (const [, name, quoted, template] of code.matchAll(/const (\w+) = (?:'([^'\n]*)'|`([^`]*)`)/g)) {
      const text = (quoted ?? template!).replace(/\$\{(\w+)\}/g, (all, other) => texts.get(other) ?? all)
      if (!texts.has(name!) || !of) texts.set(name!, text)
    }
  }
  for (const [, names, from] of source.matchAll(/import \{([^}]*)\} from '(\.[^']*)'/g)) {
    if (!/\b[A-Z][A-Z_]{2,}\b/.test(names!)) continue
    for (const end of ['.ts', '.tsx', '/index.ts', '']) {
      const brought = Bun.file(join(dirname(file), from! + end))
      if (from! + end !== from || /\.tsx?$/.test(from!)) if (await brought.exists()) take(await brought.text(), new Set(names!.split(',').map((one) => one.trim())))
    }
  }
  take(source)
  return texts
}

/** The rows of a file that may wrap with too little room, as line numbers. */
export function closeRows(source: string, texts: ReadonlyMap<string, string>): number[] {
  const lines = source.split('\n')
  const depth = (line: string) => line.length - line.trimStart().length
  return lines.flatMap((line, at) => {
    const row = /["`]((?:[^"`]* )?flex-wrap(?: [^"`]*)?)["`]/.exec(line)?.[1]?.split(' ')
    const gap = row && (pixels(row, 'gap-y', 'gap') ?? 0)
    if (gap === undefined || LINE + gap >= NEEDS) return []
    let small = 0
    for (let next = at + 1; next < lines.length && (lines[next]!.trim() === '' || depth(lines[next]!) > depth(line)); next++) {
      if (!CONTROL.test(lines[next]!)) continue
      // its class stands in the same line or in one of the next, before the next control
      const end = lines.findIndex((other, i) => i > next && (CONTROL.test(other) || depth(other) <= depth(lines[next]!)))
      const said = /className=(?:"([^"]*)"|\{`([^`]*)`\}|\{(\w+)\})/.exec(lines.slice(next, end < 0 ? next + 12 : end).join(' '))
      const own = (said?.[1] ?? said?.[2] ?? (said?.[3] && texts.get(said[3])) ?? '').replace(/\$\{(\w+)\}/g, (all, name) => texts.get(name) ?? all).split(' ')
      const inside = pixels(own, 'py', 'p') ?? 0
      if (Math.max(pixels(own, 'min-h', 'h', 'size') ?? 0, LINE + 2 * inside) + gap < NEEDS) small++
    }
    return small > 1 ? [at + 1] : []
  })
}

/** What the letters of a place are, by the last class for them on the way from it up to the top of the file. */
function lettersAt(lines: readonly string[], at: number): string | undefined {
  let depth = Infinity
  for (let i = at; i >= 0; i--) {
    const line = lines[i]!, here = line.length - line.trimStart().length
    if (line.trim() === '' || here >= depth) continue
    depth = here
    const size = last([...line.matchAll(/(?<![\w:-])text-(label-sm|label|xs|sm|base|lg|body|body-sm|copy)(?![\w-])/g)])?.[1]
    if (size) return size
  }
}

/** The lists of a file whose lines are one small link each and stand too close to each other, as line numbers. In letters of 18 pixels only: the next larger ones have 20. */
export function closeColumns(source: string, texts: ReadonlyMap<string, string>, inSheets: ReadonlySet<string> = new Set()): number[] {
  const lines = source.split('\n')
  const depth = (line: string) => line.length - line.trimStart().length
  return lines.flatMap((line, at) => {
    const list = /<(?:ul|ol)\b.*?className=(?:"([^"]*)"|\{`([^`]*)`\})/.exec(line)
    const column = (list?.[1] ?? list?.[2])?.split(' ')
    if (!column || (!column.includes('flex-col') && !column.some((one) => one.startsWith('space-y-')))) return []
    // without a gap its lines have a height or a border of their own
    const gap = pixels(column, 'gap-y', 'gap', 'space-y') ?? 0
    if (gap === 0 || LINE + gap >= NEEDS) return []
    const end = lines.findIndex((other, i) => i > at && other.trim() !== '' && depth(other) <= depth(line))
    const inside = lines.slice(at + 1, end < 0 ? undefined : end)
    const item = inside.findIndex((one) => /<li\b/.test(one))
    if (item < 0) return []
    const control = inside.findIndex((one, i) => i >= item && CONTROL.test(one))
    if (control < 0 || !/^(?:label-sm|xs)$/.test(lettersAt(lines, at + 1 + control) ?? 'xs')) return []
    const classes = (from: number, tag: RegExp) => {
      const next = inside.findIndex((one, i) => i > from && CONTROL.test(one))
      const text = inside.slice(from, next < 0 ? undefined : next).join(' ')
      const said = /className=(?:"([^"]*)"|\{`([^`]*)`\}|\{(\w+)\})/.exec(text.slice(text.search(tag)))
      return (said?.[1] ?? said?.[2] ?? (said?.[3] && texts.get(said[3])) ?? '').replace(/\$\{(\w+)\}/g, (all, name) => texts.get(name) ?? all).split(' ')
    }
    const both = [/<li\b[^>]*className/.test(inside[item]!) ? classes(item, /<li\b/) : [], classes(control, CONTROL)]
    // its height stands in a style sheet
    if (both.flat().some((one) => inSheets.has(one))) return []
    const high = both.map((own) => Math.max(pixels(own, 'min-h', 'h', 'size') ?? 0, LINE + 2 * (pixels(own, 'py', 'p') ?? 0)))
    return Math.max(...high) + gap < NEEDS ? [at + 1] : []
  })
}

const FOLDERS = ['apps/web/src', 'apps/agent-console/src', 'packages/app-ui/src', 'packages/ui/src']
const everyFile = async function* () {
  for (const folder of FOLDERS) {
    for await (const name of new Bun.Glob('**/*.tsx').scan(join(ROOT, folder))) {
      const file = `${folder}/${name.replaceAll('\\', '/')}`
      if (file.includes('/__tests__/')) continue
      const source = await Bun.file(join(ROOT, file)).text()
      if (/flex-wrap|flex-col|space-y-/.test(source)) yield { file, source, texts: await textsOf(join(ROOT, file), source) }
    }
  }
}

test('a row of small links that may wrap has room between its lines, and so has a list of them', async () => {
  const found: string[] = [], inSheets = new Set<string>()
  for (const folder of FOLDERS) {
    for await (const name of new Bun.Glob('**/*.css').scan(join(ROOT, folder))) for (const [, one] of (await Bun.file(join(ROOT, folder, name)).text()).matchAll(/^\s*\.([a-z][\w-]*)\s*\{/gm)) inSheets.add(one!)
  }
  for await (const { file, source, texts } of everyFile()) for (const line of [...closeRows(source, texts), ...closeColumns(source, texts, inSheets)]) found.push(`${file}:${line}`)
  expect(found).toEqual([])
})

test('what counts as such a row', () => {
  const row = (gap: string, ...controls: string[]) => [`<div className="flex flex-wrap ${gap}">`, ...controls.map((one) => `  ${one}`), '</div>'].join('\n')
  const texts = new Map([['LINK', 'rounded-sm underline'], ['TALL', 'inline-flex min-h-6 underline']])
  const link = '<a href="/a" className={LINK}>A</a>'
  const rows = (source: string) => closeRows(source, texts)
  expect(rows(row('gap-x-3 gap-y-1', link, link))).toEqual([1])
  expect(rows(row('gap-x-3', link, '<button className={`${LINK} pointer-coarse:min-h-11`}>'))).toEqual([1])
  expect(rows(row('gap-1', '<button type="button"', '  className="text-label-sm underline"', '>', link))).toEqual([1])
  for (const gap of ['gap-x-3 gap-y-2', 'gap-x-3 gap-y-1.5', 'gap-2']) expect(rows(row(gap, link, link))).toEqual([])
  // one alone has nothing beside it; those with a height of their own are far enough
  expect(rows(row('gap-x-3 gap-y-1', link))).toEqual([])
  expect(rows(row('gap-x-3 gap-y-1', '<a className={TALL}>', '<a className="inline-block py-1">'))).toEqual([])
})

test('what counts as such a list', () => {
  const list = (of: string, line: string, letters = 'text-label-sm') => [`<div className="${letters}">`, `  <ul className="${of}">`, '    {all.map((one) => (', ...line.split('\n').map((part) => `      ${part}`), '    ))}', '  </ul>', '</div>'].join('\n')
  const texts = new Map([['LINK', 'rounded-sm underline'], ['TALL', 'inline-flex min-h-6 underline']])
  const link = '<li key={one}><a href={one} className={LINK}>{one}</a></li>'
  const lists = (source: string) => closeColumns(source, texts, new Set(['map-row']))
  for (const gap of ['gap-1', 'gap-0.5', 'max-h-48 gap-1 overflow-y-auto']) expect(lists(list(`flex min-w-0 flex-col ${gap}`, link))).toEqual([2])
  expect(lists(list('space-y-1', link))).toEqual([2])
  // the class of a control may stand some lines below it
  const long = (own: string) => ['<li key={one}>', '  <button', '    type="button"', ...Array.from({ length: 9 }, (_, i) => `    data-nr-${i}=""`), `    className="${own}"`, '  >', '</li>'].join('\n')
  expect(lists(list('flex flex-col gap-1', long('underline')))).toEqual([2])
  expect(lists(list('flex flex-col gap-1', long('px-2 py-1.5')))).toEqual([])
  for (const of of ['flex min-w-0 flex-col gap-1.5', 'space-y-2', 'flex flex-wrap gap-1']) expect(lists(list(of, link))).toEqual([])
  // lines without a gap have a height of their own, such as rows with a border
  expect(lists(list('flex flex-col', link))).toEqual([])
  // a list of words only; one in larger letters; controls or lines with a height of their own, here or in a style sheet
  expect(lists(list('flex flex-col gap-1', '<li key={one}>{one}</li>'))).toEqual([])
  expect(lists(list('flex flex-col gap-1', link, 'text-body'))).toEqual([])
  expect(lists(list('flex flex-col gap-1', '<li><a className={TALL}>'))).toEqual([])
  expect(lists(list('flex flex-col gap-1', '<li className="min-h-8"><a className={LINK}>'))).toEqual([])
  expect(lists(list('flex flex-col gap-1', '<li><a className="map-row">'))).toEqual([])
})
