/** Values that a step "protect" has opened (STP-1): how a type says it, and that their signs are handed on and never calculated with. */
import { describe, expect, test } from 'bun:test'
import {
  checkExpression, checkValue, evaluate, evaluateValue, type ExprType, hiddenIn, hiddenType, hidesSomething, isOpenedSign, jsonBehind, madeOfHidden, typeOfData,
} from '../index.ts'
import { handsOn, ofHidden } from '../hidden.ts'

const PERSON = typeOfData({
  type: 'object',
  properties: {
    name: { type: 'string' },
    born: { type: 'string', format: 'date' },
    accounts: { type: 'array', items: { type: 'object', properties: { iban: { type: 'string' }, bank: { type: 'string' } }, required: ['iban', 'bank'] } },
  },
  required: ['name', 'born', 'accounts'],
})
const ways = (type: ExprType) => [...hiddenIn(type)].map(({ path, how }) => `${path.join('.')} ${how}`)

describe('the type of what was opened', () => {
  test('each value inside says it, and lists on the way have no name', () => {
    expect(ways(PERSON)).toEqual([])
    expect(hidesSomething(PERSON)).toBe(false)
    const opened = hiddenType(PERSON, (path) => (path.join('.') === 'accounts.bank' ? 'readable' : 'opened'))
    expect(ways(opened)).toEqual(['name opened', 'born opened', 'accounts.iban opened', 'accounts.bank readable'])
    expect([hidesSomething(opened), hidesSomething({ kind: 'unknown' }), hidesSomething({ kind: 'list', of: { kind: 'unknown' } })]).toEqual([true, false, false])
  })
  test('what is made out of it is opened too, and what is handed on stays as it was', () => {
    const readable = hiddenType(PERSON, () => 'readable')
    expect(ways(madeOfHidden({ kind: 'object', fields: { as_it_was: { type: readable }, sum: { type: { kind: 'decimal' } } } }))).toEqual(['as_it_was.name readable', 'as_it_was.born readable', 'as_it_was.accounts.iban readable', 'as_it_was.accounts.bank readable', 'sum opened'])
  })
  test('one value out of several may be read by agents only when all of them may', () => {
    expect(ofHidden({ kind: 'decimal' }, PERSON)).toEqual({ kind: 'decimal' })
    expect(ofHidden({ kind: 'decimal' }, hiddenType(PERSON, () => 'readable'))).toEqual({ kind: 'decimal', isHidden: 'readable' })
    expect(ofHidden({ kind: 'decimal' }, hiddenType(PERSON, (path) => (path[0] === 'name' ? 'opened' : 'readable')))).toEqual({ kind: 'decimal', isHidden: 'opened' })
  })
  test('how many there are is no secret, and how long a text is may be one', () => {
    expect([handsOn('len', { kind: 'list', of: PERSON }), handsOn('len', { kind: 'text' }), handsOn('pick', PERSON), handsOn('sum', PERSON)]).toEqual([true, false, true, false])
  })
})

describe('a sign', () => {
  test('is only the whole of it', () => {
    for (const sign of ['[opened 1 kfzqt]', '[readable 12 a]', '[opened 999999999 abcdefghijklmnopqrst]']) expect([sign, isOpenedSign(sign)]).toEqual([sign, true])
    for (const other of ['[opened 1 kfzqt] ', 'a [opened 1 kfzqt]', '[opened 1]', '[opened x kfzqt]', '[opened 1 KFZQT]', '[iban 1 kfzqt]', '[opened 1 kfzqt][opened 2 kfzqt]', '', 7, null, undefined, ['[opened 1 kfzqt]']]) {
      expect([other, isOpenedSign(other)]).toEqual([other, false])
    }
  })

  const types = { input: hiddenType(PERSON) }
  const values = { input: { name: '[opened 1 kfzqt]', born: '[opened 2 kfzqt]', accounts: [{ iban: '[opened 3 kfzqt]', bank: '[opened 4 kfzqt]' }] } }
  const of = (text: string) => evaluate(checkExpression(text, types).expression!, values)

  test('goes on in place of a day, alone, in an object and through a list', () => {
    expect(of('${input.born}')).toMatchObject({ ok: true, value: '[opened 2 kfzqt]' })
    expect(evaluateValue(checkValue({ day: '${input.born}', at: ['${input.accounts}'] }, types).value!, values)).toEqual({ ok: true, value: { day: '[opened 2 kfzqt]', at: [values.input.accounts] } })
    expect(of('pick(${input.accounts}, "iban")')).toMatchObject({ ok: true, value: ['[opened 3 kfzqt]'] })
    expect(of('is_missing(${input.born})')).toMatchObject({ ok: true, value: false })
  })
  test('is not taken for the day itself: the check refuses it, and an expression that nobody has checked for it says so', () => {
    expect(checkExpression('${input.born} > 2000-01-01', types).errors.map(({ code }) => code)).toEqual(['hidden_value'])
    const unaware = checkExpression('${input.born} > 2000-01-01', { input: PERSON })
    expect(unaware.errors).toEqual([])
    expect(evaluate(unaware.expression!, values)).toMatchObject({ ok: false, problem: { message: expect.stringContaining('${input.born}') } })
  })
  test('what stands behind a reference can be asked, whatever the package says about it', () => {
    const { reference } = checkExpression('${input.accounts}', types).expression!.expr as unknown as { reference: Parameters<typeof jsonBehind>[0] }
    expect(jsonBehind(reference, values)).toEqual(values.input.accounts)
    expect(jsonBehind(reference, { input: {} })).toBeUndefined()
  })
})
