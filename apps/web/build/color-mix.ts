/**
 * Tailwind writes each colour that `color-mix()` makes behind an `@supports` of its own, beside a plain one for browsers without it.
 * The page asks for a newer browser where that is missing (`css-color-mix`, src/browser-support/check.ts), so the conditions only make
 * the styles longer that are loaded before the first page: 10 KB of 300. This takes the condition away and keeps what stands in it. The plain
 * colour right before it, which the other one covers in each browser that the page opens in, goes too: another 8 KB.
 */
import type { Plugin } from 'vite'

const CONDITION = /@supports\s*\(\s*color\s*:\s*color-mix\(\s*in\s+lab\s*,\s*red\s*,\s*red\s*\)\s*\)\s*\{/g

/** Where the block that begins behind `from` ends: the place of its `}`, or -1. */
function endOfBlock(css: string, from: number): number {
  let depth = 1
  for (let i = from; i < css.length; i++) {
    const sign = css[i]
    if (sign === '\\') i++
    else if (sign === '"' || sign === "'") {
      for (i++; i < css.length && css[i] !== sign; i++) if (css[i] === '\\') i++
    } else if (sign === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      if (end === -1) return -1
      i = end + 1
    } else if (sign === '{') depth++
    else if (sign === '}' && --depth === 0) return i
  }
  return -1
}

const RULE_ALONE = /^\s*([^{}"']+?)\s*\{([^{}"']*)\}\s*$/
const parts = (rule: string): string[] => rule.split(';').map((one) => one.trim()).filter((one) => one !== '')
/** What a declaration sets, and whether it goes before others: `color`, `color!`. */
const setBy = (declaration: string): string => `${declaration.slice(0, declaration.indexOf(':')).trim()}${/!\s*important$/.test(declaration) ? '!' : ''}`

/** `css` without what its last rule sets, where `next`, which comes right behind it, sets the same for the same elements. */
function withoutCovered(css: string, next: string): string {
  const covers = RULE_ALONE.exec(next)
  const opens = css.lastIndexOf('{')
  if (!covers || opens < 1) return css
  const begin = Math.max(...['{', '}', ';'].map((sign) => css.lastIndexOf(sign, opens - 1))) + 1
  const last = RULE_ALONE.exec(css.slice(begin))
  // brackets other than those of a variable may hold a `;`
  if (!last || last[1] !== covers[1] || last[2]!.replaceAll(/var\(--[\w-]+\)/g, '').includes('(')) return css
  const set = new Set(parts(covers[2]!).map(setBy))
  const left = parts(last[2]!).filter((one) => !set.has(setBy(one)))
  return css.slice(0, begin) + (left.length === 0 ? '' : `${last[1]}{${left.join(';')}}`)
}

export function withoutColorMixCondition(css: string): string {
  let out = ''
  let at = 0
  for (const match of css.matchAll(CONDITION)) {
    const begin = match.index + match[0].length
    const end = endOfBlock(css, begin)
    if (end === -1) break
    const inside = css.slice(begin, end)
    out = withoutCovered(out + css.slice(at, match.index), inside) + inside
    at = end + 1
  }
  return out + css.slice(at)
}

/** Behind Tailwind's plugin: it reads the styles that this one writes. */
export function colorMixAlways(): Plugin {
  return {
    name: 'web-color-mix-always',
    apply: 'build',
    enforce: 'pre',
    transform(css, id) {
      if (!/\.css(?:$|\?)/.test(id) || !css.includes('@supports')) return null
      const plain = withoutColorMixCondition(css)
      return plain === css ? null : { code: plain, map: null }
    },
  }
}
