/** The second person of a release (STU-8): who may approve, what makes an approval invalid, and two people at once. Run by `bun run test:platform studio/releases/__tests__/review`. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioProject, StudioSaved } from '@nexgile/platform-client'
import { addMember, uniqueEmail, type Person } from '../../../../test/helpers/two-orgs.ts'
import { DRAFTS, REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { DAY, HEAD, releasesWorld, textOf, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(60_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
beforeAll(async () => {
  r = await releasesWorld('review')
  ;({ A } = r.m.c.members)
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

let names = 0
/** The example under a name of its own, so that no test takes the number of another one. */
const named = (files = REFUND) => files.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: refund-${++names}`) } : file))
const orgUrl = () => `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects`
const say = async (id: string, releaseId: string, step: string, who: Person, body: object = {}) => {
  const report = step === 'approve' ? { report: (await r.get(id, releaseId)).report?.id ?? Bun.randomUUIDv7() } : {}
  return r.call(who, 'POST', id, `/releases/${releaseId}/${step}`, { ...(step !== 'withdraw' && { words: 'So be it.' }), ...report, ...body })
}
/** One more line in the head of the package, written by this person. */
const touch = async (id: string, who: Person, line = `# ${Bun.randomUUIDv7()}`) => r.m.save(id, [{ path: HEAD, content: `${textOf((await r.files(id)).files, HEAD)}${line}\n` }], [], who)
const auditOf = async (id: string) =>
  ((await r.m.w.t.admin`select action, actor_id, details::text as details from audit_events where target_id = ${id} and (action like 'studio.release.%' or action like 'studio.test_report.%') order by occurred_at, id`) as Array<{ action: string; actor_id: string; details: string }>)

describe('a release from the request to the signature', () => {
  test('one person asks, a second one approves, and each step is in the audit log without what they wrote', async () => {
    const id = await r.ready(named())
    await r.haveKey()
    const asked = await r.ask(id, { words: 'The limit is lower now. SECRET-WORDS-1' })
    expect(asked).toMatchObject({ state: 'asked', forTests: false, isOutdated: false, version: '1.0.0', asked: { by: { id: A.editor.userId }, words: 'The limit is lower now. SECRET-WORDS-1' }, reviewed: null, published: null })
    const seen = await r.get(id, asked.id, A.owner)
    expect(seen).toMatchObject({
      release: { id: asked.id }, before: null, editors: { people: [{ person: { id: A.editor.userId }, versions: 1 }], unknown: [] }, report: { result: 'passed', source: 'file', addedBy: { id: A.editor.userId } },
      mayNotReview: null, may: { sign: false, takeBack: false, withdraw: true },
    })
    expect(seen.needs.every(({ ok }) => ok)).toBe(true)
    const approved = await r.approve(id, asked.id, A.owner, { words: 'Read and right. SECRET-WORDS-2' })
    expect(approved).toMatchObject({ state: 'approved', reviewed: { by: { id: A.owner.userId }, words: 'Read and right. SECRET-WORDS-2' } })
    expect((await r.get(id, asked.id, A.admin)).may).toEqual({ sign: true, takeBack: false, withdraw: true })
    expect((await r.get(id, asked.id, A.editor)).may).toEqual({ sign: false, takeBack: false, withdraw: true })
    const published = await r.sign(id, asked.id, A.admin)
    expect(published).toMatchObject({ state: 'published', published: { by: { id: A.admin.userId }, key: 'Acme releases', file: { bytes: expect.any(Number) } } })
    expect(await r.list(id)).toEqual({ releases: [published], next: null })
    const rows = await auditOf(id)
    expect(rows.map(({ action, actor_id: who }) => [action, who])).toEqual([
      ['studio.test_report.added', A.editor.userId], ['studio.release.asked', A.editor.userId], ['studio.release.approved', A.owner.userId], ['studio.release.published', A.admin.userId],
    ])
    expect(JSON.stringify(rows)).not.toContain('SECRET-WORDS')
    expect(JSON.parse(rows[3]!.details)).toMatchObject({ releaseId: asked.id, version: '1.0.0', digest: asked.digest, fileDigest: published.published!.file.digest, forTests: false })
  })

  test('the next one is compared with it, and only who came after it counts as an author', async () => {
    const id = await r.ready(named())
    await r.haveKey()
    const first = await r.ask(id)
    await r.approve(id, first.id)
    await r.sign(id, first.id)
    await r.number(id, '1.1.0', A.admin)
    await r.addReport(id)
    const page = await r.page(id)
    expect(page).toMatchObject({ before: { id: first.id, version: '1.0.0', projectVersion: first.projectVersion }, editors: { people: [{ person: { id: A.admin.userId }, versions: 1 }] }, open: [] })
    const next = await r.ask(id, {}, A.admin)
    expect(await r.get(id, next.id, A.admin)).toMatchObject({ before: { id: first.id }, mayNotReview: 'edited_by_you' })
    // the editor wrote everything before 1.0.0 and nothing since, but their role does not release
    expect(await r.get(id, next.id, A.editor)).toMatchObject({ mayNotReview: 'role' })
    await r.approve(id, next.id, A.owner)
    await r.sign(id, next.id, A.admin)
    expect((await r.list(id)).releases.map(({ version, state }) => [version, state])).toEqual([['1.1.0', 'published'], ['1.0.0', 'published']])
    const [one] = (await r.list(id, '?limit=1')).releases
    expect((await r.list(id, `?limit=1&before=${one!.id}`)).releases.map(({ version }) => version)).toEqual(['1.0.0'])
  })
})

