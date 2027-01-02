/**
 * An email that never arrives (#2215), on PostgreSQL: whoever invited somebody reads it in the three lists of invitations, and a person whose own address
 * takes no email reads it in the app and can have it tried again. Run by `bun run test:platform not-arrived` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { NotificationList, NotificationPreferences } from '@nexgile/platform-client'
import { uniqueEmail, type Answer, type Person } from '../../../../test/helpers/two-orgs.ts'
import { dbAuthorizer, ResourceGrantRegistry } from '../../../authz/authorize.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { areaWorld, type AreaWorld } from '../../../specs/areas/__tests__/world.ts'
import { EmailPermanentError } from '../provider.ts'
import { MemoryEmailProvider } from '../providers/memory.ts'
import { createEmailSender } from '../sender.ts'
import { addressHash } from '../suppressions.ts'

setDefaultTimeout(60_000)

let s: AreaWorld
const provider = new MemoryEmailProvider()
beforeAll(async () => {
  s = await areaWorld({ config: { rateLimitFactor: 1 } })
}, 120_000)
afterAll(() => s?.w.close(), 60_000)
beforeEach(async () => {
  provider.clear()
  await s.w.t.admin`delete from email_outbox`
  await s.w.t.admin`delete from email_suppressions`
})

/** One run of what sends the emails. */
const send = () => {
  s.w.clock.now += 61_000
  return createEmailSender({
    db: s.w.t.db, provider, authorizer: dbAuthorizer(s.w.t.db, { grants: new ResourceGrantRegistry() }), decryptForOrg: (tx, c, v) => s.w.deps.keys.decryptForOrg(tx, c, v), auditSink: s.w.deps.auditSink,
    log: createCapturingLogger().logger, from: 'n@nexgile.example', replyTo: null, publicUrl: s.w.config.publicUrl, maxPerMinute: 600, now: () => new Date(s.w.clock.now),
  }).run()
}
async function ok(who: Person, method: string, path: string, body?: unknown): Promise<Answer['body']> {
  const answer = await s.w.call(who, method, path, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${answer.text.slice(0, 400)}`)
  return answer.body
}
const comesBack = () => new EmailPermanentError('bounced', '550 5.1.1 no such user')
const inDays = (days: number) => new Date(s.w.clock.now + days * 86_400_000).toISOString().slice(0, 10)

/** The three ways to invite somebody: each makes one, sends its link again, and says what the lists tell of it. */
interface Way {
  name: string
  make(email: string): Promise<string>
  again?(id: string): Promise<unknown>
  /** `notArrived` of it, in every list that shows it. */
  told(id: string): Promise<unknown[]>
}
const of = (list: Array<{ id: string; notArrived?: true }>, id: string) => {
  const one = list.find((i) => i.id === id)
  if (!one) throw new Error(`${id} is not in the list`)
  return one.notArrived
}
const WAYS: Way[] = [
  {
    name: 'a member',
    make: async (email) => (await ok(s.P.owner, 'POST', s.org('/invitations'), { email, role: 'viewer' })).invitation.id,
    again: (id) => ok(s.P.owner, 'POST', s.org(`/invitations/${id}/resend`)),
    told: async (id) => [
      of((await ok(s.P.owner, 'GET', s.org('/invitations?limit=100'))).items, id),
      of((await ok(s.P.owner, 'GET', s.org('/people'))).items.flatMap((p: { invitation: { id: string } | null }) => p.invitation ?? []), id),
    ],
  },
  {
    name: 'a guest of a project',
    make: async (email) => (await ok(s.P.lead, 'POST', s.of('/guests'), { email, role: 'editor', wholeProject: true, endsOn: inDays(60) })).guest.id,
    told: async (id) => [of((await ok(s.P.lead, 'GET', s.of('/guests'))).items, id), of((await ok(s.P.owner, 'GET', s.org('/guests?limit=100'))).items, id)],
  },
  {
    name: 'a colleague with a step of the setup',
    make: async (email) => (await ok(s.P.owner, 'POST', s.org('/setup/handovers'), { step: 'git', email })).handover.id,
    told: async (id) => [of((await ok(s.P.owner, 'GET', s.org('/setup'))).handovers, id)],
  },
]

describe('who invited somebody', () => {
  for (const way of WAYS)
    test(`${way.name}: nothing while the email waits and when it is out, and that it did not arrive when it came back`, async () => {
      const [fine, lost] = [await way.make(uniqueEmail('fine', 'elsewhere.test')), await way.make(uniqueEmail('lost', 'elsewhere.test'))]
      const nothing = (await way.told(fine)).map(() => undefined)
      expect([await way.told(fine), await way.told(lost)]).toEqual([nothing, nothing])
      // the newest is tried last
      await s.w.t.admin`update email_outbox set send_after = send_after + interval '10 minutes' where dedupe_key like ${`%${lost}%`}`
      expect(await send()).toMatchObject({ sent: 1 })
      s.w.clock.now += 600_000
      provider.failWith(comesBack)
      await send()
      expect([await way.told(fine), await way.told(lost)]).toEqual([nothing, nothing.map(() => true)])
    })

  test('a new link counts for itself: on its way it says nothing, and the address to which nothing goes any more says it again', async () => {
    const [member] = WAYS as [Way]
    const email = uniqueEmail('again', 'elsewhere.test')
    const id = await member.make(email)
    provider.failWith(comesBack)
    await send()
    expect(await member.told(id)).toEqual([true, true])
    await member.again!(id)
    expect(await member.told(id)).toEqual([undefined, undefined])
    expect(await send()).toMatchObject({ sent: 0, suppressed: 1 })
    expect(await member.told(id)).toEqual([true, true])
    // the operator takes the address from the list: the next link arrives
    await s.w.t.admin`delete from email_suppressions where address_hash = ${addressHash(email)}`
    await member.again!(id)
    expect(await send()).toMatchObject({ sent: 1 })
    expect(await member.told(id)).toEqual([undefined, undefined])
  })

  test('the fourth link of a day stays here and says so; one that was called off by a newer link does not', async () => {
    const [member] = WAYS as [Way]
    const id = await member.make(uniqueEmail('popular', 'elsewhere.test'))
    for (let i = 0; i < 3; i += 1) {
      await send()
      await member.again!(id)
    }
    expect(await member.told(id)).toEqual([undefined, undefined])
    await send()
    expect(await member.told(id)).toEqual([true, true])
  })
})

describe('whose own address takes no email', () => {
  const settings = async (who: Person) => NotificationPreferences.parse(await ok(who, 'GET', '/api/v1/me/notification-preferences'))
  const bell = async (who: Person) => NotificationList.parse(await ok(who, 'GET', '/api/v1/me/notifications?limit=10'))
  const hold = (who: Person, reason: string) => s.w.t.admin`insert into email_suppressions (address_hash, reason) values (${addressHash(who.email)}, ${reason})`
  const again = (who: Person) => s.w.call(who, 'POST', '/api/v1/me/notification-preferences/email-again')

  test('reads it in the settings and under the bell, they alone, and can have it tried again', async () => {
    const { sue, com } = s.P
    for (const reason of ['bounce', 'complaint']) {
      await hold(sue, reason)
      expect([(await settings(sue)).heldBackAddress, (await bell(sue)).emailIsHeldBack]).toEqual([sue.email, true])
      expect([(await settings(com)).heldBackAddress, (await bell(com)).emailIsHeldBack]).toEqual([undefined, undefined])
      const answer = await again(sue)
      expect([answer.status, NotificationPreferences.parse(answer.body).heldBackAddress]).toEqual([200, undefined])
      expect([(await settings(sue)).heldBackAddress, (await bell(sue)).emailIsHeldBack]).toEqual([undefined, undefined])
    }
    const lifted = await s.w.t.admin`select actor_type, actor_id, details from audit_events where action = 'email.unsuppressed' and target_id = ${Buffer.from(addressHash(sue.email)).toString('hex')} order by occurred_at`
    expect(lifted).toEqual(['bounce', 'complaint'].map((reason) => ({ actor_type: 'user', actor_id: sue.userId, details: { reason, source: 'preferences' } })))
  })

  test('who unsubscribed from all emails did it themselves: nothing is said', async () => {
    await hold(s.P.vic, 'unsubscribed_all')
    expect([(await settings(s.P.vic)).heldBackAddress, (await bell(s.P.vic)).emailIsHeldBack]).toEqual([undefined, undefined])
  })

  test('three times a day is the most, for each person, also when nothing was held back', async () => {
    const { pia, two } = s.P
    const tried = []
    for (let i = 0; i < 4; i += 1) tried.push((await again(pia)).status)
    expect([tried, (await again(two)).status]).toEqual([[200, 200, 200, 429], 200])
    expect(await s.w.t.admin`select 1 from audit_events where action = 'email.unsuppressed' and actor_id = ${pia.userId}`).toHaveLength(0)
  })
})
