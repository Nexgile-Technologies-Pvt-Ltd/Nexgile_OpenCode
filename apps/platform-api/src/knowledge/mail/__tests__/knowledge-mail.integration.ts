/**
 * Emails to a project's address (SRC-13, #916) against PostgreSQL, through the routes and the jobs:
 *
 * - An Editor forwards an email with a PDF: two files, linked to each other, the Editor's own, a conversation with its day.
 * - What creates nothing: another sender, a forged one, a Viewer, somebody of another organisation, an address that was not
 *   confirmed, an address that was replaced or taken away, the 51st email of a day, a full project, the switch.
 * - The address: who sees it, who changes it, and that another organisation gets a 404.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { KNOWLEDGE_MAIL_LIMITS, KnowledgeFileDetail, KnowledgeMailAddressResult } from '@nexgile/platform-client'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { PlatformConfig } from '../../../config.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../../specs/store.ts'
import { createAttachmentsHandler } from '../../attachments.ts'
import type { MadeMessage } from '@nexgile/file-readers/testing/message-file'
import { processExtractor } from '../../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../../ingest.ts'
import { ATTACHMENTS_JOB, INGEST_JOB } from '../../queue.ts'
import { goodResults, mailFile, resultsField } from './mail-file.ts'

setDefaultTimeout(60_000)

const DOMAIN = 'in.nexgile.test'
const SECRET = 'm'.repeat(40)
const OLD_SECRET = 'o'.repeat(40)
const pdf = new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../../packages/file-readers/src/__tests__/fixtures/rate-limits.pdf')))

let w: OrgsWorld
let app: WorldApp
let A = ''
let project = ''
let address = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const emails = new Map<string, string>()
const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
const places = conversionPlaces(() => 2)
/** The app with the switch on, or with other rules or settings. */
const appWith = async (o: { on?: boolean; knowledge?: Partial<PlatformConfig['knowledge']>; config?: Partial<PlatformConfig> } = {}): Promise<WorldApp> => {
  const service = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_mail', { enabled: o.on !== false, percent: 100 }]])), logger: w.deps.logger })
  await service.refresh()
  return w.app({ deps: { flags: service }, config: { ...o.config, ...(o.knowledge ? { knowledge: { ...w.deps.config.knowledge, ...o.knowledge } } : {}) } })
}

const files = () => `/api/v1/orgs/${A}/spec-projects/${project}/knowledge`
const place = () => `/api/v1/orgs/${A}/spec-projects/${project}/knowledge-mail-address`
const jobCtx = () => ({ orgId: A, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })
const emailOf = (who: Person) => emails.get(who.userId)!

beforeAll(async () => {
  w = await orgsWorld({ config: { inboundMail: { domain: DOMAIN, secrets: [SECRET, OLD_SECRET] } } })
  const c = await twoOrgs(w, 'inbox')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  const owner = { userId: P.owner.userId, source: 'person' as const }
  project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
      const made = await createProject(tx, sctx, owner, { name: 'Inbox', key: 'INB', description: 'SRC-13', visibility: 'private' })
      await putMember(tx, sctx, owner, made.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, owner, made.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, made.id, P.viewer.userId, 'viewer')
      return made.id
    },
    { userId: P.owner.userId },
  )
  for (const row of (await w.t.admin`select id, primary_email as email from users`) as Array<{ id: string; email: string }>) emails.set(row.id, row.email)
  app = await appWith()
}, 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(() => {
  w.clock.now += 3_601_000
})

