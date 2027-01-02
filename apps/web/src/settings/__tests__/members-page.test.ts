/**
 * WEB-07 step 3: the Members page's rules. Each row's controls per role mirror PLT-04 (admins never to or from owner,
 * no controls on an owner's row for an admin, Leave on your own row, nothing for editors and viewers); Invite checks
 * the email before sending, sends one request however often it is pressed, and holds after a 429; every refusal is
 * worded by its code.
 */
import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { ORG_ROLES, PlatformApiError, type InvitationSummary, type OrgRole } from '@nexgile/platform-client'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer, type RecordedRequest } from '../../shell/__tests__/fake-fetch'
import { canInvite, changedRights, checkInviteEmail, extraRightsFor, InviteForm, inviterName, lastDayFault, matchingMembers, mayEndMembership, mayGiveRights, mayPassOnThings, memberRowControls, membershipDays, membersProblem, removeProblem, sortInvitations } from '../pages/members-model'
import { allMembers } from '../all-members'
import { settingsProblem } from '../settings-errors'

setupI18n()

const ME = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const row = (role: OrgRole, userId = OTHER) => ({ userId, role })

function apiError(status: number, code: string, details?: unknown, extra: { retryAfterSeconds?: number } = {}) {
  return new PlatformApiError({ status, code: code as never, message: `${code} (test)`, requestId: 'req_test_1', details, ...extra })
}

describe('row controls per role', () => {
  test('an owner changes any other row to any role, Owner included, and removes it', () => {
    for (const target of ORG_ROLES) {
      expect(memberRowControls({ role: 'owner' }, ME, row(target))).toEqual({ roleOptions: [...ORG_ROLES], canRemove: true, canLeave: false, self: false })
    }
  })

  test('an admin: no Owner option, and no controls at all on an owner row', () => {
    expect(memberRowControls({ role: 'admin' }, ME, row('owner'))).toEqual({ roleOptions: [], canRemove: false, canLeave: false, self: false })
    for (const target of ['admin', 'editor', 'viewer'] as const) {
      const controls = memberRowControls({ role: 'admin' }, ME, row(target))
      expect(controls.roleOptions).toEqual(['admin', 'editor', 'viewer'])
      expect(controls.roleOptions).not.toContain('owner')
      expect(controls.canRemove).toBe(true)
    }
  })

  test('editors and viewers see no controls on anyone else', () => {
    for (const viewer of ['editor', 'viewer'] as const) {
      for (const target of ORG_ROLES) expect(memberRowControls({ role: viewer }, ME, row(target))).toEqual({ roleOptions: [], canRemove: false, canLeave: false, self: false })
    }
  })

  test('your own row: Leave for every role, never Remove; owners and admins also get the role select', () => {
    for (const role of ORG_ROLES) {
      const controls = memberRowControls({ role }, ME, row(role, ME))
      expect(controls.self).toBe(true)
      expect(controls.canLeave).toBe(true)
      expect(controls.canRemove).toBe(false)
    }
    expect(memberRowControls({ role: 'owner' }, ME, row('owner', ME)).roleOptions).toEqual([...ORG_ROLES])
    expect(memberRowControls({ role: 'admin' }, ME, row('admin', ME)).roleOptions).toEqual(['admin', 'editor', 'viewer'])
    expect(memberRowControls({ role: 'editor' }, ME, row('editor', ME)).roleOptions).toEqual([])
    expect(memberRowControls({ role: 'viewer' }, ME, row('viewer', ME)).roleOptions).toEqual([])
  })

  test('SGN-9: owners and admins pass on what people look after, what an owner looks after only an owner', () => {
    expect(ORG_ROLES.filter(role => mayPassOnThings({ role }))).toEqual(['owner', 'admin'])
    for (const viewer of ORG_ROLES) for (const target of ORG_ROLES) expect(mayPassOnThings({ role: viewer }, row(target))).toBe(viewer === 'owner' || (viewer === 'admin' && target !== 'owner'))
    // the one thing to get wrong when a member is removed with passing on is whom the things go to
    expect(removeProblem(apiError(400, 'validation_failed')).key).toBe('specs.handover.errors.person')
    expect(removeProblem(apiError(409, 'conflict', { reason: 'last_owner' })).key).toBe('web.settings.members.lastOwner')
  })

  test('owners and admins give extra rights, those that the role does not give already', () => {
    expect(ORG_ROLES.filter(role => mayGiveRights({ role }))).toEqual(['owner', 'admin'])
    for (const role of ORG_ROLES) {
      const byRole = role === 'owner' || role === 'admin'
      expect([role, extraRightsFor({ role }, true)]).toEqual([role, byRole ? [] : ['studioApprover', 'auditor']])
      // without Studio there is nothing to approve in it
      expect([role, extraRightsFor({ role }, false)]).toEqual([role, byRole ? [] : ['auditor']])
    }
  })

  test('only what changed is sent', () => {
    expect(changedRights({}, { studioApprover: false, auditor: false })).toBeNull()
    expect(changedRights({ auditor: true }, { studioApprover: false, auditor: true })).toBeNull()
    expect(changedRights({ auditor: true }, { studioApprover: true, auditor: true })).toEqual({ studioApprover: true })
    expect(changedRights({ auditor: true }, { studioApprover: true, auditor: false })).toEqual({ studioApprover: true, auditor: false })
  })

  test('only owners and admins invite', () => {
    expect(ORG_ROLES.filter(role => canInvite({ role }))).toEqual(['owner', 'admin'])
  })
})

