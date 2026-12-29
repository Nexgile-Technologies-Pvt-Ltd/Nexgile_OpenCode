/**
 * What an invited person sees first, on PostgreSQL (docs/cloud/organisations-and-roles.md#what-they-see-first): what an
 * administrator can name, the role on the spec's project that comes with it, what the first page says in the first week,
 * and everything that must not stand in the way of joining. Run by `bun run test:platform home/__tests__/invited`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { InvitationStarts, OrgHomeResponse, type InvitableRole, type InvitationStartRef } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { createProjectDoc } from '../../../specs/project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../../../specs/store.ts'
import { closePackageReading } from '../../../studio/reading/index.ts'
import { releasesWorld, type ReleasesWorld } from '../../../studio/releases/__tests__/releases-world.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
let r: ReleasesWorld
let w: ReleasesWorld['m']['w']
let A = ''
let sctx: SpecsContext
let owner: Person
let admin: Person

beforeAll(async () => {
  r = await releasesWorld('invited')
  w = r.m.w
  A = r.m.c.orgA.id
  ;({ owner, admin } = r.m.c.members.A)
  await w.t.admin`update users set display_name = 'Adam Admin' where id = ${admin.userId}`
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)
afterAll(async () => {
  closePackageReading()
  await w?.close()
}, 60_000)

let made = 0
async function aSpec(visibility: 'private' | 'organisation' = 'private') {
  const n = ++made
  return w.t.db.withOrg(A, async (tx) => {
    const by = { userId: owner.userId, source: 'person' as const }
    const project = await createProject(tx, sctx, by, { name: `Place ${n}`, key: `IP${String(n).padStart(2, '0')}`, visibility })
    const { spec } = await createSpec(tx, sctx, by, project.id, { name: `Checkout ${n}`, type: 'feature', flow: 'requirements-first', markdown: { requirements: '# Requirements\n\nThe shop keeps the basket.\n' } })
    return { projectId: project.id, projectKey: project.key, id: spec.id, slug: spec.slug, name: spec.title }
  }, { userId: owner.userId })
}

/** A page of a project that belongs to no spec; `summary`: it is the one-page summary for people who decide. */
async function aPage(projectId: string, { summary = false, kind = 'product' as 'product' | 'feature' | 'skill' } = {}) {
  const n = ++made
  const doc = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, { userId: owner.userId, source: 'person' }, projectId, { kind, name: `page-${n}`, title: `On one page ${n}`, markdown: '# In short\n\nThe basket comes along.\n' }), { userId: owner.userId })
  if (summary) {
    await w.t.admin`insert into document_summaries (document_id, org_id, project_id, of_kind, sources, made_by, made_at, compared_at) values (${doc.id}, ${A}, ${projectId}, 'product', '[]'::jsonb, ${owner.userId}, now(), now())`
  }
  return { id: doc.id, name: `page-${n}`, title: `On one page ${n}` }
}
const starts = async (query = '', who = admin) => {
  const { status, body } = await w.call(who, 'GET', `/api/v1/orgs/${A}/invitations/starts${query}`)
  return { status, ...(status === 200 ? InvitationStarts.parse(body) : { items: [], asked: undefined }) }
}

const invite = (body: { email: string; role: InvitableRole; start?: InvitationStartRef; sendEmail?: boolean }, who = admin) => w.call(who, 'POST', `/api/v1/orgs/${A}/invitations`, body)

/** Invites a new person and has them accept; their first page is what they then see. */
async function join(role: InvitableRole, start?: InvitationStartRef) {
  const email = `new-${++made}-${Date.now().toString(36)}@a.test`
  const sent = await invite({ email, role, ...(start ? { start } : {}) })
  expect([sent.status, sent.body.error]).toEqual([201, undefined])
  const person = await w.signIn(email)
  const accepted = await w.call(person, 'POST', '/api/v1/invitations/accept', { token: new URL(sent.body.acceptUrl).hash.replace('#token=', '') })
  expect([accepted.status, accepted.body.error]).toEqual([200, undefined])
  return { person, invitationId: sent.body.invitation.id as string }
}
const welcome = async (who: Person) => OrgHomeResponse.parse((await w.call(who, 'GET', `/api/v1/orgs/${A}/home`)).body).welcome
const roleOn = async (projectId: string, who: Person) => ((await w.t.admin`select role from spec_project_members where project_id = ${projectId} and user_id = ${who.userId}`) as { role: string }[])[0]?.role ?? null

