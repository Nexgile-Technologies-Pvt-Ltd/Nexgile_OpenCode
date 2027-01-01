/**
 * SPC-07 on PostgreSQL through a real Bun server and SPC-02's co-editing service: approve (the record, the `approval`
 * version, the lock seen on a live connection), the gates and stale revisions, `required: 2`, the policy and who may
 * approve, withdraw, Finish approval, reopen (the cascade, the unlock), accepting a suggestion on an approved document,
 * Quick specs, program sources, two approvers at once (100 runs), approving while two writers type (50 runs),
 * approvers who lose their rights, review requests and their notifications, the refusals and limits of the routes, and
 * the time of an approval of a 512 KB document. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SpecApprovals, SpecPhaseApprovalResult, type SpecPhase } from '@nexgile/platform-client'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import { currentPhase, parseWorkflowState, reopenPhase, type SpecFlow, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import * as Y from 'yjs'
import { oneAfterTheOther } from '../../../test/helpers/at-once.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { SpecsCollabConfig } from '../../config.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../server.ts'
import { approvalsEnv, approvePhaseOf, startApprovals, type ApprovalsEnv } from '../approvals.ts'
import { applyServerChange, startCollab, type CollabService } from '../collab/index.ts'
import { compactDocument } from '../collab/persistence.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { createSuggestion, suggestionsEnv, type SuggestionActor } from '../suggestions.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let servers: RunningServers
let service: CollabService
let stopApprovals: () => void
let env: ApprovalsEnv
let A = ''
let wsBase = ''
let projectId = ''
let sctx: SpecsContext
const ORIGIN = new URL(BASE).origin
const P = {} as Record<'owner' | 'admin' | 'editor' | 'editor2' | 'editor3' | 'commenter' | 'viewer' | 'outsider' | 'leaver', Person>

const config = (): SpecsCollabConfig => ({
  ...app.config.specsCollab,
  allowedOrigins: [ORIGIN],
  groupCommitMs: 20,
  roomUnloadMs: 200,
  materializeDebounceMs: 50,
  materializeMaxMs: 300,
  versionsAutoIdleSeconds: 3600,
  versionsAutoMaxSeconds: 3600,
  compactAfterUpdates: 100_000,
  compactAfterBytes: 64 * 1024 * 1024,
})

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'apv')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const k of ['editor2', 'editor3', 'commenter', 'leaver'] as const) {
    P[k] = await w.signIn(`apv-${k}-${run}@a.test`)
    await addMember(w, A, P[k], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Approvals', key: 'APV', description: 'SPC-07', visibility: 'private' })
      projectId = project.id
      for (const k of ['editor', 'editor2', 'editor3', 'leaver'] as const) await putMember(tx, sctx, actor, project.id, P[k].userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      await putMember(tx, sctx, actor, project.id, P.commenter.userId, 'commenter')
    },
    { userId: P.owner.userId },
  )
  app = w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  service = await startCollab({ db: w.t.db, config: config(), logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets, flags: w.deps.flags })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  wsBase = `ws://127.0.0.1:${servers.public.port}`
  env = approvalsEnv(app.deps)
  // main.ts: SPC-04's check on approved documents and the organisation removal hook
  stopApprovals = startApprovals(env)
}, 120_000)

afterAll(async () => {
  typing.stop = true
  for (const p of providers) p.destroy()
  stopApprovals?.()
  await service?.close()
  servers?.forceClose()
  // no note or reason is ever written to a log line
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  for (const t of secretTexts) expect(logs.includes(t)).toBe(false)
  await w?.close()
}, 60_000)

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
/** The log lines of an event (the world's server and this file's), parsed. */
const logged = (event: string) =>
  [...(app?.lines ?? []), ...(w?.lines ?? [])].filter((l) => l.includes(`"event":"${event}"`)).map((l) => JSON.parse(l) as Record<string, unknown>)
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(10)
  }
}

/** Notes and reasons (afterAll: none is in a log line). */
const secretTexts: string[] = []
const kept = (text: string) => (secretTexts.push(text), text)

interface Spec {
  id: string
  slug: string
  docs: Record<string, string>
}

let specs = 0
async function newSpec(flow: SpecFlow = 'requirements-first', markdown: Partial<Record<'requirements' | 'design' | 'tasks' | 'bugfix', string>> = {}): Promise<Spec> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const type = flow === 'bugfix' ? 'bugfix' : 'feature'
      const made = await createSpec(tx, sctx, actor, projectId, { name: `Approval spec ${++specs}`, type, flow, description: 'SPC-07', markdown })
      return { id: made.spec.id, slug: made.spec.slug, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
    },
    { userId: P.owner.userId },
  )
}

const specPath = (spec: Spec, rest: string, orgId = A) => `/api/v1/orgs/${orgId}/specs/${spec.id}${rest}`
const scalar = async <T = number>(q: Promise<unknown>, key = 'n') => ((await q) as Array<Record<string, T>>)[0]?.[key] as T
const revisionOf = (documentId: string) => scalar<number>(w.t.admin`select revision::int as n from spec_documents where id = ${documentId}`)
const lockOf = (documentId: string) => scalar<string>(w.t.admin`select lock as n from spec_documents where id = ${documentId}`)
const workflowOf = async (specId: string) => scalar<SpecWorkflowState>(w.t.admin`select workflow as n from specs where id = ${specId}`)

/** AC8: the stored workflow is a valid `SpecWorkflowState`: parsing it gives an equal object. */
async function expectValidWorkflow(specId: string): Promise<SpecWorkflowState> {
  const stored = await workflowOf(specId)
  expect(parseWorkflowState(stored)).toEqual(stored)
  return stored
}

async function approve(who: Person | null, spec: Spec, phase: SpecPhase, body?: Record<string, unknown>) {
  const res = await w.call(who, 'POST', specPath(spec, `/phases/${phase}/approve`), body ?? { revision: await revisionOf(spec.docs[phase] as string) })
  if (res.status === 200) {
    SpecPhaseApprovalResult.parse(res.body)
    await expectValidWorkflow(spec.id)
  }
  return res
}
const reopen = async (who: Person | null, spec: Spec, phase: SpecPhase, reason = 'Needs another look') => {
  const res = await w.call(who, 'POST', specPath(spec, `/phases/${phase}/reopen`), { reason: kept(reason) })
  if (res.status === 200) await expectValidWorkflow(spec.id)
  return res
}
const withdraw = (who: Person | null, spec: Spec, phase: SpecPhase) => w.call(who, 'POST', specPath(spec, `/phases/${phase}/approvals/withdraw`))
const finish = async (who: Person | null, spec: Spec, phase: SpecPhase) => {
  const res = await w.call(who, 'POST', specPath(spec, `/phases/${phase}/finish`))
  if (res.status === 200) await expectValidWorkflow(spec.id)
  return res
}
const policy = (who: Person | null, spec: Spec, body: Record<string, unknown>) => w.call(who, 'PATCH', specPath(spec, '/approval-policy'), body)
const approvals = async (who: Person, spec: Spec) => {
  const res = await w.call(who, 'GET', specPath(spec, '/approvals'))
  expect(res.status).toBe(200)
  return SpecApprovals.parse(res.body)
}
const openRows = async (specId: string, phase?: string) =>
  (await w.t.admin`select user_id::text as "userId", source from spec_phase_approvals where spec_id = ${specId} and withdrawn_at is null and (${phase ?? null}::text is null or phase = ${phase ?? null}::text) order by created_at`) as Array<{ userId: string; source: string }>
const allRows = async (specId: string) =>
  (await w.t.admin`select phase, user_id::text as "userId", withdraw_reason as reason, withdrawn_by::text as "withdrawnBy" from spec_phase_approvals where spec_id = ${specId} order by created_at, id`) as Array<{ phase: string; userId: string; reason: string | null; withdrawnBy: string | null }>
const activityOf = async (specId: string) =>
  (await w.t.admin`select verb, source, actor_user_id::text as actor, event_type as "eventType", document_id::text as "documentId", data from spec_activity where spec_id = ${specId} and verb like 'specs.phase.%' or (spec_id = ${specId} and verb like 'specs.approval_policy.%') order by id`) as Array<{
    verb: string
    source: string
    actor: string | null
    eventType: string | null
    documentId: string | null
    data: Record<string, unknown>
  }>
const notificationsOf = async (userId: string, type: string) =>
  (await w.t.admin`select payload, dedupe_key as "dedupeKey" from notifications where user_id = ${userId} and type = ${type} order by created_at`) as Array<{ payload: Record<string, unknown>; dedupeKey: string }>

