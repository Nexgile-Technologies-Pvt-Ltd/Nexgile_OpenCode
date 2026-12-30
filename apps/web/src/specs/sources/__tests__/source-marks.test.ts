/**
 * TRC-1.3: the marks of sources in the text: decorations that leave the document and its Markdown as they are, follow
 * every edit, stay when the binding draws the same document again, and name their place for a screen reader.
 */
import { describe, expect, test } from 'bun:test'
import type { EditorState } from '@tiptap/pm/state'
import { decideSuggestion, proposeSuggestion } from '@nexgile/spec-editor'
import { serializeSpecDocWithLines } from '@nexgile/spec-editor/codec'
import { criterionTestsKey, criterionTestsPlugin, setCriterionAnchors, setCriterionCounts } from '../../tests/criterion-tests'
import { anchorAt, followPlaces, markElement, placeAnchors, setSourceMarks, sourceMarksKey, sourceMarksPlugin, type SourceMark } from '../source-marks'
import { en } from '../../__tests__/fixtures'
import { groupSources, placesOfList } from '../model'
import { marksOf } from '../useRequirementSources'
import { A, B, CHANGED, code, docOf, markdownOf, places, source, stateOf, text } from './fixtures'

const noop = () => undefined
const shown = (state: EditorState) =>
  sourceMarksKey
    .getState(state)!
    .decorations.find()
    .map((d) => [d.spec.sourceAnchor, d.spec.count, state.doc.textBetween(Math.max(0, d.from - 9), d.from, ' ')])
const placedIn = (state: EditorState) => placeAnchors(places(markdownOf(state)), { doc: state.doc, ...serializeSpecDocWithLines(state.doc) })
const markAt = (state: EditorState, anchor: string, count = 1): SourceMark => ({ anchor, pos: placedIn(state).find((p) => p.anchor.id === anchor)!.to, count, toCheck: 0, label: `${count} of ${anchor}` })

