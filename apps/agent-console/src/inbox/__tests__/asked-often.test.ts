import { expect, test } from 'bun:test'
import { hintOf } from '../asked-often.ts'

const money = (currency: string, ...rows: Array<[upTo: string, decided: number, no: number]>) => ({ currency, steps: rows.map(([upTo, decided, no]) => ({ upTo, decided, no })) })

test('a limit is named when nobody has said no below it, and it takes away half of them or more', () => {
  const amounts = [money('EUR', ['20', 210, 0], ['50', 380, 0], ['20000', 412, 5])]
  expect(hintOf({ yes: 407, no: 5, amounts })).toEqual({ kind: 'limit', upTo: '50', currency: 'EUR', decided: 380, left: 32, all: 412 })
  // somebody has said no to one of 30 euros: the lower limit
  expect(hintOf({ yes: 406, no: 6, amounts: [money('EUR', ['20', 210, 0], ['50', 380, 1], ['20000', 412, 6])] })).toMatchObject({ kind: 'limit', upTo: '20', left: 202 })
  // and where it takes away little, nothing is said
  expect(hintOf({ yes: 406, no: 6, amounts: [money('EUR', ['20', 100, 0], ['50', 380, 1], ['20000', 412, 6])] })).toBeNull()
})

test('where nobody ever says no, that is asked, and of a few nothing is said', () => {
  expect(hintOf({ yes: 20, no: 0, amounts: [] })).toEqual({ kind: 'all', all: 20 })
  expect(hintOf({ yes: 19, no: 0, amounts: [] })).toBeNull()
  expect(hintOf({ yes: 400, no: 1, amounts: [] })).toBeNull()
  // all of them in one step: no limit below it is worth anything
  expect(hintOf({ yes: 30, no: 0, amounts: [money('EUR', ['50', 30, 0])] })).toEqual({ kind: 'all', all: 30 })
  // three in dollars say nothing about dollars, and the euros still count
  expect(hintOf({ yes: 30, no: 1, amounts: [money('USD', ['5', 3, 0], ['10', 4, 1]), money('EUR', ['10', 20, 0], ['50', 27, 0])] })).toMatchObject({ kind: 'limit', currency: 'EUR', upTo: '10' })
})
