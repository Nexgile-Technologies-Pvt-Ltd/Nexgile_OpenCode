/**
 * Work items and the task lines of a spec's `tasks.md` (SPC-10 steps 3 to 5), without a database: which line belongs
 * to which item, what a sync changes on each side, and the document edits that carry it out. generate.ts and sync.ts
 * read the live document and the records, ask these functions what to do, and apply the answer.
 *
 * - A linked line carries `_Item: NEX-12_`. Matching is by that key, never by the task's number, so renumbering or
 *   moving a task keeps its item. A key of another project, an unknown key, a key of an item that belongs to another
 *   document, or a key an earlier line already uses is no key: the line is "new" (generation gives it an item and
 *   rewrites its meta line, recording which key it was copied from).
 * - Task-owned fields of a linked item follow its line: title, parent (the item of the line it is indented under),
 *   requirement ids and the `_Depends:_` dependencies (origin `tasks`).
 * - Checkboxes follow status-mapping.ts. The mark a sync last saw or wrote is kept in the item's `task_ref.mark`, so a
 *   sync can tell a box ticked in the document (the mark differs from the one kept) from a status changed on the record
 *   (same mark, but the status no longer keeps it), and the two never loop.
 * - Canceled items have no line (a line of a canceled item is removed again). A linked line that disappears detaches
 *   its item; restoring an item, or an item made on the record for a spec, asks for a line (`task_ref.line` `wanted`, or
 *   no `task_ref` yet), which the sync inserts under the line of its parent with the next free id and its `_Item:` line.
 *   A parent whose line is written in the same sync comes before its sub-tasks. The new line names in `_Depends:_` what the
 *   one before it named, so that restoring an item does not take its dependencies away.
 * - A line of an item that holds today's behaviour (IMP-2) goes to the start of the plan: its tests come before the change.
 * - A `_Request:_` line follows the records: the keys of the item's requests to other projects that stand (sent, accepted
 *   or done, SGN-5). Whatever else people wrote on such a line stays after them.
 */
import { PROJECT_REQUEST_KEY_PATTERN, RequirementId, WORK_ITEM_KEY_PATTERN, WORK_ITEM_LIMITS, type WorkItemStatus } from '@nexgile/platform-client'
import { insertTask, readSpecTasks, removeTask, setTaskMeta, setTaskState, type CollabDocAdapter, type SpecTaskNode, type TaskStateChar } from '@nexgile/spec-editor'
import { tasksLeftOut } from '@nexgile/spec-model/scope'
import { cutToBytes } from './brief.ts'
import { chars } from './rules.ts'
import { initialStatusOf, keepsMark, markForStatus, statusFromMark } from './status-mapping.ts'

/** A transaction of `CollabDocAdapter.edit` (ProseMirror's). */
export type DocTransaction = Parameters<Parameters<CollabDocAdapter['edit']>[2]>[0]

/** What `work_items.task_ref` holds: the line (`taskId`), and what the sync keeps about it. */
export interface StoredTaskRef {
  specId: string
  documentId: string
  /** The task's id as written (`2.1`); follows renumbering. Empty until a line is written for the item. */
  taskId: string
  /** The checkbox the sync last saw on the line or wrote there. */
  mark?: TaskStateChar
  /**
   * `wanted`: the record asks for a line (a restored item, "Put back in tasks.md"). `writing`: a sync writes the line now
   * (or stopped on the way; the next one writes it), with the title, the parent and the criteria that the item has, so
   * these are the line's from here on.
   */
  line?: 'wanted' | 'writing'
  /**
   * The detail lines that the task had when its line was removed because the item was canceled (#1815). Restoring the
   * item writes them under its new line, so that the plan gets back what it said. Gone once a line is written.
   */
  details?: string[]
  /** The title that this line had, as its Markdown. While the item still has it, the new line gets it as it was. */
  title?: string
}

/** The detail lines of a task that is removed, to keep for its restore: whole lines, at most 64 KiB of them. */
const TASK_DETAILS_KEPT_BYTES = 65_536
function keptDetails(task: Pick<SpecTaskNode, 'details'>): string[] {
  const kept: string[] = []
  let bytes = 0
  for (const line of task.details) {
    if (!line.trim()) continue
    bytes += Buffer.byteLength(line, 'utf8') + 1
    if (bytes > TASK_DETAILS_KEPT_BYTES) break
    kept.push(line)
  }
  return kept
}