describe('SGN-10: a last day', () => {
  const now = Date.UTC(2028, 1, 28, 23, 59)

  test('owners and admins set one, for anybody but an owner', () => {
    const may = (viewer: OrgRole) => ORG_ROLES.filter(role => mayEndMembership({ role: viewer }, { role }))
    for (const viewer of ['owner', 'admin'] as const) expect(may(viewer).toSorted()).toEqual(['admin', 'editor', 'viewer'])
    for (const viewer of ['editor', 'viewer'] as const) expect(may(viewer)).toEqual([])
  })

  test('from today to 366 days on, by the day in UTC', () => {
    expect(membershipDays(now)).toEqual({ min: '2028-02-28', max: '2029-02-28' })
    const faults = ['2028-02-27', '2028-02-28', '2028-02-29', '2029-02-28', '2029-03-01'].map(day => lastDayFault(day, now))
    expect(faults).toEqual(['over', null, null, null, 'tooLate'])
  })

  test('nothing, half a date and a day that no month has are no day', () => {
    for (const day of ['', '2028-02', '2028-2-28', '28.02.2028', '2028-02-30', '2029-02-29', '2028-13-01', '12028-02-28', ' 2028-02-28']) expect([day, lastDayFault(day, now)]).toEqual([day, 'required'])
  })
})

describe('invite email', () => {
  test('empty and blank are required', () => {
    expect(checkInviteEmail('')).toBe('required')
    expect(checkInviteEmail('   ')).toBe('required')
  })

  test.each(['not-an-email', 'a@', '@example.test', 'a b@example.test', 'a@b@example.test', 'bob@example'])('%p is invalid', (email) => {
    expect(checkInviteEmail(email)).toBe('invalid')
  })

  test('a real address passes, spaces around it trimmed', () => {
    expect(checkInviteEmail('new-0a1b2c3d@example.test')).toBeUndefined()
    expect(checkInviteEmail('  bob@example.test ')).toBeUndefined()
  })

  test('an address longer than PLT-13 allows (254) is invalid', () => {
    expect(checkInviteEmail(`${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.test`)).toBe('invalid')
  })
})

