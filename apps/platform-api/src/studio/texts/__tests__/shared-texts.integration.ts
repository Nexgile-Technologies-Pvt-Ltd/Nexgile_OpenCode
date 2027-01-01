/**
 * #1771 on PostgreSQL through platform-api: the shared texts of an organisation. Who may do what, which version a project has whatever happened to
 * its files, and that no project changes before a person takes something. Every answer is parsed with its schema.
 * Run by `bun run test:platform studio/texts` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { readPackage, valueOfFile } from '@nexgile/agent-spec/files'
import {
  ORG_ROLES, STUDIO_TEXT_LIMITS as L, StudioPackage, StudioProject, StudioProjectTexts, StudioSaveConflict, StudioSaved, StudioText, StudioTextAt, StudioTextList, type STUDIO_TEXT_ROUTES, type StudioFileInput,
  type StudioTextNew, type StudioTextTake,
} from '@nexgile/platform-client'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { STUDIO_TABLE_FILES } from '../../../privacy/export-studio-tables.ts'
import { studioPersonalPart } from '../../privacy.ts'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let other: Person
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'texts')
  A = c.orgA.id
  B = c.orgB.id
  other = await w.signIn(uniqueEmail('texts-second'))
  await addMember(w, A, other, 'editor')
  // As it is without the library of skills (LIB-2, `studio.gaps.lib`), where a new version waits for its approval: ../../skills has the tests of that
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.lib', ${{ enabled: false }}::jsonb, now(), 'test')`
  await w.deps.flags.refresh()
}, 120_000)
beforeEach(async () => {
  w.clock.now += 61_000
  await w.t.admin`delete from studio_texts where org_id = ${A}`
  // a project that has the same text to the letter has that text
  await w.t.admin`delete from studio_projects where org_id = ${A}`
})
afterAll(() => w?.close(), 60_000)

const studio = (orgId = A) => `/api/v1/orgs/${orgId}/studio`
const decoder = new TextDecoder()
const PATH = 'skills/how-we-write/SKILL.md'
const AGENT = 'agents/request-reader.yaml'
const WORDS = { title: 'How we write', description: 'How we write to customers. Read it before you write a letter.', body: '# How we write\n\n- Short sentences.\n- No jargon.\n- We say "you".' }
const filesOf = async (): Promise<StudioFileInput[]> => [...(await filesOfReady('leave-request'))].map(([path, bytes]) => ({ path, content: decoder.decode(bytes) }))

async function project(files?: StudioFileInput[], who: Person = c.members.A.editor): Promise<string> {
  const made = await w.call(who, 'POST', `${studio()}/projects`, { title: 'Leave', files: files ?? (await filesOf()) })
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return StudioProject.parse(made.body).id
}
async function save(id: string, base: number, files: StudioFileInput[], deleted: string[] = [], who: Person = c.members.A.editor) {
  const answer = await w.call(who, 'POST', `${studio()}/projects/${id}/versions`, { base, files, deleted })
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return StudioSaved.parse(answer.body).version.version
}
const filesIn = async (id: string, version: number): Promise<Map<string, string>> =>
  new Map(StudioPackage.parse((await w.call(c.members.A.viewer, 'GET', `${studio()}/projects/${id}/versions/${version}/package`)).body).files.map(({ path, content }) => [path, content]))
const newestOf = async (id: string) => StudioProject.parse((await w.call(c.members.A.viewer, 'GET', `${studio()}/projects/${id}`)).body).version

const create = (body: Partial<StudioTextNew> = {}, who: Person = c.members.A.editor) => w.call(who, 'POST', `${studio()}/texts`, { ...WORDS, ...body })
async function text(body: Partial<StudioTextNew> = {}, who?: Person): Promise<StudioText> {
  const answer = await create(body, who)
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return StudioText.parse(answer.body)
}
const write = (id: string, base: number, body: Partial<StudioTextNew>, who: Person = c.members.A.editor) => w.call(who, 'POST', `${studio()}/texts/${id}/versions`, { ...WORDS, base, ...body })
async function written(id: string, base: number, body: Partial<StudioTextNew>, who?: Person): Promise<StudioText> {
  const answer = await write(id, base, body, who)
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return StudioText.parse(answer.body)
}
const get = async (id: string) => StudioText.parse((await w.call(c.members.A.viewer, 'GET', `${studio()}/texts/${id}`)).body)
const list = async () => StudioTextList.parse((await w.call(c.members.A.viewer, 'GET', `${studio()}/texts`)).body).texts
const take = (projectId: string, body: Partial<StudioTextTake> & { textId: string }, who: Person = c.members.A.editor) => w.call(who, 'POST', `${studio()}/projects/${projectId}/texts/take`, { version: 1, base: 1, ...body })
async function taken(projectId: string, body: Partial<StudioTextTake> & { textId: string }, who?: Person) {
  const answer = await take(projectId, body, who)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return StudioSaved.parse(answer.body)
}
const has = async (projectId: string, textId: string) => {
  const one = StudioProjectTexts.parse((await w.call(c.members.A.viewer, 'GET', `${studio()}/projects/${projectId}/texts`)).body).texts.find((each) => each.text.id === textId)!
  return one.isNameTaken ? 'own' : one.has && `${one.has.version}${one.has.changed ? ' changed' : ''}`
}
const errorOf = (answer: { body: unknown }) => (answer.body as { error: { code: string; message: string; details?: Record<string, unknown> } }).error

describe('who may do what', () => {
  type Call = { method: string; path: (textId: string, projectId: string) => string; body?: (textId: string) => unknown; ok: number; needs: 'view' | 'edit' }
  const CALLS: Record<keyof typeof STUDIO_TEXT_ROUTES, Call> = {
    'studio.texts.list': { method: 'GET', path: () => '/texts', ok: 200, needs: 'view' },
    'studio.texts.create': { method: 'POST', path: () => '/texts', body: () => WORDS, ok: 201, needs: 'edit' },
    'studio.texts.get': { method: 'GET', path: (id) => `/texts/${id}`, ok: 200, needs: 'view' },
    'studio.texts.write': { method: 'POST', path: (id) => `/texts/${id}/versions`, body: () => ({ ...WORDS, body: 'Another.', base: 1 }), ok: 200, needs: 'edit' },
    'studio.texts.version': { method: 'GET', path: (id) => `/texts/${id}/versions/1`, ok: 200, needs: 'view' },
    'studio.texts.delete': { method: 'DELETE', path: (id) => `/texts/${id}`, ok: 204, needs: 'edit' },
    'studio.texts.ofProject': { method: 'GET', path: (_, projectId) => `/projects/${projectId}/texts`, ok: 200, needs: 'view' },
    'studio.texts.take': { method: 'POST', path: (_, projectId) => `/projects/${projectId}/texts/take`, body: (textId) => ({ textId, version: 1, base: 1 }), ok: 200, needs: 'edit' },
  }
  const MAY: Record<Call['needs'], readonly string[]> = { view: ORG_ROLES, edit: ['owner', 'admin', 'editor'] }
  for (const [route, call] of Object.entries(CALLS) as Array<[string, Call]>) {
    test(`${route} is for ${MAY[call.needs].join(', ')}, and for nobody of another organisation`, async () => {
      const [{ text: { id } }, projectId] = [await text(), await project()]
      for (const person of Object.values(c.members.B)) {
        expect((await w.call(person, call.method, `${studio()}${call.path(id, projectId)}`, call.body?.(id))).status).toBe(404)
        // their own organisation, with the ids of the other one
        const mixed = await w.call(person, call.method, `${studio(B)}${call.path(id, projectId)}`, call.body?.(id))
        if (route === 'studio.texts.list') expect(mixed.body).toEqual({ texts: [], limit: L.texts })
        else if (route !== 'studio.texts.create') expect([403, 404]).toContain(mixed.status)
      }
      for (const role of ORG_ROLES) {
        w.clock.now += 61_000
        const [mine, itsProject] = [await text({ title: `For ${role}` }), await project()]
        const before = await get(mine.text.id)
        const answer = await w.call(c.members.A[role], call.method, `${studio()}${call.path(mine.text.id, itsProject)}`, call.body?.(mine.text.id))
        const may = MAY[call.needs]!.includes(role)
        expect([role, answer.status, answer.text.slice(0, 200)]).toEqual([role, may ? call.ok : 403, expect.any(String)])
        if (!may) expect(await get(mine.text.id)).toEqual(before)
      }
    })
  }
})

describe('writing a text', () => {
  test('it is a skill that every project gets as it is, with all of its versions', async () => {
    const first = await text({ note: 'The first one.' })
    expect(first).toMatchObject({
      text: { name: 'how-we-write', title: WORDS.title, description: WORDS.description, version: 1, note: 'The first one.', characters: [...WORDS.body].length, projects: 0, older: 0, writtenBy: { id: c.members.A.editor.userId } }, body: `${WORDS.body}\n`, uses: [],
    })
    const second = await written(first.text.id, 1, { title: 'How we write today', body: `${WORDS.body}\n- No emoji.`, note: 'No emoji.' }, other)
    // the title can change, and the folder in the projects cannot
    expect(second.text).toMatchObject({ id: first.text.id, name: 'how-we-write', title: 'How we write today', version: 2, writtenBy: { id: other.userId } })
    expect(second.versions.map(({ version, note }) => [version, note])).toEqual([[2, 'No emoji.'], [1, 'The first one.']])
    const at = async (version: number) => w.call(c.members.A.viewer, 'GET', `${studio()}/texts/${first.text.id}/versions/${version}`)
    expect(StudioTextAt.parse((await at(1)).body)).toEqual({ version: 1, title: WORDS.title, description: WORDS.description, body: `${WORDS.body}\n` })
    expect((await at(3)).status).toBe(404)
    expect((await list()).map(({ id, version }) => [id, version])).toEqual([[first.text.id, 2]])
  })

  test('two people at once: one is told that there is a newer one, and nothing is lost', async () => {
    const { text: { id } } = await text()
    const both = await Promise.all([write(id, 1, { body: 'Of one.' }), write(id, 1, { body: 'Of the other.' }, other)])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(errorOf(both.find(({ status }) => status === 409)!)).toMatchObject({ code: 'conflict', details: { reason: 'newer_version', base: 1, currentVersion: 2 } })
    // the same words again are no new version, also with an old base
    const now = await get(id)
    expect((await written(id, 1, { body: now.body.trim() })).text.version).toBe(2)
    expect((await get(id)).versions).toHaveLength(2)
  })

  test('texts with the same title, and with none that makes a name, get names of their own', async () => {
    const names = []
    for (const title of ['How we write', 'How we write', '我们如何写作', '!!!', 'Ausgabe & Grüße']) names.push((await text({ title })).text.name)
    expect(names).toEqual(['how-we-write', 'how-we-write-2', 'text', 'text-2', 'ausgabe-grusse'])
    // at the same moment
    const made = await Promise.all(Array.from({ length: 4 }, () => create({ title: 'At once' })))
    expect(made.map(({ status }) => status)).toEqual([201, 201, 201, 201])
    expect(new Set(made.map(({ body }) => StudioText.parse(body).text.name)).size).toBe(4)
  })

  test('what the text says comes back as it was written', async () => {
    const strange = ['---\nname: other\n---\nNot a head.', '```yaml\n---\na: 1\n```', '🙂 "quotes": [a] # no comment', 'مرحبا\n\nשלום', '# ${{ x }} {{y}} <script>alert(1)</script>', 'a\r\nb\rc']
    for (const [index, body] of strange.entries()) {
      const made = await text({ title: `Strange ${index}`, description: `When: "${index}" #x\nand a second line`, body })
      expect([made.body, made.text.description]).toEqual([`${body.replaceAll(/\r\n?/g, '\n')}\n`, `When: "${index}" #x\nand a second line`])
    }
  })

  test('refused: a password, nothing, too much, and what is no text', async () => {
    const secret = ['sk', 'live', 'a1B2c3D4e5F6g7H8i9J0k1L2'].join('_')
    const refused = await create({ body: `# Mail\n\nThe password is\n\npassword: ${secret}` })
    expect([refused.status, errorOf(refused).details]).toEqual([400, { reason: 'secret', field: 'body', line: 5 }])
    expect(refused.text).not.toContain(secret)
    // what the check of a package would find in every project that takes it
    const plain = await create({ body: 'Hello\n\nThe password is Winter2027.' })
    expect([plain.status, errorOf(plain).details]).toEqual([400, { reason: 'secret', field: 'body', line: 3 }])
    for (const body of [{ body: '  \n ' }, { title: '' }, { description: ' ' }, { body: 'x'.repeat(L.text + 1) }, { body: 'a\0b' }, { body: 'a\u202eb' }, { title: 'two\nlines' }]) expect([(await create(body)).status, JSON.stringify(body).slice(0, 40)]).toEqual([400, expect.any(String)])
    expect(await list()).toEqual([])
    // a rule about passwords is none
    expect((await text({ title: 'About passwords', body: 'Never ask for the password: nobody needs it.' })).text.version).toBe(1)
    // the most that is possible
    expect((await text({ body: '🙂'.repeat(L.text / 2) })).text.characters).toBe(L.text / 2)
  })

  test(`at most ${L.texts} texts, and ${L.versions} versions beside those that a project has`, async () => {
    const { text: { id } } = await text()
    const [old, idle] = [await project(), await project()]
    await taken(old, { textId: id })
    await taken(idle, { textId: id })
    // one project changed its text: its version is what a newer one is compared with
    await save(old, 2, [{ path: PATH, content: `${(await filesIn(old, 2)).get(PATH)}\nOurs.\n` }])
    await w.t.admin`
      insert into studio_text_versions (org_id, text_id, version, title, description, file, sha256, characters, written_at)
      select org_id, text_id, version + i, title, description, file || i, encode(sha256((file || i)::bytea), 'hex'), characters, written_at from studio_text_versions, generate_series(1, ${L.versions}::int) i where text_id = ${id}`
    await w.t.admin`update studio_texts set version = ${L.versions + 1} where id = ${id}`
    await written(id, L.versions + 1, { body: 'The newest.' })
    expect((await get(id)).versions.map(({ version }) => version)).toEqual([...Array.from({ length: L.versions }, (_, i) => L.versions + 2 - i), 1])
    expect([await has(old, id), await has(idle, id)]).toEqual(['1 changed', '1'])

    await w.t.admin`
      with made as (insert into studio_texts (id, org_id, name, version) select gen_random_uuid(), ${A}, 'filler-' || i, 1 from generate_series(1, ${L.texts - 1}::int) i returning id, name)
      insert into studio_text_versions (org_id, text_id, version, title, description, file, sha256, characters, written_at) select ${A}, id, 1, name, 'x', E'---\nname: x\n---\n\nx\n', ${'a'.repeat(64)}, 1, now() from made`
    const full = await create({ title: 'One too many' })
    expect([full.status, errorOf(full)]).toEqual([422, expect.objectContaining({ code: 'limit_reached', details: { limit: 'studio_texts', max: L.texts } })])
  })
})

describe('in a project', () => {
  test('a person takes it, agents read it from then on, and a new version changes nothing until somebody takes that one too', async () => {
    const [{ text: { id } }, projectId] = [await text(), await project()]
    expect(await has(projectId, id)).toBeNull()
    const saved = await taken(projectId, { textId: id, agents: ['request-reader'], message: 'How we write' })
    expect([saved.saved, saved.version.version, saved.version.message]).toEqual([true, 2, 'How we write'])
    const [before, after] = [await filesIn(projectId, 1), await filesIn(projectId, 2)]
    expect([...after.keys()].filter((path) => after.get(path) !== before.get(path)).sort()).toEqual([AGENT, PATH])
    const read = readPackage(new Map([...after].map(([path, content]) => [path, new TextEncoder().encode(content)])))
    if (!read.ok) throw new Error(JSON.stringify(read.problems))
    expect(read.package.model.skills['how-we-write']).toEqual({ name: 'how-we-write', description: WORDS.description, body: `${WORDS.body}\n` })
    expect(read.package.model.agents['request-reader']!.skills).toContain('how-we-write')
    // the lines of the agent that were there are there, comments too
    expect(after.get(AGENT)!.split('\n').filter((line) => !before.get(AGENT)!.includes(line) && line.trim() !== '').length).toBeLessThanOrEqual(2)

    await written(id, 1, { body: `${WORDS.body}\n- No emoji.` })
    expect(await newestOf(projectId)).toBe(2)
    expect((await filesIn(projectId, 2)).get(PATH)).toBe(after.get(PATH)!)
    expect(await has(projectId, id)).toBe('1')
    expect((await get(id)).uses).toEqual([{ project: { id: projectId, title: 'Leave' }, version: 1, changed: false }])
    expect((await list())[0]).toMatchObject({ version: 2, projects: 1, older: 1 })

    await taken(projectId, { textId: id, version: 2, base: 2 })
    expect([await has(projectId, id), (await filesIn(projectId, 3)).get(PATH)!.includes('No emoji.'), (await filesIn(projectId, 3)).get(AGENT)]).toEqual(['2', true, after.get(AGENT)!])
    expect((await list())[0]).toMatchObject({ version: 2, projects: 1, older: 0 })
    // once more there is nothing to save
    expect(await taken(projectId, { textId: id, version: 2, base: 3, agents: ['request-reader'] })).toMatchObject({ saved: false, version: { version: 3 } })
  })

  test('the file says which version it is: after going back, after taking it out, in a copy, and in files that come from elsewhere', async () => {
    const [{ text: { id } }, projectId] = [await text(), await project()]
    await taken(projectId, { textId: id })
    await written(id, 1, { body: 'The second one.' })
    await taken(projectId, { textId: id, version: 2, base: 2 })
    expect(await has(projectId, id)).toBe('2')
    const back = await w.call(c.members.A.editor, 'POST', `${studio()}/projects/${projectId}/versions/2/restore`, { base: 3 })
    expect(back.status).toBe(200)
    expect(await has(projectId, id)).toBe('1')
    // a copy, also of one that changed it
    await save(projectId, 4, [{ path: PATH, content: `${(await filesIn(projectId, 4)).get(PATH)}\nOurs.\n` }])
    const copy = StudioProject.parse((await w.call(other, 'POST', `${studio()}/projects`, { title: 'A copy', files: [], from: { projectId, version: 5 } })).body)
    expect([await has(projectId, id), await has(copy.id, id)]).toEqual(['2 changed', '2 changed'])
    // files that somebody puts in are the same text
    const elsewhere = await project([...(await filesOf()), { path: PATH, content: (await filesIn(projectId, 3)).get(PATH)! }])
    expect(await has(elsewhere, id)).toBe('2')
    // taken out: the project does not have it, and can take it again
    await save(projectId, 5, [], [PATH])
    expect(await has(projectId, id)).toBeNull()
    expect((await get(id)).uses.map(({ project: { id: one } }) => one).sort()).toEqual([copy.id, elsewhere].sort())
    await taken(projectId, { textId: id, version: 2, base: 6 })
    expect(await has(projectId, id)).toBe('2')
    // a deleted project has none
    expect((await w.call(c.members.A.editor, 'DELETE', `${studio()}/projects/${projectId}`)).status).toBe(204)
    expect((await list())[0]).toMatchObject({ projects: 2 })
    expect((await take(projectId, { textId: id, version: 2, base: 7 })).status).toBe(404)
  })

  test('both changed it: in different places both stay, and in the same place the person decides', async () => {
    const [{ text: { id } }, projectId] = [await text(), await project()]
    await taken(projectId, { textId: id })
    const mine = (await filesIn(projectId, 2)).get(PATH)!
    await save(projectId, 2, [{ path: PATH, content: mine.replace('- Short sentences.', '- Very short sentences.') }])
    await written(id, 1, { body: `${WORDS.body}\n\nNo emoji.` })
    expect(await has(projectId, id)).toBe('1 changed')
    await taken(projectId, { textId: id, version: 2, base: 3 })
    const both = (await filesIn(projectId, 4)).get(PATH)!
    expect([both.includes('Very short sentences.'), both.includes('No emoji.'), await has(projectId, id)]).toEqual([true, true, '2 changed'])

    // a list is one place
    await written(id, 2, { body: WORDS.body.replace('No jargon.', 'No jargon, and sentences of ten words.') })
    const asked = await take(projectId, { textId: id, version: 3, base: 4 })
    expect(asked.status).toBe(409)
    expect(StudioSaveConflict.parse(errorOf(asked).details)).toMatchObject({ reason: 'same_place_changed', conflicts: [{ file: PATH }] })
    expect(await newestOf(projectId)).toBe(4)
    // it stays as it is here, with the paragraph beside it that changed there too, and nobody is asked again about this version
    expect((await taken(projectId, { textId: id, version: 3, base: 4, conflicts: 'keep', agents: ['request-reader'] })).version.version).toBe(5)
    expect([(await filesIn(projectId, 5)).get(PATH), await has(projectId, id)]).toEqual([both, '3 changed'])
    await taken(projectId, { textId: id, version: 3, base: 5, conflicts: 'replace' })
    expect([(await filesIn(projectId, 6)).get(PATH)!.includes('ten words'), await has(projectId, id)]).toEqual([true, '3'])
  })

  test('a skill of its own with the same name is not written over unasked', async () => {
    const own = { path: PATH, content: '---\nname: how-we-write\ndescription: Of this project.\n---\n\nOurs alone.\n' }
    const [{ text: { id } }, projectId] = [await text(), await project([...(await filesOf()), own])]
    expect([await has(projectId, id), (await list())[0]!.projects]).toEqual(['own', 0])
    for (const conflicts of ['ask', 'keep'] as const) {
      const refused = await take(projectId, { textId: id, conflicts })
      expect([refused.status, errorOf(refused).details]).toEqual([409, { reason: 'name_taken', name: 'how-we-write' }])
    }
    expect((await filesIn(projectId, 1)).get(PATH)).toBe(own.content)
    await taken(projectId, { textId: id, conflicts: 'replace' })
    expect(await has(projectId, id)).toBe('1')
  })

  test('refused: an old version of the project or of the text, an agent that is not there or that nobody can read', async () => {
    const [{ text: { id } }, projectId] = [await text(), await project()]
    await save(projectId, 1, [{ path: 'documents/a.md', content: '---\nid: a\ntitle: A\n---\n\nA.\n' }])
    expect(errorOf(await take(projectId, { textId: id })).details).toMatchObject({ reason: 'newer_version', base: 1, currentVersion: 2 })
    await written(id, 1, { body: 'Another.' })
    expect(errorOf(await take(projectId, { textId: id, base: 2 })).details).toEqual({ reason: 'newer_text', version: 2 })
    const nobody = await take(projectId, { textId: id, base: 2, version: 2, agents: ['nobody'] })
    expect([nobody.status, errorOf(nobody).details]).toEqual([400, { reason: 'no_agent' }])
    await save(projectId, 2, [{ path: AGENT, content: 'id: request-reader\nskills: all of them\n' }])
    const broken = await take(projectId, { textId: id, base: 3, version: 2, agents: ['request-reader'] })
    expect([broken.status, errorOf(broken).details]).toEqual([409, { reason: 'broken_agent', file: AGENT }])
    expect([await newestOf(projectId), await has(projectId, id)]).toEqual([3, null])
  })

  test('at the same moment: a text taken twice, and taken while somebody writes or deletes it', async () => {
    const [{ text: { id } }, projectId] = [await text(), await project()]
    const twice = await Promise.all([take(projectId, { textId: id }), take(projectId, { textId: id }, other)])
    expect(twice.map(({ status }) => status).sort()).toEqual([200, 409])
    const [writing, taking] = await Promise.all([write(id, 1, { body: 'Another.' }), take(projectId, { textId: id, base: 2, agents: ['request-reader'] })])
    expect(writing.status).toBe(200)
    expect([200, 409]).toContain(taking.status)
    const base = await newestOf(projectId)
    const [gone, last] = await Promise.all([w.call(other, 'DELETE', `${studio()}/texts/${id}`), take(projectId, { textId: id, version: 2, base })])
    expect([gone.status, [200, 404].includes(last.status)]).toEqual([204, true])
  })

  test('whoever wrote the words approves no release of a project that took them', async () => {
    const { text: { id } } = await text({}, c.members.A.admin)
    const projectId = await project()
    await written(id, 1, { body: 'The second one.' }, other)
    await taken(projectId, { textId: id, version: 2 })
    const writers = async (version: number) => ((await w.t.admin`select written_by from studio_versions where project_id = ${projectId} and version = ${version}`)[0]!.written_by as string[]).sort()
    expect(await writers(2)).toEqual([c.members.A.admin.userId, other.userId].sort())
    // a newer one brings in the words of its own author only
    await written(id, 2, { body: 'The third one.' }, other)
    await taken(projectId, { textId: id, version: 3, base: 2 })
    expect(await writers(3)).toEqual([other.userId])
    // an agent that reads it brings in nobody's words
    await taken(projectId, { textId: id, version: 3, base: 3, agents: ['request-reader'] })
    expect(await writers(4)).toEqual([])
  })

  test('whoever does not see a project is told that there is one more which has it, and never which one', async () => {
    const [{ text: { id } }, open, shut] = [await text(), await project(), await project()]
    for (const projectId of [open, shut]) await taken(projectId, { textId: id })
    expect((await w.call(c.members.A.editor, 'PUT', `${studio()}/projects/${shut}/access`, { access: 'people', was: 'everyone' })).status).toBe(200)
    const seen = async (who: Person) => {
      const { body } = await w.call(who, 'GET', `${studio()}/texts/${id}`)
      return [body.uses.map((use: { project: { id: string } }) => use.project.id).sort(), body.unseen, JSON.stringify(body).includes(shut)]
    }
    expect([await seen(c.members.A.editor), await seen(other)]).toEqual([[[open, shut].sort(), 0, true], [[open], 1, false]])
    // who may not delete it hears nothing of that one
    expect(await seen(c.members.A.viewer)).toEqual([[open], 0, false])
    // one that is deleted has it no more
    expect((await w.call(c.members.A.editor, 'DELETE', `${studio()}/projects/${shut}`)).status).toBe(204)
    expect(await seen(other)).toEqual([[open], 0, false])
  })

  test('a deleted text stays in the projects as a skill of their own', async () => {
    const [{ text: { id } }, projectId] = [await text(), await project()]
    await taken(projectId, { textId: id })
    expect((await w.call(c.members.A.editor, 'DELETE', `${studio()}/texts/${id}`)).status).toBe(204)
    expect((await w.call(c.members.A.editor, 'DELETE', `${studio()}/texts/${id}`)).status).toBe(404)
    expect([await newestOf(projectId), (await filesIn(projectId, 2)).has(PATH), await list()]).toEqual([2, true, []])
    // the same name again finds the skill that stands there
    const again = await text()
    expect([again.text.name, await has(projectId, again.text.id)]).toEqual(['how-we-write', '1'])
  })
})

test('each step writes its audit row, without a word of a text', async () => {
  const [{ text: { id } }, projectId] = [await text({ title: 'A secret title', body: 'A secret text', note: 'A secret note' }), await project()]
  await taken(projectId, { textId: id, agents: ['request-reader'] })
  await w.call(c.members.A.editor, 'DELETE', `${studio()}/texts/${id}`)
  const rows = Object.fromEntries(await Promise.all(['written', 'taken', 'deleted'].map(async (step) => [step, (await auditRows(w.t.admin, A, `studio.text.${step}`)).filter((row) => row.target_id === id).map(({ details }) => details)] as const)))
  expect(rows).toEqual({ written: [{ version: 1, characters: 13 }], taken: [{ projectId, from: null, number: 1, version: 2, agents: 1 }], deleted: [{ projects: 1 }] })
})

describe('when somebody asks for their data', () => {
  test("a person's own export says which texts they wrote, and the organisation's holds every row and the files as they are", async () => {
    const { text: { id } } = await text({ note: 'The first one.' }, other)
    await written(id, 1, { body: 'Another.' })
    const projectId = await project()
    await taken(projectId, { textId: id, version: 2 })
    const parts: Record<string, unknown> = {}
    await studioPersonalPart({ db: w.t.db, userId: other.userId, archive: { addRedactedJson: (name: string, value: unknown) => { parts[name] = value } }, count: () => {} } as unknown as ExportPartContext)
    expect(parts['studio-texts.json']).toEqual([{ orgId: A, textId: id, title: WORDS.title, version: 1, step: 'wrote', at: new Date(w.clock.now).toISOString(), words: 'The first one.' }])
    const counts: Record<string, number> = {}
    for (const table of ['studio_texts', 'studio_text_versions', 'studio_text_uses']) {
      const seen: Array<Record<string, unknown>> = []
      for (let after: Record<string, unknown> | null = null; ; after = seen.at(-1)!) {
        const page = (await w.t.db.withOrg(A, (tx) => STUDIO_TABLE_FILES[table]!.page(tx, after, 1), { name: 'test' })) as Array<Record<string, unknown>>
        if (page.length === 0) break
        seen.push(...page)
      }
      counts[table] = seen.length
      if (table === 'studio_text_versions') expect(seen.map(({ file }) => (valueOfFile(PATH, new TextEncoder().encode(file as string)) as { body: string }).body)).toEqual([`${WORDS.body}\n`, 'Another.\n'])
    }
    expect(counts).toMatchObject({ studio_texts: 1, studio_text_versions: 2 })
    expect(counts.studio_text_uses).toBe(1)
  })
})

test('500 projects with 100 texts: the page answers in under a second', async () => {
  const files = await filesOf()
  const sample = (await text()).text
  await w.t.admin`
    with made as (insert into studio_texts (id, org_id, name, version) select gen_random_uuid(), ${A}, 'many-' || i, 2 from generate_series(1, ${L.texts - 1}::int) i returning id, name)
    insert into studio_text_versions (org_id, text_id, version, title, description, file, sha256, characters, written_at)
    select ${A}, id, v, name, 'x', E'---\nname: x\n---\n\nx\n', encode(sha256((name || v)::bytea), 'hex'), 1, now() from made, generate_series(1, 2) v`
  await w.t.admin`
    with made as (insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes) select gen_random_uuid(), ${A}, 'Many ' || i, 1, 1, 1, 1 from generate_series(1, 500) i returning id),
      v as (insert into studio_versions (org_id, project_id, version, made_by, file_count, size_bytes, changed_count) select ${A}, id, 1, 'person', 1, 1, 1 from made)
    insert into studio_files (org_id, project_id, path, from_version, content, sha256, size_bytes)
    select ${A}, made.id, p.path, 1, 'x', p.sha, 1 from made cross join (
      select 'skills/many-' || i || '/SKILL.md' as path, encode(sha256(('many-' || i || (1 + i % 2))::bytea), 'hex') as sha from generate_series(1, 99) i
      union all select 'documents/d-' || i || '.md', ${'b'.repeat(64)} from generate_series(1, 40) i) p`
  // as in a database where the rows did not come in this very second: PostgreSQL knows how many there are
  for (const table of ['studio_projects', 'studio_files', 'studio_texts', 'studio_text_versions']) await w.t.admin.unsafe(`analyze ${table}`)
  const started = performance.now()
  const texts = await list()
  const ms = performance.now() - started
  expect([texts.length, texts.find(({ name }) => name === 'many-1')!.projects, texts.reduce((sum, { older }) => sum + older, 0), texts.find(({ id }) => id === sample.id)!.projects]).toEqual([L.texts, 500, 49 * 500, 0])
  expect(files.length).toBeGreaterThan(1)
  console.log(`list of 100 texts over 500 projects: ${Math.round(ms)} ms`)
  expect(ms).toBeLessThan(1_000)
})
