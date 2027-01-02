/** What an agent hears of what people of the company look after, in no word of the letter. */
import { expect, test } from 'bun:test'
import { withPeople } from '../../agent-step/prompt.ts'
import { diedInRecord } from '../../passed-away/index.ts'
import { toldToAgent } from '../told.ts'

test('somebody who has died, and what somebody asks about their own data, each once', () => {
  const both = toldToAgent(['delete', 'died', 'delete', 'copy'])
  expect(both).toStartWith('A letter that you work on says that somebody has died.')
  expect(both).toContain('they want their data deleted, and they want a copy of their data.')
  expect(both.match(/somebody has died/gu)).toHaveLength(1)
  expect(toldToAgent(['died'])).not.toContain('their own data')
  expect(toldToAgent(['copy'])).not.toContain('died')
  expect(toldToAgent([])).toBe('')
})

test('it asks for plain words of sympathy, and for nothing that hurts', () => {
  const said = toldToAgent(['died'])
  for (const word of ['sorry for their loss', 'no voucher', 'no exclamation mark', 'write nothing to whoever has died', 'A letter', 'waits for one of them']) expect(said).toContain(word)
})

test('before the work it stands among what people look after, and alone it is enough', () => {
  expect(withPeople({ ownData: ['died'] })).toStartWith('# What people of the company look after\n\nA letter that you work on says that somebody has died.')
  expect(withPeople({ danger: ['hurt'], ownData: ['died'] })).toContain('somebody was hurt')
  expect(withPeople({})).toBeNull()
})

test('of records, how many and by which fields, and nothing of what stands in them', () => {
  expect(diedInRecord(['deceased'], 1)).toStartWith('A record in this answer says that the person whom it is about has died (`deceased`).')
  expect(diedInRecord(['deceased', 'deceased', 'Sterbedatum'], 3)).toStartWith('3 records in this answer say that the person whom it is about has died (`deceased`, `Sterbedatum`).')
})

test('somebody waits for a person: nothing of it is a promise', () => {
  const said = toldToAgent(['person', 'delete'])
  expect(said).toContain('somebody has asked for a person, and no person has answered them yet')
  expect(said).toContain('they want their data deleted')
  expect(toldToAgent(['person'])).not.toContain('their own data')
})