const ingest = createIngestHandler(
  () => ({ objects: app.deps.objects, extractor, config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 }, enabled: () => true, auditSink: w.deps.auditSink }),
  places,
)
const attach = createAttachmentsHandler(() => ({ objects: app.deps.objects, extractor, enabled: () => true, refuses: async () => false, audit: w.deps.auditSink, config: w.deps.config.knowledge }), places)
async function work(): Promise<void> {
  for (let left = 1; left > 0; ) {
    const jobs = (await w.t.admin`select id, kind, payload from jobs where kind in (${INGEST_JOB}, ${ATTACHMENTS_JOB}) and status = 'queued' order by created_at, id`) as Array<{ id: string; kind: string; payload: Record<string, unknown> }>
    left = jobs.length
    for (const job of jobs) {
      await (job.kind === INGEST_JOB ? ingest(job.payload, jobCtx()) : attach(job.payload, jobCtx()))
      await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
    }
  }
}

let n = 0
interface Sent {
  to?: string
  secret?: string | null
  fields?: readonly string[]
  id?: string
  on?: WorldApp
}
/** Hands in an email as the mail service does. Everything about it is in order unless `opts` says otherwise. */
async function hand(from: string, message: Partial<MadeMessage> = {}, { to = address, secret = SECRET, fields, id = `<${++n}@mail.test>`, on = app }: Sent = {}): Promise<{ status: number; taken?: boolean; later?: boolean; error?: string }> {
  const raw = mailFile({ subject: `Mail ${n}`, from: ['Somebody', from], to: [['Specs', to]], date: '2026-12-21T09:30:00Z', text: `Text ${n}.`, ...message }, [...(fields ?? [goodResults(from.split('@')[1]!)]), `Message-ID: ${id}`])
  const res = await on.fetch(new URL('/api/v1/webhooks/mail', BASE).href, {
    method: 'POST',
    headers: { 'content-type': 'message/rfc822', 'content-length': String(raw.byteLength), 'x-nexgile-mail-to': encodeURIComponent(to), ...(secret === null ? {} : { 'x-nexgile-mail-secret': secret }) },
    body: raw,
  })
  const body = (await res.json()) as { taken?: boolean; later?: boolean; error?: { code: string } }
  return { status: res.status, ...(body.taken === undefined ? {} : { taken: body.taken }), ...(body.later === undefined ? {} : { later: body.later }), ...(body.error ? { error: body.error.code } : {}) }
}
const TAKEN = { status: 202, taken: true }
const REFUSED = { status: 202, taken: false }
/** Moves the clock by days, after which everybody signs in again. */
async function days(count: number): Promise<void> {
  w.clock.now += count * 24 * 3_600_000 + 60_000
  for (const who of ['owner', 'admin', 'editor', 'viewer', 'outsider'] as const) P[who] = await app.signIn(emailOf(P[who]))
}
const list = async () => (await app.call(P.owner, 'GET', files())).body.items as Array<{ id: string; name: string; folderId: string | null; createdBy: string }>
/** What `run` leaves in the project: the files that were not there before. */
async function added(run: () => Promise<unknown>): Promise<Array<{ id: string; name: string; folderId: string | null; createdBy: string }>> {
  const before = new Set((await list()).map((f) => f.id))
  await run()
  await work()
  return (await list()).filter((f) => !before.has(f.id))
}
const detail = async (id: string, who = P.viewer) => KnowledgeFileDetail.parse((await app.call(who, 'GET', `/api/v1/orgs/${A}/knowledge/${id}`)).body).file
const get = async (who: Person) => {
  const res = await app.call(who, 'GET', place())
  return res.status === 200 ? KnowledgeMailAddressResult.parse(res.body) : { status: res.status }
}
const put = (who: Person, body: object = {}) => app.call(who, 'PUT', place(), body)

