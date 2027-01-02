/** ACR-5: what somebody enters about a person, before it is saved. */
import { expect, test } from 'bun:test'
import { DATA_LIMITS } from '@nexgile/platform-client'
import { fieldsIn, isSame, linesOf, wrongOf } from '../known-draft'

const line = (key: number, name: string, values: string) => ({ key, name, values })

test('what is saved stands in lines, each value in one, and comes back as it was', () => {
  const fields = { team: ['Sales'], region: ['North', 'Süd <b>', 'O’Neill\'s'] }
  const lines = linesOf(fields)
  expect(lines.map(({ name, values }) => [name, values])).toEqual([['region', 'North\nSüd <b>\nO’Neill\'s'], ['team', 'Sales']])
  expect(isSame(fieldsIn(lines), fields)).toBe(true)
  expect(isSame(fieldsIn(lines), { ...fields, team: ['sales'] })).toBe(false)
  expect(linesOf({})).toEqual([])
})
test('a line in which nothing was entered is none, and a value twice is one', () => {
  expect(fieldsIn([line(0, '', ' \n '), line(1, ' region ', 'North\n\n North \nSouth')])).toEqual({ region: ['North', 'South'] })
  expect(wrongOf([line(0, '', '')]).size).toBe(0)
})
test('says for each line what is wrong in it', () => {
  const wrong = wrongOf([
    line(1, 'region', 'North'), line(2, 'Region', 'South'), line(3, '', 'North'), line(4, 'a;b', 'x'), line(5, 'team', ' \n'), line(6, 'city', Array.from({ length: DATA_LIMITS.fieldValues + 1 }, (_, n) => `c${n}`).join('\n')),
    line(7, 'street', 'x'.repeat(DATA_LIMITS.fieldValueChars + 1)), line(8, 'n'.repeat(DATA_LIMITS.fieldChars + 1), 'x'), line(9, 'Büro', 'x'.repeat(DATA_LIMITS.fieldValueChars)),
  ])
  expect([...wrong]).toEqual([[2, 'twice'], [3, 'name'], [4, 'name'], [5, 'values'], [6, 'values'], [7, 'long'], [8, 'name']])
})
