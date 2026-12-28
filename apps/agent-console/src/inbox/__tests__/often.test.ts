import { expect, test } from 'bun:test'
import { oftenFor, oftenIn } from '../often.ts'

test('what a conversation asks is looked at so often that both places say the same within two seconds, and everything else is not', () => {
  const one = (state: string, workflow: string) => oftenFor({ state, run: { workflow } })
  expect(one('open', 'chat:refunds')).toBeLessThan(2000)
  const usual = oftenFor(undefined)
  expect(usual).toBeGreaterThan(2000)
  expect([one('used', 'chat:refunds'), one('open', 'refund'), one('open', 'refund-chat:'), oftenIn({}), oftenIn({ features: ['files'] })]).toEqual([usual, usual, usual, usual, usual])
  expect(oftenIn({ features: ['files', 'chat'] })).toBeLessThan(2000)
})
