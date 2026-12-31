import { describe, expect, test } from 'bun:test'
import { asAsked, filledIn, innerName, inputFileName, isOfInput, isSameInput, lettersIn, named, nameOfFile, ordered, outcomeOf, ownValues, RECORDING_FORMAT, RecordingSchema, stepName, tapeLines, withNamesOfFiles, type Recording } from '../index.ts'

const run = { id: '01a2ac71-8b4a-757f-8653-9896fd47fe26', caseId: '01a2ac71-8b4e-7778-8355-bc607b98332b', at: '2026-12-25T09:04:12.106Z' }
const other = { id: '01a2ac72-0000-7000-8000-000000000001', caseId: '01a2ac72-0000-7000-8000-000000000002', at: '2027-03-01T08:00:00.000Z' }
const [inner, second] = ['01a2ac71-9999-7999-8999-999999999999', '01a2ac71-8888-7888-8888-888888888888']
const begun = '2026-12-25T09:04:13.007Z'

describe('what a run has for itself alone', () => {
  const own = ownValues(run, [{ name: 'one/1/look-again', id: inner }, { name: 'one/2/look-again', id: second, at: begun }])

  test('stands there under its name, and a replay puts its own there', () => {
    const value = { note: `Run ${run.id}, begun ${run.at}`, ids: [run.caseId, inner, second, begun], amount: 12.5, nothing: null, 'key "a"\n': 'x' }
    const text = named(value, own)
    expect(text).toEqual({ note: 'Run ${run.id}, begun ${run.startedAt}', ids: ['${run.caseId}', '${one/1/look-again.id}', '${one/2/look-again.id}', '${one/2/look-again.startedAt}'], amount: 12.5, nothing: null, 'key "a"\n': 'x' })
    expect(filledIn(text, own)).toEqual(value)
    expect(filledIn(text, ownValues(other))).toEqual({ ...value, note: `Run ${other.id}, begun ${other.at}`, ids: [other.caseId, ...text.ids.slice(1)] })
  })

  test('the signs of hidden values lose the letters of their case, and get those of the new one when they are known', () => {
    const text = named({ text: 'Charge [card 1 kfzqt] and [iban 12 kfzqt], not [card 1 aeiou] or [1]' }, own)
    expect(text).toEqual({ text: 'Charge [card 1 ${letters}] and [iban 12 ${letters}], not [card 1 aeiou] or [1]' })
    expect(filledIn(text, own, 'bcdfg').text).toBe('Charge [card 1 bcdfg] and [iban 12 bcdfg], not [card 1 aeiou] or [1]')
    // behind the letters of a day stands what a model may read of it, and nothing of another kind (GRD-7)
    const day = named({ text: '[date 1 kfzqt 21 April 2026], [date 2.1 kfzqt 2026-04-28], [date 3 kfzqt], [card 1 kfzqt 21 April 2026]' }, own)
    expect(day).toEqual({ text: '[date 1 ${letters} 21 April 2026], [date 2.1 ${letters} 2026-04-28], [date 3 ${letters}], [card 1 kfzqt 21 April 2026]' })
    expect(filledIn(day, own, 'bcdfg').text).toBe('[date 1 bcdfg 21 April 2026], [date 2.1 bcdfg 2026-04-28], [date 3 bcdfg], [card 1 kfzqt 21 April 2026]')
    expect(filledIn(text, own)).toEqual(text)
    expect([lettersIn('a [key 3 bcdfg] b'), lettersIn('[key 3] b'), lettersIn('')]).toEqual(['bcdfg', null, null])
    // twice in a row: the pattern keeps no place in the text
    expect(lettersIn('[card 1 kfzqt]')).toBe('kfzqt')
    // the longest word of all kinds
    expect(lettersIn('[organisation 1 kfzqt]')).toBe('kfzqt')
  })
})

