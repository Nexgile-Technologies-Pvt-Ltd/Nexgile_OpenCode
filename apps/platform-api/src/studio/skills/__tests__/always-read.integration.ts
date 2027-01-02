/**
 * LIB-3 (#2078) on PostgreSQL through platform-api: agents that read a text always, and texts that the organisation proposes for new projects.
 * Run by `bun run test:platform studio/skills` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { checkPackage } from '@nexgile/agent-spec/check'
import { bytesOfWords, readPackage, valueOfFile } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { ORG_ROLES, STUDIO_SKILL_LIMITS, StudioPackage, StudioProject, type StudioProjectCreate, StudioTextList } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { oneAfterTheOther } from '../../../../test/helpers/at-once.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { byHand, errorOf, LETTERS, skillsWorld, textOf, type SkillsWorld } from './skills-world.ts'

setDefaultTimeout(120_000)

let s: SkillsWorld
beforeAll(async () => { s = await skillsWorld('always') }, 120_000)
beforeEach(async () => {
  s.w.clock.now += 61_000
  await s.flag(true)
  await s.w.t.admin`delete from studio_texts where org_id = ${s.A}`
  await s.w.t.admin`delete from studio_projects where org_id = ${s.A}`
})
afterAll(() => s?.close(), 60_000)

const AGENT = 'agents/request-reader.yaml'
const reason = (answer: { body: unknown }) => errorOf(answer).details?.reason
const filesIn = async (projectId: string, who: Person = s.c.members.A.viewer) => {
  const { version } = StudioProject.parse((await s.w.call(who, 'GET', `${s.base}/projects/${projectId}`)).body)
  return new Map(StudioPackage.parse((await s.w.call(who, 'GET', `${s.base}/projects/${projectId}/versions/${version}/package`)).body).files.map(({ path, content }) => [path, content]))
}
const listsIn = (files: ReadonlyMap<string, string>, path = AGENT) => {
  const { skills, always_read: always } = valueOfFile(path, bytesOfWords(files.get(path)!)) as { skills?: string[]; always_read?: string[] }
  return { skills, always }
}
const change = (id: string, body: unknown, who: Person = s.c.members.A.editor) => s.w.call(who, 'PATCH', `${s.base}/skills/${id}`, body)
const text = (name: string, title: string) => ({ title, name, given: byHand({ 'SKILL.md': textOf(name, `What ${title} says.`, `# ${title}\n\nShort sentences.\n`) }) })
/** Two that are proposed, the first to be read always, and one that is not. */
async function library() {
  const [writing, letters, other] = [await s.open(text('how-we-write', 'How we write')), await s.open(), await s.open(text('our-products', 'Our products'))]
  expect((await change(writing.skill.id, { proposed: 'always' })).status).toBe(200)
  expect((await change(letters.skill.id, { proposed: 'when_needed' })).status).toBe(200)
  return { writing: writing.skill.id, letters: letters.skill.id, other: other.skill.id }
}
const ready = async () => [...(await filesIn(await s.leave()))].map(([path, content]) => ({ path, content }))
const made = (answer: Awaited<ReturnType<typeof make>>) => {
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([201, expect.any(String)])
  return StudioProject.parse(answer.body)
}
const make = (body: Partial<StudioProjectCreate>, who: Person = s.c.members.A.editor) => s.w.call(who, 'POST', `${s.base}/projects`, { title: 'New', ...body })

