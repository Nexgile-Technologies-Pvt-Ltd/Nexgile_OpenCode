/**
 * Emails to a project's address for feedback (BTN-3, #1928) against PostgreSQL, through the routes:
 *
 * - A Viewer forwards a customer's email with a screenshot: one message in the inbox, the Viewer's own, with the customer's words.
 * - What creates nothing: another sender, a forged one, somebody of another organisation or without the project, an address that
 *   was replaced or taken away, the 51st email of a day, one that says nothing, the switch, an archived project, an organisation
 *   that is suspended or deleted, too many in a minute. The metric says each time why.
 * - The address: who sees it and who changes it; that it is never the one for Knowledge, and an email to both comes to both.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FEEDBACK_ATTACHMENT_LIMITS, FeedbackAnswer, FeedbackMailAddressResult, KNOWLEDGE_MAIL_LIMITS, type FeedbackItem } from '@nexgile/platform-client'
import { emlFile, type MadeMessage } from '@nexgile/file-readers/testing/message-file'
import { signedPackage, winmailFile } from '@nexgile/file-readers/testing/packed-email'
import { madeUpPhoto, seenOf, SECRET as PHOTO_SECRET } from '@nexgile/shared/utils/photo-testing'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { ExtractUnavailable } from '../../../knowledge/extractor.ts'
import { goodResults, mailFile, resultsField } from '../../../knowledge/mail/__tests__/mail-file.ts'
import { ObjectStoreUnavailableError } from '../../../modules/storage/object-store.ts'
import { jpeg, png } from '../../../specs/__tests__/attachment-fixtures.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../../specs/store.ts'

setDefaultTimeout(60_000)

const DOMAIN = 'in.nexgile.test'
const SECRET = 'm'.repeat(40)
const TAKEN = { status: 202, taken: true }
const REFUSED = { status: 202, taken: false }

let w: OrgsWorld
let app: WorldApp
let A = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'stranger' | 'outsider', Person>
let project = ''
let address = ''
let count = 0
let n = 0

const appWith = async (on = true, o: Parameters<OrgsWorld['app']>[0] = {}): Promise<WorldApp> => {
  const service = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_mail', { enabled: on, percent: 100 }]])), logger: w.deps.logger })
  await service.refresh()
  return w.app({ ...o, deps: { ...o?.deps, flags: service } })
}

async function newProject(): Promise<string> {
  const key = `FM${String.fromCharCode(65 + count++)}`
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const made = await createProject(tx, sctx, actor, { name: `Mail ${key}`, key, description: 'BTN-3', visibility: 'private' })
      await putMember(tx, sctx, actor, made.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, made.id, P.viewer.userId, 'viewer')
      return made.id
    },
    { userId: P.owner.userId },
  )
}
const place = (id = project) => `/api/v1/orgs/${A}/spec-projects/${id}/feedback-mail-address`
const get = async (who: Person, on = app) => {
  const res = await on.call(who, 'GET', place())
  return res.status === 200 ? FeedbackMailAddressResult.parse(res.body) : { status: res.status }
}
const make = (who: Person, body: object = {}, id = project) => app.call(who, 'PUT', place(id), body)

beforeAll(async () => {
  w = await orgsWorld({ config: { inboundMail: { domain: DOMAIN, secrets: [SECRET] } } })
  const c = await twoOrgs(w, 'fbmail')
  A = c.orgA.id
  // an Admin of the organisation without a role on the project has one anyway; a member has not
  Object.assign(P, { owner: c.members.A.owner, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  P.stranger = await w.signIn('stranger-fbmail@a.test')
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${P.stranger.userId}, 'viewer') on conflict do nothing`
  for (const row of (await w.t.admin`select id, primary_email as email from users`) as Array<{ id: string; email: string }>) for (const who of Object.values(P)) if (who.userId === row.id) who.email = row.email
  app = await appWith()
}, 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(async () => {
  w.clock.now += 61_000
  project = await newProject()
  address = (await make(P.editor)).body.mail.address
})

interface Sent {
  to?: string
  secret?: string | null
  fields?: readonly string[]
  id?: string
  on?: WorldApp
}
/** Hands in an email as the mail service does. Everything about it is in order unless `opts` says otherwise. */
async function hand(from: string, message: Partial<MadeMessage> = {}, { to = address, secret = SECRET, fields, id = `<${++n}@mail.test>`, on = app }: Sent = {}): Promise<{ status: number; taken?: boolean }> {
  const raw = mailFile({ subject: `Fwd: Mail ${n}`, from: ['Somebody', from], to: [['Feedback', to]], date: '2026-12-21T09:30:00Z', text: `Text ${n}.`, ...message }, [...(fields ?? [goodResults(from.split('@')[1]!)]), `Message-ID: ${id}`])
  const res = await on.fetch(new URL('/api/v1/webhooks/mail', BASE).href, {
    method: 'POST',
    headers: { 'content-type': 'message/rfc822', 'content-length': String(raw.byteLength), 'x-nexgile-mail-to': encodeURIComponent(to), ...(secret === null ? {} : { 'x-nexgile-mail-secret': secret }) },
    body: raw,
  })
  const body = (await res.json()) as { taken?: boolean }
  return { status: res.status, ...(body.taken === undefined ? {} : { taken: body.taken }) }
}
const list = async (id = project): Promise<Array<{ id: string }>> => (await w.t.admin`select id from feedback_items where project_id = ${id} order by number`) as Array<{ id: string }>
const read = async (id: string, who = P.viewer): Promise<FeedbackItem> => FeedbackAnswer.parse((await app.call(who, 'GET', `/api/v1/orgs/${A}/feedback/${id}`)).body).item