describe('the author does not approve', () => {
  test('by their role, with a second role, as the Owner, or with a token', async () => {
    const id = await r.ready(named())
    const { id: release } = await r.ask(id)
    expect(await r.refused(say(id, release, 'approve', A.editor))).toMatchObject({ status: 403, code: 'forbidden' })
    expect(await r.refused(say(id, release, 'approve', A.viewer))).toMatchObject({ status: 403 })
    // an Editor who wrote nothing of it has no right to release either
    const other = await r.m.w.signIn(`other-${id}@a.test`)
    await addMember(r.m.w, r.m.c.orgA.id, other, 'editor')
    expect(await r.get(id, release, other)).toMatchObject({ mayNotReview: 'role' })
    for (const step of ['approve', 'refuse'] as const) expect(await r.refused(say(id, release, step, other))).toMatchObject({ status: 403, message: expect.not.stringContaining('You wrote') })
    await r.m.w.t.admin`delete from memberships where user_id = ${other.userId}`
    // somebody makes the author an Admin, and then an Owner
    const { orgA } = r.m.c
    for (const role of ['admin', 'owner']) {
      await r.m.w.t.admin`update memberships set role = ${role} where org_id = ${orgA.id} and user_id = ${A.editor.userId}`
      expect(await r.get(id, release, A.editor)).toMatchObject({ mayNotReview: 'edited_by_you' })
      expect(await r.refused(say(id, release, 'approve', A.editor))).toEqual({ status: 403, code: 'forbidden', message: 'You wrote, changed or put in something that is new since the last release, so somebody else has to approve this one.', details: { reason: 'edited_by_you' } })
    }
    await r.m.w.t.admin`update memberships set role = 'editor' where org_id = ${orgA.id} and user_id = ${A.editor.userId}`
    // a token works for no step: nobody signs in with it
    const { report } = await r.get(id, release)
    const answer = await r.m.w.call(null, 'POST', `${orgUrl()}/${id}/releases/${release}/approve`, { words: 'Yes.', report: report!.id }, { authorization: 'Bearer ngp_bccfU9Y6TzxLgPfQWSURq0TWLseUjUA3wYgH11qSwcYva43Xu' })
    expect(answer.status).toBe(401)
    expect((await r.get(id, release)).release.state).toBe('asked')
  })

  test('also when they are the Owner of the organisation, or took over a version that somebody else wrote', async () => {
    const id = await r.ready(named())
    const from = (await r.files(id)).version
    await touch(id, A.admin)
    const back = StudioSaved.parse((await r.m.w.call(A.owner, 'POST', `${orgUrl()}/${id}/versions/${from}/restore`, { base: from + 1, message: 'Back' })).body)
    expect(back.saved).toBe(true)
    const third = await r.m.w.signIn(`third-${id}@a.test`)
    await r.m.w.t.admin`insert into memberships (org_id, user_id, role) values (${r.m.c.orgA.id}, ${third.userId}, 'admin')`
    const { id: release } = await r.ask(id)
    for (const who of [A.owner, A.admin]) expect(await r.refused(say(id, release, 'approve', who))).toMatchObject({ status: 403, details: { reason: 'edited_by_you' } })
    expect((await r.approve(id, release, third)).state).toBe('approved')
    await r.m.w.t.admin`delete from memberships where user_id = ${third.userId}`
  })

  test('a member whom an administrator lets approve: a Viewer approves and does not sign, and an author stays refused', async () => {
    const { orgA } = r.m.c
    const lead = await r.m.w.signIn(uniqueEmail('finance-lead'))
    await addMember(r.m.w, orgA.id, lead, 'viewer')
    const let_ = (who: Person, studioApprover: boolean) => r.m.w.call(A.admin, 'PATCH', `/api/v1/orgs/${orgA.id}/members/${who.userId}`, { studioApprover })
    const id = await r.ready(named())
    await r.haveKey()
    const { id: release } = await r.ask(id)
    expect(await r.get(id, release, lead)).toMatchObject({ mayNotReview: 'role' })
    expect((await r.page(id, A.owner)).approvers.map(({ person }) => person.id)).not.toContain(lead.userId)
    for (const who of [lead, A.editor]) expect((await let_(who, true)).status).toBe(200)

    // the page names them with their role, those who may approve this one first, and the author still does not approve
    const { approvers } = await r.page(id, lead)
    expect(approvers.find(({ person }) => person.id === lead.userId)).toEqual({ person: { id: lead.userId, name: expect.anything() }, role: 'viewer', versions: 0 })
    expect(approvers.at(-1)).toMatchObject({ person: { id: A.editor.userId }, role: 'editor', versions: 1 })
    expect(await r.get(id, release, A.editor)).toMatchObject({ mayNotReview: 'edited_by_you' })
    expect(await r.refused(say(id, release, 'approve', A.editor))).toMatchObject({ status: 403, details: { reason: 'edited_by_you' } })
    // it waits on their page Home, and they are told of the next request
    const waits = await r.m.w.call(lead, 'GET', `/api/v1/orgs/${orgA.id}/home`)
    expect(waits.body.waiting).toContainEqual(expect.objectContaining({ kind: 'release', step: 'approve', releaseId: release }))

    expect(await r.get(id, release, lead)).toMatchObject({ mayNotReview: null, may: { sign: false, takeBack: false, withdraw: false } })
    expect((await r.approve(id, release, lead)).reviewed!.by!.id).toBe(lead.userId)
    expect(await r.refused(r.call(lead, 'POST', id, `/releases/${release}/sign`, { keyId: Bun.randomUUIDv7() }))).toMatchObject({ status: 403 })
    // an approval stays when the right goes, as it does when an Admin leaves
    for (const who of [lead, A.editor]) expect((await let_(who, false)).status).toBe(200)
    expect((await r.get(id, release, lead)).release.state).toBe('approved')
    expect((await r.sign(id, release, A.admin)).state).toBe('published')
    await r.m.w.t.admin`delete from memberships where user_id = ${lead.userId}`
  })

  test('versions from Git whose author nobody knows: the reviewer says that they wrote none, and is not the one who asked', async () => {
    const id = await r.ready(named())
    const version = await touch(id, A.editor)
    await r.m.w.t.admin`update studio_versions set created_by = null, made_by = 'git' where project_id = ${id} and version = ${version}`
    await r.addReport(id)
    const { id: release } = await r.ask(id, {}, A.admin)
    expect(await r.get(id, release, A.admin)).toMatchObject({ editors: { unknown: [version] }, mayNotReview: 'asked_by_you' })
    expect(await r.refused(say(id, release, 'approve', A.admin, { wroteNone: true }))).toMatchObject({ status: 403, details: { reason: 'asked_by_you' } })
    expect(await r.conflict(say(id, release, 'approve', A.owner))).toMatchObject({ reason: 'someone_has_to_say', message: expect.stringContaining(`version ${version}`) })
    expect((await r.approve(id, release, A.owner, { wroteNone: true })).state).toBe('approved')
    expect(JSON.parse((await auditOf(id)).at(-1)!.details)).toMatchObject({ unknownWriters: 1 })
  })

  test('approving needs a sign-in of the last 15 minutes, and refusing does not', async () => {
    const id = await r.ready(named())
    const { id: release } = await r.ask(id)
    const { report } = await r.get(id, release)
    r.m.w.clock.now += 16 * 60_000
    const late = await r.call(A.admin, 'POST', id, `/releases/${release}/approve`, { words: 'Yes.', report: report!.id })
    expect([late.status, late.body.error.code]).toEqual([401, 'reauth_required'])
    expect((await r.get(id, release)).release.state).toBe('asked')
    const admin = await r.fresh(A.admin)
    expect((await r.approve(id, release, admin)).state).toBe('approved')
    expect((await say(id, release, 'refuse', A.owner)).status).toBe(200)
    for (const who of ['owner', 'admin'] as const) A[who] = await r.fresh(A[who])
  })
})

