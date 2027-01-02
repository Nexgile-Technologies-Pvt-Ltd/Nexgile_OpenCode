/**
 * Saved emails and old Office files against PostgreSQL (DRD-11), through the routes and the jobs:
 *
 * - A `.msg` file with a PDF and a text attached becomes three files, each found by its own words; the email names them
 *   and they name the email; they are in its folder and are its uploader's. No table holds a whole email address of it.
 * - The job again adds nothing; a new version of the email changes the file that changed; a name another file has gets a
 *   number; an email in an email is read three levels down; what does not fit is named in the email's report, also after
 *   a newer converter read it again. Deleting the email leaves its files.
 * - A screenshot in the text of an email is one of its pictures: seen by who may see the email, and found by what a person says it shows.
 * - A PDF with attached files is read like an email with some; it says which ones it has, also when it was read before anybody knew of them.
 * - The kill switch and a missing LibreOffice: 415 `cannot_read_here`, the files that are here still searched, and the
 *   job adds nothing.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { KnowledgeFileDetail, KnowledgeFileRef, KnowledgePictures } from '@nexgile/platform-client'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { unbreakTags } from '../chunker.ts'
import { createAttachmentsHandler, type AttachmentsDeps, type AttachmentsRun } from '../attachments.ts'
import { createSourceRemovalHandler } from '../connections/removal.ts'
import { ExtractError, processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { createPicturesHandler } from '../pictures/apply.ts'
import { ATTACHMENTS_JOB, INGEST_JOB, PICTURES_JOB } from '../queue.ts'
import { NOT_READ_YET, readerList, setFileAccess, storePrincipals } from '../readers/store.ts'
import { createReconvertHandler } from '../reconvert.ts'
import { type FileToAttach, filledPdf, pinned } from '@nexgile/file-readers/testing/filled-pdf'
import { imageInfo } from '@nexgile/file-readers/image-info'
import { encodePng } from '@nexgile/file-readers/png'
import { emlFile, msgFile, type MadeMessage, savedByOutlook } from '@nexgile/file-readers/testing/message-file'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { OLD_OFFICE } from '@nexgile/file-readers/testing/old-office-files'
import { pricesFromOutlook } from '@nexgile/file-readers/testing/outlook-email'

setDefaultTimeout(60_000)

const MSG = 'application/vnd.ms-outlook'
const EML = 'message/rfc822'
const DOC = 'application/msword'
const PDF = 'application/pdf'
const pdf = new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', 'rate-limits.pdf')))
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

let w: OrgsWorld
let A = ''
let project = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
const places = conversionPlaces(() => 2)

const files = () => `/api/v1/orgs/${A}/spec-projects/${project}/knowledge`
const file = (fileId: string) => `/api/v1/orgs/${A}/knowledge/${fileId}`
const jobCtx = () => ({ orgId: A, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'mail')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  const owner = { userId: P.owner.userId, source: 'person' as const }
  project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
      const made = await createProject(tx, sctx, owner, { name: 'Emails', key: 'EML', description: 'DRD-11', visibility: 'private' })
      await putMember(tx, sctx, owner, made.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, made.id, P.viewer.userId, 'viewer')
      return made.id
    },
    { userId: P.owner.userId },
  )
}, 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(() => {
  w.clock.now += 3_601_000
})

const jobDeps = () => ({ objects: w.deps.objects, extractor, config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 }, enabled: () => true, auditSink: w.deps.auditSink })
const ingest = createIngestHandler(jobDeps, places)
const describePictures = createPicturesHandler(jobDeps, places)
const attach = (over: Partial<AttachmentsDeps> = {}) =>
  createAttachmentsHandler({ objects: w.deps.objects, extractor, enabled: () => true, refuses: async () => false, audit: w.deps.auditSink, config: w.deps.config.knowledge, ...over }, places)

/** Runs the queued jobs of a kind, oldest first, and what they answered. */
async function run<T>(kind: string, work: (payload: Record<string, unknown>, ctx: ReturnType<typeof jobCtx>) => Promise<T>): Promise<T[]> {
  const jobs = (await w.t.admin`select id, payload from jobs where kind = ${kind} and status = 'queued' order by created_at, id`) as Array<{ id: string; payload: Record<string, unknown> }>
  const out: T[] = []
  for (const job of jobs) {
    out.push(await work(job.payload, jobCtx()))
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  return out
}
/** Converts what waits and adds what is attached to it, until nothing is left; the runs of the second kind. */
async function work(over: Partial<AttachmentsDeps> = {}): Promise<Array<AttachmentsRun | 'skipped'>> {
  const runs: Array<AttachmentsRun | 'skipped'> = []
  for (;;) {
    const read = await run(INGEST_JOB, ingest)
    const added = await run(ATTACHMENTS_JOB, attach(over))
    runs.push(...added)
    if (read.length + added.length === 0) return runs
  }
}

async function upload(name: string, bytes: Uint8Array, contentType: string, folderId?: string): Promise<string> {
  const res = await w.call(P.editor, 'POST', files(), { files: [{ name, contentType, sizeBytes: bytes.byteLength, sha256: sha(bytes) }], ...(folderId ? { folderId } : {}) })
  expect([res.status, res.body.error]).toEqual([201, undefined])
  const sent = res.body.uploads[0] as { fileId: string; objectId: string; url: string; headers: Record<string, string> }
  expect((await w.fetch(sent.url, { method: 'PUT', headers: { ...sent.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
  expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/objects/${sent.objectId}/complete`)).status).toBe(200)
  await w.deps.objects.verify(A, sent.objectId)
  return sent.fileId
}
const detail = async (fileId: string, who = P.viewer) => {
  const res = await w.call(who, 'GET', file(fileId))
  expect(res.status).toBe(200)
  return KnowledgeFileDetail.parse(res.body)
}
const found = async (q: string) => ((await w.call(P.viewer, 'GET', `${files()}/search?q=${encodeURIComponent(q)}`)).body.hits as Array<{ name: string }>).map((h) => h.name)
const run0: AttachmentsRun = { added: 0, changed: 0, same: 0, leftOut: 0 }

const OFFER: MadeMessage = {
  subject: 'Offer for 2026',
  from: ['Ada Example', 'ada.example@acme.test'],
  to: [['Ben Sample', 'ben.sample@globex.test']],
  date: '2026-03-05T09:30:00Z',
  text: 'The vermilion tier starts in April. Ask ada.example@acme.test about it.',
  attachments: [
    { name: 'limits.pdf', bytes: pdf },
    { name: 'terms.txt', bytes: 'The cobalt terms hold for two years. Write to ben.sample@globex.test.' },
    { name: 'setup.exe', bytes: 'MZ' },
  ],
}

describe('an email with attached files', () => {
  let email = ''
  let folderId = ''

  test('becomes a file for each, found by its own words, and each names the other', async () => {
    folderId = (await w.call(P.editor, 'POST', `${files()}-folders`, { name: 'Offers' })).body.folder.id
    email = await upload('Offer.msg', msgFile(OFFER), MSG, folderId)
    expect(await work()).toEqual([{ ...run0, added: 2 }])

    const { file: message, attachments } = await detail(email)
    expect([message.status, message.attachedFiles, message.attachedTo]).toEqual(['ready', 2, null])
    expect(attachments.map((a) => a.name)).toEqual(['Offer - limits.pdf', 'Offer - terms.txt'])
    expect(message.readingReport).toEqual([{ code: 'attachments_left_out', count: 1, places: ['setup.exe'] }])
    for (const { id } of attachments) {
      const attached = await detail(id)
      expect(attached.file).toMatchObject({ status: 'ready', attachedTo: { id: email, name: 'Offer.msg' }, attachedFiles: 0, folderId, createdBy: P.editor.userId, projectId: project })
      expect(attached.attachments).toEqual([])
    }
    const list = (await w.call(P.viewer, 'GET', files())).body.items as Array<{ name: string; attachedFiles: number; attachedTo: unknown }>
    // by name: whether a space or a dot comes first is the database's own order
    const byName = list.map((f) => [f.name, f.attachedFiles, f.attachedTo] as const).sort(([a], [b]) => (a < b ? -1 : 1))
    expect(byName).toEqual([['Offer - limits.pdf', 0, { id: email, name: 'Offer.msg' }], ['Offer - terms.txt', 0, { id: email, name: 'Offer.msg' }], ['Offer.msg', 2, null]])

    expect(await found('vermilion tier')).toEqual(['Offer.msg'])
    expect(await found('burst allowance')).toEqual(['Offer - limits.pdf'])
    expect(await found('cobalt terms')).toEqual(['Offer - terms.txt'])
    // the file itself is what was attached
    const download = await w.fetch(`${BASE}${file(attachments[0]!.id)}/versions/1/download`, { headers: { cookie: P.viewer.cookie }, redirect: 'manual' })
    expect(sha(new Uint8Array(await (await w.fetch(download.headers.get('location')!)).arrayBuffer()))).toBe(sha(pdf))
    // another organisation sees neither
    expect((await w.call(P.outsider, 'GET', file(attachments[0]!.id))).status).toBe(404)
  })

  test('no table holds a whole address of the email, and the audit log names the email but not its files', async () => {
    const tables = (await w.t.admin`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as Array<{ name: string }>
    const holding: string[] = []
    for (const { name } of tables) {
      const [row] = (await w.t.admin.unsafe(`select count(*)::int as n from "${name}" t where replace(replace(t::text, chr(31), ''), '\\u001f', '') like '%ada.example@%'`)) as Array<{ n: number }>
      if (row!.n > 0) holding.push(name)
    }
    expect(holding).toEqual([])
    const [chunk] = (await w.t.admin`select text from knowledge_chunks where file_id = ${email}`) as Array<{ text: string }>
    expect(unbreakTags(chunk!.text)).toContain('Ada Example (acme.test)')
    expect(unbreakTags(chunk!.text)).toContain('Ask …@acme.test about it.')
    const audited = (await w.t.admin`select actor_id as actor, details from audit_events where org_id = ${A} and action = 'specs.knowledge.file_added'`) as Array<{ actor: string; details: Record<string, unknown> }>
    expect(audited.map((r) => r.actor)).toEqual([P.editor.userId, P.editor.userId, P.editor.userId])
    expect(audited.map((r) => r.details.attached_to ?? 'nothing').sort()).toEqual([email, email, 'nothing'])
    expect(JSON.stringify(audited)).not.toContain('limits')
  })

  test('the job again adds nothing; a new version of the email changes the file that changed', async () => {
    expect(await attach()({ fileId: email, version: 1 }, jobCtx())).toEqual({ ...run0, same: 2 })
    await upload('Offer.msg', msgFile({ ...OFFER, attachments: [OFFER.attachments![0]!, { name: 'terms.txt', bytes: 'The cobalt terms hold for five years.' }] }), MSG)
    expect(await work()).toEqual([{ ...run0, same: 1, changed: 1 }])
    const { file: message, attachments } = await detail(email)
    expect([message.currentVersion, message.attachedFiles, message.readingReport]).toEqual([2, 2, []])
    expect((await detail(attachments[1]!.id)).versions.map((v) => v.version)).toEqual([2, 1])
    expect(await found('five years')).toEqual(['Offer - terms.txt'])
    // the job of the version before finds another one
    expect(await attach()({ fileId: email, version: 1 }, jobCtx())).toBe('skipped')
  })

  test('deleting the email leaves its files, which name it no more', async () => {
    const { attachments } = await detail(email)
    expect((await w.call(P.editor, 'DELETE', file(email))).status).toBe(204)
    expect((await detail(attachments[0]!.id)).file).toMatchObject({ status: 'ready', attachedTo: null })
    expect(await found('burst allowance')).toEqual(['Offer - limits.pdf'])
    await w.t.admin`delete from knowledge_files where id = ${email}`
    expect((await detail(attachments[0]!.id)).file.attachedTo).toBeNull()
  })
})

describe('an email with photos of an iPhone (HEIC)', () => {
  test('each becomes a JPEG that the project shows; one that cannot be opened is named, and the job again adds nothing', async () => {
    const heic = await madeUpPicture('photo.heic').bytes()
    const receipts: MadeMessage = {
      subject: 'Receipts',
      text: 'The photos of the receipts.',
      attachments: [{ name: 'IMG_0001.HEIC', type: 'image/heic', bytes: heic }, { name: 'broken.heic', type: 'image/heic', bytes: heic.subarray(0, 900) }],
    }
    const email = await upload('Receipts.eml', emlFile(receipts), EML)
    expect(await work()).toEqual([{ ...run0, added: 1, leftOut: 1 }])
    const { file, attachments } = await detail(email)
    expect(file.readingReport).toContainEqual({ code: 'attachments_left_out', count: 1, places: ['broken.heic'] })
    expect(attachments.map((a) => a.name)).toEqual(['Receipts - IMG_0001.jpg'])
    const photo = await detail(attachments[0]!.id)
    expect(photo.file).toMatchObject({ contentType: 'image/jpeg', attachedTo: { id: email } })
    await w.t.admin`insert into jobs (id, org_id, kind, payload) values (${Bun.randomUUIDv7()}, ${A}, ${ATTACHMENTS_JOB}, ${{ fileId: email, version: 1 }})`
    expect(await work()).toEqual([{ ...run0, same: 1, leftOut: 1 }])
  }, 60_000)
})

describe('an email with a screenshot between its sentences', () => {
  const picture = (width: number, height: number, colour: number) => encodePng({ width, height, kind: 2, data: new Uint8Array(width * height * 3).fill(colour) }, Infinity)!
  const [SHOT, LINE, LOGO] = [picture(1248, 650, 1), picture(1400, 68, 2), picture(240, 80, 3)]
  const problem = (more: string): MadeMessage => ({
    subject: 'The till stops',
    from: ['Ada Example', 'ada.example@acme.test'],
    html: `<html><body><p>${more}</p><p><img width="624" height="325" src="cid:one@acme.test"></p><p>The log has only this line:</p><p><img width="700" height="34" src="cid:two@acme.test"></p>
      <p>Ada</p><p><img width="120" height="40" src="cid:logo@acme.test"></p></body></html>`,
    attachments: [
      { name: 'image001.png', type: 'image/png', bytes: SHOT, inline: 'one@acme.test' },
      { name: 'image002.png', type: 'image/png', bytes: LINE, inline: 'two@acme.test' },
      { name: 'image003.png', type: 'image/png', bytes: LOGO, inline: 'logo@acme.test' },
      { name: 'terms.txt', bytes: 'The magenta terms.' },
    ],
  })
  const pictures = (fileId: string) => `${file(fileId)}/pictures`
  const textOf = async (fileId: string) => ((await w.t.admin`select text from knowledge_chunks where file_id = ${fileId} order by ordinal`) as Array<{ text: string }>).map((r) => unbreakTags(r.text)).join('\n')

  test.each([['msg', MSG, msgFile], ['outlook', MSG, savedByOutlook], ['eml', EML, emlFile]] as const)('%s: it says where each one is, shows it, and what a person writes about it is found', async (ending, type, make) => {
    const email = await upload(`Till ${ending}.${type === MSG ? 'msg' : 'eml'}`, make(problem('The till shows a grey window.')), type)
    expect(await work()).toEqual([{ ...run0, added: 1 }])
    const { file: message, attachments } = await detail(email)
    // a picture in the text is no file beside the email, and nobody hears of the logo
    expect(attachments.map((a) => a.name)).toEqual([`Till ${ending} - terms.txt`])
    expect(message.readingReport).toEqual([{ code: 'pictures', count: 2, places: ['picture 1 under "The till stops"', 'picture 2 under "The till stops"'] }])

    const all = KnowledgePictures.parse((await w.call(P.editor, 'GET', pictures(email))).body).pictures
    expect(all.map((p) => [p.number, p.viewable, p.description])).toEqual([[1, true, null], [2, true, null]])
    for (const [i, bytes] of [SHOT, LINE].entries()) {
      const seen = await w.fetch(`${BASE}${pictures(email)}/${all[i]!.key}`, { headers: { cookie: P.viewer.cookie } })
      expect([seen.status, seen.headers.get('content-type'), sha(new Uint8Array(await seen.arrayBuffer()))]).toEqual([200, 'image/png', sha(bytes)])
    }
    expect((await w.call(P.outsider, 'GET', `${pictures(email)}/${all[0]!.key}`)).status).toBe(404)
    expect((await w.call(P.editor, 'GET', `${pictures(email)}/${sha(LOGO).slice(0, 32)}`)).status).toBe(404)

    const words = `A grey window with the word Periwinkle${ending}`
    expect((await w.call(P.editor, 'PUT', `${pictures(email)}/${all[0]!.key}`, { text: words })).status).toBe(200)
    await run(PICTURES_JOB, describePictures)
    expect(await found(`Periwinkle${ending}`)).toEqual([`Till ${ending}.${type === MSG ? 'msg' : 'eml'}`])
    expect(await textOf(email)).toMatch(new RegExp(`grey window\\.\\s+\\[Picture 1, described by a person: ${words}\\]\\s+The log has only this line:\\s+\\[Picture 2: not read\\]`))

    // the next version of the email holds the same picture, and its words stay with it
    expect(await upload(`Till ${ending}.${type === MSG ? 'msg' : 'eml'}`, make(problem('The till shows a grey window again.')), type)).toBe(email)
    await work()
    expect(await textOf(email)).toContain(`window again.`)
    expect(await found(`Periwinkle${ending}`)).toEqual([`Till ${ending}.${type === MSG ? 'msg' : 'eml'}`])
  })
})

describe('an email that Outlook has saved, with things pasted into its rich text', () => {
  test('the table stays one, the sheet and the file become files beside it, and the screenshot can be looked at', async () => {
    const email = await upload('Outlook.msg', msgFile(pricesFromOutlook()), MSG)
    expect(await work()).toEqual([{ ...run0, added: 2 }])
    const { file: message, attachments } = await detail(email)
    expect(attachments.map((a) => a.name).sort()).toEqual(['Outlook - Worksheet.xlsx', 'Outlook - rules.txt'])
    expect(message.readingReport).toEqual([{ code: 'struck_text', count: 1, places: [] }, { code: 'pictures', count: 1, places: ['picture 1 under "Prices"'] }])
    const text = ((await w.t.admin`select text from knowledge_chunks where file_id = ${email} order by ordinal`) as Array<{ text: string }>).map((r) => unbreakTags(r.text)).join('\n')
    expect(text).toContain('| Kestrel lamp | ~~1.200~~ (removed) 980 € |')
    expect(text).toMatch(/The sum is in \[File: Worksheet\.xlsx, attached\] and the rules in \[File: rules\.txt, attached\] \./)
    expect(text).toMatch(/This comes up: \[Picture 1: not read\]/)
    expect(text).toContain('[Order here](https://acme.test/order)')
    expect(await found('Falcon sum')).toEqual(['Outlook - Worksheet.xlsx'])
    expect(await found('ochre rules')).toEqual(['Outlook - rules.txt'])
    const [picture] = KnowledgePictures.parse((await w.call(P.editor, 'GET', `${file(email)}/pictures`)).body).pictures
    const seen = await w.fetch(`${BASE}${file(email)}/pictures/${picture!.key}`, { headers: { cookie: P.viewer.cookie } })
    expect([seen.status, seen.headers.get('content-type'), imageInfo(new Uint8Array(await seen.arrayBuffer()))]).toEqual([200, 'image/png', { contentType: 'image/png', width: 900, height: 420 }])
  })
})

describe('what does not fit', () => {
  test('a name that another file has gets a number; a file of that name is not touched', async () => {
    const own = await upload('Plan - notes.txt', new TextEncoder().encode('My own notes.'), 'text/plain')
    const email = await upload('Plan.eml', emlFile({ subject: 'Plan', text: 'The plan.', attachments: [{ name: 'notes.txt', bytes: 'Attached notes.' }] }), EML)
    expect(await work()).toEqual([{ ...run0, added: 1 }])
    expect((await detail(email)).attachments.map((a) => a.name)).toEqual(['Plan - notes (2).txt'])
    expect((await detail(own)).versions).toHaveLength(1)
  })

  test('emails inside emails are read three levels down, and the last one names what stayed out', async () => {
    const inside = (level: number): MadeMessage => ({
      subject: `Level ${level}`,
      text: `The text of level ${level}.`,
      attachments: level === 5 ? [] : [{ name: `level ${level + 1}.eml`, type: EML, bytes: emlFile(inside(level + 1)) }],
    })
    const email = await upload('Deep.eml', emlFile(inside(1)), EML)
    expect(await work()).toEqual([{ ...run0, added: 1 }, { ...run0, added: 1 }, { ...run0, added: 1 }, { ...run0, leftOut: 1 }])
    let at = email
    const names: string[] = []
    for (let next = await detail(at); ; next = await detail(at)) {
      names.push(next.file.name)
      if (next.attachments.length === 0) {
        expect(next.file.readingReport).toEqual([{ code: 'attachments_left_out', count: 1, places: ['level 5.eml'] }])
        break
      }
      at = next.attachments[0]!.id
    }
    expect(names).toEqual(['Deep.eml', 'Deep - level 2.eml', 'Deep - level 2 - level 3.eml', 'Deep - level 2 - level 3 - level 4.eml'])
  })

  test('without room in the project the files stay out and the email says so, also after it was read again', async () => {
    const [{ n }] = (await w.t.admin`select count(*)::int as n from knowledge_files where project_id = ${project} and status <> 'deleted'`) as [{ n: number }]
    const email = await upload('Full.eml', emlFile({ subject: 'Full', text: 'A full house.', attachments: [{ name: 'one.txt', bytes: 'one' }, { name: 'two.txt', bytes: 'two' }, { name: 'x.exe', bytes: 'MZ' }] }), EML)
    const limits: string[] = []
    // room for the email and one file more
    expect(await work({ config: { ...w.deps.config.knowledge, projectMaxFiles: n + 2 }, onLimit: (limit) => limits.push(limit) })).toEqual([{ ...run0, added: 1, leftOut: 1 }])
    const left = [{ code: 'attachments_left_out', count: 2, places: ['x.exe', 'two.txt'] }]
    expect((await detail(email)).file.readingReport).toEqual(left as never)
    expect(limits).toEqual(['knowledge_project_files'])
    // no object stays behind for the file that had no room
    expect((await w.t.admin`select count(*)::int as n from objects where org_id = ${A} and state = 'uploading'`)[0]).toEqual({ n: 0 })

    await w.t.admin`update knowledge_versions set converter_version = 1 where file_id = ${email}`
    const again = createReconvertHandler(() => ({ objects: w.deps.objects, extractor, config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 }, enabled: () => true, auditSink: w.deps.auditSink }), places)
    expect(await again({}, jobCtx())).toMatchObject({ converted: 1 })
    expect((await detail(email)).file.readingReport).toEqual(left as never)
  })
})

describe('a PDF with attached files', () => {
  const tender = (...more: FileToAttach[]) =>
    filledPdf([{ words: [[72, 760, 'Tender for a footbridge over the river at the old mill']], things: [pinned({ name: 'prices.csv', content: 'Item;Price\nCrimson paint;400\n' }, [300, 755, 314, 773])] }], [{ name: 'terms.txt', content: 'Nobody works on a turquoise Sunday.' }, ...more])
  const again = createReconvertHandler(() => ({ objects: w.deps.objects, extractor, config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 }, enabled: () => true, auditSink: w.deps.auditSink }), places)
  const reading = async (id: string) => (await detail(id)).file.readingReport
  let id = ''

  test('becomes a file for each, also of a PDF in it, and says which ones it has', async () => {
    const offer = filledPdf([{ words: [[72, 760, 'The offer for the railing, with all that belongs to it']] }], [{ name: 'deep.txt', content: 'The magenta railing.' }])
    id = await upload('Tender.pdf', tender({ name: 'plan.dwg', content: 'AC1032' }, { name: 'offer.pdf', content: offer }, { name: 'empty.csv', content: '' }), PDF)
    expect(await work()).toEqual([{ ...run0, added: 3, leftOut: 1 }, { ...run0, added: 1 }])
    const { file: of, attachments } = await detail(id)
    expect([of.status, of.attachedFiles, of.attachedTo]).toEqual(['ready', 3, null])
    expect(attachments.map(({ name }) => name).toSorted()).toEqual(['Tender - offer.pdf', 'Tender - prices.csv', 'Tender - terms.txt'])
    expect(of.readingReport).toEqual([
      { code: 'files_attached', count: 4, places: ['terms.txt', 'offer.pdf', 'empty.csv', 'prices.csv'] }, { code: 'attachments_left_out', count: 2, places: ['plan.dwg', 'empty.csv'] },
    ])
    expect([await found('turquoise Sunday'), await found('Crimson paint'), await found('magenta railing')]).toEqual([['Tender - terms.txt'], ['Tender - prices.csv'], ['Tender - offer - deep.txt']])
    expect(KnowledgeFileRef.parse((await detail(attachments[0]!.id)).file.attachedTo)).toEqual({ id, name: 'Tender.pdf' })
  })

  test('a new version changes the file that changed, and the job again adds nothing', async () => {
    await upload('Tender.pdf', tender({ name: 'terms of use.txt', content: 'A new one.' }), PDF)
    expect(await work()).toEqual([{ ...run0, same: 2, added: 1 }])
    expect(await attach()({ fileId: id, version: 2 }, jobCtx())).toEqual({ ...run0, same: 3 })
  })

  test('most PDFs have none, and no job asks for them', async () => {
    const plain = await upload('Plain.pdf', pdf, PDF)
    expect(await work()).toEqual([])
    expect(await reading(plain)).toEqual([])
  })

  test('when they cannot be taken out, they are named as missing', async () => {
    const other = await upload('Broken.pdf', tender(), PDF)
    const broken = { ...extractor, attachments: async () => Promise.reject(new ExtractError('too_large')) }
    expect(await work({ extractor: broken })).toEqual(['skipped'])
    expect(await reading(other)).toEqual([{ code: 'files_attached', count: 2, places: ['terms.txt', 'prices.csv'] }, { code: 'attachments_left_out', count: 2, places: ['terms.txt', 'prices.csv'] }])
  })

  test('one that was read before anybody knew of them gets them with its next reading, and a deleted one does not come back', async () => {
    const old = await upload('Old.pdf', tender(), PDF)
    await run(INGEST_JOB, ingest)
    await w.t.admin`update jobs set status = 'done' where kind = ${ATTACHMENTS_JOB} and status = 'queued'`
    const before = async (report: string) => void (await w.t.admin`update knowledge_versions set converter_version = 25, reading_report = ${report}::text::jsonb where file_id = ${old}`)
    await before('[]')
    expect(await again({}, jobCtx())).toMatchObject({ converted: 1 })
    expect(await work()).toEqual([{ ...run0, added: 2 }])
    const [first] = (await detail(old)).attachments
    expect((await w.call(P.editor, 'DELETE', file(first!.id))).status).toBe(204)
    await before(JSON.stringify(await reading(old)))
    expect(await again({}, jobCtx())).toMatchObject({ converted: 1 })
    expect(await work()).toEqual([])
    expect((await detail(old)).attachments).toHaveLength(1)
  })
})

test('an email that a connected source brought: its files are nobody\'s, and go with the source', async () => {
  const email = await upload('Synced.eml', emlFile({ subject: 'Synced', text: 'From the source.', attachments: [{ name: 'inner.eml', type: EML, bytes: emlFile({ subject: 'Inner', text: 'Inside.', attachments: [{ name: 'deep.txt', bytes: 'The amber depth.' }] }) }] }), EML)
  const source = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name, state, readers_rule) values (${source}, ${A}, ${project}, 'sharepoint', 'Contracts', 'active', 'everyone')`
  await w.t.admin`update knowledge_files set source_id = ${source}, external_id = 'mail-1', source_state = 'current', created_by = null where id = ${email}`
  await w.t.admin`update knowledge_versions set uploaded_by = null where file_id = ${email}`
  expect(await work()).toEqual([{ ...run0, added: 1 }, { ...run0, added: 1 }])
  const [inner] = (await detail(email)).attachments
  expect((await detail(inner!.id)).file).toMatchObject({ createdBy: null, source: null, attachedTo: { id: email, name: 'Synced.eml' } })
  expect(await found('amber depth')).toEqual(['Synced - inner - deep.txt'])

  await w.t.admin`update knowledge_sources set state = 'removing' where id = ${source}`
  expect(await createSourceRemovalHandler()({ sourceId: source, step: 1 }, jobCtx())).toEqual({ files: 3, done: true })
  expect(await found('amber depth')).toEqual([])
  expect((await w.t.admin`select name from knowledge_files where name like 'Synced%' and status <> 'deleted'`)).toHaveLength(0)
})

test('SRC-6: what is attached to an email has the readers of the email, from the start and when they change', async () => {
  const email = await upload('Board.eml', emlFile({ subject: 'Board', text: 'For the board.', attachments: [{ name: 'inner.eml', type: EML, bytes: emlFile({ subject: 'Inner', text: 'Inside.', attachments: [{ name: 'deep.txt', bytes: 'The copper ceiling.' }] }) }] }), EML)
  const source = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name, state, readers_rule) values (${source}, ${A}, ${project}, 'sharepoint', 'Board', 'active', 'source')`
  await w.t.admin`update knowledge_files set source_id = ${source}, external_id = 'mail-2', source_state = 'current', created_by = null where id = ${email}`
  const readBy = (...people: Person[]) =>
    w.t.db.withOrg(A, async (tx) => {
      const ids = await storePrincipals(tx, source, people.map((p) => ({ kind: 'person' as const, externalId: p.userId, address: p.email, signIn: null })))
      await setFileAccess(tx, [email], people.length > 0 ? await readerList(tx, source, [[...ids.values()]]) : { state: 'unknown', reason: NOT_READ_YET })
    })
  const foundBy = async (who: Person) => ((await w.call(who, 'GET', `${files()}/search?q=copper%20ceiling`)).body.hits as Array<{ name: string }>).map((h) => h.name)
  await readBy(P.editor)
  expect(await work()).toEqual([{ ...run0, added: 1 }, { ...run0, added: 1 }])
  expect([await foundBy(P.editor), await foundBy(P.viewer), await foundBy(P.owner)]).toEqual([['Board - inner - deep.txt'], [], []])
  await readBy(P.viewer)
  expect([await foundBy(P.editor), await foundBy(P.viewer)]).toEqual([[], ['Board - inner - deep.txt']])
  await readBy()
  expect([await foundBy(P.editor), await foundBy(P.viewer), await foundBy(P.owner)]).toEqual([[], [], []])
})

