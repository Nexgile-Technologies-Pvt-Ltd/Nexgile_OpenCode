/**
 * The history of a project says what happened to what (#1865), through the routes and on PostgreSQL:
 *
 * - each line names what it is about as it is called now, and what was deleted for good by the name that it had then;
 * - a name is read in the reader's own transaction: somebody else's own view, a file that they may not open and a drawing that nobody else has
 *   seen yet stay without one;
 * - what a module writes to the audit log itself (a knowledge file's new name, an automation, a feedback theme) stands in the history too, once,
 *   with the person, the automation or the token that did it; a change of the organisation's own files stands in no project;
 * - each kind of thing that has a name can be asked for, also when it is gone.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { type SpecActivityEntry, SpecActivityPage } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { NAMED_TYPES, namesOfActivity } from '../activity-about.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let owner: Person
let editor: Person
let projectId = ''
let otherId = ''
const org = () => `/api/v1/orgs/${c.orgA.id}`
const project = () => `${org()}/spec-projects/${projectId}`

async function call(who: Person, method: string, path: string, body?: unknown): Promise<any> {
  w.clock.now += 1000
  const res = await w.call(who, method, path, body, method === 'POST' ? { 'idempotency-key': crypto.randomUUID() } : {})
  expect([method, path, res.status < 300 ? 'ok' : res.status, res.body?.error]).toEqual([method, path, 'ok', undefined])
  return res.body
}
const feed = async (who = owner, id = projectId): Promise<SpecActivityEntry[]> => SpecActivityPage.parse(await call(who, 'GET', `${org()}/spec-projects/${id}/activity?limit=50`)).items
/** What the newest lines say: the verb and the name, `†` for what is gone. */
const lines = async (n: number, who = owner) => (await feed(who)).slice(0, n).map((one) => [one.verb.replace('specs.', ''), one.about ? `${one.about.number ? `${one.about.number} ` : ''}${one.about.name}${one.about.isGone ? ' †' : ''}` : null])

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'names')
  owner = c.members.A.owner
  editor = c.members.A.editor
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const by = { userId: owner.userId, source: 'person' as const }
  await w.t.db.withOrg(c.orgA.id, async (tx) => {
    for (const key of ['SHOP', 'TILL']) {
      const { id } = await createProject(tx, sctx, by, { name: `Project ${key}`, key, visibility: 'private' })
      await putMember(tx, sctx, by, id, editor.userId, 'editor')
      if (key === 'SHOP') projectId = id
      else otherId = id
    }
  }, { userId: owner.userId })
}, 120_000)
afterAll(async () => {
  await w?.close()
}, 60_000)