describe('refusals worded by code', () => {
  test('last_owner', () => {
    expect(membersProblem(apiError(409, 'conflict', { reason: 'last_owner' }))).toEqual({ key: 'web.settings.members.lastOwner' })
  })

  test('somebody whose account is deleted becomes no owner', () => {
    expect(membersProblem(apiError(409, 'conflict', { reason: 'account_deleted' }))).toEqual({ key: 'web.settings.members.accountIsDeleted' })
  })

  test('already_member goes under the Email field', () => {
    expect(membersProblem(apiError(409, 'conflict', { reason: 'already_member' }))).toEqual({ key: 'web.settings.members.alreadyMember', field: 'email' })
  })

  test('no free seat: the limit, with the link to the usage page', () => {
    expect(membersProblem(apiError(402, 'quota_exceeded', { limit: 'members', max: 5 }))).toEqual({ key: 'web.settings.members.seatsFull', values: { max: 5 }, usageLink: true })
    expect(membersProblem(apiError(402, 'quota_exceeded', { limit: 'members' }))).toEqual({ key: 'web.settings.members.seatsFullNoMax', usageLink: true })
  })

  test("PLT-11's shape of the same refusal: limitKey members.max, the limit as a number", () => {
    expect(membersProblem(apiError(402, 'quota_exceeded', { limitKey: 'members.max', limit: 5, used: 5, resetsAt: null }))).toEqual({ key: 'web.settings.members.seatsFull', values: { max: 5 }, usageLink: true })
    expect(membersProblem(apiError(402, 'quota_exceeded', { limitKey: 'members.max', limit: null, used: 5, resetsAt: null }))).toEqual({ key: 'web.settings.members.seatsFullNoMax', usageLink: true })
    // Another plan limit is not the seats
    expect(membersProblem(apiError(402, 'quota_exceeded', { limitKey: 'workspaces.max', limit: 3, used: 3, resetsAt: null }))).toEqual({ key: 'web.settings.quotaReached', usageLink: true })
  })

  test('a 429 gives the wait in seconds', () => {
    expect(membersProblem(apiError(429, 'rate_limited', { retryAfterSeconds: 1800 }, { retryAfterSeconds: 1800 }))).toEqual({ key: 'web.common.rateLimited', values: { seconds: 1800 }, retryAfterSeconds: 1800 })
  })

  test('the server refusing the email goes under the field', () => {
    expect(membersProblem(apiError(400, 'validation_failed', [{ path: 'body.email', message: 'Invalid email' }]))).toEqual({ key: 'web.settings.members.emailInvalid', field: 'email' })
  })

  test('403 not allowed, 404 gone, network offline, anything else with the request id', () => {
    expect(membersProblem(apiError(403, 'forbidden'))).toMatchObject({ key: 'web.settings.notAllowed', notAllowed: true })
    expect(membersProblem(apiError(404, 'not_found'))).toMatchObject({ key: 'web.settings.gone', gone: true })
    expect(membersProblem(apiError(0, 'network'))).toEqual({ key: 'cloud.common.offline' })
    expect(membersProblem(apiError(500, 'internal'))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } })
  })

  test('a 401 is the session\'s: silent', () => {
    expect(membersProblem(apiError(401, 'unauthenticated')).silent).toBe(true)
    expect(settingsProblem(apiError(401, 'reauth_required')).silent).toBe(true)
  })

  test('the other conflicts of the settings pages', () => {
    expect(settingsProblem(apiError(409, 'conflict', { reason: 'slug_taken' }))).toEqual({ key: 'web.orgs.create.slugTaken' })
    expect(settingsProblem(apiError(409, 'conflict', { reason: 'already_owner' }))).toEqual({ key: 'web.settings.general.alreadyOwner' })
    expect(settingsProblem(apiError(400, 'confirm_mismatch'))).toEqual({ key: 'web.settings.general.confirmMismatch' })
    // A conflict with a reason this page does not know is unexpected, with its request id
    expect(settingsProblem(apiError(409, 'conflict', { reason: 'something_new' }))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } })
  })
})

function inviteClient(handler: (request: RecordedRequest) => Answer | Promise<Answer>) {
  const { fetch, requests } = fakeFetch(handler)
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  client.setCsrfToken('csrf-token-1')
  return { client, requests }
}

const invitation = (overrides: Partial<InvitationSummary> = {}): InvitationSummary => ({
  id: '00000000-0000-4000-8000-0000000001a1',
  email: 'new-0a1b2c3d@example.test',
  role: 'editor',
  invitedBy: ME,
  createdAt: '2026-12-01T09:00:00.000Z',
  expiresAt: '2026-12-08T09:00:00.000Z',
  expired: false,
  ...overrides,
})
const ACCEPT_URL = `http://localhost:5180/invite#token=${'A'.repeat(43)}`