describe('a change after the review', () => {
  test('makes it invalid: it is not approved, not signed, and the next request takes its place', async () => {
    const id = await r.ready(named())
    await r.haveKey()
    const first = await r.ask(id)
    const files = (await r.files(id)).version
    await touch(id, A.editor)
    expect(await r.get(id, first.id)).toMatchObject({ release: { state: 'asked', isOutdated: true }, needs: [], mayNotReview: 'not_open' })
    expect(await r.conflict(r.call(A.admin, 'POST', id, `/releases/${first.id}/approve`, { words: 'Yes.', report: Bun.randomUUIDv7() }))).toMatchObject({ reason: 'outdated', version: files + 1, release: { isOutdated: true } })
    await r.addReport(id)
    const second = await r.ask(id)
    expect((await r.list(id)).releases.map(({ id: one, state }) => [one, state])).toEqual([[second.id, 'asked'], [first.id, 'withdrawn']])
    await r.approve(id, second.id)
    // one byte after the approval
    await touch(id, A.owner)
    expect((await r.page(id)).open).toMatchObject([{ id: second.id, state: 'approved', isOutdated: true }])
    const { key } = await r.key()
    expect(await r.conflict(r.call(A.owner, 'POST', id, `/releases/${second.id}/sign`, { keyId: key!.id }))).toMatchObject({ reason: 'outdated', message: expect.stringContaining('Ask for a new release') })
    expect((await r.call(A.owner, 'GET', id, `/releases/${second.id}/file`)).status).toBe(404)
    // exactly the approved files again: then it is what the second person saw
    expect((await r.m.w.call(A.editor, 'POST', `${orgUrl()}/${id}/versions/${files + 1}/restore`, { base: files + 2, message: 'Back' })).status).toBe(200)
    expect((await r.sign(id, second.id)).state).toBe('published')
  })

  test('what time or somebody else did in between stops the signature too', async () => {
    const id = await r.approved(named())
    await r.haveKey()
    await r.addReport(id, { at: new Date(r.m.w.clock.now - 89 * DAY) })
    const { id: release } = await r.ask(id)
    await r.approve(id, release)
    r.m.w.clock.now += 2 * DAY
    for (const who of ['owner', 'admin', 'editor', 'viewer'] as const) A[who] = await r.fresh(A[who])
    const { key } = await r.key()
    const sign = () => r.call(A.owner, 'POST', id, `/releases/${release}/sign`, { keyId: key!.id })
    expect(await r.conflict(sign())).toMatchObject({ reason: 'not_ready', needs: [{ code: 'tests', reasons: [{ code: 'too_old' }] }] })
    // a newer report does not repair the one that was approved, and the page says what does
    const askAgain = 'withdraw the request and ask again, so that somebody approves the release with it.'
    const reasons = async (of: string) => ((await r.get(id, of)).needs.find(({ code }) => code === 'tests') as { reasons: Array<{ message: string }> }).reasons.map(({ message }) => message)
    expect(await reasons(release)).toEqual([expect.stringContaining(askAgain)])
    await r.addReport(id)
    expect(await r.missing(id)).toEqual([])
    expect(await r.conflict(sign())).toMatchObject({ reason: 'not_ready', needs: [{ code: 'tests', message: expect.stringContaining(askAgain) }] })
    expect(await reasons(release)).toEqual([expect.stringContaining(askAgain)])
    expect((await say(id, release, 'withdraw', A.editor)).status).toBe(200)
    const { id: again } = await r.ask(id)
    await r.approve(id, again)
    // the tests ran once more with these files, and one failed
    await r.addReport(id, { failed: ['small-refund'] })
    expect(await r.conflict(r.call(A.owner, 'POST', id, `/releases/${again}/sign`, { keyId: key!.id }))).toMatchObject({ reason: 'not_ready', needs: [{ code: 'tests', reasons: [{ code: 'failed' }] }] })
    // here new tests are enough
    expect(await reasons(again)).toEqual([expect.not.stringContaining('ask again')])
    await r.addReport(id)
    expect((await r.sign(id, again)).state).toBe('published')
  })

  test('the reviewer approves the report that they saw, and asks for the version that they saw', async () => {
    const id = await r.ready(named())
    const { id: release } = await r.ask(id)
    const old = (await r.get(id, release)).report!.id
    await r.addReport(id)
    expect(await r.conflict(r.call(A.admin, 'POST', id, `/releases/${release}/approve`, { words: 'Yes.', report: old }))).toMatchObject({ reason: 'report_changed' })
    const { version } = await r.files(id)
    await say(id, release, 'withdraw', A.editor)
    expect(await r.conflict(r.call(A.editor, 'POST', id, '/releases', { version: version - 1, words: 'New.' }))).toMatchObject({ reason: 'newer_version', version })
  })
})

