/** The licence of the Android tools (MCH-8) against PostgreSQL: who accepts it, what stays of it, and what a runner is told. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { ANDROID_LICENCE, OrgPhones, PHONES_FLAG } from '@nexgile/platform-client'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { MINUTE, startsWorld, type StartsWorld } from '../../cowork/task-starts/__tests__/world.ts'
import { changeFlag } from '../../flags/store.ts'
import { phonesOffer } from '../index.ts'

let s: StartsWorld
beforeAll(async () => {
  s = await startsWorld('mch8')
  await turn(true)
})
afterAll(async () => { await s?.close() })
beforeEach(async () => {
  await s.w.t.admin`delete from org_phone_licences`
  s.w.clock.now += MINUTE
  await fromHere()
})

/** For both organisations. */
async function turn(enabled: boolean): Promise<void> {
  await changeFlag(s.w.t.db, PHONES_FLAG, () => ({ enabled, ...(enabled && { allowOrgs: [s.A, s.B] }) }), { audit: s.w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'MCH-8 test' })
  await s.app.deps.flags.refresh()
}
const at = (orgId = s.A) => `/api/v1/orgs/${orgId}/settings/phones`
const read = async (who: Person | null, orgId = s.A) => {
  const answer = await s.call(who, 'GET', at(orgId))
  if (answer.status === 200) OrgPhones.parse(answer.body)
  return answer
}
const set = (who: Person | null, isAccepted: boolean, more: Record<string, unknown> = {}, orgId = s.A) => s.call(who, 'PUT', at(orgId), { isAccepted, licence: ANDROID_LICENCE.date, ...more })
/** The entries of the audit log since the last `beforeEach`. */
let entries = { accepted: 0, withdrawn: 0 }
const all = async () => ({ accepted: await auditRows(s.w.t.admin, s.A, 'org.phone_licence_accepted'), withdrawn: await auditRows(s.w.t.admin, s.A, 'org.phone_licence_withdrawn') })
const audited = async () => {
  const now = await all()
  return [...now.accepted.slice(entries.accepted), ...now.withdrawn.slice(entries.withdrawn)].map((r) => [r.action, r.actor_id, r.details])
}
const fromHere = async () => {
  const now = await all()
  entries = { accepted: now.accepted.length, withdrawn: now.withdrawn.length }
}

describe('who accepts the licence', () => {
  test('nobody has at first; an admin accepts it once for the organisation, and every member reads who and when', async () => {
    expect((await read(s.P.viewer)).body).toEqual({ accepted: null })
    const when = new Date(s.w.clock.now).toISOString()
    const accepted = await set(s.P.admin, true)
    expect(accepted.status).toBe(200)
    expect(accepted.body.accepted).toMatchObject({ at: when, by: expect.any(String) })
    s.w.clock.now += MINUTE
    expect((await set(s.P.owner, true)).body).toEqual(accepted.body)
    for (const who of [s.P.owner, s.P.editor, s.P.viewer]) expect((await read(who)).body).toEqual(accepted.body)
    expect(await audited()).toEqual([['org.phone_licence_accepted', s.P.admin.userId, { licence: ANDROID_LICENCE.date }]])
  })

  test('an owner takes it back, and then nobody has accepted it', async () => {
    await set(s.P.admin, true)
    await fromHere()
    expect((await set(s.P.owner, false)).body).toEqual({ accepted: null })
    expect((await set(s.P.owner, false)).body).toEqual({ accepted: null })
    expect(await audited()).toEqual([['org.phone_licence_withdrawn', s.P.owner.userId, {}]])
  })

  test('editors and viewers cannot, nobody outside learns that the organisation is there, and nothing changes for another one', async () => {
    for (const who of [s.P.editor, s.P.viewer]) for (const isAccepted of [true, false]) expect((await set(who, isAccepted)).status).toBe(403)
    expect([(await read(s.P.outsider)).status, (await set(s.P.outsider, true)).status]).toEqual([404, 404])
    expect([(await read(null)).status, (await set(null, true)).status]).toEqual([401, 401])
    await set(s.P.owner, true)
    expect((await read(s.P.outsider, s.B)).body).toEqual({ accepted: null })
  })

  test('two who press at once: one accepted it, and there is one entry', async () => {
    const answers = await Promise.all([1, 2, 3, 4].map((n) => set(n % 2 ? s.P.owner : s.P.admin, true)))
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200])
    expect(await audited()).toHaveLength(1)
    expect((await s.w.t.admin`select 1 from org_phone_licences`).length).toBe(1)
  })

  test('only the text that holds now counts: not one from a page that was open too long, and not one of before', async () => {
    const refused = await set(s.P.owner, true, { licence: '2015-01-01' })
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'licence_changed', licence: ANDROID_LICENCE.date }])
    await s.w.t.admin`insert into org_phone_licences (org_id, licence, accepted_by, accepted_at) values (${s.A}, '2015-01-01', ${s.P.owner.userId}, now())`
    expect((await read(s.P.owner)).body).toEqual({ accepted: null })
    expect((await set(s.P.admin, true)).body.accepted.at).toBe(new Date(s.w.clock.now).toISOString())
    for (const sent of [{ isAccepted: 'yes' }, { licence: 'today' }, { licence: undefined }, { more: 1 }]) expect((await set(s.P.owner, true, sent)).status).toBe(400)
  })

  test('it stays when the person who accepted it is gone', async () => {
    await set(s.P.admin, true)
    await s.w.t.admin`update org_phone_licences set accepted_by = null`
    expect((await read(s.P.owner)).body.accepted).toMatchObject({ by: null })
  })
})

describe('what a runner is told', () => {
  const told = (orgId = s.A) => s.w.t.db.withOrg(orgId, phonesOffer(s.app.deps.flags), { name: 'test' })

  test('whether the licence is accepted, of its own organisation, and nothing at all without the switch', async () => {
    expect(await told()).toEqual({ licenceAccepted: false })
    await set(s.P.owner, true)
    expect(await told()).toEqual({ licenceAccepted: true })
    expect(await told(s.B)).toEqual({ licenceAccepted: false })
    await turn(false)
    try {
      expect(await told()).toBeUndefined()
      for (const answer of [await s.call(s.P.owner, 'GET', at()), await set(s.P.owner, false)]) expect([answer.status, answer.body.error.code]).toEqual([403, 'feature_disabled'])
    } finally {
      await turn(true)
    }
    expect(await told()).toEqual({ licenceAccepted: true })
  })
})