describe('what an invitation can start with', () => {
  test('specs and agents, the newest first, with where a spec is; nothing that is gone; for administrators only', async () => {
    const [hidden, open, gone] = [await aSpec(), await aSpec('organisation'), await aSpec()]
    await w.t.admin`update specs set deleted_at = now() where id = ${gone.id}`
    await w.t.admin`update specs set updated_at = updated_at - interval '1 hour' where id = ${hidden.id}`
    const agent = await r.m.project()
    const answer = await w.call(admin, 'GET', `/api/v1/orgs/${A}/invitations/starts`)
    expect(answer.status).toBe(200)
    const { items } = InvitationStarts.parse(answer.body)
    expect(items.find(({ id }) => id === hidden.id)).toEqual({ kind: 'spec', id: hidden.id, name: hidden.name, place: `Place ${made - 2}`, isPrivate: true })
    expect(items.find(({ id }) => id === open.id)).toMatchObject({ kind: 'spec', isPrivate: false })
    expect(items.find(({ id }) => id === agent)).toMatchObject({ kind: 'agent', place: null, isPrivate: false })
    expect(items.some(({ id }) => id === gone.id)).toBe(false)
    expect(items.findIndex(({ id }) => id === open.id)).toBeLessThan(items.findIndex(({ id }) => id === hidden.id))
    const { editor, viewer } = r.m.c.members.A
    for (const [who, status] of [[editor, 403], [viewer, 403], [r.m.c.members.B.owner, 404], [null, 401]] as const) expect((await w.call(who, 'GET', `/api/v1/orgs/${A}/invitations/starts`)).status).toBe(status)
  })

  test('QAL-1: the one-page summaries for whoever asks for documents, and the page that was open, itself or by its spec', async () => {
    const spec = await aSpec()
    const [summary, plain, skill] = [await aPage(spec.projectId, { summary: true }), await aPage(spec.projectId), await aPage(spec.projectId, { kind: 'skill' })]
    // an app of before gets what it knows
    const before = await starts()
    expect([before.items.some(({ kind }) => kind === 'document'), before.asked]).toEqual([false, undefined])

    const all = await starts('?documents=true')
    expect(all.items.filter(({ kind }) => kind === 'document').map(({ id }) => id)).toContain(summary.id)
    expect(all.items.find(({ id }) => id === summary.id)).toEqual({ kind: 'document', id: summary.id, name: summary.title, place: expect.stringContaining('Place'), isPrivate: true })
    expect(all.items.some(({ id }) => id === plain.id)).toBe(false)

    const open = await starts(`?documents=true&document=${plain.id}`)
    expect([open.asked, open.items[0]?.id]).toEqual([{ kind: 'document', id: plain.id }, plain.id])
    const [{ id: requirements }] = (await w.t.admin`select id::text from spec_documents where spec_id = ${spec.id} and kind = 'requirements'`) as [{ id: string }]
    await w.t.admin`update specs set updated_at = updated_at - interval '1 year' where id = ${spec.id}`
    const ofSpec = await starts(`?documents=true&document=${requirements}`)
    expect([ofSpec.asked, ofSpec.items.find(({ kind }) => kind === 'spec')?.id]).toEqual([{ kind: 'spec', id: spec.id }, spec.id])
    // a skill has nothing to read for somebody new; one that is not there; no document at all
    for (const id of [skill.id, crypto.randomUUID()]) expect((await starts(`?documents=true&document=${id}`)).asked).toBeNull()
    expect((await starts('?document=x')).status).toBe(400)
    expect((await starts(`?document=${plain.id}`, r.m.c.members.A.editor)).status).toBe(403)
  })

  test('a spec or agent that is not there, or is another organisation’s, is refused and nobody is invited', async () => {
    const gone = await aSpec()
    await w.t.admin`update specs set deleted_at = now() where id = ${gone.id}`
    const archived = await aSpec()
    const pageOfArchived = await aPage(archived.projectId)
    await w.t.admin`update spec_projects set archived_at = now() where id = ${archived.projectId}`
    const open = await aSpec()
    const email = `nobody-${Date.now().toString(36)}@a.test`
    for (const start of [{ kind: 'spec', id: gone.id }, { kind: 'spec', id: archived.id }, { kind: 'agent', id: gone.id }, { kind: 'spec', id: crypto.randomUUID() }, { kind: 'document', id: pageOfArchived.id }, { kind: 'document', id: open.id }] as const) {
      const { status, body } = await invite({ email, role: 'editor', start })
      expect([status, body.error.code, body.error.details]).toEqual([400, 'validation_failed', [{ path: 'body.start.id', message: 'is not there any more' }]])
    }
    const elsewhere = await w.call(r.m.c.members.B.owner, 'POST', `/api/v1/orgs/${r.m.c.orgB.id}/invitations`, { email, role: 'editor', start: { kind: 'spec', id: (await aSpec()).id } })
    expect(elsewhere.status).toBe(400)
    expect(await w.t.admin`select 1 from invitations where email = ${email}`).toHaveLength(0)
  })
})

