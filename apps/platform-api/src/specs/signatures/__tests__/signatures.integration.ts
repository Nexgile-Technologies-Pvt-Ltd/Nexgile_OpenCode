/**
 * SGN-11 on PostgreSQL, through the real routes and the fake identity provider: an approval signed with a meaning, right
 * after signing in again.
 *
 * - a policy that asks for signatures takes no other approval; without it nothing changes;
 * - what is kept, what the page says, and the check that finds a text changed by one letter and a changed record;
 * - which sign-in counts: not one from before, not an old one that the provider let pass, not for a second signature;
 * - refusals before the sign-in, what changed meanwhile, two at once, cancelling, other people, API tokens;
 * - guests, deputies, steps, API contracts, a changed policy;
 * - nobody changes or deletes a signature: the application's roles, the purge, an account's and a release's deletion.
 *
 * The ways to sign in (email code, single sign-on) are in test/signing-again.integration.ts, the files in
 * files.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ApprovalPolicyResult, DocumentSignatures, GuestDocumentDetail, SIGNATURE_LIMITS, SignatureCheck, SigningRequest, SigningResult } from '@nexgile/platform-client'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, uniqueEmail, type Person } from '../../../../test/helpers/two-orgs.ts'
import { eraseOrgAudit } from '../../../audit/erase.ts'
import { changeFlag } from '../../../flags/store.ts'
import { approvePhaseOf, tellOutdatedApprovers } from '../../approvals.ts'
import { applyServerChange, startCollab } from '../../collab/index.ts'
import { purgeSpecs } from '../../jobs.ts'
import { approvalsFor } from '../../home-lists.ts'
import { createProject } from '../../store.ts'
import { forgetRequests } from '../keep.ts'
import { signatureKeys } from '../routes.ts'
import { errorOf, RULE, signaturesWorld, TEXT, type SignaturesWorld, type Spec } from './world.ts'

setDefaultTimeout(60_000)

const MINUTE = 60_000
const DAY = 86_400_000
const sha = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

let x: SignaturesWorld
let P: SignaturesWorld['P']

beforeAll(async () => {
  x = await signaturesWorld('sig')
  P = x.P
}, 120_000)
afterAll(async () => {
  // neither a meaning, a note nor a printed name goes into a log line or the audit log
  const logs = x.w.lines.join('\n')
  const audit = JSON.stringify(await x.w.t.admin`select details from audit_events where action like 'specs.%'`)
  for (const word of ['Kimmy', 'Looks right', 'Approver']) expect({ word, logs: logs.includes(word), audit: audit.includes(word) }).toEqual({ word, logs: false, audit: false })
  await x?.close()
}, 60_000)
// 30 approvals a minute a person
beforeEach(() => {
  x.w.clock.now += 61_000
})

type Row = Record<string, any>
const rows = async (q: Promise<unknown>) => (await q) as Row[]
const signatureRows = (spec: Spec) => rows(x.w.t.admin`select * from approval_signatures where spec_id = ${spec.id} order by signed_at, id`)
const approvalRows = (spec: Spec) => rows(x.w.t.admin`select * from spec_phase_approvals where spec_id = ${spec.id} order by created_at, id`)
const documents = (id: string, rest = '') => `/api/v1/orgs/${x.A}/documents/${id}/signatures${rest}`
const listed = async (documentId: string, who: Person = P.owner) => DocumentSignatures.parse((await x.w.call(who, 'GET', documents(documentId))).body).items
const check = async (documentId: string, id: string, who: Person = P.owner) => SignatureCheck.parse((await x.w.call(who, 'GET', documents(documentId, `/${id}/check`))).body)
const approve = async (who: Person, spec: Spec, more: Record<string, unknown> = {}) => x.w.call(who, 'POST', x.path(spec, '/phases/requirements/approve'), { revision: await x.revision(spec), ...more })
/** As somebody who writes to the database past every rule. */
const pastTheRules = (run: (tx: any) => Promise<unknown>) =>
  x.w.t.admin.begin(async (tx) => {
    await tx`alter table approval_signatures disable trigger approval_signatures_keep`
    await run(tx)
    await tx`alter table approval_signatures enable trigger approval_signatures_keep`
  })
