/**
 * The task reader and the task edits (SPC-15 step 6): the tasks of a spec document's task lists, read
 * the way both `tasks.md` readers read them, and the edits SPC-10 and SPC-13 make to them. Each edit
 * changes only the lines it names; the serializer then writes a changed state or meta value as one
 * replaced character or value in the line's source, as the grammar's own edits do (README).
 *
 * Reading follows the spec grammar (`parseTasks`): a task line opens a task; a line belongs to the
 * innermost open task it is indented under (a tab counts four columns); a heading, and any block
 * outside a task list other than fenced code, ends every open task; fenced code is transparent. Ids
 * follow `parseTasksMd`, so every task can be named: the id as written, `t<line>` for a task without
 * one, `<id>@<line>` for a later task whose id is already taken.
 *
 * A task list that a pending suggestion adds is not in the Markdown yet, so its lines are no tasks of the plan: the
 * reader gives them with `waiting`, takes no id from a line of the plan for them, and puts no new line among them.
 */

import type { JSONContent } from '@tiptap/core'
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { specIdList } from '@nexgile/spec-model/grammar/spec/tasks'
import { specDocMetaOf } from './codec.ts'
import { nodeHash } from './fingerprint.ts'
import { type InlineJSON, parseInline, writeInline } from './inline.ts'
import { indentOf, metaLine, splitLines, taskLine } from './lines.ts'
import { END_OF_DOCUMENT, N, TASK_STATES, type TaskStateChar } from './nodes.ts'
import { specSchema } from './schema.ts'
import { serializeDocumentLines, taskLineIndent } from './serialize.ts'
import { blockSuggestionOf } from './suggestions.ts'

/** A task of a spec document, as `readSpecTasks` reads it. */
export interface SpecTaskNode {
  /**
   * The id `parseTasksMd` gives it: as written; `t<line>` without one; `<id>@<line>` when an earlier task has that id.
   * A waiting task without an id of its own, or with one of the plan's: `s<position>`.
   */
  id: string
  /** The id as written, or null. */
  writtenId: string | null
  /** The character in the box: `' '` pending, `'~'` queued, `'-'` in progress, `'x'` or `'X'` done. */
  state: TaskStateChar
  /** Marked optional (`[ ]*`), or under an optional task (both readers read it so). */
  optional: boolean
  /** The title as the grammar reads it: the Markdown after the id. */
  title: string
  /** The id of the task it is indented under, or null. */
  parentId: string | null
  /** The ids of the tasks indented directly under it. */
  children: string[]
  /** Every `_Key: value_` line of the task, by key lower-cased (spaces collapsed), values in order. */
  meta: Record<string, string[]>
  /** Criterion ids of its `_Requirements:_` lines, as the grammar reads them. */
  requirements: string[]
  /** Task ids of its `_Depends:_` lines, as the grammar reads them. */
  depends: string[]
  /** Its other lines (the grammar's `details`), without their bullets. */
  details: string[]
  /** The value of its `_Item:_` line (SPC-10), or null. */
  itemKey: string | null
  /** The 1-based line of the task in the Markdown the document serializes to. */
  line: number
  /** It is in a list that a pending suggestion adds: not in the Markdown, so not a task until the suggestion is accepted. */
  waiting: boolean
  /** The ProseMirror position of the task's line node. */
  pos: number
  /** The position after the last line of its task list that it owns (its meta and detail lines and its sub-tasks). */
  end: number
}

/** What `insertTask` writes. */
export interface NewSpecTask {
  title: string
  /**
   * The title is the Markdown of a task line, as `readSpecTasks` gave it, and is written as it is. Left out, the title is
   * a person's plain words: a sign that Markdown would read is written so that it stays a sign.
   */
  titleMarkdown?: boolean
  /** The task to put it under; null or left out for the top level. */
  parentId?: string | null
  /** The sibling to put it after (after that sibling's sub-tasks); left out for the end of its parent (or of the plan). */
  afterId?: string | null
  /** Before the first task of the plan, at the top level; not together with `parentId` or `afterId`. */
  first?: boolean
  /** The id to write; left out for the next free id at that level (none when its siblings have none). */
  id?: string
  state?: TaskStateChar
  optional?: boolean
  /** Meta lines to write under it, in order (`Item`, `Requirements` …). */
  meta?: Readonly<Record<string, string>> | ReadonlyArray<readonly [string, string]>
  /**
   * Its detail lines, as `readSpecTasks` gives them (`details`: the Markdown of each line without its bullet). They are
   * written between the task line and its meta lines, each with a `-`. An empty one is left out.
   */
  details?: readonly string[]
}

/** The grammar's meta keys (`specTaskMetaEdit`): a letter, then letters, digits, spaces and hyphens, at most 40. */
const META_KEY = /^[A-Za-z][A-Za-z0-9 -]{0,39}$/
const TASK_ID = /^\d+(?:\.\d+)*$/
/** The grammar's `DETAIL_BULLET`. */
const DETAIL_BULLET = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/
const DONE = new Set(['x', 'X'])

type KnownKey = 'requirements' | 'depends'
const KNOWN_KEYS: Record<string, KnownKey> = { requirements: 'requirements', requirement: 'requirements', depends: 'depends', 'depends on': 'depends' }

