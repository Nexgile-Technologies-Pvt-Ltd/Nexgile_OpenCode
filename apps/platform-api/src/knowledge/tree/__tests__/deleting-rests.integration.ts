/**
 * KNW-2 (#1941) against PostgreSQL, through the routes: what rests on files that were deleted together, and what goes on with them while
 * they wait to be brought back.
 *
 * - Requirements keep the names and words they quote, and have their file again when it is back; an open proposal of a document's earlier
 *   history waits, too. What counts instead of an older file counts again.
 * - What was under way: a file that was being sent or read, a note that was changed a moment before, an email with its attachments.
 * - A script's source that sends the file again meanwhile, or is gone; the folder that the project's emails go into.
 * - What only some people may open is still closed when it is back.
 * - What has to go for good does not wait: a legal deletion, a label that keeps nothing here, personal data that nobody decided about.
 * - After that, and after the 30 days, no table names the file any more, and its bytes are gone. A project takes its deletions along.
 * - The audit log has numbers, never a name; open pages are told.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { emlFile } from '@nexgile/file-readers/testing/message-file'
import type { KnowledgeDeletion, KnowledgeTreePage } from '@nexgile/platform-client'
import type { Who } from '../../../specs/private-areas/__tests__/world.ts'
import { COLLAB_RIGHTS_CHANNEL } from '../../../specs/collab/rights.ts'
import { runSourceChanges } from '../../../specs/source-changes/job.ts'
import { createSpec } from '../../../specs/store.ts'
import { createLabelContentsHandler } from '../../labels/contents.ts'
import { sweepHeld } from '../../personal-data/jobs.ts'
import { createPurgeHandler } from '../../purge.ts'
import { PURGE_JOB } from '../../queue.ts'
import { createRemovalHandler } from '../../removal/job.ts'
import { purgeDeletions } from '../deleting.ts'
import { treeWorld, type TreeWorld } from './world.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
let t: TreeWorld
let shop = ''
let script = ''

beforeAll(async () => {
  t = await treeWorld({ on: ['specs.knowledge_documents', 'specs.knowledge_mail', 'specs.knowledge_copies'] })
  shop = t.project.id
  const token = await t.call('pia', 'POST', t.org('/me/api-tokens'), { name: 'Script', scopes: ['knowledge:read', 'knowledge:write'], expiresInDays: 30 })
  expect(token.status).toBe(201)
  script = (token.body as { token: string }).token
}, 120_000)
afterAll(async () => {
  await t?.close()
})
beforeEach(() => {
  t.w.clock.now += 3_601_000
})
afterEach(async () => {
  expect(await t.broken()).toEqual([])
})

const at = (page: KnowledgeTreePage) => ({ fileId: page.file.id })
const inFolder = (folderId: string) => ({ folderId })
let n = 0
const own = (stem: string) => `${stem} ${++n}`
const job = () => ({ orgId: t.A, db: t.w.t.db, log: t.w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(t.w.clock.now) })
const sql = <T>(strings: TemplateStringsArray, ...values: unknown[]) => t.w.t.admin(strings, ...values) as unknown as Promise<T[]>
const got = async <T>(who: Who, path: string): Promise<T> => {
  const res = await t.call(who, 'GET', path)
  expect([path, res.status]).toEqual([path, 200])
  return res.body as T
}
const statusOf = async (fileId: string, who: Who = 'pia') => {
  const res = await t.call(who, 'GET', t.org(`/knowledge/${fileId}`))
  return res.status === 200 ? (res.body as { file: { status: string } }).file.status : res.status
}
const hits = async (q: string, who: Who = 'vic') => (await got<{ hits: Array<{ fileId: string; name: string; replacedBy?: { id: string } }> }>(who, t.of(shop, `/knowledge/search?q=${q}&limit=20`))).hits

async function gone(item: { fileId: string } | { folderId: string }, who: Who = 'pia'): Promise<KnowledgeDeletion> {
  const res = await t.remove(item, { who })
  expect([res.status, res.code]).toEqual([201, ''])
  return res.body.deletion
}
async function back({ id }: KnowledgeDeletion, who: Who = 'pia') {
  const res = await t.bringBack(id, { who })
  expect([res.status, res.code]).toEqual([200, ''])
  return res.body
}
/** Runs the queued jobs that take away the rows and bytes of deleted files, as the worker does; answers what became of each file. */
async function purge(): Promise<Map<string, string>> {
  const run = createPurgeHandler({ objects: t.w.deps.objects })
  const out = new Map<string, string>()
  for (const j of await sql<{ id: string; payload: { fileId: string } }>`select id, payload from jobs where kind = ${PURGE_JOB} and org_id = ${t.A} and status = 'queued'`) {
    out.set(j.payload.fileId, (await run(j.payload, job())).status)
    await sql`update jobs set status = 'done' where id = ${j.id}`
  }
  return out
}
/** Reads the queued files, and what is attached to them, which is queued by that. */
async function readAll(): Promise<void> {
  while ((await sql`select 1 from jobs where kind in ('knowledge.ingest', 'knowledge.attachments') and org_id = ${t.A} and status = 'queued' limit 1`).length > 0) await t.runJobs()
}
/** Waits up to three seconds for what a notification brings. */
async function until(is: () => boolean): Promise<void> {
  for (let i = 0; i < 150 && !is(); i++) await Bun.sleep(20)
}
const objectsOf = async (fileId: string) => (await sql<{ id: string }>`select id from objects where owner_ref = ${`knowledge_file:${fileId}`} and state <> 'deleted'`).length