describe('InviteForm', () => {
  test('a bad email sends nothing', async () => {
    const { client, requests } = inviteClient(() => ({ status: 201, body: { invitation: invitation(), acceptUrl: ACCEPT_URL } }))
    const form = new InviteForm({ client, orgId: IDS.acme })
    expect(await form.submit({ email: 'not-an-email', role: 'editor' })).toEqual({ kind: 'invalid', fault: 'invalid' })
    expect(await form.submit({ email: '', role: 'editor' })).toEqual({ kind: 'invalid', fault: 'required' })
    expect(requests).toHaveLength(0)
  })

  test('pressed twice quickly: one request, the second press is busy', async () => {
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const { client, requests } = inviteClient(async () => {
      await held
      return { status: 201, body: { invitation: invitation(), acceptUrl: ACCEPT_URL } }
    })
    const form = new InviteForm({ client, orgId: IDS.acme })
    const first = form.submit({ email: 'new-0a1b2c3d@example.test', role: 'editor' })
    const second = await form.submit({ email: 'new-0a1b2c3d@example.test', role: 'editor' })
    expect(second).toEqual({ kind: 'busy' })
    release()
    const outcome = await first
    expect(outcome).toMatchObject({ kind: 'invited', acceptUrl: ACCEPT_URL })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ method: 'POST', path: `/api/v1/orgs/${IDS.acme}/invitations`, body: { email: 'new-0a1b2c3d@example.test', role: 'editor' } })
    expect(requests[0]!.headers['x-csrf-token']).toBe('csrf-token-1')
  })

  test('an address that gets no more emails is invited all the same, and the dialog is told', async () => {
    const answers = [{ emailed: false }, { emailed: true }, {}]
    const { client } = inviteClient(() => ({ status: 201, body: { invitation: invitation(), acceptUrl: ACCEPT_URL, ...answers.shift() } }))
    const form = new InviteForm({ client, orgId: IDS.acme })
    const invite = () => form.submit({ email: 'new-0a1b2c3d@example.test', role: 'editor' })
    expect(await invite()).toMatchObject({ kind: 'invited', acceptUrl: ACCEPT_URL, emailed: false })
    expect(await invite()).toMatchObject({ kind: 'invited', emailed: true })
    expect(await invite()).toMatchObject({ kind: 'invited', emailed: true }) // an older server does not say
  })

  test('what they see first and no email go along; a spec that is gone belongs under its own field', async () => {
    let gone = false
    const { client, requests } = inviteClient(() => (gone ? errorAnswer(400, 'validation_failed', [{ path: 'body.start.id', message: 'is not there any more' }]) : { status: 201, body: { invitation: invitation(), acceptUrl: ACCEPT_URL, emailed: false } }))
    const form = new InviteForm({ client, orgId: IDS.acme })
    const start = { kind: 'spec', id: '00000000-0000-4000-8000-0000000001b1' } as const
    expect(await form.submit({ email: 'a@example.test', role: 'viewer', start, sendEmail: false })).toMatchObject({ kind: 'invited', emailed: false })
    expect(requests[0]!.body).toEqual({ email: 'a@example.test', role: 'viewer', start, sendEmail: false })
    gone = true
    expect(await form.submit({ email: 'a@example.test', role: 'viewer', start })).toEqual({ kind: 'failed', problem: { key: 'web.settings.invite.startGone', field: 'start' } })
  })

  test('the email is sent trimmed', async () => {
    const { client, requests } = inviteClient(() => ({ status: 201, body: { invitation: invitation(), acceptUrl: ACCEPT_URL } }))
    await new InviteForm({ client, orgId: IDS.acme }).submit({ email: '  new-0a1b2c3d@example.test ', role: 'viewer' })
    expect(requests[0]!.body).toEqual({ email: 'new-0a1b2c3d@example.test', role: 'viewer' })
  })

  test('a 429 holds Invite for Retry-After seconds, then it may send again', async () => {
    let now = 1_000_000
    const { client, requests } = inviteClient(() => errorAnswer(429, 'rate_limited', { retryAfterSeconds: 90 }, { 'Retry-After': '90' }))
    const form = new InviteForm({ client, orgId: IDS.acme, now: () => now })
    const outcome = await form.submit({ email: 'a@example.test', role: 'editor' })
    expect(outcome).toMatchObject({ kind: 'failed', problem: { key: 'web.common.rateLimited', retryAfterSeconds: 90 } })
    expect(form.heldSeconds()).toBe(90)
    expect(await form.submit({ email: 'a@example.test', role: 'editor' })).toEqual({ kind: 'busy' })
    expect(requests).toHaveLength(1)
    now += 90_000
    expect(form.heldSeconds()).toBe(0)
    await form.submit({ email: 'a@example.test', role: 'editor' })
    expect(requests).toHaveLength(2)
  })

  test('already a member: failed, under the Email field; a 401: handled by the session', async () => {
    const conflict = inviteClient(() => errorAnswer(409, 'conflict', { reason: 'already_member' }))
    expect(await new InviteForm({ client: conflict.client, orgId: IDS.acme }).submit({ email: 'editor@acme.test', role: 'editor' })).toEqual({ kind: 'failed', problem: { key: 'web.settings.members.alreadyMember', field: 'email' } })
    const signedOut = inviteClient(() => errorAnswer(401, 'unauthenticated'))
    expect(await new InviteForm({ client: signedOut.client, orgId: IDS.acme }).submit({ email: 'a@example.test', role: 'editor' })).toEqual({ kind: 'handled' })
  })

  test('after a failure the form is free again', async () => {
    let fail = true
    const { client, requests } = inviteClient(() => (fail ? errorAnswer(500, 'internal') : { status: 201, body: { invitation: invitation(), acceptUrl: ACCEPT_URL } }))
    const form = new InviteForm({ client, orgId: IDS.acme })
    expect((await form.submit({ email: 'a@example.test', role: 'editor' })).kind).toBe('failed')
    expect(form.inFlight).toBe(false)
    fail = false
    expect((await form.submit({ email: 'a@example.test', role: 'editor' })).kind).toBe('invited')
    expect(requests).toHaveLength(2)
  })
})

