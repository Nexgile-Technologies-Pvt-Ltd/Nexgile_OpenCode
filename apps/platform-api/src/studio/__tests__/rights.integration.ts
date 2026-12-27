/**
 * STU-1 on PostgreSQL through platform-api: who may do what in Studio (the six rights, for the four roles and for people
 * of another organisation), the second person a release needs, a personal space, and the flag `studio.enabled` in front of
 * every route of Studio. Run by `bun run test:platform studio` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ORG_ROLES, ROUTES, STUDIO_ACTIONS, StudioHome, type OrgRole, type StudioAction } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../audit/sink.ts'
import { AuthzRefusal, decide } from '../../authz/authorize.ts'
import { FlagService } from '../../flags/flags.ts'
import { STUDIO_ROUTE_IDS } from '../../flags/registry.ts'
import { changeFlag, dbFlagSource } from '../../flags/store.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { requireSecondPerson } from '../rights.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'studio')
})
afterAll(async () => {
  await w?.close()
})

const home = (who: Person | null, orgId: string, via: Pick<WorldApp, 'call'> = w) => via.call(who, 'GET', `/api/v1/orgs/${orgId}/studio`)
const principalOf = (who: Person) => ({ kind: 'user', userId: who.userId }) as never

/** The table of the issue: ✓ where the role has the right. */
const TABLE: Record<StudioAction, Record<OrgRole, boolean>> = {
  'studio.project.view': { owner: true, admin: true, editor: true, viewer: true },
  'studio.project.create': { owner: true, admin: true, editor: true, viewer: false },
  'studio.package.edit': { owner: true, admin: true, editor: true, viewer: false },
  'studio.entry.approve': { owner: true, admin: true, editor: false, viewer: false },
  'studio.release.approve': { owner: true, admin: true, editor: false, viewer: false },
  'studio.runtime.manage': { owner: true, admin: true, editor: false, viewer: false },
  'studio.git.manage': { owner: true, admin: true, editor: false, viewer: false },
  'studio.store.approve': { owner: true, admin: true, editor: false, viewer: false },
}

describe('the six rights', () => {
  test('the table names each right once', () => {
    expect(Object.keys(TABLE).sort()).toEqual([...STUDIO_ACTIONS])
  })

  for (const action of STUDIO_ACTIONS) {
    test(`${action}: per role, and 404 for everybody of another organisation`, async () => {
      const answers = await w.t.db.withOrg(c.orgA.id, async (tx) => {
        const out: Record<string, unknown> = {}
        for (const role of ORG_ROLES) {
          out[role] = await decide(tx, principalOf(c.members.A[role]), action, { orgId: c.orgA.id })
          out[`B ${role}`] = await decide(tx, principalOf(c.members.B[role]), action, { orgId: c.orgA.id })
        }
        return out
      })
      for (const role of ORG_ROLES) {
        expect([role, answers[role]]).toEqual([role, TABLE[action][role] ? { allow: true, role } : { allow: false, reason: 'role', status: 403 }] as never)
        expect([role, answers[`B ${role}`]]).toEqual([role, { allow: false, reason: 'not_member', status: 404 }] as never)
      }
    })
  }
})

describe('studio.home.get', () => {
  test('each role reads what it may do; another organisation 404; signed out 401', async () => {
    for (const role of ORG_ROLES) {
      const res = await home(c.members.A[role], c.orgA.id)
      expect([role, res.status]).toEqual([role, 200])
      expect(StudioHome.parse(res.body)).toEqual({ actions: STUDIO_ACTIONS.filter((a) => TABLE[a][role]), releaseApproval: 'possible' })
      expect([role, (await home(c.members.B[role], c.orgA.id)).status]).toEqual([role, 404])
    }
    expect((await home(null, c.orgA.id)).status).toBe(401)
  })

  test('somebody without any organisation, and an organisation that does not exist: 404', async () => {
    const nobody = await w.signIn(uniqueEmail('studio-nobody'))
    expect((await home(nobody, c.orgA.id)).status).toBe(404)
    expect((await home(c.members.A.owner, crypto.randomUUID())).status).toBe(404)
  })

  test('one approver only: an organisation of one, and one with editors and viewers; a second admin makes it possible, and leaving takes it away', async () => {
    const owner = await w.signIn(uniqueEmail('studio-solo'))
    const made = await w.call(owner, 'POST', '/api/v1/orgs', { name: 'Solo', slug: `studio-solo-${Date.now().toString(36)}` })
    const org = made.body.org.id as string
    const approval = async () => (await home(owner, org)).body.releaseApproval
    expect(await approval()).toBe('one_approver')
    const editor = await w.signIn(uniqueEmail('studio-solo-editor'))
    await addMember(w, org, editor, 'editor')
    expect(await approval()).toBe('one_approver')
    const admin = await w.signIn(uniqueEmail('studio-solo-admin'))
    await addMember(w, org, admin, 'admin')
    expect(await approval()).toBe('possible')
    expect((await w.call(admin, 'DELETE', `/api/v1/orgs/${org}/members/${admin.userId}`)).status).toBe(204)
    expect(await approval()).toBe('one_approver')
    expect((await home(admin, org)).status).toBe(404)
  })

  test('a personal space: its owner has every right but the approval of a release, which is refused with the reason', async () => {
    const ada = await w.signIn(uniqueEmail('studio-ada'))
    const space = (await w.call(ada, 'POST', '/api/v1/me/personal-space')).body.org.id as string
    expect((await home(ada, space)).body).toEqual({ actions: STUDIO_ACTIONS.filter((a) => a !== 'studio.release.approve'), releaseApproval: 'personal_space' })
    const refused = await w.t.db.withOrg(space, (tx) => decide(tx, principalOf(ada), 'studio.release.approve', { orgId: space }))
    expect(refused).toEqual({ allow: false, reason: 'personal_space', status: 403 })
  })

  test('an organisation whose short name is `studio`', async () => {
    const owner = await w.signIn(uniqueEmail('studio-slug'))
    const made = await w.call(owner, 'POST', '/api/v1/orgs', { name: 'Studio', slug: 'studio' })
    expect(made.status).toBe(201)
    expect((await home(owner, made.body.org.id)).status).toBe(200)
  })
})

