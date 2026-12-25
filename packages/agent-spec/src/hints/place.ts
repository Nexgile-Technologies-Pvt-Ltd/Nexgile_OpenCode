/**
 * Where somebody writes in a YAML file. The file is half-written at that moment, and most of the time no YAML: so a word is put where the
 * cursor is, and the reader, which goes on after a mistake, says where this word stands.
 */
import { isMap, isPair, isScalar, isSeq, parseDocument, visit, type Node, type Scalar } from 'yaml'
import type { ProblemPath } from '../schema/index.ts'

export interface Place {
  /** `field`: the name of a field, and `path` leads to the group that it is in. `value`: `path` leads to the value itself. */
  is: 'field' | 'value'
  path: ProblemPath
  /** The word in the text, without its quotes. */
  from: number
  to: number
  word: string
  /** The value goes over several lines, such as a text behind `|`. */
  isLong: boolean
  /** Between `{` and `}` or `[` and `]`. */
  inFlow: boolean
  /** The name of the field has its colon already. */
  hasColon: boolean
  /** What the whole file says, without the word. */
  file: unknown
}

/** A word of letters is a part of the word beside it, and a word of its own where nothing stands. */
const MARK = 'zzHEREzz'

function plain(node: unknown): unknown {
  if (isMap(node)) {
    const fields: Record<string, unknown> = {}
    for (const { key, value } of node.items) {
      if (!isScalar(key)) continue
      const name = String(key.value)
      if (!name.includes(MARK)) Object.defineProperty(fields, name, { value: plain(value), enumerable: true, configurable: true, writable: true })
    }
    return fields
  }
  if (isSeq(node)) return node.items.map(plain)
  if (!isScalar(node)) return null
  if (typeof node.value !== 'string' || !node.value.includes(MARK)) return node.value
  // The value that is being typed says nothing yet
  return undefined
}

/** Null in a comment, and behind a mistake that hides the place from the reader. */
export function placeAt(text: string, offset: number): Place | null {
  let document
  try {
    document = parseDocument(text.slice(0, offset) + MARK + text.slice(offset), { prettyErrors: false, logLevel: 'silent', uniqueKeys: false })
  } catch {
    // The library calls itself for each level, so a file of brackets ends its stack
    return null
  }
  let found: { node: Scalar; isName: boolean; above: readonly unknown[] } | undefined
  visit(document, {
    Scalar(key, node, above) {
      if (!node.range || node.range[0] > offset || node.range[2] < offset || !String(node.value).includes(MARK)) return undefined
      found = { node, isName: key === 'key', above }
      return visit.BREAK
    },
  })
  if (!found) return null
  const { node, isName, above } = found
  const [start, end] = node.range!
  const path: ProblemPath = []
  let inFlow = false
  above.forEach((one, index) => {
    const next = above[index + 1] ?? node
    if (isPair(one) && isScalar(one.key) && !(isName && index === above.length - 1)) path.push(String(one.key.value))
    if (isSeq(one)) path.push(one.items.indexOf(next as Node))
    if ((isMap(one) || isSeq(one)) && one.flow) inFlow = true
  })
  const quote = node.type === 'QUOTE_DOUBLE' || node.type === 'QUOTE_SINGLE' ? 1 : 0
  const isBlock = node.type === 'BLOCK_LITERAL' || node.type === 'BLOCK_FOLDED'
  const from = start + quote
  const last = end - MARK.length
  const isClosed = quote === 1 && last > from && /["']/.test(text[last - 1] ?? '')
  const to = Math.max(offset, isClosed ? last - 1 : last)
  return {
    is: isName ? 'field' : 'value', path, from, to, word: text.slice(from, offset),
    isLong: isBlock || text.slice(from, to).includes('\n'), inFlow,
    hasColon: isName && /^["']?[ \t]*:/.test(text.slice(to)),
    file: plain(document.contents),
  }
}
