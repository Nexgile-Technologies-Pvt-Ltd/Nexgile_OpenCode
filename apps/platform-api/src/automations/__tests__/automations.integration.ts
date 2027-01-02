/**
 * SAG-04 M1 on PostgreSQL through platform-api's routes: create, read, edit, delete, turn on and off, Run now, Take
 * over, Pause all and Resume; who may do what (Viewer, Commenter, Editor, the risky settings of Admins, no role, signed
 * out); the checks of a create or an edit and their statuses; the run-as rules; the skip reasons of a run; the kill
 * switch; the audit rows (no URL, prompt, body or secret name); the notices; and the privacy pieces (OPS-07's deletion
 * step, the organisation export). The triggers (M2) and the actions that run (M3) have their own tests.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The world's clock does not move by itself: tests move it where a change must get a new `updatedAt`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import type { ExportPartContext } from '../../privacy/export-job.ts'
import { stepsFor } from '../../privacy/deletion-job.ts'
import type { SpecsRole } from '../../specs/authz.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, removeMember, type SpecsContext } from '../../specs/store.ts'
import { startAutomationAccessPauses } from '../access.ts'
import { automationsOrgPart, automationsPersonLeft, AUTOMATIONS_DELETION_STEP, registerAutomationDeletionStep } from '../privacy.ts'
import { automationsEnvOf } from '../routes.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'editor2' | 'commenter' | 'viewer' | 'stranger' | 'outsider' | 'leaver' | 'mover', Person>
let keys = 0

// ---- helpers ----

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const tick = () => {
  w.clock.now += 1000
}
const errorOf = (a: Answer) => [a.status, a.body?.error?.code]

/** A private project of A with the people of this file in their roles. */
async function project(): Promise<{ id: string; key: string }> {
  const key = `AU${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Automations ${key}`, key, description: 'SAG-04', visibility: 'private' })
      const roles: Array<[keyof typeof P, SpecsRole]> = [
        ['editor', 'editor'],
        ['editor2', 'editor'],
        ['leaver', 'editor'],
        ['mover', 'editor'],
        ['commenter', 'commenter'],
        ['viewer', 'viewer'],
      ]
      for (const [k, role] of roles) await putMember(tx, sctx, actor, p.id, P[k].userId, role)
      return p.id
    },
    { userId: P.owner.userId },
  )
  return { id, key }
}

