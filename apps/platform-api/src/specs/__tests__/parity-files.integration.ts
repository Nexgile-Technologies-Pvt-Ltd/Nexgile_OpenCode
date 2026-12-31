/**
 * RPL-1 on PostgreSQL: the list of a parity plan as a Word file and a PDF, through the routes and the job of SGN-3.
 *
 * - It holds the plan as it is when the file is made; its person is told, and the audit entry has no title and no text.
 * - The words of the old system's rules are in it only for someone who reads that project, when they ask and when it is
 *   made; whoever lost that, or the new project, or whose plan is deleted, no longer downloads it.
 * - Who may ask, a plan of another project or organisation, the two switches.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { unzipSync } from 'fflate'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { DocumentFileFormat, ParityItem, ParityPlan, SpecDocumentFile } from '@nexgile/platform-client'
import { pdfFile } from '../../doc-files/__tests__/pdf-files.ts'
import { wordFile } from '../../doc-files/__tests__/word-files.ts'
import { writeMarkdown } from '../../../test/helpers/feature-rules.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MAKE_JOB } from '../doc-files/files.ts'
import { documentFilesEnv, registerDocumentFileJobs } from '../doc-files/routes.ts'
import { createProjectDoc } from '../project-docs.ts'
import { seedLargeProduct } from '../seed-large-product.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, removeMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

type Who = 'editor' | 'viewer' | 'newOnly' | 'nobody'
let w: OrgsWorld
let c: TwoOrgContext
let queue: JobQueue
let sctx: SpecsContext
let A = ''
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const P = {} as Record<Who | 'owner' | 'outsider', Person>
const SECRETS = ['100 Euro', 'Kärntner Kassa', 'Alter Laden nach neuem', 'Niemand faxt']

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'paf')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'viewer', 'newOnly', 'nobody'] as const) {
    P[who] = await w.signIn(`paf-${who.toLowerCase()}-${Date.now().toString(36)}@a.test`)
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
  expect(kept).toContain('parity_plan_id')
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
const parity = (s: Shop, rest = '') => `${org()}/spec-projects/${s.new}/parity${rest}`

let n = 0
async function aProject(name: string, roles: Partial<Record<Who, 'editor' | 'viewer'>>): Promise<string> {
  const key = `F${String.fromCharCode(65 + (n++ % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`
  return inOrg(async (tx) => {
    const project = await createProject(tx, sctx, person(P.owner), { name, key, description: '', visibility: 'private' })
    for (const [who, role] of Object.entries(roles)) await putMember(tx, sctx, person(P.owner), project.id, P[who as Who].userId, role)
    return project.id
  })
}
let names = 0
const aFeature = (projectId: string, title: string, rules: readonly string[]) =>
  inOrg(async (tx) => {
    const doc = await createProjectDoc(tx, sctx, person(P.owner), projectId, { kind: 'feature', name: `feature-${++names}`, title })
    await writeMarkdown(tx, doc.id, `# ${title}\n\n## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n`)
    return doc.id
  })

interface Shop {
  old: string
  new: string
  plan: ParityPlan
}
/** A plan of two small shops: `newOnly` has a role on the new one only, `nobody` on none. */
async function aShop(): Promise<Shop> {
  const old = await aProject('Alter Laden', { editor: 'editor', viewer: 'viewer' })
  const now = await aProject('Neuer Laden', { editor: 'editor', viewer: 'viewer', newOnly: 'editor' })
  await aFeature(old, 'Zahlung', ['REQ-PAY-001 Das System soll Karten bis 100 Euro annehmen.'])
  await aFeature(old, 'Kärntner Kassa', [])
  await aFeature(now, 'Payment', ['REQ-NPAY-001 The system shall take cards up to 100 euros.'])
  const answer = await w.call(P.editor, 'POST', `${org()}/spec-projects/${now}/parity`, { name: 'Alter Laden nach neuem', old: { projectId: old } })
  expect([answer.status, answer.text.slice(0, 200)]).toEqual([201, expect.any(String)])
  return { old, new: now, plan: answer.body as ParityPlan }
}
const ask = (who: Person | null, s: Shop, format: DocumentFileFormat = 'docx', over: object = {}, orgId = A) =>
  w.call(who, 'POST', `${org(orgId)}/spec-projects/${s.new}/document-files`, { format, timeZone: 'Europe/Vienna', of: { parityPlanId: s.plan.id }, ...over })
const get = (who: Person, id: string) => w.call(who, 'GET', `${org()}/document-files/${id}`)
const download = (who: Person, id: string) => w.call(who, 'GET', `${org()}/document-files/${id}/download`)
const codeOf = (a: Answer): [number, string] => [a.status, a.body?.error?.code]