async function ticketFor(who: Person, documentId: string): Promise<CollabTicket> {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/collab-ticket`)
  if (res.status !== 201) throw Object.assign(new Error(`ticket ${res.status}`), { status: res.status })
  return res.body
}

const providers: CollabProvider[] = []
async function connect(who: Person, documentId: string, kind: SpecDocumentKind): Promise<CollabProvider> {
  const tickets: string[] = []
  const p = createCollabProvider({
    documentId,
    doc: new Y.Doc(),
    kind,
    getTicket: () => ticketFor(who, documentId).then(
      (ticket) => (tickets.push('201'), ticket),
      (error: { status?: number }) => {
        tickets.push(String(error.status ?? 'error'))
        throw error
      },
    ),
    createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', wsBase), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(p)
  await until(() => p.status() === 'synced' || p.status() === 'read-only', 'synced').catch((error: Error) => {
    throw new Error(`${error.message}: status ${p.status()}, tickets ${tickets.join(' ') || 'none'}`)
  })
  return p
}

/** Types one character at the end of the first paragraph of a document (a person's edit). */
function typeOne(p: CollabProvider, kind: SpecDocumentKind, ch = 'x'): void {
  yjsAdapter.edit(p.doc(), kind, (tr) => tr.insertText(ch, Math.max(1, tr.doc.content.size - 2)), 'typing')
}

const typing = { stop: false }

describe('approve', () => {
  test('an Admin approves requirements: the record, the approval version, design is current, writers are read-only within 2 s (AC1, AC8)', async () => {
    const spec = await newSpec('requirements-first', { requirements: '# Requirements Document\n\n## Introduction\n\nApproved by an admin.\n' })
    const reqId = spec.docs.requirements as string
    const writer = await connect(P.editor, reqId, 'requirements')
    expect(writer.status()).toBe('synced')
    const before = await workflowOf(spec.id)
    const revision = await revisionOf(reqId)
    const note = kept('Looks complete to me')
    const res = await approve(P.admin, spec, 'requirements', { revision, note })
    expect(res.status).toBe(200)
    const out = SpecPhaseApprovalResult.parse(res.body)
    expect(out).toMatchObject({ phase: 'requirements', count: 1, required: 1, approved: true })
    expect(out.approval).toMatchObject({ phase: 'requirements', userId: P.admin.userId, source: 'person', revision, note, withdrawnAt: null, withdrawReason: null })
    expect(Math.abs(new Date(out.approval!.createdAt).getTime() - w.clock.now)).toBeLessThan(1000)
    // the approval version is the document at the approved revision
    const [version] = (await w.t.admin`select kind, markdown, markdown_sha256 as sha, created_by::text as "createdBy" from spec_document_versions where id = ${out.approval!.versionId}`) as Array<{ kind: string; markdown: string; sha: string; createdBy: string }>
    const [doc] = (await w.t.admin`select markdown, markdown_sha256 as sha, revision::int as revision, lock from spec_documents where id = ${reqId}`) as Array<{ markdown: string; sha: string; revision: number; lock: string }>
    expect(version).toEqual({ kind: 'approval', markdown: doc!.markdown, sha: doc!.sha, createdBy: P.admin.userId })
    expect(doc!.markdown).toContain('Approved by an admin.')
    expect(doc!.revision).toBe(revision)
    expect(doc!.lock).toBe('approved')
    // the workflow: requirements approved, design current, the rest as it was
    const after = await expectValidWorkflow(spec.id)
    expect(after).toEqual({ ...before, approvals: { requirements: { approvedAt: new Date(w.clock.now).toISOString() } }, updatedAt: new Date(w.clock.now).toISOString() })
    expect(currentPhase(after)).toBe('design')
    expect(out.workflow).toEqual(after as never)
    // the writer's live connection turns read-only within 2 s
    const t0 = Date.now()
    await until(() => writer.status() === 'read-only', 'the writer is read-only', 2000)
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(writer.readOnlyReason()).toBe('locked')
    // activity and audit: ids, phase and counts; the stream's type approval.changed; never the note
    const rows = await activityOf(spec.id)
    expect(rows.map((r) => [r.verb, r.source, r.actor, r.eventType, r.documentId])).toEqual([
      ['specs.phase.approval_added', 'person', P.admin.userId, 'approval.changed', reqId],
      ['specs.phase.approved', 'person', P.admin.userId, 'approval.changed', reqId],
    ])
    expect(rows[1]!.data).toEqual({ specId: spec.id, phase: 'requirements', versionId: out.approval!.versionId, people: 1 })
    expect(rows[0]!.data).toEqual({ specId: spec.id, phase: 'requirements', approvalId: out.approval!.id, versionId: out.approval!.versionId, count: 1, required: 1 })
    const audit = (await w.t.admin`select action from audit_events where target_id = ${spec.id} and action like 'specs.phase.%' order by id`) as Array<{ action: string }>
    expect(audit.map((a) => a.action)).toEqual(['specs.phase.approval_added', 'specs.phase.approved'])
    expect(JSON.stringify(rows)).not.toContain(note)
    // the bar's answer
    const view = await approvals(P.viewer, spec)
    expect(view.phases.map((p) => [p.phase, p.state, p.approvals.length])).toEqual([
      ['requirements', 'approved', 1],
      ['design', 'current', 0],
      ['tasks', 'waiting', 0],
    ])
    expect(view.phases[0]!.approvals[0]!.displayName).toBeTruthy()
    expect(view.phases[1]!.mayApprove).toBe(false)
    expect(view.mayManagePolicy).toBe(false)
    expect((await approvals(P.admin, spec)).phases[1]!.mayApprove).toBe(true)
    // C23: the lock is logged with ids only
    expect(logged('specs.approval.locked').some((l) => l.spec_id === spec.id && l.phase === 'requirements' && l.version_id === out.approval!.versionId)).toBe(true)
  })

  test('design before requirements is 409 not_current_phase; an old revision is 409 stale_revision; nothing is stored (AC2)', async () => {
    const spec = await newSpec()
    const early = await approve(P.admin, spec, 'design')
    expect(early.status).toBe(409)
    expect(early.body.error).toMatchObject({ code: 'not_current_phase', message: 'Approve requirements.md first: it is the current step of this spec.', details: { currentPhase: 'requirements' } })
    const reqId = spec.docs.requirements as string
    const revision = await revisionOf(reqId)
    const stale = await approve(P.admin, spec, 'requirements', { revision: revision + 1 })
    expect(stale.status).toBe(409)
    expect(stale.body.error).toMatchObject({ code: 'stale_revision', details: { revision } })
    // nothing stored: no approval, no version, no lock, the workflow unchanged
    expect(await allRows(spec.id)).toEqual([])
    expect(await scalar<number>(w.t.admin`select count(*)::int as n from spec_document_versions where document_id = ${reqId} and kind = 'approval'`)).toBe(0)
    expect(await lockOf(reqId)).toBe('none')
    expect((await expectValidWorkflow(spec.id)).approvals).toEqual({})
    // a phase outside the flow (bugfix on a feature spec), and an unknown phase
    expect((await approve(P.admin, spec, 'bugfix', { revision: 1 })).body.error.code).toBe('not_current_phase')
    expect((await w.call(P.admin, 'POST', specPath(spec, '/phases/product/approve'), { revision: 1 })).status).toBe(400)
    // C23: each refusal is logged with its code
    expect(logged('specs.approval.refused').filter((l) => l.spec_id === spec.id).map((l) => l.code)).toEqual(['not_current_phase', 'stale_revision', 'not_current_phase'])
  })

  test('what the approver typed or decided after the page read the revision is no reason to refuse; what anybody else or an agent did is', async () => {
    const text = '# Requirements Document\n\n## Introduction\n\nTyped and approved at once: \n'
    /** `who` types a word, which is stored, while the revision the page shows is still the one before. */
    const typedBy = async (who: Person, spec: Spec) => {
      const reqId = spec.docs.requirements as string
      const page = await connect(who, reqId, 'requirements')
      const stored = await scalar<number>(w.t.admin`select count(*)::int as n from spec_document_updates where document_id = ${reqId}`)
      typeOne(page, 'requirements', 'word')
      await until(async () => (await scalar<number>(w.t.admin`select count(*)::int as n from spec_document_updates where document_id = ${reqId}`)) > stored, 'the word is stored')
      return page
    }

    // before the revision follows: the approval holds the newest text
    const quick = await newSpec('requirements-first', { requirements: text })
    const quickId = quick.docs.requirements as string
    await typedBy(P.admin, quick)
    expect(await revisionOf(quickId)).toBe(1)
    const res = await approve(P.admin, quick, 'requirements', { revision: 1 })
    expect(res.status).toBe(200)
    expect(res.body.approval.revision).toBe(2)
    expect(await scalar<string>(w.t.admin`select markdown as n from spec_document_versions where id = ${res.body.approval.versionId}`)).toContain('onceword')

    // the dialog was open for longer: the revision moved on, by two revisions of the same person
    const slow = await newSpec('requirements-first', { requirements: text })
    const slowId = slow.docs.requirements as string
    for (const revision of [2, 3]) {
      await typedBy(P.admin, slow)
      await until(async () => (await revisionOf(slowId)) === revision, `revision ${revision}`)
    }
    expect((await approve(P.admin, slow, 'requirements', { revision: 1 })).body).toMatchObject({ approval: { revision: 3 } })

    // the text that the approver read is somebody else's, typed or written by the server for them a moment before: their own word right behind it is still their own
    // (the Owner approves here: a person has a limit of approvals in a minute)
    for (const how of ['typed', 'server'] as const) {
      const spec = await newSpec('requirements-first', { requirements: text })
      const reqId = spec.docs.requirements as string
      if (how === 'typed') await typedBy(P.editor, spec)
      else await applyServerChange(A, reqId, { kind: 'suggestions', actorUserId: P.editor.userId }, ({ doc, adapter, kind: of }) => adapter.applyMarkdown(doc, text.replace('at once: ', 'at once: by the editor'), of, 'test'))
      await until(async () => (await revisionOf(reqId)) === 2, 'the revision that the approver reads')
      await typedBy(P.owner, spec)
      expect((await approve(P.owner, spec, 'requirements', { revision: 2 })).body, how).toMatchObject({ approval: { revision: 3 } })
      // and a word of somebody else right behind it is not
      const other = await newSpec('requirements-first', { requirements: text })
      await typedBy(P.owner, other)
      await until(async () => (await revisionOf(other.docs.requirements as string)) === 2, 'the revision that the approver reads')
      await typedBy(P.editor, other)
      expect((await approve(P.owner, other, 'requirements', { revision: 2 })).body.error, how).toMatchObject({ code: 'stale_revision' })
    }

    // somebody else wrote since, before or after the approver did
    for (const writers of [[P.editor], [P.editor, P.admin], [P.admin, P.editor]]) {
      const spec = await newSpec('requirements-first', { requirements: text })
      for (const who of writers) await typedBy(who, spec)
      expect((await approve(P.admin, spec, 'requirements', { revision: 1 })).body.error, writers.map((p) => p.email).join(', ')).toMatchObject({ code: 'stale_revision' })
      expect(await openRows(spec.id)).toEqual([])
    }

    // the server wrote for the approver: a suggestion they decided is their own, what an agent wrote for them is not
    for (const [kind, status] of [['suggestions', 200], ['agent', 409]] as const) {
      const spec = await newSpec('requirements-first', { requirements: text })
      await applyServerChange(A, spec.docs.requirements as string, { kind, actorUserId: P.admin.userId }, ({ doc, adapter, kind: of }) => adapter.applyMarkdown(doc, text.replace('at once: ', `at once: ${kind}`), of, 'test'))
      expect(await revisionOf(spec.docs.requirements as string)).toBe(2)
      expect((await approve(P.admin, spec, 'requirements', { revision: 1 })).status, kind).toBe(status)
    }

    // an agent only suggested it, and the approver accepted that: every change of the text is theirs
    const agent: SuggestionActor = { userId: P.admin.userId, source: 'agent', sourceRef: 'run_1', sourceDetails: { agentRunId: 'run_1', model: 'test-model' } }
    for (const [decider, status] of [[P.admin, 200], [P.editor, 409]] as const) {
      const spec = await newSpec('requirements-first', { requirements: text })
      const made = await createSuggestion(suggestionsEnv(app.deps), agent, A, spec.docs.requirements as string, { kind: 'replace', anchor: { quote: { exact: 'at once' } }, text: 'by itself' })
      expect((await w.call(decider, 'POST', `/api/v1/orgs/${A}/suggestions/${made.id}/accept`)).status).toBe(200)
      expect(await revisionOf(spec.docs.requirements as string)).toBe(2)
      expect((await approve(P.admin, spec, 'requirements', { revision: 1 })).status, decider.email).toBe(status)
    }

    // a part of what came after was compacted, so nobody knows any more who wrote it
    const packed = await newSpec('requirements-first', { requirements: text })
    await typedBy(P.editor, packed)
    expect(await compactDocument(w.t.db, A, packed.docs.requirements as string)).toMatchObject({ compacted: 1 })
    await typedBy(P.admin, packed)
    expect((await approve(P.admin, packed, 'requirements', { revision: 1 })).body.error).toMatchObject({ code: 'stale_revision' })

    // with signatures the approver signs the revision that they read
    const signed = await newSpec('requirements-first', { requirements: text })
    await typedBy(P.admin, signed)
    await w.t.admin`update specs set approval_policy = approval_policy || ${{ signature: { meanings: ['reviewed'] } }}::jsonb where id = ${signed.id}`
    expect((await approve(P.admin, signed, 'requirements', { revision: 1 })).status).toBe(409)
  })

  test('the current document says whether it still holds its template; one a spec was made with, and the later ones, do not', async () => {
    const starters = async (spec: Spec) => (await approvals(P.admin, spec)).phases.map((p) => p.starter)
    expect(await starters(await newSpec())).toEqual([true, undefined, undefined])
    const imported = await newSpec('requirements-first', { requirements: '# Codes\n\n1. WHEN a code is typed, THE shop SHALL take it off.\n' })
    expect(await starters(imported)).toEqual([false, undefined, undefined])
    expect((await approve(P.admin, imported, 'requirements')).status).toBe(200)
    expect(await starters(imported)).toEqual([undefined, true, undefined])
  })

  test('a Quick spec, which has no current document, names the first one that nobody wrote, and none while suggestions wait before it', async () => {
    const next = async (spec: Spec) => (await approvals(P.commenter, spec)).nextToWrite
    expect(await next(await newSpec('quick'))).toBe('requirements')
    // a flow has its current document instead
    expect(await next(await newSpec())).toBeUndefined()
    const written = await newSpec('quick', { requirements: '# Codes\n\n1. WHEN a code is typed, THE shop SHALL take it off within 15 minutes.\n' })
    expect(await next(written)).toBe('design')
    const made = await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/documents/${written.docs.requirements as string}/suggestions`, { kind: 'replace', anchor: { quote: { exact: '15 minutes' } }, text: '30 minutes' })
    expect(made.status).toBe(201)
    expect(await next(written)).toBeUndefined()
    expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/suggestions/${made.body.id}/reject`, {})).status).toBe(200)
    expect(await next(written)).toBe('design')
    const all = await newSpec('quick', { requirements: '# Codes\n\n1. A code is taken off.\n', design: '# Design\n\nOne table holds the codes.\n', tasks: '# Tasks\n\n- [ ] 1. Make the table\n' })
    expect(await next(all)).toBeUndefined()
  })

  test('required 2: the first approval is 1 of 2 and does not lock, the same person cannot approve twice, the second locks (AC3, C4, C16)', async () => {
    const spec = await newSpec()
    const reqId = spec.docs.requirements as string
    expect((await policy(P.owner, spec, { required: 2 })).status).toBe(200)
    const first = await approve(P.admin, spec, 'requirements')
    expect(first.body).toMatchObject({ count: 1, required: 2, approved: false })
    expect(await lockOf(reqId)).toBe('none')
    const view = await approvals(P.owner, spec)
    expect(view.phases[0]).toMatchObject({ state: 'current', mayApprove: true, approvedByMe: false, mayFinish: false, revision: await revisionOf(reqId), pendingSuggestions: 0, openComments: 0 })
    expect(view.phases[0]!.approvals.map((a) => a.userId)).toEqual([P.admin.userId])
    // the one who approved may withdraw, not approve again
    expect((await approvals(P.admin, spec)).phases[0]).toMatchObject({ mayApprove: false, approvedByMe: true, mayFinish: false })
    // a retry changes nothing
    const versions = await scalar<number>(w.t.admin`select count(*)::int as n from spec_document_versions where document_id = ${reqId}`)
    const again = await approve(P.admin, spec, 'requirements')
    expect(again.status).toBe(409)
    expect(again.body.error).toMatchObject({ code: 'already_approved', details: { approvalId: first.body.approval.id } })
    expect(await scalar<number>(w.t.admin`select count(*)::int as n from spec_document_versions where document_id = ${reqId}`)).toBe(versions)
    expect((await openRows(spec.id)).length).toBe(1)
    // withdraw: only one's own, then approve again
    expect((await withdraw(P.owner, spec, 'requirements')).status).toBe(404)
    const back = await withdraw(P.admin, spec, 'requirements')
    expect(back.status).toBe(200)
    expect(back.body).toMatchObject({ count: 0, required: 2, approved: false, approval: { withdrawReason: 'withdrawn', withdrawnBy: P.admin.userId } })
    expect((await approve(P.admin, spec, 'requirements')).body).toMatchObject({ count: 1, approved: false })
    const second = await approve(P.owner, spec, 'requirements')
    expect(second.body).toMatchObject({ count: 2, required: 2, approved: true })
    expect(await lockOf(reqId)).toBe('approved')
    // once approved, an approval cannot be withdrawn (reopen instead)
    const late = await withdraw(P.admin, spec, 'requirements')
    expect(late.status).toBe(409)
    expect(late.body.error.code).toBe('phase_approved')
    expect((await activityOf(spec.id)).map((r) => r.verb)).toEqual([
      'specs.approval_policy.changed',
      'specs.phase.approval_added',
      'specs.phase.approval_withdrawn',
      'specs.phase.approval_added',
      'specs.phase.approval_added',
      'specs.phase.approved',
    ])
    expect((await approvals(P.owner, spec)).history.approvals.map((a) => a.withdrawReason)).toEqual([null, null, 'withdrawn'])
  })

  test('an Editor outside the policy gets 403; added to approvers by the Owner, they approve; a Commenter in approvers still cannot (AC4)', async () => {
    const spec = await newSpec()
    const denied = await approve(P.editor, spec, 'requirements')
    expect(denied.status).toBe(403)
    expect(denied.body.error.code).toBe('forbidden')
    expect((await approve(P.viewer, spec, 'requirements')).status).toBe(403)
    expect((await approve(P.commenter, spec, 'requirements')).status).toBe(403)
    expect((await approve(P.outsider, spec, 'requirements')).status).toBe(404)
    // only owners and admins change the policy
    expect((await policy(P.editor, spec, { approvers: [P.editor.userId] })).status).toBe(403)
    const set = await policy(P.owner, spec, { approvers: [P.editor.userId, P.commenter.userId] })
    expect(set.status).toBe(200)
    expect(set.body).toEqual({ approverRoles: ['owner', 'admin'], approvers: [P.editor.userId, P.commenter.userId], required: 1, blockOnOpenComments: false, blockOnPendingSuggestions: true, requireRehearsal: false, blockOnOpenPoints: true })
    expect((await approve(P.commenter, spec, 'requirements')).status).toBe(403)
    const ok = await approve(P.editor, spec, 'requirements')
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ approved: true, approval: { userId: P.editor.userId } })
  })

  test('a Quick spec has no approvals and never locks; Design-First and Bugfix flows follow their order (AC7, C21)', async () => {
    const quick = await newSpec('quick')
    const res = await approve(P.owner, quick, 'requirements')
    expect(res.status).toBe(409)
    expect(res.body.error).toMatchObject({ code: 'not_current_phase', message: 'Quick specs have no approval gates.' })
    const view = await approvals(P.owner, quick)
    expect(view).toMatchObject({ gated: false, currentPhase: null, phases: [] })
    for (const id of Object.values(quick.docs)) expect(await lockOf(id)).toBe('none')
    expect((await reopen(P.owner, quick, 'requirements')).body.error.code).toBe('phase_not_approved')

    const designFirst = await newSpec('design-first')
    expect((await approve(P.owner, designFirst, 'requirements')).body.error.code).toBe('not_current_phase')
    expect((await approve(P.owner, designFirst, 'design')).status).toBe(200)
    expect((await approvals(P.owner, designFirst)).currentPhase).toBe('requirements')

    const bugfix = await newSpec('bugfix')
    expect((await approvals(P.owner, bugfix)).phases.map((p) => p.phase)).toEqual(['bugfix', 'design', 'tasks'])
    expect((await approve(P.owner, bugfix, 'bugfix')).status).toBe(200)
    expect(await lockOf(bugfix.docs.bugfix as string)).toBe('approved')
  })
})

describe('reopen', () => {
  test('reopening requirements where design is approved withdraws both, unlocks both, stores reopenPhase(previous), tells the approvers (AC5, C5)', async () => {
    const spec = await newSpec()
    const reqWriter = await connect(P.editor, spec.docs.requirements as string, 'requirements')
    expect((await approve(P.admin, spec, 'requirements')).status).toBe(200)
    expect((await approve(P.owner, spec, 'design')).status).toBe(200)
    await until(() => reqWriter.status() === 'read-only', 'locked')
    // the tasks phase has an open approval of its own (required 1 would approve it: none yet)
    const previous = await workflowOf(spec.id)
    // an editor who may not approve cannot reopen; nothing to reopen on tasks
    expect((await reopen(P.editor, spec, 'requirements')).status).toBe(403)
    expect((await reopen(P.admin, spec, 'tasks')).body.error.code).toBe('phase_not_approved')
    w.clock.now += 1000
    const reason = 'The acceptance criteria miss the error path'
    const res = await reopen(P.admin, spec, 'requirements', reason)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ withdrawn: 2, reopen: { phase: 'requirements', reopenedBy: P.admin.userId, cause: 'person', reason, phases: ['requirements', 'design'], source: 'person' } })
    const stored = await expectValidWorkflow(spec.id)
    expect(stored).toEqual(reopenPhase(previous, 'requirements', new Date(w.clock.now).toISOString()))
    expect(stored.approvals).toEqual({})
    expect((await allRows(spec.id)).map((r) => [r.phase, r.reason, r.withdrawnBy])).toEqual([
      ['requirements', 'reopened', P.admin.userId],
      ['design', 'reopened', P.admin.userId],
    ])
    expect(await lockOf(spec.docs.requirements as string)).toBe('none')
    expect(await lockOf(spec.docs.design as string)).toBe('none')
    // the writer can type again
    await until(() => reqWriter.status() === 'synced', 'the writer can write again', 4000)
    // the owner (who approved design) is told; the admin (who reopened) is not
    const told = await notificationsOf(P.owner.userId, 'specs.phase.reopened')
    expect(told.length).toBe(1)
    expect(told[0]!.payload).toMatchObject({ projectKey: 'APV', specSlug: spec.slug, documentKind: 'requirements', documentId: spec.docs.requirements })
    expect(await notificationsOf(P.admin.userId, 'specs.phase.reopened')).toEqual([])
    // the activity names ids and phases, never the reason
    const rows = await activityOf(spec.id)
    const last = rows.at(-1)!
    expect(last).toMatchObject({ verb: 'specs.phase.reopened', eventType: 'approval.changed', data: { specId: spec.id, phase: 'requirements', cause: 'person', withdrawn: 2, phases: ['requirements', 'design'] } })
    expect(JSON.stringify(rows)).not.toContain(reason)
    // the panel's history has the reason
    expect((await approvals(P.viewer, spec)).history.reopens[0]).toMatchObject({ reason, phases: ['requirements', 'design'] })
    // and requirements can be approved again
    expect((await approve(P.admin, spec, 'requirements')).body.approved).toBe(true)
  })
})

describe('deciding a suggestion on an approved document', () => {
  test('an approver reopens and accepts in one step; an Editor without approval rights gets 403 and nothing changes (AC6, C6)', async () => {
    const spec = await newSpec('requirements-first', { requirements: '# Requirements Document\n\n## Introduction\n\nSessions last 15 minutes.\n' })
    const reqId = spec.docs.requirements as string
    expect((await approve(P.owner, spec, 'requirements')).status).toBe(200)
    // a commenter suggests on the approved document (a server change: allowed while locked)
    const made = await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/documents/${reqId}/suggestions`, { kind: 'replace', anchor: { quote: { exact: '15 minutes' } }, text: '30 minutes' })
    expect(made.status).toBe(201)
    const editorTry = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/suggestions/${made.body.id}/accept`)
    expect(editorTry.status).toBe(403)
    expect(editorTry.body.error.code).toBe('forbidden')
    expect((await workflowOf(spec.id)).approvals.requirements).toBeDefined()
    expect(await lockOf(reqId)).toBe('approved')
    expect(((await w.t.admin`select status from spec_suggestions where id = ${made.body.id}`) as Array<{ status: string }>)[0]!.status).toBe('pending')
    // the commenter cannot decide at all (the route's own rule)
    expect((await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/suggestions/${made.body.id}/accept`)).status).toBe(403)
    const accepted = await w.call(P.admin, 'POST', `/api/v1/orgs/${A}/suggestions/${made.body.id}/accept`)
    expect(accepted.status).toBe(200)
    expect(accepted.body.status).toBe('accepted')
    const stored = await expectValidWorkflow(spec.id)
    expect(stored.approvals).toEqual({})
    expect(await lockOf(reqId)).toBe('none')
    expect((await allRows(spec.id)).map((r) => r.reason)).toEqual(['reopened'])
    const reopens = (await w.t.admin`select cause, reason, reopened_by::text as by from spec_phase_reopens where spec_id = ${spec.id}`) as Array<{ cause: string; reason: string | null; by: string }>
    expect(reopens).toEqual([{ cause: 'suggestion', reason: null, by: P.admin.userId }])
    const md = await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/documents/${reqId}/markdown`)
    expect(md.text).toContain('Sessions last 30 minutes.')
    // the owner, who approved, is told it was reopened
    expect((await notificationsOf(P.owner.userId, 'specs.phase.reopened')).some((n) => n.payload.documentId === reqId)).toBe(true)
  })

  test('rejecting one changes nothing of the approved text, so every approval stays (#1301)', async () => {
    const spec = await newSpec('requirements-first', { requirements: '# Requirements Document\n\n## Introduction\n\n会话保留 15 minutes。\n' })
    const reqId = spec.docs.requirements as string
    expect((await approve(P.owner, spec, 'requirements')).status).toBe(200)
    expect((await approve(P.owner, spec, 'design')).status).toBe(200)
    const approvals = (await workflowOf(spec.id)).approvals
    expect(Object.keys(approvals).sort()).toEqual(['design', 'requirements'])
    const before = (await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/documents/${reqId}/markdown`)).text
    const suggest = async (kind: 'replace' | 'delete') => {
      const made = await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/documents/${reqId}/suggestions`, { kind, anchor: { quote: { exact: '15 minutes' } }, ...(kind === 'replace' ? { text: '30 minutes' } : {}) })
      expect(made.status).toBe(201)
      return made.body.id as string
    }
    const one = await suggest('replace')
    // an Editor without approval rights still decides nothing on it
    expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/suggestions/${one}/reject`, {})).status).toBe(403)
    const rejected = await w.call(P.admin, 'POST', `/api/v1/orgs/${A}/suggestions/${one}/reject`, {})
    expect([rejected.status, rejected.body.status]).toEqual([200, 'rejected'])
    // several at once
    const many = [await suggest('delete')]
    expect((await w.call(P.admin, 'POST', `/api/v1/orgs/${A}/documents/${reqId}/suggestions/decide`, { decision: 'reject', ids: many })).status).toBe(200)

    expect((await expectValidWorkflow(spec.id)).approvals).toEqual(approvals)
    expect([await lockOf(reqId), await lockOf(spec.docs.design as string)]).toEqual(['approved', 'approved'])
    expect((await allRows(spec.id)).filter((r) => r.reason !== null)).toEqual([])
    expect(((await w.t.admin`select count(*)::int as n from spec_phase_reopens where spec_id = ${spec.id}`) as Array<{ n: number }>)[0]!.n).toBe(0)
    expect((await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/documents/${reqId}/markdown`)).text).toBe(before)
  })
})

describe('blocks and the policy', () => {
  test('pending suggestions and open comments block when the policy says so (C14)', async () => {
    const spec = await newSpec('requirements-first', { requirements: '# Requirements Document\n\n## Introduction\n\nBlocked text.\n' })
    const reqId = spec.docs.requirements as string
    const made = await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/documents/${reqId}/suggestions`, { kind: 'delete', anchor: { quote: { exact: 'Blocked' } } })
    expect(made.status).toBe(201)
    const blocked = await approve(P.owner, spec, 'requirements')
    expect(blocked.status).toBe(409)
    expect(blocked.body.error).toMatchObject({ code: 'pending_suggestions', details: { count: 1 } })
    const thread = await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/documents/${reqId}/comment-threads`, { anchor: { type: 'document' }, body: 'Is this ready?' })
    expect(thread.status).toBe(201)
    // what the Approve dialog shows before anyone tries
    expect((await approvals(P.owner, spec)).phases.map((p) => [p.phase, p.pendingSuggestions, p.openComments])).toEqual([
      ['requirements', 1, 1],
      ['design', 0, 0],
      ['tasks', 0, 0],
    ])
    expect((await policy(P.owner, spec, { blockOnPendingSuggestions: false, blockOnOpenComments: true })).status).toBe(200)
    const comments = await approve(P.owner, spec, 'requirements')
    expect(comments.status).toBe(409)
    expect(comments.body.error).toMatchObject({ code: 'open_comments', details: { count: 1 } })
    expect((await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/comment-threads/${thread.body.id}/resolve`)).status).toBe(200)
    expect((await approve(P.owner, spec, 'requirements')).status).toBe(200)
  })

  test('policy validation: required 1 to 5 and not more than the people who may approve; approvers must be members; roles editor and up (C15)', async () => {
    const spec = await newSpec()
    expect((await policy(P.owner, spec, { required: 0 })).status).toBe(400)
    expect((await policy(P.owner, spec, { required: 6 })).status).toBe(400)
    expect((await policy(P.owner, spec, { approverRoles: ['viewer'] })).status).toBe(400)
    expect((await policy(P.owner, spec, {})).status).toBe(400)
    expect((await policy(P.owner, spec, { approvers: [P.outsider.userId] })).body.error).toMatchObject({ code: 'not_org_member', details: { userIds: [P.outsider.userId] } })
    // owners and admins of the organisation and the project's owner: count them, then ask for one more
    const before = await approvals(P.owner, spec)
    const count = before.approverCount
    expect(count).toBeGreaterThanOrEqual(2)
    // Request review offers these people, by name
    expect(before.approvers).toHaveLength(count)
    expect(before.approvers.map((a) => a.userId)).toEqual(expect.arrayContaining([P.owner.userId, P.admin.userId]))
    expect(before.approvers.map((a) => a.userId)).not.toContain(P.editor.userId)
    expect(before.approvers.find((a) => a.userId === P.owner.userId)!.displayName).toBeTruthy()
    const tooMany = await policy(P.owner, spec, { required: Math.min(5, count + 1) })
    if (count + 1 <= 5) {
      expect(tooMany.status).toBe(422)
      expect(tooMany.body.error).toMatchObject({ code: 'not_enough_approvers', details: { approvers: count } })
    }
    const editors = await policy(P.admin, spec, { approverRoles: ['owner', 'admin', 'editor'], required: 3 })
    expect(editors.status).toBe(200)
    const after = await approvals(P.owner, spec)
    expect(after.approverCount).toBeGreaterThan(count)
    expect(after.approvers.map((a) => a.userId)).toContain(P.editor.userId)
    expect((await policy(P.outsider, spec, { required: 1 })).status).toBe(404)
  })
})

