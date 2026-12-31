/**
 * The numbers of the acceptance criteria while they are edited in place: every criterion that was there keeps its id, a
 * new one gets a free one, and the page shows the numbers of the Markdown. The edits are those of the editor's keys.
 */
import { describe, expect, test } from 'bun:test'
import { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { liftListItem, splitListItem } from '@tiptap/pm/schema-list'
import { EditorState, TextSelection, type Command } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { joinListsBackward, parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { criterionNumbersPlugin, numberDecorations } from '../criterion-numbers'

const schema = specSchema('requirements')
const listItem = schema.nodes.listItem!
/** Enter, as the editor has it: the new item has no number of its own. */
const enter = splitListItem(listItem, { number: null })
const documentOf = (criteria: string) => `# Requirements Document\n\n## Requirements\n\n### Requirement 1: Pay\n\n**User Story:** As a citizen, I want to pay.\n\n#### Acceptance Criteria\n\n${criteria}`

function open(criteria: string): EditorState {
  return EditorState.create({ doc: schema.nodeFromJSON(parseSpecMarkdown(documentOf(criteria), 'requirements').doc), plugins: [criterionNumbersPlugin()] })
}
const criteriaOf = (state: EditorState) => serializeSpecDoc(state.doc).split('#### Acceptance Criteria\n\n')[1]

/** The caret in the text block with `text`: behind it, or before it. */
function caret(state: EditorState, text: string, side: 'end' | 'start' = 'end'): EditorState {
  let at = -1
  state.doc.descendants((node, pos) => {
    if (at === -1 && node.isTextblock && node.textContent === text) at = pos + 1 + (side === 'end' ? node.content.size : 0)
  })
  expect(at).not.toBe(-1)
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)))
}
function run(state: EditorState, command: Command): EditorState {
  let next = state
  expect(command(state, (tr) => (next = state.apply(tr)))).toBe(true)
  return next
}
const type = (state: EditorState, text: string) => state.apply(state.tr.insertText(text))
/** The numbers a reader sees: a browser counts from the list's start, and `value` sets an item's number. */
function shown(state: EditorState): number[] {
  const values = new Map(numberDecorations(state.doc).find().map((d) => [d.from, Number((d as unknown as { type: { attrs: { value: string } } }).type.attrs.value)]))
  const out: number[] = []
  state.doc.forEach((block, offset) => {
    if (block.type.name !== 'orderedList') return
    let number = Number(block.attrs.start) - 1
    block.forEach((_item, at) => out.push((number = values.get(offset + 1 + at) ?? number + 1)))
  })
  return out
}