describe('two people at once', () => {
  test('two reviewers: one decides, and the other one hears who', async () => {
    const id = await r.ready(named())
    const { id: release } = await r.ask(id)
    const answers = await Promise.all([say(id, release, 'approve', A.owner), say(id, release, 'approve', A.admin)])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    const winner = answers.find(({ status }) => status === 200)!.body.reviewed.by
    const { details, message } = answers.find(({ status }) => status === 409)!.body.error
    expect([details.reason, details.release.reviewed.by, message]).toEqual(['not_open', winner, `${winner.name} has approved this release already.`])
    expect((await auditOf(id)).filter(({ action }) => action === 'studio.release.approved')).toHaveLength(1)
  })

  test('one says yes and the other one no: the first counts, and a no after a yes ends it', async () => {
    const id = await r.ready(named())
    const { id: release } = await r.ask(id)
    const [yes, no] = await Promise.all([say(id, release, 'approve', A.owner), say(id, release, 'refuse', A.admin)])
    // a refusal is also possible after the approval, as long as nobody signed
    expect(no!.status).toBe(200)
    expect([200, 409]).toContain(yes!.status)
    expect((await r.get(id, release)).release).toMatchObject({ state: 'refused', reviewed: { by: { id: A.admin.userId }, words: 'So be it.' } })
    expect(await r.conflict(say(id, release, 'refuse', A.owner))).toMatchObject({ reason: 'not_open', message: expect.stringContaining('has refused this release already') })
    // a refused one is no obstacle for the next request
    expect((await r.ask(id)).state).toBe('asked')
  })

  test('two requests for the same version, and two signatures', async () => {
    const id = await r.ready(named())
    await r.haveKey()
    const { version } = await r.files(id)
    const ask = (who: Person) => r.call(who, 'POST', id, '/releases', { version, words: 'New.' })
    const answers = await Promise.all([ask(A.editor), ask(A.admin)])
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409])
    const { body } = answers.find(({ status }) => status === 201)!
    expect(answers.find(({ status }) => status === 409)!.body.error.details).toMatchObject({ reason: 'already_asked', release: { id: body.id } })
    await r.approve(id, body.id)
    const { key } = await r.key()
    const signed = await Promise.all([A.owner, A.admin].map((who) => r.call(who, 'POST', id, `/releases/${body.id}/sign`, { keyId: key!.id })))
    expect(signed.map(({ status }) => status).sort()).toEqual([200, 409])
  })
})

