/** A line that a person suggested with Enter below a list item, accepted: an item of its own, whatever else waits there. */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import { applyUndo, reopenPlaces, undoPlaces } from '../decision-undo.ts'
import { newItemsOf } from '../new-items.ts'
import { specSchema } from '../schema.ts'
import { decideSuggestion, proposeSuggestion, suggestionsIn, type SuggestionDecision } from '../suggestions.ts'

const schema = specSchema('requirements')
const open = (lines: readonly string[]) => EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(['# Requirements Document', '', ...lines, ''].join('\n'), 'requirements').doc) })
const CRITERIA = ['1. WHEN a guest rings THE SYSTEM SHALL open', '2. WHEN nobody rings THE SYSTEM SHALL wait', '3. WHEN it is late THE SYSTEM SHALL ring softly']

/** Where `words` stand, over the borders of marked text. */
function place(doc: ProseMirrorNode, words: string): { from: number; to: number } {
  let found: { from: number; to: number } | null = null
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    const at = node.textBetween(0, node.content.size, undefined, '\ufffc').indexOf(words)
    if (at >= 0) found ??= { from: pos + 1 + at, to: pos + 1 + at + words.length }
    return false
  })
  if (!found) throw new Error(`no "${words}"`)
  return found
}
/** Suggests `text` in the place of `words`, or behind them when it begins with them. */
function suggest(state: EditorState, id: string, words: string, text: string): EditorState {
  const tr = state.tr
  const at = place(state.doc, words)
  if (text.startsWith(words)) proposeSuggestion(tr, { id, kind: 'insert', from: at.to, to: at.to, text: text.slice(words.length) })
  else proposeSuggestion(tr, { id, kind: 'replace', ...at, text })
  return state.apply(tr)
}
function decide(state: EditorState, id: string, decision: SuggestionDecision = 'accept'): EditorState {
  const tr = state.tr
  expect(decideSuggestion(tr, id, decision, true)).toBe(true)
  tr.doc.check()
  return state.apply(tr)
}
const linesOf = (state: EditorState) => serializeSpecDoc(state.doc).trimEnd().split('\n').slice(2)
/** The list after `text` was suggested behind `words` and accepted. */
const after = (lines: readonly string[], words: string, text: string) => linesOf(decide(suggest(open(lines), 's', words, words + text), 's'))
/** The marks and first letters of the items that `id` adds. */
const itemsOf = (state: EditorState, id: string) => newItemsOf(state.doc, suggestionsIn(state.doc, id).get(id)!).map(({ at, mark }) => `${mark} ${state.doc.textBetween(at, at + 6)}`)

describe('a line suggested at the end of an item', () => {
  test('is a criterion of its own with the next number; while it waits, and when it is rejected, the text is as it was', () => {
    const waiting = suggest(open(CRITERIA), 's', 'ring softly', 'ring softly\nWHEN a link is copied THE SYSTEM SHALL say so')
    expect(itemsOf(waiting, 's')).toEqual(['4. WHEN a'])
    expect(linesOf(waiting)).toEqual(CRITERIA)
    expect(linesOf(decide(waiting, 's'))).toEqual([...CRITERIA, '4. WHEN a link is copied THE SYSTEM SHALL say so'])
    expect(linesOf(decide(waiting, 's', 'reject'))).toEqual(CRITERIA)
  })

  test('in the middle it stands where it was written, and every criterion keeps its number', () => {
    expect(after(CRITERIA, 'SHALL open', '\nWHEN x THE SYSTEM SHALL y')).toEqual([CRITERIA[0]!, '4. WHEN x THE SYSTEM SHALL y', CRITERIA[1]!, CRITERIA[2]!])
  })

  test('several lines are several items in their order; empty ones are none, and a mark that was typed or pasted is not doubled', () => {
    expect(after(CRITERIA, 'ring softly', ' and why\n\n4. WHEN x THE SYSTEM SHALL y\nPlain words\n')).toEqual([CRITERIA[0]!, CRITERIA[1]!, `${CRITERIA[2]} and why`, '4. WHEN x THE SYSTEM SHALL y', '5. Plain words'])
    expect(after(['- one', '- two'], 'two', '\n- three\n• four\n* five')).toEqual(['- one', '- two', '- three', '- four', '- five'])
    expect(itemsOf(suggest(open(CRITERIA), 's', 'softly', 'once\n\n- first one\nsecond one'), 's')).toEqual(['4. first ', '5. second'])
    expect(itemsOf(suggest(open(['- one', '- two']), 's', 'one', 'one\nfurther'), 's')).toEqual(['• furthe'])
    expect(itemsOf(suggest(open(['1. Open', '2. Save']), 's', 'Open', 'Open\nWrite some'), 's')).toEqual(['2. Write '])
    // an item without a list mark keeps what looks like one in its middle
    expect(after(['- one'], 'one', '\ntwo - 3. three')).toEqual(['- one', '- two - 3. three'])
  })

  test('a list of steps goes on counting as it does for Enter', () => {
    expect(after(['1. Open', '2. Save'], 'Save', '\nClose')).toEqual(['1. Open', '2. Save', '3. Close'])
  })

  test('a list in the item, and what belongs to a criterion, stay with it', () => {
    expect(after(['- one', '  - inner', '- two'], 'one', '\nnew')).toEqual(['- one', '  - inner', '- new', '- two'])
    expect(after(['- one', '  - inner', '- two'], 'inner', '\nnew')).toEqual(['- one', '  - inner', '  - new', '- two'])
expect(after([CRITERIA[0]!, '   - ring twice', CRITERIA[1]!], 'SHALL open', '\nWHEN x THE SYSTEM SHALL y')).toEqual([CRITERIA[0]!, '   - ring twice', '3. WHEN x THE SYSTEM SHALL y', CRITERIA[1]!])
  })

  test('with a correction of the last words it is both', () => {
    const state = decide(suggest(open(CRITERIA), 's', 'softly', 'once\nWHEN x THE SYSTEM SHALL y'), 's')
    expect(linesOf(state)).toEqual([CRITERIA[0]!, CRITERIA[1]!, '3. WHEN it is late THE SYSTEM SHALL ring once', '4. WHEN x THE SYSTEM SHALL y'])
  })
})