const SCHEDULE = { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' }
const WEBHOOK = { type: 'webhook', url: 'https://hooks.example.test/secret-path?token=abc', headers: { Authorization: { secretRef: 'HOOK_SECRET_NAME' }, 'X-Team': 'specs' }, bodyTemplate: '{"spec":"{{event.projectId}}","note":"BODY-TEMPLATE-TEXT"}' }
/** A job on the project's own steering document: a schedule names no spec. */
const JOB = { type: 'agent_job', kind: 'refine', target: 'steering-tech', instruction: 'INSTRUCTION-TEXT tighten the criteria' }
const TASK = { type: 'cloud_task', prompt: 'PROMPT-TEXT tidy the backlog' }

const body = (over: Record<string, unknown> = {}) => ({ name: 'Morning refine', trigger: SCHEDULE, action: JOB, ...over })
const createAs = (who: Person, projectId: string, over: Record<string, unknown> = {}, headers?: Record<string, string>) => call(who, 'POST', `${org()}/spec-projects/${projectId}/automations`, body(over), headers)
const getA = (who: Person | null, id: string) => call(who, 'GET', `${org()}/automations/${id}`)
const patchA = (who: Person, id: string, b: Record<string, unknown>) => call(who, 'PATCH', `${org()}/automations/${id}`, b)
const post = (who: Person | null, id: string, verb: string, headers?: Record<string, string>) => call(who, 'POST', `${org()}/automations/${id}/${verb}`, undefined, headers)
const runNow = (who: Person, id: string, headers?: Record<string, string>) => post(who, id, 'run-now', headers)

/** Creates an automation as `who` and answers its view (201 expected). */
async function made(who: Person, projectId: string, over: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const a = await createAs(who, projectId, over)
  if (a.status !== 201) throw new Error(`create answered ${a.status} ${a.text}`)
  return a.body.automation
}

const notices = async (userId: string, type: string) =>
  (await w.t.admin`select payload, dedupe_key as "dedupeKey" from notifications where user_id = ${userId} and type = ${type} order by created_at`) as Array<{ payload: Record<string, unknown>; dedupeKey: string }>

const rowOf = async (id: string) =>
  ((await w.t.admin`select run_as_user_id, pending_run_as_user_id, paused_reason, failure_streak, enabled, next_run_at, restrictions, accepted_restrictions from automations where id = ${id}`) as Array<Record<string, any>>)[0]

async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs, enabled: _enabled, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return { ...rest, enabled: true, ...(deny.length > 0 ? { denyOrgs: deny } : {}) }
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `SAG-04 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

/** No audit row of A's automations holds a URL, a prompt, an instruction, a body template or a secret name. */
async function auditHoldsNoContent(): Promise<void> {
  const rows = (await w.t.admin`select details from audit_events where org_id = ${A} and action like 'automations.%'`) as Array<{ details: unknown }>
  const text = JSON.stringify(rows)
  for (const s of ['hooks.example.test', 'secret-path', 'HOOK_SECRET_NAME', 'BODY-TEMPLATE-TEXT', 'INSTRUCTION-TEXT', 'PROMPT-TEXT', 'token=abc']) expect(text).not.toContain(s)
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'auto')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const k of ['editor2', 'commenter', 'stranger', 'leaver', 'mover'] as const) {
    P[k] = await w.signIn(uniqueEmail(`auto-${k}`))
    await addMember(w, A, P[k], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})

afterAll(async () => {
  await w?.close()
})

// ---- create, read, edit, delete ----

describe('create and read', () => {
  test('an Editor creates an agent job automation: it runs as them, is on, has its next time and an audit row without its text', async () => {
    const p = await project()
    const a = await createAs(P.editor, p.id)
    expect(a.status).toBe(201)
    const auto = a.body.automation
    expect(auto).toMatchObject({
      projectId: p.id,
      name: 'Morning refine',
      enabled: true,
      state: 'active',
      pausedReason: null,
      action: JOB,
      runAs: { userId: P.editor.userId },
      pendingRunAs: null,
      lastRun: null,
      createdBy: { userId: P.editor.userId },
    })
    expect(auto.trigger).toEqual(SCHEDULE)
    expect(auto.restrictions).toEqual(auto.acceptedRestrictions)
    expect(auto.restrictions).toMatchObject({ maxCostUsdPerRun: 1, maxRunsPerDay: 24, cloudTaskPermissionMode: 'safe' })
    // the next weekday 09:00 in Kolkata, after now
    expect(new Date(auto.nextRunAt).getTime()).toBeGreaterThan(w.clock.now)
    expect(new Date(auto.nextRunAt).getUTCMinutes()).toBe(30)
    expect(a.body.orgPause).toBeNull()

    const list = await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/automations`)
    expect(list.status).toBe(200)
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([auto.id])
    expect([list.body.canManage, list.body.canSetRisky]).toEqual([false, false])
    expect((await call(P.editor, 'GET', `${org()}/spec-projects/${p.id}/automations`)).body).toMatchObject({ canManage: true, canSetRisky: false })
    expect((await call(P.admin, 'GET', `${org()}/spec-projects/${p.id}/automations`)).body).toMatchObject({ canManage: true, canSetRisky: true })
    expect((await getA(P.commenter, auto.id)).body.automation.id).toBe(auto.id)

    const created = (await auditRows(w.t.admin, A, 'automations.created')).filter((r) => r.target_id === auto.id)
    expect(created.map((r) => [r.actor_type, r.actor_id, r.target_type, r.details])).toEqual([
      ['user', P.editor.userId, 'automation', { project_id: p.id, trigger: 'schedule', action: 'agent_job', run_as_user_id: P.editor.userId, enabled: true }],
    ])
    await auditHoldsNoContent()
  })

  test('who may: Viewer and Commenter may not create (403); no role on the project, another organisation: 404; signed out: 401', async () => {
    const p = await project()
    expect(errorOf(await createAs(P.viewer, p.id))).toEqual([403, 'forbidden'])
    expect(errorOf(await createAs(P.commenter, p.id))).toEqual([403, 'forbidden'])
    expect(errorOf(await createAs(P.stranger, p.id))).toEqual([404, 'not_found'])
    const auto = await made(P.editor, p.id)
    expect(errorOf(await getA(P.stranger, auto.id))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.stranger, 'GET', `${org()}/spec-projects/${p.id}/automations`))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.outsider, 'GET', `${org(B)}/automations/${auto.id}`))).toEqual([404, 'not_found'])
    expect(errorOf(await getA(null, auto.id))).toEqual([401, 'unauthenticated'])
    expect(errorOf(await patchA(P.viewer, auto.id, { name: 'Viewer' }))).toEqual([403, 'forbidden'])
    expect(errorOf(await runNow(P.commenter, auto.id))).toEqual([403, 'forbidden'])
    expect(errorOf(await call(P.viewer, 'DELETE', `${org()}/automations/${auto.id}`))).toEqual([403, 'forbidden'])
    // an id A does not have
    expect(errorOf(await getA(P.editor, Bun.randomUUIDv7()))).toEqual([404, 'not_found'])
  })

  test('the checks: 400 with the field for a schedule, a time, a repository, a spec, the cost and the run-as member; 422 invalid_action', async () => {
    const p = await project()
    const field = async (over: Record<string, unknown>) => {
      const a = await createAs(P.admin, p.id, over)
      return [a.status, a.body.error?.code, JSON.stringify(a.body.error?.details ?? null)]
    }
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ trigger: { type: 'schedule', cron: '0 0 9 * * 1-5', timezone: 'UTC' } }, 'trigger.cron'],
      [{ trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Mars/Olympus' } }, 'trigger.timezone'],
      [{ trigger: { type: 'schedule', cron: '0 0 30 2 *', timezone: 'UTC' } }, 'trigger.cron'],
      [{ trigger: { type: 'schedule', cron: '61 * * * *', timezone: 'UTC' } }, 'trigger.cron'],
      [{ trigger: { type: 'once', runAt: new Date(w.clock.now - 60_000).toISOString() } }, 'trigger.runAt'],
      [{ trigger: { type: 'code_push', repositoryId: Bun.randomUUIDv7() } }, 'trigger.repositoryId'],
      [{ trigger: { type: 'work_item_created', specId: Bun.randomUUIDv7() } }, 'trigger.specId'],
      [{ trigger: { type: 'feedback_created', themeId: Bun.randomUUIDv7() } }, 'trigger.themeId'],
      [{ action: { ...JOB, specId: Bun.randomUUIDv7() } }, 'action.specId'],
      [{ action: { ...JOB, documentId: Bun.randomUUIDv7() } }, 'action.documentId'],
      [{ restrictions: { maxCostUsdPerRun: 1.5 } }, 'restrictions.maxCostUsdPerRun'],
      [{ runAsUserId: P.stranger.userId }, 'runAsUserId'],
      [{ name: 'n'.repeat(121) }, 'name'],
      [{ restrictions: { webhookAllowedHosts: Array.from({ length: 21 }, (_, i) => `h${i}.example.test`) } }, 'restrictions.webhookAllowedHosts'],
      [{ action: { ...WEBHOOK, bodyTemplate: 'x'.repeat(16 * 1024 + 1) } }, 'action.bodyTemplate'],
      // a webhook whose host is not in the list could only be refused in each of its runs
      [{ action: WEBHOOK }, 'restrictions.webhookAllowedHosts'],
      [{ action: WEBHOOK, restrictions: { webhookAllowedHosts: ['example.test', 'other.example.test'] } }, 'restrictions.webhookAllowedHosts'],
      // #1123: an address no run may ever call, the machine's own and the cloud's metadata among them
      ...['169.254.169.254', '127.0.0.1', '10.1.2.3'].map((host) => [{ action: { ...WEBHOOK, url: `https://${host}/hook` }, restrictions: { webhookAllowedHosts: [host] } }, 'action.url'] as [Record<string, unknown>, string]),
    ]
    for (const [over, path] of cases) {
      const [status, code, details] = await field(over)
      expect({ path, status, code }).toEqual({ path, status: 400, code: 'validation_failed' })
      expect(details).toContain(path)
    }
    // which limit stands in the way, for the form to say it (#2524)
    const most = async (over: Record<string, unknown>) => (await createAs(P.admin, p.id, { ...over, restrictions: { maxCostUsdPerRun: 1_000 } })).body.error.details
    expect(await most({})).toEqual([expect.objectContaining({ path: 'body.restrictions.maxCostUsdPerRun', max: 1, of: 'agent_job' })])
    const draft = await createAs(P.admin, p.id, { action: { type: 'agent_job', kind: 'draft' } })
    expect([...errorOf(draft), draft.body.error.details]).toEqual([422, 'invalid_action', { path: 'body.action.kind', kind: 'draft' }])
    const unknown = await createAs(P.admin, p.id, { action: { type: 'agent_job', kind: 'make_coffee' } })
    expect(errorOf(unknown)).toEqual([422, 'invalid_action'])
    // the kinds SAG-08 marks automatable
    for (const kind of ['analyze_requirements', 'check_against_code']) expect((await createAs(P.admin, p.id, { trigger: { type: 'document_edited' }, action: { type: 'agent_job', kind } })).status).toBe(201)
    // nothing refused was stored
    expect(((await w.t.admin`select count(*)::int as n from automations where project_id = ${p.id}`) as Array<{ n: number }>)[0]!.n).toBe(2)
  })

  test('the risky settings need the project Admin or Owner (403 risky_setting); an Editor may keep them while editing the rest', async () => {
    const p = await project()
    const risky = await createAs(P.editor, p.id, { action: WEBHOOK, restrictions: { webhookAllowedHosts: ['hooks.example.test'] } })
    expect([...errorOf(risky), risky.body.error.details]).toEqual([403, 'forbidden', { reason: 'risky_setting', settings: ['webhook_action'] }])
    const all = await createAs(P.editor, p.id, { action: TASK, restrictions: { cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true, mayChangeWorkItemStatus: true, allowedSourceSlugs: ['github'] } })
    expect(all.body.error.details.settings).toEqual(['cloudTaskPermissionMode', 'mayOpenPullRequests', 'mayChangeWorkItemStatus', 'allowedSourceSlugs'])
    // Explore and Ask are not risky
    expect((await createAs(P.editor, p.id, { action: TASK, restrictions: { cloudTaskPermissionMode: 'ask' } })).status).toBe(201)

    // the organisation's admin acts as the project's admin; the project owner too
    const hook = await made(P.admin, p.id, { name: 'Webhook', action: WEBHOOK, restrictions: { webhookAllowedHosts: ['hooks.example.test'] } })
    expect(hook.action).toEqual({ ...WEBHOOK, method: 'POST' })
    for (const change of [{ action: { ...WEBHOOK, url: 'https://elsewhere.example.test/a' } }, { restrictions: { webhookAllowedHosts: [] } }]) {
      const refused = await patchA(P.admin, hook.id, change)
      expect([refused.status, refused.body.error.details[0].path]).toEqual([400, 'body.restrictions.webhookAllowedHosts'])
    }
    expect((await createAs(P.owner, p.id, { action: TASK, restrictions: { mayOpenPullRequests: true } })).status).toBe(201)

    // an Editor renames it, changes its trigger and narrows its hosts: fine
    tick()
    const renamed = await patchA(P.editor, hook.id, { name: 'Webhook renamed', trigger: { type: 'schedule', cron: '0 10 * * *', timezone: 'UTC' } })
    expect([renamed.status, renamed.body.automation.name]).toEqual([200, 'Webhook renamed'])
    // but not its URL, a new host, or turning a risky permission on
    expect((await patchA(P.editor, hook.id, { action: { ...WEBHOOK, url: 'https://hooks.example.test/other' } })).body.error.details).toEqual({ reason: 'risky_setting', settings: ['webhook_action'] })
    expect((await patchA(P.editor, hook.id, { restrictions: { webhookAllowedHosts: ['hooks.example.test', 'other.example.test'] } })).body.error.details.settings).toEqual(['webhook_action'])
    expect((await patchA(P.editor, hook.id, { restrictions: { webhookAllowedHosts: ['hooks.example.test'], mayOpenPullRequests: true } })).body.error.details.settings).toEqual(['mayOpenPullRequests'])
    const after = await getA(P.editor, hook.id)
    expect([after.body.automation.action.url, after.body.automation.restrictions.mayOpenPullRequests]).toEqual([WEBHOOK.url, false])
    await auditHoldsNoContent()
  })

  test('the 101st automation of a project: 422 limit_reached (AUTOMATION_PROJECT_MAX, here 3); another project is not counted', async () => {
    const app = w.app({ config: { automations: { disabled: false, orgRunsPerHour: 120, projectMax: 3 } } })
    const p = await project()
    const answers: number[] = []
    for (let i = 0; i < 3; i++) answers.push((await app.call(P.editor2, 'POST', `${org()}/spec-projects/${p.id}/automations`, body({ name: `n${i}` }))).status)
    expect(answers).toEqual([201, 201, 201])
    const fourth = await app.call(P.editor2, 'POST', `${org()}/spec-projects/${p.id}/automations`, body({ name: 'n3' }))
    expect([...errorOf(fourth), fourth.body.error.details]).toEqual([422, 'limit_reached', { limit: 'automations_per_project', max: 3 }])
    const other = await project()
    expect((await app.call(P.editor2, 'POST', `${org()}/spec-projects/${other.id}/automations`, body())).status).toBe(201)
  })

  test('the same Idempotency-Key makes one automation', async () => {
    const p = await project()
    const headers = { 'idempotency-key': `auto-create-${Date.now()}` }
    const first = await createAs(P.editor2, p.id, {}, headers)
    const again = await createAs(P.editor2, p.id, {}, headers)
    expect([first.status, again.status]).toEqual([201, 201])
    expect(again.body.automation.id).toBe(first.body.automation.id)
    expect(((await w.t.admin`select count(*)::int as n from automations where project_id = ${p.id}`) as Array<{ n: number }>)[0]!.n).toBe(1)
  })

  test('edit: changed field names only in the audit row; nothing changed, nothing written; a stale expectedUpdatedAt is 409', async () => {
    const p = await project()
    const auto = await made(P.editor, p.id)
    tick()
    const same = await patchA(P.editor, auto.id, { name: auto.name, trigger: auto.trigger })
    expect([same.status, same.body.automation.updatedAt]).toEqual([200, auto.updatedAt])
    const changed = await patchA(P.editor2, auto.id, { name: 'Evening refine', action: { ...JOB, instruction: 'INSTRUCTION-TEXT shorter' }, expectedUpdatedAt: auto.updatedAt })
    expect(changed.status).toBe(200)
    expect(changed.body.automation.updatedAt).not.toBe(auto.updatedAt)
    const stale = await patchA(P.editor, auto.id, { name: 'Lost update', expectedUpdatedAt: auto.updatedAt })
    expect([...errorOf(stale), stale.body.error.details]).toEqual([409, 'version_conflict', { updatedAt: changed.body.automation.updatedAt }])
    expect((await getA(P.editor, auto.id)).body.automation.name).toBe('Evening refine')
    const updated = (await auditRows(w.t.admin, A, 'automations.updated')).filter((r) => r.target_id === auto.id)
    expect(updated.map((r) => [r.actor_id, r.details])).toEqual([[P.editor2.userId, { project_id: p.id, fields: ['name', 'action'], awaiting_take_over: false }]])
    // a once trigger moves the next time to it
    const at = new Date(w.clock.now + 3_600_000).toISOString()
    const once = await patchA(P.editor, auto.id, { trigger: { type: 'once', runAt: at } })
    expect(once.body.automation.nextRunAt).toBe(at)
    await auditHoldsNoContent()
  })

  test('turn off and on, delete: audited once each; a deleted automation is 404', async () => {
    const p = await project()
    const auto = await made(P.editor, p.id)
    tick()
    const off = await post(P.editor, auto.id, 'disable')
    expect([off.status, off.body.automation.enabled, off.body.automation.state, off.body.automation.nextRunAt]).toEqual([200, false, 'disabled', null])
    expect((await post(P.editor, auto.id, 'disable')).status).toBe(200)
    tick()
    const on = await post(P.editor, auto.id, 'enable')
    expect([on.status, on.body.automation.state]).toEqual([200, 'active'])
    expect(on.body.automation.nextRunAt).not.toBeNull()
    expect((await auditRows(w.t.admin, A, 'automations.disabled')).filter((r) => r.target_id === auto.id)).toHaveLength(1)
    expect((await auditRows(w.t.admin, A, 'automations.enabled')).filter((r) => r.target_id === auto.id).map((r) => r.details)).toEqual([{ project_id: p.id, was_paused: null }])
    const del = await call(P.editor2, 'DELETE', `${org()}/automations/${auto.id}`)
    expect([del.status, del.body]).toEqual([200, { deleted: true }])
    expect(errorOf(await getA(P.editor, auto.id))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.editor2, 'DELETE', `${org()}/automations/${auto.id}`))).toEqual([404, 'not_found'])
    expect((await auditRows(w.t.admin, A, 'automations.deleted')).filter((r) => r.target_id === auto.id).map((r) => [r.actor_id, r.details])).toEqual([[P.editor2.userId, { project_id: p.id }]])
  })
})

