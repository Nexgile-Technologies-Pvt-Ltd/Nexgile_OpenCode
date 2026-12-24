/**
 * RPL-5 on PostgreSQL: the plan for a switch-over and a run of it as a Word file and a PDF, through the routes and the job of
 * SGN-3, so that the team has it at hand when Nexgile cannot be reached.
 *
 * - It holds the steps with their times as the clock in the plan's time zone says them, who does them, what they wait for,
 *   how to check and undo them, and how to reach people; a run also what happened when.
 * - Its person is told, and the audit entry has no title and no text.
 * - Who may ask and download, a plan or a run of another project, plan or organisation, and the kill switch of the plans.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { CutoverActionBody, CutoverPlan, CutoverRun, DocumentFileFormat, SpecDocumentFile } from '@nexgile/platform-client'
import { pdfFile } from '../../doc-files/__tests__/pdf-files.ts'
import { wordFile } from '../../doc-files/__tests__/word-files.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MAKE_JOB } from '../doc-files/files.ts'
import { documentFilesEnv, registerDocumentFileJobs } from '../doc-files/routes.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, removeMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

type Who = 'editor' | 'viewer' | 'nobody'
let w: OrgsWorld
let c: TwoOrgContext
let queue: JobQueue
let sctx: SpecsContext
let A = ''
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const P = {} as Record<Who | 'owner' | 'outsider', Person>
const SECRETS = ['Kärntner Kassa', 'Frau Huber', 'Leitstand 4711', 'Sicherung', 'Der Drucker streikt']

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cuf')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'viewer', 'nobody'] as const) {
    P[who] = await w.signIn(`cuf-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  registerDocumentFileJobs(registry, () => documentFilesEnv(w.deps))
}, 120_000)

afterAll(async () => {
  const kept = ((await w.t.admin`select details::text as t from audit_events where org_id = ${A} and action = 'specs.document_file.made' union all select data::text from spec_activity where org_id = ${A} and verb = 'specs.document_file.made'`) as { t: string }[]).map((r) => r.t).join('\n')
  const logs = [...(w?.lines ?? []), ...log.lines].join('\n')
  await w?.close()
  expect(kept).toContain('cutover_plan_id')
  for (const secret of SECRETS) {
    expect(kept).not.toContain(secret)
    expect(logs).not.toContain(secret)
  }
}, 60_000)

beforeEach(() => {
  w.clock.now += 61_000
})

const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

let n = 0
async function aProject(name: string, roles: Partial<Record<Who, 'editor' | 'viewer'>>): Promise<string> {
  const key = `F${String.fromCharCode(65 + (n++ % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`
  return inOrg(async (tx) => {
    const project = await createProject(tx, sctx, person(P.owner), { name, key, description: '', visibility: 'private' })
    for (const [who, role] of Object.entries(roles)) await putMember(tx, sctx, person(P.owner), project.id, P[who as Who].userId, role)
    return project.id
  })
}
interface Night {
  projectId: string
  plan: CutoverPlan
}
/** The night the clock is put forward: 45 minutes from 01:30 end at 03:15. */
async function aNight(): Promise<Night> {
  const projectId = await aProject('Neuer Laden', { editor: 'editor', viewer: 'viewer' })
  const url = `${org()}/spec-projects/${projectId}/cutover`
  const made = await w.call(P.editor, 'POST', url, { name: 'Umstellung Kärntner Kassa', timeZone: 'Europe/Vienna', startsAt: '2027-03-28T01:00', endsAt: '2027-03-28T05:00', contacts: 'Leitstand 4711\nFrau Huber ruft zurück' })
  expect(made.status).toBe(201)
  const { id } = made.body as CutoverPlan
  const step = async (body: object) => {
    const a = await w.call(P.editor, 'POST', `${url}/${id}/steps`, { kind: 'work', minutes: 30, ...body })
    expect([a.status, a.text.slice(0, 200)]).toEqual([201, expect.any(String)])
    return a.body as CutoverPlan
  }
  const one = await step({ name: 'Kassa schließen', owner: { name: 'Frau Huber' }, deputy: { userId: P.editor.userId }, undo: 'Sicherung einspielen' })
  const two = await step({ name: 'Kunden kopieren', minutes: 45, waitsFor: [one.steps[0]!.id], check: 'Zahlen | *vergleichen*' })
  const plan = await step({ name: 'Weiter?', kind: 'decision', minutes: 10, waitsFor: [two.steps[1]!.id], owner: { userId: P.viewer.userId }, conditions: ['Die Zahlen stimmen'] })
  return { projectId, plan }
}
const ask = (who: Person | null, s: Night, format: DocumentFileFormat = 'docx', of: object = {}, orgId = A) =>
  w.call(who, 'POST', `${org(orgId)}/spec-projects/${s.projectId}/document-files`, { format, timeZone: 'Europe/Vienna', of: { cutoverPlanId: s.plan.id, ...of } })
