/**
 * SAG-05 M1 on PostgreSQL through platform-api's routes: the inbox fed by the public form, PLT-14 tokens and members
 * (MCP is M2), the form's own security (Origin, the member's CSRF token, the honeypot, the limits, Rotate link, the
 * kill switch), field limits, triage with `409 version_conflict`, duplicates, themes and the work item or spec made
 * from one, links, who may do what, and the privacy rules: no address stored, no text in audit rows, metrics without
 * ids, a deleted member, the exports, support's erasure by email and the 365-day retention of an outsider's name and
 * email. Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The world's clock does not move by itself: tests move it where a change must get a new `updatedAt` or a window
 * must pass.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SPECS_FEEDBACK_ROUTES } from '@nexgile/platform-client'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { JobRegistry } from '../../jobs/registry.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import type { ExportPartContext } from '../../privacy/export-job.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { secondsToNextUtcDay } from '../limits.ts'
import { whileShut } from '../../../test/helpers/shut-organisation.ts'
import {
  deleteFeedbackPerson,
  eraseFeedbackSubmitter,
  feedbackOrgPart,
  feedbackPersonalPart,
  FEEDBACK_RETENTION_JOB,
  findFeedbackByEmail,
  registerFeedbackJobs,
} from '../privacy.ts'

setDefaultTimeout(60_000)

const DAY_MS = 86_400_000
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'editor2' | 'viewer' | 'stranger' | 'outsider' | 'leaver', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
let keys = 0

// ---- helpers ----

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const bearer = (token: string, headers: Record<string, string> = {}) => ({ authorization: `Bearer ${token}`, ...headers })
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)

interface Project {
  id: string
  key: string
  orgId: string
  token: string
}

/** A private project of `orgId` with the people of this file in their roles, and its form on with anonymous posts. */
async function project(opts: { orgId?: string; anonymous?: boolean; enabled?: boolean } = {}): Promise<Project> {
  const orgId = opts.orgId ?? A
  const owner = orgId === A ? P.owner : P.outsider
  const key = `FB${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const id = await w.t.db.withOrg(
    orgId,
    async (tx) => {
      const actor = { userId: owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Feedback ${key}`, key, description: 'SAG-05', visibility: 'private' })
      if (orgId === A) {
        for (const k of ['editor', 'editor2', 'leaver'] as const) await putMember(tx, sctx, actor, p.id, P[k].userId, 'editor')
        await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      }
      return p.id
    },
    { userId: owner.userId },
  )
  const editor = orgId === A ? P.editor : P.outsider
  const form = await call(editor, 'PATCH', `${org(orgId)}/spec-projects/${id}/feedback-form`, { enabled: opts.enabled ?? true, allowAnonymous: opts.anonymous ?? true })
  expect(form.status).toBe(200)
  return { id, key, orgId, token: form.body.token }
}

const formPath = (p: Pick<Project, 'orgId' | 'token'>) => `${org(p.orgId)}/feedback-forms/${p.token}`
const item = (n: number) => ({ title: `Feedback ${n}`, body: `Body of feedback ${n}.` })

/** A public form post, signed out (`who` null) or as a member, from `ip` when given. */
function formPost(p: Pick<Project, 'orgId' | 'token'>, body: Record<string, unknown>, opts: { who?: Person | null; ip?: string; headers?: Record<string, string> } = {}): Promise<Answer> {
  return call(opts.who ?? null, 'POST', formPath(p), body, { ...(opts.ip ? { 'x-test-ip': opts.ip } : {}), ...opts.headers })
}

/** A PLT-14 token of `who` in A with `scopes` (the secret is shown here once). */
async function mint(who: Person, scopes: string[], orgId = A): Promise<{ token: string; id: string }> {
  const at = new Date(w.clock.now)
  const { row, token } = await w.t.db.withOrg(orgId, (tx) =>
    insertToken(tx, { kind: 'personal', userId: who.userId, name: `feedback ${Math.random()}`, scopes, serviceRole: null, createdBy: who.userId, createdAt: at, expiresAt: new Date(at.getTime() + 30 * DAY_MS) }),
  )
  return { token, id: row.id }
}

interface ItemRowOut {
  id: string
  number: number
  title: string
  body: string
  source: string
  status: string
  submitter: Record<string, unknown>
  theme_id: string | null
  duplicate_of: string | null
  created_at: Date
  updated_at: Date
}

const itemsOf = async (projectId: string) =>
  (await w.t.admin`select id, number, title, body, source, status, submitter, theme_id, duplicate_of, created_at, updated_at from feedback_items where project_id = ${projectId} order by number`) as ItemRowOut[]

const submit = (who: Person, p: Project, body: Record<string, unknown>, headers?: Record<string, string>) => call(who, 'POST', `${org(p.orgId)}/spec-projects/${p.id}/feedback`, body, headers)
const getItem = (who: Person | null, id: string) => call(who, 'GET', `${org()}/feedback/${id}`)
const patch = (who: Person, id: string, body: Record<string, unknown>) => call(who, 'PATCH', `${org()}/feedback/${id}`, body)

/** Moves the clock a second on, so a change gets a new `updatedAt`. */
const tick = () => {
  w.clock.now += 1000
}