describe('approvers who lose their rights', () => {
  test('the only one is taken off the project: nothing waits for them any more, and its Owners read that nobody may approve', async () => {
    const [only, beside] = [await w.signIn(`apr-only-${Date.now().toString(36)}@a.test`), await w.signIn(`apr-beside-${Date.now().toString(36)}@a.test`)]
    const at = (who: Person) => `/api/v1/orgs/${A}/spec-projects/${projectId}/members/${who.userId}`
    for (const who of [only, beside]) {
      await addMember(w, A, who, 'editor')
      expect((await w.call(P.owner, 'PUT', at(who), { role: 'editor' })).status).toBe(200)
    }
    const spec = await newSpec()
    const elsewhere = await newSpec()
    expect((await policy(P.owner, spec, { approverRoles: [], approvers: [only.userId] })).status).toBe(200)
    expect((await policy(P.owner, elsewhere, { approverRoles: [], approvers: [only.userId, beside.userId] })).status).toBe(200)
    for (const [of, who] of [[spec, [only]], [elsewhere, [only, beside]]] as const) expect((await w.call(P.owner, 'POST', specPath(of, '/phases/requirements/review-requests'), { userIds: who.map((p) => p.userId) })).status).toBeLessThan(300)
    expect((await approvals(P.owner, spec)).shortSteps).toBeUndefined()

    // with a deleted account they cannot come, and are named still: support can bring the account back
    const deletedAt = (at: Date | null) => w.t.admin`update users set deleted_at = ${at} where id = ${only.userId}`
    await deletedAt(new Date(w.clock.now))
    const without = await approvals(P.owner, spec)
    expect([without.policy.approvers, without.approverCount, without.shortSteps?.length]).toEqual([[only.userId], 0, without.phases.length])
    await deletedAt(null)
    expect((await approvals(P.owner, spec)).shortSteps).toBeUndefined()

    expect((await w.call(P.owner, 'DELETE', at(only))).status).toBe(204)
    const view = await approvals(P.owner, spec)
    expect([view.policy.approvers, view.approverCount, view.history.reviewRequests]).toEqual([[], 0, []])
    expect(view.shortSteps).toEqual(view.phases.map(({ phase }) => ({ phase, name: '', people: 0, required: 1 })))
    // who cannot change it reads nothing of it; with somebody beside them it goes on
    expect((await approvals(beside, spec)).shortSteps).toBeUndefined()
    const other = await approvals(P.owner, elsewhere)
    expect([other.policy.approvers, other.shortSteps, other.history.reviewRequests.map((r) => r.requestedOf.map((p) => p.userId))]).toEqual([[beside.userId], undefined, [[beside.userId]]])
    // back on the project they are named nowhere, until somebody names them
    expect((await w.call(P.owner, 'PUT', at(only), { role: 'editor' })).status).toBe(200)
    expect((await approve(only, elsewhere, 'requirements')).status).toBe(403)
    expect((await approve(beside, elsewhere, 'requirements')).body).toMatchObject({ count: 1, approved: true })
  })

  test('removing an approver withdraws their approval (approver_removed) and the bar shows 0 of 2; lowering required approves nothing until Approve or Finish (AC12, C1, C17)', async () => {
    const spec = await newSpec()
    expect((await policy(P.owner, spec, { required: 2, approvers: [P.editor2.userId, P.editor3.userId, P.leaver.userId] })).status).toBe(200)
    expect((await approve(P.editor2, spec, 'requirements')).body).toMatchObject({ count: 1, approved: false })
    // removed from the project
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${projectId}/members/${P.editor2.userId}`)).status).toBe(204)
    expect(await openRows(spec.id)).toEqual([])
    expect((await allRows(spec.id))[0]).toMatchObject({ reason: 'approver_removed', withdrawnBy: null })
    const view = await approvals(P.owner, spec)
    expect(view.phases[0]).toMatchObject({ state: 'current', approvals: [] })
    expect(view.policy.required).toBe(2)
    const withdrawn = (await activityOf(spec.id)).at(-1)!
    expect(withdrawn).toMatchObject({ verb: 'specs.phase.approval_withdrawn', source: 'system', actor: null, data: { phase: 'requirements', reason: 'approver_removed', count: 0, required: 2 } })
    // demoted below editor
    expect((await approve(P.editor3, spec, 'requirements')).body.count).toBe(1)
    expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${projectId}/members/${P.editor3.userId}`, { role: 'commenter' })).status).toBe(200)
    expect(await openRows(spec.id)).toEqual([])
    // taken out of the policy's approvers
    expect((await approve(P.leaver, spec, 'requirements')).body.count).toBe(1)
    expect((await policy(P.owner, spec, { approvers: [P.editor3.userId] })).status).toBe(200)
    expect(await openRows(spec.id)).toEqual([])
    // the organisation removal hook
    expect((await policy(P.owner, spec, { approvers: [P.leaver.userId] })).status).toBe(200)
    expect((await approve(P.leaver, spec, 'requirements')).body.count).toBe(1)
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/members/${P.leaver.userId}`)).status).toBe(204)
    expect(await openRows(spec.id)).toEqual([])
    // and is no longer named in the policy
    expect((await approvals(P.owner, spec)).policy.approvers).toEqual([])
    // one open approval, then required lowered to 1: nothing is approved by the change
    expect((await approve(P.admin, spec, 'requirements')).body).toMatchObject({ count: 1, required: 2, approved: false })
    expect((await finish(P.admin, spec, 'requirements')).body.error).toMatchObject({ code: 'approvals_missing', details: { count: 1, required: 2 } })
    expect((await policy(P.owner, spec, { required: 1 })).status).toBe(200)
    expect((await workflowOf(spec.id)).approvals).toEqual({})
    // the bar offers Finish approval to people who may approve, the one who approved included
    expect((await approvals(P.admin, spec)).phases[0]).toMatchObject({ mayFinish: true, approvedByMe: true, mayApprove: false })
    expect((await approvals(P.owner, spec)).phases[0]).toMatchObject({ mayFinish: true, mayApprove: true })
    expect((await approvals(P.editor, spec)).phases[0]).toMatchObject({ mayFinish: false, mayApprove: false })
    expect(await lockOf(spec.docs.requirements as string)).toBe('none')
    // Finish: only someone who may approve
    expect((await finish(P.editor, spec, 'requirements')).status).toBe(403)
    const done = await finish(P.admin, spec, 'requirements')
    expect(done.status).toBe(200)
    expect(done.body).toMatchObject({ approval: null, count: 1, required: 1, approved: true })
    expect(await lockOf(spec.docs.requirements as string)).toBe('approved')

    // an organisation admin (no project role of their own) demoted to editor: their open approval is withdrawn
    const other = await newSpec()
    expect((await policy(P.owner, other, { required: 2 })).status).toBe(200)
    expect((await approve(P.admin, other, 'requirements')).body.count).toBe(1)
    expect((await w.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/members/${P.admin.userId}`, { role: 'editor' })).status).toBe(200)
    try {
      expect(await openRows(other.id)).toEqual([])
      expect((await allRows(other.id))[0]).toMatchObject({ userId: P.admin.userId, reason: 'approver_removed' })
    } finally {
      expect((await w.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/members/${P.admin.userId}`, { role: 'admin' })).status).toBe(200)
    }
    // promoted again: they may approve
    expect((await approve(P.admin, other, 'requirements')).body.count).toBe(1)
  })

  test('Finish approval is offered only for a text somebody approved: after a change it is approved again, also by who approved before (#1117)', async () => {
    const spec = await newSpec('requirements-first', { requirements: '# Requirements Document\n\n## Introduction\n\nBefore the change.\n' })
    const reqId = spec.docs.requirements as string
    expect((await policy(P.owner, spec, { required: 2 })).status).toBe(200)
    expect((await approve(P.admin, spec, 'requirements')).body).toMatchObject({ count: 1, approved: false })
    // the same person has their turn already, whatever happens to the text
    expect((await approve(P.admin, spec, 'requirements')).body.error).toMatchObject({ code: 'already_approved' })
    const writer = await connect(P.editor, reqId, 'requirements')
    const before = await revisionOf(reqId)
    typeOne(writer, 'requirements')
    await until(async () => (await revisionOf(reqId)) > before, 'the change is stored')
    expect((await approvals(P.admin, spec)).phases[0]).toMatchObject({ mayFinish: false, mayApprove: false, approvedByMe: true })
    expect((await approve(P.admin, spec, 'requirements', { revision: await revisionOf(reqId) })).body.error).toMatchObject({ code: 'already_approved' })

    expect((await policy(P.owner, spec, { required: 1 })).status).toBe(200)
    // the number is reached, but nobody approved the text as it is now
    expect((await approvals(P.admin, spec)).phases[0]).toMatchObject({ mayFinish: false, mayApprove: true, approvedByMe: true })
    expect((await approvals(P.owner, spec)).phases[0]).toMatchObject({ mayFinish: false, mayApprove: true })
    expect((await finish(P.owner, spec, 'requirements')).body.error).toMatchObject({ code: 'stale_revision' })
    const again = await approve(P.admin, spec, 'requirements', { revision: await revisionOf(reqId) })
    expect(again.body).toMatchObject({ count: 1, required: 1, approved: true })
    expect((await allRows(spec.id)).map((r) => [r.userId, r.reason])).toEqual([[P.admin.userId, 'text_changed'], [P.admin.userId, null]])
    expect(await lockOf(reqId)).toBe('approved')
  })

  test('somebody who approved leaves the project, or the organisation, while the spec is approved or sent back: they come one after the other, never in a circle', async () => {
    for (const from of ['project', 'organisation'] as const) {
      const who = await w.signIn(`apv-meanwhile-${from}-${Date.now().toString(36)}@a.test`)
      await addMember(w, A, who, 'editor')
      expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${projectId}/members/${who.userId}`, { role: 'editor' })).status).toBe(200)
      const spec = await newSpec()
      expect((await policy(P.owner, spec, { required: 2, approvers: [who.userId, P.editor.userId] })).status).toBe(200)
      expect((await approve(who, spec, 'requirements')).body.count).toBe(1)
      const item = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/work-items`, { title: 'Theirs', assigneeId: who.userId })
      expect(item.status).toBe(201)
      const left = await oneAfterTheOther(
        w,
        // as whoever approves, reopens or sends back: the spec, and then its approvals and the work items
        (tx) => tx`select 1 from specs where id = ${spec.id} for no key update`,
        () => w.call(P.owner, 'DELETE', from === 'project' ? `/api/v1/orgs/${A}/spec-projects/${projectId}/members/${who.userId}` : `/api/v1/orgs/${A}/members/${who.userId}`),
        async (tx) => {
          await tx`select 1 from spec_phase_approvals where spec_id = ${spec.id} for no key update`
          await tx`select 1 from work_items where id = ${item.body.id} for no key update`
        },
      )
      expect([from, left.status]).toEqual([from, 204])
      expect(await openRows(spec.id)).toEqual([])
      expect((await allRows(spec.id))[0]).toMatchObject({ reason: 'approver_removed' })
      expect((await approvals(P.owner, spec)).policy.approvers).toEqual([P.editor.userId])
    }
  })

  test('two who approved the same specs leave at the same moment: both are out, and both specs wait for others', async () => {
    const two = [await w.signIn(`apv-two-a-${Date.now().toString(36)}@a.test`), await w.signIn(`apv-two-b-${Date.now().toString(36)}@a.test`)]
    const at = (who: Person) => `/api/v1/orgs/${A}/spec-projects/${projectId}/members/${who.userId}`
    for (const who of two) {
      await addMember(w, A, who, 'editor')
      expect((await w.call(P.owner, 'PUT', at(who), { role: 'editor' })).status).toBe(200)
    }
    const specs = [await newSpec(), await newSpec(), await newSpec()]
    for (const [i, spec] of specs.entries()) {
      expect((await policy(P.owner, spec, { required: 3, approvers: two.map((p) => p.userId) })).status).toBe(200)
      // each of them approved some of the specs and is only named in the others
      for (const [j, who] of two.entries()) if (i !== j) expect((await approve(who, spec, 'requirements')).status).toBe(200)
    }
    const left = await Promise.all([w.call(P.owner, 'DELETE', at(two[0]!)), w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/members/${two[1]!.userId}`)])
    expect(left.map((r) => r.status)).toEqual([204, 204])
    for (const spec of specs) expect([await openRows(spec.id), (await approvals(P.owner, spec)).policy.approvers]).toEqual([[], []])
  })

  test('who approved and who reopened keep their name after they left, as long as they have an account; nobody else does (#1323)', async () => {
    const [gone, quiet] = [await w.signIn(`apv-gone-${Date.now().toString(36)}@a.test`), await w.signIn(`apv-quiet-${Date.now().toString(36)}@a.test`)]
    await w.t.admin`update users set display_name = 'Greta Gone 💳' where id = ${gone.userId}`
    await w.t.admin`update users set display_name = 'Quentin Quiet' where id = ${quiet.userId}`
    for (const person of [gone, quiet]) await addMember(w, A, person, 'admin')
    const [approved, reopened, open] = [await newSpec(), await newSpec(), await newSpec()]
    expect((await approve(gone, approved, 'requirements')).body.approved).toBe(true)
    expect((await approve(P.owner, reopened, 'requirements')).body.approved).toBe(true)
    await reopen(gone, reopened, 'requirements')
    expect((await policy(P.owner, open, { required: 2 })).status).toBe(200)
    expect((await approve(gone, open, 'requirements')).body.count).toBe(1)

    for (const person of [gone, quiet]) expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/members/${person.userId}`)).status).toBe(204)
    const names = async () => {
      const [a, r, o] = [await approvals(P.viewer, approved), await approvals(P.viewer, reopened), await approvals(P.viewer, open)]
      return [a.phases[0]!.approvals[0]!.displayName, r.history.reopens[0]!.reopenedByName, o.history.approvals[0]!.displayName]
    }
    expect(await names()).toEqual(['Greta Gone 💳', 'Greta Gone 💳', 'Greta Gone 💳'])
    const nameIn = (org: string, id: string) => w.t.db.withOrg(org, async (tx) => (await tx.sql<{ name: string | null }>`select decider_name(${id}) as name`)[0]!.name, { userId: P.owner.userId })
    expect(await nameIn(A, quiet.userId)).toBeNull()
    expect(await nameIn(c.orgB.id, gone.userId)).toBeNull()
    await w.t.admin`update users set deleted_at = now() where id = ${gone.userId}`
    expect(await names()).toEqual([null, null, null])
  })
})

describe('program sources', () => {
  test('an api actor without specs:approve gets 403; with it the approval shows source api; agents and automations never approve (AC9, C9)', async () => {
    const spec = await newSpec()
    const reqId = spec.docs.requirements as string
    const revision = await revisionOf(reqId)
    const base = { userId: P.admin.userId, scopes: ['specs.document.read'] }
    await expect(approvePhaseOf(env, { ...base, source: 'api' }, A, spec.id, 'requirements', { revision })).rejects.toMatchObject({ code: 'forbidden' })
    for (const source of ['agent', 'automation'] as const) {
      await expect(approvePhaseOf(env, { ...base, source, scopes: [...base.scopes, 'specs:approve'] }, A, spec.id, 'requirements', { revision })).rejects.toMatchObject({ code: 'forbidden' })
    }
    expect(await allRows(spec.id)).toEqual([])
    // the token's person must be allowed too
    await expect(approvePhaseOf(env, { userId: P.editor.userId, source: 'api', scopes: ['specs.document.read', 'specs:approve'] }, A, spec.id, 'requirements', { revision })).rejects.toMatchObject({ code: 'forbidden' })
    const out = await approvePhaseOf(env, { ...base, source: 'api', scopes: [...base.scopes, 'specs:approve'], sourceRef: 'token:ci' }, A, spec.id, 'requirements', { revision })
    expect(out).toMatchObject({ approved: true, approval: { source: 'api', userId: P.admin.userId } })
    expect((await openRows(spec.id))[0]).toEqual({ userId: P.admin.userId, source: 'api' })
    expect((await activityOf(spec.id)).map((r) => [r.verb, r.source])).toEqual([
      ['specs.phase.approval_added', 'api'],
      ['specs.phase.approved', 'api'],
    ])
    expect((await approvals(P.owner, spec)).phases[0]!.approvals[0]!.source).toBe('api')
    await expectValidWorkflow(spec.id)
  })

  test('a version that cannot be written (over the size limit) records nothing (C18)', async () => {
    const spec = await newSpec()
    const reqId = spec.docs.requirements as string
    // the stored Markdown is behind the document (edits not materialized yet): the version write materializes, and the
    // new text is over the limit
    await w.t.admin`update spec_documents set markdown_sha256 = ${'0'.repeat(64)} where id = ${reqId}`
    await expect(approvePhaseOf({ ...env, maxDocumentBytes: 10 }, { userId: P.owner.userId, source: 'person' }, A, spec.id, 'requirements', { revision: await revisionOf(reqId) })).rejects.toMatchObject({ code: 'limit_reached' })
    expect(await allRows(spec.id)).toEqual([])
    expect(await lockOf(reqId)).toBe('none')
    expect((await workflowOf(spec.id)).approvals).toEqual({})
  })
})

describe('concurrency', () => {
  test('two approvers at once with required 2, 100 runs: both stored, one transition, one approved row, one lock (AC10, C3)', async () => {
    const spec = await newSpec()
    const reqId = spec.docs.requirements as string
    expect((await policy(P.owner, spec, { required: 2 })).status).toBe(200)
    // a fresh rate-limit window (the tests before used the approvers' 30 calls a minute)
    w.clock.now += 121_000
    const approvedRows = () => scalar<number>(w.t.admin`select count(*)::int as n from spec_activity where spec_id = ${spec.id} and verb = 'specs.phase.approved'`)
    for (let run = 0; run < 100; run++) {
      // under the 30 approve calls a minute of each person
      w.clock.now += 2500
      if (run > 0) expect((await reopen(P.owner, spec, 'requirements', `run ${run}`)).status).toBe(200)
      const revision = await revisionOf(reqId)
      const before = await approvedRows()
      const [a, b] = await Promise.all([approve(P.admin, spec, 'requirements', { revision }), approve(P.owner, spec, 'requirements', { revision })])
      expect([a.status, b.status]).toEqual([200, 200])
      expect([a.body.approved, b.body.approved].filter(Boolean).length).toBe(1)
      expect([a.body.count, b.body.count].sort()).toEqual([1, 2])
      expect((await openRows(spec.id, 'requirements')).length).toBe(2)
      expect(await approvedRows()).toBe(before + 1)
      expect(await lockOf(reqId)).toBe('approved')
    }
    expect(await approvedRows()).toBe(100)
    expect(await scalar<number>(w.t.admin`select count(*)::int as n from spec_phase_approvals where spec_id = ${spec.id}`)).toBe(200)
    expect(await scalar<number>(w.t.admin`select count(*)::int as n from spec_document_versions where document_id = ${reqId} and kind = 'approval'`)).toBe(200)
  }, 300_000)

  test('two writers typing while an approver approves the revision their page shows, 50 runs: 200 or 409 stale_revision, and the locked text never changes (AC11, C2)', async () => {
    const spec = await newSpec('requirements-first', { requirements: '# Requirements Document\n\n## Introduction\n\nTyped while approving: \n' })
    const reqId = spec.docs.requirements as string
    const writers = [await connect(P.editor, reqId, 'requirements'), await connect(P.admin, reqId, 'requirements')]
    typing.stop = false
    let typed = 0
    const loops = writers.map(async (p, i) => {
      while (!typing.stop) {
        if (p.status() === 'synced') {
          if (p.unsentText() !== null) p.discardStale()
          try {
            typeOne(p, 'requirements', i === 0 ? 'a' : 'b')
            typed++
          } catch {
            // the provider swapped its document under us: type on the next one
          }
        }
        // people type about 8 characters a second each
        await tick(90 + Math.floor(Math.random() * 60))
      }
    })
    const outcomes = { stored: 0, stale: 0 }
    w.clock.now += 121_000
    try {
      for (let run = 0; run < 50; run++) {
        if ((await workflowOf(spec.id)).approvals.requirements) {
          expect((await reopen(P.owner, spec, 'requirements', `lock race ${run}`)).status).toBe(200)
          await until(() => writers.every((p) => p.status() === 'synced'), 'writers can write again', 4000)
          await tick(150)
        }
        // under the 30 approve calls a minute of a person
        w.clock.now += 2100
        let res = await approve(P.owner, spec, 'requirements', { revision: (await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/documents/${reqId}`)).body.revision })
        // the page shows the newer revision the refusal names: a person who looks again approves that one
        for (let attempt = 0; attempt < 8 && res.status === 409; attempt++) {
          expect(res.body.error.code).toBe('stale_revision')
          outcomes.stale++
          w.clock.now += 2100
          res = await approve(P.owner, spec, 'requirements', { revision: res.body.error.details.revision })
        }
        if (res.status === 409) {
          expect(res.body.error.code).toBe('stale_revision')
          outcomes.stale++
          continue
        }
        expect(res.status).toBe(200)
        outcomes.stored++
        const versionSha = await scalar<string>(w.t.admin`select markdown_sha256 as n from spec_document_versions where id = ${res.body.approval.versionId}`)
        const lastPerson = () => scalar<string | null>(w.t.admin`select max(id)::text as n from spec_document_updates where document_id = ${reqId} and source = 'person'`)
        expect(await scalar<string>(w.t.admin`select markdown_sha256 as n from spec_documents where id = ${reqId}`)).toBe(versionSha)
        const updatesAtLock = await lastPerson()
        // the writers keep typing: nothing of theirs is stored and the text stays the approved one
        await tick(400)
        expect(await scalar<string>(w.t.admin`select markdown_sha256 as n from spec_documents where id = ${reqId}`)).toBe(versionSha)
        expect(await lastPerson()).toBe(updatesAtLock)
      }
    } finally {
      typing.stop = true
      await Promise.all(loops)
    }
    console.log(`AC11: ${outcomes.stored} of 50 runs stored an approval (${outcomes.stale} stale answers on the way); ${typed} keystrokes typed`)
    expect(outcomes.stored).toBeGreaterThan(0)
    expect(typed).toBeGreaterThan(50)
  }, 300_000)
})