describe('an agent of a project', () => {
  test('reads a text always, after what it always reads already, and comments in its file stay', async () => {
    const project = await s.leave()
    const [writing, products] = [await s.open(text('how-we-write', 'How we write')), await s.open(text('our-products', 'Our products'))]
    const before = await filesIn(project)
    const saved = await s.took(project, writing.skill.id, { always: ['request-reader'] })
    await s.took(project, products.skill.id, { always: ['request-reader'] })
    const files = await filesIn(project)
    expect(listsIn(files).always).toEqual(['how-we-write', 'our-products'])
    expect(listsIn(files).skills).toEqual(listsIn(before).skills)
    for (const comment of before.get(AGENT)!.split('\n').filter((line) => line.trim().startsWith('#'))) expect(files.get(AGENT)).toContain(comment)
    expect(checkPackage(new Map([...files].map(([path, content]) => [path, bytesOfWords(content)]))).ok).toBe(true)
    expect(await auditRows(s.w.t.admin, s.A, 'studio.text.taken')).toEqual(expect.arrayContaining([expect.objectContaining({ details: expect.objectContaining({ agents: 1, always: 1, version: saved.version.version }) })]))
  })

  test('that opens it when it needs it can read it always from now on; the other way is no accident of this request', async () => {
    const project = await s.leave()
    const { skill: { id } } = await s.open(text('how-we-write', 'How we write'))
    await s.took(project, id, { agents: ['request-reader'] })
    expect(listsIn(await filesIn(project)).skills).toContain('how-we-write')
    // named in both lists: always
    await s.took(project, id, { agents: ['request-reader'], always: ['request-reader'] })
    const moved = listsIn(await filesIn(project))
    expect([moved.always, moved.skills?.includes('how-we-write') ?? false]).toEqual([['how-we-write'], false])
    const again = await s.took(project, id, { agents: ['request-reader'] })
    expect(again.saved).toBe(false)
    expect(listsIn(await filesIn(project)).always).toEqual(['how-we-write'])
  })

  test('nothing half is written: an agent that is not there, one that nobody can read, and a viewer', async () => {
    const project = await s.leave()
    const { skill: { id } } = await s.open(text('how-we-write', 'How we write'))
    expect(reason(await s.take(project, id, { always: ['nobody'] }))).toBe('no_agent')
    expect((await s.take(project, id, { always: ['request-reader'] }, s.c.members.A.viewer)).status).toBe(403)
    const files = await filesIn(project)
    await s.w.call(s.c.members.A.editor, 'POST', `${s.base}/projects/${project}/versions`, { base: 1, files: [{ path: AGENT, content: `${files.get(AGENT)}\nalways_read: how-we-write\n` }] })
    expect(reason(await s.take(project, id, { always: ['request-reader'] }))).toBe('broken_agent')
    expect((await filesIn(project)).has('skills/how-we-write/SKILL.md')).toBe(false)
  })

  test('not before the library is open', async () => {
    const project = await s.leave()
    const { skill: { id } } = await s.open(text('how-we-write', 'How we write'))
    await s.flag(false)
    const refused = await s.w.call(s.c.members.A.editor, 'POST', `${s.base}/projects/${project}/texts/take`, { textId: id, version: 1, base: 1, always: ['request-reader'] })
    expect([refused.status, errorOf(refused).code]).toEqual([403, 'feature_disabled'])
    expect((await s.w.call(s.c.members.A.editor, 'POST', `${s.base}/projects/${project}/texts/take`, { textId: id, version: 1, base: 1, agents: ['request-reader'] })).status).toBe(200)
  })
})

