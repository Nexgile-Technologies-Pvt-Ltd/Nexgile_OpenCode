import { describe, expect, test } from 'bun:test'
import type { ContentNote } from '../note.ts'
import { findsOf } from '../finds.ts'

const note = (some: Partial<ContentNote>): ContentNote => ({ verdict: 'pass', found: [], marks: [], gaps: [], raisesApproval: false, ...some }) as ContentNote
const judged = (more: object = {}) => ({ question: 'promises-return', rule: 'x', sets: ['fca'], severity: 'critical', sentence: 'You cannot lose.', words: null, ...more }) as never

describe('what the rules have found, for the lists, the alerts and the page Problems', () => {
  test('what is only hidden or noted is no news, unless the area has said how bad it is', () => {
    expect(findsOf(note({ found: [{ kind: 'iban', rule: 'hide', count: 2, paths: [''], ids: [] } as never] }))).toEqual([])
    expect(findsOf(note({ found: [{ kind: 'iban', rule: 'hide', count: 2, paths: [''], ids: [], severity: 'critical', follows: 'note' } as never] }))).toEqual([{ what: 'value', rule: 'iban', severity: 'critical', follows: 'note', count: 2 }])
  })

  test('who was asked or refused is told, with the usual severity of the kind', () => {
    expect(findsOf(note({ verdict: 'refuse', found: [{ kind: 'secret', rule: 'refuse', count: 1, paths: [''], ids: [] } as never, { kind: 'own', by: 'Project names', rule: 'ask', count: 3, paths: [''], ids: [] } as never] }))).toEqual([
      { what: 'value', rule: 'secret', severity: 'critical', follows: 'refuse', count: 1 }, { what: 'own', rule: 'Project names', severity: 'high', follows: 'ask', count: 3 },
    ])
    expect(findsOf(note({ harms: [{ harm: 'threats', level: 'high', rule: 'refuse', count: 1, paths: [''] } as never] }))).toEqual([{ what: 'harm', rule: 'threats', severity: 'high', follows: 'refuse', count: 1 }])
    expect(findsOf(note({ raisesApproval: true, marks: [{ kind: 'speaks_to_model', count: 1 } as never] }))).toEqual([{ what: 'mark', rule: 'speaks_to_model', severity: 'high', follows: 'ask', count: 1 }])
    expect(findsOf(note({ marks: [{ kind: 'speaks_to_model', count: 1 } as never] }))).toEqual([])
  })

  test('a judged sentence stands under its question or the name of the own rule, and never with its words', () => {
    const finds = findsOf(note({ checks: [{ check: 'Promises a return', says: 'refuse', reason: 'It promises.', judged: judged() }, { check: 'No discounts', says: 'warn', reason: null, judged: judged({ question: null, severity: 'low' }) }] as never }))
    expect(finds).toEqual([{ what: 'rule', rule: 'promises-return', severity: 'critical', follows: 'refuse', count: 1 }, { what: 'rule', rule: 'No discounts', severity: 'low', follows: 'warn', count: 1 }])
    expect(JSON.stringify(finds)).not.toContain('cannot lose')
  })

  test('a check that could not look has found nothing', () => {
    expect(findsOf(note({ checks: [{ check: 'Compliance', says: 'ask', reason: 'away', isAway: true }, { check: 'Compliance', says: 'refuse', reason: 'no' }] as never }))).toEqual([{ what: 'server', rule: 'Compliance', severity: 'high', follows: 'refuse', count: 1 }])
  })
})
