/**
 * BIG-2: the marks of a page that waits are decoration, and what they strike through is what `withoutRequirements` takes out of the text: a
 * person sees go what goes.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import type { PageFlag, PageToTakeSource } from '@nexgile/platform-client'
import { parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { serializeSpecDocWithLines } from '@nexgile/spec-editor/codec'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { placeAnchors } from '../../sources/source-marks'
import { withoutRequirements } from '../model'
import { blocksOf, drawPageMarks, pageMarksKey, pageMarksPlugin, showPageMarks, sourceMarkOf, type MarkWords } from '../page-marks'
import { FIRST, SECOND, text } from './fixtures'

const SCHEMA = specSchema('feature')
const words: MarkWords = { leaveOut: 'Leave out', putBack: 'Put back', leftOut: 'left out', leaveOutOf: String, putBackOf: String, kind: String, flag: (f) => f.text, sources: String, concluded: 'concluded', concludedOf: String, beside: (n) => `${n} · concluded`, besideOf: (n, place) => `${n} · concluded: ${place.id} goes further`, sourceKind: (s) => s.kind }
const stateOf = (markdown: string) => EditorState.create({ schema: SCHEMA, doc: SCHEMA.nodeFromJSON(parseSpecMarkdown(markdown, 'feature').doc), plugins: [pageMarksPlugin()] })
const placesOf = (state: EditorState) => placeAnchors(sourceAnchorsOf(serializeSpecDoc(state.doc), 'feature'), { doc: state.doc, ...serializeSpecDocWithLines(state.doc) })
const flag = (anchor: string | null): PageFlag => ({ kind: 'contradicts', reason: 'point', anchor, text: 'Until when?' })
const source = (anchor: string, over: Partial<PageToTakeSource> = {}): PageToTakeSource => ({ anchor, kind: 'knowledge', name: 'handbook.md', section: null, quote: null, ...over })

function drawn(state: EditorState, over: Partial<Parameters<typeof drawPageMarks>[2]> = {}) {
  const set = drawPageMarks(state.doc, placesOf(state), { flags: [], sources: [], open: new Set(), left: new Set(), mayChoose: true, words, onChoose: () => undefined, onSources: () => undefined, ...over })
  return { set, keys: set.find().map((d) => String(d.spec.key ?? 'struck')) }
}

describe('the marks of a page that waits', () => {
  const whole = text(FIRST, SECOND)
  const state = stateOf(whole)

  test('what is struck through is what goes, for every requirement of the page', () => {
    for (const [id, stays] of [['REQ-CAN-001', SECOND], ['REQ-CAN-002', FIRST]] as const) {
      const place = placesOf(state).find((p) => p.anchor.id === id)!
      const struck = blocksOf(state.doc, place.from)
      let tr = state.tr
      for (const { from, to } of [...struck].reverse()) tr = tr.delete(from, to)
      expect(serializeSpecDoc(tr.doc).trim()).toBe(text(stays).trim())
      expect(withoutRequirements(whole, 'feature', [id])).toBe(text(stays))
    }
  })
  test('a page that somebody may only read has no button to leave something out, and what was left out stays marked', () => {
    expect(drawn(state).keys).toEqual(['choice:REQ-CAN-001:false', 'choice:REQ-CAN-002:false'])
    expect(drawn(state, { mayChoose: false }).keys).toEqual([])
    const left = drawn(state, { left: new Set(['REQ-CAN-002']) }).keys
    expect(left.filter((k) => k === 'struck')).toHaveLength(3)
    expect(left).toContain('left:REQ-CAN-002')
    expect(left).toContain('choice:REQ-CAN-002:true')
  })
  test('flags and sources stand at their places; a place that the text does not have gets none, and a list opens on a press', () => {
    const sources = [source('REQ-CAN-001.1'), source('REQ-CAN-001.1', { kind: 'code', name: 'cancel.ts' }), source('REQ-CAN-009')]
    const anchors = placesOf(state).map((p) => p.anchor.id)
    const first = anchors.find((a) => a !== 'REQ-CAN-001' && placesOf(state).find((p) => p.anchor.id === a)?.anchor.kind === 'criterion')!
    const here = sources.map((s) => (s.anchor === 'REQ-CAN-001.1' ? { ...s, anchor: first } : s))
    const closed = drawn(state, { sources: here, flags: [flag(first), flag(null), flag('REQ-CAN-009')], mayChoose: false }).keys
    expect(closed.filter((k) => k.startsWith('sources:'))).toEqual([`sources:${first}:2:false`])
    expect(closed.filter((k) => k.startsWith('flag:'))).toEqual([`flag:${first}:0:contradicts`])
    expect(closed.some((k) => k.startsWith('source-list:'))).toBe(false)
    expect(drawn(state, { sources: here, open: new Set([first]) }).keys).toContain(`source-list:${first}`)
  })
  test('a place that the agent concluded says so, also beside a source that says less than it', () => {
    const place = placesOf(state)[0]!.anchor
    const marks = { ...words, sources: (n: number) => `${n} sources`, concludedOf: () => 'only concluded' }
    const of = (...kinds: PageToTakeSource['kind'][]) => sourceMarkOf(kinds.map((kind) => ({ kind })), place, marks)
    expect(of('knowledge', 'code')).toEqual({ count: 2, label: '2 sources' })
    expect(of('conclusion')).toEqual({ count: 0, text: 'concluded', label: 'only concluded', doubtful: true })
    expect(of('knowledge', 'conclusion')).toEqual({ count: 1, text: '1 · concluded', label: `1 · concluded: ${place.id} goes further`, doubtful: true })
    // drawn anew when only that changes
    const first = placesOf(state).find((p) => p.anchor.kind === 'criterion')!.anchor.id
    const keyOf = (kind: PageToTakeSource['kind']) => drawn(state, { sources: [source(first), source(first, { kind })] }).keys.find((k) => k.startsWith('sources:'))
    expect(keyOf('knowledge')).not.toBe(keyOf('conclusion'))
  })
  test('the marks leave the text and what can be undone as they are, and follow what is typed', () => {
    const shown = state.apply(showPageMarks(state, drawn(state).set))
    expect(serializeSpecDoc(shown.doc)).toBe(serializeSpecDoc(state.doc))
    expect(showPageMarks(state, drawn(state).set).getMeta('addToHistory')).toBe(false)
    const at = placesOf(shown)[0]!
    const typed = shown.apply(shown.tr.insertText('Really ', at.from))
    const marks = (s: EditorState) => pageMarksKey.getState(s)!.find().map((d) => d.from)
    expect(marks(typed)).toEqual(marks(shown).map((from) => from + 7))
  })
})
