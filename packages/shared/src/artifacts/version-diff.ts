/**
 * Compare two versions of an artifact (ART-38, #271): one adapter per type.
 *
 * - doc, code, html, svg, mermaid (and anything not listed): a line diff, shown inline or side by
 *   side, with the changed lines marked;
 * - slides: slide by slide, each same, changed, added or removed;
 * - sheet: the cells whose value, formula or format changed;
 * - data: the tiles and the table rows that changed;
 * - whiteboard: nodes added, moved, removed or edited, and edges added or removed.
 *
 * A JSON type whose content does not parse falls back to the line diff. Pure and browser-safe.
 */

import type { ArtifactType } from '@nexgile/core/types'

// ── Lines ────────────────────────────────────────────────────────────────────

export interface DiffLine {
  kind: 'same' | 'added' | 'removed'
  text: string
  /** Line number in the older version (same, removed) */
  oldNo?: number
  /** Line number in the newer version (same, added) */
  newNo?: number
}

/** A row of the side-by-side view: the older line on the left, the newer on the right. */
export interface SideBySideRow {
  kind: 'same' | 'changed' | 'added' | 'removed'
  left?: { no: number; text: string }
  right?: { no: number; text: string }
}

/** Above this many cells the middle of the diff is shown as one block removed and one added. */
const LCS_MAX_CELLS = 4_000_000

function splitLines(text: string): string[] {
  if (text === '') return []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** The line diff of `before` → `after`: common lines kept, the rest removed then added. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before)
  const b = splitLines(after)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB-- }

  const out: DiffLine[] = []
  for (let i = 0; i < start; i++) out.push({ kind: 'same', text: a[i]!, oldNo: i + 1, newNo: i + 1 })

  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const n = midA.length
  const m = midB.length
  if (n > 0 && m > 0 && (n + 1) * (m + 1) <= LCS_MAX_CELLS) {
    // Longest common subsequence, from the end, so the walk below goes forward
    const width = m + 1
    const table = new Uint32Array((n + 1) * width)
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] = midA[i] === midB[j]
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
      }
    }
    let i = 0
    let j = 0
    while (i < n || j < m) {
      if (i < n && j < m && midA[i] === midB[j]) {
        out.push({ kind: 'same', text: midA[i]!, oldNo: start + i + 1, newNo: start + j + 1 })
        i++
        j++
      } else if (j < m && (i >= n || table[i * width + j + 1]! >= table[(i + 1) * width + j]!)) {
        out.push({ kind: 'added', text: midB[j]!, newNo: start + j + 1 })
        j++
      } else {
        out.push({ kind: 'removed', text: midA[i]!, oldNo: start + i + 1 })
        i++
      }
    }
  } else {
    midA.forEach((text, i) => out.push({ kind: 'removed', text, oldNo: start + i + 1 }))
    midB.forEach((text, j) => out.push({ kind: 'added', text, newNo: start + j + 1 }))
  }

  for (let k = 0; k < a.length - endA; k++) {
    out.push({ kind: 'same', text: a[endA + k]!, oldNo: endA + k + 1, newNo: endB + k + 1 })
  }
  return groupChanges(out)
}

/** Within each run of changed lines, the removed lines first, then the added ones. */
function groupChanges(lines: DiffLine[]): DiffLine[] {
  const out: DiffLine[] = []
  let removed: DiffLine[] = []
  let added: DiffLine[] = []
  const flush = () => {
    out.push(...removed, ...added)
    removed = []
    added = []
  }
  for (const line of lines) {
    if (line.kind === 'removed') removed.push(line)
    else if (line.kind === 'added') added.push(line)
    else {
      flush()
      out.push(line)
    }
  }
  flush()
  return out
}

/** The side-by-side rows of a line diff: a removed line and an added one at the same place share a row. */
export function sideBySideRows(lines: readonly DiffLine[]): SideBySideRow[] {
  const rows: SideBySideRow[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (line.kind === 'same') {
      rows.push({ kind: 'same', left: { no: line.oldNo!, text: line.text }, right: { no: line.newNo!, text: line.text } })
      i++
      continue
    }
    const removed: DiffLine[] = []
    const added: DiffLine[] = []
    while (i < lines.length && lines[i]!.kind === 'removed') removed.push(lines[i++]!)
    while (i < lines.length && lines[i]!.kind === 'added') added.push(lines[i++]!)
    for (let k = 0; k < Math.max(removed.length, added.length); k++) {
      const left = removed[k]
      const right = added[k]
      rows.push({
        kind: left && right ? 'changed' : left ? 'removed' : 'added',
        ...(left ? { left: { no: left.oldNo!, text: left.text } } : {}),
        ...(right ? { right: { no: right.newNo!, text: right.text } } : {}),
      })
    }
  }
  return rows
}