describe('a line that stays in its item', () => {
  test.each([
    ['goes on with the criterion', CRITERIA, 'ring softly', '\nAND THE SYSTEM SHALL log it'],
    ['is the second half of a criterion', ['1. WHEN it rings'], 'it rings', '\nTHE SYSTEM SHALL open'],
    ['is the THEN of a criterion in German', ['1. WENN es klingelt'], 'es klingelt', '\nDANN MUSS das System öffnen'],
    ['begins with spaces', ['- one'], 'one', '\n  two'],
    ['is the second half of one in French', ['1. QUAND il sonne'], 'il sonne', '\nALORS le système DOIT ouvrir'],
    ['is the second half of one that begins with S’', ["1. S'il sonne"], 'il sonne', '\nle système DOIT ouvrir'],
  ])('%s', (_what, lines, words, text) => {
    const waiting = suggest(open(lines), 's', words, words + text)
    expect(itemsOf(waiting, 's')).toEqual([])
    const accepted = decide(waiting, 's')
    expect(accepted.doc.child(1).childCount).toBe(lines.length)
    expect(accepted.doc.child(1).lastChild!.textContent).toEndWith(words + text)
  })

  test('that a program wrote in Markdown, where one line break goes on with the item', () => {
    const tr = suggest(open(CRITERIA), 's', 'ring softly', 'ring softly\nfor a while').tr
    decideSuggestion(tr, 's', 'accept')
    expect(serializeSpecDoc(tr.doc)).toEndWith('3. WHEN it is late THE SYSTEM SHALL ring softly\n   for a while\n')
  })

  test('in the middle of an item, in a paragraph and in a heading there is no item to make', () => {
    expect(after(['- one two'], 'one', '\nnew')).toEqual(['- one', '  new two'])
    expect(after(['one'], 'one', '\ntwo')).toEqual(['one', 'two'])
  })
})

describe('other suggestions at the same place', () => {
  const two = () => {
    const first = suggest(open(CRITERIA), 'a', 'ring softly', 'ring softly\nWHEN a THE SYSTEM SHALL b')
    return suggest(first, 'b', 'SHALL b', 'SHALL b\nWHEN c THE SYSTEM SHALL d')
  }
  test('two people each write a criterion below the last one: whichever is accepted first, both are criteria, and a number that was given stays', () => {
    const [a, b] = ['WHEN a THE SYSTEM SHALL b', 'WHEN c THE SYSTEM SHALL d']
    const firstA = decide(two(), 'a')
    expect(linesOf(firstA)).toEqual([...CRITERIA, `4. ${a}`])
    expect(linesOf(decide(firstA, 'b'))).toEqual([...CRITERIA, `4. ${a}`, `5. ${b}`])
    expect(linesOf(decide(firstA, 'b', 'reject'))).toEqual([...CRITERIA, `4. ${a}`])
    const firstB = decide(two(), 'b')
    expect(linesOf(firstB)).toEqual([...CRITERIA, `4. ${b}`])
    expect(linesOf(decide(firstB, 'a'))).toEqual([...CRITERIA, `5. ${a}`, `4. ${b}`])
    expect(linesOf(decide(firstB, 'a', 'reject'))).toEqual([...CRITERIA, `4. ${b}`])
  })

  test('the criterion above it is deleted by another one: the new one stays, whichever is accepted first', () => {
    const add = suggest(open(CRITERIA), 'add', 'ring softly', 'ring softly\nWHEN x THE SYSTEM SHALL y')
    const tr = add.tr
    const { from, to } = place(add.doc, 'WHEN it is late THE SYSTEM SHALL ring softly')
    proposeSuggestion(tr, { id: 'gone', kind: 'delete', from, to })
    const both = add.apply(tr)
    expect(linesOf(decide(decide(both, 'add'), 'gone'))).toEqual([CRITERIA[0]!, CRITERIA[1]!, '4. WHEN x THE SYSTEM SHALL y'])
    expect(linesOf(decide(decide(both, 'gone'), 'add')).at(-1)).toContain('WHEN x THE SYSTEM SHALL y')
  })

  test('undone, the document is as before it was accepted, and it can wait again', () => {
    const waiting = suggest(open(CRITERIA), 's', 'ring softly', 'ring softly and why\nWHEN x THE SYSTEM SHALL y\nWHEN v THE SYSTEM SHALL w')
    const accepted = decide(waiting, 's')
    const tr = accepted.tr
    applyUndo(tr, undoPlaces(waiting.doc, 's', ['s'], new Set(['s']))!)
    expect(serializeSpecDoc(tr.doc)).toBe(serializeSpecDoc(open(CRITERIA).doc))
    const decided = waiting.tr
    decideSuggestion(decided, 's', 'accept', true)
    const again = accepted.tr
    applyUndo(again, reopenPlaces(decided, ['s'])!)
    expect(again.doc.eq(waiting.doc)).toBe(true)
    expect(suggestionsIn(again.doc).get('s')).toMatchObject({ inserted: ' and why\nWHEN x THE SYSTEM SHALL y\nWHEN v THE SYSTEM SHALL w' })
  })
})

