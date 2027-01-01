/**
 * The first owner of an installation for one customer (CTL-10, src/modules/installation/first-owner.ts) against PostgreSQL: the command
 * `installation first-owner` as an operator runs it, the sign-in of somebody nobody invited, and the organisation that the link makes.
 *
 * Covered: the whole way from an empty installation to its Owner, who then invites the next person; the link works once, one after the other
 * and twice at the same moment; a second run replaces the first link, also at the same moment; a run after the organisation is there, and one
 * while somebody uses the link; another address, an address the company's sign-in has not confirmed, no session, no CSRF token, a wrong body;
 * the 7 days; the hosted product, where the link opens nothing; what stands in the database, the audit log, the output and the logs.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { runAdmin } from '../src/admin/cli.ts'
import { testConfig } from '../src/config.ts'
import { cleanupFirstOwnerLinks } from '../src/modules/installation/first-owner.ts'
import { emailHash } from '../src/modules/orgs/invitation-token.ts'
import { authorize, callback, startSignIn } from './helpers/sign-in.ts'
import { BASE, orgsWorld, uniqueEmail, type OrgsWorld, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)
const OPERATOR = 'installer@nexgile.test'
const DAY = 86_400_000

let w: OrgsWorld
/** The same database as the hosted product would see it. */
let hosted: WorldApp
beforeAll(async () => {
  w = await orgsWorld({ config: { singleOrg: true } })
  hosted = w.app({ config: { singleOrg: false } })
})
afterAll(async () => {
  await w?.close()
})
// each test begins with an installation that has no organisation
beforeEach(async () => {
  await w.t.admin`update organizations set deleted_at = now() where deleted_at is null`
  await w.t.admin`delete from first_owner_links`
})

let n = 0
const aSlug = () => `first-${++n}-${Date.now().toString(36)}`

interface Ran { code: number; out: string[]; err: string[]; link: string | null; token: string }
async function run(args: string[], config: { singleOrg?: boolean } = {}): Promise<Ran> {
  const out: string[] = []
  const err: string[] = []
  const code = await runAdmin(['installation', 'first-owner', ...args], {}, {
    db: w.t.db,
    config: { ...testConfig(), publicUrl: BASE, singleOrg: config.singleOrg ?? true },
    io: { out: (line) => out.push(line), err: (line) => err.push(line) },
    now: () => new Date(w.clock.now),
  })
  const link = out.find((line) => line.startsWith('http')) ?? null
  return { code, out, err, link, token: link?.split('#token=')[1] ?? '' }
}
const options = (email: string, slug = aSlug(), name = 'Acme Works') => ['--name', name, '--slug', slug, '--email', email, '--operator', OPERATOR]
const orgsThere = async () => (await w.t.admin<{ slug: string }[]>`select slug from organizations where deleted_at is null and not personal`).map((o) => o.slug)
const linksThere = async () => (await w.t.admin<{ n: number }[]>`select count(*)::int as n from first_owner_links`)[0]!.n
const refusedSignIn = async (app: WorldApp, email: string) => {
  const started = await startSignIn(BASE, { loginHint: email }, { fetch: app.fetch })
  return (await callback(await authorize(started.authorizeUrl, BASE), started.binding, { fetch: app.fetch })).headers.get('location') ?? ''
}