/** The columns of the whole database that hold this id, apart from what keeps it on purpose: the log, the activity, jobs, and what tells of a removal. */
async function namedIn(id: string): Promise<string[]> {
  const columns = await sql<{ table: string; column: string }>`
    select c.table_name as table, c.column_name as column from information_schema.columns c join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name
    where c.table_schema = 'public' and b.table_type = 'BASE TABLE' and c.data_type in ('uuid', 'text', 'jsonb', 'ARRAY')
      and c.table_name not in ('audit_events', 'spec_activity', 'jobs', 'objects', 'idempotency_keys', 'knowledge_removals') and c.table_name not like 'audit_events%'`
  const out: string[] = []
  for (const [table, group] of Map.groupBy(columns, (c) => c.table)) {
    const [row] = (await t.w.t.admin.unsafe(`select ${group.map((c, i) => `count(*) filter (where "${c.column}"::text like '%${id}%')::int as "${i}"`).join(', ')} from public."${table}"`)) as unknown as Array<Record<string, number>>
    group.forEach((c, i) => row![i]! > 0 && out.push(`${table}.${c.column}`))
  }
  return out
}

const REQUIREMENTS = '# Requirements: Refunds\n\n## Introduction\n\nWords.\n\n## Requirements\n\n### Requirement 1: Request a refund\n\n**User Story:** As a buyer, I want my money back.\n\n#### Acceptance Criteria\n\n1. WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the request.\n2. WHEN the order is a gift THE SYSTEM SHALL ask for the giver.\n'
async function requirements(): Promise<string> {
  const made = await t.w.t.db.withOrg(t.A, (tx) => createSpec(tx, t.sctx, { userId: t.P.owner.userId, source: 'person' }, shop, { name: own('Refunds'), type: 'feature', description: '', markdown: { requirements: REQUIREMENTS } }), { userId: t.P.owner.userId })
  return made.documents.find((d) => d.kind === 'requirements')!.id
}

