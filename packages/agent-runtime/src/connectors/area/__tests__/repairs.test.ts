/** What the lines of a test say about a connection: whether the runs that need it wait (CNX-1, #2009). */
import { expect, test } from 'bun:test'
import { type ConnectionTest, notAsked, saidNo, saidYes, TestSheet, type TestQuestion } from '../../../contracts/connection-test.ts'
import { isRefusedIn, mayNeedRepair, REPAIR_TIMES } from '../repairs.ts'

const lines = (said: Partial<Record<TestQuestion, string>>, old?: ConnectionTest['old']): ConnectionTest => {
  const sheet = new TestSheet()
  for (const [question, code] of Object.entries(said) as Array<[TestQuestion, string]>) sheet.set(question, code === 'yes' ? saidYes('Yes.') : saidNo({ code, message: 'No.' }))
  return sheet.result({ old })
}

test.each<[string, ConnectionTest, boolean | null]>([
  ['everything is right', lines({ reached: 'yes', certificate: 'yes', sign_in: 'yes', can_read: 'yes' }), false],
  ['the account is refused', lines({ reached: 'yes', certificate: 'yes', sign_in: 'sign_in_needed' }), true],
  ['the certificate is wrong', lines({ reached: 'yes', certificate: 'not_trusted' }), true],
  // nobody has said no, so what was known before still holds
  ['nobody answers', lines({ reached: 'unavailable' }), null],
  ['nobody answers, and that is all that is known', lines({}), null],
  // the account is taken. What it may not read or could write is no reason to hold back everything else
  ['the account may read nothing', lines({ reached: 'yes', sign_in: 'yes', can_read: 'not_allowed' }), false],
  ['the account could write', lines({ reached: 'yes', sign_in: 'yes', can_read: 'yes', no_write: 'too_many_rights' }), false],
  // without `test_path` nobody has looked at the secret
  ['the sign-in was not tested', lines({ reached: 'yes', certificate: 'yes' }), false],
  ['the new secret is refused, and the one before goes on', lines({ reached: 'yes', sign_in: 'sign_in_needed' }, { works: true, until: null }), false],
  ['both are refused', lines({ reached: 'yes', sign_in: 'sign_in_needed' }, { works: false, until: null }), true],
  ['it has no secret', notAsked({ code: 'no_secret', message: 'It has none.' }), true],
  ['its secret cannot be read here now', notAsked({ code: 'unavailable', message: 'The store is away.' }), null],
])('%s', (_, result, isRefused) => expect(isRefusedIn(result)).toBe(isRefused))

test('only what a system says to the sign-in begins a test', () => {
  for (const code of ['sign_in_needed', 'no_login', 'no_secret', 'not_trusted']) expect([code, mayNeedRepair(code)]).toEqual([code, true])
  for (const code of ['not_there', 'not_allowed', 'timeout', 'unavailable', 'too_many_calls', 'no_access', 'no_person_access', 'refused']) expect([code, mayNeedRepair(code)]).toEqual([code, false])
})

test('the wrong key is shown less than three times in the first half hour, and once an hour later', () => {
  const { looksMs } = REPAIR_TIMES
  expect([looksMs[0]! >= 5 * 60_000, looksMs[0]! + looksMs[1]! > 30 * 60_000, looksMs.at(-1)]).toEqual([true, true, 3_600_000])
})
