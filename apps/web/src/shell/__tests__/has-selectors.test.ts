/**
 * No style of the web app asks `:has()` about an attribute without a class or a tag beside it. One such rule is in force
 * on every page, whatever its own selector names, and Chromium then styles the surroundings of each element again that
 * any page adds: two of them made the roadmap style twice as many elements for each tile scrolled into view
 * (2026-12-22, `specs-views-timing.e2e.ts`). `:has(> .case-heading)` costs that only where the class is added.
 *
 * Nor does a rule go on from `:has(…)` to a tag or to an attribute that half of the page has, as `li:has(:checked) > svg` does. Chromium keeps
 * one list for all such rules, of what they end in, and goes through it for each element added below anything that any `:has()` asks about.
 * Six rules that ended in `a`, `button`, `span`, `svg` and `[tabindex]` had it style 500 elements again, 25 times, while a spec
 * opened: its text came 0.4 seconds later than without them (2026-12-28). Such a rule ends in a class or a `data-` attribute of
 * its own, or the element with the `:has()` gets a custom property that the others read.
 *
 * Nor does it use Tailwind's `group-has-…` and `peer-has-…`, whatever they ask for: their rule ends in `*`, and one of them, which only
 * the example below named, took the roadmap from 97 % of its frames on time to 13 % (2026-12-28).
 *
 * And no rule goes from an attribute to whatever stands beside it, as `:not([role='status']) + *` does. An element that comes or goes with
 * that attribute, on any page, has everything below its parent styled again: the words "Loading" beside a text of 512 KB, which are a
 * `role="status"`, cost the look of all its 8,000 lines once more (2026-12-31).
 *
 * The same goes for whatever stands behind a tag or a `*`: `.a > * + *`, `li + li > a`, and `.b:not(svg ~ *)`. Chromium keeps no list of tags, so it
 * takes any element that comes or goes for the one that is asked about. Three such rules, and `.a:not(:has(> button)) > .min-w-0`, whose end
 * is a class that half of the page has, took the roadmap below its 95 % again: a step of it cost 40 ms of styles, and 5 without them (2027-01-02).
 * `:not(:first-child)` says the same as `* + *`, and `.b:not(svg ~ .b)` the same as `.b:not(svg ~ *)`.
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const SRC = resolve(import.meta.dir, '../..')
/** Its style sheets are part of every page too (index.css). */
const SHARED = resolve(SRC, '../../../packages/ui/src/styles')
/** Classes of Tailwind that say how something lies, so that they stand on elements everywhere. */
const SAYS_HOW = /^\.(?:flex|grid|block|hidden|contents|truncate|grow|shrink|relative|absolute|sticky|isolate|rounded|border)$|-(?:\d+|full|auto)$/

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

/** Cuts at the signs that stand outside of every bracket. */
function cutAt(text: string, isSign: (sign: string) => boolean): string[] {
  const out = ['']
  let depth = 0
  for (const sign of text) {
    if (sign === '(' || sign === '[') depth++
    if (sign === ')' || sign === ']') depth--
    if (depth === 0 && isSign(sign)) out.push('')
    else out[out.length - 1] += sign
  }
  return out.map((part) => part.trim()).filter((part) => part !== '')
}

/** The selectors of a stylesheet, those that stand in another rule after its own. What is only for paper is left out: it is not in force. */
function selectorsOf(css: string): string[] {
  const out: string[] = []
  const above: string[][] = []
  let isPaper = 0
  let from = 0
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"[^"]*"|'[^']*'/g, '""')
  for (let at = 0; at < text.length; at++) {
    if (text[at] === ';') from = at + 1
    if (text[at] === '{') {
      const head = text.slice(from, at).trim()
      const outer = above.at(-1) ?? ['']
      if (isPaper > 0 || /^@media print\b/.test(head)) isPaper++
      const own = head.startsWith('@') ? outer : outer.flatMap((one) => cutAt(head, (sign) => sign === ',').map((inner) => (inner.includes('&') ? inner.replaceAll('&', one) : `${one} ${inner}`.trim())))
      if (!head.startsWith('@') && isPaper === 0) out.push(...own)
      above.push(own)
      from = at + 1
    }
    if (text[at] === '}') {
      above.pop()
      if (isPaper > 0) isPaper--
      from = at + 1
    }
  }
  return out
}

