/**
 * Property tests: seeded random edit scripts on every tasks and requirements sample of the corpus,
 * 1,000 runs per sample (SPEC_EDITOR_SEED replays a run; the seed is printed on failure). Each run
 * makes one to eight edits in one transaction, as a person or a server change would: insert text,
 * split a block, tick a task, add a task, delete a task, indent a task, edit a meta value. The edits
 * name a task by its id as the transaction found it, or, for one the run added or split off, by its
 * id now; each must change the task it names. Text is
 * inserted and blocks are split only where the readers' ids are not written (task titles, detail
 * lines, the words of a paragraph or criterion after the first, the end of a heading; a split keeps
 * a word after a criterion's id on its line), so every id the script did not delete must still be read.
 *
 * After each run:
 * - no task id disappears unless the script deleted that task (with its sub-tasks), for both readers
 *   (the grammar does not read a `[~]` task, so for the grammar a task the script set to `~` is gone);
 * - the grammar's `parseRequirements` finds every criterion id;
 * - `readSpecTasks` of the edited document gives the ids `parseTasksMd` reads from its Markdown;
 * - the Markdown round-trips byte for byte, and every top-level block the script left alone is in it as written.
 */

import { describe, expect, it } from 'bun:test'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { parseTasksMd } from '@nexgile/spec-model'
import { parseRequirements, parseTasks } from '@nexgile/spec-model/grammar'
import { parseSpecMarkdown, roundTrip, serializeSpecDoc } from '../codec.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { N, TASK_STATES } from '../nodes.ts'
import { specSchema } from '../schema.ts'
import { insertTask, readSpecTasks, removeTask, setTaskMeta, setTaskState, type SpecTaskNode } from '../tasks.ts'
import { baseSeed, changedLines, corpusFiles, seededRandom } from './corpus.ts'

const RUNS = 1000
const samples = corpusFiles().filter((file) => file.kind === 'tasks' || file.kind === 'requirements')
const seed = baseSeed()
const ALPHABET = 'abcdefgh XYZ 0189 *_`[]()#>-+.!|<&:\\~'

type Random = () => number

function pick<T>(random: Random, items: readonly T[]): T | undefined {
  return items.length ? items[Math.floor(random() * items.length)] : undefined
}

function randomText(random: Random, max = 8): string {
  let out = ''
  const length = 1 + Math.floor(random() * max)
  for (let i = 0; i < length; i++) out += ALPHABET[Math.floor(random() * ALPHABET.length)]
  return out
}

/** Written task ids of `parseTasksMd`'s tasks, counted (a generated `t<line>` is not written; `2@8` is a second `2`). */
function writtenIds(tasks: readonly { id: string }[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const task of tasks) {
    if (/^t\d+$/.test(task.id)) continue
    const id = task.id.replace(/@\d+$/, '')
    out.set(id, (out.get(id) ?? 0) + 1)
  }
  return out
}

function counts(ids: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const id of ids) out.set(id, (out.get(id) ?? 0) + 1)
  return out
}

/** Places text may go without touching an id or a section keyword: [position, the block's kind]. */
function textPlaces(doc: ProseMirrorNode): { pos: number; split: boolean; depth: number }[] {
  const out: { pos: number; split: boolean; depth: number }[] = []
  doc.descendants((node, pos, parent) => {
    if (!node.isTextblock) return true
    const text = node.textContent
    const start = pos + 1
    const end = pos + 1 + node.content.size
    const type = node.type.name
    if (type === N.heading) {
      out.push({ pos: end, split: false, depth: 0 })
      return false
    }
    if (type === N.specTaskItem || type === N.specListLine) {
      for (let p = start; p <= end; p++) out.push({ pos: p, split: type === N.specTaskItem && p > start && p < end, depth: 1 })
      return false
    }
    if (type === N.paragraph) {
      // A label (`**User Story:**`, `**Acceptance Criteria:**`) is a keyword; elsewhere, after the first word of each line.
      if (/user\s+story|acceptance\s+criteria/i.test(text)) return false
      const depth = parent?.type.name === N.listItem ? 2 : 1
      // The paragraph's characters with their positions; a hard break ends a line, as a soft one does.
      const chars: { pos: number; ch: string }[] = []
      node.forEach((child, offset) => {
        if (child.isText) for (let k = 0; k < child.text!.length; k++) chars.push({ pos: start + offset + k, ch: child.text![k]! })
        else chars.push({ pos: start + offset, ch: '\n' })
      })
      chars.push({ pos: end, ch: '\n' })
      let from = 0
      for (let i = 0; i < chars.length; i++) {
        if (chars[i]!.ch !== '\n') continue
        const line = chars.slice(from, i).map((c) => c.ch).join('')
        const lineEnd = chars[i]!.pos
        const word = /^\s*\S+ /.exec(line)
        if (word) {
          const after = from + word[0].length
          // A split keeps a word after the first on its line: a criterion id alone is not a criterion.
          const second = line.slice(word[0].length).search(/\S/)
          const splitFrom = second === -1 ? Infinity : chars[after + second]!.pos + 1
          for (let p = chars[after]!.pos; p <= lineEnd; p++) out.push({ pos: p, split: p >= splitFrom && p < end, depth })
        }
        from = i + 1
      }
      return false
    }
    return false
  })
  return out
}

