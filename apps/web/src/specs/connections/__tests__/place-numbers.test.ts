/** The numbers of the criteria as buttons (LNK-3): which places have one, and that they stay with their item while the text is written. */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema, type SpecDocumentKind } from '@nexgile/spec-editor'
import { placesIn } from '../../sources/useRequirementSources'
import { hasPlaceNumbers, numbersOfPlaces, placeNumbersKey, placeNumbersPlugin, setPlaceNumbers, showsNumbers } from '../place-numbers'

const REQUIREMENTS = (...criteria: string[]) => `# Requirements: Basket\n\n## Introduction\n\nWords.\n\n## Requirements\n\n### Requirement 1: Keep\n\n**User Story:** As a buyer, I want it.\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`
const [A, B] = ['WHEN a customer signs in THE SYSTEM SHALL keep every item.', 'WHEN a basket is old THE SYSTEM SHALL empty it.']

function opened(markdown: string, kind: SpecDocumentKind = 'requirements') {
  const schema = specSchema(kind)
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc), plugins: [placeNumbersPlugin()] })
  const numbersOf = (at: EditorState) => numbersOfPlaces(at.doc, placesIn({ state: at }, kind))
  const drawn = state.apply(setPlaceNumbers(state.tr, { numbers: numbersOf(state), label: (place) => `Connections of ${place}`, open: () => undefined }))
  return { drawn, numbersOf }
}
/** The words of the item that each number stands before, by what the editor draws. */
const shown = (state: EditorState) => placeNumbersKey.getState(state)!.decorations.find().flatMap((one) => (one.spec.placeNumber === undefined ? [] : [[one.spec.placeNumber as string, state.doc.resolve(one.from).nodeAfter!.textContent]]))

describe('the number of each criterion', () => {
  test('a criterion has one, a requirement in its heading and a heading have none', () => {
    const { drawn } = opened(REQUIREMENTS(A, B))
    expect(shown(drawn)).toEqual([['1.1', A], ['1.2', B]])
  })
  test('of a stable id only what tells it apart; one that the line says already has a picture in its place', () => {
    const stable = REQUIREMENTS(A).replace('Requirement 1: Keep', 'REQ-SAV-001: Keep')
    expect(opened(stable).drawn && shown(opened(stable).drawn)).toEqual([['001.1', A]])
    const feature = '# Billing\n\n## Requirements\n\n- REQ-BIL-001: Refunds over 500 need approval.\n- No id yet.\n'
    const { numbersOf, drawn } = opened(feature, 'feature')
    expect(numbersOf(drawn).map((one) => [one.anchor, one.number, one.isWritten])).toEqual([['REQ-BIL-001', '001', true]])
  })
  test('two places on one line have one button, of the first', () => {
    const { drawn } = opened(REQUIREMENTS(A))
    const places = placesIn({ state: drawn }, 'requirements')
    const one = places.find((place) => place.anchor.id === '1.1')!
    const both = numbersOfPlaces(drawn.doc, [one, { ...one, anchor: { ...one.anchor, id: '1.2' } }])
    expect(both.map((place) => place.number)).toEqual(['1.1'])
  })
  test('while somebody writes, each stays with its item, and one that is deleted goes with its number', () => {
    const { drawn, numbersOf } = opened(REQUIREMENTS(A, B))
    const [, second] = numbersOf(drawn)
    const above = drawn.apply(drawn.tr.insertText('More. ', 2))
    expect(shown(above)).toEqual([['1.1', A], ['1.2', B]])
    expect(showsNumbers(above, numbersOf(above))).toBe(true)
    const gone = drawn.apply(drawn.tr.delete(second!.pos, second!.pos + drawn.doc.nodeAt(second!.pos)!.nodeSize))
    expect(shown(gone)).toEqual([['1.1', A]])
  })
  test('nothing of them is in the text, and none is drawn after they were taken away', () => {
    const { drawn, numbersOf } = opened(REQUIREMENTS(A, B))
    expect(drawn.doc.textContent).not.toContain('1.1')
    const without = drawn.apply(setPlaceNumbers(drawn.tr, null))
    expect(shown(without)).toEqual([])
    expect([showsNumbers(without, numbersOf(without)), showsNumbers(without, [])]).toEqual([false, true])
  })
  test('texts that have requirements', () => {
    expect((['requirements', 'bugfix', 'feature', 'design', 'tasks', 'knowledge', 'product'] as const).filter(hasPlaceNumbers)).toEqual(['requirements', 'bugfix', 'feature'])
  })
})
