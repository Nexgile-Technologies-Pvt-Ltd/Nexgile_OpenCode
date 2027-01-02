/** "Attack tests" on the page Searches (SCN-6): the run at work with Stop now, the newest one, none yet, and what nobody knows. */
import { expect, test } from 'bun:test'
import { ATTACK_TEST_STATUSES, type AttackTestRow } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { CardOf } from '../AttackTestCard'

setupI18n()
const AT = '2026-12-01T10:00:00.000Z'
const row = (over: Partial<AttackTestRow> = {}): AttackTestRow => ({
  id: '01890000-0000-7000-8000-000000000010', targetId: '01890000-0000-7000-8000-000000000001', address: 'shop-demo.test', status: 'running', reason: null, checks: ['injection'], startedAt: AT, endedAt: null,
  counts: { requests: 42, refused: 3, findings: 7, trapsTouched: 0 }, createdBy: null, createdAt: AT, ...over,
})
const card = (run: AttackTestRow | null | undefined, mayStop = true) =>
  renderToStaticMarkup(<I18nextProvider i18n={i18n}><CardOf run={run} href="/o/acme/agents/attack-tests" mayStop={mayStop} onStop={() => {}} /></I18nextProvider>)

test('the run at work: its address, its numbers, and Stop now for those who may', () => {
  const page = card(row())
  for (const one of ['shop-demo.test', 'Running', '42', 'Stop now', 'href="/o/acme/agents/attack-tests"']) expect(page).toContain(one)
  expect(card(row(), false)).not.toContain('data-stop')
})
test('Stop now stands there as long as there is something to stop', () => {
  const stops = ATTACK_TEST_STATUSES.filter((status) => card(row({ status })).includes('data-stop'))
  expect([...stops].sort()).toEqual(['queued', 'running'])
})
test('why it ended, none yet, and nothing said as long as nobody knows', () => {
  expect(card(row({ status: 'failed', reason: 'proof_lost' }))).toContain('The proof that you own the target is gone.')
  expect(card(null)).toContain('No run yet.')
  expect(card(undefined)).not.toContain('No run yet.')
  expect(card(undefined)).toContain('Open the attack tests')
})