/** The item fields the planner reads. */
export interface PlanItem {
  id: string
  key: string
  status: WorkItemStatus
  title: string
  parentId: string | null
  requirementIds: string[]
  taskRef: StoredTaskRef | null
  pendingLink: boolean
  detached: boolean
  /** SGN-5: the keys of its requests to other projects that stand, by number (`NEX-R4`). */
  requests?: string[]
  /** JSY-2: its ticket in Jira sets the status; the box follows it. */
  statusInTicket?: boolean
  /** IMP-2: it holds today's behaviour with tests, so its new line goes before the spec's own tasks. */
  holds?: boolean
  /** The items that its line named in `_Depends:_` when it had one (origin `tasks`). */
  waitsFor?: string[]
}

// ---- reading lines ----

/** The key an `_Item:` value names, upper-cased, or null when it is not shaped like a key. */
export function lineKey(task: Pick<SpecTaskNode, 'itemKey'>): string | null {
  const value = task.itemKey?.trim().toUpperCase() ?? ''
  return WORK_ITEM_KEY_PATTERN.test(value) ? value : null
}

/** The title an item takes from its line: one line, at most 300 characters, never empty. */
export function titleOf(task: Pick<SpecTaskNode, 'title' | 'id'>): string {
  const text = task.title.replace(/\s+/g, ' ').trim()
  if (!text) return `Task ${task.id}`.slice(0, WORK_ITEM_LIMITS.titleChars)
  return chars(text) <= WORK_ITEM_LIMITS.titleChars ? text : [...text].slice(0, WORK_ITEM_LIMITS.titleChars - 1).join('') + '…'
}

/** The criterion ids of a line that an item may hold (well-formed, each once, at most 100). */
export function requirementsOf(task: Pick<SpecTaskNode, 'requirements'>): string[] {
  const out: string[] = []
  for (const id of task.requirements) if (RequirementId.safeParse(id).success && !out.includes(id)) out.push(id)
  return out.slice(0, WORK_ITEM_LIMITS.requirementIds)
}

/** The purpose a new item takes from its line's other lines (at most 16 KB). */
export function purposeOf(task: Pick<SpecTaskNode, 'details'>): string {
  return cutToBytes(task.details.filter((d) => d.trim()).join('\n'), WORK_ITEM_LIMITS.sectionBytes)
}

/** The values of a line's `_Request:_` lines, one by one. */
const requestValues = (task: Pick<SpecTaskNode, 'meta'>): string[] => (task.meta.request ?? []).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean)

/**
 * SGN-5: what the line of `item` should say under `_Request:_` when it says something else: the keys of its requests, then
 * whatever else people wrote there; null removes the line. Undefined when it is right as it is.
 */
export function requestLineOf(item: Pick<PlanItem, 'key' | 'requests'>, task: Pick<SpecTaskNode, 'meta'>): string | null | undefined {
  const written = requestValues(task)
  const own = `${item.key.slice(0, item.key.lastIndexOf('-'))}-R`
  const others = written.filter((v) => !(v.toUpperCase().startsWith(own) && PROJECT_REQUEST_KEY_PATTERN.test(v.toUpperCase())))
  const wanted = [...(item.requests ?? []), ...others]
  if (sameList(written, wanted) && (task.meta.request?.length ?? 0) <= 1) return undefined
  return wanted.length > 0 ? wanted.join(', ') : null
}

export interface LineLinks {
  /** Each linked line's item, by task id. */
  itemOfTask: Map<string, PlanItem>
  /** Each linked item's line, by item id. */
  taskOfItem: Map<string, SpecTaskNode>
  /** Lines without a valid key, in document order, with the key their `_Item:` line held (a copy). */
  unlinked: Array<{ task: SpecTaskNode; copiedFrom: string | null }>
}

/**
 * Which line belongs to which item. `items` are the items of this document (their `task_ref.documentId`); a line's key
 * counts when it is one of theirs and no earlier line has it.
 */