/** Turns a flag off (`org`: for organisation A only), as `bun run admin flags` does, and reads the rules again. */
async function setFlag(key: string, on: boolean, scope: 'org' | 'all'): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs, enabled: _enabled, ...rest } = before ?? { enabled: true }
      if (scope === 'all') return { ...rest, ...(denyOrgs?.length ? { denyOrgs } : {}), enabled: on }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return { ...rest, enabled: true, ...(deny.length > 0 ? { denyOrgs: deny } : {}) }
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `SAG-05 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'fbk')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const k of ['editor2', 'stranger', 'leaver'] as const) {
    P[k] = await w.signIn(uniqueEmail(`fbk-${k}`))
    await addMember(w, A, P[k], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})

afterAll(async () => {
  await w?.close()
})

// ---- intake ----

describe('intake (A1)', () => {
  test('the public form, an API token and a member land in one inbox with their sources, keys in arrival order', async () => {
    const p = await project()
    const { token, id: tokenId } = await mint(P.owner, ['feedback:write'])
    const fromForm = await formPost(p, { ...item(1), name: '  Ada Lovelace ', email: 'ada@example.com' })
    expect([fromForm.status, fromForm.body]).toEqual([201, { received: true }])
    const fromApi = await call(null, 'POST', `${org()}/spec-projects/${p.id}/feedback`, { ...item(2), metadata: { plan: 'pro', seats: 12, beta: true } }, bearer(token))
    expect([fromApi.status, fromApi.body.item.key]).toEqual([201, 'FB-2'])
    tick()
    const fromMember = await submit(P.viewer, p, item(3))
    expect([fromMember.status, fromMember.body.item.key]).toEqual([201, 'FB-3'])

    const inbox = await call(P.editor, 'GET', `${org()}/spec-projects/${p.id}/feedback`)
    expect(inbox.status).toBe(200)
    expect(inbox.body.items.map((i: { key: string; source: string; status: string }) => [i.key, i.source, i.status])).toEqual([
      ['FB-3', 'member', 'new'],
      ['FB-2', 'api', 'new'],
      ['FB-1', 'web_form', 'new'],
    ])
    expect(inbox.body.nextCursor).toBeNull()

    const rows = await itemsOf(p.id)
    expect(rows.map((r) => r.submitter)).toEqual([
      { kind: 'external', name: 'Ada Lovelace', email: 'ada@example.com' },
      { kind: 'api_token', tokenId, userId: P.owner.userId },
      { kind: 'member', userId: P.viewer.userId },
    ])
    // the API item: who the token belongs to, and its metadata
    const api = await getItem(P.editor, fromApi.body.item.id)
    expect(api.body.item.submitter).toMatchObject({ kind: 'api_token', tokenId, userId: P.owner.userId })
    expect(api.body.item.metadata).toEqual({ plan: 'pro', seats: 12, beta: true })
    // SPC-01's activity: specs.feedback.created with ids, the source and (FB-3) the number, for SAG-04's trigger
    const activity = (await w.t.admin`select source, actor_user_id, object_id, data from spec_activity where org_id = ${A} and verb = 'specs.feedback.created' and data->>'projectId' = ${p.id} order by id`) as Array<{
      source: string
      actor_user_id: string | null
      object_id: string
      data: Record<string, unknown>
    }>
    expect(activity.map((a) => a.data)).toEqual(rows.map((r) => ({ itemId: r.id, projectId: p.id, source: r.source, number: r.number })))
    expect(activity.map((a) => [a.source, a.actor_user_id])).toEqual([
      ['system', null],
      ['api', P.owner.userId],
      ['person', P.viewer.userId],
    ])
    // its audit twin and the module's own row: ids, numbers and the source
    const twins = (await auditRows(w.t.admin, A, 'specs.feedback.created')).filter((r) => r.details.projectId === p.id)
    expect(twins.map((r) => [r.actor_type, r.details.source])).toEqual([
      ['system', 'web_form'],
      ['api_token', 'api'],
      ['user', 'member'],
    ])
    const created = (await auditRows(w.t.admin, A, 'feedback.item_created')).filter((r) => r.details.project_id === p.id)
    expect(created.map((r) => [r.actor_type, r.actor_id, r.details])).toEqual([
      ['anonymous', null, { project_id: p.id, number: 1, source: 'web_form' }],
      ['api_token', tokenId, { project_id: p.id, number: 2, source: 'api' }],
      ['user', P.viewer.userId, { project_id: p.id, number: 3, source: 'member' }],
    ])
  })

  test('an outsider name and email: shown to people who may triage, never to a Viewer', async () => {
    const p = await project()
    expect((await formPost(p, { ...item(1), name: 'Grace', email: 'grace@example.com' })).status).toBe(201)
    const [row] = await itemsOf(p.id)
    const asEditor = await getItem(P.editor, row!.id)
    // the form did not say what the address is for: nobody writes to it (FDB-3)
    expect(asEditor.body.item.submitter).toEqual({ kind: 'external', name: 'Grace', email: 'grace@example.com', agreed: false })
    const asViewer = await getItem(P.viewer, row!.id)
    expect(asViewer.status).toBe(200)
    expect(asViewer.body.item.submitter).toEqual({ kind: 'external' })
    expect(asViewer.text).not.toContain('grace@example.com')
  })

  test('20 posts at once get 20 distinct numbers; 10 themes at once get 10 distinct numbers (C9)', async () => {
    const p = await project()
    const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => formPost(p, item(i + 1))))
    expect(answers.map((a) => a.status)).toEqual(Array(20).fill(201))
    expect((await itemsOf(p.id)).map((r) => r.number)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    const themes = await Promise.all(Array.from({ length: 10 }, (_, i) => call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: `Theme ${i}` })))
    expect(themes.map((t) => t.status)).toEqual(Array(10).fill(201))
    expect(themes.map((t) => t.body.theme.number).sort((a: number, b: number) => a - b)).toEqual(Array.from({ length: 10 }, (_, i) => i + 1))
  })

  test('API intake: a token without feedback:write is refused; the same Idempotency-Key makes one item (A11, A14)', async () => {
    const p = await project()
    const reader = await mint(P.owner, ['specs:read'])
    const noScope = await call(null, 'POST', `${org()}/spec-projects/${p.id}/feedback`, item(1), bearer(reader.token))
    expect([noScope.status, noScope.body.error.code, noScope.body.error.details.requiredScopes]).toEqual([403, 'forbidden', ['feedback:write']])

    const writer = await mint(P.owner, ['feedback:write'])
    const headers = bearer(writer.token, { 'idempotency-key': `fb-${Date.now()}` })
    const first = await call(null, 'POST', `${org()}/spec-projects/${p.id}/feedback`, item(1), headers)
    const again = await call(null, 'POST', `${org()}/spec-projects/${p.id}/feedback`, item(1), headers)
    expect([first.status, again.status]).toEqual([201, 201])
    expect(again.body).toEqual(first.body)
    expect(first.headers.get('idempotent-replayed')).toBeNull()
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    const other = await call(null, 'POST', `${org()}/spec-projects/${p.id}/feedback`, item(2), headers)
    expect([other.status, other.body.error.code, other.body.error.details.reason]).toEqual([409, 'conflict', 'idempotency_key_reused'])
    expect((await itemsOf(p.id)).length).toBe(1)

    // a token of a person without a role on the project: 404, as for the person
    const stranger = await mint(P.stranger, ['feedback:write'])
    expect((await call(null, 'POST', `${org()}/spec-projects/${p.id}/feedback`, item(3), bearer(stranger.token))).status).toBe(404)
    // A's token on B's project
    const pb = await project({ orgId: B })
    const cross = await call(null, 'POST', `${org(B)}/spec-projects/${pb.id}/feedback`, item(4), bearer(writer.token))
    expect([401, 403, 404]).toContain(cross.status)
    expect((await itemsOf(pb.id)).length).toBe(0)
  })

  test('a title and a name are stored without the characters that turn text around, and a customer is not refused for them (SEC-013)', async () => {
    const p = await project()
    const { token } = await mint(P.owner, ['feedback:write'])
    // a phone puts them around a number it copies
    expect((await call(null, 'POST', `${org()}/spec-projects/${p.id}/feedback`, { title: 'Call \u202A+49 30 1\u202C back', body: 'a\u202Eb' }, bearer(token))).status).toBe(201)
    expect((await formPost(p, { title: 'Invoice \u202Egnp.exe', body: 'b', name: 'Ada\u202E' })).status).toBeLessThan(300)
    expect((await formPost(p, { title: 'No name', body: 'b', name: '\u202E' })).status).toBeLessThan(300)
    const stored = await itemsOf(p.id)
    expect(stored.map((row) => [row.title, row.body, (row.submitter as { name?: string }).name ?? null]).sort()).toEqual([
      ['Call +49 30 1 back', 'a\u202Eb', null],
      ['Invoice gnp.exe', 'b', 'Ada'],
      ['No name', 'b', null],
    ])
  })

  test('field limits: 422 invalid_feedback naming the field, nothing stored (A6, A14)', async () => {
    const p = await project()
    const { token } = await mint(P.owner, ['feedback:write'])
    const api = (body: Record<string, unknown>) => call(null, 'POST', `${org()}/spec-projects/${p.id}/feedback`, body, bearer(token))
    const cases: Array<[string, Answer, string, string]> = [
      ['body 10,001', await api({ title: 't', body: 'x'.repeat(10_001) }), 'body.body', 'max_chars'],
      ['metadata 4 KB', await api({ ...item(1), metadata: { v: 'x'.repeat(4096) } }), 'body.metadata', 'metadata_size'],
      ['title on two lines', await api({ title: 'a\nb', body: 'b' }), 'body.title', 'single_line'],
      ['form email 255', await formPost(p, { ...item(1), email: `${'a'.repeat(64)}@${'b'.repeat(186)}.com` }), 'body.email', 'max_chars'],
      ['form email shape', await formPost(p, { ...item(1), email: 'not an address' }), 'body.email', 'email'],
      ['form name 101', await formPost(p, { ...item(1), name: 'n'.repeat(101) }), 'body.name', 'max_chars'],
    ]
    for (const [name, answer, field, rule] of cases) {
      expect({ name, status: answer.status, code: answer.body.error?.code, field: answer.body.error?.details?.field, rule: answer.body.error?.details?.rule }).toEqual({
        name,
        status: 422,
        code: 'invalid_feedback',
        field,
        rule,
      })
    }
    // beyond four times a limit, or a nested value: the binder's 400
    expect((await api({ title: 'a'.repeat(801), body: 'b' })).status).toBe(400)
    expect((await api({ ...item(1), metadata: { nested: { a: 1 } } })).status).toBe(400)
    expect((await api({ ...item(1), source: 'web_form' })).status).toBe(400)
    expect((await itemsOf(p.id)).length).toBe(0)
  })

  test('60 member posts an hour; the 61st is 429 with Retry-After', async () => {
    const p = await project()
    const answers: number[] = []
    for (let i = 0; i < 61; i++) answers.push((await submit(P.editor2, p, item(i))).status)
    expect(answers.slice(0, 60)).toEqual(Array(60).fill(201))
    const last = await submit(P.editor2, p, item(61))
    expect(last.status).toBe(429)
    expect(Number(last.headers.get('retry-after'))).toBeGreaterThan(0)
    // another member of the project is not affected
    expect((await submit(P.editor, p, item(62))).status).toBe(201)
    w.clock.now += 2 * 3600_000
  })
})

// ---- the public form ----

describe('the public form (A2, A5, A12, A13, A14, C3, C4)', () => {
  test('what the signed-out page reads; a form turned off, a rotated or wrong token, another organisation: 404', async () => {
    const p = await project()
    await call(P.editor, 'PATCH', `${org()}/spec-projects/${p.id}/feedback-form`, { intro: '  Tell us what you think.  ' })
    const page = await call(null, 'GET', formPath(p))
    expect([page.status, page.body]).toEqual([200, { projectName: `Feedback ${p.key}`, intro: 'Tell us what you think.', allowAnonymous: true }])

    const pb = await project({ orgId: B })
    const wrong = [
      { ...p, token: p.token.slice(0, 42) },
      { ...p, token: `${p.token}x` },
      { ...p, token: 'A'.repeat(43) },
      { ...p, token: '..%2F..%2Fetc' },
      // A's token under B's id, and B's under A's
      { orgId: B, token: p.token },
      { orgId: A, token: pb.token },
    ]
    for (const t of wrong) {
      expect({ t: t.token.slice(0, 8), get: (await call(null, 'GET', formPath(t))).status, post: (await formPost(t, item(1))).status }).toEqual({ t: t.token.slice(0, 8), get: 404, post: 404 })
    }

    const off = await project({ enabled: false })
    expect((await call(null, 'GET', formPath(off))).status).toBe(404)
    expect((await formPost(off, item(1))).status).toBe(404)
    expect((await itemsOf(off.id)).length).toBe(0)
    expect((await itemsOf(p.id)).length).toBe(0)
  })

  test('RPL-9: a project whose system was switched off takes no feedback, from nobody; what is there is read, and it takes some again once it is open', async () => {
    const p = await project()
    expect((await submit(P.viewer, p, item(1))).status).toBe(201)
    const turnOn = await switchOff(w.t.admin, A, p.id)
    for (const who of [P.owner, P.editor, P.viewer]) expect((await submit(who, p, item(2))).status).toBe(403)
    expect((await call(null, 'GET', formPath(p))).status).toBe(404)
    expect((await formPost(p, item(3))).status).toBe(404)
    const inbox = await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/feedback`)
    expect([inbox.status, inbox.body.items.length]).toEqual([200, 1])
    await turnOn()
    expect((await submit(P.viewer, p, item(4))).status).toBe(201)
    expect((await formPost(p, item(5))).status).toBe(201)
  })

  test('while the organisation is suspended, without its own key, or deleted: 404, and nothing is kept', async () => {
    const p = await project()
    await whileShut(w.t.admin, A, async (state) => {
      expect([state, (await call(null, 'GET', formPath(p))).status, (await formPost(p, item(1))).status]).toEqual([state, 404, 404])
    })
    expect((await itemsOf(p.id)).length).toBe(0)
    expect((await formPost(p, item(2))).status).toBe(201)
  })

  test('Rotate link: the old link answers 404 at once, the new one works, the audit row has ids only (A13)', async () => {
    const p = await project()
    expect((await formPost(p, item(1))).status).toBe(201)
    const viewer = await call(P.viewer, 'POST', `${org()}/spec-projects/${p.id}/feedback-form/rotate`)
    expect(viewer.status).toBe(403)
    const rotated = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/feedback-form/rotate`)
    expect(rotated.status).toBe(200)
    expect(rotated.body.token).not.toBe(p.token)
    expect(rotated.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect((await call(null, 'GET', formPath(p))).status).toBe(404)
    expect((await formPost(p, item(2))).status).toBe(404)
    expect((await formPost({ ...p, token: rotated.body.token }, item(3))).status).toBe(201)
    expect((await itemsOf(p.id)).map((r) => r.title)).toEqual(['Feedback 1', 'Feedback 3'])
    const audit = (await auditRows(w.t.admin, A, 'feedback.form_rotated')).filter((r) => r.details.project_id === p.id)
    expect(audit.map((r) => [r.actor_type, r.actor_id, r.target_id, r.details])).toEqual([['user', P.editor.userId, p.id, { project_id: p.id }]])
  })

  test('Origin: a foreign or missing Origin is 403 csrf_invalid and stores nothing; Sec-Fetch-Site same-origin passes (A12)', async () => {
    const p = await project()
    const evil = await formPost(p, item(1), { headers: { origin: 'https://evil.example' } })
    expect([evil.status, evil.body.error.code]).toEqual([403, 'csrf_invalid'])
    const raw = (headers: Record<string, string>) =>
      w.fetch(`http://localhost:8080${formPath(p)}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(item(2)) })
    expect((await raw({})).status).toBe(403)
    expect((await raw({ 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await raw({ 'sec-fetch-site': 'same-origin' })).status).toBe(201)
    expect((await itemsOf(p.id)).map((r) => r.title)).toEqual(['Feedback 2'])
  })

  test('anonymous posts off: signed out 401; a member without the CSRF token 403; a member 201 as a member; no project role 404 (A2, A12)', async () => {
    const p = await project({ anonymous: false })
    const page = await call(null, 'GET', formPath(p))
    expect(page.body.allowAnonymous).toBe(false)
    // whoever could not send it does not get to write it: the page answers as the post would
    expect((await call(P.viewer, 'GET', formPath(p))).status).toBe(200)
    for (const nobody of [P.stranger, P.outsider]) expect((await call(nobody, 'GET', formPath(p))).status).toBe(404)
    expect((await formPost(p, item(1))).status).toBe(401)
    const noCsrf = await formPost(p, item(2), { headers: { cookie: P.viewer.cookie } })
    expect([noCsrf.status, noCsrf.body.error.code]).toEqual([403, 'csrf_invalid'])
    const wrongCsrf = await formPost(p, item(3), { headers: { cookie: P.viewer.cookie, 'x-csrf-token': P.editor.csrfToken } })
    expect(wrongCsrf.status).toBe(403)
    const member = await formPost(p, { ...item(4), name: 'Typed name', email: 'typed@example.com' }, { who: P.viewer })
    expect([member.status, member.body]).toEqual([201, { received: true }])
    expect((await formPost(p, item(5), { who: P.stranger })).status).toBe(404)
    expect((await formPost(p, item(6), { who: P.outsider })).status).toBe(404)
    const rows = await itemsOf(p.id)
    expect(rows.map((r) => [r.title, r.source, r.submitter])).toEqual([['Feedback 4', 'web_form', { kind: 'member', userId: P.viewer.userId }]])
    expect(JSON.stringify(rows)).not.toContain('typed@example.com')
  })

  test('the honeypot filled: 201, nothing stored, counted as honeypot (A5)', async () => {
    const p = await project()
    const before = w.deps.metrics.registry.render().match(/feedback_form_rejected_total\{reason="honeypot"\} (\d+)/)?.[1] ?? '0'
    const answer = await formPost(p, { ...item(1), website: 'https://spam.example' })
    expect([answer.status, answer.body]).toEqual([201, { received: true }])
    expect((await formPost(p, { ...item(2), website: '   ' })).status).toBe(201)
    expect((await itemsOf(p.id)).map((r) => r.title)).toEqual(['Feedback 2'])
    const after = w.deps.metrics.registry.render().match(/feedback_form_rejected_total\{reason="honeypot"\} (\d+)/)?.[1]
    expect(Number(after)).toBe(Number(before) + 1)
  })

  test('with IPv6 the limit counts the network of a household: another address of it for each post does not go around it', async () => {
    const p = await project()
    const statuses: number[] = []
    for (let i = 1; i <= 6; i++) statuses.push((await formPost(p, item(i), { ip: `2001:db8:7:7:${i}::${i}` })).status)
    expect(statuses).toEqual([201, 201, 201, 201, 201, 429])
    expect((await formPost(p, item(7), { ip: '2001:db8:7:8::1' })).status).toBe(201)
  })

  test('the 6th post from one address in an hour is 429 with Retry-After; X-Forwarded-For does not change the address (A5, C4)', async () => {
    const p = await project()
    const ip = '203.0.113.9'
    const statuses: number[] = []
    for (let i = 1; i <= 5; i++) statuses.push((await formPost(p, item(i), { ip, headers: { 'x-forwarded-for': `198.51.100.${i}` } })).status)
    expect(statuses).toEqual([201, 201, 201, 201, 201])
    const sixth = await formPost(p, item(6), { ip, headers: { 'x-forwarded-for': '198.51.100.99' } })
    expect([sixth.status, sixth.body.error.code]).toEqual([429, 'rate_limited'])
    expect(Number(sixth.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(Number(sixth.headers.get('retry-after'))).toBeLessThanOrEqual(2 * 3600)
    // another address posts
    expect((await formPost(p, item(7), { ip: '203.0.113.10' })).status).toBe(201)
    expect((await itemsOf(p.id)).length).toBe(6)
    w.clock.now += 2 * 3600_000
    expect((await formPost(p, item(8), { ip })).status).toBe(201)
  })

  test('the 501st web form item of a project in a UTC day is 429 until midnight UTC; API intake goes on (A14)', async () => {
    const p = await project()
    const now = new Date(w.clock.now)
    await w.t.admin`
      insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, metadata, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${p.id}, 1000 + g, 'Seeded', 'Seeded', 'web_form', '{"kind":"external"}'::jsonb, '{}'::jsonb, ${now}, ${now}
      from generate_series(1, 499) g`
    expect((await formPost(p, item(500))).status).toBe(201)
    const over = await formPost(p, item(501))
    expect([over.status, over.body.error.code]).toEqual([429, 'rate_limited'])
    expect(Number(over.headers.get('retry-after'))).toBe(secondsToNextUtcDay(w.clock.now))
    const { token } = await mint(P.owner, ['feedback:write'])
    expect((await call(null, 'POST', `${org()}/spec-projects/${p.id}/feedback`, item(502), bearer(token))).status).toBe(201)
    // the day's items moved to yesterday: the form takes posts again
    await w.t.admin`update feedback_items set created_at = created_at - interval '1 day' where project_id = ${p.id}`
    expect((await formPost(p, item(503))).status).toBe(201)
  })

  test('the kill switch: off for A, both public routes 403 feature_disabled, B and API intake go on; off everywhere; on again (A13)', async () => {
    const p = await project()
    const pb = await project({ orgId: B })
    const { token } = await mint(P.owner, ['feedback:write'])
    try {
      await setFlag('specs.feedback_form', false, 'org')
      const page = await call(null, 'GET', formPath(p))
      expect([page.status, page.body.error.code, page.body.error.details.flag]).toEqual([403, 'feature_disabled', 'specs.feedback_form'])
      const post = await formPost(p, item(1))
      expect([post.status, post.body.error.code]).toEqual([403, 'feature_disabled'])
      expect((await call(null, 'GET', formPath(pb))).status).toBe(200)
      expect((await formPost(pb, item(2))).status).toBe(201)
      expect((await call(null, 'POST', `${org()}/spec-projects/${p.id}/feedback`, item(3), bearer(token))).status).toBe(201)
      expect((await submit(P.editor, p, item(4))).status).toBe(201)

      await setFlag('specs.feedback_form', false, 'all')
      expect((await call(null, 'GET', formPath(pb))).status).toBe(403)
      expect((await formPost(pb, item(5))).status).toBe(403)
      expect((await submit(P.editor, p, item(6))).status).toBe(201)
    } finally {
      await setFlag('specs.feedback_form', true, 'all')
      await setFlag('specs.feedback_form', true, 'org')
    }
    expect((await formPost(p, item(7))).status).toBe(201)
    expect((await itemsOf(p.id)).map((r) => [r.title, r.source])).toEqual([
      ['Feedback 3', 'api'],
      ['Feedback 4', 'member'],
      ['Feedback 6', 'member'],
      ['Feedback 7', 'web_form'],
    ])
  })

  test('form settings: Editors and above; the intro limit; the audit row says what changed, not the text', async () => {
    const p = await project()
    expect((await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/feedback-form`)).status).toBe(403)
    expect((await call(P.stranger, 'GET', `${org()}/spec-projects/${p.id}/feedback-form`)).status).toBe(404)
    expect((await call(P.viewer, 'PATCH', `${org()}/spec-projects/${p.id}/feedback-form`, { enabled: false })).status).toBe(403)
    const long = await call(P.editor, 'PATCH', `${org()}/spec-projects/${p.id}/feedback-form`, { intro: 'i'.repeat(2001) })
    expect([long.status, long.body.error.details.field]).toEqual([422, 'body.intro'])
    const changed = await call(P.admin, 'PATCH', `${org()}/spec-projects/${p.id}/feedback-form`, { intro: 'A secret intro text', allowAnonymous: false })
    expect(changed.status).toBe(200)
    expect(changed.body).toMatchObject({ enabled: true, allowAnonymous: false, intro: 'A secret intro text', token: p.token })
    const audit = (await auditRows(w.t.admin, A, 'feedback.form_changed')).filter((r) => r.details.project_id === p.id)
    expect(audit.map((r) => r.details)).toEqual([
      { project_id: p.id, enabled: true, allowAnonymous: true, introChanged: false, tellByItself: false },
      { project_id: p.id, enabled: true, allowAnonymous: false, introChanged: true, tellByItself: false },
    ])
    expect(JSON.stringify(audit)).not.toContain('A secret intro text')
    // nothing to change: no audit row
    expect((await call(P.admin, 'PATCH', `${org()}/spec-projects/${p.id}/feedback-form`, { allowAnonymous: false })).status).toBe(200)
    expect((await auditRows(w.t.admin, A, 'feedback.form_changed')).filter((r) => r.details.project_id === p.id).length).toBe(2)
  })

  test('#2523: two people write the words of the form from the same moment: the second one is told, and nothing is overwritten', async () => {
    const p = await project()
    const say = (who: Parameters<typeof call>[0], body: object) => call(who, 'PATCH', `${org()}/spec-projects/${p.id}/feedback-form`, body)
    for (let i = 0; i < 2; i++) expect((await say(P.editor, { intro: ' Tell us more. ', was: { intro: null } })).status).toBe(200)
    const late = await say(P.admin, { intro: 'Write to us.', allowAnonymous: false, was: { intro: null } })
    expect([late.status, late.body.error.details]).toEqual([409, { reason: 'changed_meanwhile', now: { intro: 'Tell us more.' } }])
    expect((await call(P.editor, 'GET', `${org()}/spec-projects/${p.id}/feedback-form`)).body).toMatchObject({ intro: 'Tell us more.', allowAnonymous: true })
    expect((await say(P.admin, { intro: 'Write to us.', was: { intro: 'Tell us more.' } })).body.intro).toBe('Write to us.')
    expect((await say(P.editor, { intro: '' })).body.intro).toBeNull()
    expect((await say(P.editor, { was: { intro: null } })).status).toBe(400)
  })
})

// ---- triage ----

describe('triage (A4, A11, C5)', () => {
  let p: Project
  let other: Project
  const ids: string[] = []

  beforeAll(async () => {
    p = await project()
    other = await project()
    for (let i = 1; i <= 6; i++) ids.push((await submit(P.editor, p, item(i))).body.item.id)
    tick()
  })

  test('who may do what: Viewers read and are 403 on triage, people without a role and other organisations 404, signed out 401', async () => {
    const id = ids[0]!
    const fresh = (await getItem(P.editor, id)).body.item
    expect((await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/feedback`)).status).toBe(200)
    expect((await getItem(P.viewer, id)).status).toBe(200)
    expect((await patch(P.viewer, id, { status: 'planned', updatedAt: fresh.updatedAt })).status).toBe(403)
    expect((await call(P.viewer, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: 'x' })).status).toBe(403)
    for (const who of [P.stranger, P.outsider]) {
      expect((await call(who, 'GET', `${org()}/spec-projects/${p.id}/feedback`)).status).toBe(404)
      expect((await getItem(who, id)).status).toBe(404)
      expect((await patch(who, id, { status: 'planned', updatedAt: fresh.updatedAt })).status).toBe(404)
      expect((await submit(who, p, item(9))).status).toBe(404)
    }
    // an organisation owner and admin are the project's admins
    expect((await getItem(P.owner, id)).status).toBe(200)
    expect((await getItem(P.admin, id)).status).toBe(200)
    expect((await getItem(P.editor, id)).body.item.status).toBe('new')

    // every member route, signed out
    const paths: Record<string, string> = {
      ':projectId': p.id,
      ':itemId': id,
      ':themeId': Bun.randomUUIDv7(),
      ':linkId': Bun.randomUUIDv7(),
      ':quoteId': Bun.randomUUIDv7(),
      ':orgId': A,
      ':token': p.token,
    }
    const problems: string[] = []
    for (const [routeId, route] of Object.entries(SPECS_FEEDBACK_ROUTES)) {
      if (route.auth === 'public') continue
      const path = route.path.replace(/:[a-zA-Z]+/g, (m) => paths[m] ?? m)
      const answer = await call(null, route.method, path, route.method === 'GET' || route.method === 'DELETE' ? undefined : {})
      if (answer.status !== 401) problems.push(`${routeId}: ${answer.status}`)
    }
    expect(problems).toEqual([])
  })

  test('a theme makes a new item triaged; status; duplicates; the audit row names the fields only', async () => {
    const theme = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: 'Export', description: 'People want exports.' })).body.theme
    const [a, b, d] = [ids[1]!, ids[2]!, ids[3]!]
    const at = async (id: string) => (await getItem(P.editor, id)).body.item

    let r = await patch(P.editor, a, { themeId: theme.id, updatedAt: (await at(a)).updatedAt })
    expect([r.status, r.body.item.status, r.body.item.theme.key]).toEqual([200, 'triaged', theme.key])
    tick()
    r = await patch(P.editor, a, { status: 'planned', updatedAt: r.body.item.updatedAt })
    expect([r.status, r.body.item.status]).toEqual([200, 'planned'])
    tick()
    // a theme on an item that is no longer new keeps its status
    r = await patch(P.editor, a, { themeId: null, updatedAt: r.body.item.updatedAt })
    expect([r.body.item.status, r.body.item.theme]).toEqual(['planned', null])
    tick()

    // duplicates: of itself, of another project's item, a loop, without a target
    const inOther = (await submit(P.editor, other, item(1))).body.item.id
    const bad = async (body: Record<string, unknown>, id = b) => {
      const answer = await patch(P.editor, id, { ...body, updatedAt: (await at(id)).updatedAt })
      return [answer.status, answer.body.error?.details?.[0]?.path]
    }
    expect(await bad({ duplicateOf: b })).toEqual([400, 'body.duplicateOf'])
    expect(await bad({ duplicateOf: inOther })).toEqual([400, 'body.duplicateOf'])
    expect(await bad({ duplicateOf: Bun.randomUUIDv7() })).toEqual([400, 'body.duplicateOf'])
    expect(await bad({ status: 'duplicate' })).toEqual([400, 'body.duplicateOf'])
    expect(await bad({ status: 'planned', duplicateOf: d })).toEqual([400, 'body.status'])
    expect(await bad({ themeId: Bun.randomUUIDv7() })).toEqual([400, 'body.themeId'])
    r = await patch(P.editor, b, { duplicateOf: d, updatedAt: (await at(b)).updatedAt })
    expect([r.status, r.body.item.status, r.body.item.duplicateOf.key]).toEqual([200, 'duplicate', (await at(d)).key])
    tick()
    // d duplicate of b would close a loop; a chain d -> c -> b is fine only without the loop
    expect(await bad({ duplicateOf: b }, d)).toEqual([400, 'body.duplicateOf'])
    // clearing the duplicate makes it triaged; another status clears it too
    r = await patch(P.editor, b, { duplicateOf: null, updatedAt: r.body.item.updatedAt })
    expect([r.body.item.status, r.body.item.duplicateOf]).toEqual(['triaged', null])
    tick()
    r = await patch(P.editor, b, { duplicateOf: d, updatedAt: r.body.item.updatedAt })
    tick()
    r = await patch(P.editor, b, { status: 'done', updatedAt: r.body.item.updatedAt })
    expect([r.body.item.status, r.body.item.duplicateOf]).toEqual(['done', null])
    tick()

    // the same status again: nothing changes, no audit row
    const before = (await auditRows(w.t.admin, A, 'feedback.item_updated')).length
    const same = await patch(P.editor, b, { status: 'done', updatedAt: r.body.item.updatedAt })
    expect([same.status, same.body.item.updatedAt]).toEqual([200, r.body.item.updatedAt])
    const audit = await auditRows(w.t.admin, A, 'feedback.item_updated')
    expect(audit.length).toBe(before)
    for (const row of audit) {
      expect(Object.keys(row.details).sort()).toEqual(['fields', 'number', 'project_id', 'status'])
      expect([row.actor_type, row.target_type]).toEqual(['user', 'feedback_item'])
    }
    expect(audit.filter((row) => row.target_id === b).map((row) => row.details.fields)).toEqual([['status', 'duplicateOf'], ['status', 'duplicateOf'], ['status', 'duplicateOf'], ['status', 'duplicateOf']])
  })

  test('two people save the same item at once: one wins, the other gets 409 version_conflict with the item as it is, nothing lost (A4)', async () => {
    const id = ids[4]!
    const seen = (await getItem(P.editor, id)).body.item
    tick()
    const [one, two] = await Promise.all([
      patch(P.editor, id, { status: 'planned', updatedAt: seen.updatedAt }),
      patch(P.editor2, id, { status: 'declined', updatedAt: seen.updatedAt }),
    ])
    const statuses = [one.status, two.status].sort()
    expect(statuses).toEqual([200, 409])
    const winner = one.status === 200 ? one : two
    const loser = one.status === 200 ? two : one
    expect(loser.body.error.code).toBe('version_conflict')
    expect(loser.body.error.details.current.status).toBe(winner.body.item.status)
    expect(loser.body.error.details.current.updatedAt).toBe(winner.body.item.updatedAt)
    expect((await getItem(P.editor, id)).body.item.status).toBe(winner.body.item.status)
    // the loser saves again on what it got: it works
    tick()
    const retry = await patch(loser === one ? P.editor : P.editor2, id, { status: 'triaged', updatedAt: loser.body.error.details.current.updatedAt })
    expect([retry.status, retry.body.item.status]).toEqual([200, 'triaged'])
    // within the same millisecond, a second change still gets a new updatedAt (no clock move here)
    const first = await patch(P.editor, id, { status: 'planned', updatedAt: retry.body.item.updatedAt })
    const second = await patch(P.editor, id, { status: 'done', updatedAt: retry.body.item.updatedAt })
    expect([first.status, second.status]).toEqual([200, 409])
    expect(first.body.item.updatedAt).not.toBe(retry.body.item.updatedAt)
  })

  test('the inbox: filters by status, theme, none, source and a search; pages by cursor', async () => {
    const theme = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: 'Search' })).body.theme
    const id = ids[5]!
    await patch(P.editor, id, { themeId: theme.id, updatedAt: (await getItem(P.editor, id)).body.item.updatedAt })
    const list = async (q: string) => (await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/feedback?${q}`)).body
    expect((await list(`theme=${theme.id}`)).items.map((i: { id: string }) => i.id)).toEqual([id])
    expect((await list('theme=none')).items.every((i: { theme: unknown }) => i.theme === null)).toBe(true)
    expect((await list('status=new')).items.every((i: { status: string }) => i.status === 'new')).toBe(true)
    expect((await list('source=api')).items).toEqual([])
    expect((await list('query=feedback%205')).items.map((i: { key: string }) => i.key)).toEqual(['FB-5'])
    expect((await list('query=100%25')).items).toEqual([])
    // SHL-2: what came in during the last days, to the moment
    await w.t.admin`update feedback_items set created_at = ${new Date(w.clock.now - 7 * 86_400_000 - 1000)} where id = ${ids[0]!}`
    await w.t.admin`update feedback_items set created_at = ${new Date(w.clock.now - 7 * 86_400_000 + 60_000)} where id = ${ids[1]!}`
    const all = (await list('limit=100')).items.map((i: { id: string }) => i.id)
    expect((await list('limit=100&days=7')).items.map((i: { id: string }) => i.id)).toEqual(all.filter((i: string) => i !== ids[0]))
    expect((await list('limit=100&days=8')).items.length).toBe(all.length)
    for (const days of ['0', '367', '1.5', 'week']) expect([days, (await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/feedback?days=${days}`)).status]).toEqual([days, 400])
    // a key finds its item whatever its text says, in any case; a key of no item finds nothing
    expect((await list('query=fb-3')).items.map((i: { key: string }) => i.key)).toEqual(['FB-3'])
    expect((await list('query=%20FB-3%20')).items.map((i: { key: string }) => i.key)).toEqual(['FB-3'])
    expect((await list('query=FB-999999')).items).toEqual([])
    const page1 = await list('limit=2')
    expect(page1.items.length).toBe(2)
    const page2 = await list(`limit=2&cursor=${page1.nextCursor}`)
    expect(page2.items[0].number).toBe(page1.items[1].number - 1)
    expect((await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/feedback?cursor=bm90IGEgY3Vyc29y`)).status).toBe(400)
  })

  test('EAS-3: what stands around an item is what the list says, with each filter; an item that left the list keeps its place, and one that came counts', async () => {
    const own = await project()
    const theme = (await call(P.editor, 'POST', `${org()}/spec-projects/${own.id}/themes`, { title: 'Basket' })).body.theme
    const items: { id: string; key: string; updatedAt: string }[] = []
    for (let n = 1; n <= 13; n++) items.push((await submit(n % 4 === 0 ? P.admin : P.editor, own, { ...item(n), ...(n % 3 === 0 ? { body: 'The basket was empty.' } : {}) })).body.item)
    const change = async (n: number, body: object) => {
      const answer = await patch(P.editor, items[n - 1]!.id, { ...body, updatedAt: (await getItem(P.editor, items[n - 1]!.id)).body.item.updatedAt })
      expect(answer.status).toBe(200)
    }
    for (const n of [2, 5, 6, 9]) await change(n, { themeId: theme.id })
    for (const n of [3, 6]) await change(n, { status: 'declined' })
    const read = async (path: string, who = P.viewer) => call(who, 'GET', `${org()}/spec-projects/${own.id}/${path}`)
    const keysOf = (list: { key: string }[]) => list.map(({ key }) => key)
    for (const filter of ['', 'status=new', 'status=declined', 'theme=none', `theme=${theme.id}`, 'query=basket', 'status=new&theme=none&query=basket', 'days=3', 'source=member', 'source=api']) {
      const list = keysOf((await read(`feedback?limit=100&${filter}`)).body.items)
      if (filter !== 'source=api') expect([filter, list.length > 0]).toEqual([filter, true])
      for (let n = 1; n <= 13; n++) {
        const around = (await read(`feedback-around?at=FB-${n}&each=3&${filter}`)).body
        const newer = list.filter((key) => Number(key.slice(3)) > n)
        const older = list.filter((key) => Number(key.slice(3)) < n)
        expect([filter, n, around.total, around.ahead, around.isIn, keysOf(around.previous), keysOf(around.next)]).toEqual([filter, n, list.length, newer.length, list.includes(`FB-${n}`), newer.slice(-3).reverse(), older.slice(0, 3)])
      }
    }
    // read as the fourth of the new ones, then closed: the next one takes its place, and one less is left
    const before = (await read('feedback-around?at=FB-10&status=new')).body
    expect(before).toMatchObject({ isIn: true, next: [{ id: items[7]!.id, key: 'FB-8', title: 'Feedback 8' }, { key: 'FB-7' }, { key: 'FB-4' }, { key: 'FB-1' }] })
    await change(10, { status: 'done' })
    const after = (await read('feedback-around?at=FB-10&status=new')).body
    expect(after).toEqual({ ...before, isIn: false, total: before.total - 1 })
    await submit(P.editor, own, item(14))
    expect((await read('feedback-around?at=FB-8&status=new')).body).toMatchObject({ isIn: true, total: before.total, ahead: before.ahead + 1 })

    // what people said in a theme has an order of its own, the quoted ones first
    const themeId = theme.id
    for (const n of [9, 1]) expect((await call(P.editor, 'POST', `${org()}/themes/${themeId}/quotes`, { itemId: items[n - 1]!.id, text: n === 9 ? 'The' : 'Bod', start: 0, end: 3 })).status).toBe(201)
    const said = keysOf((await call(P.viewer, 'GET', `${org()}/themes/${themeId}/reports?limit=50`)).body.items)
    expect(said).toEqual(['FB-9', 'FB-1', 'FB-5', 'FB-2'])
    for (let n = 1; n <= 14; n++) {
      const [key, around] = [`FB-${n}`, (await read(`feedback-around?at=FB-${n}&each=2&saidIn=${themeId}`)).body]
      const place = said.indexOf(key)
      // FB-6 is declined, and the others stand elsewhere: their place is among the ones without a quote
      const ahead = place >= 0 ? place : 2 + [5, 2].filter((other) => other > n).length
      const rest = place >= 0 ? said.toSpliced(place, 1) : said
      expect([key, around]).toMatchObject([key, { total: 4, ahead, isIn: place >= 0, previous: rest.slice(Math.max(0, ahead - 2), ahead).reverse().map((one) => ({ key: one })), next: rest.slice(ahead, ahead + 2).map((one) => ({ key: one })) }])
    }
    expect((await read(`feedback-around?at=FB-9&saidIn=${crypto.randomUUID()}`)).body).toEqual({ total: 0, ahead: 0, isIn: false, previous: [], next: [] })
    expect((await read(`feedback-around?at=FB-9&saidIn=${themeId}&status=new`)).status).toBe(400)

    // a place that no item has (any more) is still a place, and nobody else learns that there is one
    expect((await read('feedback-around?at=FB-999999&each=1')).body).toMatchObject({ isIn: false, ahead: 0, total: 14, previous: [], next: [{ key: 'FB-14' }] })
    for (const wrong of ['', 'at=FB-0', 'at=fb-1', 'at=SHOP-1', 'at=FB-1&each=0', 'at=FB-1&each=21', 'at=FB-1&limit=5', 'at=FB-1&status=open']) expect([wrong, (await read(`feedback-around?${wrong}`)).status]).toEqual([wrong, 400])
    for (const who of [P.stranger, P.outsider]) expect((await read('feedback-around?at=FB-1', who)).status).toBe(404)
  })
})

// ---- themes, work items, specs, links ----

describe('themes, work items, specs and links (A10)', () => {
  test('Create work item: the theme title, its description, the keys of its items and the link back; the theme shows the link', async () => {
    const p = await project()
    const theme = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: 'CSV export', description: '  People want a CSV export.  ' })).body.theme
    expect(theme).toMatchObject({ key: 'THM-1', title: 'CSV export', description: 'People want a CSV export.', status: 'open' })
    const keys: string[] = []
    for (let i = 1; i <= 3; i++) {
      const made = (await submit(P.editor, p, item(i))).body.item
      keys.push(made.key)
      await patch(P.editor, made.id, { themeId: theme.id, updatedAt: (await getItem(P.editor, made.id)).body.item.updatedAt })
    }
    expect((await call(P.viewer, 'POST', `${org()}/themes/${theme.id}/work-items`)).status).toBe(403)
    const made = await call(P.editor, 'POST', `${org()}/themes/${theme.id}/work-items`)
    expect(made.status).toBe(201)
    expect(made.body.workItem.key).toBe(`${p.key}-1`)
    expect(made.body.link).toMatchObject({ fromKind: 'theme', fromId: theme.id, toKind: 'work_item', toId: made.body.workItem.id, key: `${p.key}-1`, title: 'CSV export' })
    const [wi] = (await w.t.admin`select title, type, purpose from work_items where id = ${made.body.workItem.id}`) as Array<{ title: string; type: string; purpose: string }>
    expect(wi!.title).toBe('CSV export')
    expect(wi!.type).toBe('feature')
    expect(wi!.purpose).toContain('People want a CSV export.')
    expect(wi!.purpose).toContain(`From feedback theme [THM-1](http://localhost:8080/o/${c.orgA.slug}/specs/${p.key}/feedback/themes/THM-1).`)
    expect(wi!.purpose).toContain(`Feedback items (3): ${keys.join(', ')}.`)
    const detail = (await call(P.viewer, 'GET', `${org()}/themes/${theme.id}`)).body.theme
    expect(detail.links.map((l: { toKind: string; key: string }) => [l.toKind, l.key])).toEqual([['work_item', `${p.key}-1`]])
    expect(detail.counts).toMatchObject({ total: 3, triaged: 3 })
    const audit = (await auditRows(w.t.admin, A, 'feedback.link_added')).filter((r) => r.details.project_id === p.id)
    expect(audit.map((r) => r.details)).toEqual([{ project_id: p.id, from_kind: 'theme', from_id: theme.id, to_kind: 'work_item', to_id: made.body.workItem.id }])
  })

  test('Create spec: the theme title, then with its key when the name is taken or has no letters', async () => {
    const p = await project()
    const theme = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: 'Dark mode' })).body.theme
    const first = await call(P.editor, 'POST', `${org()}/themes/${theme.id}/specs`, {})
    expect([first.status, first.body.spec.slug, first.body.link.toKind]).toEqual([201, 'dark-mode', 'spec'])
    const second = await call(P.editor, 'POST', `${org()}/themes/${theme.id}/specs`, { type: 'bugfix' })
    expect(second.status).toBe(201)
    expect(second.body.spec.slug).toContain('thm-1')
    const symbols = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: '!!!' })).body.theme
    const third = await call(P.editor, 'POST', `${org()}/themes/${symbols.id}/specs`, {})
    expect(third.status).toBe(201)
    expect(third.body.spec.slug).toContain('thm-2')
    expect((await call(P.viewer, 'POST', `${org()}/themes/${theme.id}/specs`, {})).status).toBe(403)
    const links = (await call(P.editor, 'GET', `${org()}/themes/${theme.id}`)).body.theme.links
    expect(links.map((l: { toKind: string }) => l.toKind)).toEqual(['spec', 'spec'])
  })

  test('themes: the title limit, status changes and the list by status', async () => {
    const p = await project()
    const long = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: 'a'.repeat(201) })
    expect([long.status, long.body.error.details.field]).toEqual([422, 'body.title'])
    const theme = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: 'Speed' })).body.theme
    const shipped = await call(P.editor, 'PATCH', `${org()}/themes/${theme.id}`, { status: 'shipped', title: 'Speed up' })
    expect([shipped.status, shipped.body.theme.status, shipped.body.theme.title]).toEqual([200, 'shipped', 'Speed up'])
    expect((await call(P.viewer, 'PATCH', `${org()}/themes/${theme.id}`, { status: 'open' })).status).toBe(403)
    expect((await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/themes?status=shipped`)).body.items.map((t: { id: string }) => t.id)).toEqual([theme.id])
    expect((await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/themes?status=open`)).body.items).toEqual([])
    const audit = (await auditRows(w.t.admin, A, 'feedback.theme_updated')).filter((r) => r.target_id === theme.id)
    expect(audit.map((r) => r.details)).toEqual([{ project_id: p.id, number: 1, fields: ['title', 'status'], status: 'shipped' }])
    expect(JSON.stringify(audit)).not.toContain('Speed')
  })

  test('a theme’s work item and spec: two people who press at one moment make one, and the second is told; whoever sees it may make another one', async () => {
    const p = await project()
    const theme = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: 'At once' })).body.theme
    const links = async (kind: string) => (await call(P.editor, 'GET', `${org()}/themes/${theme.id}`)).body.theme.links.filter((l: { toKind: string }) => l.toKind === kind).map((l: { id: string }) => l.id) as string[]
    for (const [path, kind] of [['work-items', 'work_item'], ['specs', 'spec']] as const) {
      const make = (who: typeof P.editor, body: Record<string, unknown>) => call(who, 'POST', `${org()}/themes/${theme.id}/${path}`, body)
      const both = await Promise.all([P.editor, P.owner].map((who) => make(who, { seen: [] })))
      expect(both.map((r) => r.status).sort()).toEqual([201, 409])
      expect(both.find((r) => r.status === 409)!.body.error).toMatchObject({ code: 'conflict', details: { reason: 'made_meanwhile' } })
      const shown = await links(kind)
      expect(shown).toHaveLength(1)
      expect((await make(P.owner, { seen: shown })).status).toBe(201)
      // without `seen` (a script of before) a further one is made, as always
      expect((await make(P.owner, {})).status).toBe(201)
      expect(await links(kind)).toHaveLength(3)
    }
  })

  test('links: an item to a work item once; another project’s work item 404; removing it', async () => {
    const p = await project()
    const other = await project()
    const id = (await submit(P.editor, p, item(1))).body.item.id
    const theme = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: 'Links' })).body.theme
    const wi = (await call(P.editor, 'POST', `${org()}/themes/${theme.id}/work-items`)).body.workItem
    const otherTheme = (await call(P.editor, 'POST', `${org()}/spec-projects/${other.id}/themes`, { title: 'Elsewhere' })).body.theme
    const otherWi = (await call(P.editor, 'POST', `${org()}/themes/${otherTheme.id}/work-items`)).body.workItem
    const link = (body: Record<string, unknown>, who = P.editor) => call(who, 'POST', `${org()}/feedback-links`, body)
    const first = await link({ fromKind: 'item', fromId: id, toKind: 'work_item', toId: wi.id })
    const again = await link({ fromKind: 'item', fromId: id, toKind: 'work_item', toId: wi.id })
    expect([first.status, again.status]).toEqual([201, 201])
    expect(again.body.link.id).toBe(first.body.link.id)
    expect((await link({ fromKind: 'item', fromId: id, toKind: 'work_item', toId: otherWi.id })).status).toBe(404)
    expect((await link({ fromKind: 'item', fromId: id, toKind: 'spec', toId: Bun.randomUUIDv7() })).status).toBe(404)
    expect((await link({ fromKind: 'item', fromId: id, toKind: 'work_item', toId: wi.id }, P.viewer)).status).toBe(403)
    expect((await getItem(P.viewer, id)).body.item.links.map((l: { key: string }) => l.key)).toEqual([wi.key])
    const added = (await auditRows(w.t.admin, A, 'feedback.link_added')).filter((r) => r.details.from_id === id)
    expect(added.length).toBe(1)
    expect((await call(P.viewer, 'DELETE', `${org()}/feedback-links/${first.body.link.id}`)).status).toBe(403)
    const removed = await call(P.editor, 'DELETE', `${org()}/feedback-links/${first.body.link.id}`)
    expect([removed.status, removed.body]).toEqual([200, { deleted: true }])
    expect((await call(P.editor, 'DELETE', `${org()}/feedback-links/${first.body.link.id}`)).status).toBe(404)
    expect((await getItem(P.viewer, id)).body.item.links).toEqual([])
  })

  test('WI-7: an item and a theme link an https address with an optional title, once; it shows with no key and is removed; the audit holds no address', async () => {
    const p = await project()
    const id = (await submit(P.editor, p, item(1))).body.item.id
    const theme = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: 'Outside' })).body.theme
    const link = (body: Record<string, unknown>, who = P.editor) => call(who, 'POST', `${org()}/feedback-links`, body)
    const first = await link({ fromKind: 'item', fromId: id, toKind: 'external', url: 'https://support.example.com/case/77', title: ' Case 77 ' })
    expect(first.status).toBe(201)
    expect(first.body.link).toMatchObject({ fromKind: 'item', fromId: id, toKind: 'external', toId: null, key: null, title: 'Case 77', url: 'https://support.example.com/case/77' })
    // the same address typed another way is the same link
    const again = await link({ fromKind: 'item', fromId: id, toKind: 'external', url: 'HTTPS://SUPPORT.example.com:443/case/77' })
    expect([again.status, again.body.link.id, again.body.link.title]).toEqual([201, first.body.link.id, 'Case 77'])
    const onTheme = await link({ fromKind: 'theme', fromId: theme.id, toKind: 'external', url: 'https://www.figma.com/file/abc' })
    expect([onTheme.status, onTheme.body.link.title, onTheme.body.link.url]).toEqual([201, null, 'https://www.figma.com/file/abc'])
    // the item and the theme pages show them, beside a work item link
    const wi = (await call(P.editor, 'POST', `${org()}/themes/${theme.id}/work-items`)).body.workItem
    expect((await link({ fromKind: 'item', fromId: id, toKind: 'work_item', toId: wi.id })).status).toBe(201)
    const shown = (await getItem(P.viewer, id)).body.item.links as Array<{ toKind: string; url: string | null; key: string | null }>
    expect(shown.map((l) => [l.toKind, l.url, l.key])).toEqual([
      ['external', 'https://support.example.com/case/77', null],
      ['work_item', null, wi.key],
    ])
    const themeLinks = (await call(P.viewer, 'GET', `${org()}/themes/${theme.id}`)).body.theme.links as Array<{ toKind: string }>
    expect(themeLinks.map((l) => l.toKind).sort()).toEqual(['external', 'work_item'])
    // audit rows name the kind, never the address
    const added = (await auditRows(w.t.admin, A, 'feedback.link_added')).filter((r) => r.details.from_id === id || r.details.from_id === theme.id)
    expect(added.filter((r) => r.details.to_kind === 'external').map((r) => r.details.to_id)).toEqual([null, null])
    expect(JSON.stringify(added)).not.toContain('example.com')
    expect(JSON.stringify(added)).not.toContain('figma')
    // a Viewer may not remove it; an Editor may, once
    expect((await call(P.viewer, 'DELETE', `${org()}/feedback-links/${first.body.link.id}`)).status).toBe(403)
    expect((await call(P.editor, 'DELETE', `${org()}/feedback-links/${first.body.link.id}`)).status).toBe(200)
    expect((await call(P.editor, 'DELETE', `${org()}/feedback-links/${first.body.link.id}`)).status).toBe(404)
    const removed = (await auditRows(w.t.admin, A, 'feedback.link_removed')).filter((r) => r.details.from_id === id)
    expect(removed.map((r) => [r.details.to_kind, r.details.to_id])).toEqual([['external', null]])
    expect((await getItem(P.viewer, id)).body.item.links.map((l: { toKind: string }) => l.toKind)).toEqual(['work_item'])
  })

  test('WI-7: http, javascript:, a user name, no host and bad titles are refused (400); Viewers and another organisation may not link; the 21st address is 422', async () => {
    const p = await project()
    const id = (await submit(P.editor, p, item(1))).body.item.id
    const theme = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: 'Full' })).body.theme
    const link = (body: Record<string, unknown>, who = P.editor) => call(who, 'POST', `${org()}/feedback-links`, body)
    const base = { fromKind: 'item', fromId: id, toKind: 'external' }
    for (const extra of [
      { url: 'http://support.example.com/case/1' },
      { url: 'javascript:alert(1)' },
      { url: 'data:text/html,hi' },
      { url: 'https://user:pw@example.com/' },
      { url: 'https://' },
      { url: 'https://example.com/a b' },
      { url: 'x'.repeat(3000) },
      {},
      { url: 'https://example.com/', title: '' },
      { url: 'https://example.com/', title: 'x'.repeat(201) },
      { url: 'https://example.com/', title: 'a\u0007b' },
      { url: 'https://example.com/', toId: Bun.randomUUIDv7() },
    ]) {
      const res = await link({ ...base, ...extra })
      expect([JSON.stringify(extra).slice(0, 60), res.status, res.body.error?.code]).toEqual([JSON.stringify(extra).slice(0, 60), 400, 'validation_failed'])
    }
    // a spec or work item link still needs its id
    expect((await link({ fromKind: 'item', fromId: id, toKind: 'work_item', url: 'https://example.com/' })).status).toBe(400)
    expect(((await w.t.admin`select id from feedback_links where from_id = ${id}`) as unknown[]).length).toBe(0)
    expect((await link({ ...base, url: 'https://example.com/' }, P.viewer)).status).toBe(403)
    expect((await link({ ...base, url: 'https://example.com/' }, P.outsider)).status).toBe(404)
    expect((await call(P.outsider, 'POST', `${org(B)}/feedback-links`, { ...base, url: 'https://example.com/' })).status).toBe(404)
    // 20 addresses on a theme, then 422; a work item link is not counted, and an address already linked answers its link
    const wi = (await call(P.editor, 'POST', `${org()}/themes/${theme.id}/work-items`)).body.workItem
    for (let i = 0; i < 20; i++) expect((await link({ fromKind: 'theme', fromId: theme.id, toKind: 'external', url: `https://example.com/t/${i}` })).status).toBe(201)
    const over = await link({ fromKind: 'theme', fromId: theme.id, toKind: 'external', url: 'https://example.com/t/20' })
    expect([over.status, over.body.error.code, over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'external_links_per_theme', max: 20 }])
    expect((await link({ fromKind: 'theme', fromId: theme.id, toKind: 'external', url: 'https://example.com/t/7' })).status).toBe(201)
    expect((await call(P.editor, 'GET', `${org()}/themes/${theme.id}`)).body.theme.links.filter((l: { toKind: string }) => l.toKind === 'work_item').map((l: { toId: string }) => l.toId)).toEqual([wi.id])
    // the item's own count is separate
    for (let i = 0; i < 20; i++) expect((await link({ ...base, url: `https://example.com/i/${i}` })).status).toBe(201)
    const itemOver = await link({ ...base, url: 'https://example.com/i/20' })
    expect([itemOver.status, itemOver.body.error.details]).toEqual([422, { limit: 'external_links_per_feedback_item', max: 20 }])
    // the table refuses an external row without an address, or one with a target id (whatever writes it)
    await expect(w.t.admin`insert into feedback_links (id, org_id, project_id, from_kind, from_id, to_kind) values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, 'item', ${id}, 'external')`).rejects.toThrow()
    await expect(w.t.admin`insert into feedback_links (id, org_id, project_id, from_kind, from_id, to_kind, to_id, url) values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, 'item', ${id}, 'external', ${wi.id}, 'https://example.com/')`).rejects.toThrow()
    await expect(w.t.admin`insert into feedback_links (id, org_id, project_id, from_kind, from_id, to_kind, url) values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, 'item', ${id}, 'external', 'http://example.com/')`).rejects.toThrow()
    await expect(w.t.admin`insert into feedback_links (id, org_id, project_id, from_kind, from_id, to_kind, to_id, url) values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, 'item', ${id}, 'work_item', ${wi.id}, 'https://example.com/')`).rejects.toThrow()
  })
})