describe('texts for new projects', () => {
  test('are proposed by those who may change the text, and by nobody else', async () => {
    const { skill: { id } } = await s.open()
    for (const role of ORG_ROLES) expect([role, (await change(id, { proposed: 'always' }, s.c.members.A[role as keyof typeof s.c.members.A])).status]).toEqual([role, ['owner', 'admin', 'editor'].includes(role) ? 200 : 403])
    for (const person of Object.values(s.c.members.B)) expect((await change(id, { proposed: null }, person)).status).toBe(404)
    expect((await s.get(id)).skill.proposed).toBe('always')
    const { texts } = StudioTextList.parse((await s.w.call(s.c.members.A.viewer, 'GET', `${s.base}/texts`)).body)
    expect(texts.map(({ proposed }) => proposed)).toEqual(['always'])
    expect((await change(id, { proposed: null })).status).toBe(200)
    expect((await s.get(id)).skill.proposed).toBeUndefined()
    expect((await auditRows(s.w.t.admin, s.A, 'studio.skill.shared')).map(({ details }) => (details as { proposed?: string }).proposed)).toEqual(expect.arrayContaining(['always', 'no']))
  })

  test('only one that all projects may take: whoever names the projects takes it back', async () => {
    const { skill: { id } } = await s.open()
    await change(id, { proposed: 'when_needed' })
    expect((await change(id, { audience: 'projects', projects: [] })).status).toBe(200)
    expect((await s.get(id)).skill.proposed).toBeUndefined()
    expect(reason(await change(id, { proposed: 'always' }))).toBe('not_for_everybody')
    expect((await change(id, { audience: 'everybody', proposed: 'always' })).status).toBe(200)
    expect((await s.get(id)).skill.proposed).toBe('always')
  })

  test('at most a hundred, also when two people take the last place at the same moment', async () => {
    await s.w.t.admin`
      with made as (insert into studio_texts (id, org_id, name, version, proposed) select gen_random_uuid(), ${s.A}, 'old-' || i, 1, 'when_needed' from generate_series(1, ${STUDIO_SKILL_LIMITS.proposed - 1}) i returning id, org_id, name)
      insert into studio_text_versions (org_id, text_id, version, title, description, file, sha256, characters, written_at)
      select org_id, id, 1, name, 'x', E'---\nname: ' || name || E'\ndescription: x\n---\n\nx\n', encode(sha256(name::bytea), 'hex'), 1, now() from made`
    const [one, two] = [(await s.open(text('how-we-write', 'How we write'))).skill.id, (await s.open(text('our-products', 'Our products'))).skill.id]
    const answers = await Promise.all([one, two].map((id) => change(id, { proposed: 'always' })))
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 422])
    expect(errorOf(answers.find(({ status }) => status !== 200)!)).toMatchObject({ code: 'limit_reached', details: { limit: 'studio_proposed_texts', max: STUDIO_SKILL_LIMITS.proposed } })
    // the one that is proposed can be read in another way, and taken back
    const id = answers[0]!.status === 200 ? one : two
    expect((await change(id, { proposed: 'when_needed' })).status).toBe(200)
    expect((await change(id, { proposed: null })).status).toBe(200)
    expect((await change(id === one ? two : one, { proposed: 'always' })).status).toBe(200)
  })

  test('an agent always reads at most twenty: one more is refused before anything is made, and as one to open when needed it comes', async () => {
    const { writing } = await library()
    const names = Array.from({ length: PACKAGE_LIMITS.alwaysRead }, (_, at) => `rule-${at + 1}`)
    const files = (await ready()).map((file) => (file.path === AGENT ? { ...file, content: `${file.content.trimEnd()}\nalways_read: [${names.join(', ')}]\n` } : file))
      .concat(names.map((name) => ({ path: `skills/${name}/SKILL.md`, content: textOf(name, 'x', 'Short.\n') })))
    const refused = await make({ files, texts: [{ textId: writing, version: 1, read: 'always' }] })
    expect(errorOf(refused)).toMatchObject({ code: 'limit_reached', details: { limit: 'studio_always_read', max: PACKAGE_LIMITS.alwaysRead, file: AGENT } })
    const project = made(await make({ files }))
    const taken = await s.take(project.id, writing, { always: ['request-reader'] })
    expect(errorOf(taken)).toMatchObject({ code: 'limit_reached', details: { limit: 'studio_always_read' } })
    const later = made(await make({ files, texts: [{ textId: writing, version: 1, read: 'when_needed' }] }))
    expect(listsIn(await filesIn(later.id))).toEqual({ always: names, skills: expect.arrayContaining(['how-we-write']) })
  })

  test('come while somebody closes a unit, or takes me out: neither stops the other', async () => {
    const { writing } = await library()
    const orgId = s.c.orgA.id
    const files = await ready()
    const start = () => make({ files, texts: [{ textId: writing, version: 1, read: 'always' }] })
    made(await oneAfterTheOther(s.w, (tx) => tx`select pg_advisory_xact_lock(hashtextextended(${`org-units:${orgId}`}, 0))`, start, (tx) => tx`update studio_texts set unit_id = null where org_id = ${orgId}`))
    made(await oneAfterTheOther(s.w, (tx) => tx`select 1 from memberships where org_id = ${orgId} for update`, start, (tx) => tx`update studio_texts set owner_id = null where org_id = ${orgId}`))
  })

  test('come with the first version, all their files, and all agents read them as it was proposed', async () => {
    const { writing, letters } = await library()
    const files = await ready()
    const answer = await make({ files, texts: [{ textId: writing, version: 1, read: 'always' }, { textId: letters, version: 1, read: 'when_needed' }] })
    const project = made(answer)
    expect(project.version).toBe(1)
    const now = await filesIn(project.id)
    for (const path of now.keys()) if (/^agents\//.test(path)) expect([path, listsIn(now, path).always, listsIn(now, path).skills?.includes('refund-letters')]).toEqual([path, ['how-we-write'], true])
    expect([...now.keys()].filter((path) => path.startsWith('skills/refund-letters/')).sort()).toEqual(Object.keys(LETTERS).map((path) => `skills/refund-letters/${path}`).sort())
    expect(checkPackage(new Map([...now].map(([path, content]) => [path, bytesOfWords(content)]))).ok).toBe(true)
    // the list of the project says which ones are proposed, also of one that it does not have
    const { body: { texts } } = await s.w.call(s.c.members.A.viewer, 'GET', `${s.base}/projects/${project.id}/texts`) as unknown as { body: { texts: Array<{ text: { name: string; proposed?: string } }> } }
    expect(texts.map(({ text: { name, proposed } }) => [name, proposed]).sort()).toEqual([['how-we-write', 'always'], ['our-products', undefined], ['refund-letters', 'when_needed']])
    // the page of the project knows which version it has, so a newer one is offered there
    expect([await s.has(project.id, writing), await s.has(project.id, letters)]).toEqual(['1', '1'])
    await s.wrote(writing, 1, { 'SKILL.md': textOf('how-we-write', 'What How we write says.', '# How we write\n\nShorter sentences.\n') })
    await s.approved(writing, 2)
    expect([await s.has(project.id, writing), (await filesIn(project.id)).get('skills/how-we-write/SKILL.md')]).toEqual(['1', now.get('skills/how-we-write/SKILL.md')])
    expect((await auditRows(s.w.t.admin, s.A, 'studio.text.taken')).filter(({ details }) => (details as { projectId: string }).projectId === project.id)).toHaveLength(2)
  })

  test('keep their writers: none of them approves the first release', async () => {
    const { skill: { id } } = await s.taken(text('how-we-write', 'How we write'), s.other)
    await s.approved(id, 1)
    const project = made(await make({ files: await ready(), texts: [{ textId: id, version: 1, read: 'always' }] }))
    const [{ writers }] = await s.w.t.admin<[{ writers: string[] }]>`select written_by as writers from studio_versions where project_id = ${project.id}`
    expect(writers).toContain(s.other.userId)
  })

  test('an empty project has them too, and an agent that nobody can read is left as it is', async () => {
    const { writing } = await library()
    const texts = [{ textId: writing, version: 1, read: 'always' as const }]
    const empty = made(await make({ texts }))
    expect([...(await filesIn(empty.id)).keys()]).toEqual(['skills/how-we-write/SKILL.md'])
    const broken = { path: 'agents/half.yaml', content: 'id: half\nskills: all-of-them\n' }
    const now = await filesIn(made(await make({ files: [broken], texts })).id)
    expect([now.get(broken.path), now.has('skills/how-we-write/SKILL.md')]).toEqual([broken.content, true])
  })

  test('nothing is made when one of them cannot come', async () => {
    const { writing, other } = await library()
    const count = async () => (await s.w.t.admin<[{ n: number }]>`select count(*)::int as n from studio_projects where org_id = ${s.A}`)[0].n
    const waits = await s.taken(text('new-one', 'New one'))
    await change(other, { audience: 'projects', projects: [] })
    const before = await count()
    const refusal = async (body: Partial<StudioProjectCreate>, who?: Person) => { const answer = await make(body, who); return [answer.status, reason(answer) ?? errorOf(answer).code] }
    expect(await refusal({ texts: [{ textId: writing, version: 7 }] })).toEqual([409, 'newer_text'])
    expect(await refusal({ texts: [{ textId: waits.skill.id, version: 1 }] })).toEqual([409, 'not_approved'])
    expect(await refusal({ texts: [{ textId: other, version: 1 }] })).toEqual([409, 'not_shared'])
    expect(await refusal({ texts: [{ textId: Bun.randomUUIDv7(), version: 1 }] })).toEqual([404, 'not_found'])
    expect(await refusal({ texts: [{ textId: writing, version: 1 }, { textId: writing, version: 1 }] })).toEqual([400, 'text_twice'])
    expect(await refusal({ files: [{ path: 'skills/how-we-write/SKILL.md', content: textOf('how-we-write', 'Of its own.', 'Mine.\n') }], texts: [{ textId: writing, version: 1 }] })).toEqual([409, 'name_taken'])
    expect((await make({ texts: [{ textId: writing, version: 1 }] }, s.c.members.A.viewer)).status).toBe(403)
    expect(await count()).toBe(before)
    // another organisation finds none of it
    const theirs = await s.w.call(s.c.members.B.owner, 'POST', `/api/v1/orgs/${s.c.orgB.id}/studio/projects`, { title: 'Theirs', texts: [{ textId: writing, version: 1 }] })
    expect(theirs.status).toBe(404)
  })

  test('not before the library is open, and a project without texts is made as before', async () => {
    const { writing } = await library()
    await s.flag(false)
    const refused = await make({ texts: [{ textId: writing, version: 1 }] })
    expect([refused.status, errorOf(refused).code]).toEqual([403, 'feature_disabled'])
    expect((await make({})).status).toBe(201)
  })

  test('two new projects at the same moment, with the same texts in another order, both come', async () => {
    const { writing, letters } = await library()
    const texts = [{ textId: writing, version: 1, read: 'always' as const }, { textId: letters, version: 1, read: 'always' as const }]
    const answers = await Promise.all(Array.from({ length: 6 }, (_, at) => make({ title: `New ${at}`, texts: at % 2 ? texts : [...texts].reverse() })))
    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 201))
  })
})

test('a package that has the field reads and checks as Studio does', async () => {
  const { writing } = await library()
  const project = made(await make({ files: await ready(), texts: [{ textId: writing, version: 1, read: 'always' }] }))
  const read = readPackage(new Map([...(await filesIn(project.id))].map(([path, content]) => [path, bytesOfWords(content)])))
  expect(read.ok).toBe(true)
})
