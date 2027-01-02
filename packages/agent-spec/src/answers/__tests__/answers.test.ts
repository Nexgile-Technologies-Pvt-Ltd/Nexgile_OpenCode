/** What a person writes into the form of a question. Whether the Runtime takes it, apps/agent-console/e2e/inbox.e2e.ts tests with the real one. */
import { expect, test } from 'bun:test'
import { answerOf, decimalOf, fieldsOf, readAnswer, wordsOf, type Written } from '../index.ts'

const FORM = {
  type: 'object',
  properties: {
    address: { type: 'string', enum: ['old', 'new'], title: 'Which address?' },
    level: { type: 'integer', enum: [1, 2, 3] },
    parts: { type: 'array', items: { type: 'string', enum: ['a', 'b', 'c'] }, minItems: 1, maxItems: 2 },
    ok: { type: 'boolean' },
    count: { type: 'integer', minimum: 1, maximum: 10 },
    amount: { type: 'string', format: 'decimal', currency: 'EUR', maximum: '5000.00' },
    from: { type: 'string', format: 'date' },
    at: { type: 'string', format: 'date-time' },
    clock: { type: 'string', format: 'time' },
    mail: { type: 'string', format: 'email' },
    page: { type: 'string', format: 'uri' },
    letter: { type: 'string', format: 'file' },
    why: { type: 'string', maxLength: 100 },
  },
  required: ['address'],
}
const fields = fieldsOf(FORM)
const sent = (written: Written) => answerOf(fields, written)

test('the fields keep the order of the form, with their kind and their limits', () => {
  expect(fields.map(({ name, kind }) => `${name} ${kind}`)).toEqual(['address choice', 'level choice', 'parts many', 'ok yes_no', 'count integer', 'amount decimal', 'from date', 'at date-time', 'clock time', 'mail email', 'page uri', 'letter file', 'why text'])
  expect(fields[0]).toMatchObject({ title: 'Which address?', isRequired: true, options: ['old', 'new'] })
  expect(fields[1]).toMatchObject({ title: 'level', isRequired: false, options: ['1', '2', '3'] })
  expect(fields[2]).toMatchObject({ options: ['a', 'b', 'c'], least: '1', most: '2' })
  expect(fields[5]).toMatchObject({ currency: 'EUR', least: null, most: '5000.00' })
})

test('a full form is an answer in the kinds that the form names', () => {
  const written: Written = { address: 'new', level: '2', parts: ['c', 'a'], ok: 'no', count: ' 7 ', amount: '1250,50', from: '2026-12-31', at: '2026-12-31T14:30', clock: '09:15', mail: ' mia@example.com ', page: 'https://example.com/a', letter: 'file-1', why: ' as they said ' }
  const { answer, unclear } = sent(written)
  expect(unclear).toEqual([])
  expect(answer).toEqual({ address: 'new', level: 2, parts: ['a', 'c'], ok: false, count: 7, amount: '1250.50', from: '2026-12-31', at: new Date('2026-12-31T14:30').toISOString(), clock: '09:15', mail: 'mia@example.com', page: 'https://example.com/a', letter: 'file-1', why: ' as they said ' })
})

test('an empty field is left out, and "no" is an answer', () => {
  expect(sent({ address: '', why: '   ', parts: [], count: '' }).answer).toEqual({})
  expect(sent({ ok: 'no' }).answer).toEqual({ ok: false })
})

test('a number that can be read in two ways is not sent', () => {
  for (const amount of ['1.250', '1,250', '12.500', '-1.250', '999,999']) expect([amount, sent({ amount }).unclear]).toEqual([amount, ['amount']])
  for (const [amount, value] of [['1250', '1250'], ['1.25', '1.25'], ['1,25', '1.25'], ['0.250', '0.250'], ['0,125', '0.125'], ['1250.500', '1250.500']] as const) expect([amount, sent({ amount })]).toEqual([amount, { answer: { amount: value }, unclear: [] }])
})