describe('a forwarded email', () => {
  test("becomes one message: the customer's words, the member who forwarded it, and its picture", async () => {
    const shot = png(1280, 800)
    expect(
      await hand(P.viewer.email, {
        subject: 'Fwd: Basket is empty',
        text: 'Third one this week.\r\n\r\n---------- Forwarded message ---------\r\nFrom: Ann Shopper <ann@shop.test>\r\nDate: Mon, 21 Dec 2026 at 10:12\r\nSubject: Basket is empty\r\nTo: <help@nordwind.test>\r\n\r\nMy basket is empty after I sign in. Write to me: ann@shop.test',
        attachments: [
          { name: 'basket.png', type: 'image/png', bytes: shot },
          { name: 'logo.png', type: 'image/png', bytes: png(180, 40), inline: 'logo@sig' },
          { name: 'pasted.jpg', type: 'image/jpeg', bytes: jpeg(800, 600), inline: 'shot@body' },
          { name: 'prices.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: 'PK' },
        ],
      }),
    ).toEqual(TAKEN)
    const [row, ...more] = await list()
    expect(more).toEqual([])
    const item = await read(row!.id)
    expect(item).toMatchObject({
      title: 'Basket is empty',
      body: 'Third one this week.\n\nMy basket is empty after I sign in. Write to me: …@shop.test',
      source: 'email',
      status: 'new',
      submitter: { kind: 'member', userId: P.viewer.userId },
      metadata: { filesLeftOut: 1 },
      application: null,
      alarm: null,
    })
    expect(item.attachments.map((a) => [a.name, a.contentType, a.status, a.width, a.createdBy])).toEqual([
      ['basket.png', 'image/png', 'ready', 1280, P.viewer.userId],
      ['pasted.jpg', 'image/jpeg', 'ready', 800, P.viewer.userId],
    ])
    expect(item.attachments[0]!.sizeBytes).toBe(shot.byteLength)
    // the audit log says that it came, and not a word of it
    const rows = [...(await auditRows(w.t.admin, A, 'feedback.item_created')), ...(await auditRows(w.t.admin, A, 'feedback.attachment_added'))].filter((r) => r.details.project_id === project)
    expect(rows.map((r) => [r.action, r.actor_id, r.details.source])).toEqual([
      ['feedback.item_created', P.viewer.userId, 'email'],
      ['feedback.attachment_added', P.viewer.userId, undefined],
      ['feedback.attachment_added', P.viewer.userId, undefined],
    ])
    expect(JSON.stringify(rows)).not.toContain('asket')
    // it is found by its source
    expect((await app.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/feedback?source=email`)).body.items.length).toBe(1)
    expect((await app.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/feedback?source=member`)).body.items.length).toBe(0)
  })

  test('one that has only a page is read from the page', async () => {
    expect(await hand(P.editor.email, { subject: 'Basket', text: undefined, html: '<div>My <b>basket</b> is empty.</div><script>alert(1)</script><p>Really.</p>' })).toEqual(TAKEN)
    const { body } = await read((await list())[0]!.id)
    expect(body).toContain('basket')
    expect(body).toContain('Really.')
    expect(body).not.toContain('alert')
  })

  test('one that a mail program has signed, or packed into winmail.dat, comes with its words and its picture', async () => {
    const whole = new TextDecoder('latin1').decode(emlFile({ text: 'My basket is empty.', attachments: [{ name: 'basket.png', type: 'image/png', bytes: png(1280, 800) }] }))
    const signed = signedPackage(new Uint8Array(Buffer.from(whole.slice(whole.indexOf('Content-Type: ')), 'latin1')))
    expect(await hand(P.editor.email, { text: undefined, attachments: [{ name: 'smime.p7m', type: 'application/pkcs7-mime', bytes: signed }] })).toEqual(TAKEN)
    const winmail = winmailFile({ files: [{ title: 'basket.png', bytes: png(1280, 800) }] })
    expect(await hand(P.editor.email, { text: 'My basket is empty.', attachments: [{ name: 'winmail.dat', type: 'application/ms-tnef', bytes: winmail }] })).toEqual(TAKEN)
    for (const { id } of await list()) {
      const item = await read(id)
      expect(item).toMatchObject({ body: 'My basket is empty.', metadata: {} })
      expect(item.attachments.map((a) => [a.name, a.contentType, a.status])).toEqual([['basket.png', 'image/png', 'ready']])
    }
  })

  test('the same one twice, also at the same moment, is one message; one to Knowledge has no part in it', async () => {
    const same = { id: '<same@mail.test>' }
    expect(await Promise.all([1, 2, 3].map(() => hand(P.editor.email, { subject: 'Once' }, same)))).toEqual([TAKEN, TAKEN, TAKEN])
    expect(await hand(P.editor.email, { subject: 'Once' }, same)).toEqual(TAKEN)
    expect((await list()).length).toBe(1)
    const knowledge = (await app.call(P.editor, 'PUT', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge-mail-address`, {})).body.mail.address as string
    expect(knowledge).not.toContain('-feedback-')
    expect(await hand(P.editor.email, { subject: 'Once' }, { ...same, to: knowledge })).toEqual(TAKEN)
    expect((await list()).length).toBe(1)
    expect(((await app.call(P.editor, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge`)).body.items as Array<{ name: string }>).map((f) => f.name)).toContain('Once.eml')
  })

  test('at most five files; one that is too large, broken or of another kind is left out and counted, and the words stay', async () => {
    const files = Array.from({ length: 6 }, (_, i) => ({ name: `shot-${i + 1}.png`, type: 'image/png', bytes: png(400, 300) }))
    expect(await hand(P.editor.email, { attachments: [{ name: 'evil.png', type: 'image/png', bytes: '<svg onload=alert(1)>' }, { name: 'big.txt', type: 'text/plain', bytes: 'x'.repeat(FEEDBACK_ATTACHMENT_LIMITS.maxBytes + 1) }, ...files, { name: 'photo.JPG', bytes: jpeg(500, 500) }] })).toEqual(TAKEN)
    const item = await read((await list())[0]!.id)
    expect(item.attachments.map((a) => a.name)).toEqual(['shot-1.png', 'shot-2.png', 'shot-3.png', 'shot-4.png', 'shot-5.png'])
    expect(item.metadata).toEqual({ filesLeftOut: 4 })
  })

  test('the photos of a telephone: HEIC and what is too large as it came become JPEG files, all stand upright, and nobody reads where they were taken', async () => {
    const heic = await madeUpPicture('photo.heic').bytes()
    const taken = await madeUpPhoto({ width: 300, height: 400, turn: 6, tells: true })
    const large = await madeUpPhoto({ width: 1500, height: 2000, turn: 6, tells: true, bytes: FEEDBACK_ATTACHMENT_LIMITS.maxBytes + 1 })
    expect(Buffer.from(taken).toString('latin1')).toContain(PHOTO_SECRET)
    const attachments = [
      { name: 'IMG_0001.HEIC', type: 'image/heic', bytes: heic },
      // a mail program on a telephone puts it into the text
      { name: 'IMG_0002.heic', type: 'application/octet-stream', bytes: heic, inline: 'photo@body' },
      { name: 'IMG_0003.jpg', type: 'image/jpeg', bytes: taken },
      { name: 'IMG_0004.jpg', type: 'image/jpeg', bytes: large },
      { name: 'broken.HEIC', type: 'image/heic', bytes: heic.subarray(0, 900) },
    ]
    const on = await appWith(true, { deps: { objects: w.deps.objects } })
    expect(await hand(P.editor.email, { attachments }, { on })).toEqual(TAKEN)
    const item = await read((await list())[0]!.id)
    expect(item.metadata).toEqual({ filesLeftOut: 1 })
    expect(item.attachments.map((a) => [a.name, a.contentType, a.status, a.width, a.height])).toEqual([
      ['IMG_0001.jpg', 'image/jpeg', 'ready', 1654, 2339],
      ['IMG_0002.jpg', 'image/jpeg', 'ready', 1654, 2339],
      // it still says by itself by how much to turn it, as the sensor saw it
      ['IMG_0003.jpg', 'image/jpeg', 'ready', 400, 300],
      ['IMG_0004.jpg', 'image/jpeg', 'ready', 1500, 2000],
    ])
    const stored = (await w.t.admin`select a.name, a.object_id as "objectId" from feedback_attachments a where a.item_id = ${item.id} order by a.name`) as Array<{ name: string; objectId: string }>
    for (const { name, objectId } of stored.slice(2)) {
      const bytes = new Uint8Array(await new Response(await w.deps.objects.read(A, objectId)).arrayBuffer())
      expect([name, Buffer.from(bytes).toString('latin1').includes(PHOTO_SECRET)]).toEqual([name, false])
      expect([name, (await seenOf(bytes)).red]).toEqual([name, 'above left'])
    }
  })

  test('while nobody can open a HEIC photo, the words and the other files are kept, and it is counted as left out', async () => {
    const away = { picture: () => Promise.reject(new ExtractUnavailable('the extract service did not answer')) } as unknown as typeof w.deps.knowledgeExtractor
    const on = await appWith(true, { deps: { knowledgeExtractor: away } })
    const attachments = [{ name: 'IMG_0001.HEIC', type: 'image/heic', bytes: await madeUpPicture('photo.heic').bytes() }, { name: 'a.png', type: 'image/png', bytes: png(400, 300) }]
    expect(await hand(P.editor.email, { attachments }, { on })).toEqual(TAKEN)
    const item = await read((await list())[0]!.id)
    expect([item.metadata, item.attachments.map((a) => a.name)]).toEqual([{ filesLeftOut: 1 }, ['a.png']])
  })

  test('a file that says only that it is one is known by its ending, and nobody\'s address stands in a name', async () => {
    const plain = 'application/octet-stream'
    expect(await hand(P.editor.email, { attachments: [{ name: 'basket of ann@shop.test.png', type: plain, bytes: png(400, 300) }, { name: 'basket.exe', type: plain, bytes: png(400, 300) }] })).toEqual(TAKEN)
    const item = await read((await list())[0]!.id)
    expect(item.attachments.map((a) => [a.name, a.contentType])).toEqual([['basket of …@shop.test.png', 'image/png']])
    expect(item.metadata).toEqual({ filesLeftOut: 1 })
  })

  test('while the storage does not answer, the words are kept and the files are counted as left out', async () => {
    const down = { ...w.deps.objects, putFromServer: async () => { throw new ObjectStoreUnavailableError('putFromServer', 'objects', 'timeout') } } as unknown as typeof w.deps.objects
    const service = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_mail', { enabled: true, percent: 100 }]])), logger: w.deps.logger })
    await service.refresh()
    const on = await w.app({ deps: { flags: service, objects: down } })
    expect(await hand(P.editor.email, { attachments: [{ name: 'a.png', type: 'image/png', bytes: png(400, 300) }] }, { on })).toEqual(TAKEN)
    const item = await read((await list())[0]!.id)
    expect([item.metadata, item.attachments]).toEqual([{ filesLeftOut: 1 }, []])
  })
})

