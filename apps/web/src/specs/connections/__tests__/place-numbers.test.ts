/** The numbers of the criteria as buttons (LNK-3): which places have one, and that they stay with their item while the text is written. */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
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
  test('who has no connections here reads the same numbers, and a line that begins with its number has no second one', () => {
    const { drawn, numbersOf } = opened(REQUIREMENTS(A, B))
    const read = drawn.apply(setPlaceNumbers(drawn.tr, { numbers: numbersOf(drawn), label: (place) => place, open: null }))
    expect(shown(read)).toEqual([['1.1', A], ['1.2', B]])
    const feature = opened('# Billing\n\n## Requirements\n\n- REQ-BIL-001: Refunds over 500 need approval.\n', 'feature')
    expect(shown(feature.drawn)).toHaveLength(1)
    expect(shown(feature.drawn.apply(setPlaceNumbers(feature.drawn.tr, { numbers: feature.numbersOf(feature.drawn), label: (place) => place, open: null })))).toEqual([])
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
  test('while somebody else writes, whose text comes as a whole list in the place of the one before, each stays too', () => {
    const { drawn } = opened(REQUIREMENTS(A, B))
    const theirs = opened(REQUIREMENTS(A.replace('every item', 'each item'), B)).drawn.doc
    const after = drawn.apply(drawn.tr.replaceWith(0, drawn.doc.content.size, theirs.content).setMeta(ySyncPluginKey, { isChangeOrigin: true }))
    expect(shown(after)).toEqual([['1.1', A.replace('every item', 'each item')], ['1.2', B]])
  })
  test('nothing of them is in the text, and none is drawn after they were taken away', () => {
    const { drawn, numbersOf } = opened(REQUIREMENTS(A, B))
    expect(drawn.doc.textContent).not.toContain('1.1')
    const without = drawn.apply(setPlaceNumbers(drawn.tr, null))
    expect(shown(without)).toEqual([])
    expect([showsNumbers(without, numbersOf(without)), showsNumbers(without, [])]).toEqual([false, true])
  })
  test('after every edit the same is drawn as from the start, and what stands apart from it is not drawn again', () => {
    // a list of the same length each time (mulberry32)
    let seed = 7
    const random = (below: number) => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below)
    }
    const drawnIn = (state: EditorState) => placeNumbersKey.getState(state)!.decorations.find().map((one) => [one.from, one.to, one.spec.placeAnchor as string, one.spec.placeNumber as string | undefined, (one as unknown as { type: { attrs?: { class?: string } } }).type.attrs?.class ?? '']).sort((a, b) => Number(a[0]) - Number(b[0]) || String(a[4]).localeCompare(String(b[4])))
    const texts: [string, SpecDocumentKind][] = [
      [`${REQUIREMENTS(A, B, A)}\n### Requirement 2: Empty\n\n**User Story:** As a buyer, I want it.\n\n#### Acceptance Criteria\n\n1. ${A}\n2. ${B}\n\n   - A line below.\n\n3. ${A}\n`, 'requirements'],
      ['# Billing\n\n## Requirements\n\n- REQ-BIL-001: Refunds over 500 need approval.\n- No id yet.\n- REQ-BIL-002: A refund has a reason.\n\nREQ-BIL-003: A line of its own.\n\nREQ-BIL-002: Said twice.\n', 'feature'],
    ]
    for (const [markdown, kind] of texts) {
      for (let round = 0; round < 60; round++) {
        let { drawn: state } = opened(markdown, kind)
        for (let step = 0; step < 6; step++) {
          const { doc } = state
          const from = 1 + random(doc.content.size - 2)
          const to = Math.min(doc.content.size - 1, from + random(random(3) === 0 ? 120 : 4))
          const what = random(5)
          let { tr } = state
          try {
            if (what === 0) tr = tr.insertText('words', from)
            else if (what === 1) tr = tr.delete(from, to)
            else if (what === 2) tr = tr.split(from, 1 + random(2))
            else if (what === 3) tr = tr.replaceWith(from, to, doc.slice(random(from), from).content).insertText('!', 1)
            else tr = tr.replace(from, to, doc.slice(from, Math.min(doc.content.size, to + random(60))))
          } catch {
            // an edit that this text does not take
            continue
          }
          state = state.apply(tr)
          const { numbers, label, open } = placeNumbersKey.getState(state)!
          const anew = state.apply(setPlaceNumbers(state.tr, { numbers, label, open }))
          expect([round, step, what, drawnIn(state)]).toEqual([round, step, what, drawnIn(anew)])
        }
      }
    }
  })
  test('a key in one of five hundred criteria draws only this one again; an edit of many steps draws all', () => {
    const { drawn } = opened(REQUIREMENTS(...Array.from({ length: 500 }, (_, i) => (i % 2 ? A : B))))
    let asked = 0
    const label = (place: string) => (asked++, `Connections of ${place}`)
    const { numbers, open } = placeNumbersKey.getState(drawn)!
    const counted = drawn.apply(setPlaceNumbers(drawn.tr, { numbers, open, label }))
    expect([numbers.length, asked]).toEqual([500, 500])
    const typesAt = (state: EditorState, pos: number) => placeNumbersKey.getState(state)!.decorations.find(pos, pos + 1).map((one) => (one as unknown as { type: object }).type)

    asked = 0
    const typed = counted.apply(counted.tr.insertText('x', numbers[250]!.pos + 10))
    expect(asked).toBe(1)
    // the same objects elsewhere, before and behind it: the editor sees at once that nothing has changed there
    for (const [before, after] of [[numbers[5]!.pos, numbers[5]!.pos], [numbers[400]!.pos, numbers[400]!.pos + 1]] as const) {
      const [was, is] = [typesAt(counted, before), typesAt(typed, after)]
      expect(is.length).toBeGreaterThan(1)
      expect(is.every((type, i) => type === was[i])).toBe(true)
    }

    asked = 0
    const many = typed.tr
    for (const { pos } of placeNumbersKey.getState(typed)!.numbers.slice(0, 60)) many.insertText('x', many.mapping.map(pos) + 10)
    const after = typed.apply(many)
    expect(asked).toBe(500)
    expect(shown(after).length).toBe(500)
  })
  test('texts that have requirements', () => {
    expect((['requirements', 'bugfix', 'feature', 'design', 'tasks', 'knowledge', 'product'] as const).filter(hasPlaceNumbers)).toEqual(['requirements', 'bugfix', 'feature'])
  })
})
