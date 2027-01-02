/**
 * Invitations against PostgreSQL (PLT-04): create (the link with the token after `#`), look up and accept with the
 * verified email, the wrong email, unverified emails, members, expired, revoked, accepted and resent invitations,
 * concurrent accepts, seats, rate limits, the list and the cleanup job. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { cleanupInvitations } from '../src/modules/orgs/store.ts'
import { registerSeatsHook } from '../src/modules/orgs/hooks.ts'
import { LINK_USE_LIMITS } from '../src/modules/identity/one-address.ts'
import { INVITATIONS_PER_ORG_DAY, INVITATIONS_PER_ORG_HOUR, invitationsAllowed } from '../src/modules/orgs/invitation-counts.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
beforeAll(async () => {
  w = await orgsWorld()
})
afterAll(async () => {
  await w?.close()
})

const DAY = 86_400_000
let n = 0
const slug = () => `inv-${++n}-${Date.now().toString(36)}`

async function org(app: WorldApp = w) {
  const owner = await app.signIn(uniqueEmail('owner'))
  const admin = await app.signIn(uniqueEmail('admin'))
  const o = await createOrg(app, owner, `Invite Org ${n}`, slug())
  await addMember(w, o.id, admin, 'admin')
  return { owner, admin, org: o }
}

function tokenOf(acceptUrl: string): string {
  const url = new URL(acceptUrl)
  expect(url.search).toBe('')
  expect(url.pathname).toBe('/invite')
  expect(url.hash.startsWith('#token=')).toBe(true)
  return url.hash.slice('#token='.length)
}

async function invite(app: WorldApp, who: Person, orgId: string, email: string, role = 'editor') {
  const res = await app.call(who, 'POST', `/api/v1/orgs/${orgId}/invitations`, { email, role })
  expect(res.status).toBe(201)
  return { ...res.body, token: tokenOf(res.body.acceptUrl) } as { invitation: { id: string; email: string; role: string; expired: boolean }; acceptUrl: string; token: string }
}

describe('invite and accept', () => {
  test('an admin invites bob as editor; the acceptUrl has the token after #; Bob signs in and accepts; he appears in members as editor', async () => {
    const { admin, owner, org: o } = await org()
    const bobEmail = uniqueEmail('bob', 'example.com')
    const inv = await invite(w, admin, o.id, bobEmail, 'editor')
    expect(inv.acceptUrl).toBe(`http://localhost:8080/invite#token=${inv.token}`)
    expect(inv.invitation).toMatchObject({ email: bobEmail, role: 'editor', expired: false })
    expect(inv.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // Only the token's hash is stored.
    const [row] = await w.t.admin`select encode(token_hash, 'hex') as hash, expires_at - created_at as ttl from invitations where id = ${inv.invitation.id}`
    expect(row.hash).toBe(createHash('sha256').update(inv.token).digest('hex'))
    const [text] = await w.t.admin`select row_to_json(i)::text as t from invitations i where id = ${inv.invitation.id}`
    expect(text.t).not.toContain(inv.token)

    const bob = await w.signIn(bobEmail)
    const lookup = await w.call(bob, 'POST', '/api/v1/invitations/lookup', { token: inv.token })
    expect(lookup.status).toBe(200)
    expect(lookup.body).toMatchObject({ orgName: o.name, role: 'editor', emailMatches: true })
    const accepted = await w.call(bob, 'POST', '/api/v1/invitations/accept', { token: inv.token })
    expect(accepted.status).toBe(200)
    expect(accepted.body).toEqual({ orgId: o.id, role: 'editor' })
    const list = await w.call(bob, 'GET', '/api/v1/orgs')
    expect(list.body.items).toEqual([expect.objectContaining({ id: o.id, role: 'editor' })])
    const members = await w.call(owner, 'GET', `/api/v1/orgs/${o.id}/members`)
    expect(members.body.items).toContainEqual(expect.objectContaining({ userId: bob.userId, role: 'editor', email: bobEmail }))
    // The session's current organisation is the one he joined.
    expect((await w.call(bob, 'GET', '/api/v1/me')).body.currentOrgId).toBe(o.id)
    const [m] = await w.t.admin`select invited_by from memberships where org_id = ${o.id} and user_id = ${bob.userId}`
    expect(m.invited_by).toBe(admin.userId)
    // invitation.created holds the SHA-256 of the email, never the email; invitation.accepted is written too.
    const [created] = await w.t.admin`select details, row_to_json(a)::text as t from audit_events a where action = 'invitation.created' and target_id = ${inv.invitation.id}`
    expect(created.details.email_sha256).toBe(createHash('sha256').update(bobEmail.toLowerCase()).digest('hex'))
    expect(created.t.toLowerCase()).not.toContain(bobEmail.toLowerCase())
    expect(created.t).not.toContain(inv.token)
    expect(await w.t.admin`select 1 from audit_events where action = 'invitation.accepted' and target_id = ${inv.invitation.id} and org_id = ${o.id}`).toHaveLength(1)
    // The same token does not work twice.
    expect((await w.call(bob, 'POST', '/api/v1/invitations/accept', { token: inv.token })).status).toBe(404)
    expect((await w.call(bob, 'POST', '/api/v1/invitations/lookup', { token: inv.token })).status).toBe(404)
  })

  test('Carol (another verified email) cannot accept Bob’s invitation: 403 email_mismatch with the invited address masked; lookup says emailMatches false', async () => {
    const { admin, org: o } = await org()
    const bobEmail = uniqueEmail('bob', 'example.com')
    const inv = await invite(w, admin, o.id, bobEmail)
    const carol = await w.signIn(uniqueEmail('carol', 'example.com'))
    expect((await w.call(carol, 'POST', '/api/v1/invitations/lookup', { token: inv.token })).body.emailMatches).toBe(false)
    const res = await w.call(carol, 'POST', '/api/v1/invitations/accept', { token: inv.token })
    expect(res.status).toBe(403)
    expect(res.body.error).toMatchObject({ code: 'forbidden', details: { reason: 'email_mismatch' } })
    expect(res.body.error.details.invitedEmail).toMatch(/^b\*+@e\*+\.com$/)
    expect(res.text).not.toContain(bobEmail)
    expect(await w.t.admin`select 1 from memberships where org_id = ${o.id} and user_id = ${carol.userId}`).toHaveLength(0)
    const [denied] = await w.t.admin`select org_id, details from audit_events where action = 'authz.denied' and actor_id = ${carol.userId}`
    expect(denied).toMatchObject({ org_id: o.id, details: { action: 'invitation.accept', reason: 'email_mismatch' } })
    // The invitation still works for Bob, in any letter case of his address.
    const bob = await w.signIn(bobEmail.toUpperCase())
    expect((await w.call(bob, 'POST', '/api/v1/invitations/accept', { token: inv.token })).status).toBe(200)
  })

  test('an unverified email answers 403 email_unverified; an existing member 409 already_member; a malformed or unknown token 404 (and a bad body 400)', async () => {
    const { admin, org: o } = await org()
    const email = uniqueEmail('unverified')
    const inv = await invite(w, admin, o.id, email)
    const person = await w.signIn(email)
    await w.t.admin`update users set email_verified = false where id = ${person.userId}`
    const res = await w.call(person, 'POST', '/api/v1/invitations/accept', { token: inv.token })
    expect(res.status).toBe(403)
    expect(res.body.error.details.reason).toBe('email_unverified')
    expect((await w.call(person, 'POST', '/api/v1/invitations/lookup', { token: inv.token })).body.emailMatches).toBe(false)
    await w.t.admin`update users set email_verified = true where id = ${person.userId}`

    // An invitation for someone who joined some other way meanwhile.
    await addMember(w, o.id, person, 'viewer')
    const member = await w.call(person, 'POST', '/api/v1/invitations/accept', { token: inv.token })
    expect(member.status).toBe(409)
    expect(member.body.error.details).toEqual({ reason: 'already_member', orgId: o.id })
    // And inviting a member gives 409 too.
    const again = await w.call(admin, 'POST', `/api/v1/orgs/${o.id}/invitations`, { email: email.toUpperCase(), role: 'viewer' })
    expect(again.status).toBe(409)
    expect(again.body.error.details.reason).toBe('already_member')

    for (const token of ['x'.repeat(43), 'A'.repeat(43)]) {
      expect((await w.call(person, 'POST', '/api/v1/invitations/lookup', { token })).status).toBe(404)
      expect((await w.call(person, 'POST', '/api/v1/invitations/accept', { token })).status).toBe(404)
    }
    for (const body of [{ token: 'short' }, { token: inv.token, extra: true }, {}]) {
      expect((await w.call(person, 'POST', '/api/v1/invitations/accept', body)).status).toBe(400)
    }
    expect((await w.call(null, 'POST', '/api/v1/invitations/lookup', { token: inv.token })).status).toBe(401)
  })

  test('an expired, revoked or accepted invitation gives 404 on lookup and accept; after resend the old token gives 404 and the new one works', async () => {
    const { admin, org: o } = await org()
    // expired
    const expiredEmail = uniqueEmail('late')
    const expired = await invite(w, admin, o.id, expiredEmail)
    w.clock.now += 7 * DAY + 1000
    const late = await w.signIn(expiredEmail)
    expect((await w.call(late, 'POST', '/api/v1/invitations/lookup', { token: expired.token })).status).toBe(404)
    expect((await w.call(late, 'POST', '/api/v1/invitations/accept', { token: expired.token })).status).toBe(404)
    // The list still shows it, flagged; resend gives a new link and the old one keeps failing.
    const admin2 = await w.signIn(admin.email)
    const listed = await w.call(admin2, 'GET', `/api/v1/orgs/${o.id}/invitations`)
    expect(listed.body.items).toContainEqual(expect.objectContaining({ id: expired.invitation.id, expired: true }))
    const resent = await w.call(admin2, 'POST', `/api/v1/orgs/${o.id}/invitations/${expired.invitation.id}/resend`)
    expect(resent.status).toBe(200)
    const fresh = tokenOf(resent.body.acceptUrl)
    expect(fresh).not.toBe(expired.token)
    expect(resent.body.invitation).toMatchObject({ id: expired.invitation.id, expired: false })
    expect((await w.call(late, 'POST', '/api/v1/invitations/accept', { token: expired.token })).status).toBe(404)
    expect((await w.call(late, 'POST', '/api/v1/invitations/accept', { token: fresh })).status).toBe(200)
    expect(await w.t.admin`select 1 from audit_events where action = 'invitation.resent' and target_id = ${expired.invitation.id}`).toHaveLength(1)
    // resend of an open invitation: the old token stops working at once
    const openEmail = uniqueEmail('open')
    const open = await invite(w, admin2, o.id, openEmail)
    const resent2 = await w.call(admin2, 'POST', `/api/v1/orgs/${o.id}/invitations/${open.invitation.id}/resend`)
    const opener = await w.signIn(openEmail)
    expect((await w.call(opener, 'POST', '/api/v1/invitations/lookup', { token: open.token })).status).toBe(404)
    expect((await w.call(opener, 'POST', '/api/v1/invitations/lookup', { token: tokenOf(resent2.body.acceptUrl) })).status).toBe(200)

    // revoked
    const revokedEmail = uniqueEmail('revoked')
    const revoked = await invite(w, admin2, o.id, revokedEmail)
    expect((await w.call(admin2, 'DELETE', `/api/v1/orgs/${o.id}/invitations/${revoked.invitation.id}`)).status).toBe(204)
    expect((await w.call(admin2, 'DELETE', `/api/v1/orgs/${o.id}/invitations/${revoked.invitation.id}`)).status).toBe(404)
    expect((await w.call(admin2, 'POST', `/api/v1/orgs/${o.id}/invitations/${revoked.invitation.id}/resend`)).status).toBe(404)
    const r = await w.signIn(revokedEmail)
    expect((await w.call(r, 'POST', '/api/v1/invitations/lookup', { token: revoked.token })).status).toBe(404)
    expect((await w.call(r, 'POST', '/api/v1/invitations/accept', { token: revoked.token })).status).toBe(404)
    expect(await w.t.admin`select 1 from audit_events where action = 'invitation.revoked' and target_id = ${revoked.invitation.id}`).toHaveLength(1)
    // accepted ones are not listed any more
    const ids = (await w.call(admin2, 'GET', `/api/v1/orgs/${o.id}/invitations`)).body.items.map((i: { id: string }) => i.id)
    expect(ids).not.toContain(expired.invitation.id)
    expect(ids).not.toContain(revoked.invitation.id)
    expect(ids).toContain(open.invitation.id)
  })

  test('a new invitation for the same address replaces the open one (whose token stops working)', async () => {
    const { admin, org: o } = await org()
    const email = uniqueEmail('twice')
    const first = await invite(w, admin, o.id, email, 'viewer')
    const second = await invite(w, admin, o.id, email.toUpperCase(), 'admin')
    const person = await w.signIn(email)
    expect((await w.call(person, 'POST', '/api/v1/invitations/accept', { token: first.token })).status).toBe(404)
    const ok = await w.call(person, 'POST', '/api/v1/invitations/accept', { token: second.token })
    expect(ok.body).toEqual({ orgId: o.id, role: 'admin' })
    const [audit] = await w.t.admin`select details from audit_events where action = 'invitation.created' and target_id = ${second.invitation.id}`
    expect(audit.details.replaced_invitation_id).toBe(first.invitation.id)
  })

  test('two accepts of one invitation at the same moment create one membership; the other answers 404', async () => {
    for (let round = 0; round < 5; round++) {
      const { admin, org: o } = await org()
      const email = uniqueEmail('double')
      const inv = await invite(w, admin, o.id, email)
      const one = await w.signIn(email)
      const two = await w.signIn(email)
      const answers = await Promise.all([one, two, one].map((p) => w.call(p, 'POST', '/api/v1/invitations/accept', { token: inv.token })))
      expect(answers.map((a) => a.status).sort()).toEqual([200, 404, 404])
      expect(await w.t.admin`select 1 from memberships where org_id = ${o.id} and user_id = ${one.userId}`).toHaveLength(1)
      expect(await w.t.admin`select 1 from audit_events where action = 'invitation.accepted' and target_id = ${inv.invitation.id}`).toHaveLength(1)
    }
  })

  test('an organisation is deleted at the same moment: whoever changes an invitation is through first, and none of the two fails', async () => {
    const waiting = async (count: number) => {
      const ends = Date.now() + 10_000
      const now = async () => ((await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }])[0].n
      while ((await now()) < count) {
        if (Date.now() > ends) throw new Error(`nobody waits as the ${count}. one`)
        await Bun.sleep(20)
      }
    }
    const changes = {
      accept: { status: 200, change: ({ bob, token }) => w.call(bob, 'POST', '/api/v1/invitations/accept', { token }) },
      'invite again': { status: 201, change: ({ admin, orgId, email }) => w.call(admin, 'POST', `/api/v1/orgs/${orgId}/invitations`, { email, role: 'viewer' }) },
      resend: { status: 200, change: ({ admin, orgId, id }) => w.call(admin, 'POST', `/api/v1/orgs/${orgId}/invitations/${id}/resend`) },
      revoke: { status: 204, change: ({ admin, orgId, id }) => w.call(admin, 'DELETE', `/api/v1/orgs/${orgId}/invitations/${id}`) },
    } satisfies Record<string, { status: number; change(on: { bob: Person; admin: Person; orgId: string; id: string; email: string; token: string }): Promise<{ status: number }> }>
    for (const [what, { status, change }] of Object.entries(changes)) {
      const { owner, admin, org: o } = await org()
      const email = uniqueEmail('late')
      const { token, invitation: { id } } = await invite(w, admin, o.id, email)
      const bob = await w.signIn(email)
      let answers: Array<Promise<{ status: number }>> = []
      // Both are on their way before one of them can go on
      await w.t.admin.begin(async (tx) => {
        await tx`select 1 from invitations where id = ${id} for update`
        answers = [change({ bob, admin, orgId: o.id, id, email, token })]
        await waiting(1)
        answers.push(w.call(owner, 'DELETE', `/api/v1/orgs/${o.id}`, { confirmSlug: o.slug }))
        await waiting(2)
      })
      expect([what, ...(await Promise.all(answers)).map((answer) => answer.status)]).toEqual([what, status, 202])
      // Afterwards there is nothing to accept any more
      expect((await w.call(await w.signIn(email), 'POST', '/api/v1/invitations/accept', { token })).status).toBe(404)
    }
  }, 60_000)
})

describe('rules and limits', () => {
  test('role owner, a bad role or a bad email answers 400 validation_failed; editors and viewers cannot invite, list, revoke or resend (403)', async () => {
    const { admin, owner, org: o } = await org()
    for (const body of [
      { email: uniqueEmail('x'), role: 'owner' },
      { email: uniqueEmail('x'), role: 'root' },
      { email: 'not-an-email', role: 'viewer' },
      // no mail goes to an address with more than 64 letters before the @: refused with a sentence, and not as an error of ours
      { email: `${'m'.repeat(65)}@acme.test`, role: 'viewer' },
      { email: uniqueEmail('x') },
    ]) {
      const res = await w.call(owner, 'POST', `/api/v1/orgs/${o.id}/invitations`, body)
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('validation_failed')
    }
    const inv = await invite(w, admin, o.id, uniqueEmail('someone'))
    for (const role of ['editor', 'viewer'] as const) {
      const p = await w.signIn(uniqueEmail(role))
      await addMember(w, o.id, p, role)
      expect((await w.call(p, 'POST', `/api/v1/orgs/${o.id}/invitations`, { email: uniqueEmail('y'), role: 'viewer' })).status).toBe(403)
      expect((await w.call(p, 'GET', `/api/v1/orgs/${o.id}/invitations`)).status).toBe(403)
      expect((await w.call(p, 'DELETE', `/api/v1/orgs/${o.id}/invitations/${inv.invitation.id}`)).status).toBe(403)
      expect((await w.call(p, 'POST', `/api/v1/orgs/${o.id}/invitations/${inv.invitation.id}/resend`)).status).toBe(403)
    }
    // An admin may invite admins.
    expect((await w.call(admin, 'POST', `/api/v1/orgs/${o.id}/invitations`, { email: uniqueEmail('adm'), role: 'admin' })).status).toBe(201)
  })

  test('with PLATFORM_DEFAULT_MAX_MEMBERS=2 and two members, a new invitation and an accept answer 402 quota_exceeded (limit members)', async () => {
    const small = w.app({ config: { orgs: { maxOrgsPerUser: 10, defaultMaxMembers: 2 } } })
    const owner = await small.signIn(uniqueEmail('small-owner'))
    const o = await createOrg(small, owner, 'Small', slug())
    // One member: one invitation fits (1 + 1 = 2) and a second does not.
    const email = uniqueEmail('seat')
    const inv = await invite(small, owner, o.id, email)
    const full = await small.call(owner, 'POST', `/api/v1/orgs/${o.id}/invitations`, { email: uniqueEmail('no-seat'), role: 'viewer' })
    expect(full.status).toBe(402)
    expect(full.body.error).toMatchObject({ code: 'quota_exceeded', details: { limit: 'members' } })
    // Replacing the open invitation of the same address needs no new seat.
    const replaced = await invite(small, owner, o.id, email)
    // Meanwhile someone else joins: two members, so the accept has no seat.
    const other = await small.signIn(uniqueEmail('joined'))
    await addMember(w, o.id, other, 'viewer')
    const blocked = await small.call(owner, 'POST', `/api/v1/orgs/${o.id}/invitations`, { email: uniqueEmail('third'), role: 'viewer' })
    expect(blocked.status).toBe(402)
    const person = await small.signIn(email)
    const accept = await small.call(person, 'POST', '/api/v1/invitations/accept', { token: replaced.token })
    expect(accept.status).toBe(402)
    expect(accept.body.error).toMatchObject({ code: 'quota_exceeded', details: { limit: 'members' } })
    expect(await w.t.admin`select 1 from memberships where org_id = ${o.id} and user_id = ${person.userId}`).toHaveLength(0)
    expect(inv.invitation.id).not.toBe(replaced.invitation.id)
  })

  test('an organisation takes 50 invitations an hour, all of one inviter if need be; what somebody else asks for never counts', async () => {
    // Seats are not what this test is about.
    const big = w.app({ config: { orgs: { maxOrgsPerUser: 10, defaultMaxMembers: 1000 } } })
    const { admin, owner, org: o } = await org(big)
    for (let i = 0; i < INVITATIONS_PER_ORG_HOUR; i++) await invite(big, admin, o.id, uniqueEmail(`r${i}`), 'viewer')
    for (const who of [admin, owner]) {
      const limited = await big.call(who, 'POST', `/api/v1/orgs/${o.id}/invitations`, { email: uniqueEmail('r51'), role: 'viewer' })
      expect([limited.status, limited.body.error.code]).toEqual([429, 'rate_limited'])
    }
    // A non-member's attempts never use up an organisation's 50.
    const other = await org(big)
    const outsider = await big.signIn(uniqueEmail('outsider'))
    for (let i = 0; i < 15; i++) expect((await big.call(outsider, 'POST', `/api/v1/orgs/${other.org.id}/invitations`, { email: uniqueEmail('o'), role: 'viewer' })).status).toBe(404)
    for (let i = 0; i < INVITATIONS_PER_ORG_HOUR; i++) await invite(big, other.admin, other.org.id, uniqueEmail(`u${i}`), 'viewer')
  }, 30_000)

  test('an organisation whose plan gives it 300 seats invites as many people on one morning', async () => {
    const strict = w.app({ config: { rateLimitFactor: 1 } })
    // main.ts registers it once a process: the plan's seats instead of the deployment's default
    const removeSeats = registerSeatsHook(strict.deps.usage.seatsHook)
    try {
      const { admin, owner, org: o } = await org(strict)
      await w.t.admin`insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${o.id}, 'default', '{"members.max": 300}', 'system')
        on conflict (org_id) do update set overrides = excluded.overrides`
      const [{ held }] = await w.t.admin`select count(*)::int as held from memberships where org_id = ${o.id}`
      for (let i = 0; i < 300 - held; i++) {
        // one person's 120 calls a minute: the dialog waits for the next minute
        if (i % 110 === 109) w.clock.now += 121_000
        await invite(strict, admin, o.id, uniqueEmail(`m${i}`), 'viewer')
      }
      // the seats end it, not the count of invitations
      const full = await strict.call(owner, 'POST', `/api/v1/orgs/${o.id}/invitations`, { email: uniqueEmail('m-over'), role: 'viewer' })
      expect([full.status, full.body.error.code]).toEqual([402, 'quota_exceeded'])
    } finally {
      removeSeats()
    }
  }, 60_000)

  test('what an organisation may send follows its seats, and never falls under what every one may', () => {
    expect(invitationsAllowed(10, 10)).toEqual({ hour: INVITATIONS_PER_ORG_HOUR, day: INVITATIONS_PER_ORG_DAY })
    expect(invitationsAllowed(20, 10)).toEqual({ hour: INVITATIONS_PER_ORG_HOUR, day: INVITATIONS_PER_ORG_DAY })
    expect(invitationsAllowed(800, 10)).toEqual({ hour: 800, day: 1600 })
    // a default that gives everybody many seats is no plan: anybody can make such an organisation
    expect(invitationsAllowed(1000, 1000)).toEqual({ hour: INVITATIONS_PER_ORG_HOUR, day: INVITATIONS_PER_ORG_DAY })
    expect(invitationsAllowed(null, 10)).toEqual({ hour: 5_000, day: 10_000 })
  })

  test(`OPS-13: an organisation takes ${INVITATIONS_PER_ORG_DAY} invitations a day; the next answers 429 with the rest of the day to wait`, async () => {
    const big = w.app({ config: { orgs: { maxOrgsPerUser: 10, defaultMaxMembers: 1000 } } })
    // Four hours inside one day (the daily window starts at midnight UTC): move on to the next day when this one is
    // nearly over.
    const dayMs = 86_400_000
    if (w.clock.now % dayMs > dayMs - 7 * 3_600_000) w.clock.now += dayMs - (w.clock.now % dayMs) + 60_000
    const { admin, owner, org: o } = await org(big)
    const third = await big.signIn(uniqueEmail('day-admin'))
    await addMember(w, o.id, third, 'admin')
    let sent = 0
    for (let hour = 0; hour < 2; hour++) {
      // 20 + 20 + 10: the organisation's 50 an hour, from three inviters
      for (const [who, count] of [[admin, 20], [owner, 20], [third, 10]] as const) {
        for (let i = 0; i < count; i++) await invite(big, who, o.id, uniqueEmail(`d${hour}-${sent++}`), 'viewer')
      }
      // Two hours on, so the sliding hourly windows hold nothing of the last batch
      w.clock.now += 2 * 3_600_000
    }
    expect(sent).toBe(INVITATIONS_PER_ORG_DAY)
    // New hours, so the organisation's hourly count does not refuse: the day's does
    const refused = await big.call(admin, 'POST', `/api/v1/orgs/${o.id}/invitations`, { email: uniqueEmail('d-101'), role: 'viewer' })
    expect(refused.status).toBe(429)
    expect(refused.body.error.code).toBe('rate_limited')
    expect(refused.body.error.details.retryAfterSeconds).toBeGreaterThan(3600)
    expect(Number(refused.headers.get('retry-after'))).toBe(refused.body.error.details.retryAfterSeconds)
    // Resending counts too; another organisation is not affected
    const [first] = await w.t.admin`select id from invitations where org_id = ${o.id} limit 1`
    expect((await big.call(owner, 'POST', `/api/v1/orgs/${o.id}/invitations/${first.id}/resend`, {})).status).toBe(429)
    const other = await org(big)
    await invite(big, other.admin, other.org.id, uniqueEmail('d-other'), 'viewer')
  }, 60_000)

  test('lookup and accept: 20 per 10 minutes per person', async () => {
    const person = await w.signIn(uniqueEmail('prober'))
    const answers: number[] = []
    for (let i = 0; i < 21; i++) answers.push((await w.call(person, 'POST', '/api/v1/invitations/lookup', { token: 'B'.repeat(43) })).status)
    expect(answers.slice(0, 20).every((s) => s === 404)).toBe(true)
    expect(answers[20]).toBe(429)
  })

  test('lookup and accept: 2,000 per 10 minutes per address, so a whole company follows its links from one network', async () => {
    const answers: number[] = []
    for (let i = 0; i < 60; i++) {
      const person = await w.signIn(uniqueEmail(`ip${i}`))
      answers.push((await w.call(person, 'POST', '/api/v1/invitations/accept', { token: 'C'.repeat(43) }, { 'x-test-ip': '10.99.0.1' })).status)
    }
    expect(answers.every((s) => s === 404)).toBe(true)
    expect(LINK_USE_LIMITS.find((l) => l.key === 'ip')?.limit).toBe(2_000)
  })

  test('invitations.cleanup deletes invitations accepted, revoked or expired more than 30 days ago, and keeps the rest', async () => {
    const { admin, org: o } = await org()
    const keep = await invite(w, admin, o.id, uniqueEmail('keep'))
    const old = await invite(w, admin, o.id, uniqueEmail('old'))
    await w.t.admin`update invitations set expires_at = now() - interval '31 days' where id = ${old.invitation.id}`
    const revoked = await invite(w, admin, o.id, uniqueEmail('rev'))
    await w.t.admin`update invitations set revoked_at = now() - interval '31 days' where id = ${revoked.invitation.id}`
    const recent = await invite(w, admin, o.id, uniqueEmail('recent'))
    await w.t.admin`update invitations set revoked_at = now() - interval '29 days' where id = ${recent.invitation.id}`
    const deleted = await cleanupInvitations(w.t.db, Date.now())
    expect(deleted).toBeGreaterThanOrEqual(2)
    const left = (await w.t.admin`select id from invitations where org_id = ${o.id}`).map((r: { id: string }) => r.id)
    expect(left.sort()).toEqual([keep.invitation.id, recent.invitation.id].sort())
  })
})
