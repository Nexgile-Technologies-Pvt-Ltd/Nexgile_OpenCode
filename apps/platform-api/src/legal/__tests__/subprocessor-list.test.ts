/**
 * The email list of subprocessor changes without a database (OPS-14, #475): its tokens, the 30 days' notice, the two
 * emails as PLT-12's layout renders them, and the admin command's arguments. Against PostgreSQL:
 * subprocessor-list.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { parseAdminArgs } from '../../admin/cli.ts'
import { signUnsubscribeToken, verifyUnsubscribeToken } from '../../notifications/unsubscribe-token.ts'
import {
  checkStartDate,
  confirmationBody,
  CONFIRM_DAYS,
  earliestStart,
  noticeBody,
  noticeDate,
  renderListEmail,
  signListToken,
  SubprocessorNoticeError,
  UNSUBSCRIBE_TOKEN_DAYS,
  verifyListToken,
} from '../subprocessor-list.ts'

const KEY = new Uint8Array(32).fill(7)
const OLD = new Uint8Array(32).fill(9)
const ENTRY = '01a2273d-97a2-7000-9e62-918f72541c7c'
const NOW = new Date('2026-12-03T10:00:00Z')
const PUBLIC = 'https://app.nexgile.example'
const seconds = (d: Date) => Math.floor(d.getTime() / 1000)

describe('tokens', () => {
  test('a confirmation token verifies for 7 days, an unsubscribe token for a year, with the key or a previous one', () => {
    const confirm = signListToken(KEY, { entryId: ENTRY, purpose: 'confirm' }, NOW)
    expect(verifyListToken([KEY], confirm, NOW)).toEqual({ ok: true, claims: { entryId: ENTRY, purpose: 'confirm', exp: seconds(NOW) + CONFIRM_DAYS * 86_400 }, expired: false })
    expect(verifyListToken([KEY], confirm, new Date(NOW.getTime() + CONFIRM_DAYS * 86_400_000))).toMatchObject({ ok: true, expired: true })

    const leave = signListToken(OLD, { entryId: ENTRY, purpose: 'unsubscribe' }, NOW)
    expect(verifyListToken([KEY, OLD], leave, NOW)).toEqual({ ok: true, claims: { entryId: ENTRY, purpose: 'unsubscribe', exp: seconds(NOW) + UNSUBSCRIBE_TOKEN_DAYS * 86_400 }, expired: false })
    expect(verifyListToken([KEY], leave, NOW)).toEqual({ ok: false })
  })

  test('a changed, cut or respelled token, or something that is not a token, does not verify', () => {
    const t = signListToken(KEY, { entryId: ENTRY, purpose: 'unsubscribe' }, NOW)
    const [head, sig] = t.split('.') as [string, string]
    const other = Buffer.from(Buffer.from(head, 'base64url').toString('utf8').replace('unsubscribe', 'confirm')).toString('base64url')
    for (const bad of [`${other}.${sig}`, `${head}.${sig.slice(0, -1)}A`, head, `${head}.${sig}.x`, `${head}=.${sig}`, '', 'x'.repeat(601), 42, null, { t }]) {
      expect(verifyListToken([KEY], bad, NOW)).toEqual({ ok: false })
    }
    expect(() => signListToken(KEY, { entryId: 'not-an-id', purpose: 'confirm' }, NOW)).toThrow(TypeError)
  })

  test("a notification's unsubscribe token is never one of these, and the other way round, with the same key", () => {
    const notification = signUnsubscribeToken(KEY, { userId: ENTRY, orgId: ENTRY, scope: 'all', type: null }, NOW)
    expect(verifyListToken([KEY], notification, NOW)).toEqual({ ok: false })
    expect(verifyUnsubscribeToken([KEY], signListToken(KEY, { entryId: ENTRY, purpose: 'unsubscribe' }, NOW), NOW)).toEqual({ ok: false })
  })
})

describe('30 days of notice', () => {
  test('the earliest start is 30 days after today (UTC); an earlier date or one that is not a date is refused', () => {
    expect(earliestStart(NOW)).toBe('2027-01-02')
    expect(earliestStart(new Date('2026-12-03T23:59:59Z'))).toBe('2027-01-02')
    expect(() => checkStartDate('2027-01-02', NOW)).not.toThrow()
    expect(() => checkStartDate('2027-06-30', NOW)).not.toThrow()
    expect(() => checkStartDate('2027-01-01', NOW)).toThrow(new SubprocessorNoticeError("a new subprocessor needs 30 days' notice: --starts must be 2027-01-02 or later"))
    for (const bad of ['2027-02-30', '2027-13-01', '27-01-02', '2027-1-2', 'soon']) expect(() => checkStartDate(bad, NOW)).toThrow(SubprocessorNoticeError)
    expect(noticeDate('2027-01-02')).toBe('2 January 2027')
  })
})

describe('the emails', () => {
  test('the confirmation: one button to the confirm page with the token in the fragment, no settings or unsubscribe link', () => {
    const t = signListToken(KEY, { entryId: ENTRY, purpose: 'confirm' }, NOW)
    const email = renderListEmail(confirmationBody(t), { publicUrl: PUBLIC, replyTo: null }, null)
    expect(email.subject).toBe("Confirm your email for changes to Nexgile's subprocessors")
    expect(email.text).toContain('at least 30 days before Nexgile starts using a new subprocessor')
    expect(email.text).toContain('the address is removed after 7 days')
    expect(email.text).toContain(`Confirm my email: ${PUBLIC}/legal/subprocessors/confirm#t=${t}`)
    expect(email.html).toContain(`href="${PUBLIC}/legal/subprocessors/confirm#t=${t}"`)
    expect(email.text).not.toContain('Notification settings')
    expect(email.text).not.toContain('Unsubscribe')
  })

  test('a notice: who, what for, from when, how to object, the list, and the unsubscribe link; values are escaped in HTML', () => {
    const t = signListToken(KEY, { entryId: ENTRY, purpose: 'unsubscribe' }, NOW)
    const email = renderListEmail(noticeBody({ provider: 'Mail <b>Co</b>', purpose: 'sends the service\'s email', startsOn: '2027-01-15' }), { publicUrl: PUBLIC, replyTo: null }, `/legal/subprocessors/unsubscribe#t=${t}`)
    expect(email.subject).toBe('Nexgile will use a new subprocessor: Mail <b>Co</b>')
    expect(email.text).toContain("From 15 January 2027, Mail <b>Co</b> will process customer data for Nexgile Cloud and Specs: sends the service's email.")
    expect(email.text).toContain('If you object, write to privacy@nexgile.com before 15 January 2027.')
    expect(email.text).toContain(`See the subprocessors: ${PUBLIC}/legal/subprocessors`)
    expect(email.text).toContain(`Unsubscribe from these emails: ${PUBLIC}/legal/subprocessors/unsubscribe#t=${t}`)
    expect(email.html).toContain('Mail &lt;b&gt;Co&lt;/b&gt;')
    expect(email.html).not.toContain('<b>Co</b>')
  })
})

describe('bun run admin subprocessors', () => {
  test('list, and notify with every option it needs; --send is what sends', () => {
    expect(parseAdminArgs(['subprocessors', 'list'])).toEqual({ kind: 'subprocessors.list' })
    const args = ['subprocessors', 'notify', '--provider', ' Example Mail Ltd ', '--purpose', 'sends email', '--starts', '2027-01-15', '--operator', 'ops@nexgile.com']
    expect(parseAdminArgs(args)).toEqual({ kind: 'subprocessors.notify', provider: 'Example Mail Ltd', purpose: 'sends email', startsOn: '2027-01-15', operator: 'ops@nexgile.com', send: false })
    expect(parseAdminArgs([...args, '--send'])).toMatchObject({ send: true })
  })

  test('a missing or bad option is a usage error', () => {
    const base = { provider: 'Example Mail Ltd', purpose: 'sends email', starts: '2027-01-15', operator: 'ops@nexgile.com' }
    const argv = (o: Record<string, string>) => ['subprocessors', 'notify', ...Object.entries(o).flatMap(([k, v]) => [`--${k}`, v])]
    for (const without of Object.keys(base)) {
      const o: Record<string, string> = { ...base }
      delete o[without]
      expect(() => parseAdminArgs(argv(o))).toThrow()
    }
    expect(() => parseAdminArgs(argv({ ...base, starts: 'next month' }))).toThrow('--starts <YYYY-MM-DD>')
    expect(() => parseAdminArgs(argv({ ...base, provider: 'x'.repeat(201) }))).toThrow('--provider')
    expect(() => parseAdminArgs(argv({ ...base, operator: 'someone' }))).toThrow('--operator must be an email address')
    expect(() => parseAdminArgs(['subprocessors'])).toThrow('subprocessors needs list or notify')
    expect(() => parseAdminArgs(['subprocessors', 'list', 'extra'])).toThrow('takes no arguments')
  })
})