// ── Structured types ─────────────────────────────────────────────────────────

export type ChangeStatus = 'same' | 'changed' | 'added' | 'removed'

export interface SlideChange {
  /** Its place in the newer deck (added, same, changed) or the older one (removed), from 1 */
  index: number
  title: string
  status: ChangeStatus
}

export interface CellChange {
  sheet: string
  cell: string
  before?: string
  after?: string
  status: Exclude<ChangeStatus, 'same'>
}

export interface TileChange {
  index: number
  label: string
  status: ChangeStatus
}

export interface RowChange {
  table: string
  /** The row's place in the newer table (added) or the older one (removed), from 1 */
  row: number
  cells: string[]
  status: 'added' | 'removed'
}

export interface NodeChange {
  id: string
  label: string
  status: 'added' | 'moved' | 'removed' | 'edited'
}

export interface EdgeChange {
  id: string
  label: string
  status: 'added' | 'removed'
}

export type ArtifactVersionDiff =
  | { kind: 'text'; lines: DiffLine[]; changed: number }
  | { kind: 'slides'; slides: SlideChange[]; changed: number }
  | { kind: 'sheet'; cells: CellChange[]; changed: number }
  | { kind: 'data'; tiles: TileChange[]; rows: RowChange[]; changed: number }
  | { kind: 'whiteboard'; nodes: NodeChange[]; edges: EdgeChange[]; changed: number }

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** JSON with object keys sorted, so a reordered object is not a change. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (isObject(value)) {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function textOf(value: unknown, max = 120): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim().slice(0, max)
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

/** Match two lists by their canonical JSON (an LCS of items), then call same/changed/added/removed. */
function diffLists(before: readonly unknown[], after: readonly unknown[]): Array<{ status: ChangeStatus; before?: unknown; after?: unknown; oldIndex?: number; newIndex?: number }> {
  const lines = diffLines(before.map(canonicalJson).join('\n'), after.map(canonicalJson).join('\n'))
  const out: Array<{ status: ChangeStatus; before?: unknown; after?: unknown; oldIndex?: number; newIndex?: number }> = []
  for (const row of sideBySideRows(lines)) {
    const oldIndex = row.left ? row.left.no - 1 : undefined
    const newIndex = row.right ? row.right.no - 1 : undefined
    out.push({
      status: row.kind,
      ...(oldIndex !== undefined ? { before: before[oldIndex], oldIndex } : {}),
      ...(newIndex !== undefined ? { after: after[newIndex], newIndex } : {}),
    })
  }
  return out
}

function slidesOf(raw: unknown): unknown[] | undefined {
  if (Array.isArray(raw)) return raw
  if (isObject(raw) && Array.isArray(raw.slides)) return raw.slides
  return undefined
}

function slideTitle(slide: unknown, index: number): string {
  if (isObject(slide)) {
    const direct = textOf(slide.title) ?? textOf(slide.heading) ?? textOf(slide.name)
    if (direct) return direct
    const elements = Array.isArray(slide.elements) ? slide.elements : []
    for (const el of elements) {
      if (isObject(el)) {
        const text = textOf(el.text)
        if (text) return text
      }
    }
  }
  return `Slide ${index + 1}`
}

export function diffSlides(before: string, after: string): ArtifactVersionDiff | null {
  const a = slidesOf(parse(before))
  const b = slidesOf(parse(after))
  if (!a || !b) return null
  const slides: SlideChange[] = diffLists(a, b).map((entry) => {
    const index = entry.newIndex ?? entry.oldIndex ?? 0
    return { index: index + 1, title: slideTitle(entry.after ?? entry.before, index), status: entry.status }
  })
  return { kind: 'slides', slides, changed: slides.filter(s => s.status !== 'same').length }
}

function cellText(cell: unknown): string | undefined {
  if (!isObject(cell)) return cell === undefined ? undefined : String(cell)
  const parts: string[] = []
  if (typeof cell.f === 'string' && cell.f) parts.push(`=${cell.f.replace(/^=/, '')}`)
  else if (cell.v !== undefined && cell.v !== null) parts.push(String(cell.v))
  if (typeof cell.fmt === 'string' && cell.fmt !== 'general') parts.push(typeof cell.cur === 'string' ? `(${cell.fmt} ${cell.cur})` : `(${cell.fmt})`)
  return parts.join(' ')
}

function sheetsOf(raw: unknown): Array<{ name: string; cells: Json }> | undefined {
  if (!isObject(raw) || !Array.isArray(raw.sheets)) return undefined
  return raw.sheets.filter(isObject).map((sheet, i) => ({
    name: textOf(sheet.name) ?? `Sheet${i + 1}`,
    cells: isObject(sheet.cells) ? sheet.cells : {},
  }))
}

/** Cell keys in reading order: row, then column. */
function cellOrder(key: string): [number, number] {
  const match = /^([A-Z]+)(\d+)$/.exec(key)
  if (!match) return [Number.MAX_SAFE_INTEGER, 0]
  const col = match[1]!.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)
  return [Number(match[2]), col]
}