describe('what rests on it', () => {
  test('a requirement keeps the name and the words it quotes, and has its file again when that is back', async () => {
    const home = await t.page(own('Rules'))
    const rules = await t.upload(t.P.pia, shop, `${own('Refund policy')}.md`, '# Refunds\n\nBuyers may ask for a refund within 14 days of the purchase.', (await t.folderOf(home.file.id)) ?? undefined)
    if (!(await t.folderOf(home.file.id))) expect((await t.move({ fileId: rules.id }, at(home))).status).toBe(200)
    await t.runJobs()
    const doc = await requirements()
    const made = await t.call('pia', 'POST', t.org(`/documents/${doc}/sources`), { anchor: '1.1', target: { kind: 'knowledge', fileId: rules.id, quote: 'refund within 14 days' } })
    expect(made.status).toBe(201)
    const sources = async (who: Who = 'vic') => (await got<{ items: Array<Record<string, unknown>> }>(who, t.org(`/documents/${doc}/sources`))).items
    const before = await sources()
    expect(before).toMatchObject([{ readable: true, fileId: rules.id, fileState: 'here', quote: 'refund within 14 days' }])

    const deletion = await gone(at(home))
    const [without] = await sources()
    // as after a deletion of the file alone: the words stay with the name, and lead nowhere
    expect(without).toMatchObject({ readable: true, quote: 'refund within 14 days', name: before[0]!.name, fileState: 'deleted', fileId: null })
    await back(deletion)
    expect(await sources()).toEqual(before)
  })

  test("an open proposal of a document's earlier history is not shown meanwhile, waits with its file, and goes with it", async () => {
    const page = await t.page(own('Minutes'))
    const paper = await t.upload(t.P.pia, shop, `${own('Decision')}.md`, 'Decided in May.', undefined)
    expect((await t.move({ fileId: paper.id }, at(page))).status).toBe(200)
    await t.runJobs()
    const doc = await requirements()
    const id = crypto.randomUUID()
    await sql`insert into spec_past_versions (id, org_id, project_id, document_id, state, origin, dated_on, proof_file_id, proof_file_version, proof_file_name, proof_sha256)
      values (${id}, ${t.A}, ${shop}, ${doc}, 'proposed', 'file', '2026-05-01', ${paper.id}, 1, 'Decision.md', ${'0'.repeat(64)})`
    const kept = async () => (await sql`select 1 from spec_past_versions where id = ${id}`).length
    const deletion = await gone(at(page))
    expect(await kept()).toBe(1)
    await back(deletion)
    const again = await gone(at(page))
    expect((await t.call('pia', 'DELETE', t.tree(shop, `/deletions/${again.id}`))).status).toBe(204)
    expect(await kept()).toBe(0)
  })

  test('the older file counts while the one that replaced it is deleted, and is replaced again when that is back', async () => {
    const folder = await t.folder(own('Prices'))
    const older = await t.upload(t.P.pia, shop, `${own('Prices')} 2025.md`, 'The quokka costs 10 euros.')
    const newer = await t.upload(t.P.pia, shop, `${own('Prices')} 2026.md`, 'The quokka costs 12 euros.', folder)
    await t.runJobs()
    await sql`insert into knowledge_similar_files (org_id, file_id, other_id, agreement) values (${t.A}, least(${older.id}::uuid, ${newer.id}::uuid), greatest(${older.id}::uuid, ${newer.id}::uuid), 90)`
    const chosen = await t.call('pia', 'POST', t.org(`/knowledge/${newer.id}/copies`), { decision: 'only_this', others: [older.id] })
    expect([chosen.status, chosen.text]).toEqual([204, ''])
    const replacedBy = async () => new Map((await hits('quokka')).map((h) => [h.fileId, h.replacedBy?.id]))
    expect(await replacedBy()).toEqual(new Map([[newer.id, undefined], [older.id, newer.id]]))
    const deletion = await gone(inFolder(folder))
    expect(await replacedBy()).toEqual(new Map([[older.id, undefined]]))
    await back(deletion)
    expect(await replacedBy()).toEqual(new Map([[newer.id, undefined], [older.id, newer.id]]))
  })
})

test('what became of the words that requirements quote is found out again when a file goes, and when it is back', async () => {
  const folder = await t.folder(own('Fees'))
  const older = await t.upload(t.P.pia, shop, `${own('Fees')} 2025.md`, '# Fees\n\nThe quoll pays 10 euros a month.')
  const newer = await t.upload(t.P.pia, shop, `${own('Fees')} 2026.md`, '# Fees\n\nThe quoll pays 12 euros a month.', folder)
  await t.runJobs()
  const doc = await requirements()
  const rest = async (anchor: string, fileId: string, quote: string) => {
    const res = await t.call('pia', 'POST', t.org(`/documents/${doc}/sources`), { anchor, target: { kind: 'knowledge', fileId, quote } })
    expect(res.status).toBe(201)
  }
  await rest('1.1', older.id, 'pays 10 euros a month')
  await rest('1.2', newer.id, 'pays 12 euros a month')
  await sql`insert into knowledge_similar_files (org_id, file_id, other_id, agreement) values (${t.A}, least(${older.id}::uuid, ${newer.id}::uuid), greatest(${older.id}::uuid, ${newer.id}::uuid), 90)`
  expect((await t.call('pia', 'POST', t.org(`/knowledge/${newer.id}/copies`), { decision: 'only_this', others: [older.id] })).status).toBe(204)
  const looked = () => runSourceChanges({ db: t.w.t.db, signal: new AbortController().signal, log: t.w.deps.logger })
  /** What is known of the quoted words: of the older file's first. */
  const known = async () => [...(await sql<{ file: string; state: string; now: string | null }>`
    select file_id as file, state, now_file_id as now from requirement_source_files where file_id in (${older.id}, ${newer.id}) order by file_id = ${newer.id}`)]
  const both = [{ file: older.id, state: 'changed', now: newer.id }, { file: newer.id, state: 'same', now: null }]
  await looked()
  expect(await known()).toEqual(both)

  const deletion = await gone(inFolder(folder))
  expect(await known()).toEqual([])
  await looked()
  expect(await known()).toEqual([{ file: older.id, state: 'same', now: null }])
  await back(deletion)
  await looked()
  expect(await known()).toEqual(both)
})

test('whoever has something of the place open in the editor is asked again whether they may, when it goes and when it is back', async () => {
  const page = await t.page(own('Open'))
  const told: string[] = []
  const { unlisten } = await t.w.t.db.listen(COLLAB_RIGHTS_CHANNEL, (payload) => told.push(payload))
  try {
    const deletion = await gone(at(page))
    await until(() => told.length > 0)
    expect(told.splice(0)).toEqual([shop])
    await back(deletion)
    await until(() => told.length > 0)
    expect(told).toEqual([shop])
  } finally {
    await unlisten()
  }
})