/** A meta key as both readers compare keys: trimmed, lower-cased, spaces collapsed. */
function normalKey(key: string): string {
  return key.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** Whether a written key is this key: a known key by any of its names (`Requirement`, `Requirements`), any other key without regard to case. */
function sameMetaKey(written: string, key: string): boolean {
  const known = KNOWN_KEYS[normalKey(key)]
  if (known) return KNOWN_KEYS[normalKey(written)] === known
  return normalKey(written) === normalKey(key)
}

/** A value as the grammar writes one (`specTaskMetaEdit`): line breaks, underscores and backticks dropped, trimmed. */
function cleanMetaValue(value: string): string {
  return value.replace(/[\r\n_`]/g, '').trim()
}

// ─────────────────────────────────────────────────────────────────────────────
// Walking the task lists

/** A line of a task list: its list's index among the document's blocks and position, and its index in the list. */
interface LineRef {
  block: number
  listPos: number
  index: number
}

interface MetaEntry extends LineRef {
  key: string
  value: string
  pos: number
  /** A person typed it: the document holds it as a list line in italics (`typedMeta`). */
  typed?: true
}

interface TaskEntry {
  writtenId: string | null
  /** Set when it needs no line number: the first task with its written id. */
  id: string | undefined
  node: ProseMirrorNode
  pos: number
  /** The index of its task list among the document's blocks, the list's position, and its index in the list. */
  block: number
  listPos: number
  index: number
  indent: number
  optional: boolean
  parent: TaskEntry | undefined
  /** Its list is one that a pending suggestion adds. */
  waiting: boolean
  children: TaskEntry[]
  meta: MetaEntry[]
  /** The detail lines it owns. */
  details: LineRef[]
  /** The last index of its list it owns. */
  endIndex: number
  /** The last line of its own block (before its first sub-task): a line of a task list, or fenced code at the margin after it. A new meta line goes after it. */
  ownLast: LineRef | BlockRef
}

/** A top-level block: its index among the document's blocks, and its position. */
interface BlockRef {
  block: number
  pos: number
}

interface TaskWalk {
  tasks: TaskEntry[]
  byPos: Map<number, TaskEntry>
}

const walks = new WeakMap<ProseMirrorNode, TaskWalk>()

/** A detail line the grammar skips without closing any task: a box it does not read as a task (`CHECKBOX_LIKE`). */
function isCheckboxLike(line: ProseMirrorNode): boolean {
  if (!/^[-*+]$/.test(String(line.attrs.marker ?? ''))) return false
  const first = line.firstChild
  if (!first?.isText || first.marks.length) return false
  return /^\[[^\]\n]{0,3}\](?!\()/.test(first.text ?? '')
}

/**
 * A meta line as a person types it, or undefined: the editor makes `_Depends: 9_` a list line whose words are in italics,
 * and the Markdown of that line is the meta line that every other reader of the file takes it for.
 */
function typedMeta(line: ProseMirrorNode): { key: string; value: string } | undefined {
  if (!/^[-*+]?$/.test(String(line.attrs.marker ?? '')) || !line.firstChild?.marks.some((mark) => mark.type.name === N.italic)) return undefined
  const content = (line.toJSON() as { content: InlineJSON[] }).content
  return metaLine(writeInline(content, { singleLine: true, eol: '\n' }).trim())
}

function walkTasks(doc: ProseMirrorNode): TaskWalk {
  const cached = walks.get(doc)
  if (cached) return cached
  const seen = new Set<string>()
  const tasks = walkLists(doc, false, seen)
  let waits = false
  doc.forEach((block) => (waits ||= isWaiting(block)))
  // after the plan's own, so that a line of the plan keeps its id when a suggestion writes the same one
  if (waits) tasks.push(...walkLists(doc, true, seen))
  tasks.sort((a, b) => a.pos - b.pos)
  const walk = { tasks, byPos: new Map(tasks.map((task) => [task.pos, task])) }
  walks.set(doc, walk)
  return walk
}

/** Whether a pending suggestion adds this whole block. */
const isWaiting = (block: ProseMirrorNode): boolean => blockSuggestionOf(block)?.kind === 'insert'

/** The tasks of the plan's own lists, read as if no suggestion waited (`waiting` false), or of the lists that suggestions add. */
function walkLists(doc: ProseMirrorNode, waiting: boolean, seen: Set<string>): TaskEntry[] {
  const tasks: TaskEntry[] = []
  let stack: TaskEntry[] = []
  doc.forEach((block, offset, b) => {
    if (isWaiting(block) !== waiting) {
      // the plan's lists go on after a block that is not in the Markdown; a suggested list ends at any other block
      if (waiting) stack = []
      return
    }
    const type = block.type.name
    if (type === N.specTaskList) {
      const listPos = offset
      const close = (keep: (open: TaskEntry) => boolean, index: number) => {
        while (stack.length && !keep(stack[stack.length - 1]!)) {
          const open = stack.pop()!
          if (open.block === b) open.endIndex = index - 1
        }
      }
      block.forEach((line, lineOffset, index) => {
        const pos = listPos + 1 + lineOffset
        const lineType = line.type.name
        const ref: LineRef = { block: b, listPos, index }
        // Every open task without sub-tasks yet runs to this line (the grammar's own block of a task).
        const reach = () => {
          for (const open of stack) if (!open.children.length) open.ownLast = ref
        }
        if (lineType === N.specCodeBlock || (lineType === N.specListLine && isCheckboxLike(line))) return reach()
        const indent = indentOf(taskLineIndent(lineType, line.attrs))
        close((open) => open.indent < indent, index)
        if (lineType === N.specTaskItem) {
          const parent = stack[stack.length - 1]
          const writtenId = typeof line.attrs.id === 'string' && TASK_ID.test(line.attrs.id) ? line.attrs.id : null
          const first = writtenId !== null && !seen.has(writtenId)
          if (writtenId !== null) seen.add(writtenId)
          const entry: TaskEntry = {
            writtenId,
            id: first ? writtenId! : undefined,
            node: line,
            pos,
            block: b,
            listPos,
            index,
            indent,
            optional: line.attrs.optional === true || parent?.optional === true,
            parent,
            waiting,
            children: [],
            meta: [],
            details: [],
            endIndex: block.childCount - 1,
            ownLast: ref,
          }
          parent?.children.push(entry)
          tasks.push(entry)
          stack.push(entry)
          return
        }
        const owner = stack[stack.length - 1]
        if (!owner) return
        reach()
        const typed = lineType === N.specListLine ? typedMeta(line) : undefined
        if (lineType === N.specMetaLine) owner.meta.push({ key: String(line.attrs.key ?? ''), value: String(line.attrs.value ?? ''), pos, ...ref })
        else if (typed) owner.meta.push({ key: typed.key, value: typed.value, pos, typed: true, ...ref })
        else owner.details.push(ref)
      })
      // Tasks still open own the rest of their list.
      for (const open of stack) if (open.block === b) open.endIndex = block.childCount - 1
      return
    }
    // Fenced code is transparent (and part of the own block of an open task), and so are the blank
    // lines at the start; any other block ends every open task.
    if (type === N.specCodeBlock) {
      for (const open of stack) if (!open.children.length) open.ownLast = { block: b, pos: offset }
      return
    }
    if (type === N.paragraph && block.childCount === 0) return
    stack = []
  })
  return tasks
}

/** The line (0-based) each task-list line starts on, and the lines themselves, of the Markdown the document serializes to. */
interface DocLines {
  texts: string[]
  lineOf: (line: LineRef) => number
}

const docLines = new WeakMap<ProseMirrorNode, DocLines>()

/** The document's Markdown lines; `json` is its JSON when the caller gave JSON (made from the node otherwise). */
function linesOf(doc: ProseMirrorNode, json?: JSONContent): DocLines {
  const cached = docLines.get(doc)
  if (cached) return cached
  const source = json ?? (doc.toJSON() as JSONContent)
  const { markdown, lines } = serializeDocumentLines(source, specDocMetaOf(source))
  const texts = splitLines(markdown).map((line) => line.text)
  if (texts[0]?.startsWith('\uFEFF')) texts[0] = texts[0].slice(1)
  const blocks = source.content ?? []
  const result: DocLines = {
    texts,
    lineOf: (line) => lines.get(blocks[line.block]!.content![line.index]!) ?? 0,
  }
  docLines.set(doc, result)
  return result
}

/** Every task's id: the ones `walkTasks` could not give need line numbers. */
function idsOf(doc: ProseMirrorNode, walk: TaskWalk, json?: JSONContent): Map<TaskEntry, string> {
  const ids = new Map<TaskEntry, string>()
  const lines = walk.tasks.some((task) => task.id === undefined && !task.waiting) ? linesOf(doc, json) : undefined
  for (const task of walk.tasks) {
    if (task.id !== undefined) ids.set(task, task.id)
    else if (task.waiting) ids.set(task, `s${task.pos}`)
    else {
      const number = lines!.lineOf(task) + 1
      ids.set(task, task.writtenId === null ? `t${number}` : `${task.writtenId}@${number}`)
    }
  }
  return ids
}

function isProseMirrorNode(doc: unknown): doc is ProseMirrorNode {
  return typeof (doc as ProseMirrorNode).toJSON === 'function' && typeof (doc as ProseMirrorNode).nodeSize === 'number'
}

/** Any spec document's JSON as a ProseMirror node: the steering schema holds every node of every kind (front matter optional). */
function toNode(doc: JSONContent | ProseMirrorNode): ProseMirrorNode {
  return isProseMirrorNode(doc) ? doc : specSchema('steering').nodeFromJSON(doc)
}

// ─────────────────────────────────────────────────────────────────────────────
// The reader

/** The tasks of a spec document's task lists, in document order (SPC-10, SPC-13), with those of pending suggestions (`waiting`). */
export function readSpecTasks(doc: JSONContent | ProseMirrorNode): SpecTaskNode[] {
  // JSON the caller gave is written as given; a node's JSON is made only when its lines are not cached.
  const json = isProseMirrorNode(doc) ? undefined : doc
  const node = toNode(doc)
  const walk = walkTasks(node)
  if (!walk.tasks.length) return []
  const lines = linesOf(node, json)
  const ids = idsOf(node, walk, json)
  return walk.tasks.map((task) => {
    // a waiting line has no line in the Markdown: what it says is read from the document
    const text = (line: LineRef) => (task.waiting ? node.child(line.block).child(line.index).textContent : (lines.texts[lines.lineOf(line)] ?? ''))
    const meta: Record<string, string[]> = {}
    const requirements: string[] = []
    const depends: string[] = []
    for (const entry of task.meta) {
      // The key and value as the Markdown holds them (the grammar reads the text).
      const written = metaLine(text(entry)) ?? { key: entry.key, value: entry.value }
      const key = normalKey(written.key)
      ;(meta[key] ??= []).push(written.value.trim())
      const known = KNOWN_KEYS[key]
      if (known === 'requirements') requirements.push(...specIdList(written.value))
      else if (known === 'depends') depends.push(...specIdList(written.value))
    }
    const own = node.child(task.block)
    const lastLine = own.child(task.endIndex)
    let end = task.listPos + 1
    own.forEach((child, offset, index) => {
      if (index === task.endIndex) end = task.listPos + 1 + offset + lastLine.nodeSize
    })
    const item = meta.item?.find((value) => value)
    return {
      id: ids.get(task)!,
      writtenId: task.writtenId,
      state: (TASK_STATES as readonly string[]).includes(String(task.node.attrs.state)) ? (task.node.attrs.state as TaskStateChar) : ' ',
      optional: task.optional,
      title: (task.waiting ? text(task) : (taskLine(text(task))?.title ?? '')).trim(),
      parentId: task.parent ? ids.get(task.parent)! : null,
      children: task.children.map((child) => ids.get(child)!),
      meta,
      requirements,
      depends,
      details: task.details.map((line) => text(line).replace(DETAIL_BULLET, '').trim()),
      itemKey: item ?? null,
      line: lines.lineOf(task) + 1,
      waiting: task.waiting,
      pos: task.pos,
      end,
    }
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// The edits

/** The task of a document an id names, as `readSpecTasks` gives it. */
function taskById(doc: ProseMirrorNode, taskId: string): TaskEntry | undefined {
  const walk = walkTasks(doc)
  if (TASK_ID.test(taskId)) return walk.tasks.find((task) => task.id === taskId)
  if (!/^[ts]\d+$|^\d+(?:\.\d+)*@\d+$/.test(taskId) || !walk.tasks.some((task) => task.id === undefined)) return undefined
  const ids = idsOf(doc, walk)
  return walk.tasks.find((task) => ids.get(task) === taskId)
}

/** Where a task line of `tr.before` is in the transaction's document now, if it is still there. */
function mappedTaskPos(tr: Transaction, task: TaskEntry): number | undefined {
  // The line is still there when its two ends map to the two ends of a line node (an insertion right before it moves both).
  const start = tr.mapping.map(task.pos, 1)
  const end = tr.mapping.map(task.pos + task.node.nodeSize, -1)
  const node = tr.doc.nodeAt(start)
  return node && node.type.name === N.specTaskItem && end - start === node.nodeSize ? start : undefined
}

/**
 * The task an id names, in the transaction's document now. Ids name the tasks of the document as the
 * transaction found it (`tr.before`), so a batch of edits in one transaction can use the ids one
 * `readSpecTasks` call gave, even after an earlier edit added lines above them. An id that names no
 * task still there names a task the transaction added (one no line of `tr.before` maps to), by its id
 * in the document now: the id `insertTask` returned, for one. A generated id (`t<line>`, `<id>@<line>`)
 * names a line, so a new task without an id is named by it only while no edit moves its line and no
 * task of `tr.before` still has that id.
 */
function resolveTask(tr: Transaction, taskId: string): TaskEntry | undefined {
  const before = tr.before
  const found = taskById(before, taskId)
  if (tr.doc === before) return found
  const walk = walkTasks(tr.doc)
  const pos = found && mappedTaskPos(tr, found)
  if (pos !== undefined) return walk.byPos.get(pos)
  const added = taskById(tr.doc, taskId)
  if (!added) return undefined
  for (const task of walkTasks(before).tasks) if (mappedTaskPos(tr, task) === added.pos) return undefined
  return added
}

/** Set a task's state character. False when no task has that id. `'x'` on a `[X]` task leaves the author's capital. */
export function setTaskState(tr: Transaction, taskId: string, state: TaskStateChar): boolean {
  if (!(TASK_STATES as readonly string[]).includes(state)) throw new RangeError(`"${String(state)}" is not a task state`)
  const task = resolveTask(tr, taskId)
  if (!task) return false
  const current = String(task.node.attrs.state)
  if (current === state || (DONE.has(current) && DONE.has(state))) return true
  tr.setNodeAttribute(task.pos, 'state', state)
  return true
}

/**
 * Write a task's `_<key>: <value>_` line, or remove its lines of that key (`null`). An existing line
 * of the key (a known key by any of its names) gets the value; otherwise a new line goes after the
 * task's own lines, before its first sub-task, indented like its other meta lines (as the grammar's
 * `specTaskMetaEdit` writes it). The value is cleaned as the grammar cleans it. False when no task has
 * that id; throws for a key the grammar does not read.
 */
export function setTaskMeta(tr: Transaction, taskId: string, key: string, value: string | null): boolean {
  const name = key.trim()
  if (!META_KEY.test(name)) throw new RangeError(`"${key}" is not a tasks.md meta key`)
  const task = resolveTask(tr, taskId)
  if (!task) return false
  const own = task.meta.filter((entry) => sameMetaKey(entry.key, name))
  if (value === null) {
    for (const entry of [...own].sort((a, b) => b.pos - a.pos)) removeLines(tr, tr.doc.resolve(entry.pos).before(), [entry.pos])
    return true
  }
  const clean = cleanMetaValue(value)
  const first = own[0]
  if (first) {
    if (first.value === clean) return true
    if (first.typed) {
      const line = tr.doc.nodeAt(first.pos)!
      const { marker, indent, gap } = line.attrs
      tr.replaceWith(first.pos, first.pos + line.nodeSize, tr.doc.type.schema.nodes[N.specMetaLine]!.create({ key: first.key, value: clean, bullet: marker, indent, gap }))
    } else tr.setNodeAttribute(first.pos, 'value', clean)
    return true
  }
  const last = task.ownLast
  const metaIndent = task.meta[0] ? leadingWhitespaceOf(tr.doc.nodeAt(task.meta[0].pos)!) : undefined
  const indent = metaIndent ?? leadingWhitespaceOf(task.node) + '  '
  const line = tr.doc.type.schema.nodes[N.specMetaLine]!.create({ key: name, value: clean, bullet: '-', indent })
  if ('listPos' in last) insertLines(tr, last.listPos, tr.doc.nodeAt(last.listPos)!, last.index, [line])
  else insertAfterBlock(tr, last, line, `${indent}- _${name}: ${clean}_`)
  return true
}

/**
 * Write a new task line (and its meta lines): after `afterId`'s sub-tasks, else at the end of
 * `parentId`'s, else with `first` before the plan's first task, else at the end of the plan (a new task list at the end of the document when there is
 * none). A list that a pending suggestion adds or takes out is no place for it unless `parentId` or `afterId` names a task
 * there: the line would come and go with the suggestion. Its id is `id`, or the next free id at its level; its marker and
 * indentation are its siblings'. Returns its id as `readSpecTasks` of the transaction's document gives it, or null when
 * `parentId` or `afterId` names no task, or `afterId` is not under `parentId`.
 */
export function insertTask(tr: Transaction, task: NewSpecTask): string | null {
  if (task.id !== undefined && !TASK_ID.test(task.id)) throw new RangeError(`"${task.id}" is not a task id`)
  if (task.state !== undefined && !(TASK_STATES as readonly string[]).includes(task.state)) throw new RangeError(`"${String(task.state)}" is not a task state`)
  const meta = Array.isArray(task.meta) ? (task.meta as ReadonlyArray<readonly [string, string]>) : Object.entries(task.meta ?? {})
  for (const [key] of meta) if (!META_KEY.test(key.trim())) throw new RangeError(`"${key}" is not a tasks.md meta key`)

  const after = task.afterId ? resolveTask(tr, task.afterId) : undefined
  if (task.afterId && !after) return null
  const named = task.parentId ? resolveTask(tr, task.parentId) : undefined
  if (task.parentId && !named) return null
  if (after && task.parentId !== undefined && (named?.pos ?? null) !== (after.parent?.pos ?? null)) return null
  const parent = after ? after.parent : named

  const walk = walkTasks(tr.doc)
  const level = parent ? parent.children : walk.tasks.filter((entry) => !entry.parent)
  const siblings = parent || after ? level : level.filter((entry) => blockSuggestionOf(tr.doc.child(entry.block)) === null)
  const before = task.first && !after && !parent ? siblings[0] : undefined
  const reference = before ?? after ?? siblings[siblings.length - 1]
  const schema = tr.doc.type.schema
  const id = task.id ?? nextFreeId(walk, parent, level)
  const indentText = reference ? leadingWhitespaceOf(reference.node) : parent ? leadingWhitespaceOf(parent.node) + '  ' : ''
  // A sibling's marker (the next number of an ordered one, but not before it); a first sub-task's parent's bullet.
  const marker = before ? String(before.node.attrs.marker) : reference ? nextMarker(reference.node.attrs.marker) : /^[-*+]$/.test(String(parent?.node.attrs.marker)) ? String(parent!.node.attrs.marker) : '-'
  const title = task.title.replace(/[\r\n]+/g, ' ').trim()
  const taskAttrs = { state: task.state ?? ' ', optional: task.optional === true, id, idDot: null, marker, indent: indentText }
  const lines = [
    task.titleMarkdown && title ? schema.nodeFromJSON({ type: N.specTaskItem, attrs: taskAttrs, content: parseInline(title) }) : schema.nodes[N.specTaskItem]!.create(taskAttrs, title ? schema.text(title) : null),
    ...(task.details ?? []).flatMap((detail) => {
      const words = detail.replace(/[\r\n]+/g, ' ').trim()
      // the line's Markdown is read as Markdown: plain text would come out with a backslash before each of its signs
      return words ? [schema.nodeFromJSON({ type: N.specListLine, attrs: { marker: '-', indent: indentText + '  ' }, content: parseInline(words) })] : []
    }),
    ...meta.map(([key, value]) => schema.nodes[N.specMetaLine]!.create({ key: key.trim(), value: cleanMetaValue(value), bullet: '-', indent: indentText + '  ' })),
  ]

  // After the lines the sibling (or the parent) owns in its list: its meta and detail lines and sub-tasks.
  const anchor = after ?? parent ?? reference
  let pos: number
  if (anchor) {
    const list = tr.doc.nodeAt(anchor.listPos)!
    pos = insertLines(tr, anchor.listPos, list, before ? before.index - 1 : anchor.endIndex, lines)
  } else {
    pos = tr.doc.content.size + 1
    tr.insert(tr.doc.content.size, schema.nodes[N.specTaskList]!.create(null, Fragment.from(withGaps(lines, eolOf(tr.doc)))))
  }
  const inserted = walkTasks(tr.doc).byPos.get(pos)
  if (!inserted) return null
  return idsOf(tr.doc, walkTasks(tr.doc)).get(inserted) ?? null
}

/** Remove a task line, with the lines it owns in its task list (its meta and detail lines and sub-tasks). False when no task has that id. */
export function removeTask(tr: Transaction, taskId: string): boolean {
  const task = resolveTask(tr, taskId)
  if (!task) return false
  const list = tr.doc.nodeAt(task.listPos)!
  const positions: number[] = []
  list.forEach((_line, offset, index) => {
    if (index >= task.index && index <= task.endIndex) positions.push(task.listPos + 1 + offset)
  })
  removeLines(tr, task.listPos, positions)
  return true
}

/**
 * Remove the task line at `pos` and the meta lines that say something about it (its work item, its requirements, what it
 * waits for): left behind, they would speak of the task above. Its detail lines and sub-tasks stay. False when no task line
 * stands there.
 */
export function removeTaskLine(tr: Transaction, pos: number): boolean {
  const task = walkTasks(tr.doc).byPos.get(pos)
  if (!task) return false
  removeLines(tr, task.listPos, [pos, ...task.meta.filter((meta) => meta.listPos === task.listPos).map((meta) => meta.pos)].sort((a, b) => a - b))
  return true
}

/** Remove the meta line at `pos` (`_Depends: 2_`), as `setTaskMeta` with `null` does for all lines of a key. */
export function removeMetaLine(tr: Transaction, pos: number): Transaction {
  removeLines(tr, tr.doc.resolve(pos).before(), [pos])
  return tr
}

/**
 * Delete a selection that starts in one line of a task list and ends in a later task line of the same list, as a person
 * means it: the text goes, one of the two lines stays with the text that is left, and the line that goes takes its meta
 * lines along, so that a task never gets the work item or the requirements of another. The first line stays, with its meta
 * lines, unless the selection starts before its text and text of the last line is left: then the last one does.
 * Returns where the cursor belongs, or null when the selection is another one.
 */
export function deleteAcrossTasks(tr: Transaction, from: number, to: number): number | null {
  const $from = tr.doc.resolve(from)
  const $to = tr.doc.resolve(to)
  const list = $from.node(-1)
  if (!list || list.type.name !== N.specTaskList || $from.parent === $to.parent) return null
  if ($to.depth !== $from.depth || $to.node(-1) !== list || $to.before(-1) !== $from.before(-1) || $to.parent.type.name !== N.specTaskItem) return null
  if ($from.parent.type.name !== N.specTaskItem && $from.parent.type.name !== N.specListLine) return null
  const listPos = $from.before(-1)
  const walk = walkTasks(tr.doc)
  const last = walk.byPos.get($to.before())
  if (!last) return null
  const rest = $to.parent.content.cut($to.parentOffset)
  const lastStays = $from.parentOffset === 0 && rest.size > 0
  const first = walk.byPos.get($from.before()) ?? walk.tasks.filter((task) => task.listPos === listPos && task.index < $from.index(-1)).at(-1)
  const kept = new Set((lastStays ? last : first)?.meta.map((meta) => meta.pos))
  const gone = (lastStays ? walk.byPos.get($from.before()) : last)?.meta.filter((meta) => meta.listPos === listPos).map((meta) => meta.pos) ?? []
  const lines: number[] = []
  list.forEach((_line, offset, index) => {
    const pos = listPos + 1 + offset
    if ((index >= $from.index(-1) && index <= $to.index(-1) && !kept.has(pos)) || gone.includes(pos)) lines.push(pos)
  })
  const stays = lastStays ? $to.before() : $from.before()
  const remove = lines.filter((pos) => pos !== stays)
  const start = tr.steps.length
  if (lastStays) tr.delete($to.start(), to)
  else {
    tr.delete(from, $from.end())
    if (rest.size > 0) tr.insert(from, rest)
  }
  const mapped = remove.map((pos) => tr.mapping.slice(start).map(pos, 1))
  const cursor = lastStays ? $to.start() : from
  const text = tr.steps.length
  removeLines(tr, listPos, mapped)
  return tr.mapping.slice(text).map(cursor)
}

// ─────────────────────────────────────────────────────────────────────────────
// Lines in a task list, with the text between them

function leadingWhitespaceOf(line: ProseMirrorNode): string {
  return taskLineIndent(line.type.name, line.attrs)
}

/** The next free id under a parent (or at the top level): one more than its siblings' largest; none when its siblings have ids and none of them is numbered. */
function nextFreeId(walk: TaskWalk, parent: TaskEntry | undefined, siblings: readonly TaskEntry[]): string | null {
  if (parent && parent.writtenId === null) return null
  if (siblings.length && siblings.every((sibling) => sibling.writtenId === null)) return null
  const prefix = parent ? parent.writtenId + '.' : ''
  let next = 1
  for (const sibling of siblings) {
    const id = sibling.writtenId
    if (id === null || !id.startsWith(prefix)) continue
    const rest = id.slice(prefix.length)
    if (/^\d+$/.test(rest)) next = Math.max(next, Number(rest) + 1)
  }
  const taken = new Set(walk.tasks.map((entry) => entry.writtenId))
  while (taken.has(prefix + next)) next++
  return prefix + next
}

/** A sibling's marker: the same bullet, or the next number of an ordered marker (`3.` after `2.`). */
function nextMarker(marker: unknown): string {
  const text = typeof marker === 'string' ? marker : '-'
  const ordered = /^(\d{1,9})([.)])$/.exec(text)
  if (ordered) return `${Math.min(Number(ordered[1]) + 1, 999_999_999)}${ordered[2]}`
  return /^[-*+]$/.test(text) ? text : '-'
}

function countNewlines(text: string): number {
  let count = 0
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) count++
  return count
}

/** The first line ending of a gap, or undefined. */
function lineEndingOf(gap: unknown): string | undefined {
  if (typeof gap !== 'string') return undefined
  const at = gap.indexOf('\n')
  if (at === -1) return undefined
  return at > 0 && gap[at - 1] === '\r' ? '\r\n' : '\n'
}

/** The document's line ending, as its sources show it. */
function eolOf(doc: ProseMirrorNode): string {
  let eol: string | undefined
  doc.descendants((node) => {
    if (eol !== undefined) return false
    eol = lineEndingOf(node.attrs.gap) ?? lineEndingOf(node.attrs.src)
    return eol === undefined && (node.type.name === N.doc || node.type.name === N.specTaskList || node.type.name === N.bulletList || node.type.name === N.orderedList)
  })
  return eol ?? '\n'
}

/** New lines with a line ending after each but the last (the last takes the gap of the line it follows). */
function withGaps(lines: readonly ProseMirrorNode[], eol: string, lastGap: string | null = null): ProseMirrorNode[] {
  return lines.map((line, k) => line.type.create({ ...line.attrs, gap: k < lines.length - 1 ? eol : lastGap }, line.content, line.marks))
}

/**
 * Insert lines into a task list after its line `afterIndex` (-1: before its first), as a text edit
 * would: the line before keeps its line ending, and the last new line takes what followed it (its
 * blank lines), so the blank lines stay where they were. Returns the position of the first new line.
 */
function insertLines(tr: Transaction, listPos: number, list: ProseMirrorNode, afterIndex: number, lines: readonly ProseMirrorNode[]): number {
  if (afterIndex < 0) {
    const eol = lineEndingOf(list.child(0).attrs.gap) ?? lineEndingOf(list.attrs.gap) ?? eolOf(tr.doc)
    tr.insert(listPos + 1, Fragment.from(withGaps(lines, eol, eol)))
    return listPos + 1
  }
  let prevPos = listPos + 1
  list.forEach((_line, offset, index) => {
    if (index === afterIndex) prevPos = listPos + 1 + offset
  })
  const prev = list.child(afterIndex)
  const isLast = afterIndex === list.childCount - 1
  const gap = typeof prev.attrs.gap === 'string' && prev.attrs.gap.includes('\n') ? (prev.attrs.gap as string) : undefined
  const eol = lineEndingOf(gap) ?? lineEndingOf(list.attrs.gap) ?? eolOf(tr.doc)
  const at = prevPos + prev.nodeSize
  tr.insert(at, Fragment.from(withGaps(lines, eol, isLast ? null : (gap ?? eol))))
  if (prev.attrs.gap !== eol) tr.setNodeAttribute(prevPos, 'gap', eol)
  return at
}

const ORDERED_MARKER = /^(\d{1,9})([.)])$/

/** Whether a blank line is written after a line of a task list. */
const blankAfter = (line: ProseMirrorNode): boolean => typeof line.attrs.gap === 'string' && countNewlines(line.attrs.gap) > 1

/**
 * Enter in a list line of a task list (a step of a task, or a criterion of a list that holds meta lines, such as quality
 * targets): the text from `offset` on goes to a new line of the same kind, which stands after the meta lines that belong
 * to the line (those indented deeper). A numbered line gives the next number, and the numbers that go on from it at its
 * level move up by one. Lines with a blank line between them stay so. Returns the position of the new line, or null when
 * no list line of a task list stands at `pos`.
 */
export function splitListLine(tr: Transaction, pos: number, offset: number): number | null {
  const $line = tr.doc.resolve(pos)
  const list = $line.parent
  const line = list.maybeChild($line.index())
  if (list.type.name !== N.specTaskList || line?.type.name !== N.specListLine || $line.nodeAfter !== line) return null
  const listPos = $line.before()
  const index = $line.index()
  const depth = leadingWhitespaceOf(line).length
  const isSibling = (other: ProseMirrorNode | null): boolean => other?.type.name === N.specListLine && leadingWhitespaceOf(other).length === depth
  let last = index
  while (last + 1 < list.childCount && list.child(last + 1).type.name === N.specMetaLine && leadingWhitespaceOf(list.child(last + 1)).length > depth) last++

  const marker = typeof line.attrs.marker === 'string' ? line.attrs.marker : ''
  const next = marker ? nextMarker(marker) : ''
  // the lines that go on counting from this one
  const ordered = ORDERED_MARKER.exec(marker)
  if (ordered) {
    let number = Number(ordered[1]) + 1
    let at = listPos + 1
    list.forEach((other, offsetOf, i) => {
      if (i > last && number > 0) {
        const found = isSibling(other) ? ORDERED_MARKER.exec(String(other.attrs.marker)) : null
        if (found && Number(found[1]) === number && found[2] === ordered[2]) {
          at = listPos + 1 + offsetOf
          tr.setNodeAttribute(at, 'marker', nextMarker(other.attrs.marker))
          number++
        } else if (isSibling(other) || leadingWhitespaceOf(other).length < depth) number = 0
      }
    })
  }

  const above = list.maybeChild(index - 1)
  const below = list.maybeChild(last + 1)
  const isLoose = below ? isSibling(below) && blankAfter(list.child(last)) : last > index ? blankAfter(line) : above !== null && blankAfter(above)
  const moved = line.content.cut(offset)
  if (moved.size > 0) tr.delete(pos + 1 + offset, pos + 1 + line.content.size)
  const at = insertLines(tr, listPos, tr.doc.nodeAt(listPos)!, last, [line.type.create({ marker: next, indent: line.attrs.indent }, moved)])
  if (isLoose) {
    const eol = eolOf(tr.doc)
    const before = tr.doc.resolve(at).nodeBefore!
    tr.setNodeAttribute(at - before.nodeSize, 'gap', eol + eol)
  }
  return at
}

/** Take a line out of its task list; the paragraph that takes the place of an empty last one stands after the list. Returns the paragraph's position. */
export function leaveList(tr: Transaction, pos: number): number {
  const $line = tr.doc.resolve(pos)
  const listPos = $line.before()
  const paragraph = tr.doc.type.schema.nodes[N.paragraph]!.create()
  const isOnly = $line.parent.childCount === 1
  tr.insert($line.after(), paragraph)
  removeLines(tr, listPos, [pos])
  return isOnly ? listPos : listPos + tr.doc.nodeAt(listPos)!.nodeSize
}

/**
 * A meta line right after fenced code at the margin, where the grammar's `specTaskMetaEdit` writes it
 * when the code ends a task's own block: the first line of the task list that starts on the next
 * line, or a task list of its own. That list carries its own source, so the text around it stays
 * as it was (one line ending after the fence, the fence's blank lines after the new line).
 */
function insertAfterBlock(tr: Transaction, ref: BlockRef, line: ProseMirrorNode, text: string): void {
  const code = tr.doc.child(ref.block)
  const gap = typeof code.attrs.gap === 'string' ? (code.attrs.gap as string) : undefined
  const eol = lineEndingOf(gap) ?? eolOf(tr.doc)
  const after = ref.pos + code.nodeSize
  const next = ref.block + 1 < tr.doc.childCount ? tr.doc.child(ref.block + 1) : undefined
  if (next?.type.name === N.specTaskList && gap === eol) {
    tr.insert(after + 1, line.type.create({ ...line.attrs, gap: eol }, line.content, line.marks))
    return
  }
  const schema = tr.doc.type.schema
  const draft = schema.nodes[N.specTaskList]!.create(null, line)
  const hash = nodeHash(draft.toJSON() as JSONContent)
  const list = schema.nodes[N.specTaskList]!.create(
    { src: text, srcHash: hash, gap: gap === undefined || !gap.includes('\n') ? '' : gap, srcNext: code.attrs.srcNext ?? END_OF_DOCUMENT },
    line,
  )
  tr.insert(after, list)
  tr.setNodeAttribute(ref.pos, 'gap', eol)
  tr.setNodeAttribute(ref.pos, 'srcNext', hash)
}

/**
 * Remove lines (by position, in order, all in one task list) as a text edit would, with the blank
 * lines around them: the line before them is followed by whichever of the two texts around the
 * removed lines held more line endings. A list left with no lines is removed, and an emptied
 * document gets an empty paragraph.
 */
function removeLines(tr: Transaction, listPos: number, positions: readonly number[]): void {
  const list = tr.doc.nodeAt(listPos)!
  const remove = new Set(positions)
  const kept: number[] = []
  const children: { pos: number; node: ProseMirrorNode; index: number }[] = []
  list.forEach((line, offset, index) => {
    const pos = listPos + 1 + offset
    children.push({ pos, node: line, index })
    if (!remove.has(pos)) kept.push(index)
  })
  if (!kept.length) {
    tr.delete(listPos, listPos + list.nodeSize)
    if (tr.doc.childCount === 0) tr.insert(0, tr.doc.type.schema.nodes[N.paragraph]!.create())
    return
  }
  // Each run of removed lines, last first, so earlier positions stay valid.
  const runs: { from: number; to: number }[] = []
  for (const child of children) {
    if (!remove.has(child.pos)) continue
    const run = runs[runs.length - 1]
    if (run && run.to === child.index - 1) run.to = child.index
    else runs.push({ from: child.index, to: child.index })
  }
  for (const run of runs.reverse()) {
    const first = children[run.from]!
    const last = children[run.to]!
    const before = children[run.from - 1]
    const hasNext = run.to < children.length - 1
    if (before && hasNext) {
      const lastGap = typeof last.node.attrs.gap === 'string' ? (last.node.attrs.gap as string) : ''
      const beforeGap = typeof before.node.attrs.gap === 'string' ? (before.node.attrs.gap as string) : ''
      if (countNewlines(lastGap) > countNewlines(beforeGap)) tr.setNodeAttribute(before.pos, 'gap', lastGap)
    }
    tr.delete(first.pos, last.pos + last.node.nodeSize)
  }
}