export function linkLines(tasks: readonly SpecTaskNode[], items: readonly PlanItem[]): LineLinks {
  const byKey = new Map(items.filter((i) => i.taskRef).map((i) => [i.key.toUpperCase(), i]))
  const itemOfTask = new Map<string, PlanItem>()
  const taskOfItem = new Map<string, SpecTaskNode>()
  const unlinked: LineLinks['unlinked'] = []
  for (const task of tasks) {
    const key = lineKey(task)
    const item = key ? byKey.get(key) : undefined
    if (item && !taskOfItem.has(item.id)) {
      itemOfTask.set(task.id, item)
      taskOfItem.set(item.id, task)
    } else {
      unlinked.push({ task, copiedFrom: key ?? (task.itemKey?.trim() ? task.itemKey.trim().slice(0, 40) : null) })
    }
  }
  return { itemOfTask, taskOfItem, unlinked }
}

// ---- document edits ----

export type DocOp =
  /** Write the line's checkbox (the line of the item with this key). */
  | { kind: 'mark'; key: string; mark: TaskStateChar }
  /** Remove the line of the item with this key, with the lines it owns. */
  | { kind: 'remove'; key: string }
  /** Write `_Item: <key>_` on the line `taskId` names (a line generation linked). */
  | { kind: 'link'; taskId: string; key: string }
  /**
   * A new line for an item: under the line of `parentKey`'s item (else at the end of the plan), with its `_Item:` line.
   * With `before` (IMP-2) it goes to the start of the plan, after the lines of these items that are there already.
   * `waitsFor`: what its `_Depends:_` line names, each item with the task id that its line had.
   */
  | { kind: 'insert'; itemId: string; key: string; title: string; parentKey: string | null; id?: string; mark: TaskStateChar; requirements: string[]; details?: readonly string[]; titleMarkdown?: boolean; requests?: string[]; before?: readonly string[]; waitsFor?: ReadonlyArray<{ key: string; taskId: string }> }
  /** Write `_Request: <value>_` on the line of the item with this key, or remove it (SGN-5). */
  | { kind: 'request'; key: string; value: string | null }

export interface DocOpsResult {
  /** The task ids of the lines inserted, by item id. */
  inserted: Map<string, string>
  /** The keys whose `_Item:` line was written (`link`). */
  linked: Set<string>
  /** The marks written, by key. */
  marked: Map<string, TaskStateChar>
}

/**
 * Carries out `ops` in one ProseMirror transaction, reading the lines as the transaction finds them (so a line is found
 * by its key even when people moved it since the plan was made). An op whose line is gone is skipped.
 */
export function applyDocOps(tr: DocTransaction, ops: readonly DocOp[]): DocOpsResult {
  const result: DocOpsResult = { inserted: new Map(), linked: new Set(), marked: new Map() }
  const tasks = readSpecTasks(tr.doc).filter((task) => !task.waiting)
  const lineOfKey = new Map<string, SpecTaskNode>()
  for (const task of tasks) {
    const key = lineKey(task)
    if (key && !lineOfKey.has(key)) lineOfKey.set(key, task)
  }
  const ids = new Set(tasks.map((t) => t.id))
  for (const op of ops) {
    if (op.kind === 'mark') {
      const line = lineOfKey.get(op.key.toUpperCase())
      if (line && setTaskState(tr, line.id, op.mark)) result.marked.set(op.key, op.mark)
    } else if (op.kind === 'link') {
      if (ids.has(op.taskId) && setTaskMeta(tr, op.taskId, 'Item', op.key)) result.linked.add(op.key)
    } else if (op.kind === 'request') {
      const line = lineOfKey.get(op.key.toUpperCase())
      // several such lines become one
      if (line && (op.value === null || (line.meta.request?.length ?? 0) > 1)) setTaskMeta(tr, line.id, 'Request', null)
      if (line && op.value !== null) setTaskMeta(tr, line.id, 'Request', op.value)
    }
  }
  for (const op of ops) {
    if (op.kind !== 'remove') continue
    const line = lineOfKey.get(op.key.toUpperCase())
    if (line) removeTask(tr, line.id)
  }
  for (const op of ops) {
    if (op.kind !== 'insert') continue
    // read again: the parent's line may be one of those just written
    const all = readSpecTasks(tr.doc)
    const lines = all.filter((t) => !t.waiting)
    const parentKey = op.parentKey?.toUpperCase()
    const parent = parentKey ? lines.find((t) => lineKey(t) === parentKey) : undefined
    const meta: Array<[string, string]> = []
    if (op.requirements.length) meta.push(['Requirements', op.requirements.join(', ')])
    const depends = dependsOf(op.waitsFor, all)
    if (depends) meta.push(['Depends', depends])
    meta.push(['Item', op.key])
    if (op.requests?.length) meta.push(['Request', op.requests.join(', ')])
    const taken = new Set(all.map((t) => t.writtenId))
    // the id the line had, when it is free and fits the level it goes to; else the next free id there
    const fits = (under: SpecTaskNode | undefined) => {
      if (!op.id || taken.has(op.id)) return false
      if (!under) return !op.id.includes('.')
      return under.writtenId !== null && op.id.startsWith(`${under.writtenId}.`) && !op.id.slice(under.writtenId.length + 1).includes('.')
    }
    const base = { title: op.title, state: op.mark, meta, ...(op.details?.length ? { details: op.details } : {}), ...(op.titleMarkdown ? { titleMarkdown: true } : {}) }
    const at = op.before && !parent ? startOfPlan(lines, op.before) : {}
    dropLeftKey(tr, lines, op.key)
    const id = (parent ? insertTask(tr, { ...base, parentId: parent.id, ...(fits(parent) ? { id: op.id } : {}) }) : null) ?? insertTask(tr, { ...base, ...('first' in at ? {} : { parentId: null }), ...at, ...(fits(undefined) ? { id: op.id } : {}) })
    if (id) result.inserted.set(op.itemId, id)
  }
  // a line that was written before one that it names
  for (const op of ops) {
    if (op.kind !== 'insert' || !op.waitsFor?.length) continue
    const all = readSpecTasks(tr.doc)
    const line = all.find((t) => !t.waiting && lineKey(t) === op.key.toUpperCase())
    const depends = dependsOf(op.waitsFor, all)
    if (line && depends && depends !== line.depends.join(', ')) setTaskMeta(tr, line.id, 'Depends', depends)
  }
  return result
}