describe('marks', () => {
  const start = stateOf(text([1, A], [2, B]))
  const marked = start.apply(setSourceMarks(start.tr, [markAt(start, '1.1', 2), markAt(start, '1.2')], noop))

  test('stand after the words of their places, and change neither the document nor its Markdown', () => {
    expect(shown(marked)).toEqual([['1.1', 2, 'request.'], ['1.2', 1, ' giver.']].map(([a, n, w]) => [a, n, expect.stringContaining(String(w).trim())]))
    expect(marked.doc.eq(start.doc)).toBe(true)
    expect(markdownOf(marked)).toBe(text([1, A], [2, B]))
    expect(marked.doc.textContent).toBe(start.doc.textContent)
    // not something to undo
    expect(setSourceMarks(start.tr, [], noop).getMeta('addToHistory')).toBe(false)
  })
  test('go with the text while it is typed in, and with a criterion that is deleted', () => {
    const at = placedIn(marked).find((p) => p.anchor.id === '1.1')!
    const typed = marked.apply(marked.tr.insertText('Kindly: ', at.from))
    expect(shown(typed).map((m) => m[2])).toEqual(shown(marked).map((m) => m[2]))
    const deleted = marked.apply(marked.tr.delete(at.from - 2, at.to + 2))
    expect(shown(deleted).map((m) => m[0])).toEqual(['1.2'])
    expect(shown(marked.apply(setSourceMarks(marked.tr, [], noop)))).toEqual([])
  })
  test('stay with their words, as the test counts do, while a new criterion is suggested below them and once it is accepted or taken back', () => {
    const next = 'WHEN a parcel is lost THEN THE system SHALL say so.'
    const id = '00000000-0000-4000-8000-0000000000f1'
    const both = stateOf(text([1, A], [2, B]), [sourceMarksPlugin(), criterionTestsPlugin(noop)])
    const end = placedIn(both).find((p) => p.anchor.id === '1.2')!.to
    const suggested = both.tr
    proposeSuggestion(suggested, { kind: 'insert', id, from: end, to: end, text: `\n${next}` })
    let state = both.apply(suggested)
    const placed = placedIn(state)
    const criteria = placed.filter((p) => p.anchor.kind === 'criterion')
    expect(criteria.map((p) => p.anchor.id)).toEqual(['1.1', '1.2'])
    state = state.apply(setSourceMarks(state.tr, [markAt(state, '1.1'), markAt(state, '1.2')], noop))
    state = state.apply(setCriterionAnchors(state.tr, criteria.map((p) => ({ id: p.anchor.id, pos: p.to })), state.doc))
    state = state.apply(setCriterionCounts(state.tr, { counts: new Map(), changed: new Map(), text: () => 'No test', label: () => '', href: () => null }))
    const counted = (now: EditorState) => criterionTestsKey.getState(now)!.decorations.find().map((d) => [d.spec.criterionId, now.doc.textBetween(Math.max(0, d.from - 9), d.from, ' ')])
    const words = shown(marked).map(([anchor, , before]) => [anchor, before])
    const stand = (now: EditorState) => [shown(now).map(([anchor, , before]) => [anchor, before]), counted(now)]
    expect(stand(state)).toEqual([words, words])
    // who reads the new line is still at the criterion it stands in
    expect(anchorAt(placed, end + 5)?.id).toBe('1.2')
    for (const decision of ['accept', 'reject'] as const) {
      const tr = state.tr
      decideSuggestion(tr, id, decision)
      const decided = state.apply(tr)
      expect(decided.doc.textContent.includes(next)).toBe(decision === 'accept')
      expect(stand(decided)).toEqual([words, words])
      // words that went take what stands behind them along, also when the next line went with them
      const gone = state.apply(state.tr.delete(end - 4, end + 4))
      expect(stand(gone)).toEqual([words.slice(0, 1), words.slice(0, 1)])
    }
  })
  test('stay when the same document is drawn again as a whole (the binding does so when the mode changes), as the test counts do', () => {
    const both = stateOf(text([1, A], [2, B]), [sourceMarksPlugin(), criterionTestsPlugin(noop)])
    const pos = placedIn(both).find((p) => p.anchor.id === '1.1')!.to
    let state = both.apply(setSourceMarks(both.tr, [markAt(both, '1.1')], noop))
    state = state.apply(setCriterionAnchors(state.tr, [{ id: '1.1', pos }], state.doc))
    state = state.apply(setCriterionCounts(state.tr, { counts: new Map(), changed: new Map(), text: () => 'No test', label: () => '', href: () => null }))
    expect(criterionTestsKey.getState(state)!.decorations.find()).toHaveLength(1)
    const again = state.apply(state.tr.replaceWith(0, state.doc.content.size, docOf(text([1, A], [2, B])).content))
    expect(again.doc.firstChild).not.toBe(state.doc.firstChild)
    expect([shown(again).length, criterionTestsKey.getState(again)!.decorations.find().length]).toEqual([1, 1])
    // another text in its place takes them away until the places are read again
    const other = state.apply(state.tr.replaceWith(0, state.doc.content.size, docOf(text([1, B])).content))
    expect(shown(other)).toEqual([])
  })
})

describe('the place of the caret', () => {
  const state = stateOf(text([1, A], [2, B], [2, A]))
  const placed = placedIn(state)
  const at = (id: string) => placed.find((p) => p.anchor.id === id)!
  test('the criterion or heading it is in, else the requirement or heading it is under', () => {
    expect(placed.map((p) => p.anchor.id)).toEqual(['#requirements-refunds', '#introduction', '1', '#acceptance-criteria', '1.1', '1.2', '1.2~2'])
    expect(anchorAt(placed, at('1.2').from + 3)?.id).toBe('1.2')
    expect(anchorAt(placed, at('1.2~2').to)?.id).toBe('1.2~2')
    expect(anchorAt(placed, at('#introduction').to + 3)?.id).toBe('#introduction')
    expect(anchorAt(placed.slice(1), 1)).toBeNull()
  })
  test('while the text changes each place moves with its line, and one that is deleted names nothing any more', () => {
    const criterion = at('1.2')
    const typed = state.tr.insertText('More. ', at('1.1').from).insertText(' Always.', criterion.to + 6)
    const moved = followPlaces(placed, typed.mapping)
    const wordsAt = (id: string) => {
      const one = moved.find((p) => p.anchor.id === id)!
      return typed.doc.textBetween(one.from, one.to)
    }
    expect([wordsAt('1.1'), wordsAt('1.2'), wordsAt('1.2~2')]).toEqual([`More. ${A}`, `${B} Always.`, A])
    expect(moved.find((p) => p.anchor.id === '1.2')!.itemTo).toBe(criterion.itemTo! + 'More.  Always.'.length)
    const { tr } = state
    tr.delete(criterion.from, criterion.to)
    const left = followPlaces(placed, tr.mapping)
    expect(left.map((p) => p.anchor.id)).not.toContain('1.2')
    expect(anchorAt(left, tr.mapping.map(at('1.2~2').from) + 3)?.id).toBe('1.2~2')
  })
  test('the criterion, also from the lines below its first one: how a quality target is measured', () => {
    const more = stateOf(text([1, `${A}\n   _Quality target: Refund. Measured with: a load test._`], [2, B]))
    const read = placedIn(more)
    const at = (type: string) => {
      let found = -1
      more.doc.descendants((node, pos) => {
        if (node.type.name === type) found = pos
      })
      return found
    }
    expect(anchorAt(read, at('specMetaLine'))?.id).toBe('1.1')
    expect(anchorAt(read, read.find((p) => p.anchor.id === '1.2')!.from + 2)?.id).toBe('1.2')
  })
})