describe('review requests', () => {
  test('two requests within 10 minutes send one notification; after 10 minutes another; only approvers can be asked; editors and up ask (AC14, C11)', async () => {
    const spec = await newSpec()
    const path = specPath(spec, '/phases/requirements/review-requests')
    expect((await w.call(P.commenter, 'POST', path, { userIds: [P.owner.userId] })).status).toBe(403)
    const notApprover = await w.call(P.editor, 'POST', path, { userIds: [P.editor2.userId] })
    expect(notApprover.status).toBe(400)
    const first = await w.call(P.editor, 'POST', path, { userIds: [P.owner.userId, P.admin.userId] })
    expect(first.status).toBe(201)
    expect(first.body).toMatchObject({ phase: 'requirements', requestedBy: P.editor.userId, closedAt: null })
    expect(first.body.requestedOf.map((p: { userId: string }) => p.userId)).toEqual([P.owner.userId, P.admin.userId])
    const second = await w.call(P.editor, 'POST', path, { userIds: [P.owner.userId] })
    expect(second.status).toBe(429)
    expect(Number(second.headers.get('retry-after'))).toBeGreaterThan(0)
    const owners = await notificationsOf(P.owner.userId, 'specs.review.requested')
    expect(owners.filter((n) => n.payload.documentId === spec.docs.requirements).length).toBe(1)
    expect(owners.at(-1)!.payload).toEqual({ projectKey: 'APV', specSlug: spec.slug, documentKind: 'requirements', documentId: spec.docs.requirements, actorName: expect.anything() })
    expect((await approvals(P.owner, spec)).phases[0]!.reviewRequests.length).toBe(1)
    // design is not current: no review of it yet
    expect((await w.call(P.editor, 'POST', specPath(spec, '/phases/design/review-requests'), { userIds: [P.owner.userId] })).body.error.code).toBe('not_current_phase')
    w.clock.now += 10 * 60_000 + 1000
    expect((await w.call(P.editor, 'POST', path, { userIds: [P.owner.userId] })).status).toBe(201)
    expect((await notificationsOf(P.owner.userId, 'specs.review.requested')).filter((n) => n.payload.documentId === spec.docs.requirements).length).toBe(2)
    // the approval closes the open requests and tells the owner of the spec and the requester
    expect((await approve(P.admin, spec, 'requirements')).body.approved).toBe(true)
    expect((await approvals(P.owner, spec)).phases[0]!.reviewRequests).toEqual([])
    expect((await notificationsOf(P.editor.userId, 'specs.phase.approved')).some((n) => n.payload.documentId === spec.docs.requirements)).toBe(true)
    expect((await notificationsOf(P.owner.userId, 'specs.phase.approved')).some((n) => n.payload.documentId === spec.docs.requirements)).toBe(true)
  })
})

