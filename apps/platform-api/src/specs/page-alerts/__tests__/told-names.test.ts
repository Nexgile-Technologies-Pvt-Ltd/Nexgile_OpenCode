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

test('with the name that somebody has from today', () => {
  expect(toldWithout('Kim Example', 'Kim Example', 'Kim $& Roe')).toBe('Kim $& Roe')
  expect(toldWithout('Ada Byron, Kim Example, Bo', 'Kim Example', 'Kim Roe')).toBe('Ada Byron, Kim Roe, Bo')
  for (const told of ['Kim Examples', 'Dr. Kim Example, Bo', 'Bo']) expect(toldWithout(told, 'Kim Example', 'Kim Roe')).toBe(told)
  // a list that was too long ends in the middle of a name, and stays as long as it may be
  const others = `${'A'.repeat(190)}, `
  expect(toldWithout(`${others}Kim Exam`, 'Kim Example', 'Roe')).toBe(`${others}Roe`)
  expect(toldWithout(`${others}Kim Exam`, 'Kim Example', 'Kimberley Roe')).toBe(`${others}Kimberle`)
  expect(toldWithout(`${others}Kim Exam`, 'Ada Byron', 'Roe')).toBe(`${others}Kim Exam`)
  expect(toldWithout('Kim Example', 'Kim Example', '👩‍💻'.repeat(100))!.length).toBeLessThanOrEqual(400)
})