describe('from an empty installation to its Owner', () => {
  test('the command prints one link; whoever it is for signs in, sees what it is, makes the organisation and invites the next person', async () => {
    const email = uniqueEmail('first')
    const slug = aSlug()
    expect(await refusedSignIn(w, email)).toContain('/sign-in?error=signup_closed')

    const made = await run(options(email, slug))
    expect([made.code, made.out.filter((line) => line.startsWith('http')).length]).toEqual([0, 1])
    expect(made.link).toMatch(new RegExp(`^${BASE}/invite#token=[A-Za-z0-9_-]{43}$`))
    expect(made.out.join('\n')).toContain(email)

    // before the sign-in the page says whose it is, and not for whom
    const sender = await w.call(null, 'POST', '/api/v1/invitations/sender', { token: made.token })
    expect([sender.status, sender.body]).toEqual([200, { orgName: 'Acme Works', inviterName: null, isFirstOwner: true }])

    const person = await w.signIn(email)
    const seen = await w.call(person, 'POST', '/api/v1/invitations/lookup', { token: made.token })
    expect([seen.status, seen.body]).toEqual([200, { orgName: 'Acme Works', inviterName: null, role: 'owner', expiresAt: new Date(w.clock.now + 7 * DAY).toISOString(), emailMatches: true }])

    const taken = await w.call(person, 'POST', '/api/v1/invitations/accept', { token: made.token })
    expect([taken.status, taken.body.role]).toEqual([200, 'owner'])
    const orgId = taken.body.orgId as string
    const me = await w.call(person, 'GET', '/api/v1/me')
    expect(me.body.memberships).toMatchObject([{ orgId, slug, role: 'owner' }])
    expect(me.body.currentOrgId).toBe(orgId)
    expect([await orgsThere(), await linksThere()]).toEqual([[slug], 0])

    // the Owner invites, and the next person gets in: the organisation is a whole one
    const next = uniqueEmail('second')
    const invited = await w.call(person, 'POST', `/api/v1/orgs/${orgId}/invitations`, { email: next, role: 'editor' })
    expect(invited.status).toBe(201)
    const second = await w.signIn(next)
    const joined = await w.call(second, 'POST', '/api/v1/invitations/accept', { token: (invited.body.acceptUrl as string).split('#token=')[1] })
    expect([joined.status, joined.body]).toEqual([200, { orgId, role: 'editor' }])

    // nobody makes a second organisation, and the command makes no second owner
    expect((await w.call(person, 'POST', '/api/v1/orgs', { name: 'Another', slug: aSlug() })).body.error.code).toBe('single_org')
    const again = await run(options(uniqueEmail('late')))
    expect([again.code, again.link, again.out.join(' ')]).toEqual([0, null, `this installation has its organisation already: ${slug}; nothing was changed`])
    expect(await linksThere()).toBe(0)
  })

  test('the audit log has the link and the organisation, with the operator and the person, and the address only as its hash', async () => {
    const email = uniqueEmail('audited')
    const made = await run(options(email))
    const person = await w.signIn(email)
    const { orgId } = (await w.call(person, 'POST', '/api/v1/invitations/accept', { token: made.token })).body
    const rows = await w.t.admin<{ action: string; org_id: string | null; actor_type: string; actor_id: string | null; details: Record<string, unknown> }[]>`
      select action, org_id, actor_type, actor_id, details from audit_events
      where action = 'installation.first_owner_link_made' and details->>'email_sha256' = ${emailHash(email)} or org_id = ${orgId} and action in ('org.created', 'installation.first_owner_joined')
      order by occurred_at, id`
    expect(rows.map((r) => [r.action, r.org_id, r.actor_type])).toEqual([
      ['installation.first_owner_link_made', null, 'operator'],
      ['org.created', orgId, 'user'],
      ['installation.first_owner_joined', orgId, 'user'],
    ])
    expect(rows[0]!.actor_id).toBe(OPERATOR)
    const everything = JSON.stringify(await w.t.admin`select * from audit_events`)
    expect([everything.includes(email), everything.includes(made.token)]).toEqual([false, false])
    // the log of the command, and of the platform
    expect([...made.err, ...w.logs().map((line) => JSON.stringify(line))].filter((line) => line.includes(made.token) || line.includes(email))).toEqual([])
  })

  test('the token is in the database only as its hash', async () => {
    const made = await run(options(uniqueEmail('hashed')))
    const [row] = await w.t.admin<Record<string, unknown>[]>`select * from first_owner_links`
    expect(JSON.stringify(row)).not.toContain(made.token)
    expect(Buffer.from(row!.token_hash as Uint8Array).equals(new Bun.CryptoHasher('sha256').update(made.token).digest())).toBe(true)
  })
})