test('what came of a run is the same when runs inside it began in the same moment then, and one after the other now', () => {
  const outcome = (of: typeof run, ids: [string, string], begins: [string, string]) => {
    const output = [{ id: ids[0], at: begins[0] }, { id: ids[1], at: begins[1] }, { id: of.id, at: of.at }]
    return outcomeOf({ steps: [{ step: 'all', result: 'done', problem: null, output }], result: 'done', output }, of, ids.map((id, at) => ({ name: `one/${at + 1}/look-again`, id, at: begins[at]! })))
  }
  const then = outcome(run, [inner, second], [begun, begun])
  expect(then).toEqual(outcome(other, ['01a2ac73-1111-7111-8111-111111111111', '01a2ac73-2222-7222-8222-222222222222'], ['2027-03-01T08:00:01.000Z', '2027-03-01T08:00:01.001Z']))
  expect(then.output).toEqual([{ id: '${one/1/look-again.id}', at: '${inner.startedAt}' }, { id: '${one/2/look-again.id}', at: '${inner.startedAt}' }, { id: '${run.id}', at: '${run.startedAt}' }])
})

test('the step of a run that another run started has the way to it before it', () => {
  expect([stepName('', 'one/3'), innerName('', 'one/3', 'look-again'), stepName(innerName('', 'one/3', 'look-again'), 'sure')]).toEqual(['one/3', 'one/3/look-again', 'one/3/look-again/sure'])
  expect(innerName(innerName('', 'one/3', 'look-again'), 'more', 'tell')).toBe('one/3/look-again/more/tell')
})

test('the same input is the same in whatever order its fields come, and a list is not', () => {
  const input = { a: 1, b: { c: [1, { d: null, e: 'x' }] } }
  expect(isSameInput({ workflow: 'w', input }, { workflow: 'w', input: { b: { c: [1, { e: 'x', d: null }] }, a: 1 } })).toBe(true)
  expect(isSameInput({ workflow: 'w', input }, { workflow: 'v', input })).toBe(false)
  expect(isSameInput({ workflow: 'w', input: { a: [1, 2] } }, { workflow: 'w', input: { a: [2, 1] } })).toBe(false)
  expect(ordered({ b: undefined, a: 'ü"' })).toBe('{"a":"ü\\"","b":null}')
})

test('a file of the input stands there by its place and its digest, and a replay puts its own number there', () => {
  const [one, two] = ['file-01a2ac71-8b4a-757f-8653-9896fd47fe26', 'file-01a2ac71-8b4a-757f-8653-9896fd47fe27']
  const name = inputFileName('papers/0', '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08')
  expect(name).toBe('input/papers/0@9f86d081884c7d65')
  // a text that has the number in it is no file
  const input = { papers: [one, two], note: `"${one}"`, more: { same: one } }
  const text = withNamesOfFiles(input, new Map([[one, name]]))
  expect(text).toEqual({ papers: [`\${${name}.file}`, two], note: `"${one}"`, more: { same: `\${${name}.file}` } })
  expect(filledIn(text, { [nameOfFile(name)]: 'file-new' })).toEqual({ ...input, papers: ['file-new', two], more: { same: 'file-new' } })
  expect(withNamesOfFiles(input, new Map())).toBe(input)
  // a step can have the name "input", and none has an @
  expect([isOfInput({ name }), isOfInput({ name: 'input/letter' }), isOfInput({ name: 'ask/letter' })]).toEqual([true, false, false])
})

test('a file that came with an answer has another number in each run, and the replay asks the same with it', () => {
  const given = 'file-0190a000-0000-7000-8000-000000000001'
  const own = ownValues({ id: 'run-1', caseId: 'case-1', at: '2027-01-31T09:30:00.123Z' }, [], [{ name: 'ask/letter', id: given }])
  const asks = (came: string) => asAsked({ paper: came, more: [given], text: `Put ${came} there` }, own)
  expect(asks('file-5f1e0c3a-9b1d-8abc-8def-0123456789ab')).toEqual({ paper: 'file-that-came', more: ['${ask/letter.file}'], text: 'Put file-that-came there' })
  expect(asks('file-00000000-9b1d-8abc-8def-0123456789ab')).toEqual(asks('file-5f1e0c3a-9b1d-8abc-8def-0123456789ab'))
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
