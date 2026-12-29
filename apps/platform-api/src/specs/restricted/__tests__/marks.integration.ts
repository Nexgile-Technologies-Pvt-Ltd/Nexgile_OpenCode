/**
 * TRC-9 (#936) against PostgreSQL: the mark "Rests on restricted sources" of a document. Where it comes from (a text that was sent anyway,
 * a requirement that names the file), that it follows the files and their labels, that an Admin takes it away with a reason, that a copy
 * of the project has it, and that every way out of the project asks first: once for this mark, with the answer in the audit log.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { DocumentMark } from '@nexgile/platform-client'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { addMember, uniqueEmail, type Person } from '../../../../test/helpers/two-orgs.ts'
import { A, now, P, project, w } from '../../../knowledge/__tests__/sync-world.ts'
import { copyMarks, marksOf, noteSources } from '../marks.ts'
import { askBeforeSending } from '../ways-out.ts'
import { limitedSources } from '../../publishing/store.ts'
import { aSpec, app, audits, closeRestrictedWorld, colleague, decide, filesFor, freshRestrictedWorld, label, markOf, openRestrictedWorld, path, reads, setFlag, suggests, turnOf } from './world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openRestrictedWorld('restricted-marks'), 120_000)
afterAll(closeRestrictedWorld)
beforeEach(async () => {
  await freshRestrictedWorld()
  await w.t.admin`delete from document_restricted_sources where org_id = ${A}`
  await audits()
})

/** The document rests on these files, as after Send anyway. */
const restsOn = (documentId: string, files: Record<string, string>, readers: string[] | null = [P.editor.userId]) =>
  w.t.db.withOrg(A, (tx) => noteSources(tx, documentId, null, Object.values(files).map((id) => ({ id, labelId: null, readers })), now()), { userId: P.editor.userId })
const remove = (who: Person, documentId: string, mark: string, reason = 'The paragraph was written anew without the contract.') => app.call(who, 'POST', path(`/documents/${documentId}/restricted-sources/remove-mark`), { mark, reason })

