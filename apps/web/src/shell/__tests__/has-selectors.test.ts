/**
 * No style of the web app asks `:has()` about an attribute without a class or a tag beside it. One such rule is in force
 * on every page, whatever its own selector names, and Chromium then styles the surroundings of each element again that
 * any page adds: two of them made the roadmap style twice as many elements for each tile scrolled into view
 * (2026-12-22, `specs-views-timing.e2e.ts`). `:has(> .case-heading)` costs that only where the class is added.
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const SRC = resolve(import.meta.dir, '../..')

/** The selectors each `:has(…)` of a stylesheet asks for, and those of Tailwind's `has-[…]` and `group-has-[…]`. */
function hasArguments(file: string, text: string): string[] {
  const source = text.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: string[] = []
  const from = file.endsWith('.css') ? /:has\(/g : /(?:^|[\s"'`:])(?:group-|peer-)?has-\[/g
  const [open, close] = file.endsWith('.css') ? ['(', ')'] : ['[', ']']
  for (const match of source.matchAll(from)) {
    const start = match.index + match[0].length
    let depth = 1
    let end = start
    while (end < source.length && depth > 0) {
      if (source[end] === open) depth++
      if (source[end] === close) depth--
      end++
    }
    out.push(source.slice(start, end - 1))
  }
  return out
}

/** Whether a part of the selector is an attribute alone (`[data-x]`, `> h1 > [data-x]`), not `.x[data-x]` or `input[…]`. */
const asksByAttribute = (selector: string) => /(?:^|[\s>+~,(_])\[/.test(selector.trim())

test('what counts as an attribute alone', () => {
  expect(['[data-x]', '> h1 > [data-x]', '[aria-expanded=true]', '>_h1_>_[data-x]'].map(asksByAttribute)).toEqual([true, true, true, true])
  expect(['.x', '> h1 > .x', ':checked', '.x[data-x]', 'input[type=checkbox]', 'button'].map(asksByAttribute)).toEqual([false, false, false, false, false, false])
  expect(hasArguments('a.css', '/* :has([no]) */ div:has(> h1 > [data-x]) > p { color: red } a:has(:is(.b, .c)) {}')).toEqual(['> h1 > [data-x]', ':is(.b, .c)'])
  expect(hasArguments('a.tsx', '<i className="flex has-[[aria-expanded=true]]:flex group-has-[.x]/header:hidden" />')).toEqual(['[aria-expanded=true]', '.x'])
})

test('no style asks :has() about an attribute alone', () => {
  const found: string[] = []
  let asked = 0
  for (const file of new Glob('**/*.{css,ts,tsx}').scanSync(SRC)) {
    if (file.includes('__tests__')) continue
    for (const selector of hasArguments(file, readFileSync(join(SRC, file), 'utf8'))) {
      asked++
      if (asksByAttribute(selector)) found.push(`${file}: ${selector}`)
    }
  }
  expect(asked).toBeGreaterThan(5)
  expect(found).toEqual([])
})
