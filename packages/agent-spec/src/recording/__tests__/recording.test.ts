import { describe, expect, test } from 'bun:test'
import { filledIn, isSameInput, lettersIn, named, ordered, ownValues, RECORDING_FORMAT, RecordingSchema, tapeLines, type Recording } from '../index.ts'

const run = { id: '01a2ac71-8b4a-757f-8653-9896fd47fe26', caseId: '01a2ac71-8b4e-7778-8355-bc607b98332b', at: '2026-12-25T09:04:12.106Z' }
const other = { id: '01a2ac72-0000-7000-8000-000000000001', caseId: '01a2ac72-0000-7000-8000-000000000002', at: '2027-03-01T08:00:00.000Z' }
const inner = '01a2ac71-9999-7999-8999-999999999999'

describe('what a run has for itself alone', () => {
  const own = ownValues(run, [{ workflow: 'look-again', id: inner }])

  test('stands there under its name, and a replay puts its own there', () => {
    const value = { note: `Run ${run.id}, begun ${run.at}`, ids: [run.caseId, inner], amount: 12.5, nothing: null, 'key "a"\n': 'x' }
    const text = named(value, own)
    expect(text).toEqual({ note: 'Run ${run.id}, begun ${run.startedAt}', ids: ['${run.caseId}', '${look-again.id}'], amount: 12.5, nothing: null, 'key "a"\n': 'x' })
    expect(filledIn(text, own)).toEqual(value)
    expect(filledIn(text, ownValues(other))).toEqual({ ...value, note: `Run ${other.id}, begun ${other.at}`, ids: [other.caseId, '${look-again.id}'] })
  })

  test('the signs of hidden values lose the letters of their case, and get those of the new one when they are known', () => {
    const text = named({ text: 'Charge [card 1 kfzqt] and [iban 12 kfzqt], not [card 1 aeiou] or [1]' }, own)
    expect(text).toEqual({ text: 'Charge [card 1 ${letters}] and [iban 12 ${letters}], not [card 1 aeiou] or [1]' })
    expect(filledIn(text, own, 'bcdfg').text).toBe('Charge [card 1 bcdfg] and [iban 12 bcdfg], not [card 1 aeiou] or [1]')
    expect(filledIn(text, own)).toEqual(text)
    expect([lettersIn('a [key 3 bcdfg] b'), lettersIn('[key 3] b'), lettersIn('')]).toEqual(['bcdfg', null, null])
    // twice in a row: the pattern keeps no place in the text
    expect(lettersIn('[card 1 kfzqt]')).toBe('kfzqt')
  })
})

test('the same input is the same in whatever order its fields come, and a list is not', () => {
  const input = { a: 1, b: { c: [1, { d: null, e: 'x' }] } }
  expect(isSameInput({ workflow: 'w', input }, { workflow: 'w', input: { b: { c: [1, { e: 'x', d: null }] }, a: 1 } })).toBe(true)
  expect(isSameInput({ workflow: 'w', input }, { workflow: 'v', input })).toBe(false)
  expect(isSameInput({ workflow: 'w', input: { a: [1, 2] } }, { workflow: 'w', input: { a: [2, 1] } })).toBe(false)
  expect(ordered({ b: undefined, a: 'ü"' })).toBe('{"a":"ü\\"","b":null}')
})

test('lines that are cut off are left out, and the others are read', () => {
  const line = JSON.stringify({ kind: 'event', at: run.at, event: { event: 'paid', key: '1', value: {} } })
  expect(tapeLines(`${line}\n\n{"kind":"call","ru`)).toEqual([{ kind: 'event', at: run.at, event: { event: 'paid', key: '1', value: {} } }])
  expect(tapeLines('')).toEqual([])
})

test('a recording is read back as it was written, and what is no recording is refused with its place', () => {
  const recording: Recording = {
    format: RECORDING_FORMAT, package: { name: 'refund', version: '1.0.0' }, settings: { time_zone: 'Europe/Berlin' },
    runs: [{
      workflow: 'refund', at: run.at, started_by: null, input: { a: 1 },
      calls: [
        { step: 'read', kind: 'model', asked: { role: 'main', instructions: 'a', tools: 'b', messages: [{ role: 'user', digest: 'c' }, { role: 'tool', by: 'get-invoice', digest: 'd' }] }, answer: { kind: 'answer' } },
        { step: 'book', kind: 'write', asked: { connection: 'ledgerly', operation: { path: '/refunds' }, input: {} }, answer: { kind: 'done' } },
      ],
      people: [{ step: 'book', about: 'approval', decisions: [{ by: 'colleague@localhost', answer: 'yes', reason: null, wanted: null }] }, { step: 'ask', about: 'question', by: null, answer: null }],
      events: [], steps: [{ step: 'book', result: 'done', problem: null, output: null }], result: 'done', output: null,
    }],
  }
  expect(RecordingSchema.parse(JSON.parse(JSON.stringify(recording)))).toEqual(recording)
  const wrong = structuredClone(recording) as any
  wrong.runs[0].calls[1].asked = wrong.runs[0].calls[0].asked
  expect(RecordingSchema.safeParse(wrong).error!.issues[0]!.path.slice(0, 5)).toEqual(['runs', 0, 'calls', 1, 'asked'])
  expect(RecordingSchema.safeParse({ ...recording, runs: [] }).success).toBe(false)
})