describe('the numbers of the acceptance criteria', () => {
  test('a criterion added between two gets the next free number, and the others keep theirs', () => {
    let state = caret(open('1. one\n2. two\n3. three\n4. four\n'), 'two')
    state = type(run(state, enter), 'new')
    expect(criteriaOf(state)).toBe('1. one\n2. two\n5. new\n3. three\n4. four\n')
    expect(shown(state)).toEqual([1, 2, 5, 3, 4])
  })

  test('Enter at the start of a criterion makes room above it: its number stays with its words', () => {
    let state = caret(open('1. one\n2. two\n3. three\n'), 'two', 'start')
    state = run(state, enter)
    expect(criteriaOf(state)).toBe('1. one\n4.\n2. two\n3. three\n')
  })

  test('a new criterion written in front of the words of another, then Enter: the number stays with the words that were there (WLK-6)', () => {
    let state = type(caret(open('1. one\n2. two\n'), 'one', 'start'), 'new')
    state = type(state, ' words. ')
    state = run(state, enter)
    expect(criteriaOf(state)).toBe('3. new words.\n1. one\n2. two\n')
    expect(shown(state)).toEqual([3, 1, 2])
    // and once more in front of the same one, without the caret having left it
    state = run(type(state, 'more'), enter)
    expect(criteriaOf(state)).toBe('3. new words.\n4. more\n1. one\n2. two\n')
    // words cut in two are both of one criterion: the first half keeps the number, as before
    state = open('1. one and more\n2. two\n')
    state = caret(state, 'one and more', 'start')
    state = run(state.apply(state.tr.setSelection(TextSelection.create(state.doc, state.selection.head + 'one'.length))), enter)
    expect(criteriaOf(state)).toBe('1. one\n3. and more\n2. two\n')
    // what was written behind them is no reason either
    state = run(type(caret(open('1. one\n'), 'one'), ' and more'), enter)
    expect(criteriaOf(state)).toBe('1. one and more\n2.\n')
  })

  test('a criterion added at the end goes on from the last, also in a list typed here', () => {
    let state = caret(open('1. one\n'), 'one')
    for (const word of ['two', 'three']) state = type(run(state, enter), word)
    expect(criteriaOf(state)).toBe('1. one\n2. two\n3. three\n')
    state = type(run(caret(state, 'one'), enter), 'late')
    expect(criteriaOf(state)).toBe('1. one\n4. late\n2. two\n3. three\n')
  })

  test('a criterion taken out with Backspace leaves one list, and no other number changes', () => {
    let state = open('1. one\n2. two\n3. three\n4. four\n5. five\n')
    // its words are gone; Backspace takes the empty item out of the list, and the next one takes the line away
    state = caret(state, 'three')
    state = state.apply(state.tr.delete(state.selection.from - 5, state.selection.from))
    state = run(state, liftListItem(listItem))
    expect(criteriaOf(state)).toBe('1. one\n2. two\n\n4. four\n5. five\n')
    state = run(state, joinListsBackward)
    expect(criteriaOf(state)).toBe('1. one\n2. two\n4. four\n5. five\n')
    expect(state.selection.$from.parent.textContent).toBe('two')
    expect(shown(state)).toEqual([1, 2, 4, 5])
  })

  test('without the first criterion the others keep their numbers', () => {
    let state = open('1. one\n2. two\n3. three\n')
    let from = -1
    let to = -1
    state.doc.descendants((node, pos) => {
      if (from === -1 && node.type === listItem) [from, to] = [pos, pos + node.nodeSize]
    })
    state = state.apply(state.tr.delete(from, to))
    expect(criteriaOf(state)).toBe('2. two\n3. three\n')
    expect(shown(state)).toEqual([2, 3])
  })

  test('numbers with a gap are shown as they are written', () => {
    expect(shown(open('1. one\n3. three\n4. four\n9. nine\n'))).toEqual([1, 3, 4, 9])
  })

  test('two criteria with one number stay as written, so the checks can name them; what others change is not numbered here', () => {
    const state = open('1. one\n2. two\n2. three\n')
    expect(shown(state)).toEqual([1, 2, 2])
    expect(criteriaOf(type(caret(state, 'three'), '!'))).toBe('1. one\n2. two\n2. three!\n')
    const theirs = caret(open('1. one\n2. two\n'), 'one')
    let split = theirs
    enter(theirs, (tr) => (split = theirs.apply(tr.setMeta(ySyncPluginKey, { isChangeOrigin: true }))))
    expect(criteriaOf(split)).toBe('1. one\n2.\n2. two\n')
  })

  test('two lists put together: a number that the list above has too becomes a new one, any other is kept', () => {
    let state = open('1. one\n2. two\n3. three\n\n<!-- -->\n\n1. first again\n7. seven\n2. second again\n')
    // What stands between the two lists is taken away, and Backspace at the start of the second puts it to the first
    let end = 0
    state.doc.forEach((block, offset) => (end ||= block.type.name === 'orderedList' ? offset + block.nodeSize : 0))
    expect(state.doc.nodeAt(end)!.type.name).not.toBe('orderedList')
    state = state.apply(state.tr.delete(end, end + state.doc.nodeAt(end)!.nodeSize))
    expect(shown(state)).toEqual([1, 2, 3, 1, 7, 2])
    state = run(caret(state, 'first again', 'start'), joinListsBackward)
    expect(criteriaOf(state)).toBe('1. one\n2. two\n3. three\n8. first again\n7. seven\n9. second again\n')
    expect(shown(state)).toEqual([1, 2, 3, 8, 7, 9])
  })

  test('criteria written with their ID first, and steps elsewhere, are left alone', () => {
    let state = caret(open('1. 1.1 WHEN one\n2. 1.2 WHEN two\n'), '1.1 WHEN one')
    state = run(state, enter)
    expect(numberDecorations(state.doc).find()).toEqual([])
    const steps = '1. first\n2. second\n'
    const other = EditorState.create({ doc: schema.nodeFromJSON(parseSpecMarkdown(`# Requirements Document\n\n## Introduction\n\n${steps}`, 'requirements').doc), plugins: [criterionNumbersPlugin()] })
    const split = run(caret(other, 'first'), enter)
    expect(serializeSpecDoc(split.doc)).toContain('1. first\n2.\n2. second\n')
    expect(numberDecorations(split.doc).find()).toEqual([])
  })

  test('a requirement that gets another number: whether its criteria are written with their ID is asked again', () => {
    // under Requirement 1, "2.1" is a word of the criterion like any other
    let state = open('1. 2.1 WHEN one\n5. 2.2 WHEN two\n')
    expect(shown(state)).toEqual([1, 5])
    state = caret(state, 'Requirement 1: Pay')
    const from = state.selection.from - ' 1: Pay'.length + 1
    state = state.apply(state.tr.insertText('2', from, from + 1))
    expect(serializeSpecDoc(state.doc)).toContain('### Requirement 2: Pay')
    expect(numberDecorations(state.doc).find()).toEqual([])
  })

  test('a key in a document of 1,000 requirements reads again only what it changed, and looks up no position', () => {
    const many = Array.from({ length: 1_000 }, (_, i) => `### Requirement ${i + 1}: Item ${i + 1}\n\n#### Acceptance Criteria\n\n1. first of ${i + 1}\n2. second of ${i + 1}\n`).join('\n')
    let state = EditorState.create({ doc: schema.nodeFromJSON(parseSpecMarkdown(`# Requirements Document\n\n## Requirements\n\n${many}`, 'requirements').doc), plugins: [criterionNumbersPlugin()] })
    state = caret(state, 'second of 500')
    const text = Object.getOwnPropertyDescriptor(ProseMirrorNode.prototype, 'textContent')!
    const { nodeAt } = ProseMirrorNode.prototype
    let reads = 0
    let lookups = 0
    Object.defineProperty(ProseMirrorNode.prototype, 'textContent', { ...text, get(this: ProseMirrorNode) { reads++; return text.get!.call(this) as string } })
    ProseMirrorNode.prototype.nodeAt = function (pos) { lookups++; return nodeAt.call(this, pos) }
    try {
      state = type(type(state, '!'), '?')
    } finally {
      Object.defineProperty(ProseMirrorNode.prototype, 'textContent', text)
      ProseMirrorNode.prototype.nodeAt = nodeAt
    }
    expect(serializeSpecDoc(state.doc)).toContain('2. second of 500!?\n')
    // the two criteria of the list, once for each key
    expect(reads).toBeLessThanOrEqual(4)
    expect(lookups).toBe(0)
    // and a new criterion there still gets its number
    expect(serializeSpecDoc(type(run(state, enter), 'new').doc)).toContain('2. second of 500!?\n3. new\n')
  })
})
