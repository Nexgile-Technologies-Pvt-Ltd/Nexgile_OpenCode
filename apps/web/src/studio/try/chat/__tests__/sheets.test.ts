/** What the page of a chat knows of the sheets beside it (TLK-1), without the page: from the answers, and from what the person has changed by hand. */
import { describe, expect, test } from 'bun:test'
import { SHEET_SENTENCES } from '@nexgile/agent-picture/sheets'
import { TRY_TOLD, type TrySheetAbout, trySheetKey } from '@nexgile/agent-spec/studio-link'
import type { SheetContent } from '@nexgile/agent-spec/sheets'
import en from '../../../../../../../packages/shared/src/i18n/locales/en.json'
import { step } from '../../__tests__/made-up'
import { type ByHand, changedBy, readOf, settled, versionsIn } from '../sheets'
import { answerIn, type TurnOfModel } from '../talk'
import { answer, asked, source, talk, tool } from './made-up'

const AT = '2026-12-28T10:00:00.000Z'
const about = (sheet: number, version: number, more: Partial<TrySheetAbout> = {}): TrySheetAbout => ({ sheet, version, kind: 'table', title: `Sheet ${sheet}`, by: 'agent', basedOn: version > 1 ? version - 1 : null, at: AT, ...more })
const turn = (number: number, sheets: TrySheetAbout[], one: object = {}): TurnOfModel => ({ group: `g${number}`, turn: number, text: 'x', files: [], answer: answer(talk('Here it is.', { sheets }), { one: asked(number, number, one) }) })
const OPEN = { state: 'running', endedAt: null } as const
const mine = (version: number, more: Partial<ByHand> = {}, change: Partial<ByHand['change']> = {}): ByHand =>
  ({ sheet: 1, version, at: AT, change: { from: version - 1, newest: version - 1, cells: [], ...change }, sentWith: null, ...more })
const TABLE: SheetContent = { kind: 'table', data: { columns: [{ title: 'Month', kind: 'text' }, { title: 'Sold', kind: 'number' }], rows: [['May', '1.00'], ['June', '2.00']], sources: [] } }

describe('the versions', () => {
  test('are those of all answers in their order, and behind them those of the person', () => {
    const all = versionsIn([turn(1, [about(1, 1), about(2, 1)]), turn(2, [about(1, 2, { by: 'person' }), about(1, 3)])], [mine(4), mine(5, {}, { title: 'Mine' })])
    expect([...all.keys()]).toEqual([1, 2])
    expect(all.get(1)!.map(({ version, by, title }) => [version, by, title])).toEqual([[1, 'agent', 'Sheet 1'], [2, 'person', 'Sheet 1'], [3, 'agent', 'Sheet 1'], [4, 'person', 'Sheet 1'], [5, 'person', 'Mine']])
    expect(all.get(1)![0]!.of).toEqual({ tryId: asked(1).id })
  })
  test('a title that was emptied is none, and what is based on a version that nobody knows is left out', () => {
    expect(versionsIn([turn(1, [about(1, 1)])], [mine(2, {}, { title: '  ' })]).get(1)!.at(-1)!.title).toBeNull()
    expect(versionsIn([turn(1, [about(1, 1)])], [mine(8)]).get(1)).toHaveLength(1)
    expect(versionsIn([], [mine(2)]).size).toBe(0)
  })
  test('one of a kind that a newer Runtime knows is shown as its text', () => {
    expect(versionsIn([turn(1, [about(1, 1, { kind: 'hologram' })])], []).get(1)![0]!.kind).toBe('document')
  })
  test('an answer of before sheets has none, and what the model was told and what stands in a sheet are no steps of the answer', () => {
    const { seen } = answer(talk('It is paid.'))
    expect(answerIn(seen!).sheets).toEqual([])
    const more = [...seen!.steps, step({ key: TRY_TOLD, kind: 'told', tools: [tool({ key: 'no' })] }), step({ key: trySheetKey({ sheet: 1, version: 1 }), kind: 'sheet', leftOut: 3 })]
    expect(answerIn({ ...seen!, steps: more })).toMatchObject({ tools: [], leftOut: 0 })
  })
})