describe('the second person goes', () => {
  const roleOf = (person: Person, role: string) => r.m.w.call(A.owner, 'PATCH', `/api/v1/orgs/${r.m.c.orgA.id}/members/${person.userId}`, { role })
  /** Somebody new, who alone can approve: everybody else with the right has changed something. */
  async function onlyOne(name: string): Promise<{ id: string; person: Person }> {
    const id = await r.approved(named())
    await touch(id, A.owner)
    await touch(id, A.admin)
    await r.addReport(id)
    await r.haveKey()
    const person = await r.m.w.signIn(`${name}-${Date.now().toString(36)}@acme.test`)
    await addMember(r.m.w, r.m.c.orgA.id, person, 'admin')
    return { id, person }
  }
  const personNeed = async (id: string) => (await r.page(id)).needs.find(({ code }) => code === 'second_person')

  test('after the approval, with the right or for good: what they approved can be signed', async () => {
    const { id, person } = await onlyOne('bea')
    const { id: release } = await r.ask(id)
    await r.approve(id, release, person)
    expect(await personNeed(id)).toEqual({ code: 'second_person', ok: true, message: '', people: 0 })
    expect((await roleOf(person, 'viewer')).status).toBe(200)
    expect((await r.get(id, release, A.owner)).needs.filter(({ ok }) => !ok)).toEqual([])
    expect((await r.m.w.call(A.owner, 'DELETE', `/api/v1/orgs/${r.m.c.orgA.id}/members/${person.userId}`)).status).toBe(204)
    expect(await r.missing(id)).toEqual([])
    // everything else is still looked at: one more line, and nobody has approved that
    await touch(id, A.editor)
    const { key } = await r.key()
    expect(await r.conflict(r.call(A.owner, 'POST', id, `/releases/${release}/sign`, { keyId: key!.id }))).toMatchObject({ reason: 'outdated' })
    expect(await personNeed(id)).toMatchObject({ ok: false, people: 0 })
    expect((await r.m.w.call(A.editor, 'POST', `${orgUrl()}/${id}/versions/${(await r.files(id)).version - 1}/restore`, { base: (await r.files(id)).version, message: 'Back' })).status).toBe(200)
    expect(await r.sign(id, release)).toMatchObject({ state: 'published', reviewed: { by: { id: person.userId, name: null } } })
  })

  test('before the approval: the page says that nobody can approve it, and whoever lost the right cannot', async () => {
    const { id, person } = await onlyOne('ben')
    const { id: release } = await r.ask(id)
    expect((await r.get(id, release, person)).mayNotReview).toBeNull()
    expect((await roleOf(person, 'editor')).status).toBe(200)
    expect((await r.get(id, release, person)).mayNotReview).toBe('role')
    expect((await say(id, release, 'approve', person)).status).toBe(403)
    expect((await r.get(id, release)).needs.filter(({ ok }) => !ok)).toMatchObject([{ code: 'second_person', message: expect.stringContaining('Invite another Owner or Admin') }])
    // the right comes back, and the request is still there
    expect((await roleOf(person, 'admin')).status).toBe(200)
    expect((await r.approve(id, release, person)).state).toBe('approved')
  })
})