test('any lines at the ends of any items, decided in any order: each accepted one is an item with a number of its own, the others leave nothing (300 lists)', () => {
  for (let seed = 1; seed <= 300; seed++) {
    let a = seed
    const pick = (n: number) => {
      a = (a * 48271) % 2147483647
      return a % n
    }
    const count = 1 + pick(4)
    const lines = Array.from({ length: count }, (_, i) => `${i + 1}. WHEN e${i} THE SYSTEM SHALL r${i}`)
    let state = open(lines)
    const texts = new Map<string, string[]>()
    for (let n = 0; n < 1 + pick(4); n++) {
      const words = Array.from({ length: 1 + pick(3) }, (_, k) => `WHEN s${n}k${k} THE SYSTEM SHALL t${n}k${k}`)
      // below a criterion, or below a line that waits there
      const waiting = [...texts.values()].flat()
      const under = waiting.length > 0 && pick(2) ? waiting[pick(waiting.length)]! : `THE SYSTEM SHALL r${pick(count)}`
      const { to } = place(state.doc, under)
      // between the lines of one suggestion it belongs to that one
      const { nodeBefore, nodeAfter } = state.doc.resolve(to)
      if (nodeAfter && nodeBefore!.marks.length > 0 && nodeAfter.marks[0]?.eq(nodeBefore!.marks[0]!)) continue
      const tr = state.tr
      proposeSuggestion(tr, { id: `n${n}`, kind: 'insert', from: to, to, text: `\n${words.join('\n')}` })
      state = state.apply(tr)
      texts.set(`n${n}`, words)
    }
    // all of them at once, and then one of them undone
    const all = [...texts.keys()]
    const one = all[pick(all.length)]!
    const together = state.tr
    for (const id of all) decideSuggestion(together, id, 'accept', true)
    applyUndo(together, undoPlaces(state.doc, one, all, new Set(all))!)
    const left = linesOf(state.apply(together)).map((line) => line.replace(/^\d+\. /, ''))
    expect([seed, left.sort()]).toEqual([seed, [...lines.map((line) => line.replace(/^\d+\. /, '')), ...all.filter((id) => id !== one).flatMap((id) => texts.get(id)!)].sort()])
    const accepted = new Set<string>()
    const kept: string[] = []
    for (const id of [...texts.keys()].sort(() => pick(3) - 1)) {
      const isAccepted = pick(3) > 0
      const waiting = state
      state = decide(state, id, isAccepted ? 'accept' : 'reject')
      if (!isAccepted) continue
      accepted.add(id)
      kept.push(...texts.get(id)!)
      const undone = state.tr
      applyUndo(undone, undoPlaces(waiting.doc, id, [id], accepted)!)
      const rejected = waiting.tr
      decideSuggestion(rejected, id, 'reject')
      expect([seed, undone.doc.eq(rejected.doc)]).toEqual([seed, true])
    }
    const items = linesOf(state).map((line) => /^(\d+)\. (.*)$/.exec(line)!)
    expect([seed, items.map((item) => item[2]!).sort()]).toEqual([seed, [...lines.map((line) => line.replace(/^\d+\. /, '')), ...kept].sort()])
    expect([seed, new Set(items.map((item) => item[1])).size]).toEqual([seed, items.length])
    for (const line of lines) expect(linesOf(state)).toContain(line)
  }
})