describe('an email that leaves nothing', () => {
  /** Why it was not taken, as the metric counts it. */
  async function why(handed: () => Promise<unknown>): Promise<string[]> {
    const reasons = ['unknown_address', 'switched_off', 'busy', 'not_a_member', 'may_not_add', 'over_day', 'no_words', 'known', 'stored']
    const count = () => reasons.map((result) => app.deps.metrics.knowledgeMails.get({ result }))
    const before = count()
    await handed()
    return count().flatMap((now, i) => (now > before[i]! ? [reasons[i]!] : []))
  }

  test('from somebody who is no member, from another organisation, without the project, or forged', async () => {
    expect(await hand('ann@shop.test')).toEqual(REFUSED)
    expect(await hand(P.outsider.email)).toEqual(REFUSED)
    expect(await hand(P.stranger.email)).toEqual(REFUSED)
    expect(await why(() => hand('ann@shop.test'))).toEqual(['not_a_member'])
    expect(await why(() => hand(P.stranger.email))).toEqual(['may_not_add'])
    const domain = P.editor.email.split('@')[1]!
    expect(await hand(P.editor.email, {}, { fields: [resultsField({ spf: ['fail', domain], dkim: [['fail', domain]], dmarc: ['fail', domain] })] })).toEqual(REFUSED)
    expect(await hand(P.editor.email, {}, { fields: [] })).toEqual(REFUSED)
    expect(await hand(P.editor.email, {}, { fields: [goodResults(domain), 'Auto-Submitted: auto-replied'] })).toEqual(REFUSED)
    expect(await list()).toEqual([])
  })

  test('without the secret of the mail service (401)', async () => {
    expect((await hand(P.editor.email, {}, { secret: null })).status).toBe(401)
    expect((await hand(P.editor.email, {}, { secret: 'x'.repeat(40) })).status).toBe(401)
    expect(await list()).toEqual([])
  })

  test('to an address there is not, another domain, one that was replaced or taken away, or of a project that is archived', async () => {
    const [local] = address.split('@')
    for (const to of [`${local}x@${DOMAIN}`, `${local}@other.test`, `fma-feedback-${'x'.repeat(12)}@${DOMAIN}`, `${local}`]) expect(await hand(P.editor.email, {}, { to })).toEqual(REFUSED)
    expect(await hand(P.editor.email, {}, { to: address.toUpperCase() })).toEqual(TAKEN)
    const next = (await make(P.editor, { replace: address })).body.mail.address as string
    expect(next).not.toBe(address)
    expect(await hand(P.editor.email)).toEqual(REFUSED)
    expect(await hand(P.editor.email, {}, { to: next })).toEqual(TAKEN)
    expect((await app.call(P.editor, 'DELETE', place())).body).toEqual({ available: true, mail: null })
    expect(await hand(P.editor.email, {}, { to: next })).toEqual(REFUSED)
    expect((await list()).length).toBe(2)
    const third = (await make(P.editor)).body.mail.address as string
    await w.t.admin`update spec_projects set archived_at = now() where id = ${project}`
    expect(await hand(P.editor.email, {}, { to: third })).toEqual(REFUSED)
    expect(await why(() => hand(P.editor.email, {}, { to: third }))).toEqual(['unknown_address'])
  })

  test('to an organisation that is suspended or deleted, and too many in one minute, which the mail server sends again', async () => {
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'a test', suspended_by = 'test' where id = ${A}`
    expect(await why(() => hand(P.editor.email))).toEqual(['unknown_address'])
    await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null, deleted_at = now() where id = ${A}`
    expect(await why(() => hand(P.editor.email))).toEqual(['unknown_address'])
    await w.t.admin`update organizations set deleted_at = null where id = ${A}`
    expect(await list()).toEqual([])

    w.clock.now += 61_000
    for (let i = 0; i < KNOWLEDGE_MAIL_LIMITS.perOrgMinute; i++) await app.deps.rateLimitStore.hit(`webhooks.mail:${A}`, KNOWLEDGE_MAIL_LIMITS.perOrgMinute, 60)
    expect(await why(async () => expect(await hand(P.editor.email, {}, { id: '<later@mail.test>' })).toMatchObject({ taken: false }))).toEqual(['busy'])
    w.clock.now += 61_000
    expect(await hand(P.editor.email, {}, { id: '<later@mail.test>' })).toEqual(TAKEN)
    expect((await list()).length).toBe(1)
  })

  test('that says nothing, and the 51st of a day', async () => {
    expect(await hand(P.editor.email, { subject: 'Fwd:', text: ' \n ' })).toEqual(REFUSED)
    await w.t.admin`
      insert into knowledge_mails (org_id, project_id, message_digest, user_id, received_at)
      select ${A}, ${project}, sha256(i::text::bytea), ${P.owner.userId}, ${new Date(w.clock.now - 60_000)} from generate_series(1, ${KNOWLEDGE_MAIL_LIMITS.perPersonDay}) i`
    expect(await hand(P.owner.email)).toEqual(REFUSED)
    expect(await hand(P.editor.email)).toEqual(TAKEN)
    w.clock.now += 24 * 3_600_000
    expect(await hand(P.owner.email)).toEqual(TAKEN)
    expect((await list()).length).toBe(2)
  })

  test('while the switch is off: the address is not shown and nothing is taken, and on again it is the same address', async () => {
    const off = await appWith(false)
    expect(await hand(P.editor.email, {}, { on: off })).toEqual(REFUSED)
    const who = await w.signIn(P.editor.email)
    expect(await get(who, off)).toEqual({ available: false, mail: null })
    expect((await off.call(who, 'PUT', place(), {})).body.error.code).toBe('feature_disabled')
    expect(await get(who)).toMatchObject({ available: true, mail: { address } })
  })
})