describe('an answer that got lost', () => {
  test('the same press again is the same step: it gets the answer of then, and the step happened once', async () => {
    const id = await r.ready(named())
    const { key } = await r.haveKey()
    const send = (who: Person, releaseId: string, step: string, body: object | undefined, press: string) =>
      r.m.w.call(who, 'POST', `${orgUrl()}/${id}/releases/${releaseId}/${step}`, body, { 'Idempotency-Key': press })
    /** Twice with one key. */
    const twice = async (who: Person, releaseId: string, step: string, body: object | undefined, state: string) => {
      const press = crypto.randomUUID()
      const [first, again] = [await send(who, releaseId, step, body, press), await send(who, releaseId, step, body, press)]
      expect([first.status, first.body.state, again.status, again.body, again.headers.get('Idempotent-Replayed')]).toEqual([200, state, 200, first.body, 'true'])
    }
    /** A new press of somebody who did not see that it is done. */
    const refused = (who: Person, releaseId: string, step: string, body: object) => r.conflict(send(who, releaseId, step, body, crypto.randomUUID()))
    const first = await r.ask(id)
    await twice(A.editor, first.id, 'withdraw', undefined, 'withdrawn')
    const second = await r.ask(id)
    await twice(A.admin, second.id, 'refuse', { words: 'Too high.' }, 'refused')
    const third = await r.ask(id)
    await twice(A.admin, third.id, 'approve', { words: 'Read and right.', report: (await r.get(id, third.id)).report!.id }, 'approved')
    await twice(A.owner, third.id, 'sign', { keyId: key!.id }, 'published')
    await twice(A.owner, third.id, 'take-back', { words: 'The limit is wrong.' }, 'taken_back')
    expect(await refused(A.owner, third.id, 'take-back', { words: 'The limit is wrong.' })).toMatchObject({ reason: 'not_open' })
    expect(await refused(A.owner, third.id, 'sign', { keyId: key!.id })).toMatchObject({ reason: 'not_open' })
    const steps = (await auditOf(id)).map(({ action }) => action).filter((action) => action !== 'studio.release.asked' && action.startsWith('studio.release.'))
    expect(steps).toEqual(['withdrawn', 'refused', 'approved', 'published', 'taken_back'].map((step) => `studio.release.${step}`))
  })

  test('the key belongs to who pressed: somebody else with the same one decides for themselves', async () => {
    const id = await r.ready(named())
    const { id: release } = await r.ask(id)
    const press = { 'Idempotency-Key': crypto.randomUUID() }
    const refuse = (who: Person) => r.m.w.call(who, 'POST', `${orgUrl()}/${id}/releases/${release}/refuse`, { words: 'No.' }, press)
    expect((await refuse(A.admin)).status).toBe(200)
    expect(await r.conflict(refuse(A.owner))).toMatchObject({ reason: 'not_open', release: { reviewed: { by: { id: A.admin.userId } } } })
  })
})

