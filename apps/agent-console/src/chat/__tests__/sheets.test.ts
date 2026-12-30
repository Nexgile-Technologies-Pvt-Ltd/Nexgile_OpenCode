/** What the page knows of the sheets of a conversation from its messages, and that the pane has all its words in both languages. */
import { describe, expect, test } from 'bun:test'
import { SHEET_SENTENCES } from '@nexgile/agent-picture/sheets'
import de from '../../i18n/locales/de.json'
import en from '../../i18n/locales/en.json'
import { allMade, namedIn, sheetsOf, toldOf } from '../sheets.ts'
import { partsOf } from '../talk.ts'
import { answer, person, tool } from './made-up.ts'

const shown = (sheet: number, version: number, more: object = {}) => tool({ call: `c${sheet}-${version}`, tool: { kind: 'sheet', id: 'show-sheet' }, title: `Sheet ${sheet}`, sheet: { sheet, version }, ...more } as Parameters<typeof tool>[0])

describe('the sheets of an answer', () => {
  test('are those that were made, each once and in its last version', () => {
    const one = answer(1, { parts: [shown(1, 1), shown(2, 1), shown(1, 2), shown(3, 1, { state: 'works' }), shown(4, 1, { state: 'not_done' }), tool(), { ...shown(1, 2), tool: { kind: 'sheet', id: 'read-sheet' } } as ReturnType<typeof tool>] })
    expect(sheetsOf(one).map(({ sheet }) => sheet)).toEqual([{ sheet: 2, version: 1 }, { sheet: 1, version: 2 }])
    expect([...allMade([person(1), one, answer(2, { parts: [shown(1, 3)] })]).keys()]).toEqual(['1/1', '2/1', '1/2', '1/3'])
    // an answer of before sheets
    expect([sheetsOf(answer(1)), partsOf(answer(1), 'tool')]).toEqual([[], []])
  })
})

test('with a message goes which one is open, and what is left of its lines, only when something is hidden', () => {
  expect(toldOf({ sheet: 1, version: 2, view: {} })).toEqual({ sheet: 1, version: 2 })
  expect(toldOf({ sheet: 1, version: 2, view: { search: '  ', where: [] } })).toEqual({ sheet: 1, version: 2 })
  expect(toldOf({ sheet: 1, version: 2, view: { search: 'x', sort: { column: 'A', down: true } } })).toEqual({ sheet: 1, version: 2, view: { search: 'x', sort: { column: 'A', down: true } } })
})

test('an address names a sheet, and nothing else that stands there does', () => {
  const read = (query: string) => namedIn(new URLSearchParams(query))
  expect([read('sheet=2'), read('sheet=2&version=3'), read('sheet=2&version=x')]).toEqual([{ sheet: 2, version: null }, { sheet: 2, version: 3 }, { sheet: 2, version: null }])
  expect(['', 'sheet=0', 'sheet=-1', 'sheet=1e3', 'sheet=12345', 'version=2', 'sheet=%3Cb%3E'].map(read)).toEqual(Array(7).fill(null))
})

test('the pane has every sentence in both languages', () => {
  for (const texts of [en, de] as Array<Record<string, string>>) {
    const missing = SHEET_SENTENCES.filter((name) => !(`sheet.${name}` in texts) && !(`sheet.${name}_one` in texts && `sheet.${name}_other` in texts))
    expect(missing).toEqual([])
  }
  // the page says itself that there is no service that prints
  const known = new Set<string>([...SHEET_SENTENCES, 'noPrinter'])
  expect(Object.keys(en).filter((key) => key.startsWith('sheet.')).map((key) => key.slice(6).replace(/_(one|other)$/, '')).filter((name) => !known.has(name))).toEqual([])
})