// ---- run-as ----

describe('run-as and Take over', () => {
  test('naming another member asks them; runs use the creator until they press Take over; only they may press it', async () => {
    const p = await project()
    const auto = await made(P.editor, p.id, { runAsUserId: P.editor2.userId })
    expect([auto.runAs.userId, auto.pendingRunAs.userId]).toEqual([P.editor.userId, P.editor2.userId])
    const asked = await notices(P.editor2.userId, 'automations.run_as_requested')
    expect(asked.map((n) => n.payload)).toContainEqual(expect.objectContaining({ automationId: auto.id, projectKey: p.key, requestedBy: P.editor.userId, reason: 'new_person' }))

    const before = await runNow(P.editor, auto.id)
    expect([before.status, before.body.run.status, before.body.run.effectivePermissions.runAsUserId]).toEqual([202, 'queued', P.editor.userId])

    expect([...errorOf(await post(P.editor, auto.id, 'run-as/accept'))]).toEqual([403, 'forbidden'])
    expect(errorOf(await post(P.viewer, auto.id, 'run-as/accept'))).toEqual([403, 'forbidden'])
    tick()
    const took = await post(P.editor2, auto.id, 'run-as/accept')
    expect([took.status, took.body.automation.runAs.userId, took.body.automation.pendingRunAs]).toEqual([200, P.editor2.userId, null])
    // once more, when the answer was lost: it is theirs, and nothing changes or is noted a second time
    tick()
    const again = await post(P.editor2, auto.id, 'run-as/accept')
    expect([again.status, again.body.automation.updatedAt]).toEqual([200, took.body.automation.updatedAt])
    expect(errorOf(await post(P.editor, auto.id, 'run-as/accept'))).toEqual([403, 'forbidden'])
    const after = await runNow(P.editor, auto.id)
    expect(after.body.run.effectivePermissions.runAsUserId).toBe(P.editor2.userId)
    expect((await auditRows(w.t.admin, A, 'automations.run_as_accepted')).filter((r) => r.target_id === auto.id).map((r) => [r.actor_id, r.details])).toEqual([
      [P.editor2.userId, { project_id: p.id, previous_user_id: P.editor.userId }],
    ])
    expect((await auditRows(w.t.admin, A, 'automations.run_as_requested')).filter((r) => r.target_id === auto.id).map((r) => r.details)).toEqual([
      { project_id: p.id, requested_user_id: P.editor2.userId, reason: 'new_person' },
    ])
  })

  test('who takes it over agrees to what they read: changed since, it is refused, and nothing of it runs with their rights', async () => {
    const p = await project()
    const auto = await made(P.editor, p.id, { action: TASK, runAsUserId: P.editor2.userId })
    const seen = auto.updatedAt
    const accept = (body?: unknown) => call(P.editor2, 'POST', `${org()}/automations/${auto.id}/run-as/accept`, body)
    tick()
    const wider = await patchA(P.admin, auto.id, { restrictions: { mayOpenPullRequests: true, maxRunsPerDay: 5 } })
    expect(wider.status).toBe(200)
    expect(errorOf(await accept({ seen }))).toEqual([409, 'version_conflict'])
    expect((await call(P.editor2, 'GET', `${org()}/automations/${auto.id}`)).body.automation).toMatchObject({ runAs: { userId: P.editor.userId }, pendingRunAs: { userId: P.editor2.userId } })
    expect((await accept({ seen: 'yesterday' })).status).toBe(400)
    const took = await accept({ seen: wider.body.automation.updatedAt })
    expect([took.status, took.body.automation.runAs.userId, took.body.automation.acceptedRestrictions.mayOpenPullRequests]).toEqual([200, P.editor2.userId, true])
  })

  test('naming yourself takes it over at once; naming the run-as person again withdraws a request', async () => {
    const p = await project()
    const auto = await made(P.editor, p.id)
    tick()
    const mine = await patchA(P.editor2, auto.id, { runAsUserId: P.editor2.userId })
    expect([mine.body.automation.runAs.userId, mine.body.automation.pendingRunAs]).toEqual([P.editor2.userId, null])
    tick()
    const ask = await patchA(P.editor2, auto.id, { runAsUserId: P.editor.userId })
    expect(ask.body.automation.pendingRunAs.userId).toBe(P.editor.userId)
    tick()
    const withdraw = await patchA(P.editor2, auto.id, { runAsUserId: P.editor2.userId })
    expect([withdraw.body.automation.runAs.userId, withdraw.body.automation.pendingRunAs]).toEqual([P.editor2.userId, null])
    expect(errorOf(await post(P.editor, auto.id, 'run-as/accept'))).toEqual([403, 'forbidden'])
  })

  test("an Admin widening an Editor's automation: runs keep what the Editor agreed to until they press Take over again", async () => {
    const p = await project()
    const auto = await made(P.editor, p.id, { action: TASK })
    tick()
    const wide = await patchA(P.admin, auto.id, { restrictions: { mayOpenPullRequests: true, maxRunsPerDay: 5 } })
    expect(wide.status).toBe(200)
    expect(wide.body.automation).toMatchObject({ runAs: { userId: P.editor.userId }, pendingRunAs: { userId: P.editor.userId } })
    expect(wide.body.automation.restrictions).toMatchObject({ mayOpenPullRequests: true, maxRunsPerDay: 5 })
    expect(wide.body.automation.acceptedRestrictions).toMatchObject({ mayOpenPullRequests: false, maxRunsPerDay: 5 })
    expect((await notices(P.editor.userId, 'automations.run_as_requested')).map((n) => n.payload)).toContainEqual(expect.objectContaining({ automationId: auto.id, reason: 'wider_restrictions' }))
    const run = await runNow(P.editor, auto.id)
    expect(run.body.run.effectivePermissions).toMatchObject({ runAsUserId: P.editor.userId, mayOpenPullRequests: false })
    tick()
    const agreed = await post(P.editor, auto.id, 'run-as/accept')
    expect([agreed.body.automation.pendingRunAs, agreed.body.automation.acceptedRestrictions.mayOpenPullRequests]).toEqual([null, true])
    expect((await runNow(P.editor, auto.id)).body.run.effectivePermissions.mayOpenPullRequests).toBe(true)
    expect((await auditRows(w.t.admin, A, 'automations.updated')).filter((r) => r.target_id === auto.id).map((r) => r.details)).toEqual([
      { project_id: p.id, fields: ['restrictions'], awaiting_take_over: true },
    ])
  })

  test('the run-as person loses the project: the next run is skipped, the automation pauses run_as_no_access and tells people; Take over ends it', async () => {
    const p = await project()
    const auto = await made(P.mover, p.id, { action: TASK })
    await w.t.db.withOrg(A, (tx) => removeMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, P.mover.userId), { userId: P.owner.userId })
    const run = await runNow(P.editor, auto.id)
    expect([run.status, run.body.run.status, run.body.run.skippedReason]).toEqual([202, 'skipped', 'run_as_no_access'])
    const view = (await getA(P.editor, auto.id)).body.automation
    expect([view.state, view.pausedReason, view.nextRunAt, view.lastRun.skippedReason]).toEqual(['paused', 'run_as_no_access', null, 'run_as_no_access'])
    const told = await notices(P.owner.userId, 'automations.paused')
    expect(told.map((n) => n.payload)).toContainEqual({ automationId: auto.id, projectId: p.id, projectKey: p.key, automationName: auto.name, reason: 'run_as_no_access' })
    // a paused automation's runs are skipped; turning it on again is refused while the person has no access
    expect((await runNow(P.editor, auto.id)).body.run.skippedReason).toBe('automation_paused')
    const on = await post(P.editor, auto.id, 'enable')
    expect([...errorOf(on), on.body.error.details]).toEqual([409, 'conflict', { reason: 'run_as_no_access' }])
    tick()
    const taken = await patchA(P.editor, auto.id, { runAsUserId: P.editor.userId })
    expect([taken.body.automation.state, taken.body.automation.pausedReason, taken.body.automation.runAs.userId]).toEqual(['active', null, P.editor.userId])
    expect((await runNow(P.editor, auto.id)).body.run.status).toBe('queued')
    const finished = (await auditRows(w.t.admin, A, 'automations.run_finished')).filter((r) => r.details.automationId === auto.id)
    expect(finished.map((r) => [r.actor_type, r.details.status, r.details.skippedReason])).toEqual([
      ['system', 'skipped', 'run_as_no_access'],
      ['system', 'skipped', 'automation_paused'],
    ])
  })

  test('the run-as person is removed from the organisation: the automation pauses then, people are told, and Turn on waits for a take-over', async () => {
    const stop = startAutomationAccessPauses({ db: w.t.db, logger: w.deps.logger, env: () => automationsEnvOf(w.deps) })
    try {
      const p = await project()
      const gone = await w.signIn(uniqueEmail('auto-gone'))
      await addMember(w, A, gone, 'editor')
      await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, gone.userId, 'editor'), { userId: P.owner.userId })
      const auto = await made(gone, p.id, { action: TASK })
      const other = await made(P.editor, p.id, { action: TASK })
      expect((await call(P.owner, 'DELETE', `${org()}/members/${gone.userId}`)).status).toBe(204)
      // no run happened: the removal paused it
      const view = (await getA(P.editor, auto.id)).body.automation
      expect([view.state, view.pausedReason, view.nextRunAt, view.lastRun]).toEqual(['paused', 'run_as_no_access', null, null])
      expect((await getA(P.editor, other.id)).body.automation.state).toBe('active')
      // the project's owner is told; the person who left is not (notices go to members only)
      expect((await notices(P.owner.userId, 'automations.paused')).map((n) => n.payload)).toContainEqual({ automationId: auto.id, projectId: p.id, projectKey: p.key, automationName: auto.name, reason: 'run_as_no_access' })
      expect(await notices(gone.userId, 'automations.paused')).toEqual([])
      const on = await post(P.editor, auto.id, 'enable')
      expect([...errorOf(on), on.body.error.details]).toEqual([409, 'conflict', { reason: 'run_as_no_access' }])
      tick()
      const taken = await patchA(P.editor, auto.id, { runAsUserId: P.editor.userId })
      expect([taken.body.automation.state, taken.body.automation.runAs.userId]).toEqual(['active', P.editor.userId])
    } finally {
      stop()
    }
  })
})

