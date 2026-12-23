/**
 * SGN-2.2, for the people who invite: the one sentence of what somebody will see and until when, the days an access can
 * have, the list of a document's or project's guests with what can be done with each entry, the sentence of each
 * refusal, and the rules the Admins write.
 */
import { describe, expect, test } from 'bun:test'
import { GUEST_LIMITS, GUEST_ROLES, GuestEntry, PlatformApiError, type GuestGrant, type PlatformErrorCode } from '@nexgile/platform-client'
import { parseDomains, settingsChanged } from '../../../settings/pages/guests-model'
import { en, render, textOf } from '../../__tests__/fixtures'
import { GuestList } from '../GuestList'
import { BLOCKED_KEYS, endDays, endFault, grantsFor, grantTitle, guestName, guestsProblem, isInvitation, willSee, type InviteWhat } from '../model'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-23T10:00:00.000Z'
const NOW = Date.parse(AT)

const grant = (n: number, extra: Partial<GuestGrant> = {}): GuestGrant => ({
  id: id(n), projectId: id(80), projectName: 'Next', spec: null, document: { id: id(3), title: 'Requirements', kind: 'requirements', specTitle: 'Billing' }, questions: null, role: 'approver', endsOn: '2027-03-23', over: false, ...extra,
})
const entry = (n: number, extra: Partial<GuestEntry> = {}): GuestEntry =>
  GuestEntry.parse({ id: id(n), state: 'active', userId: id(70 + n), name: 'Gina Customer', email: 'gina@client.test', domain: 'client.test', invitedBy: { userId: id(60), name: 'Lena Lead' }, since: AT, invitationExpiresAt: null, lastSeenAt: null, endedAt: null, end: null, grants: [grant(40 + n)], ...extra })

const list = (items: GuestEntry[], busy = false) =>
  render(<GuestList items={items} label="Guests" busy={busy} onRole={() => undefined} onEndsOn={() => undefined} onEndGrant={() => undefined} onResend={() => undefined} onRevoke={() => undefined} />)

