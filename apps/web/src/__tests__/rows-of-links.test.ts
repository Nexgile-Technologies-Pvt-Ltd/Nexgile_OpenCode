/**
 * #2560: small links that stand in two lines are far enough from each other for an unsteady hand. A link of our small
 * text is 18 pixels high, and WCAG 2.2 (2.5.8) wants 24 from one to the next. Whether a row wraps depends on the
 * language, the font and the width, so a look at a page does not find all of them: this reads the code. A row that may
 * wrap (`flex-wrap`) and holds two or more links or buttons without a height of their own has `gap-y-1.5` at least;
 * we write `gap-y-2`.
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

test('a row of small links that may wrap has room between its lines', async () => {
  const found: string[] = []
  for (const folder of ['apps/web/src', 'packages/app-ui/src', 'packages/ui/src']) {
    for await (const name of new Bun.Glob('**/*.tsx').scan(join(ROOT, folder))) {
      const file = `${folder}/${name.replaceAll('\\', '/')}`
      if (file.includes('/__tests__/')) continue
      const source = await Bun.file(join(ROOT, file)).text()
      if (source.includes('flex-wrap')) for (const line of closeRows(source, await textsOf(join(ROOT, file), source))) found.push(`${file}:${line}`)
    }
  }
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