async function runJobs(): Promise<void> {
  await w.t.admin`update jobs set run_at = now() where kind = ${MAKE_JOB} and status in ('queued', 'failed')`
  for (const job of await queue.claim('paf-test', [MAKE_JOB], 100, 600)) {
    const ctx: JobContext = { jobId: job.id, kind: MAKE_JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    await registry.get(MAKE_JOB)!.handler(job.payload, ctx)
    await queue.complete(job.id, 'paf-test')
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

describe("a parity plan's list as a file", () => {
  test('holds the plan as it is when the file is made; its person is told, and it is recorded without a text', async () => {
    const s = await aShop()
    const asked = await ask(P.editor, s)
    // decided after the file was asked for: a reason with umlauts, and a second person who has to agree
    const list = (await w.call(P.editor, 'GET', parity(s, `/${s.plan.id}/items?limit=50`))).body as { items: ParityItem[] }
    const kassa = list.items.find((i) => i.old?.name === 'Kärntner Kassa')!
    expect((await w.call(P.editor, 'POST', parity(s, `/${s.plan.id}/decisions`), { items: [{ id: kassa.id, version: kassa.version }], decision: 'dropped', reason: 'Niemand faxt | *mehr*.' })).status).toBe(200)
    const { file, bytes } = await made(P.editor, asked)
    expect(file.fileName).toMatch(/^f[a-z]{2}-parity\.docx$/)
    expect(file).toMatchObject({ format: 'docx', include: [], documents: 1, picturesLeftOut: 0 })
    const { text } = wordFile(bytes)
    for (const part of ['Alter Laden nach neuem', 'Zahlung', 'REQ-PAY-001 Das System soll Karten bis 100 Euro annehmen.', 'Niemand faxt | *mehr*.', 'Kärntner Kassa (a second person has to agree to drop it)', 'On the new system only', 'Payment']) expect(text).toContain(part)
    expect((await download(P.editor, file.id)).status).toBe(302)

    const [entry] = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.document_file.made' and details ->> 'parity_plan_id' = ${s.plan.id}`) as { details: unknown }[]
    expect(entry!.details).toEqual({ project_id: s.new, format: 'docx', include: [], documents: 1, bytes: bytes.length, parity_plan_id: s.plan.id, old_rules: true })
    const told = (await w.t.admin`select type from notifications where user_id = ${P.editor.userId} and payload ->> 'fileId' = ${file.id}`) as { type: string }[]
    expect(told).toEqual([{ type: 'specs.document_file.ready' }])
  })

  test('as a PDF, for a viewer of both projects', async () => {
    const s = await aShop()
    const { file, bytes } = await made(P.viewer, await ask(P.viewer, s, 'pdf'))
    const pdf = await pdfFile(bytes)
    expect(file.fileName).toEndWith('-parity.pdf')
    expect(pdf.text.replace(/\s+/g, ' ')).toContain('Das System soll Karten bis 100 Euro annehmen.')
  })

  test('without a role on the old project the names are in it and none of its words', async () => {
    const s = await aShop()
    const { file, bytes } = await made(P.newOnly, await ask(P.newOnly, s))
    const { text } = wordFile(bytes)
    expect(text).toContain('Zahlung')
    expect(text).toContain('REQ-PAY-001 The words of this rule are not shown to you.')
    expect(text).not.toContain('100 Euro')
    expect((await download(P.newOnly, file.id)).status).toBe(302)

    // a role that came after the question does not put them in either
    const later = await ask(P.newOnly, s)
    await inOrg((tx) => putMember(tx, sctx, person(P.owner), s.old, P.newOnly.userId, 'viewer'))
    expect(wordFile((await made(P.newOnly, later)).bytes).text).not.toContain('100 Euro')
    expect(wordFile((await made(P.newOnly, await ask(P.newOnly, s))).bytes).text).toContain('100 Euro')
  })

  test('whoever loses the old project gets neither its words nor a file that has them', async () => {
    const s = await aShop()
    const { file } = await made(P.viewer, await ask(P.viewer, s))
    const waiting = await ask(P.viewer, s)
    await inOrg((tx) => removeMember(tx, sctx, person(P.owner), s.old, P.viewer.userId))
    expect(codeOf(await download(P.viewer, file.id))).toEqual([404, 'not_found'])
    const second = await made(P.viewer, waiting)
    expect(wordFile(second.bytes).text).not.toContain('100 Euro')
    await inOrg((tx) => putMember(tx, sctx, person(P.owner), s.old, P.viewer.userId, 'viewer'))
    expect((await download(P.viewer, file.id)).status).toBe(302)
    // and without the new one there is nothing at all
    await inOrg((tx) => removeMember(tx, sctx, person(P.owner), s.new, P.viewer.userId))
    expect((await download(P.viewer, file.id)).status).toBeGreaterThanOrEqual(403)
  })

  test('a plan deleted before its turn fails the file as gone; one deleted later takes the download', async () => {
    const s = await aShop()
    const { file } = await made(P.editor, await ask(P.editor, s))
    const { id } = (await ask(P.editor, s)).body as SpecDocumentFile
    expect((await w.call(P.owner, 'DELETE', parity(s, `/${s.plan.id}`))).status).toBe(204)
    await runJobs()
    expect((await get(P.editor, id)).body).toMatchObject({ status: 'failed', failure: 'gone' })
    expect(codeOf(await download(P.editor, file.id))).toEqual([404, 'not_found'])
  })

  test('who may ask, and for which plan', async () => {
    const s = await aShop()
    const other = await aShop()
    expect((await ask(null, s)).status).toBe(401)
    expect((await ask(P.nobody, s)).status).toBeGreaterThanOrEqual(403)
    expect((await ask(P.outsider, s)).status).toBeGreaterThanOrEqual(403)
    expect(codeOf(await ask(P.outsider, s, 'docx', {}, c.orgB.id))[0]).toBeGreaterThanOrEqual(403)
    expect(codeOf(await ask(P.editor, { ...s, plan: other.plan }))).toEqual([404, 'not_found'])
    expect(codeOf(await ask(P.editor, s, 'docx', { of: { parityPlanId: s.plan.id, specId: s.plan.id } }))).toEqual([400, 'validation_failed'])
    expect(codeOf(await ask(P.editor, s, 'docx', { of: { parityPlanId: 'x' } }))).toEqual([400, 'validation_failed'])
  })

  test('switched off: the files switch refuses a new one, the parity switch does not', async () => {
    const s = await aShop()
    const set = async (key: 'specs.document_files' | 'specs.parity', denyOrgs: string[]) => {
      await changeFlag(w.t.db, key, () => ({ enabled: true, denyOrgs }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'RPL-1 test' })
      await w.deps.flags.refresh()
    }
    await set('specs.document_files', [A])
    expect(codeOf(await ask(P.editor, s))[1]).toBe('feature_disabled')
    await set('specs.document_files', [])
    await set('specs.parity', [A])
    await made(P.editor, await ask(P.editor, s))
    await set('specs.parity', [])
  })

  test('BIG-1: a plan of 1,000 features with 12,000 requirements of four criteria: read at once, and a PDF in volumes', async () => {
    const old = await aProject('Altes Lager', { editor: 'editor' })
    await seedLargeProduct(w.t.db, { orgId: A, projectId: old, ownerId: P.owner.userId, features: 1_000, designs: 0, specs: 0, shape: 'flat' })
    await w.t.admin`analyze`
    const now = await aProject('Neues Lager', { editor: 'editor' })
    const took: Record<string, number> = {}
    const timed = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
      const from = performance.now()
      const out = await run()
      took[what] = Math.round(performance.now() - from)
      return out
    }
    const answer = await timed('made', () => w.call(P.editor, 'POST', `${org()}/spec-projects/${now}/parity`, { name: 'Altes Lager nach neuem', old: { projectId: old } }))
    expect([answer.status, answer.text.slice(0, 200)]).toEqual([201, expect.any(String)])
    const plan = answer.body as ParityPlan
    expect({ features: plan.features.total, rules: plan.rules.total, full: plan.full }).toEqual({ features: 1_000, rules: 50_000, full: false })
    const s = { old, new: now, plan }
    const list = () => w.call(P.editor, 'GET', parity(s, `/${plan.id}/items?limit=50`))
    expect((await timed('first page', list)).status).toBe(200)
    await aFeature(now, 'Regal', ['REQ-1 The system shall count shelves.'])
    expect((await timed('first page after a change', list)).status).toBe(200)
    expect((await timed('CSV', () => w.call(P.editor, 'GET', parity(s, `/${plan.id}/export.csv`)))).status).toBe(200)
    expect((await timed('Word', async () => made(P.editor, await ask(P.editor, s)))).file.fileName).toMatch(/-parity\.docx$/)
    const { file, bytes } = await timed('PDF', async () => made(P.editor, await ask(P.editor, s, 'pdf')))
    console.log(`a plan of 50,000 rules: ${JSON.stringify(took)}`)
    expect(file.fileName).toMatch(/^f[a-z]{2}-parity\.zip$/)
    const files = Object.entries(unzipSync(bytes))
    expect(files.length).toBeGreaterThan(1)
    expect(files[0]![0]).toMatch(/^f[a-z]{2}-parity-0?1\.pdf$/)
    const first = (await pdfFile(files[0]![1])).pages[0]!.text
    expect(first.replace(/\s+/g, ' ')).toContain(`Volume 1 of ${files.length}, from`)
  }, 300_000)
})
