/** What the Attack tests page shows of a target and of a run (SCN-6): ownership, the proof to place, the agreement, the numbers, the money and the report. The whole page runs in the browser. */
import { describe, expect, test } from 'bun:test'
import { ATTACK_TEST_CHECKS, ATTACK_TEST_OWNERSHIP, ATTACK_TEST_PROOFS, ATTACK_TEST_REASONS, ATTACK_TEST_REFUSALS, ATTACK_TEST_STATUSES, type AttackTest, type AttackTestAgreement, type AttackTestHole, type AttackTestRequest, type AttackTestTarget } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { attackTestsPath, placeOf } from '../address'
import { limitIn } from '../dialogs'
import { attackRefusal } from '../parts'
import { NOT_SENT_KEYS, requestFile, requestRows } from '../request-file'
import { blocksOf, Report } from '../Report'
import { RunCard } from '../RunCard'
import { OwnSign, TargetCard } from '../TargetCard'
import { firstOf } from '../use-attack-tests'
import { CHECK_KEYS, OWNERSHIP_KEYS, PROOF_KEYS, REASON_KEYS, REFUSAL_KEYS, STATUS_KEYS, reasonWords, statusWords } from '../words'

setupI18n()
const t = i18n.t.bind(i18n)
const id = (n: number) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`
const AT = '2026-12-01T10:00:00.000Z'
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const wordsOf = (page: string) => page.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&#x2F;/g, '/').replace(/&amp;/g, '&').replace(/\s+/g, ' ')

const target = (over: Partial<AttackTestTarget> = {}): AttackTestTarget => ({
  id: id(1), address: 'shop-demo.test', proof: 'file', proofAt: '/.well-known/nexgile-attack.txt', ownership: 'unproven', refusal: null, checkedAt: null, createdAt: AT, createdBy: id(5), hasAgreement: false, repository: null, isRepositoryHidden: false, ...over,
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
  html(<TargetCard target={target(t)} proofToken={proofToken} agreement={a} busy={false} mayManage={mayManage} mayAgree={mayAgree} onVerify={noop} onAgreement={noop} onStart={noop} onRemove={noop} />)
const runCard = (o: Partial<AttackTest> = {}, mayStop = true, holes: readonly AttackTestHole[] = []) =>
  html(<RunCard run={run(o)} holes={holes} findingHref={(finding) => `/o/acme/agents/security/${finding}`} busy={false} mayStop={mayStop} mayManage onRequests={noop} onStop={noop} onRecheck={noop} />)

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
  test('who agreed and when stands there, also when they are gone', () => {
    expect(wordsOf(targetCard({ ownership: 'proven' }, agreement({ acceptedByName: 'Olivia Owner', acceptedAt: AT })))).toContain('Agreed by Olivia Owner, Dec 1, 2026')
    expect(wordsOf(targetCard({ ownership: 'proven' }, agreement({ acceptedByName: null, acceptedAt: AT })))).toContain('Agreed by somebody who is not here any more')
  })
  test('an agreement that could not be read is never called a missing one', () => {
    const card = html(<TargetCard target={target({ ownership: 'proven' })} proofToken={null} agreement={null} agreementNotRead={<p>not read</p>} busy={false} mayManage mayAgree onVerify={noop} onAgreement={noop} onStart={noop} onRemove={noop} />)
    expect(card).toContain('not read')
    expect(card).not.toContain('data-no-agreement')
    expect(card).not.toContain('data-agreement=""')
  })
  test('a token that nobody kept: the card says the way out, and the target can be removed', () => {
    expect(targetCard({ ownership: 'unproven' })).toContain('data-token-gone')
    expect(targetCard({ ownership: 'unproven' }, null, 'ngp-proof-token-xyz')).not.toContain('data-token-gone')
    expect(targetCard()).toContain('data-remove')
    expect(targetCard({}, null, null, false)).not.toMatch(/data-remove|data-token-gone/)
  })
  test('in the list of targets the sign has its words', () => {
    for (const ownership of ATTACK_TEST_OWNERSHIP) expect(wordsOf(html(<OwnSign ownership={ownership} />)).trim()).toBe(t(OWNERSHIP_KEYS[ownership]))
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
    expect(says).not.toContain('traps touched')
    expect(wordsOf(runCard({ counts: { ...run().counts, trapsTouched: 2 } }))).toContain('2 traps touched')
    expect(says).toContain('42 requests')
    expect(says).toContain('3 refused')
    expect(says).toContain('6.10 US dollars, limit 10.00')
    expect(says).toContain('Report')
    expect(runCard()).toContain('data-findings="7"')
  })
  test('when nobody entered what the model costs, the spend is not known', () => {
    expect(wordsOf(runCard({ spent: { ...run().spent, usd: null } }))).toContain('Spend not known, limit 10.00')
  })
  test('a run at work may be stopped; a finished one may not', () => {
    expect(runCard({ status: 'running' })).toContain('data-stop')
    expect(runCard({ status: 'completed' })).not.toContain('data-stop')
    expect(runCard({ status: 'queued' })).toContain('data-stop')
    expect(runCard({ status: 'stopping' })).not.toContain('data-stop')
  })
  test('every way a run waits or ended has its words, and the silent ones say nothing', () => {
    for (const reason of ATTACK_TEST_REASONS) expect(i18n.exists(REASON_KEYS[reason])).toBe(true)
    // only a run the person stopped says nothing extra; every other reason, interrupted included, has its words
    expect(reasonWords(t, 'person_stopped')).toBeNull()
    expect(reasonWords(t, 'interrupted')).not.toBeNull()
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

describe('the report', () => {
  const text = '# Attack test of shop-demo.test\n\nThe run finished.\n\n- Checks tried: files\n- Holes shown: 1\n\n## What was shown\n- **A <b>copy</b> is served** (high, files) — See [here](https://evil.test) ![x](https://evil.test/x.png).\n'
  test('reads as headings, lists and words, without the signs of a file', () => {
    expect(blocksOf(text).map((block) => (block.kind === 'list' ? block.items.length : block.text))).toEqual(['The run finished.', 2, 'What was shown', 1])
    const page = runCard({ report: text })
    expect(wordsOf(page)).not.toMatch(/\*\*|##/)
    expect(page).toContain('Save the report as a file')
  })
  test('what a model wrote is text: no link, no picture, no HTML', () => {
    const page = html(<Report text={text} />)
    expect(page).not.toMatch(/<a |<img|<b>/)
    expect(wordsOf(page)).toContain('![x](https://evil.test/x.png)')
  })
})

describe('the holes of a run', () => {
  const hole = (over: Partial<AttackTestHole> = {}): AttackTestHole => ({
    id: id(20), check: 'files', severity: 'medium', title: 'A backup is served', detail: 'Every order can be read in it.', foundAt: AT, findingId: id(30),
    request: { at: AT, method: 'GET', host: 'shop-demo.test', path: '/backup.sql', purpose: 'a served backup', allowed: true, refused: null, status: 200 }, ...over,
  })
  test('each one has the request that shows it and its place in the list, the worst first', () => {
    const card = runCard({}, true, [hole(), hole({ id: id(21), severity: 'critical', title: 'Sign-in without a password', findingId: null, request: null })])
    expect(wordsOf(card)).toContain('GET https://shop-demo.test/backup.sql answered 200')
    expect(card).toContain(`href="/o/acme/agents/security/${id(30)}"`)
    expect(card.match(/data-finding=/g)).toHaveLength(1)
    expect(card.indexOf('Sign-in without a password')).toBeLessThan(card.indexOf('A backup is served'))
  })
  test('a title as it was written is text and nothing else', () => {
    expect(runCard({}, true, [hole({ title: '<b>x</b>' })])).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(runCard()).not.toContain('data-holes')
  })
  test('a finished run with a listed hole offers a re-check; none while it works or when nothing is listed', () => {
    // mayManage is on in this helper; a hole with a findingId is one that went into the repository's list
    expect(runCard({ status: 'completed' }, true, [hole()])).toContain('data-recheck')
    expect(runCard({ status: 'completed' }, true, [hole({ findingId: null })])).not.toContain('data-recheck')
    expect(runCard({ status: 'running' }, true, [hole()])).not.toContain('data-recheck')
  })
  test('one alone can be tried again, and of very many the worst ones at once', () => {
    const many = Array.from({ length: 51 }, (_, i) => hole({ id: id(100 + i) }))
    expect(runCard({}, true, [hole(), hole({ id: id(21), findingId: null })]).match(/data-recheck-one/g)).toHaveLength(1)
    expect(wordsOf(runCard({}, true, many.slice(1)))).toContain('Try all again after a repair')
    expect(wordsOf(runCard({}, true, many))).toContain('Try the 50 worst ones again after a repair')
  })
})

describe('the repository of a target', () => {
  test('its name for those who may open it, and that there is one for the others', () => {
    expect(wordsOf(targetCard({ repository: { id: id(40), fullName: 'acme/shop' } }))).toContain('Built from acme/shop')
    expect(wordsOf(targetCard({ isRepositoryHidden: true }))).toContain('you may not open it')
    expect(wordsOf(targetCard())).toContain('No repository')
  })
})

test('why a press was refused has its own words', () => {
  const refused = (status: number, code: string, details: object = {}) => attackRefusal({ status, code, details }).key
  for (const key of [refused(409, 'conflict', { reason: 'run_open' }), refused(409, 'conflict', { reason: 'address_taken' }), refused(412, 'precondition_failed'), refused(409, 'version_conflict')]) expect(i18n.exists(key)).toBe(true)
  expect(new Set([refused(409, 'conflict', { reason: 'run_open' }), refused(409, 'conflict', { reason: 'address_taken' }), refused(409, 'version_conflict')]).size).toBe(3)
  // a name or an account with an ending that is not allowed here: each says which of the two it is
  const ending = (field: string) => refused(400, 'validation_failed', { reason: 'ending', field })
  expect([ending('address'), ending('accounts')]).toEqual(['web.attackTests.addr.wrong', 'web.attackTests.agreement.accountWrong'])
  expect(refused(400, 'validation_failed', [{ path: 'body.address', message: 'x' }] as object)).not.toBe(ending('address'))
})

describe('every request as a file', () => {
  const request = (over: Partial<AttackTestRequest> = {}): AttackTestRequest => ({ at: AT, method: 'GET', host: 'shop-demo.test', path: '/search?q="a",b', purpose: 'a quote', allowed: true, refused: null, status: 500, ...over })
  test('when, what, why, and what became of it', () => {
    const [titles, sent, refused] = requestRows(t, [request(), request({ host: 'partners.test', path: '/', allowed: false, refused: 'not_in_agreement', status: null })], 'Asia/Kolkata')
    // a time that a spreadsheet can sort, by the clock of whoever saves it
    expect(titles).toEqual(['Time (Asia/Kolkata)', 'Method', 'Address', 'Why', 'Sent', 'Why it was not sent', 'Status of the answer'])
    expect(sent).toEqual(['2026-12-01 15:30:00', 'GET', 'https://shop-demo.test/search?q="a",b', 'a quote', 'yes', '', '500'])
    expect(refused!.slice(4)).toEqual(['no', 'The address is not in the agreement.', ''])
    for (const key of Object.values(NOT_SENT_KEYS)) expect(i18n.exists(key)).toBe(true)
  })
  test('all parts are in it, and what an attacker wrote is no formula', async () => {
    const asked: unknown[] = []
    const client = { call: async (_: string, { query }: { query: { cursor?: string } }) => (asked.push(query.cursor), query.cursor ? { items: [request({ purpose: '=cmd()' })], nextCursor: null } : { items: [request()], nextCursor: 'next' }) }
    const file = await (await requestFile(client as unknown as Parameters<typeof requestFile>[0], 'o', 'r', t)).text()
    expect(asked).toEqual([undefined, 'next'])
    expect(file.trimEnd().split('\r\n')).toHaveLength(3)
    expect(file).toContain("'=cmd()")
  })
})