export function diffSheet(before: string, after: string): ArtifactVersionDiff | null {
  const a = sheetsOf(parse(before))
  const b = sheetsOf(parse(after))
  if (!a || !b) return null
  const cells: CellChange[] = []
  const names = [...new Set([...a.map(s => s.name), ...b.map(s => s.name)])]
  for (const name of names) {
    const left = a.find(s => s.name === name)?.cells ?? {}
    const right = b.find(s => s.name === name)?.cells ?? {}
    const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort((x, y) => {
      const [rx, cx] = cellOrder(x)
      const [ry, cy] = cellOrder(y)
      return rx - ry || cx - cy
    })
    for (const key of keys) {
      const was = cellText(left[key])
      const now = cellText(right[key])
      if ((was ?? '') === (now ?? '')) continue
      cells.push({
        sheet: name,
        cell: key,
        ...(was ? { before: was } : {}),
        ...(now ? { after: now } : {}),
        status: !was ? 'added' : !now ? 'removed' : 'changed',
      })
    }
  }
  return { kind: 'sheet', cells, changed: cells.length }
}

function tileLabel(tile: unknown, index: number): string {
  if (isObject(tile)) {
    const label = textOf(tile.title) ?? textOf(tile.label) ?? textOf(tile.table)
    const kind = textOf(tile.kind)
    if (label) return kind ? `${label} (${kind})` : label
  }
  return `Tile ${index + 1}`
}

function tablesOf(raw: Json): Record<string, unknown[]> {
  const data = isObject(raw.data) ? raw.data : {}
  const tables = isObject(data.tables) ? data.tables : {}
  const out: Record<string, unknown[]> = {}
  for (const [name, table] of Object.entries(tables)) {
    out[name] = isObject(table) && Array.isArray(table.rows) ? table.rows : Array.isArray(table) ? table : []
  }
  return out
}

function rowCells(row: unknown): string[] {
  if (Array.isArray(row)) return row.map(cell => (cell === null || cell === undefined ? '' : String(cell)))
  if (isObject(row)) return Object.entries(row).map(([key, value]) => `${key}: ${value === null || value === undefined ? '' : String(value)}`)
  return [String(row)]
}

export function diffData(before: string, after: string): ArtifactVersionDiff | null {
  const a = parse(before)
  const b = parse(after)
  if (!isObject(a) || !isObject(b) || !Array.isArray(a.tiles) || !Array.isArray(b.tiles)) return null
  const tiles: TileChange[] = diffLists(a.tiles, b.tiles).map((entry) => {
    const index = entry.newIndex ?? entry.oldIndex ?? 0
    return { index: index + 1, label: tileLabel(entry.after ?? entry.before, index), status: entry.status }
  })
  const rows: RowChange[] = []
  const left = tablesOf(a)
  const right = tablesOf(b)
  for (const table of [...new Set([...Object.keys(left), ...Object.keys(right)])]) {
    for (const entry of diffLists(left[table] ?? [], right[table] ?? [])) {
      if (entry.status === 'same') continue
      if (entry.oldIndex !== undefined) rows.push({ table, row: entry.oldIndex + 1, cells: rowCells(entry.before), status: 'removed' })
      if (entry.newIndex !== undefined) rows.push({ table, row: entry.newIndex + 1, cells: rowCells(entry.after), status: 'added' })
    }
  }
  return { kind: 'data', tiles, rows, changed: tiles.filter(t => t.status !== 'same').length + rows.length }
}