const get = (who: Person, id: string) => w.call(who, 'GET', `${org()}/document-files/${id}`)
const download = (who: Person, id: string) => w.call(who, 'GET', `${org()}/document-files/${id}/download`)
const codeOf = (a: Answer): [number, string] => [a.status, a.body?.error?.code]

async function runJobs(): Promise<void> {
  await w.t.admin`update jobs set run_at = now() where kind = ${MAKE_JOB} and status in ('queued', 'failed')`
  for (const job of await queue.claim('cuf-test', [MAKE_JOB], 100, 600)) {
    const ctx: JobContext = { jobId: job.id, kind: MAKE_JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    await registry.get(MAKE_JOB)!.handler(job.payload, ctx)
    await queue.complete(job.id, 'cuf-test')
  }
}
async function made(who: Person, answer: Answer): Promise<{ file: SpecDocumentFile; bytes: Uint8Array }> {
  expect([answer.status, answer.text.slice(0, 200)]).toEqual([202, expect.any(String)])
  const { id } = answer.body as SpecDocumentFile
  await runJobs()
  const file = (await get(who, id)).body as SpecDocumentFile
  expect({ status: file.status, failure: file.failure }).toEqual({ status: 'ready', failure: null })
  const [row] = (await w.t.admin`select object_id as id from spec_document_files where id = ${id}`) as { id: string }[]
  return { file, bytes: new Uint8Array(await new Response(await w.deps.objects.read(A, row!.id)).arrayBuffer()) }
}

describe('a switch-over as a file', () => {
  test('the plan: times over the clock change, people, checks, ways back and contacts; its person is told, and it is recorded without a text', async () => {
    const s = await aNight()
    const { file, bytes } = await made(P.viewer, await ask(P.viewer, s))
    expect(file.fileName).toMatch(/^f[a-z]{2}-switch-over\.docx$/)
    expect(file).toMatchObject({ format: 'docx', documents: 1 })
    const { text } = wordFile(bytes)
    for (const part of [
      'Umstellung Kärntner Kassa',
      'Leitstand 4711',
      'Frau Huber ruft zurück',
      // it begins at one hour from UTC and ends at two: the file says which
      'Sun, 28 Mar 2027, 01:00 GMT+1',
      'Sun, 01:30 GMT+1',
      'to Sun, 03:15 GMT+2',
      'The last step ends: Sun, 28 Mar 2027, 03:25 GMT+2',
      'The steps fit in the window, with 1 h 35 min left.',
      'Deputy: ',
      'Sicherung einspielen',
      'Zahlen | *vergleichen*',
      '\u2610 Die Zahlen stimmen',
      'Decision',
    ]) {
      expect([part, text.includes(part)]).toEqual([part, true])
    }
    expect((await download(P.viewer, file.id)).status).toBe(302)
    const [entry] = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.document_file.made' and details ->> 'cutover_plan_id' = ${s.plan.id}`) as { details: unknown }[]
    expect(entry!.details).toEqual({ project_id: s.projectId, format: 'docx', include: [], documents: 1, bytes: bytes.length, cutover_plan_id: s.plan.id })
    expect(await w.t.admin`select type from notifications where user_id = ${P.viewer.userId} and payload ->> 'fileId' = ${file.id}`).toEqual([{ type: 'specs.document_file.ready' }] as never)
  })

  test('as a PDF, also a plan without steps', async () => {
    const s = await aNight()
    expect((await pdfFile((await made(P.editor, await ask(P.editor, s, 'pdf'))).bytes)).text.replace(/\s+/g, ' ')).toContain('Kunden kopieren')
    const bare = await w.call(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/cutover`, { name: 'Leer', timeZone: 'UTC', startsAt: '2027-01-01T00:00', endsAt: '2027-01-02T00:00' })
    expect((await pdfFile((await made(P.editor, await ask(P.editor, { ...s, plan: bare.body as CutoverPlan }, 'pdf'))).bytes)).text).toContain('No steps yet.')
  })

  test('it says when it was made in the time zone of the plan, as every other time in it, wherever its reader is', async () => {
    const s = await aNight()
    const far = await w.call(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/cutover`, { name: 'Leer', timeZone: 'Pacific/Kiritimati', startsAt: '2027-01-01T00:00', endsAt: '2027-01-02T00:00' })
    const madeAt = (timeZone: string) => `Plan for the switch-over \u00b7 ${new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone }).format(new Date(w.clock.now))}`
    // `ask` reads in Vienna, at least twelve hours behind
    const { text } = wordFile((await made(P.editor, await ask(P.editor, { ...s, plan: far.body as CutoverPlan }))).bytes)
    expect(text).toContain(madeAt('Pacific/Kiritimati'))
    expect(text).not.toContain(madeAt('Europe/Vienna'))
  })

  test('a run: what was planned, what happened and the log, while it goes on and afterwards', async () => {
    const s = await aNight()
    const runs = `${org()}/spec-projects/${s.projectId}/cutover/${s.plan.id}/runs`
    const { id: runId } = (await w.call(P.editor, 'POST', runs, { kind: 'rehearsal' })).body as CutoverRun
    const press = async (body: CutoverActionBody) => expect((await w.call(P.editor, 'POST', `${runs}/${runId}/entries`, body)).status).toBe(200)
    await press({ action: 'start', stepId: s.plan.steps[0]!.id })
    w.clock.now += 12 * 60_000
    await press({ action: 'problem', stepId: s.plan.steps[0]!.id, text: 'Der Drucker streikt' })
    const during = wordFile((await made(P.editor, await ask(P.editor, s, 'docx', { runId }))).bytes).text
    for (const part of ['Rehearsal', 'Still going on: ', 'Der Drucker streikt', 'Problem: 1. Kassa schließen', 'Not started']) expect([part, during.includes(part)]).toEqual([part, true])
    await press({ action: 'stop', text: 'Genug für heute' })
    const after = wordFile((await made(P.editor, await ask(P.editor, s, 'docx', { runId }))).bytes).text
    for (const part of ['Stopped before the end.', 'Genug für heute']) expect([part, after.includes(part)]).toEqual([part, true])
  })

  test('for whoever reads the project, and only while they do; a plan or a run of elsewhere is not found', async () => {
    const [s, other] = [await aNight(), await aNight()]
    const { id: runId } = (await w.call(P.editor, 'POST', `${org()}/spec-projects/${other.projectId}/cutover/${other.plan.id}/runs`, { kind: 'rehearsal' })).body as CutoverRun
    expect(codeOf(await ask(P.nobody, s))).toEqual([404, 'not_found'])
    expect(codeOf(await ask(null, s))[0]).toBe(401)
    expect(codeOf(await ask(P.outsider, s))).toEqual([404, 'not_found'])
    expect(codeOf(await ask(P.editor, { ...s, plan: other.plan }))).toEqual([404, 'not_found'])
    expect(codeOf(await ask(P.editor, s, 'docx', { runId }))).toEqual([404, 'not_found'])
    expect(codeOf(await ask(P.editor, s, 'docx', { runId: 'x' }))[0]).toBe(400)

    const { file } = await made(P.viewer, await ask(P.viewer, s))
    const waiting = await ask(P.viewer, s)
    await inOrg((tx) => removeMember(tx, sctx, person(P.owner), s.projectId, P.viewer.userId))
    expect((await download(P.viewer, file.id)).status).toBeGreaterThanOrEqual(403)
    await runJobs()
    await inOrg((tx) => putMember(tx, sctx, person(P.owner), s.projectId, P.viewer.userId, 'viewer'))
    expect((await get(P.viewer, (waiting.body as SpecDocumentFile).id)).body).toMatchObject({ status: 'failed', failure: 'gone' })
    // a deleted plan takes its files with it
    expect((await download(P.viewer, file.id)).status).toBe(302)
    expect((await w.call(P.editor, 'DELETE', `${org()}/spec-projects/${s.projectId}/cutover/${s.plan.id}`)).status).toBe(204)
    expect(codeOf(await download(P.viewer, file.id))).toEqual([404, 'not_found'])
  })

  test('the kill switch of the plans leaves the files: a team in the middle of its night still gets one', async () => {
    const s = await aNight()
    const set = async (key: 'specs.document_files' | 'specs.cutover', denyOrgs: string[]) => {
      await changeFlag(w.t.db, key, () => ({ enabled: true, denyOrgs }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'RPL-5 test' })
      await w.deps.flags.refresh()
    }
    await set('specs.cutover', [A])
    expect((await w.call(P.editor, 'PATCH', `${org()}/spec-projects/${s.projectId}/cutover/${s.plan.id}`, { version: 1, name: 'X' })).status).toBe(403)
    expect((await made(P.editor, await ask(P.editor, s))).file.status).toBe('ready')
    await set('specs.cutover', [])
  })
})