describe('what the person has changed by hand', () => {
  test('is made out of the version before, by its kind', () => {
    expect(changedBy(TABLE, { cells: [{ line: 1, column: 1, is: '3.00' }] })).toMatchObject({ kind: 'table', data: { byHand: [{ column: 'Sold', was: '2.00', is: '3.00' }] } })
    expect(changedBy(TABLE, {})).toBe(TABLE)
    expect(changedBy({ kind: 'document', text: 'a' }, { text: 'b' })).toEqual({ kind: 'document', text: 'b' })
    expect(changedBy({ kind: 'code', text: 'a', language: 'sql' }, { text: 'b' })).toEqual({ kind: 'code', text: 'b', language: 'sql' })
    expect(changedBy({ kind: 'page', html: 'a', refused: [{ what: 'script', text: 'x', times: 1 }] }, { text: 'b' })).toEqual({ kind: 'page', html: 'b', refused: [] })
  })
  test('of a diagram is not drawn here, and of one with the same text the drawing stays', () => {
    const drawn = { kind: 'diagram', text: 'graph', drawn: {}, problem: null } as unknown as SheetContent
    expect(changedBy(drawn, { text: 'graph LR' })).toMatchObject({ text: 'graph LR', drawn: null, problem: null })
    expect(changedBy(drawn, { text: 'graph' })).toBe(drawn)
  })
  test('that does not fit is no version', () => {
    expect(changedBy(TABLE, { text: 'x' })).toBeNull()
    expect(changedBy({ kind: 'document', text: 'a' }, { cells: [{ line: 0, column: 1, is: '1' }] })).toBeNull()
    expect(changedBy(TABLE, { cells: [{ line: 99, column: 1, is: '1' }] })).toBeNull()
  })

  test('waits as long as no message has taken it', () => {
    const own = [mine(2), mine(3)]
    expect(settled(own, [turn(1, [about(1, 1)])])).toEqual({ byHand: own, moved: [] })
    expect(settled(own, [turn(1, [about(1, 1)])]).byHand).toBe(own)
  })
  test('is told by the answer when it has arrived, and waits again when its message was refused', () => {
    const sent = [mine(2, { sentWith: asked(2).id })]
    expect(settled(sent, [turn(1, [about(1, 1)]), turn(2, [], OPEN)]).byHand).toBe(sent)
    expect(settled(sent, [turn(1, [about(1, 1)]), turn(2, [about(1, 2, { by: 'person' })], OPEN)]).byHand).toEqual([])
    expect(settled(sent, [turn(1, [about(1, 1)]), turn(2, [], { state: 'failed' })]).byHand).toEqual([mine(2)])
    // the page does not know the try yet
    expect(settled(sent, [turn(1, [about(1, 1)])]).byHand).toBe(sent)
  })
  test('moves behind a version that somebody else has made meanwhile, and stays based on what it was based on', () => {
    const own = [mine(2), mine(3, {}, { from: 2 })]
    const { byHand, moved } = settled(own, [turn(1, [about(1, 1)]), turn(2, [about(1, 2), about(1, 3)])])
    expect(moved).toEqual([{ sheet: 1, from: 2, by: 2 }])
    expect(byHand.map(({ version, change: { from, newest } }) => [version, from, newest])).toEqual([[4, 1, 3], [5, 4, 4]])
  })
  test('keeps its number while it is on its way, and one of another sheet keeps it too', () => {
    const own = [mine(2, { sentWith: asked(9).id }), mine(2, { sheet: 2 })]
    const { byHand, moved } = settled(own, [turn(1, [about(1, 1), about(2, 1)]), turn(2, [about(1, 2)])])
    expect([byHand, moved]).toEqual([own, []])
  })
})

test('a source of a sheet is found in the answer that has read it, also when no sentence names it', () => {
  const read = tool({ key: 'invoice', receipt: 'r-7' })
  const one = { ...turn(1, []), answer: answer(talk('It is paid [source 1].', { sources: [source()] }), { more: { tools: [read, tool({ key: 'other', receipt: 'r-8' })] } }) }
  expect(readOf('r-7', [one])).toEqual({ tool: read, source: source() })
  expect(readOf('r-8', [one])).toMatchObject({ tool: { key: 'other' }, source: null })
  expect(readOf('r-9', [one])).toEqual({ tool: null, source: null })
})

test('the pane has every sentence, and Studio has none that nobody says', () => {
  const texts = en as Record<string, string>
  const missing = SHEET_SENTENCES.filter((name) => !(`studio.try.sheet.${name}` in texts) && !(`studio.try.sheet.${name}_one` in texts && `studio.try.sheet.${name}_other` in texts))
  expect(missing).toEqual([])
  const known = new Set<string>(SHEET_SENTENCES)
  expect(Object.keys(texts).filter((key) => key.startsWith('studio.try.sheet.')).map((key) => key.slice(17).replace(/_(one|other)$/, '')).filter((name) => !known.has(name))).toEqual([])
})