describe('the routes', () => {
  test('signed out 401, another organisation 404, a deleted spec 404, a long note or reason 400 (AC13, C10, C19, C20)', async () => {
    const spec = await newSpec()
    for (const [method, rest, body] of [
      ['GET', '/approvals', undefined],
      ['PATCH', '/approval-policy', { required: 1 }],
      ['POST', '/phases/requirements/approve', { revision: 1 }],
      ['POST', '/phases/requirements/approvals/withdraw', undefined],
      ['POST', '/phases/requirements/finish', undefined],
      ['POST', '/phases/requirements/reopen', { reason: 'x' }],
      ['POST', '/phases/requirements/review-requests', { userIds: [P.owner.userId] }],
    ] as const) {
      expect((await w.call(null, method, specPath(spec, rest), body)).status).toBe(401)
      expect((await w.call(P.outsider, method, specPath(spec, rest), body)).status).toBe(404)
      expect((await w.call(P.outsider, method, specPath(spec, rest, c.orgB.id), body)).status).toBe(404)
    }
    expect((await approve(P.owner, spec, 'requirements', { revision: 1, note: 'x'.repeat(2001) })).status).toBe(400)
    expect((await approve(P.owner, spec, 'requirements', { revision: 1, extra: true })).status).toBe(400)
    expect((await w.call(P.owner, 'POST', specPath(spec, '/phases/requirements/reopen'), { reason: 'x'.repeat(501) })).status).toBe(400)
    expect((await w.call(P.owner, 'POST', specPath(spec, '/phases/requirements/reopen'), { reason: '   ' })).status).toBe(400)
    expect(await allRows(spec.id)).toEqual([])
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/specs/${spec.id}`)).status).toBe(204)
    expect((await approve(P.owner, spec, 'requirements', { revision: 1 })).status).toBe(404)
  })

  test('the 31st approve call of a person in a minute answers 429 with Retry-After (AC13)', async () => {
    const spec = await newSpec()
    w.clock.now += 121_000
    for (let i = 0; i < 30; i++) expect((await approve(P.editor3, spec, 'requirements', { revision: 1 })).status).not.toBe(429)
    const limited = await approve(P.editor3, spec, 'requirements', { revision: 1 })
    expect(limited.status).toBe(429)
    expect(limited.body.error.code).toBe('rate_limited')
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    w.clock.now += 121_000
    expect((await approve(P.editor3, spec, 'requirements', { revision: 1 })).status).not.toBe(429)
  })
})

describe('time', () => {
  test('approving a 512 KB document: p95 under 500 ms over 20 runs, the version write included (E4)', async () => {
    const para = 'WHEN a member signs in THE system SHALL show the dashboard within 2 seconds of the request. '
    const lines: string[] = ['# Requirements Document', '', '## Introduction', '']
    let size = 0
    while (size < 500 * 1024) {
      const line = `${para.repeat(8)}`
      lines.push(line, '')
      size += line.length + 2
    }
    const spec = await newSpec('requirements-first', { requirements: `${lines.join('\n')}\n` })
    const reqId = spec.docs.requirements as string
    const bytes = await scalar<number>(w.t.admin`select size_bytes as n from spec_documents where id = ${reqId}`)
    expect(bytes).toBeGreaterThan(500 * 1024)
    const times: number[] = []
    w.clock.now += 121_000
    for (let run = 0; run < 20; run++) {
      if (run > 0) expect((await reopen(P.owner, spec, 'requirements', `timing ${run}`)).status).toBe(200)
      const revision = await revisionOf(reqId)
      const t0 = performance.now()
      const res = await w.call(P.owner, 'POST', specPath(spec, '/phases/requirements/approve'), { revision })
      times.push(performance.now() - t0)
      expect(res.status).toBe(200)
    }
    const sorted = [...times].sort((a, b) => a - b)
    const p95 = sorted[Math.ceil(0.95 * sorted.length) - 1]!
    console.log(`E4: approve of a ${bytes}-byte document over HTTP: p50 ${sorted[9]!.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms (20 runs)`)
    expect(p95).toBeLessThan(500)
  }, 300_000)
})