describe('what was under way', () => {
  test('a file that was being sent: what arrives while it is deleted is read when it is back', async () => {
    const folder = await t.folder(own('Incoming'))
    const text = 'The axolotl arrived late.'
    const send = async (name: string) => {
      const res = await t.call('pia', 'POST', t.of(shop, '/knowledge'), { files: [{ name, contentType: 'text/markdown', sizeBytes: text.length, sha256: createHash('sha256').update(text).digest('hex') }], folderId: folder })
      expect(res.status).toBe(201)
      const { uploads } = res.body as { uploads: [{ fileId: string; objectId: string; url: string; headers: Record<string, string> }] }
      return uploads[0]
    }
    const late = await send(`${own('Late')}.md`)
    const never = await send(`${own('Never')}.md`)
    const deletion = await gone(inFolder(folder))
    expect((await t.w.fetch(late.url, { method: 'PUT', headers: { ...late.headers, 'content-length': String(text.length) }, body: text })).status).toBe(200)
    await t.call('pia', 'POST', t.org(`/objects/${late.objectId}/complete`))
    await t.w.deps.objects.verify(t.A, late.objectId)
    await t.runJobs()
    // it stays deleted, whatever arrives
    expect([await statusOf(late.fileId), await statusOf(never.fileId)]).toEqual([404, 404])
    expect(await hits('axolotl')).toEqual([])
    await back(deletion)
    expect([await statusOf(late.fileId), await statusOf(never.fileId)]).toEqual(['processing', 'uploading'])
    await t.runJobs()
    expect(await statusOf(late.fileId)).toBe('ready')
    expect((await hits('axolotl')).map((h) => h.fileId)).toEqual([late.fileId])
  })

  test('a file that was waiting to be read: its job finds nothing to do, and it is read when it is back', async () => {
    const folder = await t.folder(own('Waiting'))
    const file = await t.upload(t.P.pia, shop, `${own('Waiting')}.md`, 'The pangolin waits.', folder)
    const deletion = await gone(inFolder(folder))
    await t.runJobs(file.id)
    expect(await hits('pangolin')).toEqual([])
    await back(deletion)
    expect(await statusOf(file.id)).toBe('processing')
    await t.runJobs(file.id)
    expect((await hits('pangolin')).map((h) => h.fileId)).toEqual([file.id])
  })

  test('a note that somebody changed a moment before: the search finds its last words when it is back', async () => {
    const page = await t.page(own('Diary'), null, { markdown: 'It was sunny.' })
    await t.runJobs()
    await t.write(page.documentId!, 'It was a numbat.', t.P.eddie)
    // the change has the database's time, which the clock of this test is ahead of
    await sql`update spec_documents set updated_at = ${new Date(t.w.clock.now - 60_000)} where id = ${page.documentId}`
    const deletion = await gone(at(page))
    await t.runJobs()
    expect(await hits('numbat')).toEqual([])
    await back(deletion)
    await t.runJobs()
    expect((await hits('numbat')).map((h) => h.fileId)).toEqual([page.file.id])
    expect((await t.call('vic', 'GET', t.org(`/documents/${page.documentId}/markdown`))).text).toContain('numbat')
  })

  test('an email with what is attached to it: the same files are back, still attached, and no second copy of them is made', async () => {
    const folder = await t.folder(own('Letters'))
    const email = await t.upload(t.P.pia, shop, `${own('Offer')}.eml`, emlFile({ subject: 'Offer', text: 'See the binturong.', attachments: [{ name: `${own('binturong')}.txt`, bytes: 'A binturong sheet.' }] }), folder, 'message/rfc822')
    await readAll()
    const attached = async () => [...(await sql<{ id: string; status: string; folder_id: string | null }>`select id, status, folder_id from knowledge_files where attached_to = ${email.id}`)]
    const before = await attached()
    expect(before).toMatchObject([{ status: 'ready' }])
    const deletion = await gone(inFolder(folder))
    expect(deletion.counts).toEqual({ pages: 0, files: 2, folders: 1 })
    await back(deletion)
    await t.runJobs()
    expect(await attached()).toEqual(before)
    expect((await got<{ attachments: Array<{ id: string }> }>('vic', t.org(`/knowledge/${email.id}`))).attachments.map((a) => a.id)).toEqual(before.map((f) => f.id))
    // the email alone: its attachment stays where it is, and says again where it came from
    const alone = await gone({ fileId: email.id })
    const from = async () => (await got<{ file: { attachedTo?: { id: string } | null } }>('vic', t.org(`/knowledge/${before[0]!.id}`))).file.attachedTo?.id
    expect(await from()).toBeUndefined()
    await back(alone)
    expect(await from()).toBe(email.id)
  })
})

