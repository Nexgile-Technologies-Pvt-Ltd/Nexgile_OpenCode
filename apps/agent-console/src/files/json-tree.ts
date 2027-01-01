/**
 * What the tree of a JSON file shows (BLD-5), worked out without a page: the line of a part that is closed, what does not fit the shape of the file and where
 * it stands, and which parts have the letters in them that somebody looks for.
 */
import { type JsonNode, sayPlace } from '@nexgile/agent-spec/json-text'
import { lookedFor } from '@nexgile/agent-spec/signs'

export interface Misfit {
  /** `articles[2].total`. Empty: the whole of it. */
  place: string
  /** What is wrong with it, in English. */
  message: string
}
type Branch = Extract<JsonNode, { kind: 'object' | 'list' }>
export interface Child {
  /** With its quotes. Null: an entry of a list has no name. */
  name: string | null
  node: JsonNode
}

export const isBranch = (node: JsonNode): node is Branch => node.kind === 'object' || node.kind === 'list'
export const childrenOf = (node: JsonNode): Child[] =>
  node.kind === 'object' ? node.fields.map(({ name, value }) => ({ name: JSON.stringify(name), node: value })) : node.kind === 'list' ? node.entries.map((entry) => ({ name: null, node: entry })) : []

export interface Unfit {
  /** What does not fit: it is there, and is another thing. */
  at: ReadonlySet<JsonNode>
  /** What is not there at all, by the part in which it belongs. */
  missing: ReadonlyMap<JsonNode, readonly string[]>
  /** A part that is closed would hide one of them. */
  holds: ReadonlySet<JsonNode>
}

/** Where each of them stands. One whose place was cut off stands nowhere: the list below the tree still names it. */
export function unfitIn(root: JsonNode, misfits: readonly Misfit[]): Unfit {
  const at = new Set<JsonNode>()
  const missing = new Map<JsonNode, string[]>()
  const holds = new Set<JsonNode>()
  if (misfits.length === 0) return { at, missing, holds }
  const known = new Map<string, { node: JsonNode; parents: JsonNode[] }>()
  const wanted = new Set(misfits.map(({ place }) => place))
  const walk = (node: JsonNode, path: ReadonlyArray<string | number>, parents: JsonNode[]): void => {
    const place = sayPlace(path)
    // only what is wanted, or what one of the wanted can lie in
    if (wanted.has(place) || (isBranch(node) && [...wanted].some((one) => liesIn(one, place)))) known.set(place, { node, parents })
    else return
    if (node.kind === 'object') for (const { name, value } of node.fields) walk(value, [...path, name], [...parents, node])
    if (node.kind === 'list') node.entries.forEach((entry, index) => walk(entry, [...path, index], [...parents, node]))
  }
  walk(root, [], [])
  for (const { place } of misfits) {
    const found = known.get(place)
    if (found) {
      at.add(found.node)
      for (const parent of found.parents.slice(0, -1)) holds.add(parent)
      continue
    }
    const [nearest, inside] = [...known].filter(([one, { node }]) => isBranch(node) && !node.isCut && liesIn(place, one)).toSorted(([a], [b]) => b.length - a.length)[0] ?? []
    if (!inside) continue
    missing.set(inside.node, [...(missing.get(inside.node) ?? []), place.slice(nearest!.length).replace(/^\./, '')])
    for (const parent of [...inside.parents, inside.node]) holds.add(parent)
  }
  return { at, missing, holds }
}
const liesIn = (place: string, outer: string): boolean => outer === '' || (place.startsWith(outer) && /^[.[]/.test(place.slice(outer.length)))

export interface Piece {
  text: string
  isUnfit: boolean
}
/** As long as a line of the tree is on a wide screen. */
const LINE = 160

/** `{ "name": "Lamps", "total": "48300.00" }`: a part that is closed, in one line. What does not fit stands in it, also where the line is long. */
export function lineOf(node: Branch, unfit: Pick<Unfit, 'at'>): Piece[] {
  const [begin, end] = node.kind === 'object' ? ['{ ', ' }'] : ['[ ', ' ]']
  const children = childrenOf(node)
  if (children.length === 0) return [{ text: node.kind === 'object' ? '{}' : '[]', isUnfit: false }]
  const pieces: Piece[] = [{ text: begin, isUnfit: false }]
  let length = 0
  let isLeftOut = node.isCut
  for (const { name, node: child } of children) {
    const isUnfit = unfit.at.has(child)
    const text = `${name === null ? '' : `${name}: `}${shortly(child)}`
    if (!isUnfit && length > 0 && length + text.length > LINE) {
      isLeftOut = true
      if (unfit.at.size === 0) break
      continue
    }
    if (length > 0) pieces.push({ text: ', ', isUnfit: false })
    pieces.push({ text, isUnfit })
    length += text.length + 2
  }
  return [...pieces, { text: `${isLeftOut ? ', …' : ''}${end}`, isUnfit: false }]
}

function shortly(node: JsonNode): string {
  if (node.kind === 'object') return node.fields.length === 0 ? '{}' : '{ … }'
  if (node.kind === 'list') return node.entries.length === 0 ? '[]' : `[ ${node.entries.length}${node.isCut ? '+' : ''} ]`
  if (node.raw.length <= LINE / 2) return node.raw
  return `${node.raw.slice(0, LINE / 2).toWellFormed()}…${node.kind === 'text' ? '"' : ''}`
}

/** The parts that have these letters in them, with all around them and all below what is named so. Null: nobody looks for anything. */
export function foundIn(root: JsonNode, looked: string): ReadonlySet<JsonNode> | null {
  const letters = lookedFor(looked.trim())
  if (letters === '') return null
  const found = new Set<JsonNode>()
  const addAll = (node: JsonNode): void => {
    found.add(node)
    for (const { node: child } of childrenOf(node)) addAll(child)
  }
  const look = (node: JsonNode): boolean => {
    if (!isBranch(node)) return lookedFor(node.raw).includes(letters) && Boolean(found.add(node))
    let isIn = false
    for (const { name, node: child } of childrenOf(node)) {
      if (lookedFor(name ?? '').includes(letters)) addAll(child)
      else if (!look(child)) continue
      isIn = true
    }
    if (isIn) found.add(node)
    return isIn
  }
  look(root)
  return found
}

/** How many leaves of the tree have been found or are there: what somebody hears who looks for something. */
export const countOf = (root: JsonNode, found: ReadonlySet<JsonNode>): number => (isBranch(root) ? childrenOf(root).reduce((all, { node }) => all + (found.has(node) ? countOf(node, found) : 0), 0) : 1)
