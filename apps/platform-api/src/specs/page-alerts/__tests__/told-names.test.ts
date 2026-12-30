import { expect, test } from 'bun:test'
import { toldWithout } from '../privacy.ts'

test('the names of whom somebody told, without that of somebody whose account is deleted', () => {
  expect(toldWithout('Kim Example', 'Kim Example')).toBeNull()
  expect(toldWithout('Kim Example, Ada Byron', 'Kim Example')).toBe('Ada Byron')
  expect(toldWithout('Ada Byron, Kim Example, Bo', 'Kim Example')).toBe('Ada Byron, Bo')
  expect(toldWithout('Ada Byron, Kim Example', 'Kim Example')).toBe('Ada Byron')
  expect(toldWithout('Kim Example, Kim Example', 'Kim Example')).toBeNull()
})

test('a name inside of another name stays, and a name with a comma or the signs of a replacement goes', () => {
  for (const told of ['Kim Examples', 'Dr. Kim Example, Bo', 'Bo']) expect(toldWithout(told, 'Kim Example')).toBe(told)
  for (const name of ['Beck, Ben', '$& (Ben) [x]*', '贝克']) expect(toldWithout(`Ada, ${name}, Bo`, name)).toBe('Ada, Bo')
})

test('the last name of a list that was too long', () => {
  const others = `${'A'.repeat(190)}, `
  expect(toldWithout(`${others}Kim Exam`, 'Kim Example')).toBe('A'.repeat(190))
  expect(toldWithout(`${others}Kim Exam`, 'Ada Byron')).toBe(`${others}Kim Exam`)
  // one name of 200 characters is whole
  expect(toldWithout('K'.repeat(200), 'K'.repeat(200))).toBeNull()
})