describe('the address of a project', () => {
  test('an Editor sees that there is none and makes the first one; a Viewer and another organisation do not learn of it', async () => {
    expect(await get(P.editor)).toEqual({ available: true, mail: null, canChange: false })
    expect(await get(P.viewer)).toEqual({ status: 403 })
    expect(await get(P.outsider)).toEqual({ status: 404 })
    expect((await put(P.viewer)).status).toBe(403)
    expect((await put(P.outsider)).status).toBe(404)
    const made = KnowledgeMailAddressResult.parse((await put(P.editor)).body)
    address = made.mail!.address
    expect(address).toMatch(/^inb-[a-z2-9]{12}@in\.nexgile\.test$/)
    expect(made).toMatchObject({ available: true, canChange: false, mail: { createdBy: P.editor.userId } })
    // making it again keeps it
    expect((await put(P.admin)).body.mail.address).toBe(address)
    expect(await get(P.admin)).toMatchObject({ canChange: true, mail: { address } })
  })

  test('an Admin of the project changes it, an Editor does not; the old one takes no emails at once', async () => {
    const old = address
    expect((await put(P.editor, { replace: old })).body.error).toMatchObject({ code: 'forbidden' })
    const changed = await Promise.all([put(P.admin, { replace: old }), put(P.owner, { replace: old })])
    // two at once: one new address, for both
    expect(new Set(changed.map((r) => r.body.mail.address)).size).toBe(1)
    address = changed[0]!.body.mail.address
    expect(address).not.toBe(old)
    expect(await added(async () => expect(await hand(emailOf(P.editor), {}, { to: old })).toEqual(REFUSED))).toEqual([])
    const rows = (await w.t.admin`select action, details from audit_events where org_id = ${A} and action like 'specs.knowledge.mail_address%' order by details ->> 'replaced'`) as Array<{ action: string; details: object }>
    expect(rows.map((r) => r.details)).toEqual([{ project_id: project, replaced: false }, { project_id: project, replaced: true }])
    expect(JSON.stringify(rows)).not.toContain(address.split('@')[0]!)
  })
})

