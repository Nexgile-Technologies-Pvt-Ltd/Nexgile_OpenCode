/**
 * LIB-1 (#2076) on PostgreSQL through platform-api: who answers for an agent, folders, tags and kept views. One by one and for many at once, two people
 * at the same moment, who may do it, what the record holds, somebody who leaves, and a release that needs an owner for each agent.
 * Run by `bun run test:platform studio/registry` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_REGISTRY_LIMITS as L, StudioRegistryConflict, StudioRegistryViews, StudioReleasePage } from '@nexgile/platform-client'
import { addMember, uniqueEmail, type Answer } from '../../../../test/helpers/two-orgs.ts'
import { registerStudioRegistryLeavers } from '../leavers.ts'
import { lockRegistry, writeNotes } from '../store.ts'
import { agent, names, OUTSIDE, refOf, registryWorld, type RegistryWorld } from './registry-world.ts'

setDefaultTimeout(120_000)

let r: RegistryWorld
let isOn = true
let forget = () => {}
beforeAll(async () => {
  r = await registryWorld('registry-notes')
  forget = registerStudioRegistryLeavers({ notifier: r.w.deps.notifier, enabled: () => isOn })
}, 120_000)
beforeEach(async () => {
  await r.empty()
  await r.w.t.admin`delete from notifications`
  isOn = true
})
afterAll(async () => {
  forget()
  await r?.w.close()
}, 60_000)

const code = ({ status, body }: Answer) => [status, body?.error?.code, body?.error?.details?.reason ?? body?.error?.details?.limit]
const conflictOf = (answer: Answer) => {
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([409, expect.any(String)])
  return StudioRegistryConflict.parse(answer.body.error.details)
}
const notes = async (named: string[]) => (await Promise.all(named.map((name) => r.one(name)))).map(({ owner, folder, tags, revision }) => ({ owner, folder: folder?.name ?? null, tags, revision }))

describe('noting something about agents', () => {
  test('twelve agents at once, and what is left out of a request stays as it is', async () => {
    await r.project('Refunds', Array.from({ length: 12 }, (_, n) => agent(`agent-${n}`, `Agent ${n}`)))
    const folder = await r.folder('Customer service')
    const all = (await r.list()).items
    expect((await r.call(r.editor, 'POST', '/notes', { agents: all.map(refOf), folder })).body).toEqual({ changed: 12 })
    expect(await r.list({ folder })).toMatchObject({ total: 12, choices: { folders: [{ name: 'Customer service', count: 12 }] } })
    await r.note(['Agent 1'], { owner: { kind: 'person', id: r.admin.userId }, addTags: ['EU only', 'finance'] })
    await r.note(['Agent 1'], { takeTags: ['FINANCE'], addTags: ['new'] })
    expect(await notes(['Agent 1', 'Agent 2'])).toEqual([
      { owner: { kind: 'person', id: r.admin.userId, name: expect.any(String) }, folder: 'Customer service', tags: ['EU only', 'new'], revision: 3 }, { owner: null, folder: 'Customer service', tags: [], revision: 1 },
    ])
    await r.note(['Agent 1'], { owner: null, folder: null })
    expect(await notes(['Agent 1'])).toEqual([{ owner: null, folder: null, tags: ['EU only', 'new'], revision: 4 }])
    // the record says who and how many, and no word that somebody typed
    const rows = await r.audits('studio.registry.noted')
    expect(rows.at(0)).toMatchObject({ actor: r.editor.userId, details: { agents: 12, projects: [expect.any(String)], what: ['folder'] } })
    expect(rows.at(1)!.details).toMatchObject({ agents: 1, what: ['owner', 'tags'], owner: 'person', ownerId: r.admin.userId })
    expect(JSON.stringify(rows)).not.toContain('EU only')
  })

  test('a tag in capitals and small letters is one tag, written as it was the first time', async () => {
    await r.project('Refunds', [agent('a', 'One'), agent('b', 'Two'), agent('c', 'Three')])
    await r.note(['One'], { addTags: ['EU only'] })
    await r.note(['Two'], { addTags: ['eu ONLY', 'EU  only', '  Eu only '] })
    await r.note(['Three'], { addTags: ['ｅｕ only', 'straße'] })
    expect(await notes(['One', 'Two', 'Three'])).toMatchObject([{ tags: ['EU only'] }, { tags: ['EU only'] }, { tags: ['EU only', 'straße'] }])
    // adding one that is there changes nothing, and writes nothing
    const before = (await r.audits('studio.registry.noted')).length
    expect(await r.note(['One'], { addTags: ['EU ONLY'] })).toEqual({ changed: 0 })
    expect((await r.audits('studio.registry.noted')).length).toBe(before)
    // when the last one with a tag is gone, the next one can write it anew
    await r.note(['One', 'Two', 'Three'], { takeTags: ['EU only'] })
    await r.note(['One'], { addTags: ['EU ONLY'] })
    expect(await notes(['One'])).toMatchObject([{ tags: ['EU ONLY'] }])
  })

  test('names with 200 characters, emoji, right-to-left letters and markup come back as they were typed', async () => {
    await r.project('Refunds', [agent('a', 'One')])
    const odd = ['ä'.repeat(L.name), 'مرحبا بالعالم', '👩‍👩‍👧‍👦 Familie', '<b>Müller & Söhne</b>']
    for (const name of odd) await r.folder(name)
    expect((await r.list()).choices.folders.map(({ name }) => name).toSorted()).toEqual(odd.toSorted())
    await r.note(['One'], { addTags: ['<b>x</b>', 'خدمة', '👍🏽'], owner: { kind: 'role', name: 'Köchin 👩‍🍳' } })
    expect(await notes(['One'])).toMatchObject([{ tags: ['<b>x</b>', 'خدمة', '👍🏽'], owner: { kind: 'role', name: 'Köchin 👩‍🍳' } }])
  })

  test('two people at once: the second one is told, and nothing of theirs is written, not even for the others', async () => {
    await r.project('Refunds', [agent('a', 'One'), agent('b', 'Two')])
    const seen = (await r.list()).items.map(refOf)
    await r.note(['One'], { owner: { kind: 'role', name: 'it-lead' } }, r.admin)
    const late = await r.call(r.editor, 'POST', '/notes', { agents: seen, addTags: ['late'] })
    expect(conflictOf(late)).toEqual({ reason: 'changed', total: 1, agents: [{ name: 'a', by: { id: r.admin.userId, name: expect.any(String) } }] })
    expect(await notes(['One', 'Two'])).toMatchObject([{ tags: [], revision: 1 }, { tags: [], revision: 0 }])
    // whoever wants exactly what is there already changes nothing, also with an old page
    expect((await r.call(r.editor, 'POST', '/notes', { agents: seen.slice(0, 1), owner: { kind: 'role', name: 'it-lead' } })).body).toEqual({ changed: 0 })
  })

  test('the same request twice, and many at the same moment: it happens once', async () => {
    await r.project('Refunds', [agent('a', 'One')])
    const seen = (await r.list()).items.map(refOf)
    const answers = await Promise.all(Array.from({ length: 6 }, (_, n) => r.call(r.editor, 'POST', '/notes', { agents: [...seen, ...seen], addTags: [n < 3 ? 'same' : 'other'] })))
    expect(answers.filter(({ body }) => body.changed === 1)).toHaveLength(1)
    // those with the same words changed nothing, those with others were told
    expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 200, 200, 409, 409, 409])
    expect(await notes(['One'])).toMatchObject([{ revision: 1 }])
    const folders = await Promise.all([1, 2, 3].map(() => r.call(r.editor, 'POST', '/folders', { name: 'Customer service' })))
    expect(folders.map(({ status }) => status).toSorted()).toEqual([201, 409, 409])
  })

  test('no agent that is not there, no folder that is not there, and nobody who is no member', async () => {
    const id = await r.project('Refunds', [agent('a', 'One')])
    const [ref] = (await r.list()).items.map(refOf)
    const say = (body: object) => r.call(r.editor, 'POST', '/notes', { agents: [ref], ...body })
    const other = Bun.randomUUIDv7()
    for (const agents of [[ref, { projectId: id, agent: 'b', revision: 0 }], [{ projectId: other, agent: 'a', revision: 0 }], [{ outsideId: other, revision: 1 }]]) {
      expect(code(await r.call(r.editor, 'POST', '/notes', { agents, addTags: ['x'] }))).toEqual([404, 'not_found', 'no_agent'])
    }
    expect(code(await say({ folder: other }))).toEqual([400, 'validation_failed', 'no_folder'])
    expect(code(await say({ owner: { kind: 'person', id: r.c.members.B.owner.userId } }))).toEqual([400, 'validation_failed', 'no_member'])
    expect(await notes(['One'])).toMatchObject([{ revision: 0 }])
    await r.w.call(r.editor, 'DELETE', `/api/v1/orgs/${r.A}/studio/projects/${id}`)
    expect(code(await say({ addTags: ['x'] }))).toEqual([404, 'not_found', 'no_agent'])
  })

  test('at most 20 tags for one agent', async () => {
    await r.project('Refunds', [agent('a', 'One')])
    await r.note(['One'], { addTags: Array.from({ length: L.tags }, (_, n) => `tag ${n}`) })
    const [ref] = (await r.list()).items.map(refOf)
    expect(code(await r.call(r.editor, 'POST', '/notes', { agents: [ref], addTags: ['one more'] }))).toEqual([422, 'limit_reached', 'studio_agent_tags'])
    expect((await r.call(r.editor, 'POST', '/notes', { agents: [ref], addTags: ['one more'], takeTags: ['tag 3'] })).body).toEqual({ changed: 1 })
  })

  test('a wrong body names its field', async () => {
    const ref = { projectId: Bun.randomUUIDv7(), agent: 'a', revision: 0 }
    const bodies: Array<[unknown, string]> = [
      [undefined, ''], [{}, 'agents'], [{ agents: [] , addTags: ['x'] }, 'agents'], [{ agents: [ref] }, 'Say what to change'], [{ agents: [ref], addTags: [''] }, 'addTags'], [{ agents: [ref], addTags: ['a\nb'] }, 'one line'],
      [{ agents: [ref], addTags: ['x'.repeat(L.tag + 1)] }, 'addTags'], [{ agents: [ref], owner: { kind: 'person', id: 'me' } }, 'owner'], [{ agents: [ref], owner: { kind: 'team', name: 'x' } }, 'owner'], [{ agents: [ref], folder: 7 }, 'folder'],
      [{ agents: [ref], addTags: ['\u202Eabc'] }, 'addTags'], [{ agents: [ref], addTags: ['x'], color: 'red' }, 'color'], [{ agents: [{ ...ref, agent: '\ud800' }], addTags: ['x'] }, 'agents'],
    ]
    for (const [body, field] of bodies) {
      const answer = await r.call(r.editor, 'POST', '/notes', body)
      expect([JSON.stringify(body)?.slice(0, 80), answer.status, answer.body.error.code]).toEqual([JSON.stringify(body)?.slice(0, 80), 400, 'validation_failed'])
      expect(answer.text).toContain(field)
    }
    const large = await r.call(r.editor, 'POST', '/notes', { agents: [ref], addTags: ['x'], more: 'x'.repeat(600 * 1024) })
    expect(large.status).toBe(413)
  })
})

describe('folders', () => {
  test('a name is there once, whatever its letters; it can be written anew, and not over a change of somebody else', async () => {
    const id = await r.folder('Customer service')
    const other = await r.folder('Finance')
    expect(conflictOf(await r.call(r.editor, 'POST', '/folders', { name: ' customer  SERVICE ' }))).toEqual({ reason: 'name_taken', name: 'Customer service' })
    const rename = (folder: string, name: string, before: string) => r.call(r.editor, 'PATCH', `/folders/${folder}`, { name, before })
    expect(conflictOf(await rename(other, 'CUSTOMER SERVICE', 'Finance'))).toEqual({ reason: 'name_taken', name: 'Customer service' })
    expect((await rename(id, 'CUSTOMER service', 'Customer service')).body).toEqual({ id, name: 'CUSTOMER service' })
    expect(conflictOf(await rename(id, 'Service', 'Customer service'))).toEqual({ reason: 'renamed', name: 'CUSTOMER service' })
    // the same once more is no conflict
    expect((await rename(id, 'CUSTOMER service', 'Customer service')).status).toBe(200)
    expect((await rename(Bun.randomUUIDv7(), 'x', 'y')).status).toBe(404)
  })

  test('a deleted folder leaves its agents, in no folder', async () => {
    await r.project('Refunds', [agent('a', 'One'), agent('b', 'Two')])
    await r.call(r.editor, 'POST', '/outside', OUTSIDE)
    const folder = await r.folder('Customer service')
    await r.note(['One', 'Travel desk'], { folder, addTags: ['keep'] })
    const seen = (await r.list({ folder })).items.map(refOf)
    expect((await r.call(r.editor, 'DELETE', `/folders/${folder}`)).status).toBe(204)
    expect(await r.list()).toMatchObject({ total: 3, choices: { folders: [], inNoFolder: 3, inAnyFolder: 0 } })
    expect(await notes(['One', 'Travel desk'])).toMatchObject([{ folder: null, tags: ['keep'], revision: 2 }, { folder: null, tags: ['keep'], revision: 3 }])
    // a page from before is told: the folder that it shows is gone
    expect(conflictOf(await r.call(r.editor, 'POST', '/notes', { agents: seen, addTags: ['x'] }))).toMatchObject({ reason: 'changed', total: 2 })
    expect((await r.call(r.editor, 'DELETE', `/folders/${folder}`)).status).toBe(404)
    expect((await r.audits('studio.registry.folder_changed')).at(-1)!.details).toEqual({ folderId: folder, change: 'deleted', agents: 2 })
  })

  test('at most 200 of them', async () => {
    await r.w.t.admin`insert into studio_registry_folders (id, org_id, name, name_key) select gen_random_uuid(), ${r.A}, 'Folder ' || n, 'folder ' || n from generate_series(1, ${L.folders}) n`
    expect(code(await r.call(r.editor, 'POST', '/folders', { name: 'One more' }))).toEqual([422, 'limit_reached', 'studio_registry_folders'])
  })
})

describe('views that a person keeps', () => {
  test('a filter with its order, for this person alone', async () => {
    const filters = { search: 'invoice', tag: 'EU only', state: 'works', sort: 'cost' }
    const kept = await r.call(r.viewer, 'POST', '/views', { name: 'Expensive', filters })
    expect([kept.status, kept.body]).toEqual([201, { id: expect.any(String), name: 'Expensive', filters }])
    expect(StudioRegistryViews.parse((await r.call(r.viewer, 'GET', '/views')).body).views).toEqual([kept.body])
    expect((await r.call(r.editor, 'GET', '/views')).body).toEqual({ views: [] })
    expect((await r.call(r.editor, 'DELETE', `/views/${kept.body.id}`)).status).toBe(404)
    // the same again is the same view; other filters under this name are asked about first
    expect((await r.call(r.viewer, 'POST', '/views', { name: 'EXPENSIVE', filters })).body.id).toBe(kept.body.id)
    expect(conflictOf(await r.call(r.viewer, 'POST', '/views', { name: 'expensive', filters: { sort: 'runs' } }))).toEqual({ reason: 'name_taken', name: 'EXPENSIVE' })
    expect((await r.call(r.viewer, 'POST', '/views', { name: 'Expensive', filters: { sort: 'runs' }, again: true })).body).toEqual({ id: kept.body.id, name: 'Expensive', filters: { search: '', sort: 'runs' } })
    expect((await r.call(r.viewer, 'DELETE', `/views/${kept.body.id}`)).status).toBe(204)
    expect((await r.call(r.viewer, 'GET', '/views')).body).toEqual({ views: [] })
  })
})

describe('who may do it', () => {
  test('a viewer changes nothing, an editor no settings, and nobody from outside finds anything', async () => {
    const id = await r.project('Refunds', [agent('a', 'One')])
    const folder = await r.folder('Customer service')
    const outside = (await r.call(r.editor, 'POST', '/outside', OUTSIDE)).body.item.outside.id as string
    const note = { agents: [{ projectId: id, agent: 'a', revision: 0 }], folder }
    const changes: Array<[string, string, unknown?]> = [
      ['POST', '/notes', note], ['POST', '/folders', { name: 'Mine' }], ['PATCH', `/folders/${folder}`, { name: 'Mine', before: 'Customer service' }], ['DELETE', `/folders/${folder}`], ['POST', '/outside', OUTSIDE],
      ['PATCH', `/outside/${outside}`, { ...OUTSIDE, name: 'Mine', revision: 1 }], ['DELETE', `/outside/${outside}`], ['POST', '/card', { card: '{}' }], ['PUT', '/settings', { ownersNeeded: true }],
    ]
    for (const [method, path, body] of changes) {
      expect([path, (await r.call(r.viewer, method, path, body)).status]).toEqual([path, 403])
      expect([path, (await r.call(r.c.members.B.owner, method, path, body)).status]).toEqual([path, 404])
      expect([path, (await r.call(null as never, method, path, body)).status]).toEqual([path, 401])
    }
    expect((await r.call(r.editor, 'PUT', '/settings', { ownersNeeded: true })).status).toBe(403)
    expect(await r.list()).toMatchObject({ total: 2, ownersNeeded: false, choices: { folders: [{ name: 'Customer service', count: 0 }] } })
    // and in their own organisation the numbers of ours are nothing
    const theirs = (method: string, path: string, body?: unknown) => r.w.call(r.c.members.B.owner, method, `/api/v1/orgs/${r.c.orgB.id}/studio/registry${path}`, body)
    for (const [method, path, body] of changes.filter(([, path]) => path.includes(folder) || path.includes(outside) || path === '/notes')) expect([path, (await theirs(method, path, body)).status]).toEqual([path, path === '/notes' ? 400 : 404])
    expect((await theirs('POST', '/notes', { ...note, folder: null })).status).toBe(404)
  })
})

describe('somebody who answers for agents leaves', () => {
  test('nobody answers from then on, and the Owners and Admins hear it once', async () => {
    await r.project('Refunds', [agent('a', 'One'), agent('b', 'Two'), agent('c', 'Three')])
    await r.call(r.editor, 'POST', '/outside', OUTSIDE)
    const leaver = await r.w.signIn(uniqueEmail('leaver'))
    await addMember(r.w, r.A, leaver, 'admin')
    await r.note(['One', 'Two', 'Travel desk'], { owner: { kind: 'person', id: leaver.userId } })
    await r.note(['Three'], { owner: { kind: 'person', id: r.editor.userId } })
    expect((await r.w.call(r.owner, 'DELETE', `/api/v1/orgs/${r.A}/members/${leaver.userId}`)).status).toBe(204)
    expect(await notes(['One', 'Two', 'Travel desk', 'Three'])).toMatchObject([{ owner: null }, { owner: null }, { owner: null }, { owner: { id: r.editor.userId } }])
    expect(names(await r.list({ owner: 'nobody' }))).toEqual(['One', 'Travel desk', 'Two'])
    const told = (await r.w.t.admin`select user_id::text as who, payload from notifications where type = 'studio.agents.nobody'`) as Array<{ who: string; payload: unknown }>
    expect(told.map(({ who }) => who).toSorted()).toEqual([r.owner.userId, r.admin.userId].toSorted())
    expect(told[0]!.payload).toEqual({ personName: expect.any(String), count: 3 })
    expect((await r.audits('studio.registry.owner_left')).at(-1)).toMatchObject({ actor: r.owner.userId, details: { userId: leaver.userId, agents: 3, skills: 0, tables: 0 } })
    // whoever comes back does not answer for them again by themselves, and leaving again tells nobody
    await addMember(r.w, r.A, leaver, 'viewer')
    expect(await r.list({ owner: 'nobody' })).toMatchObject({ total: 3 })
    expect((await r.w.call(leaver, 'DELETE', `/api/v1/orgs/${r.A}/members/${leaver.userId}`)).status).toBeLessThan(500)
    expect(await r.w.t.admin`select 1 from notifications where type = 'studio.agents.nobody'`).toHaveLength(2)
  })

  test('somebody writes a tag at the same moment: the person who left does not come back with it', async () => {
    const project = await r.project('Refunds', [agent('a', 'One')])
    const leaver = await r.w.signIn(uniqueEmail('leaver'))
    await addMember(r.w, r.A, leaver, 'admin')
    await r.note(['One'], { owner: { kind: 'person', id: leaver.userId } })
    let goes: Promise<Answer>
    await r.w.t.db.withOrg(r.A, async (tx) => {
      // as `note` does it: it has read who answers, and writes it again with the tag
      await lockRegistry(tx)
      goes = r.w.call(r.owner, 'DELETE', `/api/v1/orgs/${r.A}/members/${leaver.userId}`)
      await Bun.sleep(400)
      await writeNotes(tx, [{ projectId: project, agent: 'a', folderId: null, ownerId: leaver.userId, ownerRole: null, tags: ['new'] }], r.editor.userId, new Date())
    }, { userId: r.editor.userId })
    expect((await goes!).status).toBe(204)
    expect(await notes(['One'])).toMatchObject([{ owner: null, tags: ['new'] }])
  })

  test('nobody answers for their skills and decision tables any more either, and only the record says so', async () => {
    const { admin } = r.w.t
    const leaver = await r.w.signIn(uniqueEmail('leaver'))
    await addMember(r.w, r.A, leaver, 'editor')
    for (const [name, who] of [['polite-letters', leaver], ['short-letters', r.editor]] as const) await admin`insert into studio_texts (id, org_id, name, version, owner_id) values (gen_random_uuid(), ${r.A}, ${name}, 1, ${who.userId})`
    await admin`insert into studio_decision_tables (id, org_id, name, version, owner_id) values (gen_random_uuid(), ${r.A}, 'delay-points', 1, ${leaver.userId})`
    expect((await r.w.call(r.owner, 'DELETE', `/api/v1/orgs/${r.A}/members/${leaver.userId}`)).status).toBe(204)
    const owners = await admin`select name, owner_id::text as who from studio_texts where org_id = ${r.A} and name like '%-letters' union all select name, owner_id::text from studio_decision_tables where org_id = ${r.A} order by 1`
    expect([...owners]).toEqual([{ name: 'delay-points', who: null }, { name: 'polite-letters', who: null }, { name: 'short-letters', who: r.editor.userId }])
    expect((await r.audits('studio.registry.owner_left')).at(-1)).toMatchObject({ details: { userId: leaver.userId, agents: 0, skills: 1, tables: 1 } })
    expect(await admin`select 1 from notifications where type = 'studio.agents.nobody'`).toHaveLength(0)
    await admin`delete from studio_texts where org_id = ${r.A} and name like '%-letters'`
    await admin`delete from studio_decision_tables where org_id = ${r.A}`
  })

  test('with the switch off, nobody answers all the same, and no notice leads to a page that is not there', async () => {
    await r.project('Refunds', [agent('a', 'One')])
    const leaver = await r.w.signIn(uniqueEmail('leaver'))
    await addMember(r.w, r.A, leaver, 'editor')
    await r.note(['One'], { owner: { kind: 'person', id: leaver.userId } })
    isOn = false
    expect((await r.w.call(r.owner, 'DELETE', `/api/v1/orgs/${r.A}/members/${leaver.userId}`)).status).toBe(204)
    expect(await notes(['One'])).toMatchObject([{ owner: null }])
    expect(await r.w.t.admin`select 1 from notifications where type = 'studio.agents.nobody'`).toHaveLength(0)
  })
})

describe('a release that needs somebody who answers for each agent', () => {
  test('only when an Owner or Admin wants it, and only while the switch is on', async () => {
    const id = await r.project('Refunds', [agent('booker', 'Books'), agent('reader', 'Reads')])
    const ownersNeed = async (forTests = false) => {
      const page = StudioReleasePage.parse((await r.w.call(r.editor, 'GET', `/api/v1/orgs/${r.A}/studio/projects/${id}/release`)).body)
      return (forTests ? page.needsForTests : page.needs).find((need) => need.code === 'owners')
    }
    expect(await ownersNeed()).toBeUndefined()
    for (let twice = 0; twice < 2; twice++) expect((await r.call(r.admin, 'PUT', '/settings', { ownersNeeded: true })).body).toEqual({ ownersNeeded: true })
    expect((await r.audits('studio.registry.settings_changed')).map(({ details }) => details)).toEqual([{ ownersNeeded: true }])
    expect((await r.list()).ownersNeeded).toBe(true)
    expect(await ownersNeed()).toMatchObject({ ok: false, waiting: ['booker', 'reader'], left: 2, total: 2, message: expect.stringContaining('Nobody answers for 2 of 2 agents: booker, reader.') })
    expect(await ownersNeed(true)).toBeUndefined()
    const ask = await r.w.call(r.editor, 'POST', `/api/v1/orgs/${r.A}/studio/projects/${id}/releases`, { version: 1, words: 'Please.' })
    expect([ask.status, ask.body.error.details.needs.map((need: { code: string }) => need.code)]).toEqual([409, expect.arrayContaining(['owners'])])
    await r.note(['Books'], { owner: { kind: 'role', name: 'it-lead' } })
    expect(await ownersNeed()).toMatchObject({ ok: false, waiting: ['reader'], left: 1 })
    await r.note(['Reads'], { owner: { kind: 'person', id: r.editor.userId } })
    expect(await ownersNeed()).toMatchObject({ ok: true, waiting: [], left: 0, total: 2, message: '' })
    await r.note(['Reads'], { owner: null })
    await r.flag(false)
    try {
      expect(await ownersNeed()).toBeUndefined()
    } finally {
      await r.flag(true)
    }
    await r.call(r.admin, 'PUT', '/settings', { ownersNeeded: false })
    expect(await ownersNeed()).toBeUndefined()
  })
})