/**
 * Takes the key of an item that gets a new line out of the lines that name it below their own: deleting a line's words
 * alone leaves its `_Item:` line under the task before it. Until then it stays, so that undoing the deletion links it again.
 */
function dropLeftKey(tr: DocTransaction, lines: readonly SpecTaskNode[], key: string): void {
  for (const line of lines) {
    const [own, ...rest] = line.meta.item ?? []
    if (own === undefined || !rest.some((value) => value.toUpperCase() === key.toUpperCase())) continue
    setTaskMeta(tr, line.id, 'Item', null)
    setTaskMeta(tr, line.id, 'Item', own)
  }
}

/**
 * The value of a `_Depends:_` line: the id of the line of each item. One without a line (it is canceled) is named by the
 * id it had, as the lines that stayed name it, unless another task has that id now: once it is restored, it gets the id back.
 */
function dependsOf(waitsFor: Extract<DocOp, { kind: 'insert' }>['waitsFor'], tasks: readonly SpecTaskNode[]): string {
  const ids: string[] = []
  for (const { key, taskId } of waitsFor ?? []) {
    const line = tasks.find((t) => !t.waiting && lineKey(t) === key.toUpperCase())
    const id = line ? line.id : tasks.some((t) => t.id === taskId || t.writtenId === taskId) ? '' : taskId
    if (id && !ids.includes(id)) ids.push(id)
  }
  return ids.join(', ')
}

/** After the lines of `keys` that the plan starts with, else before its first line. */
function startOfPlan(tasks: readonly SpecTaskNode[], keys: readonly string[]): { afterId: string } | { first: true } {
  const theirs = new Set(keys.map((k) => k.toUpperCase()))
  let last: SpecTaskNode | null = null
  for (const task of tasks) {
    if (task.parentId !== null) continue
    if (!theirs.has(lineKey(task) ?? '')) break
    last = task
  }
  return last ? { afterId: last.id } : { first: true }
}

// ---- a sync ----

/** A change of an item from its line (history source `tasks_md`). */
export interface ItemFromLine {
  title?: string
  /** The item's new parent (an item id), or null. */
  parentId?: string | null
  requirementIds?: string[]
  status?: WorkItemStatus
  detached?: boolean
}

export interface SyncPlan {
  /** Record changes, by item id (only items with something to change). */
  changes: Map<string, ItemFromLine>
  /** The `task_ref` each linked or detached item should have after the sync, by item id (only when it differs). */
  refs: Map<string, StoredTaskRef>
  /** Pending items whose line is there: `pending_link` is cleared. */
  clearPending: string[]
  /** The `tasks` dependencies each linked item should have: the ids of the items it waits for. */
  dependencies: Map<string, string[]>
  /** Document edits (one server change). */
  docOps: DocOp[]
}