describe('the second person of a release', () => {
  test('who edited the version is refused, also as owner and in another writing of the id; anybody else is not', () => {
    const { owner, admin, editor } = c.members.A
    const editors = [editor.userId, owner.userId.toUpperCase()]
    expect(() => requireSecondPerson(editors, admin.userId)).not.toThrow()
    expect(() => requireSecondPerson([], owner.userId)).not.toThrow()
    let refusal: unknown
    try {
      requireSecondPerson(editors, owner.userId, { version: 'v1' })
    } catch (error) {
      refusal = error
    }
    expect(refusal).toBeInstanceOf(AuthzRefusal)
    expect(refusal).toMatchObject({ action: 'studio.release.approve', reason: 'edited_by_you', code: 'forbidden', details: { reason: 'edited_by_you' }, auditTarget: { version: 'v1' } })
  })
})

describe('the flag studio.enabled', () => {
  test('off by default: every route of Studio answers 403 feature_disabled with the flag; on for one organisation only; off again', async () => {
    const flags = new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: createCapturingLogger({ env: 'test', version: 'test' }).logger })
    await flags.start()
    try {
      const app = w.app({ deps: { flags } })
      const change = async (rules: Parameters<typeof changeFlag>[2]) => {
        await changeFlag(w.t.db, 'studio.enabled', rules, { audit: createAuditSink({ db: w.t.db, env: 'test' }), operator: 'ops@nexgile.test', reason: 'STU-1 integration test' })
        await flags.refresh()
      }
      const refused = async (who: Person, orgId: string) => {
        const res = await home(who, orgId, app)
        expect([res.status, res.body.error]).toEqual([403, expect.objectContaining({ code: 'feature_disabled', details: { flag: 'studio.enabled' } })])
      }
      expect(STUDIO_ROUTE_IDS).toEqual(Object.keys(ROUTES).filter((id) => id.startsWith('studio.')))
      for (const role of ORG_ROLES) await refused(c.members.A[role], c.orgA.id)
      // outside the organisation nothing is said of the flag
      expect((await home(c.members.B.owner, c.orgA.id, app)).status).toBe(404)
      expect((await home(null, c.orgA.id, app)).status).toBe(401)

      await change(() => ({ enabled: true, allowOrgs: [c.orgA.id] }))
      expect((await home(c.members.A.viewer, c.orgA.id, app)).status).toBe(200)
      await refused(c.members.B.owner, c.orgB.id)
      const flagsOf = async (who: Person, orgId: string) => (await app.call(who, 'GET', `/api/v1/orgs/${orgId}/flags`)).body.flags['studio.enabled']
      expect([await flagsOf(c.members.A.viewer, c.orgA.id), await flagsOf(c.members.B.viewer, c.orgB.id)]).toEqual([true, false])

      await change(() => ({ enabled: false, allowOrgs: [c.orgA.id] }))
      await refused(c.members.A.owner, c.orgA.id)
    } finally {
      await flags.stop()
    }
  })

  test('reading the start page leaves nothing in the audit log', async () => {
    await home(c.members.A.owner, c.orgA.id)
    const rows = await w.t.admin`select action from audit_events where org_id = ${c.orgA.id} and action like 'studio.%'`
    expect([...rows]).toEqual([])
  })
})
