import { expect, test } from 'bun:test'
import { fileName, MOST_OF_A_NAME, nameOfPage } from '../name.ts'

test('a page is a file with its title, which no path, no line and no sign that turns the words around comes into', () => {
  expect(nameOfPage('Returns and refunds')).toBe('Returns and refunds.md')
  expect(nameOfPage('Terms 2026/2027 \\ all\n countries')).toBe('Terms 2026 2027 all countries.md')
  expect(nameOfPage('Rückgabe \u202efdp.exe')).toBe('Rückgabe fdp.exe.md')
  for (const none of ['', '  ', '/', '..', '\u0000']) expect(nameOfPage(none)).toBe('page.md')
})

test('a title that is too long for a name is cut, and the ending stays', () => {
  const name = fileName(nameOfPage('é'.repeat(500)))!
  expect([...name]).toHaveLength(MOST_OF_A_NAME)
  expect(name).toEndWith('….md')
})