interface RunState {
  /** Original written ids still expected, counted. */
  expected: Map<string, number>
  /** Written ids of tasks the script added. */
  added: Map<string, number>
  log: string[]
}

function deleteIds(state: RunState, ids: readonly (string | null)[]): void {
  for (const id of ids) {
    if (id === null) continue
    const added = state.added.get(id) ?? 0
    if (added > 0) state.added.set(id, added - 1)
    else state.expected.set(id, (state.expected.get(id) ?? 0) - 1)
  }
}

interface Addressed {
  /** The task in the transaction's document now. */
  task: SpecTaskNode
  /** The id the edits name it by. */
  id: string
}

/**
 * Every task of the transaction's document now, with the id the edits name it by: its id in
 * `tr.before` while its line is still there, else its id now (when no task still there has that id).
 */
function addressed(tr: Transaction): { now: SpecTaskNode[]; list: Addressed[] } {
  const now = readSpecTasks(tr.doc)
  if (tr.doc === tr.before) return { now, list: now.map((task) => ({ task, id: task.id })) }
  const alive = new Map<number, string>()
  for (const task of readSpecTasks(tr.before)) {
    const start = tr.mapping.map(task.pos, 1)
    const end = tr.mapping.map(task.pos + tr.before.nodeAt(task.pos)!.nodeSize, -1)
    const node = tr.doc.nodeAt(start)
    if (node?.type.name === N.specTaskItem && end - start === node.nodeSize) alive.set(start, task.id)
  }
  const taken = new Set(alive.values())
  const out: Addressed[] = []
  for (const task of now) {
    const id = alive.get(task.pos) ?? (taken.has(task.id) ? undefined : task.id)
    if (id !== undefined) out.push({ task, id })
  }
  return { now, list: out }
}

