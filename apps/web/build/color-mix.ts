/**
 * Tailwind writes each colour that `color-mix()` makes behind an `@supports` of its own, beside a plain one for browsers without it.
 * The page asks for a newer browser where that is missing (`css-color-mix`, src/browser-support/check.ts), so the conditions only make
 * the styles longer that are loaded before the first page: 10 KB of 300. This takes the condition away and keeps what stands in it.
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

export function withoutColorMixCondition(css: string): string {
  let out = ''
  let at = 0
  for (const match of css.matchAll(CONDITION)) {
    const begin = match.index + match[0].length
    const end = endOfBlock(css, begin)
    if (end === -1) break
    out += css.slice(at, match.index) + css.slice(begin, end)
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
