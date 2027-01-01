/** What the check of an OpenAPI document asks of a single text. */

/** The names in braces of `/orders/{id}`. Null: a brace is open, closed without a beginning, or empty. */
import { startOf } from '../cut/index.ts'

export function partsInBraces(text: string): string[] | null {
  const parts = [...text.matchAll(/\{([^{}]*)\}/g)].map(([, part]) => part!)
  return parts.includes('') || /[{}]/.test(text.replace(/\{[^{}]*\}/g, '')) ? null : parts
}

/** As much of a name as a message shows. */
export const nameOfPart = (name: string): string => startOf(name, 60)

export const isEmail = (text: string): boolean => /^[^\s@]+@[^\s@]+$/.test(text)

const compiles = (pattern: string): boolean => {
  try {
    new RegExp(pattern)
    return true
  } catch {
    return false
  }
}

/**
 * Whether no program could read this regular expression. The standard asks for one of JavaScript and says that it should be one, so what others can write
 * passes too: `(?i)`, `(?P<name>…)`, `(?>…)` and `a++`.
 */
export function isBrokenPattern(pattern: string): boolean {
  if (compiles(pattern)) return false
  return !compiles(pattern.replace(/\(\?[a-z]*(?:-[a-z]+)?\)/gi, '').replace(/\(\?[a-z]*(?:-[a-z]+)?:/gi, '(?:').replaceAll('(?P<', '(?<').replaceAll('(?>', '(?:').replace(/([*+?}])\+/g, '$1'))
}

/** The place of a name that a group of a JSON text has twice, or null. `JSON.parse` keeps the last one and says nothing. `text` is right JSON. */
export function nameTwice(text: string): string[] | null {
  /** Of a list: how many came before. Of a group: its names. */
  const open: Array<{ names: Set<string> | null; at: string | number; isName: boolean }> = []
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\],]/g)) {
    const last = open.at(-1)
    if (token === '{') open.push({ names: new Set(), at: '', isName: true })
    else if (token === '[') open.push({ names: null, at: 0, isName: false })
    else if (token === '}' || token === ']') open.pop()
    else if (last === undefined) continue
    else if (token === ',') {
      if (last.names === null) last.at = Number(last.at) + 1
      else last.isName = true
    } else if (last.isName) {
      const name = JSON.parse(token) as string
      last.at = name
      last.isName = false
      if (last.names!.has(name)) return open.map(({ at }) => String(at))
      last.names!.add(name)
    }
  }
  return null
}