describe('once', () => {
  test('twice at the same moment, from two copies of the platform: one organisation, and the other gets 404', async () => {
    const email = uniqueEmail('twice')
    const made = await run(options(email))
    const person = await w.signIn(email)
    const other = w.app({ config: { singleOrg: true } })
    const answers = await Promise.all([w, other, w, other].map((app) => app.call(person, 'POST', '/api/v1/invitations/accept', { token: made.token })))
    expect(answers.map((a) => a.status).sort()).toEqual([200, 404, 404, 404])
    expect((await orgsThere()).length).toBe(1)
    expect((await w.call(person, 'GET', '/api/v1/me')).body.memberships).toHaveLength(1)
  })

  test('used once more: 404, signed in or not', async () => {
    const email = uniqueEmail('spent')
    const made = await run(options(email))
    const person = await w.signIn(email)
    expect((await w.call(person, 'POST', '/api/v1/invitations/accept', { token: made.token })).status).toBe(200)
    for (const [who, route] of [[person, 'accept'], [person, 'lookup'], [null, 'sender']] as const) {
      expect((await w.call(who, 'POST', `/api/v1/invitations/${route}`, { token: made.token })).status).toBe(404)
    }
  })

  test('a second run replaces the link: the first one opens nothing, and its address may not sign in any more', async () => {
    const wrong = uniqueEmail('typo')
    const right = uniqueEmail('right')
    const first = await run(options(wrong))
    const second = await run(options(right))
    expect([second.code, second.out.some((line) => line.includes('The link before it stopped working'))]).toEqual([0, true])
    expect(await refusedSignIn(w, wrong)).toContain('signup_closed')
    const person = await w.signIn(right)
    expect((await w.call(person, 'POST', '/api/v1/invitations/accept', { token: first.token })).status).toBe(404)
    expect((await w.call(person, 'POST', '/api/v1/invitations/accept', { token: second.token })).status).toBe(200)
  })

  test('five runs at the same moment leave one link that works', async () => {
    const email = uniqueEmail('many')
    const made = await Promise.all([1, 2, 3, 4, 5].map(() => run(options(email))))
    expect(made.map((m) => m.code)).toEqual([0, 0, 0, 0, 0])
    expect(await linksThere()).toBe(1)
    const person = await w.signIn(email)
    const answers: number[] = []
    for (const m of made) answers.push((await w.call(person, 'POST', '/api/v1/invitations/accept', { token: m.token })).status)
    expect(answers.sort()).toEqual([200, 404, 404, 404, 404])
  })

  test('a run while somebody uses the link never leaves a second way in', async () => {
    for (let round = 0; round < 5; round++) {
      await w.t.admin`update organizations set deleted_at = now() where deleted_at is null`
      const email = uniqueEmail('race')
      const made = await run(options(email))
      const person = await w.signIn(email)
      const [accepted, again] = await Promise.all([w.call(person, 'POST', '/api/v1/invitations/accept', { token: made.token }), run(options(uniqueEmail('second')))])
      // either the organisation was first and there is no new link, or the new link was first and the old one opens nothing
      const state = [accepted.status, again.link !== null, (await orgsThere()).length, await linksThere()]
      expect([[200, false, 1, 0], [404, true, 0, 1]]).toContainEqual(state)
      await w.t.admin`delete from first_owner_links`
    }
  })
})

describe('who may not', () => {
  test('somebody with another address: the page knows, and nothing is made', async () => {
    const made = await run(options(uniqueEmail('intended')))
    // an account from before, as of somebody who was removed
    const other = await hosted.signIn(uniqueEmail('other'))
    expect((await w.call(other, 'POST', '/api/v1/invitations/lookup', { token: made.token })).body.emailMatches).toBe(false)
    const res = await w.call(other, 'POST', '/api/v1/invitations/accept', { token: made.token })
    expect([res.status, res.body.error.code, res.body.error.details.reason]).toEqual([403, 'forbidden', 'email_mismatch'])
    expect(res.text).not.toContain('intended')
    expect([await orgsThere(), await linksThere()]).toEqual([[], 1])
  })

  test('an address that the sign-in has not confirmed: no account at the first sign-in, and no organisation with an older one', async () => {
    const email = uniqueEmail('unproven')
    const person = await hosted.signIn(email)
    await w.t.admin`update users set email_verified = false where id = ${person.userId}`
    const made = await run(options(email))
    const res = await w.call(person, 'POST', '/api/v1/invitations/accept', { token: made.token })
    expect([res.status, res.body.error.details.reason]).toEqual([403, 'email_unverified'])
    expect((await w.call(person, 'POST', '/api/v1/invitations/lookup', { token: made.token })).body.emailMatches).toBe(false)
    expect(await orgsThere()).toEqual([])
  })

  test('without a session 401, without the CSRF token 403, with a wrong body 400, with another token 404', async () => {
    const email = uniqueEmail('doors')
    const made = await run(options(email))
    const person = await w.signIn(email)
    const accept = '/api/v1/invitations/accept'
    expect((await w.call(null, 'POST', accept, { token: made.token })).status).toBe(401)
    expect((await w.call({ cookie: person.cookie, csrfToken: 'nothing' }, 'POST', accept, { token: made.token })).status).toBe(403)
    for (const body of [{}, { token: 7 }, { token: made.token.slice(1) }, { token: made.token, role: 'owner' }]) {
      const res = await w.call(person, 'POST', accept, body)
      expect([res.status, res.body.error.code]).toEqual([400, 'validation_failed'])
    }
    expect((await w.call(person, 'POST', accept, { token: 'A'.repeat(43) })).status).toBe(404)
    expect([await orgsThere(), await linksThere()]).toEqual([[], 1])
  })

  test('the address in other letters is the same address', async () => {
    const email = uniqueEmail('letters')
    const made = await run(options(email.toUpperCase().replace('ACME.TEST', 'acme.test')))
    const person = await w.signIn(email)
    expect((await w.call(person, 'POST', '/api/v1/invitations/accept', { token: made.token })).status).toBe(200)
  })

  test('in the hosted product the command refuses and a link opens nothing', async () => {
    const refused = await run(options(uniqueEmail('hosted')), { singleOrg: false })
    expect([refused.code, refused.link, refused.err.at(-1)]).toEqual([1, null, 'admin: only an installation for one customer has a first owner (PLATFORM_SINGLE_ORG=1); nothing was changed'])
    const email = uniqueEmail('hosted')
    const made = await run(options(email))
    const person = await hosted.signIn(email)
    for (const [who, route] of [[person, 'accept'], [person, 'lookup'], [null, 'sender']] as const) {
      expect((await hosted.call(who, 'POST', `/api/v1/invitations/${route}`, { token: made.token })).status).toBe(404)
    }
  })
})