test('no email goes out when whoever invites sends the link themselves', async () => {
  const [quiet, usual] = [`quiet-${Date.now().toString(36)}@a.test`, `usual-${Date.now().toString(36)}@a.test`]
  const sent = await invite({ email: quiet, role: 'viewer', sendEmail: false })
  expect([sent.status, sent.body.emailed]).toEqual([201, false])
  expect(new URL(sent.body.acceptUrl).hash).toMatch(/^#token=[\w-]{43}$/)
  expect((await invite({ email: usual, role: 'viewer' })).body.emailed).toBe(true)
  const addressed = (await w.t.admin`select to_address::text as email from email_outbox where to_address in (${quiet}, ${usual})`) as { email: string }[]
  expect(addressed.map(({ email }) => email)).toEqual([usual])
})

describe('joining', () => {
  test('an editor may write in the spec’s project, also in one that is open to all; the page names who invited them and the spec', async () => {
    for (const visibility of ['private', 'organisation'] as const) {
      const spec = await aSpec(visibility)
      const { person, invitationId } = await join('editor', { kind: 'spec', id: spec.id })
      expect([visibility, await roleOn(spec.projectId, person)]).toEqual([visibility, 'editor'])
      expect(await welcome(person)).toEqual({ invitedBy: 'Adam Admin', start: { kind: 'spec', mayWrite: true, projectKey: spec.projectKey, projectName: expect.stringContaining('Place'), specSlug: spec.slug, specName: spec.name } })
      const audit = (await w.t.admin`select action, details from audit_events where org_id = ${A} and (target_id = ${invitationId} or (action = 'specs.member.added' and target_id = ${person.userId})) order by action`) as { action: string; details: object }[]
      expect(audit.map(({ action }) => action)).toEqual(['invitation.accepted', 'invitation.created', 'specs.member.added'])
      expect(audit[1]!.details).toMatchObject({ role: 'editor', start: 'spec', start_id: spec.id })
    }
  })

  test('a viewer reads it, with a role only where one is needed; an administrator needs none', async () => {
    const [hidden, open] = [await aSpec(), await aSpec('organisation')]
    const reads = await join('viewer', { kind: 'spec', id: hidden.id })
    expect([await roleOn(hidden.projectId, reads.person), (await welcome(reads.person))?.start]).toEqual(['viewer', expect.objectContaining({ kind: 'spec', specSlug: hidden.slug, mayWrite: false })])
    const looks = await join('viewer', { kind: 'spec', id: open.id })
    expect([await roleOn(open.projectId, looks.person), (await welcome(looks.person))?.start]).toEqual([null, expect.objectContaining({ specSlug: open.slug, mayWrite: false })])
    const runs = await join('admin', { kind: 'spec', id: hidden.id })
    expect([await roleOn(hidden.projectId, runs.person), (await welcome(runs.person))?.start]).toEqual([null, expect.objectContaining({ specSlug: hidden.slug, mayWrite: true })])
  })

  test('QAL-1: a page of a project, such as its one-page summary: a viewer gets in to read it, an editor to write', async () => {
    const [hidden, open] = [await aSpec(), await aSpec('organisation')]
    const page = await aPage(hidden.projectId, { summary: true })
    const reads = await join('viewer', { kind: 'document', id: page.id })
    expect(await roleOn(hidden.projectId, reads.person)).toBe('viewer')
    expect((await welcome(reads.person))?.start).toEqual({ kind: 'document', mayWrite: false, projectKey: hidden.projectKey, projectName: expect.stringContaining('Place'), documentKind: 'product', documentId: page.id, docName: page.name, name: page.title })
    const writes = await join('editor', { kind: 'document', id: page.id })
    expect([await roleOn(hidden.projectId, writes.person), (await welcome(writes.person))?.start]).toEqual(['editor', expect.objectContaining({ kind: 'document', mayWrite: true })])
    // open to all: nothing has to be given to read it
    const looks = await join('viewer', { kind: 'document', id: (await aPage(open.projectId)).id })
    expect(await roleOn(open.projectId, looks.person)).toBeNull()
    expect((await welcome(looks.person))?.start?.kind).toBe('document')
    // gone since
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${page.id}`
    expect(await welcome(reads.person)).toEqual({ invitedBy: 'Adam Admin', start: null })
  })

  test('an agent of Studio, which every member sees', async () => {
    const agent = await r.m.project()
    expect((await welcome((await join('editor', { kind: 'agent', id: agent })).person))?.start).toMatchObject({ kind: 'agent', studioProjectId: agent, mayWrite: true })
    expect((await welcome((await join('viewer', { kind: 'agent', id: agent })).person))?.start).toMatchObject({ kind: 'agent', studioProjectId: agent, mayWrite: false })
  })

  test('without anything named: who invited them, until they have done something', async () => {
    const { person } = await join('editor')
    expect(await welcome(person)).toEqual({ invitedBy: 'Adam Admin', start: null })
    expect(await welcome(owner)).toBeNull()
    const open = await aSpec('organisation')
    await w.t.admin`update spec_activity set actor_user_id = ${person.userId} where spec_id = ${open.id}`
    expect(await welcome(person)).toBeNull()
  })

  test('what is gone by then, or a full project, does not keep anybody out', async () => {
    const gone = await aSpec()
    const email = `late-${Date.now().toString(36)}@a.test`
    const sent = await invite({ email, role: 'editor', start: { kind: 'spec', id: gone.id } })
    await w.t.admin`update specs set deleted_at = now() where id = ${gone.id}`
    const person = await w.signIn(email)
    // through the page that offers the organisations of an address, which accepts the same invitation
    expect((await w.call(person, 'POST', '/api/v1/me/company/join', { orgId: A })).status).toBe(200)
    expect(sent.status).toBe(201)
    expect([await roleOn(gone.projectId, person), await welcome(person)]).toEqual([null, { invitedBy: 'Adam Admin', start: null }])
  })

  test('the page of the company join gives the same role as the link', async () => {
    const spec = await aSpec()
    const email = `company-${Date.now().toString(36)}@a.test`
    await invite({ email, role: 'editor', start: { kind: 'spec', id: spec.id } })
    const person = await w.signIn(email)
    expect((await w.call(person, 'POST', '/api/v1/me/company/join', { orgId: A })).status).toBe(200)
    expect(await roleOn(spec.projectId, person)).toBe('editor')
    // the invitation led them there: no second message about the role (QAL-1)
    expect(await w.t.admin`select 1 from notifications where user_id = ${person.userId} and type = 'specs.member.added'`).toHaveLength(0)
  })

  test('over once they worked on it, and after a week', async () => {
    const spec = await aSpec()
    const { person } = await join('editor', { kind: 'spec', id: spec.id })
    const other = await join('editor', { kind: 'spec', id: spec.id })
    await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, { userId: person.userId, source: 'person' }, spec.projectId, { name: 'Something else', type: 'feature', flow: 'requirements-first', markdown: { requirements: '# Requirements\n' } }), { userId: person.userId })
    // something else is not what they were invited to see
    expect((await welcome(person))?.start).toMatchObject({ specSlug: spec.slug })
    await w.t.admin`update spec_activity set spec_id = ${spec.id} where actor_user_id = ${person.userId} and spec_id is not null`
    expect(await welcome(person)).toBeNull()
    expect(await welcome(other.person)).not.toBeNull()
    w.clock.now += 7 * DAY + 1_000
    const again = await w.signIn(other.person.email)
    expect(await welcome(again)).toBeNull()
  })
})