describe('where they cannot be read', () => {
  const one = (name: string, contentType: string) => ({ files: [{ name, contentType, sizeBytes: 10, sha256: 'a'.repeat(64) }] })
  const refused = [415, 'unsupported_media_type', { reason: 'cannot_read_here', file: 0 }]

  test('the kill switch: emails and old Office files answer 415, others are taken, and the job adds nothing', async () => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_old_files', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags } })
    for (const [name, type] of [['a.msg', MSG], ['a.eml', EML], ['a.doc', DOC], ['a.odt', 'application/vnd.oasis.opendocument.text']] as const) {
      const res = await off.call(P.editor, 'POST', files(), one(name, type))
      expect([res.status, res.body.error?.code, res.body.error?.details]).toEqual(refused as never)
    }
    expect((await off.call(P.editor, 'POST', files(), one('a.pdf', 'application/pdf'))).status).toBe(201)
    await flags.stop()
    const email = await upload('Late.eml', emlFile({ subject: 'Late', text: 'The indigo deadline.', attachments: [{ name: 'a.txt', bytes: 'a' }] }), EML)
    expect(await work({ refuses: async (_, type) => type === EML })).toEqual(['skipped'])
    expect((await detail(email)).file).toMatchObject({ status: 'ready', attachedFiles: 0 })
    expect(await found('indigo deadline')).toEqual(['Late.eml'])
  })

  test('without LibreOffice an old Office file answers 415 and an email is taken', async () => {
    const without = w.app({ deps: { knowledgeExtractor: { ...extractor, reads: async (type) => type !== DOC } } })
    const res = await without.call(P.editor, 'POST', files(), one('b.doc', DOC))
    expect([res.status, res.body.error?.code, res.body.error?.details]).toEqual(refused as never)
    expect((await without.call(P.editor, 'POST', files(), one('b.eml', EML))).status).toBe(201)
  })

  test.skipIf(!Bun.which('soffice'))('with it, a .doc and an .xls file are uploaded, converted and found', async () => {
    const doc = await upload('terms.doc', new Uint8Array(readFileSync(join(OLD_OFFICE, 'terms.doc'))), DOC)
    const xls = await upload('rates.xls', new Uint8Array(readFileSync(join(OLD_OFFICE, 'rates.xls'))), 'application/vnd.ms-excel')
    await work()
    expect((await detail(doc)).file).toMatchObject({ status: 'ready', contentType: DOC, readingReport: [{ code: 'struck_text' }, { code: 'open_changes' }] })
    expect(await found('Rücksendungen Zürich')).toEqual(['terms.doc'])
    expect((await detail(xls)).file.readingReport.map((n) => n.code)).toEqual(['hidden_sheets', 'hidden_cells'])
  })
})