describe('the time it has', () => {
  test('after 7 days it opens nothing and its address may not sign in; the address is gone with the invitations that ended', async () => {
    const email = uniqueEmail('slow')
    const made = await run(options(email))
    const begun = w.clock.now
    try {
      w.clock.now = begun + 7 * DAY - 1_000
      expect((await w.call(null, 'POST', '/api/v1/invitations/sender', { token: made.token })).status).toBe(200)
      w.clock.now = begun + 7 * DAY
      expect((await w.call(null, 'POST', '/api/v1/invitations/sender', { token: made.token })).status).toBe(404)
      expect(await refusedSignIn(w, email)).toContain('signup_closed')
      expect(await cleanupFirstOwnerLinks(w.t.db, new Date(begun + 7 * DAY - 1))).toBe(0)
      expect(await cleanupFirstOwnerLinks(w.t.db, new Date(begun + 7 * DAY))).toBe(1)
      expect(await linksThere()).toBe(0)
    } finally {
      w.clock.now = begun
    }
  })
})

describe('what the command does not take', () => {
  test.each([
    [['--name', '', '--slug', 'acme', '--email', 'a@acme.test', '--operator', OPERATOR], 2, '--name'],
    [['--slug', 'acme', '--email', 'a@acme.test', '--operator', OPERATOR], 2, '--name'],
    [['--name', 'Acme', '--email', 'a@acme.test', '--operator', OPERATOR], 2, '--slug'],
    [['--name', 'Acme', '--slug', 'acme', '--operator', OPERATOR], 2, '--email'],
    [['--name', 'Acme', '--slug', 'acme', '--email', 'a@acme.test'], 2, '--operator'],
    [['--name', 'Acme', '--slug', 'acme', '--email', 'nobody', '--operator', OPERATOR], 1, '--email must be an email address'],
    [['--name', 'Acme', '--slug', 'Acme Works', '--email', 'a@acme.test', '--operator', OPERATOR], 1, '--slug'],
    [['--name', 'Acme', '--slug', 'api', '--email', 'a@acme.test', '--operator', OPERATOR], 1, '--slug this slug is reserved'],
    [['--name', 'A'.repeat(81), '--slug', 'acme', '--email', 'a@acme.test', '--operator', OPERATOR], 1, '--name'],
  ])('%j', async (args, code, says) => {
    const ran = await run(args)
    expect([ran.code, ran.link, await linksThere()]).toEqual([code, null, 0])
    expect(ran.err.join('\n')).toContain(says)
  })

  test('a slug that a deleted organisation still holds', async () => {
    const email = uniqueEmail('before')
    const slug = aSlug()
    const made = await run(options(email, slug))
    const person = await w.signIn(email)
    await w.call(person, 'POST', '/api/v1/invitations/accept', { token: made.token })
    await w.t.admin`update organizations set deleted_at = now() where slug = ${slug}`
    const again = await run(options(email, slug))
    expect([again.code, again.err.at(-1)]).toEqual([1, `admin: --slug ${slug} still belongs to an organisation that was deleted; choose another one; nothing was changed`])
    expect((await run(options(email))).code).toBe(0)
  })
})
