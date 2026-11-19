/**
 * A whiteboard's content as the artifact tools see it (ART-50, #283): `update_artifact` edits that
 * name nodes and edges by id, so the agent changes what it names and the person's other work on
 * the board (positions, stickies they added) stays.
 *
 *   { "old": "nodes.s3.text", "new": "Ship on Friday" }            set one field (text as written)
 *   { "old": "nodes.s3.color", "new": "green" }                    a field's value (JSON or text)
 *   { "old": "nodes.s7", "new": "{ \"kind\": \"sticky\", … }" }    replace a node, or add one (a new id)
 *   { "old": "nodes.s3", "new": "" }                               remove it (and its edges)
 *   { "old": "edges.e2", "new": "{ \"from\": \"s1\", \"to\": \"s3\" }" }   add or replace an edge; "" removes it
 *   { "old": "layout", "new": "TB" }                               lay the board out again (LR or TB)
 *
 * Pure and browser-safe. Model-facing messages, so English.
 */

import { applyWhiteboardEdits, type WhiteboardContent, type WhiteboardEdit, type WhiteboardEditResult } from './whiteboard.ts'

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

const PATH = /^\s*(?:(nodes|edges)\.([A-Za-z0-9_-]{1,64})(?:\.([A-Za-z]+))?|(layout))\s*$/

/** Fields whose value is text: taken as written unless it is a JSON string. */
const TEXT_FIELDS = new Set(['text', 'label'])

/** Whether an `update_artifact` edit's `old` names a node, an edge or the layout rather than quoting text. */
export function isWhiteboardPath(old: string): boolean {
  return PATH.test(old)
}

function valueOf(text: string, field?: string): unknown {
  if (field && TEXT_FIELDS.has(field)) {
    if (text.trim().startsWith('"')) {
      try {
        const parsed: unknown = JSON.parse(text)
        if (typeof parsed === 'string') return parsed
      } catch {
        // text as written
      }
    }
    return text
  }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/**
 * The agent's `update_artifact` edits on a board, by id. Null when no edit names a node, an edge
 * or the layout (they are text edits of the JSON); an error when only some do or one does not apply.
 */
export function applyWhiteboardToolEdits(content: WhiteboardContent, edits: readonly { old: string; new: string }[]): WhiteboardEditResult | null {
  const addressed = edits.filter((e) => isWhiteboardPath(e.old))
  if (addressed.length === 0) return null
  if (addressed.length !== edits.length) {
    return { ok: false, error: 'mix of board edits (old "nodes.<id>…", "edges.<id>…", "layout") and text edits; on a whiteboard, give every edit by id' }
  }
  const nodeIds = new Set(content.nodes.map((n) => n.id))
  const edgeIds = new Set(content.edges.map((e) => e.id))
  const ops: WhiteboardEdit[] = []
  /** Nodes the agent added without a place: put where they overlap nothing once the edits are in. */
  const unplaced: string[] = []
  for (const edit of edits) {
    const m = PATH.exec(edit.old)!
    if (m[4]) {
      const direction = edit.new.trim().toUpperCase()
      if (direction !== 'LR' && direction !== 'TB') return { ok: false, error: 'layout: new is "LR" (left to right) or "TB" (top down)' }
      ops.push({ op: 'layout', direction })
      continue
    }
    const what = m[1] as 'nodes' | 'edges'
    const id = m[2]!
    const field = m[3]
    const ids = what === 'nodes' ? nodeIds : edgeIds
    if (field !== undefined) {
      if (field === 'id') return { ok: false, error: `${edit.old}: an id cannot change; remove the ${what === 'nodes' ? 'node' : 'edge'} and add another` }
      const set = { [field]: valueOf(edit.new, field) }
      ops.push(what === 'nodes' ? { op: 'update_node', id, set } : { op: 'update_edge', id, set })
      continue
    }
    if (edit.new.trim() === '') {
      if (!ids.has(id)) return { ok: false, error: `${edit.old}: no ${what === 'nodes' ? 'node' : 'edge'} "${id}" to remove` }
      ops.push(what === 'nodes' ? { op: 'remove_node', id } : { op: 'remove_edge', id })
      ids.delete(id)
      continue
    }
    const value = valueOf(edit.new)
    if (!isObject(value)) return { ok: false, error: `${edit.old}: new is the ${what === 'nodes' ? 'node' : 'edge'} as a JSON object, or "" to remove it` }
    const { id: _ignored, ...fields } = value
    if (ids.has(id)) {
      // Replace: the given fields over the old ones (a node keeps its place and edges unless the new one says otherwise)
      ops.push(what === 'nodes' ? { op: 'update_node', id, set: fields } : { op: 'update_edge', id, set: fields })
    } else {
      ops.push(what === 'nodes' ? { op: 'add_node', node: { ...fields, id } as never } : { op: 'add_edge', edge: { ...fields, id } as never })
      if (what === 'nodes' && (typeof fields.x !== 'number' || typeof fields.y !== 'number')) unplaced.push(id)
      ids.add(id)
    }
  }
  const result = applyWhiteboardEdits(content, ops)
  if (!result.ok || unplaced.length === 0 || ops.some((op) => op.op === 'layout')) return result
  return { ...result, content: placeNewNodes(result.content, unplaced) }
}

const GAP = 24

/**
 * Places nodes added without x and y: in a frame, under the frame's other nodes (the frame grows
 * to hold them); elsewhere, in a column to the right of the board.
 */
export function placeNewNodes(content: WhiteboardContent, ids: readonly string[]): WhiteboardContent {
  const nodes = content.nodes.map((n) => ({ ...n }))
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const fresh = new Set(ids)
  const placed = nodes.filter((n) => !fresh.has(n.id))
  let columnX = placed.length > 0 ? Math.max(...placed.filter((n) => !n.frame || !fresh.has(n.frame)).map((n) => n.x + n.w)) + GAP * 2 : 0
  let columnY = placed.length > 0 ? Math.min(...placed.map((n) => n.y)) : 0
  if (!Number.isFinite(columnX)) columnX = 0
  for (const id of ids) {
    const node = byId.get(id)
    if (!node) continue
    const frame = node.frame ? byId.get(node.frame) : undefined
    if (frame && frame.kind === 'frame') {
      const members = nodes.filter((n) => n.frame === frame.id && n.id !== id && !(fresh.has(n.id) && ids.indexOf(n.id) > ids.indexOf(id)))
      node.x = frame.x + 32
      node.y = members.length > 0 ? Math.max(...members.map((m) => m.y + m.h)) + GAP : frame.y + 40
      frame.h = Math.max(frame.h, node.y + node.h + 32 - frame.y)
      frame.w = Math.max(frame.w, node.w + 64)
    } else {
      node.x = columnX
      node.y = columnY
      columnY += node.h + GAP
    }
  }
  return { ...content, nodes }
}
