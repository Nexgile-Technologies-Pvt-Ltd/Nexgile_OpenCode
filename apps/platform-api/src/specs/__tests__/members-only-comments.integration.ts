/**
 * Comments that no guest reads (docs/specs/comments.md#only-for-members), on PostgreSQL through the API: a thread for members
 * only is nowhere for a guest of one document and for a guest with a role on the project, whichever way they ask (the list, an id
 * they were told, the search, the activity, its files, the project's home), and nobody mentions or tells them; who may change who
 * reads it; what an agent writes; and the comments that were there before the first guest was invited. That an approval waits for the
 * members' own open comments is in guests.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { InviteGuestResult, SpecCommentThread, SpecCommentThreadList } from '@nexgile/platform-client'
import { uniqueEmail, type Answer, type Person } from '../../../test/helpers/two-orgs.ts'
import { areaWorld, type AreaWorld, type Part } from '../areas/__tests__/world.ts'
import { dismissedWithReasons } from '../comment-kinds.ts'
import { commentsEnv, createThread, setThreadStatus, type CommentActor } from '../comments.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { indexThread } from '../search/indexer.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
let s: AreaWorld
let collab: CollabService

beforeAll(async () => {
  s = await areaWorld()
  collab = await startCollab({ db: s.w.t.db, config: s.w.config.specsCollab, logger: s.w.deps.logger, authenticator: s.w.deps.authenticator, audit: s.w.deps.auditSink, now: () => s.w.clock.now })
}, 120_000)
afterAll(async () => {
  await collab?.close()
  await s?.w.close()
}, 60_000)

const call = (who: Person, method: string, path: string, body?: unknown) => s.w.call(who, method, path, body)
const errorOf = (a: Answer) => ({ status: a.status, code: a.body?.error?.code, reason: a.body?.error?.details?.reason })
const dayFrom = (days: number) => new Date(s.w.clock.now + days * DAY).toISOString().slice(0, 10)
const tokenOf = (url: string) => new URL(url).hash.replace('#token=', '')
const threadsPath = (documentId: string) => s.org(`/documents/${documentId}/comment-threads`)
const onThread = (id: string, path: string) => s.org(`/comment-threads/${id}/${path}`)
const say = (who: Person, documentId: string, body: string, more: Record<string, unknown> = {}) => call(who, 'POST', threadsPath(documentId), { anchor: { type: 'document' }, body, ...more })
const mention = (who: Person, text: string) => `@[Somebody](user:${who.userId}) ${text}`

async function invited(what: Record<string, unknown>, email = uniqueEmail('guest', 'client.test'), by = s.P.lead) {
  const made = await call(by, 'POST', s.of('/guests'), { email, role: 'commenter', endsOn: dayFrom(30), ...what })
  expect({ status: made.status, text: made.status === 201 ? '' : made.text }).toEqual({ status: 201, text: '' })
  return InviteGuestResult.parse(made.body)
}
/** Somebody from outside who accepted: documents, or a role on the whole project. */
async function guestWith(what: Record<string, unknown>, name = 'Gina Guest'): Promise<Person> {
  const who = await s.w.signIn(uniqueEmail('guest', 'client.test'))
  await s.w.t.admin`update users set display_name = ${name} where id = ${who.userId}`
  const made = await invited(what, who.email)
  if (made.result === 'invited') expect((await call(who, 'POST', '/api/v1/guest-invitations/accept', { token: tokenOf(made.acceptUrl) })).status).toBe(200)
  return who
}
/** The threads of a document by the first words of each, with who reads them, as `who` gets them. */
async function read(who: Person, documentId: string): Promise<Record<string, 'members' | 'all'>> {
  const res = await call(who, 'GET', `${threadsPath(documentId)}?status=all`)
  expect(res.status).toBe(200)
  return Object.fromEntries(SpecCommentThreadList.parse(res.body).items.map((t) => [t.comments[0]!.body, t.membersOnly ? 'members' : 'all']))
}
/** A document of its own for a test, in a spec of the project. */
async function aSpec(name: string): Promise<Pick<Part, 'specId' | 'docs'>> {
  const made = await call(s.P.lead, 'POST', s.of('/specs'), { name, type: 'feature', flow: 'requirements-first', description: name })
  expect({ status: made.status, text: made.status === 201 ? '' : made.text }).toEqual({ status: 201, text: '' })
  const rows = (await s.w.t.admin`select id::text as id, kind from spec_documents where spec_id = ${made.body.id} and deleted_at is null`) as Array<{ id: string; kind: string }>
  return { specId: made.body.id, docs: Object.fromEntries(rows.map((r) => [r.kind, r.id])) }
}
/** Nobody from outside reads anything from here on. */
const noGuests = () => s.w.t.admin`update org_guest_grants set ended_at = now() where org_id = ${s.A} and ended_at is null`
const notified = async (who: Person) => ((await s.w.t.admin`select type from notifications where user_id = ${who.userId} and type like 'specs.comment.%' order by created_at, id`) as Array<{ type: string }>).map((n) => n.type)

