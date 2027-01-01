/** DGN-3: the number of the place that a flag stands at, and what of an open section is settled by now. */
import { describe, expect, test } from 'bun:test'
import { questionKey, type UnsettledParagraph } from '@nexgile/spec-model/unsettled'
import { flagKeyOf, numberAt, type FeatureFlag } from '../of-feature.ts'
import { settledOf } from '../settled.ts'

const PAGE = [
  '# Cancel an order',
  '',
  '## Requirements',
  '',
  '### REQ-ORD-001: Cancel within the time',
  '',
  '1. WHEN a buyer cancels, THE shop SHALL give the money back.',
  '2. **AC-ORD-1.4** WHILE the order is *packed*, THE shop SHALL refuse.',
  '',
  '### REQ-ORD-002: Tell the buyer',
  '',
  '1. THE shop SHALL send a mail.',
  '',
  '## Rules',
  '',
  '- The time is 14 days.',
].join('\n')

describe('the number that a flag stands at', () => {
  test('its own, that of its line, else that of the requirement above it', () => {
    expect(numberAt(PAGE, 'AC-ORD-1.4 WHILE the order')).toBe('AC-ORD-1.4')
    expect(numberAt(PAGE, 'WHILE the order is packed')).toBe('AC-ORD-1.4')
    expect(numberAt(PAGE, 'give the money back')).toBe('REQ-ORD-001')
    expect(numberAt(PAGE, 'THE shop SHALL send a mail.')).toBe('REQ-ORD-002')
  })

  test('none for a line of a section without numbers, words that are not there, and no words', () => {
    expect(numberAt(PAGE, 'The time is 14 days.')).toBeNull()
    expect(numberAt(PAGE, 'a line that somebody took out')).toBeNull()
    expect(numberAt(PAGE, '')).toBeNull()
    expect(numberAt('', 'x')).toBeNull()
  })

  test('a value that was changed after somebody asked: the line is found without it, and its own words come first', () => {
    expect(numberAt('### REQ-A-001: x\n\n1. AC-A-1.1 THE page SHALL answer within 10 seconds.', 'answer within 5 seconds')).toBe('AC-A-1.1')
    expect(numberAt('1. AC-A-1.1 within 10 seconds.\n2. AC-A-1.2 within 5 seconds.', 'within 5 seconds')).toBe('AC-A-1.2')
    expect(numberAt('1. AC-A-1.1 within 10 minutes.', 'within 5 seconds')).toBeNull()
  })

  test('marks, capitals and breaks of the line do not matter', () => {
    expect(numberAt(PAGE, '**while** the\n order is PACKED')).toBe('AC-ORD-1.4')
  })

  test('the key of a flag is the same each time and another one for each', () => {
    expect(flagKeyOf('a:b:0')).toBe(flagKeyOf('a:b:0'))
    expect(new Set(['a:b:0', 'a:b:1', 'a:c:0'].map(flagKeyOf)).size).toBe(3)
    expect(flagKeyOf('a:b:0')).toMatch(/^[0-9a-f]{8}$/)
  })
})

describe('what of the open section is settled', () => {
  const flag = (question: string, decision: { answer: string | null; day: number } | null, key = question): FeatureFlag => ({
    key,
    question,
    kind: 'unclear',
    number: null,
    line: '',
    says: null,
    wrote: null,
    answers: [],
    decision: decision && { answer: decision.answer, at: new Date(Date.UTC(2026, 11, decision.day)), by: null },
    fileIds: [],
  })
  const paragraph = (question: string): UnsettledParagraph => ({ key: questionKey(question), today: 'a', otherwise: 'b' })
  const answers = (p: UnsettledParagraph[], f: FeatureFlag[]) => {
    const { settled, isAll } = settledOf(p, f)
    return { settled: settled.map((s) => s.flag.decision.answer), isAll }
  }

  test('nothing while it is open, and all once each is decided', () => {
    const both = [paragraph('How long?'), paragraph('Who?')]
    expect(answers(both, [flag('How long?', null), flag('Who?', null)])).toEqual({ settled: [], isAll: false })
    expect(answers(both, [flag('How long?', { answer: '14 days', day: 1 }), flag('Who?', null)])).toEqual({ settled: ['14 days'], isAll: false })
    expect(answers(both, [flag('How long?', { answer: '14 days', day: 1 }), flag('Who?', { answer: null, day: 2 })])).toEqual({ settled: ['14 days', null], isAll: true })
  })

  test('one question at two lines is open until both are decided, and the later answer holds', () => {
    const one = [paragraph('How long?')]
    expect(answers(one, [flag('How long?', { answer: '14 days', day: 1 }, 'a'), flag('how  LONG?', null, 'b')]).settled).toEqual([])
    expect(answers(one, [flag('How long?', { answer: '14 days', day: 1 }, 'a'), flag('how  LONG?', { answer: '30 days', day: 3 }, 'b')]).settled).toEqual(['30 days'])
  })

  test('a decision finds its paragraph after a value in it was changed', () => {
    expect(answers([paragraph('Does the ten-second limit hold?')], [flag('Does the five-second limit hold?', { answer: 'yes', day: 1 })])).toEqual({ settled: ['yes'], isAll: true })
    expect(answers([paragraph('Does the ten-second limit hold?')], [flag('Does the five-second limit hold?', null)])).toEqual({ settled: [], isAll: false })
  })

  test('a paragraph whose flag is gone stays as it is: nobody decided it', () => {
    expect(answers([paragraph('How long?')], [])).toEqual({ settled: [], isAll: false })
    expect(answers([], [flag('How long?', { answer: 'x', day: 1 })])).toEqual({ settled: [], isAll: false })
  })
})