function step(tr: Transaction, random: Random, state: RunState): void {
  const schema = tr.doc.type.schema
  const op = Math.floor(random() * 7)
  // Text edits need no task; the others read the tasks once.
  const { now, list: tasks } = op >= 2 ? addressed(tr) : { now: [], list: [] }
  switch (op) {
    case 0: {
      const place = pick(random, textPlaces(tr.doc))
      if (!place) return
      const text = (place.depth === 0 ? ' ' : '') + randomText(random)
      tr.insertText(text, place.pos)
      state.log.push(`insert ${JSON.stringify(text)} at ${place.pos}`)
      return
    }
    case 1: {
      const place = pick(
        random,
        textPlaces(tr.doc).filter((p) => p.split),
      )
      if (!place) return
      const $pos = tr.doc.resolve(place.pos)
      const block = $pos.parent
      if (block.type.name === N.specTaskItem) tr.split(place.pos, 1, [{ type: block.type, attrs: {} }])
      else if (place.depth === 2) tr.split(place.pos, 2, [{ type: schema.nodes[N.listItem]!, attrs: {} }, { type: schema.nodes[N.paragraph]! }])
      else tr.split(place.pos, 1, [{ type: schema.nodes[N.paragraph]! }])
      state.log.push(`split at ${place.pos}`)
      return
    }
    case 2: {
      const target = pick(random, tasks)
      if (!target) return
      const value = pick(random, TASK_STATES)!
      if (!setTaskState(tr, target.id, value)) throw new Error(`setTaskState(${target.id}) found no task`)
      const written = String(tr.doc.nodeAt(target.task.pos)!.attrs.state)
      if (written !== value && !(/^[xX]$/.test(value) && /^[xX]$/.test(written))) throw new Error(`setTaskState(${target.id}) left ${JSON.stringify(written)}`)
      state.log.push(`state ${target.id} ${JSON.stringify(value)}`)
      return
    }
    case 3: {
      const where = random()
      const parent = where < 0.4 ? pick(random, tasks) : undefined
      const after = where >= 0.4 && where < 0.7 ? pick(random, tasks) : undefined
      const meta = random() < 0.5 ? { Item: `NEX-${Math.floor(random() * 99)}`, Requirements: '1.1' } : undefined
      const title = randomText(random, 12)
      const count = now.length
      const steps = tr.steps.length
      const id = insertTask(tr, { parentId: parent?.id, afterId: after?.id, title, meta })
      if (id === null) throw new Error(`insertTask under ${parent?.id ?? 'top'} after ${after?.id ?? '-'} found no task`)
      const afterAdd = readSpecTasks(tr.doc)
      const added = afterAdd.find((t) => t.id === id)
      if (afterAdd.length !== count + 1 || !added) throw new Error(`insertTask returned ${id}, which names no new task`)
      if (parent && added.parentId !== afterAdd.find((t) => t.pos === tr.mapping.slice(steps).map(parent.task.pos, 1))?.id) throw new Error(`insertTask put ${id} under ${added.parentId}, not ${parent.id}`)
      if (added.writtenId) state.added.set(added.writtenId, (state.added.get(added.writtenId) ?? 0) + 1)
      state.log.push(`add under ${parent?.id ?? 'top'} after ${after?.id ?? '-'} -> ${id}`)
      return
    }
    case 4: {
      const target = pick(random, tasks)
      if (!target) return
      const gone = now.filter((t) => t.pos >= target.task.pos && t.pos < target.task.end)
      if (!removeTask(tr, target.id)) throw new Error(`removeTask(${target.id}) found no task`)
      const left = readSpecTasks(tr.doc).length
      if (left !== now.length - gone.length) throw new Error(`removeTask(${target.id}) left ${left} of ${now.length} tasks, not ${now.length - gone.length}`)
      deleteIds(
        state,
        gone.map((t) => t.writtenId),
      )
      state.log.push(`delete ${target.id} (${gone.map((t) => t.id).join(', ')})`)
      return
    }
    case 5: {
      const target = pick(random, now)
      if (!target) return
      tr.setNodeAttribute(target.pos, 'indent', String(tr.doc.nodeAt(target.pos)!.attrs.indent ?? '') + '  ')
      state.log.push(`indent ${target.id}`)
      return
    }
    default: {
      const target = pick(
        random,
        tasks.filter((t) => Object.keys(t.task.meta).length),
      )
      if (!target) return
      const key = pick(random, Object.keys(target.task.meta))!
      const name = key.replace(/(^|\s)\w/g, (c) => c.toUpperCase())
      const value = randomText(random)
      if (!setTaskMeta(tr, target.id, name, value)) throw new Error(`setTaskMeta(${target.id}) found no task`)
      state.log.push(`meta ${target.id} ${name} ${JSON.stringify(value)}`)
    }
  }
}

/** What the readers find in a sample before any edit. */
interface Original {
  markdown: string
  kind: SpecDocumentKind
  doc: ProseMirrorNode
  writtenIds: Map<string, number>
  grammarIds: Map<string, number>
  criteria: Map<string, number>
}