/** Whether the record asks for a line of this item, which none has yet. */
export const wantsLine = (item: Pick<PlanItem, 'status' | 'pendingLink' | 'taskRef'>): boolean => item.status !== 'canceled' && !item.pendingLink && (!item.taskRef || item.taskRef.line !== undefined)

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])
const sameRef = (a: StoredTaskRef | null, b: StoredTaskRef) => !!a && a.taskId === b.taskId && a.mark === b.mark && a.line === b.line && a.specId === b.specId && a.documentId === b.documentId && sameList(a.details ?? [], b.details ?? []) && a.title === b.title

/**
 * What a sync of one document changes. `items` are the items of the document and the spec's items made on the record
 * that have no line yet (`taskRef` null).
 */
export function planSync(input: { specId: string; documentId: string; tasks: readonly SpecTaskNode[]; items: readonly PlanItem[] }): SyncPlan {
  const { tasks, items } = input
  const links = linkLines(tasks, items)
  const byTaskId = new Map(tasks.map((t) => [t.id, t]))
  const plan: SyncPlan = { changes: new Map(), refs: new Map(), clearPending: [], dependencies: new Map(), docOps: [] }
  const itemById = new Map(items.map((i) => [i.id, i]))
  // the parent's line, when it has one or gets one now
  const lineOfParent = (item: PlanItem): string | null => {
    const parent = item.parentId ? itemById.get(item.parentId) : undefined
    return parent && (links.taskOfItem.has(parent.id) || wantsLine(parent)) ? parent.key : null
  }
  // how deep an item is under others that get their line now: a parent's line is written before those under it
  const depth = (item: PlanItem): number => {
    let n = 0
    const seen = new Set([item.id])
    for (let up = item.parentId ? itemById.get(item.parentId) : undefined; up && !seen.has(up.id); up = up.parentId ? itemById.get(up.parentId) : undefined) {
      seen.add(up.id)
      n++
    }
    return n
  }
  const inserts: Array<{ depth: number; op: DocOp }> = []
  const change = (id: string, c: ItemFromLine) => plan.changes.set(id, { ...plan.changes.get(id), ...c })

  for (const item of items) {
    const task = links.taskOfItem.get(item.id)
    const ref: StoredTaskRef = item.taskRef ? { ...item.taskRef } : { specId: input.specId, documentId: input.documentId, taskId: '' }
    if (task) {
      ref.taskId = task.id
      delete ref.line
      if (item.pendingLink) plan.clearPending.push(item.id)
      if (item.status === 'canceled') {
        plan.docOps.push({ kind: 'remove', key: item.key })
        // what the task said goes with its line: kept for the day the item is restored
        const details = keptDetails(task)
        if (details.length) ref.details = details
        ref.title = titleOf(task)
      } else {
        delete ref.title
        delete ref.details
        const title = titleOf(task)
        if (title !== item.title) change(item.id, { title })
        const parentTask = task.parentId ? byTaskId.get(task.parentId) : undefined
        const parentId = parentTask ? (links.itemOfTask.get(parentTask.id)?.id ?? item.parentId) : null
        if (parentId !== item.parentId && parentId !== item.id) change(item.id, { parentId })
        const requirements = requirementsOf(task)
        if (!sameList(requirements, item.requirementIds)) change(item.id, { requirementIds: requirements })
        if (item.detached) change(item.id, { detached: false })
        const stored = item.taskRef?.mark
        if (item.statusInTicket && task.state !== stored) {
          // its ticket in Jira sets the status (JSY-2): a box that was changed here is put back
          if (!keepsMark(item.status, task.state)) plan.docOps.push({ kind: 'mark', key: item.key, mark: markForStatus(item.status) })
          ref.mark = task.state
        } else if (stored === undefined || task.state !== stored) {
          // the document changed the box (or the sync has not seen this line before): the status follows it
          const status = statusFromMark(task.state, item.status)
          if (status) change(item.id, { status })
          ref.mark = task.state
        } else if (!keepsMark(item.status, task.state)) {
          // the record changed the status since: the box follows it
          plan.docOps.push({ kind: 'mark', key: item.key, mark: markForStatus(item.status) })
        }
        const waits: string[] = []
        for (const dep of task.depends) {
          const other = byTaskId.get(dep)
          const otherItem = other ? links.itemOfTask.get(other.id) : undefined
          if (otherItem && otherItem.id !== item.id && !waits.includes(otherItem.id)) waits.push(otherItem.id)
        }
        plan.dependencies.set(item.id, waits)
        const request = requestLineOf(item, task)
        if (request !== undefined) plan.docOps.push({ kind: 'request', key: item.key, value: request })
      }
    } else if (item.status === 'canceled') {
      delete ref.line
    } else if (item.pendingLink) {
      continue
    } else if (wantsLine(item)) {
      const waitsFor = (item.waitsFor ?? []).flatMap((other) => {
        const waited = itemById.get(other)
        return waited?.taskRef ? [{ key: waited.key, taskId: waited.taskRef.taskId }] : []
      })
      inserts.push({
        depth: depth(item),
        op: {
          kind: 'insert',
          itemId: item.id,
          key: item.key,
          title: item.title,
          parentKey: lineOfParent(item),
          ...(item.taskRef?.taskId ? { id: item.taskRef.taskId } : {}),
          mark: markForStatus(item.status),
          requirements: item.requirementIds,
          ...(item.taskRef?.details?.length ? { details: item.taskRef.details } : {}),
          ...(item.taskRef?.title !== undefined && item.taskRef.title === item.title ? { titleMarkdown: true } : {}),
          ...(item.requests?.length ? { requests: item.requests } : {}),
          ...(waitsFor.length ? { waitsFor } : {}),
          ...(item.holds ? { before: items.filter((i) => i.holds).map((i) => i.key) } : {}),
        },
      })
      continue
    } else if (!item.detached) {
      change(item.id, { detached: true })
    }
    if (item.taskRef && !sameRef(item.taskRef, ref)) plan.refs.set(item.id, ref)
  }
  // a stable sort: beside each other they keep the items' order
  plan.docOps.push(...inserts.sort((a, b) => a.depth - b.depth).map((i) => i.op))
  return plan
}