describe('an email to the project', () => {
  test('an Editor forwards one with a PDF: two files that name each other, a conversation with its day', async () => {
    const news = await added(async () =>
      expect(
        await hand(emailOf(P.editor), {
          subject: 'Fwd: Retention for ada@acme.test / logs',
          text: 'We agreed on ninety vermilion days.\n\n> Shall we say ninety?',
          attachments: [{ name: 'limits.pdf', bytes: pdf }],
        }),
      ).toEqual(TAKEN),
    )
    expect(news.map((f) => f.name).sort()).toEqual(['Fwd: Retention for …@acme.test - logs - limits.pdf', 'Fwd: Retention for …@acme.test - logs.eml'])
    const [email, attached] = [news.find((f) => f.name.endsWith('.eml'))!, news.find((f) => f.name.endsWith('.pdf'))!]
    const read = await detail(email.id)
    expect(read).toMatchObject({ status: 'ready', contentType: 'message/rfc822', createdBy: P.editor.userId, attachedFiles: 1, trust: { level: 'conversation', set: { level: 'conversation' } } })
    expect((await detail(attached.id)).attachedTo).toEqual({ id: email.id, name: email.name })
    expect(attached.folderId).toBe(email.folderId!)
    const hits = (await app.call(P.viewer, 'GET', `${files()}/search?q=vermilion`)).body.hits as Array<{ name: string; trust: string; saidAt?: string }>
    expect(hits[0]).toMatchObject({ name: email.name, trust: 'conversation', saidAt: '2026-12-21T09:30:00.000Z' })
    const [event] = (await w.t.admin`select details, actor_id as "userId" from audit_events where org_id = ${A} and action = 'specs.knowledge.file_added' and target_id = ${email.id}`) as Array<{ details: object; userId: string }>
    expect(event).toMatchObject({ details: { via: 'email', kind: 'file', version: 1 }, userId: P.editor.userId })
  })

  test('the folder is made once and kept when it is renamed; one that was deleted is made again', async () => {
    const folderOf = async () => (await added(() => hand(emailOf(P.editor))))[0]!.folderId!
    const first = await folderOf()
    expect((await app.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/knowledge-folders/${first}`, { name: 'Decisions by email' })).status).toBe(200)
    expect(await folderOf()).toBe(first)
    await w.t.admin`update knowledge_files set folder_id = null where folder_id = ${first}`
    await w.t.admin`delete from knowledge_folders where id = ${first}`
    expect(await folderOf()).not.toBe(first)
  })

  test('the same email twice is one file, also at once, and another project of the person knows nothing of it', async () => {
    const id = '<same@acme.test>'
    expect(await added(async () => expect(await Promise.all([1, 2, 3].map(() => hand(emailOf(P.editor), { subject: 'Once' }, { id })))).toEqual([TAKEN, TAKEN, TAKEN]))).toHaveLength(1)
    expect(await added(async () => expect(await hand(emailOf(P.editor), { subject: 'Once' }, { id })).toEqual(TAKEN))).toEqual([])
    // two emails with one subject are two files
    expect((await added(async () => [await hand(emailOf(P.editor), { subject: 'Once' }), await hand(emailOf(P.owner), { subject: '' })])).map((f) => f.name).sort()).toEqual(['Email.eml', 'Once (2).eml'])
  })

  test('who may not add files here creates nothing, and the answer does not say why', async () => {
    const editor = emailOf(P.editor)
    const domain = editor.split('@')[1]!
    expect(
      await added(async () => {
        expect(await hand('stranger@elsewhere.test')).toEqual(REFUSED)
        expect(await hand(emailOf(P.viewer))).toEqual(REFUSED)
        expect(await hand(emailOf(P.outsider))).toEqual(REFUSED)
        // forged: the checks of the domain failed, or are those of another one
        expect(await hand(editor, {}, { fields: [resultsField({ spf: ['fail', domain], dkim: [['pass', domain]] })] })).toEqual(REFUSED)
        expect(await hand(editor, {}, { fields: [resultsField({ spf: ['pass', domain], dkim: [['fail', domain]] })] })).toEqual(REFUSED)
        expect(await hand(editor, {}, { fields: [goodResults('evil.test'), goodResults(domain)] })).toEqual(REFUSED)
        expect(await hand(editor, {}, { fields: [] })).toEqual(REFUSED)
        // addresses of nobody, and of another host
        for (const to of ['inb-nobodynobody@in.nexgile.test', `${address.split('@')[0]}@other.test`, '', '%']) expect(await hand(editor, {}, { to })).toEqual(REFUSED)
        await w.t.admin`update users set email_verified = false where id = ${P.editor.userId}`
        expect(await hand(editor)).toEqual(REFUSED)
        await w.t.admin`update users set email_verified = true where id = ${P.editor.userId}`
      }),
    ).toEqual([])
    const rows = (await w.t.admin`select count(*)::int as n from objects where org_id = ${A} and class = 'knowledge' and state = 'pending'`) as Array<{ n: number }>
    expect(rows[0]!.n).toBe(0)
  })

  test('only our mail service hands one in; the secret before a change of it still counts', async () => {
    const editor = emailOf(P.editor)
    expect(await added(async () => {
      for (const secret of [null, '', 'x'.repeat(40), `${SECRET}x`]) expect(await hand(editor, {}, { secret })).toEqual({ status: 401, error: 'unauthenticated' })
    })).toEqual([])
    expect(await added(() => hand(editor, {}, { secret: OLD_SECRET }))).toHaveLength(1)
  })

  test('50 emails of one person within a day, in all projects together; the next day it goes on', async () => {
    const editor = emailOf(P.editor)
    await days(1)
    await w.t.admin`insert into knowledge_mails (org_id, project_id, message_digest, user_id, received_at) select ${A}, ${project}, sha256(('day' || g)::bytea), ${P.editor.userId}, ${new Date(w.clock.now - 3_600_000)} from generate_series(1, ${KNOWLEDGE_MAIL_LIMITS.perPersonDay - 1}) g`
    expect(await added(async () => expect([await hand(editor), await hand(editor)]).toEqual([TAKEN, REFUSED]))).toHaveLength(1)
    // somebody else has a day of their own
    expect(await hand(emailOf(P.owner))).toEqual(TAKEN)
    await days(1)
    expect(await hand(editor)).toEqual(TAKEN)
    // and what is older than a week is forgotten with the next one
    await days(8)
    expect(await hand(editor)).toEqual(TAKEN)
    expect(((await w.t.admin`select count(*)::int as n from knowledge_mails where org_id = ${A}`) as Array<{ n: number }>)[0]!.n).toBe(1)
  })

  test('a project without room, an archived one and a role that ended', async () => {
    const editor = emailOf(P.editor)
    expect(await added(async () => expect(await hand(editor, {}, { on: await appWith({ knowledge: { projectMaxFiles: 0 } }) })).toEqual(REFUSED))).toEqual([])
    expect(await hand(editor, {}, { on: await appWith({ knowledge: { fileMaxBytes: 100 } }) })).toEqual(REFUSED)
    await w.t.admin`update spec_projects set archived_at = now() where id = ${project}`
    expect(await hand(editor)).toEqual(REFUSED)
    await w.t.admin`update spec_projects set archived_at = null where id = ${project}`
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'a test', suspended_by = 'test' where id = ${A}`
    expect(await hand(editor)).toEqual(REFUSED)
    await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${A}`
    await w.t.admin`update users set suspended_at = now(), suspended_reason = 'a test', suspended_by = 'test' where id = ${P.editor.userId}`
    expect(await hand(editor)).toEqual(REFUSED)
    await w.t.admin`update users set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${P.editor.userId}`
    expect(await hand(editor)).toEqual(TAKEN)
  })

  test('the switch: no address is made or shown and no email is taken; on again, the address is the same', async () => {
    const off = await appWith({ on: false })
    expect((await off.call(P.admin, 'GET', place())).body).toEqual({ available: false, mail: null, canChange: true })
    expect((await off.call(P.admin, 'PUT', place(), {})).body.error).toMatchObject({ code: 'feature_disabled' })
    expect(await hand(emailOf(P.editor), {}, { on: off })).toEqual(REFUSED)
    expect(await get(P.admin)).toMatchObject({ available: true, mail: { address } })
    // a deployment without a mail service
    const without = await appWith({ config: { inboundMail: null } })
    expect((await without.call(P.admin, 'GET', place())).body).toEqual({ available: false, mail: null, canChange: true })
    expect((await without.call(P.admin, 'PUT', place(), {})).body.error).toMatchObject({ code: 'feature_disabled' })
    expect(await hand(emailOf(P.editor), {}, { on: without })).toEqual({ status: 401, error: 'unauthenticated' })
  })

  test('60 emails of an organisation within a minute; the next ones are to come again later', async () => {
    await days(1)
    for (let i = 0; i < KNOWLEDGE_MAIL_LIMITS.perOrgMinute; i++) await app.deps.rateLimitStore.hit(`webhooks.mail:${A}`, KNOWLEDGE_MAIL_LIMITS.perOrgMinute, 60)
    expect(await hand(emailOf(P.editor))).toEqual({ ...REFUSED, later: true })
    w.clock.now += 61_000
    expect(await hand(emailOf(P.editor))).toEqual(TAKEN)
  })

  test('taken away by an Admin: nothing arrives any more, and the files stay', async () => {
    const before = await list()
    expect((await app.call(P.editor, 'DELETE', place())).status).toBe(403)
    expect((await app.call(P.outsider, 'DELETE', place())).status).toBe(404)
    expect((await app.call(P.admin, 'DELETE', place())).body).toEqual({ available: true, mail: null, canChange: true })
    expect((await app.call(P.admin, 'DELETE', place())).status).toBe(200)
    expect(await added(async () => expect(await hand(emailOf(P.editor))).toEqual(REFUSED))).toEqual([])
    expect((await list()).length).toBe(before.length)
  })
})
