/** What a system gave for a field is looked at as it is written. As a floating number the largest amounts and keys would be others. */
import { expect, test } from 'bun:test'
import { type AppField, hasCellForm } from '../app.ts'

const fits = (field: Pick<AppField, 'type' | 'digits'>, cells: readonly string[]): string[] => cells.filter((cell) => hasCellForm(field, cell))

test('the largest amount of a field fits, also with more digits than a floating number has, and one that is larger does not', () => {
  const good = ['9999999999999999.99', '-9999999999999999.99', '0009999999999999999.99', '9999999999999999', '0', '-0.01', '00', '1E+3', '9.9e15']
  expect(fits({ type: 'decimal', digits: [18, 2] }, [...good, '10000000000000000', '10000000000000000.00', '-10000000000000000', '1E+16', '12,5', ''])).toEqual(good)
  expect(fits({ type: 'decimal', digits: [2, 2] }, ['0.99', '0', '00.5', '1', '1.00'])).toEqual(['0.99', '0', '00.5'])
  expect(fits({ type: 'decimal', digits: [38, 0] }, ['9'.repeat(38), '9'.repeat(39)])).toEqual(['9'.repeat(38)])
  expect(fits({ type: 'decimal' }, ['9'.repeat(39)])).toHaveLength(1)
})

test('a whole number fits up to the last one of 64 bits, and one with something behind the point does not, however large it is', () => {
  const good = ['9223372036854775807', '-9223372036854775808', '9007199254740993', '12.0', '-0', '1E+3']
  expect(fits({ type: 'whole' }, [...good, '9223372036854775808', '-9223372036854775809', '9007199254740993.5', '12.5', '12.', '1E+300', '1E-3'])).toEqual(good)
})