// ---- runs ----

describe('Run now and the skip reasons', () => {
  test('Run now: a queued run with its permissions, listed newest first and readable; the same Idempotency-Key starts one run', async () => {
    const p = await project()
    const auto = await made(P.editor, p.id)
    const headers = { 'idempotency-key': `auto-run-${Date.now()}` }
    const first = await runNow(P.editor, auto.id, headers)
    const again = await runNow(P.editor, auto.id, headers)
    expect([first.status, again.status, again.body.run.id]).toEqual([202, 202, first.body.run.id])
    expect(first.body.run).toMatchObject({
      automationId: auto.id,
      status: 'queued',
      skippedReason: null,
      triggerSummary: { type: 'manual' },
      chainDepth: 0,
      requestedBy: { userId: P.editor.userId },
      effectivePermissions: { runAsUserId: P.editor.userId, projectRole: 'editor', mayRunAgentJob: true, maxCostUsd: 1 },
    })
    tick()
    const second = (await runNow(P.editor2, auto.id)).body.run
    const runs = await call(P.viewer, 'GET', `${org()}/automations/${auto.id}/runs`)
    expect([runs.status, runs.body.items.map((r: { id: string }) => r.id), runs.body.nextCursor]).toEqual([200, [second.id, first.body.run.id], null])
    const page = await call(P.viewer, 'GET', `${org()}/automations/${auto.id}/runs?limit=1`)
    expect(page.body.items.map((r: { id: string }) => r.id)).toEqual([second.id])
    const rest = await call(P.viewer, 'GET', `${org()}/automations/${auto.id}/runs?limit=1&cursor=${encodeURIComponent(page.body.nextCursor)}`)
    expect(rest.body.items.map((r: { id: string }) => r.id)).toEqual([first.body.run.id])
    expect((await call(P.viewer, 'GET', `${org()}/automations/${auto.id}/runs?status=skipped`)).body.items).toEqual([])
    const one = await call(P.commenter, 'GET', `${org()}/automation-runs/${second.id}`)
    expect([one.status, one.body.run.id, one.body.automation.id]).toEqual([200, second.id, auto.id])
    expect(errorOf(await call(P.stranger, 'GET', `${org()}/automation-runs/${second.id}`))).toEqual([404, 'not_found'])
    expect((await getA(P.editor, auto.id)).body.automation.lastRun).toMatchObject({ id: second.id, status: 'queued' })
    const requested = (await auditRows(w.t.admin, A, 'automations.run_requested')).filter((r) => r.details.automation_id === auto.id)
    expect(requested.map((r) => [r.target_type, r.details.status])).toEqual([
      ['automation_run', 'queued'],
      ['automation_run', 'queued'],
    ])
  })

  test('Run now and a change do not wait for a job that only names the automation, as the job of its last run does while it starts', async () => {
    const p = await project()
    const a = await made(P.editor, p.id)
    await w.t.admin.begin(async (tx) => {
      await tx`select 1 from automations where id = ${a.id} for key share`
      for (const answer of [runNow(P.editor, a.id), patchA(P.editor, a.id, { name: 'Morning refine, again' })]) {
        expect(await answeredOrWaiting(w, answer)).toBe('answered')
        expect((await answer).status).toBeLessThan(300)
      }
    })
  })

  test('Run now works on an automation that is off, not on a paused one; the daily limit counts this UTC day', async () => {
    const p = await project()
    const auto = await made(P.editor2, p.id, { enabled: false, restrictions: { maxRunsPerDay: 2 } })
    expect(auto.nextRunAt).toBeNull()
    const runs = [await runNow(P.editor2, auto.id), await runNow(P.editor2, auto.id), await runNow(P.editor2, auto.id)]
    expect(runs.map((r) => [r.body.run.status, r.body.run.skippedReason])).toEqual([
      ['queued', null],
      ['queued', null],
      ['skipped', 'daily_limit'],
    ])
    // a skipped run is not counted: a fourth is still daily_limit, not more
    expect((await runNow(P.editor2, auto.id)).body.run.skippedReason).toBe('daily_limit')
  })

  test("a run-as person who may not do the action: skipped not_permitted; five in a row pause it failing; turning it on resets", async () => {
    const p = await project()
    // an Editor asks the project's Commenter to run a cloud task (a Commenter may not start one)
    const auto = await made(P.editor, p.id, { action: TASK, runAsUserId: P.commenter.userId })
    tick()
    expect((await post(P.commenter, auto.id, 'run-as/accept')).status).toBe(200)
    const reasons: Array<string | null> = []
    for (let i = 0; i < 6; i++) reasons.push((await runNow(P.editor, auto.id)).body.run.skippedReason)
    expect(reasons).toEqual(['not_permitted', 'not_permitted', 'not_permitted', 'not_permitted', 'not_permitted', 'automation_paused'])
    const row = await rowOf(auto.id)
    expect([row!.paused_reason, row!.failure_streak]).toEqual(['failing', 5])
    expect((await notices(P.commenter.userId, 'automations.paused')).map((n) => n.payload.reason)).toContain('failing')
    tick()
    const on = await post(P.editor, auto.id, 'enable')
    expect([on.status, on.body.automation.state]).toEqual([200, 'active'])
    expect((await rowOf(auto.id))!.failure_streak).toBe(0)
    expect((await auditRows(w.t.admin, A, 'automations.enabled')).filter((r) => r.target_id === auto.id).map((r) => r.details)).toEqual([{ project_id: p.id, was_paused: 'failing' }])
  })

  test("the organisation's runs of the hour (AUTOMATION_ORG_RUNS_PER_HOUR, here 2): the next is skipped org_hourly_limit", async () => {
    const before = ((await w.t.admin`select count(*)::int as n from automation_runs where org_id = ${A} and status <> 'skipped' and created_at > ${new Date(w.clock.now - 3_600_000)}`) as Array<{ n: number }>)[0]!.n
    const app: WorldApp = w.app({ config: { automations: { disabled: false, orgRunsPerHour: before + 2, projectMax: 100 } } })
    const p = await project()
    const auto = await made(P.leaver, p.id)
    const statuses: Array<string | null> = []
    for (let i = 0; i < 3; i++) statuses.push((await app.call(P.leaver, 'POST', `${org()}/automations/${auto.id}/run-now`)).body.run.skippedReason)
    expect(statuses).toEqual([null, null, 'org_hourly_limit'])
  })
})

