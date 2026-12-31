import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import type { Json } from '@nexgile/agent-spec/schema'
import { besideIn } from '../lines.ts'

const { output } = APPS.confluence!.actions['compare-versions']!
const about = (version: string) => ({ version, title: 'Returns', at: '2027-03-30T10:00:00Z', byName: 'Mia Member', note: null })
const answer = (changes: string, linesNew: number, linesGone: number): Json => ({ page: '7', one: about('12'), other: about('15'), changes, linesNew, linesGone, isSame: linesNew + linesGone === 0 })

describe('two versions of a page', () => {
  test('are lines that are gone, new or the same, and what else the answer says stands beside them', () => {
    const found = besideIn(output, answer('- Within 14 days.\n+ Within 30 days.\n  After that it can be exchanged.\n…\n+ + a plus at the beginning\n+ - a point', 3, 1))!
    expect(found.lines).toEqual([
      { kind: 'gone', text: 'Within 14 days.' }, { kind: 'new', text: 'Within 30 days.' }, { kind: 'same', text: 'After that it can be exchanged.' }, { kind: 'left_out', text: '…' },
      { kind: 'new', text: '+ a plus at the beginning' }, { kind: 'new', text: '- a point' },
    ])
    expect([found.added, found.gone, found.rest]).toEqual([3, 1, { page: '7', one: about('12'), other: about('15') }])
    expect(Object.keys((found.schema as { properties: object }).properties)).toEqual(['page', 'one', 'other'])
  })
  test('that say the same have no lines', () => expect(besideIn(output, answer('', 0, 0))).toMatchObject({ lines: [], added: 0, gone: 0 }))
  test('and nothing else is taken for them', () => {
    expect(besideIn(APPS.confluence!.actions['read-version']!.output, { page: '7', text: '- a point' })).toBeNull()
    for (const value of [null, 'text', [], {}, { changes: 7, linesNew: 1, linesGone: 1 }] as Json[]) expect(besideIn(output, value)).toBeNull()
  })
})