describe('a thread for members only', () => {
  test('is read, answered and found by members, and is nowhere for a guest of the document or of the project', async () => {
    const spec = await aSpec('Refunds')
    const doc = spec.docs.requirements!
    const [customer, partner] = [await guestWith({ documentIds: [doc] }), await guestWith({ wholeProject: true, role: 'editor' }, 'Paul Partner')]
    const ours = await say(s.P.whole, doc, 'Our margin is Quuxington', { membersOnly: true })
    const open = await say(s.P.whole, doc, 'Is the period 30 days?')
    expect([ours.status, open.status]).toEqual([201, 201])
    expect(SpecCommentThread.parse(ours.body).membersOnly).toBe(true)
    expect('membersOnly' in open.body).toBe(false)
    const reply = await call(s.P.lead, 'POST', onThread(ours.body.id, 'comments'), { body: 'Quuxington stays between us' })
    expect(reply.status).toBe(201)
    const file = Bun.randomUUIDv7()
    await s.w.t.admin`
      insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, width, height, created_by, ready_at)
      values (${file}, ${s.A}, ${s.project.id}, 'comment', ${ours.body.comments[0].id}, ${doc}, 'Quuxington.png', 'image/png', 1024, ${createHash('sha256').update(file).digest('hex')}, 'ready', 10, 10, ${s.P.whole.userId}, now())`
    await s.w.t.db.withOrg(s.A, (tx) => indexThread(tx, ours.body.id), { userId: s.P.lead.userId })

    expect(await read(s.P.lead, doc)).toEqual({ 'Our margin is Quuxington': 'members', 'Is the period 30 days?': 'all' })
    const search = s.org('/specs-search?q=Quuxington')
    expect((await call(s.P.lead, 'GET', search)).text).toContain('Quuxington stays')
    expect((await call(s.P.lead, 'GET', s.of('/activity'))).text).toContain(ours.body.id)

    for (const guest of [customer, partner]) {
      expect(await read(guest, doc)).toEqual({ 'Is the period 30 days?': 'all' })
      // by an id somebody told them: as if it did not exist, whatever they try
      const comment = ours.body.comments[0].id
      for (const [method, path, body] of [
        ['POST', onThread(ours.body.id, 'comments'), { body: 'I can read you' }],
        ['POST', onThread(ours.body.id, 'read'), undefined],
        ['POST', onThread(ours.body.id, 'resolve'), undefined],
        ['POST', onThread(ours.body.id, 'reopen'), undefined],
        ['PUT', onThread(ours.body.id, 'audience'), { membersOnly: false }],
        ['PATCH', s.org(`/comments/${comment}`), { body: 'Mine now' }],
        ['DELETE', s.org(`/comments/${comment}`), undefined],
        ['GET', s.org(`/attachments/${file}`), undefined],
        ['GET', s.org(`/attachments/${file}/info`), undefined],
      ] as const)
        expect({ guest: guest.email.split('.')[0], method, path, status: (await call(guest, method, path, body)).status }).toEqual({ guest: guest.email.split('.')[0], method, path, status: 404 })
      // what is theirs to write goes on
      expect((await call(guest, 'POST', onThread(open.body.id, 'comments'), { body: 'Yes, 30' })).status).toBe(201)
    }
    // the guest of the project also searches, and reads what happened and the project's home
    expect((await call(partner, 'GET', search)).text).not.toContain('Quuxington stays')
    for (const path of [s.of('/activity'), s.of('/home'), s.org(`/specs/${spec.specId}/approvals`)]) {
      const told = await call(partner, 'GET', path)
      expect({ path, told: [ours.body.id, reply.body.comments[1].id, 'Quuxington'].filter((word) => told.text.includes(word)) }).toEqual({ path, told: [] })
    }
    expect((await call(partner, 'GET', s.of('/activity'))).text).toContain(open.body.id)
  })

  test('in the transaction of a guest no table answers it, whatever is asked, and a guest makes none', async () => {
    const doc = (await aSpec('Receipts')).docs.requirements!
    const [customer, partner] = [await guestWith({ documentIds: [doc] }), await guestWith({ wholeProject: true, role: 'editor' })]
    // written by somebody whose name the customer reads nowhere else
    const { body: thread } = await say(s.P.whole, doc, 'Between us', { membersOnly: true })
    const left = async (tx: { sql: <T>(strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<T[]> }) => (await tx.sql<{ n: number }>`select (select count(*) from spec_comment_threads where members_only)::int + (select count(*) from spec_comments where thread_id = ${thread.id})::int as n`)[0]!.n
    expect(await s.w.t.db.withGuest(s.A, customer.userId, left)).toBe(0)
    expect(await s.w.t.db.withOrg(s.A, left, { userId: customer.userId })).toBe(0)
    expect(await s.w.t.db.withOrg(s.A, left, { userId: partner.userId })).toBe(0)
    expect(await s.w.t.db.withOrg(s.A, left, { userId: s.P.lead.userId })).toBeGreaterThan(1)
    expect(await s.w.t.db.withOrg(s.A, left)).toBeGreaterThan(1)
    const names = await s.w.t.db.withGuest(s.A, customer.userId, (tx) => tx.sql<{ id: string }>`select id::text as id from users`)
    expect(names.map((u) => u.id)).not.toContain(s.P.whole.userId)

    for (const guest of [customer, partner]) expect(errorOf(await say(guest, doc, 'For members only', { membersOnly: true }))).toMatchObject({ status: 403, code: 'forbidden' })
    // and none by hand
    await expect(
      s.w.t.db.withOrg(
        s.A,
        (tx) => tx.sql`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, members_only, created_by) values (${Bun.randomUUIDv7()}, ${s.A}, ${s.project.id}, ${doc}, '{"type":"document"}'::jsonb, true, ${partner.userId})`,
        { userId: partner.userId },
      ),
    ).rejects.toThrow(/row-level security/)
  })

  test('nobody mentions a guest in it, and no guest hears of it', async () => {
    const doc = (await aSpec('Invoices')).docs.requirements!
    const [customer, partner] = [await guestWith({ documentIds: [doc] }), await guestWith({ wholeProject: true, role: 'commenter' })]
    for (const guest of [customer, partner]) {
      expect(errorOf(await say(s.P.lead, doc, mention(guest, 'what do you say?'), { membersOnly: true }))).toMatchObject({ status: 422, code: 'mention_not_member' })
      expect((await say(s.P.lead, doc, mention(guest, 'what do you say?'))).status).toBe(201)
    }
    const { body: thread } = await say(s.P.lead, doc, mention(s.P.whole, 'what do you say?'), { membersOnly: true })
    expect(errorOf(await call(s.P.whole, 'POST', onThread(thread.id, 'comments'), { body: mention(partner, 'look') }))).toMatchObject({ status: 422, code: 'mention_not_member' })
    expect((await call(s.P.whole, 'POST', onThread(thread.id, 'comments'), { body: 'I say no' })).status).toBe(201)
    expect(await notified(customer)).toEqual(['specs.comment.mentioned'])
    expect(await notified(partner)).toEqual(['specs.comment.mentioned'])
    expect(await notified(s.P.whole)).toContain('specs.comment.mentioned')
  })
})

describe('a finding for members only (RVW-1)', () => {
  test('is counted and found for members; a guest neither reads nor counts nor changes it, and saying the same does not tell them of it', async () => {
    const doc = (await aSpec('Coupons')).docs.requirements!
    const [customer, partner] = [await guestWith({ documentIds: [doc] }), await guestWith({ wholeProject: true, role: 'editor' })]
    const finding = { kind: 'missing', membersOnly: true }
    const ours = await say(s.P.whole, doc, 'Nobody says when a coupon ends', finding)
    expect({ status: ours.status, kind: ours.body.kind, membersOnly: ours.body.membersOnly }).toEqual({ status: 201, kind: 'missing', membersOnly: true })
    const counts = (who: Person) => call(who, 'GET', s.of('/comment-counts'))
    const counted = async () => (await counts(s.P.lead)).body.documents.find((d: { documentId: string }) => d.documentId === doc)?.counts.missing
    expect(await counted()).toBe(1)
    // a partner with a role on the project counts what they read, a customer of one document nothing
    expect((await counts(partner)).body).toEqual({ total: { contradicts: 0, missing: 0, unclear: 0, twice: 0, differs: 0 }, documents: [] })
    expect((await counts(customer)).status).toBe(404)
    for (const guest of [customer, partner]) {
      for (const query of ['kind=missing', 'kind=none', 'status=all']) expect((await call(guest, 'GET', `${threadsPath(doc)}?${query}`)).body.items).toEqual([])
      expect((await call(guest, 'PATCH', s.org(`/comment-threads/${ours.body.id}`), { kind: null })).status).toBe(404)
    }
    // a member hears that it is said; a guest makes a finding of their own, which everybody reads
    expect(errorOf(await say(s.P.lead, doc, 'Nobody says when a coupon ends', finding))).toEqual({ status: 409, code: 'conflict', reason: 'finding_exists' })
    const theirs = await say(customer, doc, 'Nobody says when a coupon ends', { kind: 'missing' })
    expect({ status: theirs.status, text: theirs.text.includes(ours.body.id) }).toEqual({ status: 201, text: false })
    expect(await read(partner, doc)).toEqual({ 'Nobody says when a coupon ends': 'all' })
    expect(await counted()).toBe(2)
    // of their own thread a guest says what is wrong, of another guest's not; an Editor of the project does, as they resolve it
    const second = await guestWith({ documentIds: [doc] }, 'Gus Guest')
    expect(errorOf(await call(second, 'PATCH', s.org(`/comment-threads/${theirs.body.id}`), { kind: 'twice' }))).toMatchObject({ status: 403, code: 'forbidden' })
    expect((await call(customer, 'PATCH', s.org(`/comment-threads/${theirs.body.id}`), { kind: 'unclear' })).body.kind).toBe('unclear')
    expect((await call(partner, 'PATCH', s.org(`/comment-threads/${theirs.body.id}`), { kind: 'twice' })).body.kind).toBe('twice')
  })

  test('an agent’s begins for members where a guest reads along, and is not made again; its other place stays unread for the guest once it is shown', async () => {
    const [doc, secret] = [(await aSpec('Loyalty')).docs.requirements!, (await aSpec('Margins')).docs.requirements!]
    const guest = await guestWith({ documentIds: [doc] })
    const agent = (body: string) =>
      createThread(commentsEnv(s.w.deps), { userId: s.P.lead.userId, source: 'agent' }, s.A, doc, { anchor: { type: 'document' }, body, kind: 'contradicts', other: { type: 'document', documentId: secret }, unlessSame: true })
    const made = await agent('Margins says something else')
    expect({ kind: made.kind, membersOnly: made.membersOnly, other: made.other?.readable, existing: made.existing }).toEqual({ kind: 'contradicts', membersOnly: true, other: true, existing: undefined })
    expect(await agent('Margins does not agree')).toMatchObject({ id: made.id, existing: true })
    expect(await read(guest, doc)).toEqual({})
    expect((await call(s.P.lead, 'PUT', onThread(made.id, 'audience'), { membersOnly: false })).status).toBe(200)
    const seen = await call(guest, 'GET', threadsPath(doc))
    expect(seen.body.items.map((t: { kind: string; other: unknown }) => [t.kind, t.other])).toEqual([['contradicts', { readable: false, type: 'document' }]])
    expect(seen.text).not.toContain(secret)
  })

  test('RVW-3: what a member called not a problem in such a thread holds the members’ agents back; the agent of a guest neither reads the reason nor hears of it', async () => {
    const doc = (await aSpec('Rebates')).docs.requirements!
    const partner = await guestWith({ wholeProject: true, role: 'editor' })
    const agentOf = (who: Person) => createThread(commentsEnv(s.w.deps), { userId: who.userId, source: 'agent' }, s.A, doc, { anchor: { type: 'document' }, body: 'Nobody says who gets a rebate', kind: 'missing', unlessSame: true })
    const made = await agentOf(s.P.lead)
    expect(made.membersOnly).toBe(true)
    await setThreadStatus(commentsEnv(s.w.deps), { userId: s.P.lead.userId, source: 'person' }, s.A, made.id, 'resolved', { notAProblem: 'We settle that with each customer.' })
    const told = async (who: Person) => [...(await s.w.deps.db.withOrg(s.A, (tx) => dismissedWithReasons(tx, doc, 50), { userId: who.userId }))]
    expect(await told(s.P.lead)).toMatchObject([{ id: made.id, membersOnly: true, finding: 'Nobody says who gets a rebate', reason: 'We settle that with each customer.' }])
    expect(await told(partner)).toEqual([])
    expect(await agentOf(s.P.whole)).toMatchObject({ id: made.id, existing: true, status: 'resolved' })
    const theirs = await agentOf(partner)
    expect([theirs.id === made.id, theirs.existing]).toEqual([false, undefined])
    expect(JSON.stringify(theirs)).not.toContain('each customer')
  })
})

describe('who reads a thread', () => {
  test('its author or a moderator changes it, both ways; not somebody else, no guest, and not once a guest wrote in it', async () => {
    const doc = (await aSpec('Vouchers')).docs.requirements!
    const guest = await guestWith({ documentIds: [doc] })
    const { body: thread } = await say(s.P.whole, doc, 'Too expensive?')
    const set = (who: Person, membersOnly: boolean, id = thread.id) => call(who, 'PUT', onThread(id, 'audience'), { membersOnly })
    const closed = await set(s.P.whole, true)
    expect({ status: closed.status, membersOnly: closed.body.membersOnly }).toEqual({ status: 200, membersOnly: true })
    expect(await read(guest, doc)).toEqual({})
    // twice is once
    expect((await set(s.P.whole, true)).status).toBe(200)
    // a moderator (an Editor of the project), and not a Commenter who did not begin it
    expect((await set(s.P.lead, false)).status).toBe(200)
    expect(await read(guest, doc)).toEqual({ 'Too expensive?': 'all' })
    expect(errorOf(await set(s.P.com, true, s.shipping.threadId))).toMatchObject({ status: 403, code: 'forbidden' })
    expect((await set(guest, true)).status).toBe(404)
    const events = (await s.w.t.admin`select data ->> 'members_only' as closed, actor_user_id::text as actor from spec_activity where verb = 'specs.comment.audience_changed' and object_id = ${thread.id} order by id`) as Array<{ closed: string; actor: string }>
    expect(events).toEqual([{ closed: 'true', actor: s.P.whole.userId }, { closed: 'false', actor: s.P.lead.userId }])

    expect((await call(guest, 'POST', onThread(thread.id, 'comments'), { body: 'It is' })).status).toBe(201)
    expect(errorOf(await set(s.P.lead, true))).toEqual({ status: 409, code: 'conflict', reason: 'guest_in_thread' })
    expect(await read(guest, doc)).toEqual({ 'Too expensive?': 'all' })
  })

  test('what an agent or a tool writes where a guest reads along begins for members only, unless it mentions the guest; a person’s words do not', async () => {
    await noGuests()
    const [shared, own] = [(await aSpec('Taxes')).docs.requirements!, (await aSpec('Tariffs')).docs.requirements!]
    const guest = await guestWith({ documentIds: [shared] })
    const env = commentsEnv(s.w.deps)
    const by = (source: CommentActor['source'], who = s.P.lead): CommentActor => ({ userId: who.userId, source })
    const write = (actor: CommentActor, doc: string, body: string, membersOnly?: boolean) => createThread(env, actor, s.A, doc, { anchor: { type: 'document' }, body, membersOnly })
    await write(by('agent'), shared, 'Gap: no rate is named')
    await write(by('mcp'), shared, 'From a tool')
    await write(by('mcp'), shared, mention(guest, 'which rate?'))
    await write(by('agent'), shared, 'For the customer', false)
    await write(by('person'), shared, 'By hand')
    await write(by('agent'), own, 'Gap: nobody else reads this one')
    expect(await read(s.P.lead, shared)).toEqual({ 'Gap: no rate is named': 'members', 'From a tool': 'members', [mention(guest, 'which rate?')]: 'all', 'For the customer': 'all', 'By hand': 'all' })
    expect(await read(s.P.lead, own)).toEqual({ 'Gap: nobody else reads this one': 'all' })
    expect(Object.keys(await read(guest, shared)).sort()).toEqual([mention(guest, 'which rate?'), 'By hand', 'For the customer'].sort())
    // the tool of a guest writes for its guest
    const partner = await guestWith({ wholeProject: true, role: 'editor' })
    await write(by('mcp', partner), shared, 'By the tool of a partner')
    expect(await read(partner, shared)).toMatchObject({ 'By the tool of a partner': 'all' })
  })

  test('whoever comments is told that a guest reads the document, from the invitation on; a guest is not', async () => {
    const spec = await aSpec('Shelves')
    const [doc, design] = [spec.docs.requirements!, spec.docs.design!]
    const people = async (who: Person, id: string) => (await call(who, 'GET', s.of(`/members?documentId=${id}`))).body.guestsReadDocument
    await noGuests()
    expect([await people(s.P.whole, doc), await people(s.P.whole, design)]).toEqual([undefined, undefined])
    const email = uniqueEmail('later', 'client.test')
    await invited({ documentIds: [doc] }, email)
    expect([await people(s.P.whole, doc), await people(s.P.whole, design)]).toEqual([true, undefined])
    const [entry] = (await s.w.t.admin`select id::text as id from guest_invitations where email = ${email}`) as [{ id: string }]
    expect((await call(s.P.lead, 'DELETE', s.of(`/guest-invitations/${entry.id}`))).status).toBe(204)
    expect(await people(s.P.whole, doc)).toBeUndefined()
    const partner = await guestWith({ wholeProject: true, role: 'viewer' })
    expect([await people(s.P.whole, doc), await people(s.P.whole, design), await people(partner, doc)]).toEqual([true, true, undefined])
  })
})

describe('the comments that were there before the first guest', () => {
  test('stay with the members when the invitation says so; a guest who reads the document already goes on reading them', async () => {
    const spec = await aSpec('Pallets')
    const [doc, design] = [spec.docs.requirements!, spec.docs.design!]
    await noGuests()
    await say(s.P.lead, doc, 'An old doubt')
    await say(s.P.whole, doc, 'Another one')
    const first = uniqueEmail('first', 'client.test')
    const made = await invited({ documentIds: [doc], keepComments: true }, first)
    expect(made).toMatchObject({ result: 'invited', keptThreads: 2 })
    expect(await read(s.P.lead, doc)).toEqual({ 'An old doubt': 'members', 'Another one': 'members' })
    const [event] = (await s.w.t.admin`select details from audit_events where org_id = ${s.A} and action = 'specs.guest.invited' order by id desc limit 1`) as [{ details: Record<string, unknown> }]
    expect(event.details).toMatchObject({ threads_kept: 2, added: false })
    // what is written from here on is written by people who are told that a guest reads it
    await say(s.P.lead, doc, 'Dear customer')
    const guest = await s.w.signIn(first)
    if (made.result === 'invited') expect((await call(guest, 'POST', '/api/v1/guest-invitations/accept', { token: tokenOf(made.acceptUrl) })).status).toBe(200)
    expect(await read(guest, doc)).toEqual({ 'Dear customer': 'all' })

    // a second guest of the whole spec: the design is new to guests, the requirements are not
    await say(s.P.lead, design, 'A doubt about the design')
    expect(await invited({ specId: spec.specId, keepComments: true })).toMatchObject({ keptThreads: 1 })
    expect(await read(s.P.lead, design)).toEqual({ 'A doubt about the design': 'members' })
    expect(await read(guest, doc)).toEqual({ 'Dear customer': 'all' })
  })

  test('without it nothing changes; a feature takes what is under it, a role on the project every document, and what a guest wrote stays', async () => {
    await noGuests()
    const doc = (await aSpec('Crates')).docs.requirements!
    await say(s.P.lead, doc, 'Old')
    const guest = await guestWith({ documentIds: [doc] })
    expect(await read(guest, doc)).toEqual({ Old: 'all' })
    await say(guest, doc, 'By the guest')
    await noGuests()

    // Shipping with Parcels under it, and the two specs that change one of them
    const kept = await invited({ documentIds: [s.features.shipping], withArea: true, keepComments: true })
    expect(kept).toMatchObject({ keptThreads: 2 })
    const closed = async () => ((await s.w.t.admin`select id::text as id from spec_comment_threads where org_id = ${s.A} and members_only and id in (${s.shipping.threadId}, ${s.both.threadId}, ${s.pricing.threadId}, ${s.loose.threadId})`) as Array<{ id: string }>).map((t) => t.id).sort()
    expect(await closed()).toEqual([s.shipping.threadId, s.both.threadId].sort())
    const whole = await invited({ wholeProject: true, role: 'viewer', keepComments: true })
    expect(whole.keptThreads).toBeGreaterThan(2)
    expect((await closed()).length).toBe(4)
    expect(await read(s.P.lead, doc)).toEqual({ Old: 'members', 'By the guest': 'all' })
  })
})