// ---- the organisation's pause and the kill switch ----

describe('Pause all and the kill switch', () => {
  test('owners and admins pause every automation: runs still going are canceled, new runs skipped; Resume undoes it; members see it', async () => {
    const p = await project()
    const auto = await made(P.editor, p.id)
    const queued = (await runNow(P.editor, auto.id)).body.run
    const state = await call(P.viewer, 'GET', `${org()}/automations-pause`)
    expect([state.status, state.body]).toEqual([200, { orgPause: null, canPause: false }])
    expect((await call(P.admin, 'GET', `${org()}/automations-pause`)).body.canPause).toBe(true)
    expect(errorOf(await call(P.editor, 'POST', `${org()}/automations/pause`))).toEqual([403, 'forbidden'])
    expect(errorOf(await call(P.outsider, 'POST', `${org()}/automations/pause`))).toEqual([404, 'not_found'])

    const paused = await call(P.admin, 'POST', `${org()}/automations/pause`)
    expect(paused.status).toBe(200)
    expect(paused.body.orgPause).toMatchObject({ pausedBy: { userId: P.admin.userId } })
    expect(paused.body.canceledRuns).toBeGreaterThanOrEqual(1)
    const canceled = (await call(P.viewer, 'GET', `${org()}/automation-runs/${queued.id}`)).body.run
    expect([canceled.status, canceled.finishedAt === null]).toEqual(['canceled', false])
    // pausing again keeps the first time and person
    tick()
    const again = await call(P.owner, 'POST', `${org()}/automations/pause`)
    expect([again.body.orgPause, again.body.canceledRuns]).toEqual([paused.body.orgPause, 0])

    expect((await getA(P.viewer, auto.id)).body).toMatchObject({ automation: { state: 'org_paused' }, orgPause: paused.body.orgPause })
    expect((await runNow(P.editor, auto.id)).body.run.skippedReason).toBe('org_paused')
    expect((await call(P.viewer, 'GET', `${org()}/automations-pause`)).body.orgPause).toEqual(paused.body.orgPause)
    // B is not paused
    expect((await call(P.outsider, 'GET', `${org(B)}/automations-pause`)).body.orgPause).toBeNull()

    const resumed = await call(P.owner, 'POST', `${org()}/automations/resume`)
    expect([resumed.status, resumed.body.orgPause]).toEqual([200, null])
    expect((await runNow(P.editor, auto.id)).body.run.status).toBe('queued')
    expect((await auditRows(w.t.admin, A, 'automations.paused')).map((r) => [r.actor_id, r.target_type, r.details.canceled_runs])).toEqual([[P.admin.userId, 'organization', paused.body.canceledRuns]])
    expect((await auditRows(w.t.admin, A, 'automations.resumed')).map((r) => [r.actor_id, r.details])).toEqual([[P.owner.userId, {}]])
    // the canceled run has its run_finished row
    expect((await auditRows(w.t.admin, A, 'automations.run_finished')).filter((r) => r.target_id === queued.id).map((r) => r.details.status)).toEqual(['canceled'])
  })

  test('the specs.automations switch off for A: create, turn on and Run now are 403 feature_disabled; reading and turning off still work', async () => {
    const p = await project()
    const auto = await made(P.editor, p.id, { enabled: false })
    await setFlag('specs.automations', false)
    try {
      expect(errorOf(await createAs(P.editor, p.id))).toEqual([403, 'feature_disabled'])
      expect(errorOf(await post(P.editor, auto.id, 'enable'))).toEqual([403, 'feature_disabled'])
      expect(errorOf(await runNow(P.editor, auto.id))).toEqual([403, 'feature_disabled'])
      expect((await getA(P.viewer, auto.id)).status).toBe(200)
      expect((await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/automations`)).status).toBe(200)
      expect((await post(P.editor, auto.id, 'disable')).status).toBe(200)
      // B is not switched off
      expect((await call(P.outsider, 'GET', `${org(B)}/automations-pause`)).status).toBe(200)
    } finally {
      await setFlag('specs.automations', true)
    }
    expect((await runNow(P.editor, auto.id)).body.run.status).toBe('queued')
  })

  test('AUTOMATIONS_DISABLED: create, turn on and Run now are 403 feature_disabled', async () => {
    const app = w.app({ config: { automations: { disabled: true, orgRunsPerHour: 120, projectMax: 100 } } })
    const p = await project()
    const auto = await made(P.editor, p.id, { enabled: false })
    expect(errorOf(await app.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/automations`, body()))).toEqual([403, 'feature_disabled'])
    expect(errorOf(await app.call(P.editor, 'POST', `${org()}/automations/${auto.id}/enable`))).toEqual([403, 'feature_disabled'])
    expect(errorOf(await app.call(P.editor, 'POST', `${org()}/automations/${auto.id}/run-now`))).toEqual([403, 'feature_disabled'])
    expect((await app.call(P.editor, 'GET', `${org()}/automations/${auto.id}`)).status).toBe(200)
  })
})

