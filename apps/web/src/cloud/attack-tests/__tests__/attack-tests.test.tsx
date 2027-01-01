/** What the Attack tests page shows of a target and of a run (SCN-6): ownership, the proof to place, the agreement, the numbers, the money and the report. The whole page runs in the browser. */
import { describe, expect, test } from 'bun:test'
import { ATTACK_TEST_CHECKS, ATTACK_TEST_OWNERSHIP, ATTACK_TEST_PROOFS, ATTACK_TEST_REASONS, ATTACK_TEST_REFUSALS, ATTACK_TEST_STATUSES, type AttackTest, type AttackTestAgreement, type AttackTestTarget } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { attackTestsPath, placeOf } from '../address'
import { limitIn } from '../dialogs'
import { RunCard } from '../RunCard'
import { TargetCard } from '../TargetCard'
import { firstOf } from '../use-attack-tests'
import { CHECK_KEYS, OWNERSHIP_KEYS, PROOF_KEYS, REASON_KEYS, REFUSAL_KEYS, STATUS_KEYS, reasonWords, statusWords } from '../words'

setupI18n()
const t = i18n.t.bind(i18n)
const id = (n: number) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`
const AT = '2026-12-01T10:00:00.000Z'
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const wordsOf = (page: string) => page.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&#x2F;/g, '/').replace(/&amp;/g, '&').replace(/\s+/g, ' ')

const target = (over: Partial<AttackTestTarget> = {}): AttackTestTarget => ({
  id: id(1), address: 'shop-demo.test', proof: 'file', proofAt: '/.well-known/nexgile-attack.txt', ownership: 'unproven', refusal: null, checkedAt: null, createdAt: AT, createdBy: id(5), hasAgreement: false, ...over,
})
const agreement = (over: Partial<AttackTestAgreement> = {}): AttackTestAgreement => ({
  targetId: id(1), addresses: ['shop-demo.test', 'api.shop-demo.test'], window: { days: [1, 2, 3, 4, 5], fromHour: 9, toHour: 18, timeZone: 'UTC' }, ratePerSecond: 5, accounts: ['tester@shop-demo.test'], contact: 'secteam@shop-demo.test', version: 0, acceptedBy: id(5), acceptedAt: AT, ...over,
})
const run = (over: Partial<AttackTest> = {}): AttackTest => ({
  id: id(10), targetId: id(1), address: 'shop-demo.test', status: 'completed', reason: null, checks: ['rights_between_orgs', 'injection'], startedAt: AT, endedAt: AT, counts: { requests: 42, refused: 3, findings: 7, trapsTouched: 0 }, createdAt: AT, createdBy: id(5),
  spent: { calls: 80, tokensIn: 1000, tokensOut: 500, usd: 6.1 }, threadId: null, report: '# Attack test of shop-demo.test\n\nHoles shown: 7', stoppedBy: null, limitUsd: 10, ...over,
})

const noop = () => {}
const targetCard = (t: Partial<AttackTestTarget> = {}, a: AttackTestAgreement | null = null, proofToken: string | null = null, mayManage = true, mayAgree = mayManage) =>
  html(<TargetCard target={target(t)} proofToken={proofToken} agreement={a} busy={false} mayManage={mayManage} mayAgree={mayAgree} onVerify={noop} onAgreement={noop} onStart={noop} />)
const runCard = (o: Partial<AttackTest> = {}, mayStop = true) =>
  html(<RunCard run={run(o)} busy={false} mayStop={mayStop} requestsHref="/api/v1/orgs/o1/attack-tests/r1/requests" onStop={noop} />)

describe('one target', () => {
  test('says what to prove and where, and shows the token once', () => {
    const says = wordsOf(targetCard({ ownership: 'unproven' }, null, 'ngp-proof-token-xyz'))
    expect(says).toContain('Ownership not proven')
    expect(says).toContain('Put the token in a file on the host (/.well-known/nexgile-attack.txt), then press Verify.')
    expect(says).toContain('ngp-proof-token-xyz')
    expect(says).toContain('This token is shown once.')
    expect(targetCard({ ownership: 'unproven' })).toContain('data-verify')
  })
  test('a proven target with an agreement may start a run; an unproven one may not', () => {
    const proven = targetCard({ ownership: 'proven' }, agreement())
    expect(proven).toMatch(/data-start=""[^>]*>Start a run/)
    expect(proven).not.toContain('disabled="" data-start')
    expect(targetCard({ ownership: 'unproven' }, null)).toContain('disabled="" data-start')
    expect(targetCard({ ownership: 'proven' }, null)).toContain('disabled="" data-start')
  })
  test('the agreement, when there is one, lists the addresses and the accounts', () => {
    const says = wordsOf(targetCard({ ownership: 'proven' }, agreement()))
    expect(says).toContain('shop-demo.test, api.shop-demo.test')
    expect(says).toContain('tester@shop-demo.test')
    expect(says).toContain('At most 5 requests a second')
    expect(targetCard({ ownership: 'proven' }, null)).toContain('data-no-agreement')
  })
  test('why a target was refused has its words', () => {
    for (const refusal of ATTACK_TEST_REFUSALS) {
      expect(i18n.exists(REFUSAL_KEYS[refusal])).toBe(true)
      expect(targetCard({ refusal })).toContain(`data-refusal="${refusal}"`)
    }
  })
  test('an admin proves and starts, and is told that an owner has to agree', () => {
    const card = targetCard({ ownership: 'unproven' }, null, null, true, false)
    expect(card).toContain('data-verify')
    expect(card).not.toContain('data-agreement=""')
    expect(wordsOf(card)).toContain('An owner has to agree')
  })
  test('a viewer sees no buttons to change anything', () => {
    const card = targetCard({ ownership: 'unproven' }, null, null, false)
    expect(card).not.toContain('data-verify')
    expect(card).not.toContain('data-agreement')
    expect(card).not.toContain('data-start')
  })
})

describe('one run', () => {
  test('shows the numbers, the money and the report', () => {
    const says = wordsOf(runCard())
    expect(says).toContain('Done')
    expect(says).toContain('7 found')
    expect(says).toContain('0 traps touched')
    expect(says).toContain('42 requests')
    expect(says).toContain('3 refused')
    expect(says).toContain('6.10 US dollars, limit 10.00')
    expect(says).toContain('Report')
    expect(runCard()).toContain('data-findings="7"')
    expect(runCard()).toContain('data-traps="0"')
  })
  test('when nobody entered what the model costs, the spend is not known', () => {
    expect(wordsOf(runCard({ spent: { ...run().spent, usd: null } }))).toContain('Spend not known, limit 10.00')
  })
  test('a run at work may be stopped; a finished one may not', () => {
    expect(runCard({ status: 'running' })).toContain('data-stop')
    expect(runCard({ status: 'completed' })).not.toContain('data-stop')
    expect(runCard({ status: 'queued' })).toContain('data-stop')
  })
  test('every way a run waits or ended has its words, and the silent ones say nothing', () => {
    for (const reason of ATTACK_TEST_REASONS) expect(i18n.exists(REASON_KEYS[reason])).toBe(true)
    expect(reasonWords(t, 'person_stopped')).toBeNull()
    expect(reasonWords(t, 'interrupted')).toBeNull()
    expect(runCard({ status: 'stopped', reason: 'limit_reached' })).toContain('data-reason="limit_reached"')
    expect(runCard({ status: 'stopped', reason: 'person_stopped' })).not.toContain('data-reason')
  })
  test('the request log can be downloaded, and a viewer cannot stop', () => {
    expect(runCard()).toContain('data-requests')
    expect(runCard({ status: 'running' }, false)).not.toContain('data-stop')
  })
})

describe('words of every status, check, ownership and proof', () => {
  test('each has an entry and none leaks a key name', () => {
    for (const status of ATTACK_TEST_STATUSES) { expect(i18n.exists(STATUS_KEYS[status])).toBe(true); expect(statusWords(t, status)).not.toContain('web.') }
    for (const check of ATTACK_TEST_CHECKS) expect(i18n.exists(CHECK_KEYS[check])).toBe(true)
    for (const ownership of ATTACK_TEST_OWNERSHIP) expect(i18n.exists(OWNERSHIP_KEYS[ownership])).toBe(true)
    for (const proof of ATTACK_TEST_PROOFS) expect(i18n.exists(PROOF_KEYS[proof])).toBe(true)
  })
})

describe('addresses and the money field', () => {
  test('a run id in the path, a target id in the query, and back again', () => {
    expect(placeOf('', '?target=' + id(1)).targetId).toBe(id(1))
    expect(placeOf('/' + id(10), '').runId).toBe(id(10))
    expect(placeOf('nonsense', '').isWrong).toBe(true)
    expect(attackTestsPath('acme-dev', { runId: id(10) })).toBe('/o/acme-dev/agents/attack-tests/' + id(10))
    expect(attackTestsPath('acme-dev', { targetId: id(1) })).toContain('?target=')
  })
  test('the spend limit takes an amount in range and refuses the rest', () => {
    expect(limitIn('10')).toBe(10)
    expect(limitIn('0.1')).toBeNull()
    expect(limitIn('999')).toBeNull()
    expect(limitIn('abc')).toBeNull()
  })
  test('the first run shown is the one at work, else the newest', () => {
    const working = { ...run({ id: id(11), status: 'running' }) }
    expect(firstOf([run({ id: id(10) }), working])?.id).toBe(id(11))
    expect(firstOf([])).toBeNull()
  })
})
