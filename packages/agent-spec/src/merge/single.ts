/**
 * One value of a YAML file (BLD-9): what it is, and the same file with another one in its place, with every comment and every other letter as it
 * was. A place is named as the merge names one: by the fields that lead there, and by the `id` of an item of a list. Only texts, numbers, yes or
 * no, and nothing are single values. For everything else the answer is that there is none.
 */
import { isMap, isScalar, isSeq, parseDocument, type Document, type Node, type Scalar } from 'yaml'

export type Single = string | number | boolean | null

const isSingle = (value: unknown): value is Single => value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))

/** Of a file with many places to look up, the reading is the expensive part. */
export function readForSingles(text: string): Document | null {
  try {
    const doc = parseDocument(text, { uniqueKeys: true, strict: true })
    return doc.errors.length === 0 && (isMap(doc.contents) || isSeq(doc.contents)) ? doc : null
  } catch {
    return null
  }
}

/** The items of a list by their ids, when each has one of its own; otherwise by their places in it. */
const namesOf = (items: readonly unknown[]): string[] => idsOf(items) ?? items.map((_, index) => String(index))
function idsOf(items: readonly unknown[]): string[] | null {
  const ids = items.map(item => (isMap(item) ? item.get('id') : undefined))
  return ids.every(id => typeof id === 'string') && new Set(ids).size === ids.length ? (ids as string[]) : null
}

function nodeAt(doc: Document, path: readonly string[]): Scalar | null {
  let node: unknown = doc.contents
  for (const name of path) {
    if (isMap(node)) node = node.items.find(({ key }) => String(isScalar(key) ? key.value : key) === name)?.value
    else if (isSeq(node)) node = node.items[namesOf(node.items).indexOf(name)]
    else return null
  }
  // what other places point to, or what says itself what it is, stays as somebody wrote it
  return isScalar(node) && node.range && !node.anchor && !node.tag && isSingle(node.value) ? node : null
}

/** Undefined: there is no single value. */
export function singleAt(of: string | Document, path: readonly string[]): Single | undefined {
  const doc = typeof of === 'string' ? readForSingles(of) : of
  const node = doc && nodeAt(doc, path)
  return node ? (node.value as Single) : undefined
}

/** Words that YAML reads as the same text at every place, also between braces. */
const PLAIN = /^[\p{L}\p{N}](?:[\p{L}\p{N} ._/()%€$£+-]*[\p{L}\p{N})%€$£.])?$/u
/** A text of several lines is written in one line, because nobody knows how far the lines of this file are moved in. */
const written = (value: Single): string => (typeof value === 'string' && !(PLAIN.test(value) && parseDocument(value).toJS() === value) ? JSON.stringify(value) : String(value))

/** The file with `value` at this place. Null: no single value stands there, so nothing can take its place. */
export function withSingle(text: string, path: readonly string[], value: Single): string | null {
  const doc = readForSingles(text)
  const node = doc && nodeAt(doc, path)
  if (!doc || !node) return null
  if (Object.is(node.value, value)) return text
  const [from, to] = node.range!
  const was = text.slice(from, to)
  // the place behind `limit:` alone has no space, and a text over several lines ends with the end of its last one
  const before = was === '' && !/\s$/.test(text.slice(0, from)) ? ' ' : ''
  const end = was.endsWith('\n') ? (was.endsWith('\r\n') ? '\r\n' : '\n') : ''
  const next = `${text.slice(0, from)}${before}${written(value)}${end}${text.slice(to)}`
  return Object.is(singleAt(next, path), value) ? next : null
}

export interface SinglePlace {
  path: string[]
  value: Single
}

/**
 * Every single value of a file, in its order. The ids that name an item, and what names the file itself, are none: another one there is another thing.
 * `named`: without what stands in a list whose items have no ids. Its place there is another one as soon as an item before it comes or goes.
 */
export function singlesOf(of: string | Document, { named = false }: { named?: boolean } = {}): SinglePlace[] {
  const doc = typeof of === 'string' ? readForSingles(of) : of
  const found: SinglePlace[] = []
  const visit = (node: Node | null | unknown, path: string[]): void => {
    if (isMap(node)) for (const pair of node.items) visit(pair.value, [...path, String(isScalar(pair.key) ? pair.key.value : pair.key)])
    else if (isSeq(node)) {
      if (named && !idsOf(node.items)) return
      const names = namesOf(node.items)
      node.items.forEach((item, index) => visit(item, [...path, names[index]!]))
    } else if (isScalar(node) && !node.anchor && !node.tag && isSingle(node.value) && path.at(-1) !== 'id') found.push({ path, value: node.value })
  }
  if (doc) visit(doc.contents, [])
  return found
}