function byId(list: unknown): Map<string, Json> {
  const out = new Map<string, Json>()
  if (!Array.isArray(list)) return out
  list.forEach((item, i) => {
    if (isObject(item)) out.set(textOf(item.id) ?? `#${i + 1}`, item)
  })
  return out
}

function nodeLabel(node: Json, id: string): string {
  return textOf(node.text, 60) ?? textOf(node.label, 60) ?? id
}

export function diffWhiteboard(before: string, after: string): ArtifactVersionDiff | null {
  const a = parse(before)
  const b = parse(after)
  if (!isObject(a) || !isObject(b) || !Array.isArray(a.nodes) || !Array.isArray(b.nodes)) return null
  const left = byId(a.nodes)
  const right = byId(b.nodes)
  const nodes: NodeChange[] = []
  for (const [id, node] of right) {
    const was = left.get(id)
    if (!was) {
      nodes.push({ id, label: nodeLabel(node, id), status: 'added' })
      continue
    }
    const { x: x1, y: y1, ...restWas } = was
    const { x: x2, y: y2, ...restNow } = node
    if (canonicalJson(restWas) !== canonicalJson(restNow)) nodes.push({ id, label: nodeLabel(node, id), status: 'edited' })
    else if (x1 !== x2 || y1 !== y2) nodes.push({ id, label: nodeLabel(node, id), status: 'moved' })
  }
  for (const [id, node] of left) if (!right.has(id)) nodes.push({ id, label: nodeLabel(node, id), status: 'removed' })

  const edgeLabel = (edge: Json, nodesOf: Map<string, Json>) => {
    const from = textOf(edge.from) ?? '?'
    const to = textOf(edge.to) ?? '?'
    const name = (id: string) => { const n = nodesOf.get(id); return n ? nodeLabel(n, id) : id }
    return `${name(from)} → ${name(to)}${textOf(edge.label) ? ` (${textOf(edge.label)})` : ''}`
  }
  const leftEdges = byId(a.edges)
  const rightEdges = byId(b.edges)
  const edges: EdgeChange[] = []
  for (const [id, edge] of rightEdges) {
    const was = leftEdges.get(id)
    if (!was) edges.push({ id, label: edgeLabel(edge, right), status: 'added' })
    else if (canonicalJson(was) !== canonicalJson(edge)) {
      edges.push({ id, label: edgeLabel(was, left), status: 'removed' }, { id, label: edgeLabel(edge, right), status: 'added' })
    }
  }
  for (const [id, edge] of leftEdges) if (!rightEdges.has(id)) edges.push({ id, label: edgeLabel(edge, left), status: 'removed' })
  return { kind: 'whiteboard', nodes, edges, changed: nodes.length + edges.length }
}

function textDiff(before: string, after: string): ArtifactVersionDiff {
  const lines = diffLines(before, after)
  return { kind: 'text', lines, changed: lines.filter(l => l.kind !== 'same').length }
}

/** Pretty-printed JSON, so a JSON type that does not parse as its own shape still diffs by line. */
function prettyJson(text: string): string {
  const value = parse(text)
  return value === undefined ? text : JSON.stringify(value, null, 2)
}

/** The comparison of `before` → `after` for an artifact of `type`. */
export function artifactVersionDiff(type: ArtifactType | string, before: string, after: string): ArtifactVersionDiff {
  switch (type) {
    case 'slides': return diffSlides(before, after) ?? textDiff(prettyJson(before), prettyJson(after))
    case 'sheet': return diffSheet(before, after) ?? textDiff(prettyJson(before), prettyJson(after))
    case 'data': return diffData(before, after) ?? textDiff(prettyJson(before), prettyJson(after))
    case 'whiteboard': return diffWhiteboard(before, after) ?? textDiff(prettyJson(before), prettyJson(after))
    case 'design': return textDiff(prettyJson(before), prettyJson(after))
    // doc, code, html, svg, mermaid, and app (its TSX): line by line
    default: return textDiff(before, after)
  }
}