describe('the names of what the history is about', () => {
  test('a thing is named as it is called now, and once it is deleted by the name that it had', async () => {
    const phase = await call(owner, 'POST', `${project()}/phases`, { name: 'Gift cards first' })
    const category = await call(owner, 'POST', `${project()}/design-categories`, { name: 'Screens of cards' })
    const term = await call(owner, 'POST', `${project()}/terms`, { term: 'Gift card', meaning: 'A card with an amount', state: 'agreed' })
    expect(await lines(3)).toEqual([['term.created', 'Gift card'], ['design_category.created', 'Screens of cards'], ['phase.created', 'Gift cards first']])
    await call(owner, 'PATCH', `${org()}/phases/${phase.id}`, { name: 'Gift cards second' })
    expect(await lines(4)).toEqual([['phase.updated', 'Gift cards second'], ['term.created', 'Gift card'], ['design_category.created', 'Screens of cards'], ['phase.created', 'Gift cards second']])
    await call(owner, 'DELETE', `${org()}/phases/${phase.id}`)
    await call(owner, 'DELETE', `${org()}/design-categories/${category.id}`)
    await call(owner, 'DELETE', `${project()}/terms/${term.id}`)
    expect(await lines(3)).toEqual([['term.deleted', 'Gift card †'], ['design_category.deleted', 'Screens of cards †'], ['phase.deleted', 'Gift cards second †']])
    // the older lines have it too, as it was called at the end
    expect((await lines(7)).slice(3)).toEqual([['phase.updated', 'Gift cards second †'], ['term.created', 'Gift card †'], ['design_category.created', 'Screens of cards †'], ['phase.created', 'Gift cards second †']])
  })

  test('a work item has its title beside its key, and so has a deleted one', async () => {
    const item = await call(owner, 'POST', `${project()}/work-items`, { title: 'Print the gift cards' })
    expect(await lines(1)).toEqual([['work_item.created', 'Print the gift cards']])
    await call(owner, 'DELETE', `${org()}/work-items/${item.key}`)
    expect(await lines(2)).toEqual([['work_item.deleted', 'Print the gift cards †'], ['work_item.created', 'Print the gift cards †']])
    expect((await feed())[0]!.data.item).toBe(item.key)
  })

  test("somebody's own view is named for them alone, and a shared one for everybody, deleted too", async () => {
    const own = await call(editor, 'POST', `${project()}/views`, { name: 'What I still owe', kind: 'table', query: {}, shared: false })
    expect(await lines(1, editor)).toEqual([['view.created', 'What I still owe']])
    expect(await lines(1)).toEqual([['view.created', null]])
    await call(editor, 'DELETE', `${org()}/views/${own.id}`)
    // nobody is told its name after its end, also not in the line that made it
    expect(await lines(2, editor)).toEqual([['view.deleted', null], ['view.created', null]])
    const shared = await call(editor, 'POST', `${project()}/views`, { name: 'The gift card board', kind: 'board', query: {}, shared: true })
    expect(await lines(1)).toEqual([['view.created', 'The gift card board']])
    await call(owner, 'DELETE', `${org()}/views/${shared.id}`)
    expect(await lines(1, editor)).toEqual([['view.deleted', 'The gift card board †']])
    const kept = await w.t.admin`select object_name from spec_activity where org_id = ${c.orgA.id} and verb = 'specs.view.deleted' order by id`
    expect(kept.map((one: { object_name: string | null }) => one.object_name)).toEqual([null, 'The gift card board'])
  })

  test('every kind that has a name can be asked for, and one that does not exist has none', async () => {
    const entries = NAMED_TYPES.map((objectType, i) => ({ id: String(i + 1), objectType, objectId: crypto.randomUUID() }))
    const names = await w.t.db.withOrg(c.orgA.id, (tx) => namesOfActivity(tx, projectId, entries), { userId: owner.userId })
    expect(names.size).toBe(0)
    // an id that is no id of a row (a settings page, a check of the code) is not asked for
    expect((await w.t.db.withOrg(c.orgA.id, (tx) => namesOfActivity(tx, projectId, [{ id: '1', objectType: 'release', objectId: 'none' }]), { userId: owner.userId })).size).toBe(0)
  })

  test('the thing of another project is not named, although the entry says its id', async () => {
    const phase = await call(owner, 'POST', `${org()}/spec-projects/${otherId}/phases`, { name: 'Only in the till' })
    const names = await w.t.db.withOrg(c.orgA.id, (tx) => namesOfActivity(tx, projectId, [{ id: '1', objectType: 'phase', objectId: phase.id }]), { userId: owner.userId })
    expect(names.size).toBe(0)
  })
})