function check(original: Original, tr: Transaction, state: RunState): string | undefined {
  tr.doc.check()
  const markdown = serializeSpecDoc(tr.doc)
  const conductor = parseTasksMd(markdown).tasks
  const ids = writtenIds(conductor)
  for (const [id, count] of state.expected) {
    if ((ids.get(id) ?? 0) < count) return `task ${id} disappeared (parseTasksMd reads ${ids.get(id) ?? 0} of ${count})`
  }
  const ours = readSpecTasks(tr.doc)
  const grammarIds = counts(parseTasks(markdown).tasks.map((t) => t.id))
  const inProgress = counts(ours.flatMap((t) => (t.state === '~' && t.writtenId ? [t.writtenId] : [])))
  for (const [id, count] of original.grammarIds) {
    const kept = Math.min(count, (state.expected.get(id) ?? 0) - (inProgress.get(id) ?? 0))
    if ((grammarIds.get(id) ?? 0) < kept) return `task ${id} disappeared for the grammar`
  }
  if (original.kind === 'requirements') {
    const criteria = counts(parseRequirements(markdown).criteria.map((c) => c.id))
    for (const [id, count] of original.criteria) {
      if ((criteria.get(id) ?? 0) < count) return `criterion ${id} disappeared`
    }
  }
  const ourIds = JSON.stringify(ours.map((t) => t.id))
  const conductorIds = JSON.stringify(conductor.map((t) => t.id))
  if (ourIds !== conductorIds) return `readSpecTasks ${ourIds} but parseTasksMd ${conductorIds}`
  if (roundTrip(markdown, original.kind) !== markdown) return 'the edited Markdown does not round-trip'
  // Every top-level block the script left alone (the same node) is written as it was.
  const kept = new Set<ProseMirrorNode>()
  tr.doc.forEach((block) => kept.add(block))
  let missing: string | undefined
  original.doc.forEach((block) => {
    const src = block.attrs.src
    if (missing === undefined && kept.has(block) && typeof src === 'string' && src && !markdown.includes(src)) missing = `an untouched block is not written as it was: ${JSON.stringify(src.slice(0, 80))}`
  })
  return missing
}

describe('random edit scripts', () => {
  it('covers every tasks and requirements sample', () => {
    expect(samples.filter((s) => s.kind === 'tasks').length).toBeGreaterThanOrEqual(40)
    expect(samples.filter((s) => s.kind === 'requirements').length).toBeGreaterThanOrEqual(15)
  })

  const timings: string[] = []
  for (const [index, sample] of samples.entries()) {
    it(`${sample.name}: ${RUNS} runs`, () => {
      const started = performance.now()
      const { doc } = parseSpecMarkdown(sample.markdown, sample.kind)
      const schema = specSchema(sample.kind)
      const before = schema.nodeFromJSON(doc)
      const original: Original = {
        markdown: sample.markdown,
        kind: sample.kind,
        doc: before,
        writtenIds: writtenIds(parseTasksMd(sample.markdown).tasks),
        grammarIds: counts(parseTasks(sample.markdown).tasks.map((t) => t.id)),
        criteria: sample.kind === 'requirements' ? counts(parseRequirements(sample.markdown).criteria.map((c) => c.id)) : new Map(),
      }
      for (let run = 0; run < RUNS; run++) {
        const runSeed = (seed + index * 100_003 + run) >>> 0
        const random = seededRandom(runSeed)
        const state: RunState = { expected: new Map(original.writtenIds), added: new Map(), log: [] }
        const tr = EditorState.create({ schema, doc: before }).tr
        const steps = 1 + Math.floor(random() * 8)
        let failure: string | undefined
        try {
          for (let k = 0; k < steps; k++) step(tr, random, state)
          failure = check(original, tr, state)
        } catch (error) {
          failure = `threw ${(error as Error).stack ?? String(error)}`
        }
        if (failure) {
          let lines = ''
          try {
            const { removed, added } = changedLines(sample.markdown, serializeSpecDoc(tr.doc))
            lines = `\nremoved: ${JSON.stringify(removed)}\nadded: ${JSON.stringify(added)}`
          } catch {
            // The document does not serialize: the failure says why.
          }
          throw new Error(`${sample.name} run ${run} (SPEC_EDITOR_SEED=${seed}, run seed ${runSeed}): ${failure}\nscript: ${state.log.join('; ')}${lines}`)
        }
      }
      timings.push(`${sample.name}: ${(performance.now() - started).toFixed(0)} ms`)
    }, 60_000)
  }

  it('prints the runs and timings', () => {
    console.log(`[spec-editor] property tests: ${samples.length} samples x ${RUNS} runs, base seed ${seed}\n  ${timings.join('\n  ')}`)
  })
})