/** The items a generation makes, in document order (a parent before its sub-tasks). */
export interface NewItemPlan {
  task: SpecTaskNode
  title: string
  /** The task id of the parent line, or null. */
  parentTaskId: string | null
  requirementIds: string[]
  purpose: string
  status: Exclude<WorkItemStatus, 'canceled'>
  copiedFrom: string | null
}

/**
 * What a generation does with the lines that have no item: link each to a pending item made for the same task id by a
 * run that stopped before writing its `_Item:` line, and make an item for each line still unmatched. SCP-11: a line that
 * is only for requirements that are "not now" is left out (`notNow` counts them).
 */
export function planGeneration(tasks: readonly SpecTaskNode[], items: readonly PlanItem[], notNow: { ids: ReadonlySet<string>; slug: string } = { ids: new Set(), slug: '' }): { relink: Array<{ task: SpecTaskNode; item: PlanItem }>; create: NewItemPlan[]; orphanedPending: PlanItem[]; notNow: number } {
  const links = linkLines(tasks, items)
  const pending = items.filter((i) => i.pendingLink && !links.taskOfItem.has(i.id))
  const taken = new Set<string>()
  const relink: Array<{ task: SpecTaskNode; item: PlanItem }> = []
  const hasItem = (task: SpecTaskNode) => links.itemOfTask.has(task.id) || pending.some((p) => p.taskRef?.taskId === task.id)
  const left = tasksLeftOut(tasks.map((t) => ({ id: t.id, parentId: t.parentId, requirements: requirementsOf(t), hasItem: hasItem(t) })), notNow.ids, notNow.slug)
  const create: NewItemPlan[] = []
  for (const { task, copiedFrom } of links.unlinked) {
    const item = pending.find((p) => !taken.has(p.id) && p.taskRef?.taskId === task.id)
    if (item) {
      taken.add(item.id)
      relink.push({ task, item })
      continue
    }
    if (left.has(task.id)) continue
    create.push({
      task,
      title: titleOf(task),
      parentTaskId: task.parentId,
      requirementIds: requirementsOf(task),
      purpose: purposeOf(task),
      status: initialStatusOf(task.state),
      copiedFrom,
    })
  }
  return { relink, create, orphanedPending: pending.filter((p) => !taken.has(p.id)), notNow: left.size }
}

/** How many lines of a document have no item yet (the "3 new task lines" of the tasks toolbar). */
export function newLineCount(tasks: readonly SpecTaskNode[], items: readonly PlanItem[]): number {
  return linkLines(tasks, items).unlinked.length
}