// ---- privacy ----

describe('privacy', () => {
  test("OPS-07: the deletion step pauses the person's automations run_as_left and withdraws requests to them; then their account can go", async () => {
    const p = await project()
    const person = await w.signIn(uniqueEmail('auto-gone'))
    await addMember(w, A, person, 'editor')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, person.userId, 'editor'), { userId: P.owner.userId })
    const theirs = await made(person, p.id)
    const asked = await made(P.editor, p.id, { runAsUserId: person.userId })
    const other = await made(P.editor, p.id)

    // without the step, the database refuses to leave an active automation without its run-as person
    let refused = ''
    try {
      await w.t.admin`delete from users where id = ${person.userId}`
    } catch (err) {
      refused = err instanceof Error ? err.message : String(err)
    }
    expect(refused).toContain('automations')

    registerAutomationDeletionStep(() => ({ ...automationsEnvOf(w.deps), log: w.deps.logger }))
    const names = stepsFor('user').map((s) => s.name)
    expect(names.indexOf(AUTOMATIONS_DELETION_STEP)).toBeGreaterThan(names.indexOf('credentials'))
    expect(names.indexOf(AUTOMATIONS_DELETION_STEP)).toBeLessThan(names.indexOf('rows'))

    expect(await automationsPersonLeft(w.t.db, { ...automationsEnvOf(w.deps), log: w.deps.logger }, person.userId)).toEqual({ paused: 1, requestsWithdrawn: 1 })
    // idempotent: a step run again changes nothing
    expect(await automationsPersonLeft(w.t.db, { ...automationsEnvOf(w.deps), log: w.deps.logger }, person.userId)).toEqual({ paused: 0, requestsWithdrawn: 0 })
    expect([(await rowOf(theirs.id))!.paused_reason, (await rowOf(theirs.id))!.next_run_at]).toEqual(['run_as_left', null])
    expect([(await rowOf(asked.id))!.paused_reason, (await rowOf(asked.id))!.pending_run_as_user_id, (await rowOf(asked.id))!.run_as_user_id]).toEqual([null, null, P.editor.userId])
    expect((await rowOf(other.id))!.paused_reason).toBeNull()

    await w.t.admin`delete from users where id = ${person.userId}`
    const gone = (await getA(P.editor, theirs.id)).body.automation
    expect([gone.state, gone.pausedReason, gone.runAs, gone.createdBy]).toEqual(['paused', 'run_as_left', null, null])
    // its runs are skipped; a member takes it over and it runs again
    expect((await runNow(P.editor, theirs.id)).body.run.skippedReason).toBe('automation_paused')
    tick()
    const taken = await patchA(P.editor, theirs.id, { runAsUserId: P.editor.userId })
    expect([taken.body.automation.state, taken.body.automation.runAs.userId]).toEqual(['active', P.editor.userId])
  })

  test('the organisation export: specs/<project key>/automations.json with secret headers as references', async () => {
    const p = await project()
    const hook = await made(P.admin, p.id, { name: 'Exported', action: WEBHOOK, restrictions: { webhookAllowedHosts: ['hooks.example.test'] } })
    const files = new Map<string, unknown>()
    const counts: Record<string, number> = {}
    const ctx = {
      exportId: Bun.randomUUIDv7(),
      kind: 'org',
      orgId: A,
      userId: P.owner.userId,
      db: w.t.db,
      archive: {
        addJson: (path: string, data: unknown) => files.set(path, data),
        addRedactedJson: (path: string, data: unknown) => files.set(path, data),
        addText: () => undefined,
        addStream: () => undefined,
      },
      count: (name: string, n: number) => {
        counts[name] = (counts[name] ?? 0) + n
      },
      note: () => undefined,
      log: w.deps.logger,
      signal: new AbortController().signal,
      now: new Date(w.clock.now),
      deps: {},
    } as unknown as ExportPartContext
    await automationsOrgPart(ctx)
    const mine = files.get(`specs/${p.key}/automations.json`) as Array<Record<string, any>>
    expect(mine.map((a) => a.id)).toEqual([hook.id])
    expect(mine[0]).toMatchObject({ name: 'Exported', projectId: p.id, runAsUserId: P.admin.userId, pausedReason: null, recommendedId: null, recommendedVersion: null })
    expect(mine[0]!.action.headers.Authorization).toEqual({ secretRef: 'HOOK_SECRET_NAME' })
    expect(mine[0]!.triggers).toEqual([mine[0]!.trigger])
    expect(Object.keys(mine[0]!).sort()).toEqual(
      [
        'acceptedRestrictions',
        'action',
        'createdAt',
        'createdBy',
        'enabled',
        'failureStreak',
        'id',
        // LRN-3: the switch and the notes that its runs keep (none here)
        'keepsNotes',
        'name',
        'nextRunAt',
        'notes',
        'orgId',
        'pausedReason',
        'pendingRunAsUserId',
        'projectId',
        // AUTO-2.1: the Recommended entry it was added from, and its version (null here: made from scratch)
        'recommendedId',
        'recommendedVersion',
        'restrictions',
        'runAsAcceptedAt',
        'runAsUserId',
        // LRN-1: who switched it on or off last
        'switchedAt',
        'switchedBy',
        'trigger',
        // AUTO-3: every trigger (this one has one)
        'triggers',
        'updatedAt',
        'updatedBy',
      ].sort(),
    )
    expect(counts.automations).toBeGreaterThanOrEqual(1)
    // B's export holds none of A's
    const bFiles = new Map<string, unknown>()
    await automationsOrgPart({ ...ctx, orgId: B, archive: { ...ctx.archive, addRedactedJson: (path: string, data: unknown) => bFiles.set(path, data) } } as unknown as ExportPartContext)
    expect([...bFiles.keys()]).toEqual([])
  })
})