describe('the mark', () => {
  test('counts for a suggestion that waits or was accepted, and goes with one that was rejected', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await suggests(turn, spec.documentId)
    await decide(P.editor, 'send')
    expect((await markOf(P.viewer, spec.documentId)).mark).toMatchObject({ files: 1 })
    await w.t.admin`update spec_suggestions set status = 'accepted', decided_at = ${now()} where document_id = ${spec.documentId}`
    expect((await markOf(P.viewer, spec.documentId)).mark).toMatchObject({ files: 1 })
    await w.t.admin`update spec_suggestions set status = 'rejected', decided_at = ${now()} where document_id = ${spec.documentId}`
    expect((await markOf(P.viewer, spec.documentId)).mark).toBeNull()
    // only this document of the spec had it
    expect((await markOf(P.viewer, spec.designId)).mark).toBeNull()
  })

  test('comes with a requirement that names the file as its source, whoever wrote it, and goes when the source is taken out', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, kind, file_id, file_version, activated_at, created_at, origin, source) values (${id}, ${A}, ${project}, ${spec.documentId}, '1.1', 'knowledge', ${ids.contract}, 1, ${now()}, ${now()}, 'named', 'person')`
    expect((await markOf(P.owner, spec.documentId)).mark).toMatchObject({ files: 1, limited: true, readers: 1 })
    await w.t.admin`update requirement_sources set removed_at = ${now()} where id = ${id}`
    expect((await markOf(P.owner, spec.documentId)).mark).toBeNull()
  })

  test('follows the file: opened to everybody, labelled, a stricter label, and gone', async () => {
    const { ids } = await filesFor({ contract: ['editor'], plan: 'open' })
    const spec = await aSpec()
    await restsOn(spec.documentId, ids)
    const markNow = async () => (await markOf(P.viewer, spec.documentId)).mark
    expect(await markNow()).toMatchObject({ files: 1, label: null, limited: true })
    await w.t.admin`update knowledge_files set access_state = 'open', readers_id = null where id = ${ids.contract}`
    expect(await markNow()).toBeNull()
    await label('Internal', [ids.plan!], { position: 5 })
    expect(await markNow()).toMatchObject({ files: 1, label: 'Internal', limited: false, readers: null })
    const strict = await label('Strictly confidential', [ids.contract!], { position: 1 })
    expect(await markNow()).toMatchObject({ files: 2, label: 'Strictly confidential' })
    // the organisation's order is what counts, and a label that nobody is asked about marks nothing
    await w.t.admin`update knowledge_labels set position = 9 where id = ${strict}`
    expect(await markNow()).toMatchObject({ files: 2, label: 'Internal' })
    await w.t.admin`update knowledge_labels set asks = false where id = ${strict}`
    expect(await markNow()).toMatchObject({ files: 1, label: 'Internal' })

    // a file that is gone counts as it was when the text was sent
    const other = await aSpec()
    const { secret } = (await filesFor({ secret: ['editor'] })).ids
    await restsOn(other.documentId, { secret: secret! })
    await w.t.admin`delete from knowledge_files where id = ${secret}`
    expect((await markOf(P.viewer, other.documentId)).mark).toMatchObject({ files: 1, limited: true, readers: 0 })
  })

  test('is read by who reads the document, says no name, and nobody outside gets it', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    await restsOn(spec.documentId, ids)
    for (const who of [P.owner, P.editor, P.viewer]) {
      const said = await markOf(who, spec.documentId)
      expect(Object.keys(said.mark!).sort()).toEqual(['files', 'label', 'limited', 'mark', 'people', 'readers'])
      expect(said.mayRemove).toBe(who === P.owner)
      expect(JSON.stringify(said)).not.toContain('contract')
    }
    expect((await app.call(P.outsider, 'GET', path(`/documents/${spec.documentId}/restricted-sources`))).status).toBe(404)
  })

  test('a guest of the project reads that it is there, though they do not see who may not read the file, and no number of people', async () => {
    const guest = await w.signIn(uniqueEmail('guest', 'client.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: project, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'viewer', now: w.clock.now })
    const { ids } = await filesFor({ contract: 'open' })
    const spec = await aSpec()
    await restsOn(spec.documentId, ids)
    // all whom the guest sees may read it; an Admin of the organisation who is on no list of the project may not
    const admin = await w.signIn(uniqueEmail('admin'))
    await addMember(w, A, admin, 'admin')
    const { mark, mayRemove } = await markOf(guest, spec.documentId)
    expect(mark).toEqual({ ...(await markOf(P.viewer, spec.documentId)).mark!, readers: null, people: 0 })
    expect({ limited: mark!.limited, files: mark!.files, mayRemove }).toEqual({ limited: true, files: 1, mayRemove: false })
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${admin.userId}`
    expect((await markOf(guest, spec.documentId)).mark).toBeNull()
  })

  test('somebody the document alone is shared with reads the mark, and takes none away', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    await restsOn(spec.documentId, ids)
    const reader = await w.signIn(uniqueEmail('reader'))
    await addMember(w, A, reader, 'editor')
    const address = path(`/documents/${spec.documentId}/restricted-sources`)
    expect((await app.call(reader, 'GET', address)).status).toBe(404)
    await w.t.admin`insert into spec_document_shares (org_id, project_id, document_id, user_id, role) select org_id, project_id, id, ${reader.userId}, 'viewer' from spec_documents where id = ${spec.documentId}`
    const said = await markOf(reader, spec.documentId)
    expect(said).toMatchObject({ mark: { files: 1, limited: true }, mayRemove: false })
    const refused = await remove(reader, spec.documentId, said.mark!.mark)
    expect([403, 404]).toContain(refused.status)
    expect((await markOf(P.owner, spec.documentId)).mark).not.toBeNull()
    // the tests below count the people of the organisation
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${reader.userId}`
  })

  test('an Admin of the project takes it away with a reason; another source brings it back', async () => {
    const { ids } = await filesFor({ contract: ['editor'], salary: ['editor'] })
    const spec = await aSpec()
    await restsOn(spec.documentId, { contract: ids.contract! })
    const mark = (await markOf(P.owner, spec.documentId)).mark!.mark
    expect((await remove(P.editor, spec.documentId, mark)).status).toBe(403)
    expect((await remove(P.viewer, spec.documentId, mark)).status).toBe(403)
    expect((await remove(P.outsider, spec.documentId, mark)).status).toBe(404)
    expect((await remove(P.owner, spec.documentId, mark, '  ')).status).toBe(400)
    expect((await remove(P.owner, spec.documentId, '0'.repeat(64))).body.error.code).toBe('stale')
    w.clock.now += 1_000
    const done = await remove(P.owner, spec.documentId, mark)
    expect(done.status).toBe(200)
    expect(done.body).toMatchObject({ mark: null, removed: { reason: 'The paragraph was written anew without the contract.' } })
    // the reason is for who may take a mark away
    expect((await markOf(P.viewer, spec.documentId)).removed).toBeNull()
    expect(await audits()).toEqual([{ action: 'specs.restricted.mark_removed', actor: P.owner.userId, details: { project_id: project, document_id: spec.documentId, sources: 1, label: false } }])
    // nobody is asked then
    expect((await app.call(P.editor, 'GET', path(`/specs/${spec.specId}/archive.zip`))).status).toBe(200)
    w.clock.now += 1_000
    await restsOn(spec.documentId, { salary: ids.salary! })
    expect((await markOf(P.viewer, spec.documentId)).mark).toMatchObject({ files: 1 })
  })

  test('a copy of the document has it', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const [from, to, gone] = [await aSpec(), await aSpec(), await aSpec()]
    await restsOn(from.documentId, ids)
    await w.t.db.withOrg(A, (tx) => copyMarks(tx, new Map([[from.documentId, to.documentId]]), now()), { userId: P.viewer.userId })
    const marks = await w.t.db.withOrg(A, (tx) => marksOf(tx, [from.documentId, to.documentId]))
    expect(marks.get(to.documentId)).toEqual(marks.get(from.documentId)!)
    await w.t.admin`delete from knowledge_files where id = ${ids.contract}`
    await w.t.db.withOrg(A, (tx) => copyMarks(tx, new Map([[from.documentId, gone.documentId]]), now()), { userId: P.viewer.userId })
    expect((await markOf(P.owner, gone.documentId)).mark).toMatchObject({ files: 1, limited: true })
  })

  test('publishing after an approval counts it among the sources that hold a page back', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const limited = (withMarks: boolean) => w.t.db.withOrg(A, (tx) => limitedSources(tx, spec.specId, { withMarks }))
    expect((await limited(true)).count).toBe(0)
    await restsOn(spec.documentId, ids)
    expect((await limited(true)).count).toBe(1)
    expect((await limited(false)).count).toBe(0)
  })
})

type Sent = [method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown]
/** Every request that takes a document out of its project: `answered` is what it answers once the person said yes. */
type Way = { way: string; who?: () => Person; send: (spec: Awaited<ReturnType<typeof aSpec>>, accept: string | undefined) => Sent | Promise<Sent>; answered: number }
const query = (accept: string | undefined, more = '') => {
  const q = [accept ? `acceptRestricted=${accept}` : '', more].filter(Boolean).join('&')
  return q ? `?${q}` : ''
}
const body = (accept: string | undefined) => (accept ? { acceptRestricted: accept } : {})
let guests = 0
let shared = 0
/** Members of the organisation without a role on the project: somebody who has a document already is not asked about again. */
const outside: string[] = []
const WAYS: Record<string, Way> = {
  'the ZIP of a spec': { way: 'download', send: (s, a) => ['GET', `/specs/${s.specId}/archive.zip${query(a)}`], answered: 200 },
  'the ZIP of a project': { way: 'download', send: (_s, a) => ['GET', `/spec-projects/${project}/archive.zip${query(a)}`], answered: 200 },
  'one Markdown file': { way: 'download', send: (s, a) => ['GET', `/spec-projects/${project}/download/combined${query(a, `module=requirements&specIds=${s.specId}`)}`], answered: 200 },
  'the Markdown of a document': { way: 'download', send: (s, a) => ['GET', `/documents/${s.documentId}/markdown${query(a, 'download=1')}`], answered: 200 },
  'an earlier version': {
    way: 'download',
    send: async (s, a) => {
      const [version] = (await w.t.admin`select id from spec_document_versions where document_id = ${s.documentId} order by created_at limit 1`) as Array<{ id: string }>
      return ['GET', `/document-versions/${version!.id}/download${query(a)}`]
    },
    answered: 200,
  },
  // the question comes first; this requirement has no number of its own, so publishing then refuses it
  'a requirement for other projects': { way: 'shared_requirement', who: () => P.owner, send: (s, a) => ['POST', `/spec-projects/${project}/shared-requirements`, { documentId: s.documentId, requirementId: '1', ...body(a) }], answered: 422 },
  'a Word file': { way: 'download', send: (s, a) => ['POST', `/documents/${s.documentId}/files`, { format: 'docx', ...body(a) }], answered: 202 },
  'a PDF of a whole spec': { way: 'download', send: (s, a) => ['POST', `/spec-projects/${project}/document-files`, { format: 'pdf', of: { specId: s.specId }, ...body(a) }], answered: 202 },
  'the pull request of an export': { way: 'pull_request', send: (s, a) => ['POST', `/spec-projects/${project}/exports`, { repositoryId: Bun.randomUUIDv7(), specIds: [s.specId], ...body(a) }], answered: 503 },
  'sharing with somebody outside of the project': { way: 'share', who: () => P.owner, send: (s, a) => ['PUT', `/documents/${s.documentId}/shares/${outside[++shared % outside.length]}`, { role: 'viewer', ...body(a) }], answered: 200 },
  'inviting a guest': { way: 'guest', who: () => P.owner, send: (s, a) => ['POST', `/spec-projects/${project}/guests`, { email: `guest-${++guests}@partner.test`, documentIds: [s.documentId], role: 'viewer', ...body(a) }], answered: 201 },
}

describe('a way out of the project', () => {
  beforeAll(async () => {
    for (let i = 0; i < 8; i++) {
      const id = Bun.randomUUIDv7()
      outside.push(id)
      await w.t.admin`insert into users (id, primary_email, email_verified, display_name) values (${id}, ${`somebody-${i}@restricted-marks.test`}, true, 'Somebody Else')`
      await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${id}, 'viewer')`
    }
  })

  test.each(Object.keys(WAYS))('%s asks first', async (name) => {
    const { way, who, send, answered } = WAYS[name]!
    const person = who?.() ?? P.editor
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const asks = async (accept?: string) => {
      const [method, at, sent] = await send(spec, accept)
      const res = await app.call(person, method, path(at), sent)
      return { status: res.status, code: res.body?.error?.code ?? null, details: res.body?.error?.details as { reason?: string; way?: string; sources?: DocumentMark } | undefined, body: res.body }
    }
    // before it rests on anything: as ever
    expect({ name, ...(await asks()), body: 0 }).toMatchObject({ status: answered })
    await restsOn(spec.documentId, ids)
    const first = await asks()
    expect(first).toMatchObject({ status: 409, code: 'confirmation_required', details: { reason: 'restricted_sources', way, sources: { files: 1, label: null, limited: true, readers: 1 } } })
    expect(JSON.stringify(first.details)).not.toContain('contract')
    // everybody of the organisation counts here, not the project alone
    expect(first.details!.sources!.people).toBe(4 + outside.length)
    expect(await audits()).toEqual([])
    // the answer to another question is no answer
    expect((await asks('0'.repeat(64))).code).toBe('confirmation_required')
    const { mark } = first.details!.sources!
    expect((await asks(mark)).status).toBe(answered)
    expect(await audits()).toEqual([{ action: 'specs.restricted.accepted', actor: person.userId, details: { way, documents: expect.any(Number), sources: 1, limited: true, labelled: false } }])
    // a stricter label since: asked again
    await label('Confidential', [ids.contract!])
    expect(await asks(mark)).toMatchObject({ code: 'confirmation_required', details: { sources: { label: 'Confidential' } } })
    await setFlag('specs.restricted_sources', false)
    expect((await asks()).code).not.toBe('confirmation_required')
  })

  test('reading the text in the app is none; a guest, who was let in after a yes, is not asked and learns no number', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    await restsOn(spec.documentId, ids)
    expect((await app.call(P.viewer, 'GET', path(`/documents/${spec.documentId}/markdown`))).status).toBe(200)
    const asked = (userId: string) => w.t.db.withOrg(A, (tx) => askBeforeSending(tx, { flags: { isEnabled: () => true }, audit: w.deps.auditSink }, { userId }, 'download', project, { documentIds: [spec.documentId] }, undefined), { userId: P.owner.userId })
    await expect(asked(P.viewer.userId)).rejects.toMatchObject({ code: 'confirmation_required' })
    await asked(Bun.randomUUIDv7())
    expect(await audits()).toEqual([])
  })
})
