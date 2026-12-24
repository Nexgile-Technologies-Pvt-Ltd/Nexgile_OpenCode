/**
 * TRC-4: the days of a requirement's source in the Sources tab: the file's or the passage's own, the question near and after
 * the end, what the passage names, who may say so; and the mark of a place whose source starts later.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { RequirementSource } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { SourceItem, type SourceItemProps } from '../SourceList'
import { askedOf, changedAtOf, groupSources, placesOfList, startsOn, toCheck } from '../model'
import { markElement, placeAnchors } from '../source-marks'
import { marksOf } from '../useRequirementSources'
import { serializeSpecDocWithLines } from '@nexgile/spec-editor/codec'
import { A, B, hidden, markdownOf, ORG, places, source, stateOf, text } from './fixtures'

type Validity = NonNullable<RequirementSource['validity']>
const noop = () => undefined
const days = (over: Partial<Validity> = {}): Validity => ({ from: null, to: null, holds: 'now', own: false, asks: null, found: null, ...over })
const SINCE = '2026-12-11T10:00:00.000Z'
const ENDS = days({ to: '2027-01-10', asks: { step: 'ending', since: SINCE } })
const item = (validity: Validity | undefined, over: Partial<SourceItemProps> = {}, more: Partial<RequirementSource> = {}) =>
  render(createElement(SourceItem, { orgId: ORG, source: source({ ...(validity ? { validity } : {}), ...more }), pathname: '/o/acme/specs/SHOP/s/refunds/requirements', onRemove: noop, onStillRight: noop, onReplace: noop, onDays: async () => null, ...over } as SourceItemProps))

describe('in the Sources tab', () => {
  test('the file\'s days are a badge; the passage can have its own, and give them back', () => {
    const files = item(days({ to: '2027-06-30' }))
    expect(files).toContain('data-source-days="file"')
    expect(textOf(files)).toContain('Valid until Jun 30, 2027')
    expect(files).toContain('data-source-days-set=""')
    expect(files).not.toContain('data-source-days-undo')
    const own = item(days({ from: '2027-07-01', holds: 'not_yet', own: true }))
    expect(textOf(own)).toContain('Valid from Jul 1, 2027')
    expect(textOf(own)).toContain('Days of this passage alone.')
    expect(own).toContain('data-source-days-undo=""')
    expect(textOf(item(days({ own: true })))).toContain('This passage has no first or last day, whatever its file says.')
  })
  test('what the words name can be taken over with one press, by who may', () => {
    const found = days({ found: { from: '2027-07-01', to: null, words: 'from 1 July 2027' } })
    expect(textOf(item(found))).toContain('The passage says “from 1 July 2027”.')
    expect(textOf(item(found))).toContain('Yes, from Jul 1, 2027')
    const reader = item(found, { onDays: null })
    for (const part of ['data-knowledge-days-yes', 'data-source-days-set', 'The passage says']) expect(reader).not.toContain(part)
  })
  test('near its last day, and after it, it asks whether the place still holds, and another source can be chosen', () => {
    const ending = item(ENDS)
    expect(textOf(ending)).toContain('What the source says ends on Jan 10, 2027. Does this still hold until then?')
    expect(textOf(ending)).toContain('Still right')
    expect(textOf(ending)).toContain('Choose another source')
    const ended = item(days({ to: '2027-01-10', holds: 'ended', asks: { step: 'ended', since: SINCE } }))
    expect(textOf(ended)).toContain('What the source says ended on Jan 10, 2027. Does this still hold?')
    // nobody is asked: no question, no answer
    const calm = item(days({ to: '2027-01-10' }))
    for (const part of ['data-source-ends', 'Still right', 'Choose another source']) expect(calm).not.toContain(part)
    // who may not answer reads the question
    const reader = item(ENDS, { onStillRight: null, onReplace: null, onDays: null })
    expect(reader).toContain('data-source-ends="ending"')
    expect(textOf(reader)).not.toContain('Still right')
  })
  test('a page of a file nobody can open says that it ends, and not when; a file that is gone takes no days', () => {
    const secret = render(createElement(SourceItem, { orgId: ORG, source: hidden({ validity: days({ asks: ENDS.asks }) }), pathname: '/', onRemove: null } as unknown as SourceItemProps))
    expect(textOf(secret)).toContain('What a source says that you cannot open ends soon, or is over.')
    expect(secret).not.toContain('2027')
    expect(item(undefined, {}, { fileState: 'deleted' as never })).not.toContain('data-source-days-set')
  })
})

describe('what is asked', () => {
  test('changed words first, then a withdrawn file, then the end', () => {
    const withdrawn = { at: '2026-12-20T10:00:00.000Z', reason: null, note: null, toCheck: true }
    expect(askedOf(source({ validity: ENDS }))).toBe('validity')
    expect(askedOf(source({ validity: ENDS, withdrawn }))).toBe('withdrawn')
    // somebody said that it holds although the file is withdrawn: the end is still asked
    expect(askedOf(source({ validity: ENDS, withdrawn: { ...withdrawn, toCheck: false } }))).toBe('validity')
    expect([toCheck(source({ validity: ENDS })), toCheck(source({ validity: days({ to: '2027-01-10' }) }))]).toEqual([true, false])
    expect(changedAtOf(source({ validity: ENDS }))).toBe(SINCE)
  })
})

describe('the mark of a place', () => {
  test('says from when on it holds, while a source starts later: of several the last day', () => {
    const later = (from: string) => source({ validity: days({ from, holds: 'not_yet' }) })
    expect(startsOn([source(), later('2027-07-01'), later('2027-03-01')])).toBe('2027-07-01')
    expect(startsOn([source({ validity: days({ from: '2026-01-01' }) })])).toBeNull()

    const state = stateOf(text([1, A], [2, B]))
    const anchors = places(markdownOf(state))
    const sources = [later('2027-07-01'), source({ anchor: '1.2', anchorText: B })]
    const marks = marksOf(groupSources(sources, placesOfList(sources, new Map(), anchors), anchors), placeAnchors(anchors, { doc: state.doc, ...serializeSpecDocWithLines(state.doc) }), (key, values) => en(key, values))
    expect(marks.map((m) => [m.anchor, m.from])).toEqual([['1.1', 'from Jul 1, 2027'], ['1.2', undefined]])
    expect(marks[0]!.label).toBe('1 from Jul 1, 2027 (1 source: Criterion 1.1)')

    const made: string[] = []
    const element = () => ({ setAttribute: noop, appendChild: noop, append: (...parts: unknown[]) => made.push(...parts.filter((part) => typeof part === 'string')), addEventListener: noop, set textContent(value: string) { made.push(value) } })
    markElement(marks[0]!, noop, { createElement: element, createElementNS: element } as unknown as Document)
    expect(made).toEqual(['1', 'from Jul 1, 2027', ' '])
    // the button is named by the words on it first, so that it can be spoken to
    expect(marks[0]!.label).toStartWith('1 from Jul 1, 2027')
  })
})