describe('without a second person', () => {
  test('only for tests: an Owner or Admin releases a draft, and nobody else does', async () => {
    const id = await r.m.project(named(DRAFTS.map((file) => (file.path.startsWith('ontology/') ? { ...file, content: file.content.replace(/^state: draft$/m, 'state: approved') } : file))))
    await r.haveKey()
    // the longest number that a draft can have, near enough
    const number = ['0.1.0-draft', ...Array.from({ length: 5 }, () => 'a'.repeat(40))].join('.')
    await r.number(id, number)
    expect(await r.missing(id)).toEqual(['map', 'tests', 'number'])
    const { version } = await r.files(id)
    const ask = { version, words: 'To look at it in the test area.', forTests: true }
    expect(await r.refused(r.call(A.editor, 'POST', id, '/releases', ask))).toMatchObject({ status: 403 })
    const release = await r.ask(id, ask, A.admin)
    expect(release).toMatchObject({ state: 'approved', forTests: true, reviewed: null, version: number })
    expect(await r.get(id, release.id, A.admin)).toMatchObject({ report: null, needs: [{ code: 'check', ok: true }, { code: 'number', ok: true }, { code: 'key', ok: true }], mayNotReview: 'not_open', may: { sign: true } })
    // it does not count as a release that somebody looked at
    expect((await r.sign(id, release.id, A.admin)).state).toBe('published')
    expect((await auditOf(id)).map(({ action, details }) => [action, JSON.parse(details).version])).toEqual(['asked', 'published'].map((step) => [`studio.release.${step}`, number.slice(0, 200)]))
    expect(await r.page(id)).toMatchObject({ before: null, editors: { people: [{ person: { id: A.editor.userId }, versions: 2 }] } })
  })

  test('a personal space', async () => {
    const ada = await r.m.w.signIn(`ada-${Date.now().toString(36)}@alone.test`)
    const space = (await r.m.w.call(ada, 'POST', '/api/v1/me/personal-space')).body.org.id as string
    const base = `/api/v1/orgs/${space}/studio`
    const { id } = StudioProject.parse((await r.m.w.call(ada, 'POST', `${base}/projects`, { title: 'Mine', files: REFUND })).body)
    const page = (await r.m.w.call(ada, 'GET', `${base}/projects/${id}/release`)).body
    expect(page.needs.find((need: { code: string }) => need.code === 'second_person')).toMatchObject({ ok: false, people: 0, message: expect.stringContaining('You are alone in your personal space') })
    expect(page.may).toEqual({ ask: true, askForTests: true, addReport: true, allow: false })
    expect((await r.m.w.call(ada, 'POST', `${base}/projects/${id}/releases`, { version: 1, words: 'Alone.' })).status).toBe(409)
    const key = (await r.m.w.call(ada, 'POST', `${base}/signing/key`, { heldBy: 'studio', name: 'Ada', instead: null })).body.key
    const release = (await r.m.w.call(ada, 'POST', `${base}/projects/${id}/releases`, { version: 1, words: 'Alone.', forTests: true })).body
    expect((await r.m.w.call(ada, 'POST', `${base}/projects/${id}/releases/${release.id}/sign`, { keyId: key.id })).body).toMatchObject({ state: 'published', forTests: true })
  })

  test('an organisation of one person', async () => {
    const solo = await r.m.w.signIn(`solo-${Date.now().toString(36)}@alone.test`)
    const org = (await r.m.w.call(solo, 'POST', '/api/v1/orgs', { name: 'Solo', slug: `solo-${Date.now().toString(36)}` })).body.org.id as string
    const { id } = StudioProject.parse((await r.m.w.call(solo, 'POST', `/api/v1/orgs/${org}/studio/projects`, { title: 'Mine', files: REFUND })).body)
    const page = (await r.m.w.call(solo, 'GET', `/api/v1/orgs/${org}/studio/projects/${id}/release`)).body
    expect(page.needs.find((need: { code: string }) => need.code === 'second_person')).toMatchObject({ ok: false, people: 0, message: expect.stringContaining('Invite another Owner or Admin, make a member a Studio approver (Settings, Members), or release it for tests only') })
  })
})

test('nobody of another organisation sees or decides anything, and a viewer only looks', async () => {
  const id = await r.ready(named())
  const { id: release } = await r.ask(id)
  const { B } = r.m.c.members
  for (const [method, rest] of [['GET', '/release'], ['GET', '/releases'], ['GET', `/releases/${release}`], ['POST', `/releases/${release}/refuse`]] as const) {
    expect((await r.call(B.owner, method, id, rest, method === 'POST' ? { words: 'No.' } : undefined)).status).toBe(404)
  }
  expect((await r.page(id, A.viewer)).may).toEqual({ ask: false, askForTests: false, addReport: false, allow: false })
  for (const step of ['refuse', 'withdraw']) expect(await r.refused(say(id, release, step, A.viewer))).toMatchObject({ status: 403 })
  // twice the same click
  for (const _ of [1, 2]) expect((await say(id, release, 'withdraw', A.editor)).status).toBe(200)
  expect(await r.conflict(say(id, release, 'refuse', A.owner))).toMatchObject({ reason: 'not_open', message: 'This request was withdrawn.' })
})
