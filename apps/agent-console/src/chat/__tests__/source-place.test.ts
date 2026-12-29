import { expect, test } from 'bun:test'
import { firstPlace, inBase, isForPeople, onWeb } from '../source-place.ts'

test('a document of a knowledge base is found again, with the edition that the agent has read', () => {
  expect(inBase({ page: 'knowledge/house-rules/returns/Rücksendung.md', version: '7' })).toEqual({ base: 'house-rules', name: 'returns/Rücksendung.md', version: 7 })
  // an edition that is no number is none that somebody could open
  for (const version of ['', '0', '-1', '1.5', 'x', '9007199254740993']) expect(inBase({ page: 'knowledge/house-rules/a', version })).toMatchObject({ version: null })
  for (const page of ['returns.md', 'knowledge/house-rules', 'knowledge/house-rules/', 'x/knowledge/a/b', 'knowledge//b']) expect([page, inBase({ page, version: '1' })]).toEqual([page, null])
})

test('only an address of the web opens there, and the page of the Console is none', () => {
  expect(onWeb('https://docs.acme.test/returns#2')?.href).toBe('https://docs.acme.test/returns#2')
  expect(onWeb('http://intranet/returns')?.href).toBe('http://intranet/returns')
  for (const address of ['', 'returns.md', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'https://agents.acme.test/areas/finance/knowledge-bases/house-rules/document?name=a']) expect([address, onWeb(address)]).toEqual([address, null])
})

test('it opens at the first place that the agent has read and the document still has', () => {
  const parts = ['Returns', 'Returns > Exceptions', 'Returns > Exceptions > Lamps', 'Refunds'].map((place) => ({ place }))
  expect([['Refunds'], ['Gone', 'Refunds'], ['Returns > Exceptions'], ['Refunds', 'Returns']].map((places) => firstPlace(parts, places))).toEqual([3, 3, 1, 3])
  // the heading alone has no text of its own: the first part below it is the place
  expect(firstPlace(parts.slice(1), ['Returns'])).toBe(0)
  expect(firstPlace(parts, ['Refund'])).toBe(0)
  expect([firstPlace(parts, []), firstPlace([], ['Returns'])]).toEqual([0, 0])
})

test('a version is said when somebody has given it', () => {
  for (const version of ['3', '2.1', 'January 2027', 'abc123']) expect([version, isForPeople(version)]).toEqual([version, true])
  for (const version of ['unknown', '9f86d081884c7d659a2feaa0c55ad015']) expect([version, isForPeople(version)]).toEqual([version, false])
})