describe('the address', () => {
  test('is seen by everybody who sees the project, and made, replaced and taken away by Editors', async () => {
    // a day of the tests before may have ended the sign-ins
    for (const who of ['owner', 'editor', 'viewer', 'outsider', 'stranger'] as const) P[who] = await w.signIn(P[who].email)
    expect(address).toMatch(/^fm[a-z]-feedback-[a-z0-9]{12}@in\.nexgile\.test$/)
    const { mail } = FeedbackMailAddressResult.parse((await app.call(P.viewer, 'GET', place())).body)
    expect(mail).toEqual({ address, createdAt: expect.any(String), createdBy: P.editor.userId })
    // asked for again it is the same one
    expect((await make(P.owner)).body.mail.address).toBe(address)
    expect((await make(P.viewer)).status).toBe(403)
    expect((await app.call(P.viewer, 'DELETE', place())).status).toBe(403)
    for (const who of [P.outsider, P.stranger]) expect((await app.call(who, 'GET', place())).status).toBe(404)
    // two who replace it at once make one new one
    const both = await Promise.all([make(P.editor, { replace: address }), make(P.owner, { replace: address })])
    expect(new Set(both.map((r) => r.body.mail.address)).size).toBe(1)
    expect(both[0]!.body.mail.address).not.toBe(address)
    await app.call(P.editor, 'DELETE', place())
    expect((await app.call(P.editor, 'DELETE', place())).status).toBe(200)
    const rows = [...(await auditRows(w.t.admin, A, 'feedback.mail_address_made')), ...(await auditRows(w.t.admin, A, 'feedback.mail_address_removed'))].filter((r) => r.details.project_id === project)
    expect(rows.map((r) => [r.action, r.details.replaced])).toEqual([['feedback.mail_address_made', false], ['feedback.mail_address_made', true], ['feedback.mail_address_removed', undefined]])
    expect(JSON.stringify(rows)).not.toContain('-feedback-')
  })

  test('a deployment without a mail service shows none and makes none', async () => {
    const none = await w.app({ config: { inboundMail: null } })
    const who = await w.signIn(P.editor.email)
    expect((await none.call(who, 'GET', place())).body).toEqual({ available: false, mail: null })
    expect((await none.call(who, 'PUT', place(), {})).body.error.code).toBe('feature_disabled')
  })
})