describe('pending invitations', () => {
  const members = [
    { userId: ME, displayName: 'Owner', email: 'owner@acme.test' },
    { userId: OTHER, displayName: null, email: 'admin@acme.test' },
  ]

  test('invited by: the name, else the email, else null (a former member)', () => {
    expect(inviterName(ME, members)).toBe('Owner')
    expect(inviterName(OTHER, members)).toBe('admin@acme.test')
    expect(inviterName('00000000-0000-4000-8000-000000000009', members)).toBeNull()
    expect(inviterName(OTHER, [{ userId: OTHER, displayName: null }])).toBeNull()
  })

  test('open ones first, soonest to expire first; expired ones last', () => {
    const a = invitation({ id: 'a', expiresAt: '2026-12-08T00:00:00.000Z' })
    const b = invitation({ id: 'b', expiresAt: '2026-12-03T00:00:00.000Z' })
    const old = invitation({ id: 'old', expiresAt: '2026-11-20T00:00:00.000Z', expired: true })
    expect(sortInvitations([old, a, b]).map(i => i.id)).toEqual(['b', 'a', 'old'])
  })
})

describe('finding a member', () => {
  const person = (n: number, displayName: string | null, role: OrgRole = 'viewer', email: string | null = null) => ({ userId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, displayName, email, role, joinedAt: '2026-12-24T08:00:00.000Z' })
  const people = [person(1, 'Zoë Ek', 'owner', 'zoe@acme.test'), person(2, 'Élodie Durand', 'admin'), person(3, null, 'viewer', 'nameless@acme.test'), person(4, 'adam 10'), person(5, 'Adam 9')]

  test('by a part of the name or email without case or accents, and by role', () => {
    const found = (search: string, role: OrgRole | '' = '') => matchingMembers(people, search, role).map(m => m.displayName ?? m.email)
    expect(found('')).toHaveLength(5)
    expect(found(' ELOD ')).toEqual(['Élodie Durand'])
    expect(found('zoe')).toEqual(['Zoë Ek'])
    expect(found('acme.test')).toEqual(['Zoë Ek', 'nameless@acme.test'])
    expect(found('', 'viewer')).toEqual(['nameless@acme.test', 'adam 10', 'Adam 9'])
    expect(found('zoe', 'viewer')).toEqual([])
  })

  test('a list to choose a person from holds every page, by name whatever the order they joined in', async () => {
    const pages = [{ items: people.slice(0, 3), nextCursor: 'next' }, { items: people.slice(3), nextCursor: null }]
    const { fetch, requests } = fakeFetch((_request, index) => ({ status: 200, body: pages[index] }))
    const all = await allMembers(IDS.acme, createWebPlatformClient({ onUnauthorized: () => {}, fetch }))
    expect(all.map(m => m.displayName ?? m.email)).toEqual(['Adam 9', 'adam 10', 'Élodie Durand', 'nameless@acme.test', 'Zoë Ek'])
    expect(requests).toHaveLength(2)
  })

  test('in it two of one name are told apart, also from different pages and written in another way, so that nothing is handed over to the wrong one (#2215)', async () => {
    const at = (day: string) => `2026-${day}T10:00:00.000Z`
    const pages = [
      { items: [{ ...person(1, 'Anna Berg', 'admin', 'anna@acme.test'), joinedAt: at('03-03') }, { ...person(2, 'Bo', 'viewer'), joinedAt: at('03-04') }], nextCursor: 'next' },
      { items: [{ ...person(3, 'anna  berg', 'viewer', 'a.berg@acme.test'), joinedAt: at('11-09') }], nextCursor: null },
    ]
    const { fetch } = fakeFetch((_request, index) => ({ status: 200, body: pages[index] }))
    const all = await allMembers(IDS.acme, createWebPlatformClient({ onUnauthorized: () => {}, fetch }))
    const names = all.map(m => m.displayName!)
    expect(names).toEqual(expect.arrayContaining([expect.stringMatching(/^Anna Berg \(Admin, since .*Mar.*\)$/), expect.stringMatching(/^anna  berg \(Viewer, since .*Nov.*\)$/)]))
    expect(new Set(names).size).toBe(3)
    expect(names).toContain('Bo')
    // the address stays what it was: a page that may show it says it beside the name
    expect(all.find(m => m.userId === pages[1]!.items[0]!.userId)?.email).toBe('a.berg@acme.test')
  })
})