describe('where it came from', () => {
  const send = async (sourceId: string, externalId: string, name: string, text: string, folderPath?: string[]) => {
    const bytes = new TextEncoder().encode(text)
    const body = { files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'), ...(folderPath ? { folderPath } : {}), source: { sourceId, externalId, url: `https://wiki.example.test/${externalId}` } }] }
    const res = await t.app.call(null, 'POST', t.of(shop, '/knowledge'), body, { authorization: `Bearer ${script}` })
    expect([res.status, res.body.error ?? null]).toEqual([201, null])
    const [up] = res.body.uploads as [{ fileId: string; objectId: string; url: string; headers: Record<string, string> }]
    expect((await t.w.fetch(up.url, { method: 'PUT', headers: { ...up.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
    expect((await t.call('pia', 'POST', t.org(`/objects/${up.objectId}/complete`))).status).toBe(200)
    await t.w.deps.objects.verify(t.A, up.objectId)
    await t.runJobs(up.fileId)
    return up.fileId
  }
  const source = async () => {
    const res = await t.app.call(null, 'POST', t.of(shop, '/knowledge-sources'), { name: own('Wiki') }, { authorization: `Bearer ${script}` })
    expect(res.status).toBe(201)
    return res.body.source.id as string
  }
  const origin = async (fileId: string) => (await sql<{ source_id: string | null; external_id: string | null; source_url: string | null; source_state: string | null }>`select source_id, external_id, source_url, source_state from knowledge_files where id = ${fileId}`)[0]

  test("a script's file is its source's again; when the script sent it once more meanwhile, or the source is gone, it is a file of its own", async () => {
    const from = await source()
    const names = [own('One'), own('Two'), own('Three')].map((name) => `${name}.md`) as [string, string, string]
    const [one, two, three] = [await send(from, '1', names[0], 'One.'), await send(from, '2', names[1], 'Two.'), await send(from, '3', names[2], 'Three.')]
    const folder = await t.folder(own('Wiki'))
    for (const fileId of [one, two, three]) expect((await t.move({ fileId }, inFolder(folder))).status).toBe(200)
    const deletion = await gone(inFolder(folder))
    const twoAgain = await send(from, '2', names[1], 'Two, once more.')
    expect(twoAgain).not.toBe(two)
    expect(await back(deletion)).toMatchObject({ renamed: 1 })
    expect(await origin(one)).toEqual({ source_id: from, external_id: '1', source_url: 'https://wiki.example.test/1', source_state: 'current' })
    expect(await origin(two)).toEqual({ source_id: null, external_id: null, source_url: null, source_state: null })
    expect(await origin(twoAgain)).toMatchObject({ source_id: from, external_id: '2' })
    // a push of the first one is a version of it, not a second file
    expect(await send(from, '1', names[0], 'One, changed.')).toBe(one)

    const later = await gone({ fileId: three })
    expect((await t.call('pia', 'DELETE', t.org(`/knowledge-sources/${from}`))).status).toBe(204)
    await back(later)
    expect(await origin(three)).toEqual({ source_id: null, external_id: null, source_url: null, source_state: null })
    expect(await statusOf(three)).toBe('ready')
  })

  test('a file that was marked as withdrawn has its mark again, with who said so, when and why', async () => {
    const file = await t.upload(t.P.pia, shop, `${own('Old rule')}.md`, 'Not any more.')
    await t.runJobs()
    const marked = await t.call('pia', 'PUT', t.org(`/knowledge/${file.id}/withdrawal`), { withdrawn: { reason: 'no_longer_applies', note: 'Since May.' } })
    expect(marked.status).toBeLessThan(300)
    const mark = () => sql`select source_state, withdrawn_at, withdrawn_reason, withdrawn_by, withdrawn_note from knowledge_files where id = ${file.id}`
    const before = [...(await mark())]
    expect(before).toMatchObject([{ source_state: 'withdrawn', withdrawn_by: t.P.pia.userId, withdrawn_note: 'Since May.' }])
    await back(await gone({ fileId: file.id }))
    expect([...(await mark())]).toEqual(before)
  })

  test("the folder that the project's emails go into takes them again, unless another one was chosen meanwhile", async () => {
    const mail = async () => (await sql<{ folder_id: string | null }>`select folder_id from knowledge_mail_addresses where org_id = ${t.A} and project_id = ${shop}`)[0]?.folder_id
    const [above, other] = [await t.folder(own('Mail')), await t.folder(own('Other mail'))]
    const inbox = await t.folder('Inbox', above)
    await sql`insert into knowledge_mail_addresses (org_id, project_id, local_part, folder_id) values (${t.A}, ${shop}, 'shop-abcdefgh12', ${inbox})`
    await back(await gone(inFolder(above)))
    expect(await mail()).toBe(inbox)
    const deletion = await gone(inFolder(above))
    expect(await mail()).toBeNull()
    await sql`update knowledge_mail_addresses set folder_id = ${other} where org_id = ${t.A} and project_id = ${shop}`
    await back(deletion)
    expect(await mail()).toBe(other)
  })
})

describe('who may open it', () => {
  test('what only some people may open is closed to the others while it waits and when it is back', async () => {
    const page = await t.page(own('Offer'), null, { who: 'lead', markdown: 'The tarsier is secret.' })
    const below = await t.page(own('Annex'), at(page), { who: 'lead', markdown: 'The tarsier annex.' })
    await t.runJobs()
    const list = crypto.randomUUID()
    await sql`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${t.A}, ${shop}, 'Contract', 'contract', true, ${`{${page.file.id}}`}::uuid[])`
    await sql`insert into demand_list_members (org_id, list_id, user_id) values (${t.A}, ${list}, ${t.P.lead.userId})`
    const deletion = await gone(at(page), 'lead')
    for (const who of ['pia', 'eddie', 'owner'] as const) expect((await t.deletions(who)).map((d) => d.id)).not.toContain(deletion.id)
    expect((await t.call('pia', 'DELETE', t.tree(shop, `/deletions/${deletion.id}`))).status).toBe(404)
    await back(deletion, 'lead')
    expect([await statusOf(page.file.id), await statusOf(below.file.id), await statusOf(page.file.id, 'lead')]).toEqual([404, 404, 'ready'])
    expect(await hits('tarsier', 'pia')).toEqual([])
    expect((await hits('tarsier', 'lead')).length).toBe(2)
    await sql`delete from demand_lists where id = ${list}`
  })
})

describe('what has to go for good', () => {
  test('a legal deletion takes the copy of the original and the attached file that wait to be brought back; the rest of the deletion can still come back', async () => {
    const folder = await t.folder(own('Contracts'))
    const email = await t.upload(t.P.pia, shop, `${own('Contract')}.eml`, emlFile({ subject: 'Contract', text: 'The okapi signs.', attachments: [{ name: `${own('okapi')}.txt`, bytes: 'The okapi annex.' }] }), folder, 'message/rfc822')
    const other = await t.upload(t.P.pia, shop, `${own('Other')}.md`, 'Something else.', folder)
    await readAll()
    const [annex] = await sql<{ id: string }>`select id from knowledge_files where attached_to = ${email.id}`
    // the attached file alone, then the folder without the email
    const alone = await gone({ fileId: annex!.id })
    expect((await t.move({ fileId: email.id }, null)).status).toBe(200)
    const rest = await gone(inFolder(folder))
    expect((await got<Record<string, unknown>>('owner', t.org(`/knowledge/${email.id}/legal-deletion`)))).toMatchObject({ attached: 1, versions: 2 })
    const done = await t.call('owner', 'POST', t.org(`/knowledge/${email.id}/legal-deletion`))
    expect([done.status, (done.body as { removals: unknown[] }).removals.length]).toEqual([201, 2])
    expect((await t.bringBack(alone.id)).status).toBe(404)
    expect((await t.deletions()).map((d) => d.id)).toContain(rest.id)
    expect((await t.deletions()).map((d) => d.id)).not.toContain(alone.id)
    await createRemovalHandler({ objects: t.w.deps.objects })({}, job())
    for (const id of [email.id, annex!.id]) expect([await namedIn(id), await objectsOf(id)]).toEqual([[], 0])
    await back(rest)
    expect(await statusOf(other.id)).toBe('ready')
  })

  test("a script's original that was deleted by hand and sent again: a legal deletion takes both", async () => {
    const source = crypto.randomUUID()
    await sql`insert into knowledge_sources (id, org_id, project_id, kind, name) values (${source}, ${t.A}, ${shop}, 'api', ${own('Handbook')})`
    const copy = async () => {
      const file = await t.upload(t.P.pia, shop, `${own('Handbook')}.md`, 'The aye-aye rule.')
      await t.runJobs()
      await sql`update knowledge_files set source_id = ${source}, external_id = 'hr/ada', source_state = 'current' where id = ${file.id}`
      return file.id
    }
    const first = await copy()
    const deletion = await gone({ fileId: first })
    const second = await copy()
    expect(await got<Record<string, unknown>>('owner', t.org(`/knowledge/${second}/legal-deletion`))).toMatchObject({ copies: 1, versions: 2, hasOriginal: true })
    const done = await t.call('owner', 'POST', t.org(`/knowledge/${second}/legal-deletion`))
    expect([done.status, (done.body as { removals: unknown[] }).removals.length]).toEqual([201, 2])
    expect((await t.bringBack(deletion.id)).status).toBe(404)
    await createRemovalHandler({ objects: t.w.deps.objects })({}, job())
    for (const id of [first, second]) expect(await namedIn(id)).toEqual([])
  })

  test('a label that lets nothing be kept here takes the text and the bytes of what waits; it comes back without them', async () => {
    const add = await t.call('admin', 'POST', t.org('/knowledge-labels'), { name: own('Secret'), origin: 'own', rule: 'search_only' })
    expect(add.status).toBe(201)
    const [label] = await sql<{ id: string }>`select id from knowledge_labels where org_id = ${t.A} order by id desc limit 1`
    const folder = await t.folder(own('Labelled'))
    const secret = await t.upload(t.P.pia, shop, `${own('Plan')}.md`, 'The fossa plan.', folder)
    const open = await t.upload(t.P.pia, shop, `${own('Menu')}.md`, 'The fossa menu.', folder)
    await t.runJobs()
    expect((await t.call('pia', 'PUT', t.org(`/knowledge/${secret.id}/label`), { labelId: label!.id })).status).toBeLessThan(300)
    const deletion = await gone(inFolder(folder))
    const change = (body: object) => t.call('admin', 'PATCH', t.org(`/knowledge-labels/${label!.id}`), body)
    // the question before it counts what waits as well
    const asked = await change({ rule: 'no_copy' })
    expect([asked.status, asked.body]).toMatchObject([409, { error: { details: { reason: 'takes_contents', files: 1 } } }])
    expect((await change({ rule: 'no_copy', takesContentsOf: 1 })).status).toBeLessThan(300)
    expect(await createLabelContentsHandler({ objects: t.w.deps.objects, auditSink: t.w.deps.auditSink })({}, job())).toEqual({ files: 1 })
    expect([await objectsOf(secret.id), (await sql`select 1 from knowledge_chunks where file_id = ${secret.id}`).length]).toEqual([0, 0])
    // a second run has nothing to do
    expect(await createLabelContentsHandler({ objects: t.w.deps.objects, auditSink: t.w.deps.auditSink })({}, job())).toEqual({ files: 0 })
    await back(deletion)
    await t.runJobs()
    expect([await statusOf(secret.id), await statusOf(open.id)]).toEqual(['refused', 'ready'])
    expect((await hits('fossa')).map((h) => h.fileId)).toEqual([open.id])
  })

  test('personal data that waits for a decision goes on its day, also from what was deleted: the file, or that version of it', async () => {
    const folder = await t.folder(own('People'))
    await purge()
    const PEOPLE = '# Contacts\n\nAsk Ada: ada.brandtner@web-post.net'
    const only = await t.upload(t.P.pia, shop, `${own('Contacts')}.md`, PEOPLE, folder)
    const name = `${own('Team')}.md`
    const twice = await t.upload(t.P.pia, shop, name, '# Team\n\nThe dhole team.', folder)
    await t.runJobs()
    expect(await statusOf(only.id)).toBe('held')
    expect((await t.upload(t.P.pia, shop, name, PEOPLE, folder)).id).toBe(twice.id)
    await t.runJobs()
    expect(await statusOf(twice.id)).toBe('held')
    const deletion = await gone(inFolder(folder))
    const sweep = (days: number) => sweepHeld({ objects: t.w.deps.objects, auditSink: t.w.deps.auditSink }, { ...job(), now: () => new Date(Date.now() + days * DAY + 60_000) })
    expect(await sweep(6)).toBe(0)
    expect(await sweep(7)).toBe(2)
    expect(await sweep(7)).toBe(0)
    expect(await purge()).toEqual(new Map([[only.id, 'purged']]))
    expect((await t.deletions()).find((d) => d.id === deletion.id)).toMatchObject({ counts: { pages: 0, files: 1, folders: 1 } })
    await back(deletion)
    await t.runJobs()
    expect([await statusOf(only.id), await statusOf(twice.id)]).toEqual([404, 'ready'])
    expect((await hits('dhole')).map((h) => h.fileId)).toEqual([twice.id])
    // the only thing of a deletion: there is nothing left to bring back
    const last = await t.upload(t.P.pia, shop, `${own('Contacts')}.md`, `${PEOPLE} again`)
    await t.runJobs()
    const empty = await gone({ fileId: last.id })
    expect(await sweep(8)).toBe(1)
    expect((await t.bringBack(empty.id)).status).toBe(404)
    expect((await t.deletions()).map((d) => d.id)).not.toContain(empty.id)
  })
})

describe('gone', () => {
  test('nothing changes what waits, and its job does not take it; after 30 days its rows and bytes are gone, and no table names it', async () => {
    const page = await t.page(own('Kakapo'), null, { markdown: 'The kakapo page.' })
    const file = await t.upload(t.P.pia, shop, `${own('Kakapo')}.md`, 'The kakapo file.')
    expect((await t.move({ fileId: file.id }, at(page))).status).toBe(200)
    await t.runJobs()
    const other = await t.page(own('Beside'))
    expect((await t.call('pia', 'POST', t.org(`/documents/${other.documentId}/knowledge-links`), { fileId: file.id })).status).toBe(201)
    const deletion = await gone(at(page))
    for (const [method, path, body] of [['DELETE', ''], ['PATCH', '', { name: 'New.md' }], ['POST', '/retry'], ['PUT', '/language', { language: 'de' }]] as const) {
      expect([method, path, (await t.call('pia', method, t.org(`/knowledge/${file.id}${path}`), body)).status]).toEqual([method, path, 404])
    }
    expect((await t.call('owner', 'POST', t.org(`/knowledge/${file.id}/legal-deletion`))).status).toBe(404)
    await sql`insert into jobs (id, kind, org_id, payload) values (${Bun.randomUUIDv7()}, ${PURGE_JOB}, ${t.A}, ${{ fileId: file.id }})`
    expect((await purge()).get(file.id)).toBe('skipped')
    expect(await objectsOf(file.id)).toBe(1)
    const used = async () => Number((await sql<{ n: string }>`select coalesce(sum(size_bytes), 0) as n from objects where org_id = ${t.A} and state <> 'deleted'`)[0]!.n)
    const before = await used()
    await sql`update knowledge_deletions set deleted_at = ${new Date(t.w.clock.now - 30 * DAY)} where id = ${deletion.id}`
    expect((await purgeDeletions(t.w.t.db, t.w.clock.now)).failed).toEqual([])
    const done = await purge()
    expect([done.get(file.id), done.get(page.file.id)]).toEqual(['purged', 'purged'])
    expect(await used()).toBeLessThan(before)
    expect([await objectsOf(file.id), await objectsOf(page.file.id)]).toEqual([0, 0])
    expect(await namedIn(file.id)).toEqual([])
    expect(await namedIn(deletion.id)).toEqual([])
  })

  test("a private area that ends, and an organisation's own files: the deletions of a place go with it", async () => {
    const area = await t.areaOf(t.P.eddie)
    const page = await t.page(own('Mine'), null, { who: 'eddie', placeId: area })
    await t.page(own('Mine'), at(page), { who: 'eddie', placeId: area })
    const res = await t.remove(at(page), { who: 'eddie', placeId: area })
    expect(res.status).toBe(201)
    await sql`delete from spec_projects where id = ${area}`
    expect(await namedIn(res.body.deletion.id)).toEqual([])
    expect(await namedIn(page.file.id)).toEqual([])
  })
})

describe('who is told', () => {
  test('the log has who, when and how many, and no name; the activity of the project says it, and open pages are told', async () => {
    const page = await t.page(own('Thylacine'))
    await t.page(own('Thylacine'), at(page))
    await t.runJobs()
    const [last] = await sql<{ id: string }>`select id::text as id from spec_activity where project_id = ${shop} order by spec_activity.id desc limit 1`
    const deletion = await gone(at(page))
    await back(deletion)
    const second = await gone(at(page))
    expect((await t.call('pia', 'DELETE', t.tree(shop, `/deletions/${second.id}`))).status).toBe(204)
    const rows = await sql<{ action: string; actor_id: string; details: Record<string, unknown> }>`
      select action, actor_id, details from audit_events where org_id = ${t.A} and target_id in (${deletion.id}, ${second.id}) order by occurred_at, id`
    const counts = { project_id: shop, pages: 2, files: 0, folders: 0 }
    expect(rows.map((r) => [r.action, r.actor_id, r.details])).toEqual([
      ['specs.knowledge.tree_deleted', t.P.pia.userId, counts],
      ['specs.knowledge.tree_restored', t.P.pia.userId, { ...counts, to_top: false }],
      ['specs.knowledge.tree_deleted', t.P.pia.userId, counts],
      ['specs.knowledge.tree_purged', t.P.pia.userId, counts],
    ])
    const activity = await sql<{ verb: string; data: unknown }>`select verb, data from spec_activity where project_id = ${shop} and id > ${last!.id}::bigint order by id`
    expect(activity.map((a) => a.verb)).toEqual(rows.map((r) => r.action))
    expect(JSON.stringify([rows, activity])).not.toContain('Thylacine')
    expect(t.app.lines.join('\n')).not.toContain('Thylacine')
  })
})