describe('what only the audit log was told', () => {
  const note = async (who: Person, name: string, at = project()): Promise<{ id: string }> => (await call(who, 'POST', `${at}/knowledge/notes`, { name, markdown: `${name}: from 10 to 500.` })).file

  test("a file's new name, its move to another project and its end stand in the history, once each", async () => {
    const text = 'Cards from 10 to 500.'
    const upload = await call(editor, 'POST', `${project()}/knowledge`, { files: [{ name: 'Prices of cards.md', contentType: 'text/markdown', sizeBytes: text.length, sha256: createHash('sha256').update(text).digest('hex') }] })
    const id: string = upload.files[0].id
    // its text is not what this is about: the file is as it is once it was read
    await w.t.admin`update knowledge_files set status = 'ready' where id = ${id}`
    const file = { id }
    await call(editor, 'PATCH', `${org()}/knowledge/${file.id}`, { name: 'Prices of gift cards.md' })
    const [renamed] = await feed()
    expect(renamed).toMatchObject({ verb: 'specs.knowledge.file_renamed', objectType: 'knowledge_file', objectId: file.id, source: 'person', actorUserId: editor.userId, about: { name: 'Prices of gift cards.md' } })
    await call(editor, 'PATCH', `${org()}/knowledge/${file.id}`, { projectId: otherId })
    expect((await feed()).filter((one) => one.objectId === file.id).map((one) => one.verb)).toEqual(['specs.knowledge.file_moved_out', 'specs.knowledge.file_renamed', 'specs.knowledge.file_added'])
    // the file is of the other project now, so this one does not name it any more
    expect((await feed())[0]!.about).toBeUndefined()
    expect((await feed(owner, otherId))[0]).toMatchObject({ verb: 'specs.knowledge.file_moved_in', about: { name: 'Prices of gift cards.md' } })
    await call(editor, 'DELETE', `${org()}/knowledge/${file.id}`)
    const [deleted] = await feed(owner, otherId)
    expect(deleted).toMatchObject({ verb: 'specs.knowledge.file_deleted', actorUserId: editor.userId })
    // a file's name is never kept: once its row is purged, nothing has it any more
    const kept = await w.t.admin`select object_name from spec_activity where org_id = ${c.orgA.id} and object_type = 'knowledge_file' and object_name is not null`
    expect(kept).toHaveLength(0)
    const audited = await w.t.admin`select action from audit_events where org_id = ${c.orgA.id} and target_id = ${file.id} order by id`
    expect(audited.map((one: { action: string }) => one.action).filter((one: string) => /renamed|moved|deleted/.test(one))).toEqual(['specs.knowledge.file_renamed', 'specs.knowledge.file_moved', 'specs.knowledge.file_deleted'])
  })

  test('a folder is in it once, although its own module writes the line, and is named after its end', async () => {
    const made = await call(editor, 'POST', `${project()}/knowledge-folders`, { name: 'Interviews' })
    const id = made.id ?? made.folder.id
    await call(editor, 'DELETE', `${org()}/knowledge-folders/${id}`)
    expect((await feed()).filter((one) => one.objectId === id).map((one) => [one.verb, one.about ?? null])).toEqual([
      ['specs.knowledge.folder_deleted', { name: 'Interviews', isGone: true }],
      ['specs.knowledge.folder_created', { name: 'Interviews', isGone: true }],
    ])
  })

  test('an automation is told when it is made, changed and deleted; what it does names it', async () => {
    const { automation } = await call(owner, 'POST', `${project()}/automations`, { name: 'Weekly look', trigger: { type: 'schedule', cron: '0 9 * * 1', timezone: 'UTC' }, action: { type: 'agent_prompt', instructions: 'Say what is unclear.' } })
    expect((await feed())[0]).toMatchObject({ verb: 'specs.automation.created', objectType: 'automation', actorUserId: owner.userId, about: { name: 'Weekly look' } })
    await w.t.admin`insert into spec_activity (org_id, project_id, actor_user_id, source, source_ref, verb, object_type, object_id, data)
      values (${c.orgA.id}, ${projectId}, ${owner.userId}, 'automation', ${`automation:${automation.id}`}, 'specs.goals.changed', 'spec_project', ${projectId}, '{}')`
    expect((await feed())[0]).toMatchObject({ verb: 'specs.goals.changed', source: 'automation', automationName: 'Weekly look' })
    await call(owner, 'DELETE', `${org()}/automations/${automation.id}`)
    const [gone, did] = await feed()
    expect(gone).toMatchObject({ verb: 'specs.automation.deleted', about: { name: 'Weekly look', isGone: true } })
    expect(did!.automationName).toBeUndefined()
  })

  test('a theme of the feedback is told with its number, and who may not see the project learns nothing', async () => {
    const theme = await call(editor, 'POST', `${project()}/themes`, { title: 'Cards arrive late' })
    expect((await feed())[0]).toMatchObject({ verb: 'specs.feedback.theme_created', about: { name: 'Cards arrive late', number: String(theme.number ?? theme.theme.number) } })
    const res = await w.call(c.members.A.viewer, 'GET', `${project()}/activity`)
    expect(res.status).toBe(404)
  })

  test("a file of the organisation's own knowledge stands in no project", async () => {
    const before = (await feed()).length
    const file = await note(owner, 'House rules', org())
    await call(owner, 'PATCH', `${org()}/knowledge/${file.id}`, { name: 'Our house rules' })
    await call(owner, 'DELETE', `${org()}/knowledge/${file.id}`)
    expect((await feed()).length).toBe(before)
  })
})