test('what does not fit goes as it was written, and the Runtime says what is wrong', () => {
  const { answer } = sent({ address: 'new', count: '1.5', amount: '1.250,50', at: 'tomorrow' })
  expect(answer).toEqual({ address: 'new', count: '1.5', amount: '1.250,50', at: 'tomorrow' })
})

test('a choice counts with the space at its end, and a whole number with sixteen digits is one', () => {
  const [size, code, many] = fieldsOf({ properties: { size: { type: 'string', enum: ['A ', ' B', 'C'] }, code: { type: 'integer' }, many: { type: 'array', items: { type: 'string', enum: ['A ', 'B'] } } } })
  const one = (written: Written) => answerOf([size!, code!, many!], written).answer
  expect(one({ size: 'A ', code: ' 9007199254740991 ', many: ['A '] })).toEqual({ size: 'A ', code: 9007199254740991, many: ['A '] })
  expect(one({ size: ' B', code: '-1234567890123456' })).toEqual({ size: ' B', code: -1234567890123456 })
  // a longer one would lose its last digits without a word
  expect(one({ code: '9007199254740993' })).toEqual({ code: '9007199254740993' })
})

test('an answer is read in the order of the form, with the name of a file and the time of the person', () => {
  const answer = { at: '2026-12-31T13:30:00.000Z', letter: 'file-1', address: 'file-1', ok: false, count: 7, gone: 'x' }
  const read = readAnswer(fields, answer, [{ id: 'file-1', name: 'letter.pdf' }], (at) => `at ${at.slice(0, 10)}`)
  expect(Object.entries(read as object)).toEqual([['address', 'file-1'], ['ok', false], ['count', 7], ['at', 'at 2026-12-31'], ['letter', 'letter.pdf']])
  expect(readAnswer(fields, null, [], String)).toBeNull()
  expect(readAnswer(fields, { letter: 'file-2' }, [], String)).toEqual({ letter: 'file-2' })
})

test('the words of the form for its choices, its days and its files stand in the field, and in the answer that somebody reads', () => {
  const form = { type: 'object', properties: { address: { type: 'string', enum: ['old', 'constructor'], title: 'Which address?' }, from: { type: 'string', format: 'date' }, letter: { type: 'string', format: 'file' }, toString: { type: 'string' } } }
  const [address, from, letter, odd] = fieldsOf(form, { address: { options: { old: 'The one of last year' } }, from: { min: '2027-01-01' }, letter: { types: ['image/*'], maxBytes: 10 } })
  expect([wordsOf(address!, 'old'), wordsOf(address!, 'constructor')]).toEqual(['The one of last year', 'constructor'])
  expect([from!.least, from!.most, letter!.types, letter!.maxBytes, odd!.types, odd!.least]).toEqual(['2027-01-01', null, ['image/*'], 10, null, null])
  // the input of a workflow says it in the schema itself, and what the form says counts more
  const invoice = { properties: { invoice: { type: 'string', format: 'file', types: ['application/pdf'], max_bytes: 5 } } }
  expect(fieldsOf(invoice)[0]).toMatchObject({ kind: 'file', types: ['application/pdf'], maxBytes: 5 })
  expect(fieldsOf(invoice, { invoice: { maxBytes: 3 } })[0]).toMatchObject({ types: ['application/pdf'], maxBytes: 3 })
  expect(readAnswer([address!, odd!], { address: 'old', toString: 'old' }, [], String)).toEqual({ address: 'The one of last year', toString: 'old' } as never)
})

test('an amount below zero, as people and lists write it', () => {
  for (const [typed, plain] of [['-500,00', '-500.00'], ['−500,00', '-500.00'], ['−500', '-500'], ['500,00-', '-500.00'], ['500.00 -', '-500.00'], ['-0.5', '-0.5'], ['500-', '500-'], ['--5', '--5'], ['5,000-', '5,000-'], ['5-3', '5-3']] as const) {
    expect([typed, decimalOf(typed)]).toEqual([typed, plain])
  }
})