describe('what the dialog says', () => {
  test('one sentence for every role and scope: what they will see, until which day, and what they can do', () => {
    const scopes: InviteWhat[] = [{ kind: 'document', title: 'Requirements' }, { kind: 'documents', count: 1, specTitle: 'Billing' }, { kind: 'documents', count: 3, specTitle: 'Billing' }, { kind: 'spec', title: 'Billing' }]
    const said = GUEST_ROLES.flatMap(role => scopes.map(what => willSee(en, role, what, 'March 23, 2027')))
    expect(new Set(said).size).toBe(said.length)
    for (const sentence of said) {
      expect(sentence).toContain('March 23, 2027')
      expect(sentence).toMatch(/Requirements|Billing/)
      expect(sentence).not.toMatch(/\{\{|web\.|specs\./)
      expect(sentence.match(/[.!?](?=\s|$)/g)).toHaveLength(1)
    }
  })

  test('the days: today at the earliest, 90 days as given, a year from now at the latest, counted as the server does (UTC)', () => {
    expect(endDays(NOW)).toEqual({ min: '2026-12-23', usual: '2027-03-23', max: '2027-12-24' })
    const faults = ['', '2026-12-22', '2026-12-23', '2027-12-24', '2027-12-25', '2027-02-30', 'tomorrow', '20270-01-01'].map(day => endFault(day, NOW))
    expect(faults).toEqual(['required', 'over', undefined, undefined, 'tooLate', 'required', 'required', 'required'])
    // a minute before midnight in UTC it is still that day
    expect(endDays(Date.parse('2026-12-31T23:59:59.999Z')).min).toBe('2026-12-31')
  })
})

describe('the list', () => {
  test('a guest: name, address, mail domain, who invited them, and each access with its role, its day and End', () => {
    const html = list([entry(1, { lastSeenAt: AT, grants: [grant(41), grant(42, { document: null, spec: { id: id(90), title: 'Billing' }, role: 'viewer' })] })])
    const text = textOf(html)
    for (const words of ['Gina Customer', 'gina@client.test', 'client.test', 'Lena Lead', 'Billing: Requirements', en('specs.guests.grant.spec', { title: 'Billing' })]) expect(text).toContain(words)
    expect([...html.matchAll(/data-guest-grant-role="(\w+)"/g)].map(m => m[1])).toEqual(['approver', 'viewer'])
    expect(html.match(/data-guest-grant-end="/g)).toHaveLength(2)
    expect(html).toContain('type="date"')
    // each control says whose access it is about
    expect(html).toContain(`aria-label="${en('specs.guests.grant.roleOf', { name: 'Gina Customer', title: 'Billing: Requirements' })}"`)
    expect(html).not.toContain('data-guest-resend')
  })

  test('an invitation nobody accepted is sent again or withdrawn, and its access is only read', () => {
    const html = list([entry(2, { state: 'invited', userId: null, name: null, invitationExpiresAt: '2026-12-30T10:00:00.000Z' }), entry(3, { state: 'invitation_over', userId: null, name: null })])
    expect(html.match(/data-guest-resend="/g)).toHaveLength(2)
    expect(html.match(/data-guest-revoke="/g)).toHaveLength(2)
    expect(html).not.toContain('data-guest-grant-role')
    expect(textOf(html)).toContain(en('specs.guests.state.invited'))
    expect(textOf(html)).toContain(en('specs.guests.state.invitationOver'))
  })

  test('while a change is on its way nothing else can be pressed; an access whose day is over keeps End and its day, not its role; names are text', () => {
    const html = list([entry(4, { name: '<b>Bo</b>', grants: [grant(44, { over: true })] })], true)
    expect(html.match(/<(?:button|input|select)[^>]*>/g)!.every(tag => tag.includes('disabled=""'))).toBe(true)
    expect(html).not.toContain('<b>')
    expect(list([entry(4, { grants: [grant(44, { over: true })] })])).toMatch(/<select disabled=""/)
  })

  test("at a document, only the accesses that open it: to it, or to its whole specification", () => {
    const guest = entry(5, { grants: [grant(51), grant(52, { document: { id: id(4), title: 'Design', kind: 'design', specTitle: 'Billing' } }), grant(53, { document: null, spec: { id: id(90), title: 'Billing' } }), grant(54, { document: null, spec: { id: id(91), title: 'Orders' } })] })
    expect(grantsFor(guest, { documentId: id(3), specId: id(90) }).grants.map(g => g.id)).toEqual([id(51), id(53)])
    // a document of the project itself belongs to no specification
    expect(grantsFor(guest, { documentId: id(4), specId: null }).grants.map(g => g.id)).toEqual([id(52)])
  })

  test('what somebody is called, what an access is to, and what is still an invitation', () => {
    expect([guestName({ name: null, email: 'a@client.test', domain: 'client.test' }), guestName({ name: null, email: null, domain: 'client.test' })]).toEqual(['a@client.test', 'client.test'])
    expect(grantTitle(en, { spec: null, document: { id: id(3), title: 'Product', kind: 'product', specTitle: null }, questions: null })).toBe('Product')
    expect(grantTitle(en, { spec: null, document: null, questions: { setId: id(9), title: 'Dispatch' } })).toBe('Questions: Dispatch')
    expect((['invited', 'invitation_over', 'active', 'ended'] as const).map(state => isInvitation({ state }))).toEqual([true, true, false, false])
  })
})

test('each refusal has a sentence of its own, under the field it is about', () => {
  const problem = (status: number, code: PlatformErrorCode, details: Record<string, unknown> = {}) => guestsProblem(new PlatformApiError({ status, code, message: 'no', details }))
  expect(problem(403, 'guest_not_allowed', { reason: 'domain', domains: ['partner.test'] })).toMatchObject({ key: 'specs.guests.errors.domain', at: 'email' })
  for (const reason of ['off', 'sso', 'personal_space']) expect(problem(403, 'guest_not_allowed', { reason }).key).toBe(BLOCKED_KEYS[reason]!)
  expect(problem(409, 'conflict', { reason: 'already_member' })).toMatchObject({ key: 'specs.guests.errors.alreadyMember', at: 'email' })
  expect(problem(409, 'conflict', { reason: 'access_over' }).key).toBe('specs.guests.errors.accessOver')
  expect(problem(409, 'limit_reached')).toMatchObject({ key: 'specs.guests.errors.limitPerDocument', values: { max: GUEST_LIMITS.perTarget } })
  expect(problem(402, 'quota_exceeded').key).toBe('specs.guests.errors.limitOfPlan')
  for (const key of [...Object.values(BLOCKED_KEYS), 'specs.guests.errors.domain', 'specs.guests.errors.alreadyMember', 'specs.guests.errors.accessOver', 'specs.guests.errors.limitPerDocument', 'specs.guests.errors.limitOfPlan', 'specs.guests.errors.notAllowed']) expect(en(key)).not.toBe(key)
  expect(guestsProblem(new TypeError('network')).key).not.toBe('')
})

describe("the Admins' rules", () => {
  test('mail domains, one to a line or between commas; an address, a wildcard or a word is none', () => {
    expect(parseDomains(' Partner.test\n@agency.test, partner.TEST ;sub.client.test\n\n')).toEqual({ domains: ['partner.test', 'agency.test', 'sub.client.test'], wrong: null })
    expect(parseDomains('')).toEqual({ domains: [], wrong: null })
    for (const wrong of ['partner', '*.partner.test', 'lena@partner.test', 'https://partner.test', '-x.test']) expect(parseDomains(`ok.test ${wrong}`)).toEqual({ domains: ['ok.test'], wrong })
  })

  test('Save is there only for a change; the order of the domains is none', () => {
    const saved = { enabled: true, allowedDomains: ['a.test', 'b.test'], allowWithSso: false }
    expect(settingsChanged(saved, { ...saved, allowedDomains: ['b.test', 'a.test'] })).toBe(false)
    for (const next of [{ enabled: false }, { allowWithSso: true }, { allowedDomains: ['a.test'] }, { allowedDomains: ['a.test', 'c.test'] }]) expect(settingsChanged(saved, { ...saved, ...next })).toBe(true)
  })
})