/** Whether a selector goes on after a `:has(…)` and ends in nothing of its own: no id, no class and no `data-` attribute. */
function goesOnToAll(selector: string): boolean {
  const parts = cutAt(selector, (sign) => /[\s>+~]/.test(sign))
  const isOwn = (part: string): boolean => {
    // what a `:not()` leaves out says nothing about what is meant
    const named = part.replace(/:(?:not|has)\((?:[^()]|\([^()]*\))*\)/g, '')
    const itself = named.replace(/:(?:is|where)\(.*$/, '')
    if (/#[\w-]|\[data-/.test(itself) || (itself.match(/(?<!\\)\.-?[\w-]+/g) ?? []).some((name) => !SAYS_HOW.test(name))) return true
    const choices = /:(?:is|where)\((.*)\)/.exec(named)?.[1]
    return choices !== undefined && cutAt(choices, (sign) => sign === ',').every((one) => isOwn(cutAt(one, (sign) => /[\s>+~]/.test(sign)).at(-1)!))
  }
  return parts.slice(0, -1).some((part) => part.includes(':has(')) && !isOwn(parts.at(-1)!)
}

/** Whether a selector goes from an attribute to its neighbours, whatever they are: `[role=''] + *`, `.a > :not([hidden]) ~ :not(.b)`. */
function reachesNeighbours(selector: string): boolean {
  const beside = /^(.*[^\s+~>])\s*[+~]\s*([^\s+~>]+)$/s.exec(selector.replace(/\((?:[^()]|\([^()]*\))*\)/g, (inner) => inner.replaceAll(' ', '').replace(/[+~>]/g, '')).trim())
  if (!beside) return false
  // what a `:not()` leaves out says nothing about what is meant
  const isOwn = /[.#[\w]/.test(beside[2]!.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, '').replace(/::?[\w-]+/g, ''))
  return !isOwn && cutAt(beside[1]!, (sign) => /[\s>+~]/.test(sign)).at(-1)!.includes('[')
}

/** A part of a selector without what its `:not()` leaves out and without its states: what is left names it. */
const nameOf = (part: string): string => part.replace(/:(?:not|has)\((?:[^()]|\([^()]*(?:\([^()]*\)[^()]*)*\))*\)/g, '').replace(/::?(?!is\(|where\()[\w-]+(?:\([^()]*\))?/g, '')
const hasName = (part: string): boolean => /[.#[]/.test(nameOf(part))

/**
 * Whether a selector goes from a tag, or from anything at all, to whatever stands beside it (`* + *`), or to something of one kind below that
 * (`li + li > a`). What a `:not()` or an `:is()` asks is looked at too: `.b:not(svg ~ *)`.
 */
function reachesAllBeside(selector: string): boolean {
  const inner = [...selector.matchAll(/:(?:not|is|where)\(/g)].flatMap(({ index, 0: begin }) => {
    let depth = 1
    let end = index + begin.length
    for (; end < selector.length && depth > 0; end++) depth += selector[end] === '(' ? 1 : selector[end] === ')' ? -1 : 0
    return cutAt(selector.slice(index + begin.length, end - 1), (sign) => sign === ',')
  })
  if (inner.some((one) => /[+~]/.test(one.replace(/\([^()]*\)/g, '')) && !hasName(cutAt(one, (sign) => /[\s>+~]/.test(sign)).at(-1)!) && !/^[a-z]/i.test(cutAt(one, (sign) => /[\s>+~]/.test(sign)).at(-1)!))) return true
  const parts = cutAt(selector, (sign) => /[+~]/.test(sign))
  const last = cutAt(selector, (sign) => /[\s>+~]/.test(sign)).at(-1)!
  return parts.slice(0, -1).some((before, at) => {
    if (hasName(cutAt(before, (sign) => /[\s>]/.test(sign)).at(-1)!)) return false
    const goesOn = at < parts.length - 2 || cutAt(parts.at(-1)!, (sign) => /[\s>]/.test(sign)).length > 1
    return !hasName(last) && (goesOn || !/^[a-z]/i.test(last))
  })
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

test('what counts as a rule that goes on to all', () => {
  const css = '.a:has(.x) { > b, .c { d: e; & svg { f: g } } } @media print { .a:has(.x) p { h: i } } @media (width > 1px) { .j, .k { } }'
  expect(selectorsOf(css)).toEqual(['.a:has(.x)', '.a:has(.x) > b', '.a:has(.x) .c', '.a:has(.x) > b svg', '.a:has(.x) .c svg', '.j', '.k'])
  const all = ['li:has(:checked) > svg', '.a:has(.x) *', '.a:is([data-done], :has(> a)) > a > span:first-child', '.a:has(.x) :is(a, .b)', '.a:has(.x) > [role=""]', '.a:has(.x) :not(.b)', '.a:has(.x) + input', '.a:not(:has(> b)) > .min-w-0.flex-1']
  expect(all.map(goesOnToAll)).toEqual(all.map(() => true))
  const own = ['li:has(:checked)', '.a > b:has(.x)', 'li:has(:checked) > .b', '.a:has(.x) svg.b', '.a:has(.x) [data-b]', '.a:has(.x) :is(#b, .c)', '.a:has(.x) :is(.b > .c, [data-d] > .c)', '.a:has(.x) > .b.flex', '.a svg']
  expect(own.map(goesOnToAll)).toEqual(own.map(() => false))
})

test('no style goes on from :has() to every element of a kind', () => {
  const found: string[] = []
  let seen = 0
  for (const file of new Glob('**/*.css').scanSync(SRC)) {
    for (const selector of selectorsOf(readFileSync(join(SRC, file), 'utf8'))) {
      if (selector.includes(':has(')) seen++
      if (goesOnToAll(selector)) found.push(`${file}: ${selector}`)
    }
  }
  expect(seen).toBeGreaterThan(50)
  expect(found).toEqual([])
})

test('no style is given to everything below or beside an element that has something', () => {
  const found: string[] = []
  for (const file of new Glob('**/*.{ts,tsx}').scanSync(SRC)) {
    if (file.includes('__tests__')) continue
    for (const [name] of readFileSync(join(SRC, file), 'utf8').matchAll(/\b(?:group|peer)-has-[^\s"'`]+/g)) found.push(`${file}: ${name}`)
  }
  expect(found).toEqual([])
})

test('the classes that a test names are not part of the styles', () => {
  const css = readFileSync(join(SRC, 'index.css'), 'utf8')
  expect(css.indexOf('@source not "./**/__tests__/**";')).toBeGreaterThan(css.indexOf('@source "./**/*.{ts,tsx}";'))
})

test('what counts as a rule that reaches every neighbour', () => {
  const all = [".a > :not([role='status']:empty) + *", '.a > [hidden] ~ *', '[role=""] + :not(.b)', '.a[data-x] + :last-child', '[data-x]+*', '.a > :not([hidden]) ~ :not([hidden])']
  expect(all.map(reachesNeighbours)).toEqual(all.map(() => true))
  const own = ['.a > * + *', '.a + *', '[role=""] + p', '[role=""] + .b', '[role=""] ~ [data-b]', '[role=""] + :is(.b, .c)', '[role=""] > *', '[role=""] *', '.a > [role=""]:empty', '[data-x] + .b > *']
  expect(own.map(reachesNeighbours)).toEqual(own.map(() => false))
})

test('what counts as a rule that reaches all beside a tag', () => {
  const all = ['.a > * + *', '.a * ~ *', 'li + li > a', '.a ol > li + li > a', '.a > * + :not(.b)', '.b:not(svg ~ *)', '.b:not([hidden]:empty ~ *, .c)', '.b:not(:has(> svg) ~ *)', '.a > * + * > svg']
  expect(all.map(reachesAllBeside)).toEqual(all.map(() => true))
  const own = ['.a > :not(:first-child)', 'p + p', '.a strong + span', 'li + li > .b', '.a + *', '.a + * > svg', '.b:not(svg ~ .b)', '.b:not(svg ~ :where(.b))', '.b:not(:has(~ svg, ~ * > svg))', 'li + li::before', '.a > * + .b', '.a > :nth-child(2n + 1)']
  expect(own.map(reachesAllBeside)).toEqual(own.map(() => false))
})

test('no style goes from an attribute to every neighbour, nor from a tag to all that is beside it', () => {
  const found: string[] = []
  let seen = 0
  for (const root of [SRC, SHARED]) {
    for (const file of new Glob('**/*.css').scanSync(root)) {
      for (const selector of selectorsOf(readFileSync(join(root, file), 'utf8'))) {
        if (/[+~]/.test(selector)) seen++
        if (reachesNeighbours(selector) || reachesAllBeside(selector)) found.push(`${file}: ${selector}`)
      }
    }
  }
  // the same as a class: `[&>*+*]:ms-5`
  for (const file of new Glob('**/*.{ts,tsx}').scanSync(SRC)) {
    if (file.includes('__tests__')) continue
    for (const [name, variant] of readFileSync(join(SRC, file), 'utf8').matchAll(/(?<=[\s"'`:])\[(&[^\s"'`\]]*[+~][^\s"'`\]]*)\]:[\w-]+/g)) if (reachesAllBeside(variant!.replaceAll('_', ' ').replace('&', '.x'))) found.push(`${file}: ${name}`)
  }
  expect(seen).toBeGreaterThan(50)
  expect(found).toEqual([])
})
