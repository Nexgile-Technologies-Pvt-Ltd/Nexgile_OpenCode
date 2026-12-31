/** What is watched of a table with variants (STP-2): the rule, and each variant that comes from somewhere else. */
import { expect, test } from 'bun:test'
import { countries } from '../../interpreter/__tests__/countries.ts'
import { entriesInUse } from '../entries.ts'

test('a variant with a source of its own is an entry of its own, with its owner and the text that was approved', () => {
  const found = entriesInUse([countries()])
  expect(found.map(({ entry }) => entry)).toEqual(['rule/days-to-answer', 'rule/refund-by-country', 'rule/refund-by-country.austria'])
  const [, rule, austria] = found
  expect([austria!.title, austria!.owner, austria!.lastDay]).toEqual(['Which refund needs a person?: Austria', 'austria-head', null])
  expect(austria!.digest).toStartWith('sha256:')
  // when only its own source has changed, the rule and the others are not looked at again
  expect([rule!.needs, austria!.needs].map((needs) => needs.map((need) => (need.kind === 'document' ? need.ref : need.kind)))).toEqual([['refunds.xlsx'], ['refunds-austria.xlsx']])
})