// ---- privacy ----

describe('privacy (A16, A17, C11, C12)', () => {
  test('the sender’s address is in no table; audit rows, activity and log lines hold no title, body, name or email; /metrics has no ids (A16)', async () => {
    const p = await project()
    const run = Date.now().toString(36)
    const secret = { title: `Unique title ${run}`, body: `Unique body ${run}`, name: `Unique Name ${run}`, email: `unique-${run}@example.com` }
    const ip = '203.0.113.77'
    expect((await formPost(p, secret, { ip })).status).toBe(201)
    const { token } = await mint(P.owner, ['feedback:write'])
    // (from another address: PLT-14 records where a token was last used, which is not this module's to change)
    expect((await call(null, 'POST', `${org()}/spec-projects/${p.id}/feedback`, { title: secret.title, body: secret.body }, bearer(token))).status).toBe(201)

    const tables = (await w.t.admin`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`) as Array<{ table_name: string }>
    const holding = async (needle: string) => {
      const out: string[] = []
      for (const { table_name } of tables) {
        const rows = (await w.t.admin.unsafe(`select count(*)::int as n from "${table_name}" t where t::text like $1`, [`%${needle}%`])) as Array<{ n: number }>
        if ((rows[0]?.n ?? 0) > 0) out.push(table_name)
      }
      return out
    }
    expect(await holding(ip)).toEqual([])
    for (const value of Object.values(secret)) expect({ value, tables: await holding(value) }).toEqual({ value, tables: ['feedback_items'] })

    // the log lines of the feedback module: ids, sources and reasons only (the access line carries the address, as every access line does)
    const lines = w.logs().filter((e) => String((e as { event?: string }).event ?? '').startsWith('feedback.'))
    expect(lines.length).toBeGreaterThan(0)
    const text = JSON.stringify(lines)
    for (const value of [ip, ...Object.values(secret)]) expect(text).not.toContain(value)
    // no line of the app holds the form's link token (the access line names the route, not the path)
    expect(JSON.stringify(w.logs())).not.toContain(p.token)

    // /metrics: no id in any label of the feedback metrics or the feedback routes
    const metrics = w.deps.metrics.registry.render()
    const feedbackLines = metrics.split('\n').filter((l) => l.includes('feedback'))
    expect(feedbackLines.length).toBeGreaterThan(0)
    expect(feedbackLines.filter((l) => UUID_RE.test(l) || l.includes(p.token))).toEqual([])
  })

  test('a deleted member shows as a deleted user, and the item stays (C11)', async () => {
    const p = await project()
    const id = (await submit(P.leaver, p, item(1))).body.item.id
    expect((await getItem(P.editor, id)).body.item.submitter).toMatchObject({ kind: 'member', userId: P.leaver.userId, deleted: false })
    expect(await deleteFeedbackPerson(w.t.db, P.leaver.userId)).toBe(1)
    expect((await getItem(P.editor, id)).body.item.submitter).toEqual({ kind: 'member', userId: null, displayName: null, deleted: true })
    expect((await itemsOf(p.id))[0]!.title).toBe('Feedback 1')
  })

  test('the organisation export holds each project’s items, themes and links; a person’s export holds what they sent (C12)', async () => {
    const p = await project()
    expect((await formPost(p, { ...item(1), name: 'Ada', email: 'ada@example.com' })).status).toBe(201)
    const mine = (await submit(P.viewer, p, item(2))).body.item.id
    const theme = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title: 'Exported' })).body.theme
    await call(P.editor, 'POST', `${org()}/themes/${theme.id}/work-items`)
    expect((await call(P.editor, 'POST', `${org()}/feedback-links`, { fromKind: 'theme', fromId: theme.id, toKind: 'external', url: 'https://example.com/exported', title: 'Exported page' })).status).toBe(201)

    const run = async (fn: (ctx: ExportPartContext) => Promise<void>, kind: 'org' | 'personal', orgId: string | null, userId: string) => {
      const files = new Map<string, unknown>()
      const counts: Record<string, number> = {}
      const ctx = {
        exportId: Bun.randomUUIDv7(),
        kind,
        orgId,
        userId,
        db: w.t.db,
        archive: { addJson: (path: string, v: unknown) => files.set(path, v), addRedactedJson: (path: string, v: unknown) => files.set(path, v), addText: (path: string, v: string) => files.set(path, v), addStream: () => undefined },
        count: (name: string, n: number) => {
          counts[name] = (counts[name] ?? 0) + n
        },
        note: () => undefined,
        log: log.logger,
        signal: new AbortController().signal,
        now: new Date(w.clock.now),
        deps: {},
      } as unknown as ExportPartContext
      await fn(ctx)
      return { files, counts }
    }
    const orgExport = await run(feedbackOrgPart, 'org', A, P.owner.userId)
    const items = orgExport.files.get(`specs/${p.key}/feedback.json`) as Array<Record<string, unknown>>
    expect(items.map((i) => [i.key, i.source])).toEqual([
      ['FB-1', 'web_form'],
      ['FB-2', 'member'],
    ])
    expect(items[0]!.submitter).toEqual({ kind: 'external', name: 'Ada', email: 'ada@example.com' })
    expect((orgExport.files.get(`specs/${p.key}/themes.json`) as Array<Record<string, unknown>>).map((t) => t.key)).toEqual(['THM-1'])
    expect((orgExport.files.get(`specs/${p.key}/feedback-links.json`) as Array<Record<string, unknown>>).map((l) => [l.toKind, l.url, l.title])).toEqual([
      ['work_item', null, null],
      ['external', 'https://example.com/exported', 'Exported page'],
    ])
    expect(orgExport.counts.feedbackItems).toBeGreaterThanOrEqual(2)
    expect(orgExport.counts.feedbackThemes).toBeGreaterThanOrEqual(1)

    const personal = await run(feedbackPersonalPart, 'personal', null, P.viewer.userId)
    const sent = personal.files.get('feedback.json') as Array<Record<string, unknown>>
    expect(sent.map((i) => i.id)).toContain(mine)
    expect(sent.every((i) => (i.submitter as { userId?: string }).userId === P.viewer.userId)).toBe(true)
    expect(sent.every((i) => !('themeId' in i))).toBe(true)
    expect(personal.counts.feedback).toBe(sent.length)
  })

  test('support finds an outsider’s items by email in any case and erases the name and email, with an audit row', async () => {
    const p = await project()
    const run = Date.now().toString(36)
    const email = `erase-me-${run}@example.com`
    expect((await formPost(p, { ...item(1), name: 'Erase Me', email })).status).toBe(201)
    expect((await formPost(p, { ...item(2), name: 'Erase Me', email: email.toUpperCase() })).status).toBe(201)
    expect((await formPost(p, { ...item(3), name: 'Keep Me', email: `keep-${run}@example.com` })).status).toBe(201)
    const found = await findFeedbackByEmail(w.t.db, ` ${email.toUpperCase()} `)
    expect(found.length).toBe(2)
    expect(found.every((f) => f.orgId === A)).toBe(true)
    expect(await eraseFeedbackSubmitter(w.t.db, w.deps.auditSink, email, { operator: 'support@nexgile.test', reason: 'TICKET-1' })).toBe(2)
    expect((await itemsOf(p.id)).map((r) => r.submitter)).toEqual([{ kind: 'external' }, { kind: 'external' }, { kind: 'external', name: 'Keep Me', email: `keep-${run}@example.com` }])
    expect(await findFeedbackByEmail(w.t.db, email)).toEqual([])
    const audit = await auditRows(w.t.admin, A, 'feedback.submitter_erased')
    expect(audit.map((r) => [r.actor_type, r.actor_id, r.details])).toEqual([['operator', 'support@nexgile.test', { items: 2, reason: 'TICKET-1' }]])
    expect(JSON.stringify(audit)).not.toContain(email)
  })

  // last: the sweep runs on the whole database at a clock a year on
  test('after 365 days the retention job removes an outsider’s name and email and keeps the item (A17)', async () => {
    const p = await project()
    expect((await formPost(p, { ...item(1), name: 'Old Sender', email: 'old@example.com' })).status).toBe(201)
    const registry = new JobRegistry()
    registerFeedbackJobs(registry, { retentionDays: 365 })
    const job = registry.get(FEEDBACK_RETENTION_JOB)!
    expect(job.schedule).toEqual({ everySeconds: 86_400 })
    const ctx = (nowMs: number) => ({
      jobId: Bun.randomUUIDv7(),
      kind: FEEDBACK_RETENTION_JOB,
      orgId: null,
      attempt: 1,
      maxAttempts: 3,
      log: log.logger,
      signal: new AbortController().signal,
      db: w.t.db,
      queue: null as never,
      now: () => new Date(nowMs),
    })
    // 364 days on: nothing changes
    await job.handler({}, ctx(w.clock.now + 364 * DAY_MS))
    expect((await itemsOf(p.id))[0]!.submitter).toEqual({ kind: 'external', name: 'Old Sender', email: 'old@example.com' })
    await job.handler({}, ctx(w.clock.now + 366 * DAY_MS))
    const [row] = await itemsOf(p.id)
    expect(row!.submitter).toEqual({ kind: 'external' })
    expect([row!.title, row!.body]).toEqual(['Feedback 1', 'Body of feedback 1.'])
    expect(log.lines.some((l) => l.includes('"event":"feedback.retention"'))).toBe(true)
    // members' items are not touched
    const members = (await w.t.admin`select count(*)::int as n from feedback_items where org_id = ${A} and submitter->>'kind' = 'member' and submitter->>'userId' is not null`) as Array<{ n: number }>
    expect(members[0]!.n).toBeGreaterThan(0)
  })
})