test('the button: its count is not the only thing it says, a click keeps the caret and opens its place', () => {
  const listeners = new Map<string, (event: { preventDefault(): void }) => void>()
  const element = (tag: string) => ({ tag, attrs: {} as Record<string, string>, children: [] as unknown[], textContent: '', setAttribute(k: string, v: string) { this.attrs[k] = v }, append(...c: unknown[]) { this.children.push(...c) }, appendChild(c: unknown) { this.children.push(c) }, addEventListener: (k: string, f: (event: { preventDefault(): void }) => void) => listeners.set(k, f) })
  const doc = { createElement: element, createElementNS: (_ns: string, tag: string) => element(tag) } as unknown as Document
  const opened: string[] = []
  const button = markElement({ anchor: '1.2', pos: 4, count: 3, toCheck: 0, label: '3 sources: Criterion 1.2' }, (anchor) => opened.push(anchor), doc) as unknown as ReturnType<typeof element> & { type: string; contentEditable: string }
  expect([button.tag, button.type, button.contentEditable, button.attrs['aria-label'], button.attrs['data-source-mark']]).toEqual(['button', 'button', 'false', '3 sources: Criterion 1.2', '1.2'])
  const [icon, count] = button.children as Array<ReturnType<typeof element>>
  expect([icon!.attrs['aria-hidden'], count!.textContent]).toEqual(['true', '3'])
  let kept = 0
  for (const kind of ['mousedown', 'click']) listeners.get(kind)!({ preventDefault: () => kept++ })
  expect([kept, opened]).toEqual([2, ['1.2']])
  // RUL-1.2: with a source to check it has a sign, not another colour alone, and says so
  expect(button.children).toHaveLength(2)
  expect(button.attrs['data-to-check']).toBeUndefined()
  const checked = markElement({ anchor: '1.2', pos: 4, count: 3, toCheck: 1, label: '3 sources: Criterion 1.2. 1 to check' }, noop, doc) as unknown as ReturnType<typeof element>
  const sign = checked.children[2] as ReturnType<typeof element>
  expect([checked.attrs['data-to-check'], checked.attrs['aria-label'], sign.textContent, sign.attrs['aria-hidden']]).toEqual(['1', '3 sources: Criterion 1.2. 1 to check', '!', 'true'])
  // REG-3: one of the files is a draft or replaced: the label says it, and the mark looks different
  expect('data-doubtful' in button.attrs).toBe(false)
  const doubtful = markElement({ anchor: '1.2', pos: 4, count: 3, label: '3 sources: Criterion 1.2 (Draft)', doubtful: true, toCheck: 0 }, noop, doc) as unknown as ReturnType<typeof element>
  expect('data-doubtful' in doubtful.attrs).toBe(true)
})

test('RUL-1.2: a place whose code a push changed says how many of its sources are to check', () => {
  const state = stateOf(text([1, A], [2, B]))
  const sources = [code({ ...CHANGED }), source(), source({ anchor: '1.2', anchorText: B })]
  const anchors = places(markdownOf(state))
  const marks = marksOf(groupSources(sources, placesOfList(sources, new Map(), anchors), anchors), placedIn(state), (key, values) => en(key, values))
  expect(marks.map((m) => [m.anchor, m.count, m.toCheck, m.label])).toEqual([
    ['1.1', 2, 1, '2 sources: Criterion 1.1. 1 to check'],
    ['1.2', 1, 0, '1 source: Criterion 1.2'],
  ])
})