const flag = async (on: boolean) => {
  await changeFlag(x.w.t.db, 'specs.signatures', () => ({ enabled: on }), { audit: x.w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SGN-11 test' })
  await x.w.deps.flags.refresh()
}

describe('the policy', () => {
  test('a signature is asked for with one to ten meanings, and taken away with null', async () => {
    const spec = await x.aSpec({}, null)
    expect((await x.approvals(spec)).policy).not.toHaveProperty('signature')
    const bad: unknown[] = [{}, { meanings: [] }, { meanings: ['Approver', 'approver'] }, { meanings: ['a'.repeat(81)] }, { meanings: ['Two\nlines'] }, { meanings: Array.from({ length: 11 }, (_, i) => `M${i}`) }, { meanings: ['  '] }, { meanings: ['Ok'], series: true }]
    for (const signature of bad) expect({ signature, error: errorOf(await x.patch(spec, { signature })) }).toEqual({ signature, error: [400, 'validation_failed'] })
    const meanings = [...Array.from({ length: 9 }, (_, i) => `M${i}`), `${'ü'.repeat(78)}京`]
    const set = await x.patch(spec, { signature: { meanings } })
    expect(ApprovalPolicyResult.parse(set.body).signature).toEqual({ meanings })
    // the other fields stay when it goes, and it stays when they change
    expect(ApprovalPolicyResult.parse((await x.patch(spec, { required: 2 })).body)).toMatchObject({ required: 2, signature: { meanings } })
    const off = ApprovalPolicyResult.parse((await x.patch(spec, { signature: null })).body)
    expect(off).not.toHaveProperty('signature')
    expect(off.required).toBe(2)
    for (const who of [P.ed, P.viewer]) expect(errorOf(await x.patch(spec, { signature: RULE }, who))[0]).toBe(403)
  })

  test('a template hands it to new specs', async () => {
    const made = await x.w.call(P.owner, 'POST', `/api/v1/orgs/${x.A}/approval-templates`, { name: 'Signed', policy: { ...(await x.approvals(await x.aSpec({}, null))).policy, signature: RULE } })
    expect(errorOf(made)).toEqual([201])
    expect(made.body.policy.signature).toEqual(RULE)
    const base = `/api/v1/orgs/${x.A}/spec-projects/${x.projectId}`
    expect(errorOf(await x.w.call(P.owner, 'PUT', `${base}/approval-default`, { templateId: made.body.id }))).toEqual([200])
    const spec = await x.w.call(P.owner, 'POST', `${base}/specs`, { name: 'From a template', type: 'feature', flow: 'requirements-first' })
    expect(errorOf(spec)).toEqual([201])
    expect((await x.w.call(P.owner, 'GET', `/api/v1/orgs/${x.A}/specs/${spec.body.id ?? spec.body.spec.id}/approvals`)).body.policy.signature).toEqual(RULE)
    expect(errorOf(await x.w.call(P.owner, 'PUT', `${base}/approval-default`, { templateId: null }))).toEqual([200])
  })

  test('without the setting an approval is as it was, and there is nothing to sign', async () => {
    const spec = await x.aSpec({}, null)
    expect(errorOf(await x.start(P.ed, spec))).toEqual([409, 'conflict', 'no_signature_asked'])
    const res = await approve(P.ed, spec)
    expect(errorOf(res)).toEqual([200])
    expect(res.body.approval).not.toHaveProperty('signature')
    expect(await signatureRows(spec)).toEqual([])
    expect(await listed(spec.docs.requirements!)).toEqual([])
  })
})

describe('signing', () => {
  test('without signing in again nothing is approved; with it, the approval, the name, the time and the meaning are kept', async () => {
    const spec = await x.aSpec()
    const refused = await approve(P.kim, spec)
    expect(errorOf(refused)).toEqual([409, 'signature_required'])
    expect(refused.body.error.details.meanings).toEqual(RULE.meanings)

    const revision = await x.revision(spec)
    const versions = async () => (await rows(x.w.t.admin`select id from spec_document_versions where document_id = ${spec.docs.requirements!}`)).length
    const before = await versions()
    const begun = await x.started(P.kim, spec, { note: 'Looks right' })
    expect(begun).toMatchObject({ state: 'sign_in', phase: 'requirements', specId: spec.id, meaning: 'Approver', note: 'Looks right', revision, printedName: 'Kim | “Kimmy” Example', timeZone: 'Asia/Kolkata', signBy: null })
    expect(Date.parse(begun.expiresAt) - x.w.clock.now).toBe(SIGNATURE_LIMITS.requestMinutes * MINUTE)
    const back = `/o/acme/specs/S/s/${spec.slug}/requirements?tab=1&sign=${begun.id}`
    expect(Object.fromEntries(new URL(begun.signInUrl, 'https://x.test').searchParams)).toEqual({ prompt: 'login', maxAge: '0', returnTo: back })
    expect(begun.signInUrl.startsWith('/api/v1/auth/sign-in?')).toBe(true)
    // starting tried the approval and left nothing of it
    expect([await approvalRows(spec), await versions(), await x.revision(spec)]).toEqual([[], before, revision])
    // the open browser cannot sign
    expect(errorOf(await x.sign(P.kim, begun.id))).toEqual([409, 'conflict', 'sign_in'])
    expect([await approvalRows(spec), await signatureRows(spec)]).toEqual([[], []])

    const old = P.kim.sessionId
    const again = await x.signInAgain(P.kim, begun)
    expect(again.location).toBe(back)
    expect(x.w.oidc.authorizeRequests.at(-1)?.get('prompt')).toBe('login')
    expect(x.w.oidc.authorizeRequests.at(-1)?.get('max_age')).toBe('0')
    expect(again.sessionId).not.toBe(old)
    x.w.clock.now += 30_000
    const ready = SigningRequest.parse((await x.get(again, begun.id)).body)
    expect(ready.state).toBe('ready')
    expect(Date.parse(ready.signBy!) - x.w.clock.now).toBeLessThanOrEqual(SIGNATURE_LIMITS.confirmMinutes * MINUTE - 30_000)
    expect(Date.parse(ready.signBy!) - x.w.clock.now).toBeGreaterThan(SIGNATURE_LIMITS.confirmMinutes * MINUTE - 32_000)
    const done = await x.sign(again, begun.id)
    expect(errorOf(done)).toEqual([200])
    expect(SigningResult.parse(done.body)).toEqual({ signatureId: begun.id, phase: 'requirements', count: 1, required: 1, approved: true })

    const now = new Date(x.w.clock.now)
    const [row] = await signatureRows(spec)
    const text = ((await rows(x.w.t.admin`select markdown from spec_documents where id = ${spec.docs.requirements!}`))[0]!).markdown as string
    expect(row).toMatchObject({ id: begun.id, printed_name: 'Kim | “Kimmy” Example', meaning: 'Approver', signed_at: now, time_zone: 'Asia/Kolkata', method: 'account', session_id: again.sessionId, user_id: P.kim.userId, text_sha256: sha(text), document_id: spec.docs.requirements })
    expect(Date.parse(row!.signed_local)).toBe(Math.floor(now.getTime() / 1000) * 1000)
    expect(row!.signed_local.endsWith('+05:30')).toBe(true)
    const [approval] = await approvalRows(spec)
    expect([approval!.id, approval!.version_id, approval!.note, approval!.source]).toEqual([row!.approval_id, row!.version_id, 'Looks right', 'person'])

    const shown = (await x.approvals(spec, P.viewer)).phases.find((p) => p.phase === 'requirements')!.approvals[0]!
    expect(shown).toMatchObject({ displayName: 'Kim | “Kimmy” Example', signature: { id: begun.id, meaning: 'Approver', signedLocal: row!.signed_local, timeZone: 'Asia/Kolkata', method: 'account', sha256: sha(text) } })
    for (const who of [P.owner, P.ed, P.viewer]) {
      expect(await listed(spec.docs.requirements!, who)).toEqual([
        { id: begun.id, printedName: 'Kim | “Kimmy” Example', meaning: 'Approver', signedAt: now.toISOString(), signedLocal: row!.signed_local, timeZone: 'Asia/Kolkata', method: 'account', phase: 'requirements', versionId: row!.version_id, revision: shown.revision, sha256: sha(text), sameText: true, withdrawnAt: null },
      ])
    }
    const audited = await rows(x.w.t.admin`select details from audit_events where action = 'specs.phase.approval_added' and details ->> 'specId' = ${spec.id}`)
    expect(audited.map((a) => a.details.signatureId)).toEqual([begun.id])

    // it is done: neither again nor for something else
    expect(SigningRequest.parse((await x.get(again, begun.id)).body).state).toBe('signed')
    expect(errorOf(await x.sign(again, begun.id))).toEqual([409, 'conflict', 'signed'])
    const next = await x.started(again, spec, {}, 'design')
    expect(next.state).toBe('sign_in')
    expect(errorOf(await x.sign(again, next.id))).toEqual([409, 'conflict', 'sign_in'])
    const third = await x.signInAgain(P.kim, next)
    expect(errorOf(await x.sign(third, next.id))).toEqual([200])
    expect(await signatureRows(spec)).toHaveLength(2)
  })

  test('one sign-in is one signature, also for two requests made before it', async () => {
    const [one, two] = [await x.aSpec(), await x.aSpec()]
    const requests = [await x.started(P.kim, one), await x.started(P.kim, two)]
    const again = await x.signInAgain(P.kim, requests[1]!)
    const answers = await Promise.all(requests.map((r) => x.sign(again, r.id)))
    expect(answers.map(errorOf).sort()).toEqual([[200], [409, 'conflict', 'sign_in']])
    expect([...(await signatureRows(one)), ...(await signatureRows(two))]).toHaveLength(1)
    expect([...(await approvalRows(one)), ...(await approvalRows(two))]).toHaveLength(1)
    // the page of the other one asks for a sign-in, and offers no button that would be refused
    const states = await Promise.all(requests.map(async (r) => (await x.get(again, r.id)).body.state))
    expect(states.sort()).toEqual(['sign_in', 'signed'])
  })

  test('a double click signs once', async () => {
    const spec = await x.aSpec({ required: 2 })
    const request = await x.started(P.kim, spec)
    const again = await x.signInAgain(P.kim, request)
    const answers = await Promise.all([1, 2, 3, 4].map(() => x.sign(again, request.id)))
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409, 409, 409])
    expect((await signatureRows(spec)).length).toBe(1)
    expect((await approvalRows(spec)).length).toBe(1)
  })

  test('a sign-in that the identity provider let pass, or that says no time, does not count', async () => {
    const spec = await x.aSpec()
    const request = await x.started(P.kim, spec)
    const tampers: Array<(c: Record<string, unknown>) => Record<string, unknown>> = [
      (c) => ({ ...c, auth_time: (c.auth_time as number) - 3 }),
      (c) => ({ ...c, auth_time: (c.auth_time as number) - 3600 }),
      ({ auth_time: _none, ...c }) => c,
    ]
    for (const tamper of tampers) {
      x.tamper(tamper)
      try {
        const again = await x.signInAgain(P.kim, request)
        expect(SigningRequest.parse((await x.get(again, request.id)).body)).toMatchObject({ state: 'old_sign_in', signBy: null })
        expect(errorOf(await x.sign(again, request.id))).toEqual([409, 'conflict', 'old_sign_in'])
      } finally {
        x.tamper(null)
      }
    }
    expect(await signatureRows(spec)).toEqual([])
    // the request is still there for a real one
    expect(errorOf(await x.sign(await x.signInAgain(P.kim, request), request.id))).toEqual([200])
  })

  test('there are 5 minutes from the sign-in, and 15 from the choice', async () => {
    const spec = await x.aSpec()
    const request = await x.started(P.kim, spec)
    const slow = await x.signInAgain(P.kim, request)
    x.w.clock.now += 5 * MINUTE + 1000
    expect(errorOf(await x.sign(slow, request.id))).toEqual([409, 'conflict', 'sign_in'])
    x.w.clock.now = Date.parse(request.expiresAt) - 1001
    const late = await x.signInAgain(P.kim, request)
    expect(SigningRequest.parse((await x.get(late, request.id)).body)).toMatchObject({ state: 'ready', signBy: request.expiresAt })
    x.w.clock.now += 1
    expect(SigningRequest.parse((await x.get(late, request.id)).body).state).toBe('ended')
    expect(errorOf(await x.sign(late, request.id))).toEqual([409, 'conflict', 'ended'])
    expect(await approvalRows(spec)).toEqual([])
  })

  test('a cancelled one, and one that a newer one took the place of, are over', async () => {
    const spec = await x.aSpec()
    const first = await x.started(P.kim, spec, { meaning: 'Author' })
    const second = await x.started(P.kim, spec, { meaning: 'Reviewer' })
    const again = await x.signInAgain(P.kim, first)
    expect(errorOf(await x.sign(again, first.id))).toEqual([409, 'conflict', 'ended'])
    const cancel = (who: Person, id: string) => x.w.call(who, 'DELETE', `/api/v1/orgs/${x.A}/signing-requests/${id}`)
    expect(errorOf(await cancel(P.ed, second.id))).toEqual([404, 'not_found'])
    expect((await cancel(again, second.id)).status).toBe(204)
    expect((await cancel(again, second.id)).status).toBe(204)
    expect(errorOf(await x.sign(again, second.id))).toEqual([409, 'conflict', 'ended'])
    expect(await approvalRows(spec)).toEqual([])
  })

  test('nobody signs what somebody else began, or with a token', async () => {
    const spec = await x.aSpec()
    const request = await x.started(P.kim, spec)
    const again = await x.signInAgain(P.ed, request)
    for (const who of [again, P.owner, P.viewer, P.stranger]) {
      expect(errorOf(await x.get(who, request.id))).toEqual([404, 'not_found'])
      expect(errorOf(await x.sign(who, request.id))).toEqual([404, 'not_found'])
    }
    expect((await x.get(null, request.id)).status).toBe(401)
    expect((await x.sign(null, request.id)).status).toBe(401)

    const kim = await x.signInAgain(P.kim, request)
    // making a token asks for a sign-in of the last minutes, on the clock of these tests
    x.tamper((c) => ({ ...c, auth_time: Math.floor(x.w.clock.now / 1000) }))
    const fresh = await x.w.signIn(P.kim.email)
    x.tamper(null)
    const token = await x.w.call(fresh, 'POST', `/api/v1/orgs/${x.A}/me/api-tokens`, { name: 'Robot', scopes: ['org:read', 'specs:read', 'specs:write'] })
    expect(errorOf(token)).toEqual([201])
    const headers = { authorization: `Bearer ${token.body.token}` }
    const as = (method: string, path: string, body?: unknown) => x.w.call(null, method, path, body, headers)
    expect((await as('GET', '/api/v1/orgs')).status).toBe(200)
    const base = `/api/v1/orgs/${x.A}/signing-requests/${request.id}`
    const tries = [
      await as('POST', x.path(spec, '/phases/requirements/approve'), { revision: await x.revision(spec) }),
      await as('POST', x.path(spec, '/phases/requirements/signing-requests'), { revision: await x.revision(spec), meaning: 'Approver', timeZone: 'UTC' }),
      await as('GET', base),
      await as('POST', `${base}/sign`),
    ]
    expect(tries.map((a) => a.status)).toEqual([401, 401, 401, 401])
    expect([await approvalRows(spec), await signatureRows(spec)]).toEqual([[], []])
    expect(errorOf(await x.sign(kim, request.id))).toEqual([200])
  })

  test('a program that may approve elsewhere cannot here, not even with the request of its person', async () => {
    const spec = await x.aSpec()
    const request = await x.started(P.kim, spec)
    await x.signInAgain(P.kim, request)
    const revision = await x.revision(spec)
    const [session] = await x.w.t.admin<{ id: string }[]>`select id from user_sessions where user_id = ${P.kim.userId} order by created_at desc limit 1`
    const now = new Date(x.w.clock.now)
    const signing = { id: request.id, session: { sessionId: session!.id, createdAt: now, provedAt: now, signInWay: 'account' as const }, keys: signatureKeys(x.w.deps) }
    for (const source of ['api', 'mcp'] as const) {
      const program = { userId: P.kim.userId, source, scopes: ['specs.document.read', 'specs:approve'] }
      for (const input of [{ revision }, { revision, signing }]) {
        await expect(approvePhaseOf(x.env, program, x.A, spec.id, 'requirements', input)).rejects.toMatchObject({ code: 'signature_required' })
      }
    }
    expect([await approvalRows(spec), await signatureRows(spec)]).toEqual([[], []])
  })

  test('what keeps somebody from approving is said before they sign in', async () => {
    const spec = await x.aSpec()
    expect(errorOf(await x.start(P.viewer, spec))[0]).toBe(403)
    expect(errorOf(await x.start(P.stranger, spec))[0]).toBe(404)
    expect(errorOf(await x.start(P.kim, spec, { revision: 999 }))).toEqual([409, 'stale_revision'])
    expect(errorOf(await x.start(P.kim, spec, {}, 'design'))).toEqual([409, 'not_current_phase'])
    expect(errorOf(await x.start(P.kim, spec, { meaning: 'approver' }))).toEqual([409, 'conflict', 'meaning_gone'])
    expect(errorOf(await x.start(P.kim, spec, { timeZone: 'Mars/Olympus' }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await x.start(P.kim, spec, { timeZone: '<b>' }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await x.start(P.kim, spec, { note: 'n'.repeat(5000) }))).toEqual([400, 'validation_failed'])
    await x.w.t.admin`update users set display_name = '  ' where id = ${P.ed.userId}`
    try {
      expect(errorOf(await x.start(P.ed, spec))).toEqual([409, 'conflict', 'name_missing'])
    } finally {
      await x.w.t.admin`update users set display_name = 'Ed Editor' where id = ${P.ed.userId}`
    }
    await x.w.call(P.owner, 'POST', `/api/v1/orgs/${x.A}/documents/${spec.docs.requirements}/comment-threads`, { anchor: { type: 'document' }, body: 'Wait' })
    await x.patch(spec, { blockOnOpenComments: true })
    expect(errorOf(await x.start(P.kim, spec))).toEqual([409, 'open_comments'])
    expect(await rows(x.w.t.admin`select 1 from approval_signing_requests where spec_id = ${spec.id}`)).toEqual([])
  })

  test('a page to come back to is one of ours', async () => {
    const spec = await x.aSpec()
    for (const returnTo of ['https://evil.test/x', '//evil.test', '/\\evil.test', undefined, 'javascript:alert(1)']) {
      const { id, signInUrl } = await x.started(P.kim, spec, { returnTo })
      expect(new URL(signInUrl, 'https://x.test').searchParams.get('returnTo')).toBe(`/?sign=${id}`)
    }
    const { id, signInUrl } = await x.started(P.kim, spec, { returnTo: '/o/acme?sign=old&a=%26#part' })
    expect(new URL(signInUrl, 'https://x.test').searchParams.get('returnTo')).toBe(`/o/acme?sign=${id}&a=%26`)
  })

  test('what changed while they signed in is refused, and nothing is signed', async () => {
    const spec = await x.aSpec()
    const request = await x.started(P.kim, spec)
    let again = await x.signInAgain(P.kim, request)
    await x.patch(spec, { signature: { meanings: ['Checked'] } })
    expect(errorOf(await x.sign(again, request.id))).toEqual([409, 'conflict', 'meaning_gone'])
    await x.patch(spec, { signature: null })
    expect(errorOf(await x.sign(again, request.id))).toEqual([409, 'conflict', 'no_signature_asked'])
    await x.patch(spec, { signature: RULE })
    // the text moved on
    await x.w.t.admin`update spec_documents set revision = revision + 1 where id = ${spec.docs.requirements!}`
    expect(errorOf(await x.sign(again, request.id))).toEqual([409, 'stale_revision'])
    await x.w.t.admin`update spec_documents set revision = revision - 1 where id = ${spec.docs.requirements!}`
    // they may not approve any more
    await x.patch(spec, { approverRoles: ['admin'] })
    expect(errorOf(await x.sign(again, request.id))[0]).toBe(403)
    await x.patch(spec, { approverRoles: ['editor', 'admin'] })
    // RPL-9: the system of the project was switched off
    const open = await switchOff(x.w.t.admin, x.A, x.projectId)
    expect(errorOf(await x.sign(again, request.id))[0]).toBe(403)
    await open()
    expect([await approvalRows(spec), await signatureRows(spec)]).toEqual([[], []])
    again = await x.signInAgain(P.kim, request)
    expect(errorOf(await x.sign(again, request.id))).toEqual([200])
  })

  test('the kill switch: nobody signs or starts to ask for it, and nothing is approved without', async () => {
    const [spec, plain] = [await x.aSpec(), await x.aSpec({}, null)]
    const request = await x.started(P.kim, spec)
    const again = await x.signInAgain(P.kim, request)
    const { result } = await x.signed(P.ed, await x.aSpec())
    await flag(false)
    try {
      expect(errorOf(await x.start(P.kim, spec))).toEqual([403, 'feature_disabled'])
      expect(errorOf(await x.sign(again, request.id))).toEqual([403, 'feature_disabled'])
      expect(errorOf(await approve(P.kim, spec))).toEqual([409, 'signature_required'])
      expect(errorOf(await x.patch(plain, { signature: RULE }))).toEqual([403, 'feature_disabled'])
      expect(errorOf(await approve(P.kim, plain))).toEqual([200])
      // what there is can be read, and the setting taken away
      const signed = (await rows(x.w.t.admin`select document_id from approval_signatures where id = ${result.signatureId}`))[0]!.document_id as string
      expect((await check(signed, result.signatureId)).fits).toBe(true)
      expect(errorOf(await x.patch(spec, { signature: { meanings: ['Checked', ...RULE.meanings] } }))).toEqual([200])
      expect(errorOf(await x.patch(spec, { signature: null }))).toEqual([200])
      expect(errorOf(await approve(P.kim, spec))).toEqual([200])
    } finally {
      await flag(true)
    }
  })
})

describe('checking a signature', () => {
  test('it fits; a text changed by one letter in the database does not, nor does a changed record', async () => {
    const spec = await x.aSpec()
    const { result } = await x.signed(P.kim, spec)
    const doc = spec.docs.requirements!
    const [row] = await signatureRows(spec)
    expect(await check(doc, result.signatureId, P.viewer)).toEqual({ signatureId: result.signatureId, checkedAt: new Date(x.w.clock.now).toISOString(), fits: true, text: { versionId: row!.version_id, revision: Number(row!.revision), signed: row!.text_sha256, found: row!.text_sha256 }, record: 'intact' })

    // the sum beside the text is not what is compared
    await x.w.t.admin`update spec_document_versions set markdown = replace(markdown, 'takes', 'makes') where id = ${row!.version_id}`
    const changed = await check(doc, result.signatureId)
    expect(changed).toMatchObject({ fits: false, record: 'intact', text: { signed: row!.text_sha256, found: sha(TEXT.replace('takes', 'makes')) } })
    await x.w.t.admin`update spec_document_versions set markdown = replace(markdown, 'makes', 'takes') where id = ${row!.version_id}`
    expect((await check(doc, result.signatureId)).fits).toBe(true)

    // each printed thing, changed past every rule of the database
    const forged: Array<[string, unknown]> = [['printed_name', 'Mallory'], ['meaning', 'Reviewer'], ['signed_at', new Date(0)], ['signed_local', '2020-01-01T00:00:00+00:00'], ['time_zone', 'UTC'], ['method', 'email_code'], ['text_sha256', sha('x')], ['revision', 77], ['guest_domain', 'evil.test'], ['signed_for', 'Somebody'], ['proved_at', new Date(0)], ['session_id', Bun.randomUUIDv7()], ['phase', 'design']]
    for (const [column, value] of forged) {
      await pastTheRules((tx) => tx`update approval_signatures set ${tx({ [column]: value })} where id = ${result.signatureId}`)
      const { fits, record } = await check(doc, result.signatureId)
      expect({ column, fits, record }).toEqual({ column, fits: false, record: 'changed' })
      await pastTheRules((tx) => tx`update approval_signatures set ${tx({ [column]: row![column] })} where id = ${result.signatureId}`)
    }
    expect(await check(doc, result.signatureId)).toMatchObject({ fits: true, record: 'intact' })
  })

  test('with a new key the old one still tells; without it nobody can say', async () => {
    const spec = await x.aSpec()
    const { result } = await x.signed(P.kim, spec)
    const { notifications } = x.w.config
    const path = documents(spec.docs.requirements!, `/${result.signatureId}/check`)
    const key = new Uint8Array(32).fill(7)
    const rotated = x.w.app({ config: { notifications: { ...notifications, unsubscribeKey: key, previousUnsubscribeKeys: [notifications.unsubscribeKey] } } })
    expect((await rotated.call(P.owner, 'GET', path)).body).toMatchObject({ fits: true, record: 'intact' })
    const gone = x.w.app({ config: { notifications: { ...notifications, unsubscribeKey: key, previousUnsubscribeKeys: [] } } })
    expect((await gone.call(P.owner, 'GET', path)).body).toMatchObject({ fits: false, record: 'unknown', text: { found: expect.any(String) } })
  })

  test('only who reads the document, and only with its own signatures', async () => {
    const [one, two] = [await x.aSpec(), await x.aSpec()]
    const { result } = await x.signed(P.kim, one)
    const doc = one.docs.requirements!
    expect(errorOf(await x.w.call(P.owner, 'GET', documents(two.docs.requirements!, `/${result.signatureId}/check`)))).toEqual([404, 'not_found'])
    expect(errorOf(await x.w.call(P.owner, 'GET', documents(one.docs.design!, `/${result.signatureId}/check`)))).toEqual([404, 'not_found'])
    for (const path of [documents(doc), documents(doc, `/${result.signatureId}/check`)]) {
      expect(errorOf(await x.w.call(P.stranger, 'GET', path))).toEqual([404, 'not_found'])
      expect((await x.w.call(null, 'GET', path)).status).toBe(401)
      expect((await x.w.call(P.viewer, 'GET', path)).status).toBe(200)
    }
    // the project is private: a colleague without a role in it is told nothing
    const colleague = await x.w.signIn(uniqueEmail('colleague', 'a.test'))
    await addMember(x.w, x.A, colleague, 'editor')
    for (const path of [documents(doc), documents(doc, `/${result.signatureId}/check`)]) expect(errorOf(await x.w.call(colleague, 'GET', path))).toEqual([404, 'not_found'])
    expect(errorOf(await x.start(colleague, one))).toEqual([404, 'not_found'])
  })

  test('a withdrawn approval and a reopened phase keep their signatures', async () => {
    const spec = await x.aSpec({ required: 2 })
    const { result } = await x.signed(P.kim, spec)
    expect(errorOf(await x.w.call(P.kim, 'POST', x.path(spec, '/phases/requirements/approvals/withdraw')))).toEqual([200])
    expect(await listed(spec.docs.requirements!)).toMatchObject([{ id: result.signatureId, withdrawnAt: new Date(x.w.clock.now).toISOString(), sameText: true }])
    x.w.clock.now += 1000
    const second = await x.signed(P.kim, spec, { meaning: 'Reviewer' })
    await x.signed(P.ed, spec)
    x.w.clock.now += 1000
    expect(errorOf(await x.w.call(P.owner, 'POST', x.path(spec, '/phases/requirements/reopen'), { reason: 'More' }))).toEqual([200])
    const all = await listed(spec.docs.requirements!)
    expect(all.map((s) => [s.printedName, s.meaning, s.withdrawnAt !== null])).toEqual([['Ed Editor', 'Approver', true], ['Kim | “Kimmy” Example', 'Reviewer', true], ['Kim | “Kimmy” Example', 'Approver', true]])
    expect((await check(spec.docs.requirements!, second.result.signatureId)).fits).toBe(true)
  })
})

describe('who signs, and what', () => {
  test('a guest signs with their name and mail domain', async () => {
    const spec = await x.aSpec()
    const guest = await x.w.signIn(uniqueEmail('gina', 'client.test'))
    x.names.set(guest.email, 'Gina Guest')
    await x.w.t.admin`update users set display_name = 'Gina Guest' where id = ${guest.userId}`
    await guestRows(x.w.t.admin, { orgId: x.A, projectId: x.projectId, by: P.owner.userId, userId: guest.userId, email: guest.email, documentId: spec.docs.requirements!, role: 'approver', now: x.w.clock.now })
    expect(errorOf(await x.patch(spec, { phases: { requirements: { approverRoles: [], approvers: [guest.userId], required: 1 } } }))).toEqual([200])
    const base = `/api/v1/orgs/${x.A}/guest/documents/${spec.docs.requirements}`
    const detail = GuestDocumentDetail.parse((await x.w.call(guest, 'GET', base)).body)
    expect(detail.signing!.signature).toEqual(RULE)
    const body = { revision: detail.signing!.revision, meaning: 'Reviewer', timeZone: 'America/New_York', returnTo: `/guest/${spec.docs.requirements}` }
    expect(errorOf(await x.w.call(guest, 'POST', `${base}/approve`, { revision: detail.signing!.revision }))).toEqual([409, 'signature_required'])
    // a member has the document's own page for it
    expect(errorOf(await x.w.call(P.ed, 'POST', `${base}/signing-requests`, body))).toEqual([404, 'not_found'])
    const begun = await x.w.call(guest, 'POST', `${base}/signing-requests`, body)
    expect(errorOf(begun)).toEqual([201])
    const request = SigningRequest.parse(begun.body)
    expect(request).toMatchObject({ printedName: 'Gina Guest', guest: { domain: 'client.test' } })
    // RPL-9: switched off before they signed, or before they began
    const open = await switchOff(x.w.t.admin, x.A, x.projectId)
    const early = await x.signInAgain(guest, request)
    expect([errorOf(await x.sign(early, request.id))[0], errorOf(await x.w.call(guest, 'POST', `${base}/signing-requests`, body))[0]]).toEqual([403, 403])
    expect(await signatureRows(spec)).toEqual([])
    await open()
    const again = await x.signInAgain(guest, request)
    expect(errorOf(await x.sign(again, request.id))).toEqual([200])
    const [shown] = await listed(spec.docs.requirements!, again)
    expect(shown).toMatchObject({ printedName: 'Gina Guest', guest: { domain: 'client.test' }, meaning: 'Reviewer', timeZone: 'America/New_York' })
    expect((await check(spec.docs.requirements!, request.id, again)).fits).toBe(true)
    expect(GuestDocumentDetail.parse((await x.w.call(again, 'GET', base)).body).approval).toBe('approved')
    // another document of the spec was not given to them
    expect(errorOf(await x.w.call(again, 'GET', documents(spec.docs.design!)))).toEqual([404, 'not_found'])
    // the account goes, the signature stays
    await x.w.t.admin`delete from users where id = ${guest.userId}`
    expect((await signatureRows(spec))[0]).toMatchObject({ user_id: null, printed_name: 'Gina Guest', guest_domain: 'client.test' })
    expect((await check(spec.docs.requirements!, request.id)).fits).toBe(true)
  })

  test('a deputy signs in their own name, for somebody', async () => {
    const day = (days: number) => new Date(x.w.clock.now + days * DAY).toISOString().slice(0, 10)
    const spec = await x.aSpec({ approverRoles: [], approvers: [P.kim.userId] })
    const set = await x.w.call(P.kim, 'POST', `/api/v1/orgs/${x.A}/spec-deputies`, { deputyUserId: P.ed.userId, from: day(0), until: day(5), timeZone: 'UTC', projectIds: null })
    expect(errorOf(set)).toEqual([201])
    x.w.clock.now += MINUTE
    const { request, result } = await x.signed(P.ed, spec)
    // what they read before they sign is what is printed
    expect(request).toMatchObject({ printedName: 'Ed Editor', signedFor: 'Kim | “Kimmy” Example' })
    expect(await listed(spec.docs.requirements!)).toMatchObject([{ id: result.signatureId, printedName: 'Ed Editor', signedFor: 'Kim | “Kimmy” Example' }])
    expect((await check(spec.docs.requirements!, result.signatureId)).fits).toBe(true)
    await x.w.t.admin`delete from person_deputies where org_id = ${x.A}`
  })

  test('with steps, each approval is signed, in its step', async () => {
    const steps = [
      { id: 'legal', name: 'Legal', order: 1, required: 1, approverRoles: [], approvers: [P.kim.userId] },
      { id: 'tech', name: 'Tech', order: 2, required: 1, approverRoles: [], approvers: [P.ed.userId] },
    ]
    const spec = await x.aSpec({ steps })
    expect(errorOf(await x.start(P.ed, spec, { stepId: 'tech' }))[0]).toBe(409)
    expect((await x.signed(P.kim, spec, { stepId: 'legal' })).result).toMatchObject({ count: 1, required: 2, approved: false })
    expect((await x.signed(P.ed, spec)).result).toMatchObject({ count: 2, required: 2, approved: true })
    expect((await x.approvals(spec)).phases[0]!.approvals.map((a) => [a.step?.name, a.signature?.meaning])).toEqual([['Legal', 'Approver'], ['Tech', 'Approver']])
  })

  test('the design is signed with its API contracts', async () => {
    const spec = await x.aSpec()
    await x.signed(P.kim, spec)
    const yaml = 'openapi: 3.1.0\ninfo:\n  title: Orders\n  version: 1.0.0\npaths: {}\n'
    const contract = await x.w.call(P.owner, 'POST', x.path(spec, '/contracts'), { name: 'orders.yaml', text: yaml })
    expect(errorOf(contract)).toEqual([201])
    const id = contract.body.id as string
    const { result } = await x.signed(P.ed, spec, { contracts: [{ documentId: id, revision: contract.body.revision }] }, 'design')
    const [onContract] = await listed(id)
    expect(onContract).toMatchObject({ id: result.signatureId, phase: 'design', sha256: sha(yaml), sameText: true })
    expect(await check(id, result.signatureId)).toMatchObject({ fits: true, text: { signed: sha(yaml), found: sha(yaml) } })
    await x.w.t.admin`update spec_document_versions set markdown = markdown || '#' where id = ${onContract!.versionId}`
    expect(await check(id, result.signatureId)).toMatchObject({ fits: false, record: 'intact', text: { found: sha(`${yaml}#`) } })
    // the design itself fits, but not all that was signed with it
    const design = await check(spec.docs.design!, result.signatureId)
    expect(design).toMatchObject({ fits: false, others: 1, record: 'intact' })
    expect(design.text.found).toBe(design.text.signed)
  })

  test('a signature counts for the text it was given for, also without steps: who signed is told once, and signs the new text again', async () => {
    const spec = await x.aSpec({ required: 2 })
    const doc = spec.docs.requirements!
    expect(errorOf(await x.w.call(P.owner, 'POST', x.path(spec, '/phases/requirements/review-requests'), { userIds: [P.kim.userId] }))).toEqual([201])
    /** The specs whose approval Kim reads on the project's home that they are asked for. */
    const askedOfKim = async () => (await x.w.t.db.withOrg(x.A, (tx) => approvalsFor(tx, { id: x.projectId } as Parameters<typeof approvalsFor>[1], P.kim.userId, 'editor'))).items.map((r) => r.specId).filter((id) => id === spec.id)
    expect(await askedOfKim()).toEqual([spec.id])
    const { result } = await x.signed(P.kim, spec)
    expect(result).toMatchObject({ count: 1, required: 2, approved: false })
    expect(await askedOfKim()).toEqual([])
    const collab = await startCollab({ db: x.w.t.db, config: { ...x.w.config.specsCollab, materializeDebounceMs: 30, materializeMaxMs: 200 }, logger: x.w.deps.logger, authenticator: x.w.deps.authenticator, audit: x.w.deps.auditSink, now: () => x.w.clock.now })
    try {
      await applyServerChange(x.A, doc, { kind: 'api', actorUserId: P.owner.userId }, ({ doc: ydoc, adapter, kind }) => adapter.applyMarkdown(ydoc, `${TEXT}\nOne more line.\n`, kind, 'api'))
      for (let i = 0; i < 250 && !((await rows(x.w.t.admin`select markdown from spec_documents where id = ${doc}`))[0]!.markdown as string).includes('One more line.'); i++) await Bun.sleep(20)
    } finally {
      await collab.close()
    }
    for (let i = 0; i < 2; i++) await tellOutdatedApprovers(x.env, { orgId: x.A, documentId: doc, specId: spec.id })
    expect(await rows(x.w.t.admin`select user_id, payload ->> 'stepName' as step from notifications where type = 'specs.phase.approval_outdated' and payload ->> 'documentId' = ${doc}`)).toEqual([{ user_id: P.kim.userId, step: '' }])
    const now = (await x.approvals(spec, P.kim)).phases.find((p) => p.phase === 'requirements')!
    expect([now.mayApprove, now.mayFinish, now.approvals.map((a) => [a.userId, a.outdated ?? false, a.earlierText ?? false])]).toEqual([true, false, [[P.kim.userId, true, false]]])
    expect(await askedOfKim()).toEqual([spec.id])
    // the other one signs the new text: that is one of two, not the end of the phase
    expect((await x.signed(P.ed, spec)).result).toMatchObject({ count: 1, required: 2, approved: false })
    expect((await x.signed(P.kim, spec)).result).toMatchObject({ count: 2, required: 2, approved: true })
    expect((await approvalRows(spec)).map((a) => [a.user_id, a.withdraw_reason, a.withdrawn_at !== null])).toEqual([[P.kim.userId, 'text_changed', true], [P.ed.userId, null, false], [P.kim.userId, null, false]])
    // the signature of the earlier text stays, with the text that it was given for
    expect((await listed(doc)).map((s) => [s.printedName, s.sameText, s.withdrawnAt !== null])).toEqual([['Kim | “Kimmy” Example', true, false], ['Ed Editor', true, false], ['Kim | “Kimmy” Example', false, true]])
  })

  test('a policy that starts to ask drops approvals without a signature; one that stops keeps the signed ones', async () => {
    const spec = await x.aSpec({ required: 2 }, null)
    expect(errorOf(await approve(P.kim, spec))).toEqual([200])
    const asked = ApprovalPolicyResult.parse((await x.patch(spec, { signature: RULE })).body)
    expect(asked.dropped).toMatchObject([{ phase: 'requirements', userId: P.kim.userId }])
    expect((await approvalRows(spec)).map((a) => a.withdraw_reason)).toEqual(['policy_changed'])
    await x.signed(P.kim, spec)
    const stopped = ApprovalPolicyResult.parse((await x.patch(spec, { signature: null })).body)
    expect(stopped.dropped ?? []).toEqual([])
    expect((await approve(P.ed, spec)).body).toMatchObject({ approved: true, count: 2 })
  })
})

describe('nobody changes or deletes a signature', () => {
  test('neither the application, nor whoever writes to the database without switching the rules off', async () => {
    const spec = await x.aSpec()
    const { result } = await x.signed(P.kim, spec)
    const id = result.signatureId
    for (const run of [
      (tx: any) => tx.sql`update approval_signatures set meaning = 'Author' where id = ${id}`,
      (tx: any) => tx.sql`delete from approval_signatures where id = ${id}`,
      (tx: any) => tx.sql`update approval_signatures set user_id = null where id = ${id}`,
    ]) {
      await expect(x.w.t.db.withOrg(x.A, run)).rejects.toThrow(/permission denied/)
      await expect(
        x.w.t.admin.begin(async (sql) => {
          await sql`set local role nexgile_system`
          await run({ sql })
        }),
      ).rejects.toThrow(/permission denied/)
    }
    await expect(x.w.t.admin`update approval_signatures set printed_name = 'Mallory' where id = ${id}`.execute()).rejects.toThrow(/does not change/)
    await expect(x.w.t.admin`update approval_signatures set user_id = ${P.ed.userId} where id = ${id}`.execute()).rejects.toThrow(/does not change/)
    for (const [table, key] of [['approval_signatures', id], ['specs', spec.id], ['spec_phase_approvals', (await approvalRows(spec))[0]!.id], ['spec_documents', spec.docs.requirements!]] as const) {
      await expect(x.w.t.admin.unsafe(`delete from ${table} where id = '${key}'`).execute()).rejects.toThrow(/is not deleted/)
    }
    expect(await signatureRows(spec)).toHaveLength(1)
  })

  test('the purge passes a spec, a contract and a project over that hold one', async () => {
    const [signed, plain] = [await x.aSpec(), await x.aSpec()]
    await x.signed(P.kim, signed)
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const { id: project } = await x.w.t.db.withOrg(x.A, (tx) => createProject(tx, x.sctx, actor, { name: 'Empty', key: 'EMPTY', visibility: 'private' }), { userId: P.owner.userId })
    await x.w.t.admin`update spec_projects set archived_at = ${new Date(x.w.clock.now)} where id = ${project}`
    await x.w.t.admin`update specs set deleted_at = ${new Date(x.w.clock.now)} where id = any(${`{${signed.id},${plain.id}}`}::uuid[])`
    const purged = await purgeSpecs(x.w.t.db, x.w.clock.now + 40 * DAY)
    expect(purged).toMatchObject({ specs: 1, projects: 1 })
    expect((await rows(x.w.t.admin`select id from specs where id = any(${`{${signed.id},${plain.id}}`}::uuid[])`)).map((r) => r.id)).toEqual([signed.id])
    await x.w.t.admin`update spec_projects set archived_at = ${new Date(x.w.clock.now)} where id = ${x.projectId}`
    try {
      expect(await purgeSpecs(x.w.t.db, x.w.clock.now + 40 * DAY)).toMatchObject({ specs: 0, projects: 0, documents: 0 })
      expect(await signatureRows(signed)).toHaveLength(1)
    } finally {
      await x.w.t.admin`update spec_projects set archived_at = null where id = ${x.projectId}`
    }
  })

  test('what stays because it was signed says so where it can be brought back; the rest is announced for deletion', async () => {
    const [signed, plain, open] = [await x.aSpec(), await x.aSpec(), await x.aSpec()]
    await x.signed(P.kim, signed)
    await x.signed(P.kim, open)
    const contract = await x.w.call(P.owner, 'POST', x.path(open, '/contracts'), { name: 'signed.yaml', text: 'openapi: 3.1.0\ninfo:\n  title: Orders\n  version: 1.0.0\npaths: {}\n' })
    await x.signed(P.ed, open, { contracts: [{ documentId: contract.body.id, revision: contract.body.revision }] }, 'design')
    const project = `/api/v1/orgs/${x.A}/spec-projects/${x.projectId}`
    const at = new Date(x.w.clock.now)
    await x.w.t.admin`update specs set deleted_at = ${at} where id = any(${`{${signed.id},${plain.id}}`}::uuid[])`
    await x.w.t.admin`update spec_documents set deleted_at = ${at} where id = ${contract.body.id}`
    const said = async (list: string, ids: string[]) => ids.map(((items: Array<{ id: string; staysStored?: true }>) => (id: string) => items.find((i) => i.id === id)?.staysStored ?? null)((await x.w.call(P.owner, 'GET', list)).body.items))
    expect(await said(`${project}/deleted-specs?limit=100`, [signed.id, plain.id])).toEqual([true, null])
    expect(await said(`${project}/deleted-documents?limit=100`, [contract.body.id])).toEqual([true])

    // the project says it to those who may archive it, before they do; the list of the archived ones to those who may bring it back
    expect([(await x.w.call(P.owner, 'GET', project)).body.staysStored, (await x.w.call(P.ed, 'GET', project)).body.staysStored]).toEqual([true, undefined])
    await x.w.t.admin`update spec_projects set archived_at = ${at} where id = ${x.projectId}`
    try {
      expect(await said(`/api/v1/orgs/${x.A}/archived-spec-projects?limit=100`, [x.projectId])).toEqual([true])
    } finally {
      await x.w.t.admin`update spec_projects set archived_at = null where id = ${x.projectId}`
    }
  })

  test('a request goes a day after it ended', async () => {
    const spec = await x.aSpec()
    const { id, expiresAt } = await x.started(P.kim, spec)
    const there = () => rows(x.w.t.admin`select 1 from approval_signing_requests where id = ${id}`)
    await forgetRequests(x.w.t.db, Date.parse(expiresAt) + DAY)
    expect(await there()).toHaveLength(1)
    await forgetRequests(x.w.t.db, Date.parse(expiresAt) + DAY + 1)
    expect(await there()).toEqual([])
  })

  test('a deleted account leaves its printed name, a renamed one its old name', async () => {
    const spec = await x.aSpec({ required: 2 })
    const leaver = await x.w.signIn(uniqueEmail('leaver', 'a.test'))
    x.names.set(leaver.email, 'Lee Leaver')
    await x.w.t.admin`update users set display_name = 'Lee Leaver' where id = ${leaver.userId}`
    await x.w.t.admin`insert into memberships (org_id, user_id, role) values (${x.A}, ${leaver.userId}, 'editor')`
    await x.w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role) values (${x.A}, ${x.projectId}, ${leaver.userId}, 'editor')`
    const { result } = await x.signed(leaver, spec)
    await x.w.t.admin`update users set display_name = 'Another Name' where id = ${leaver.userId}`
    const name = async () => (await x.approvals(spec)).phases[0]!.approvals[0]!.displayName
    expect([await name(), (await listed(spec.docs.requirements!))[0]!.printedName]).toEqual(['Lee Leaver', 'Lee Leaver'])
    await x.w.t.admin`delete from users where id = ${leaver.userId}`
    expect([await name(), (await listed(spec.docs.requirements!))[0]!.printedName]).toEqual(['Lee Leaver', 'Lee Leaver'])
    expect((await check(spec.docs.requirements!, result.signatureId)).fits).toBe(true)
  })

  test('a release with a signed approval is not deleted', async () => {
    const spec = await x.aSpec()
    await x.signed(P.kim, spec)
    const base = `/api/v1/orgs/${x.A}`
    const plan = await x.w.call(P.owner, 'POST', `${base}/spec-projects/${x.projectId}/releases`, { name: 'Signed 1.0', kind: 'baseline' })
    expect(errorOf(plan)).toEqual([201])
    const id = plan.body.release.id as string
    const frozen = await x.w.call(P.owner, 'POST', `${base}/spec-releases/${id}/freeze`, { version: 1 })
    expect(errorOf(frozen)[0]).toBeLessThan(300)
    expect(errorOf(await x.w.call(P.owner, 'DELETE', `${base}/spec-releases/${id}`, { reason: 'No' }))).toEqual([409, 'release_signed'])
  })

  test('the deletion of the organisation takes them along', async () => {
    const spec = await x.aSpec()
    await x.signed(P.kim, spec)
    // the tenant's last step: the row of the organisation goes, and everything of it by its foreign keys
    const erased = x.w.t.db.system('retention.sweep', async (tx) => {
      await eraseOrgAudit(tx, x.A)
      await tx.sql`delete from organizations where id = ${x.A}`
      expect(await tx.sql`select 1 from approval_signatures where org_id = ${x.A}`).toHaveLength(0)
      throw new Error('undone')
    })
    await expect(erased).rejects.toThrow('undone')
    expect(await signatureRows(spec)).toHaveLength(1)
  })
})
