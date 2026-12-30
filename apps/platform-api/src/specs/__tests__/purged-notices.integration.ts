/**
 * The notices about what goes for good (purged-notices.ts): somebody who lost their access to a private project does not find them again once
 * nothing says any more that it is shut to them, and the next project with its key does not get them.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { Inbox } from '../../notifications/inbox.ts'
import { purgeSpecs } from '../jobs.ts'
import { createProjectDoc, deleteProjectDoc } from '../project-docs.ts'
import { forgetProjectNotices } from '../purged-notices.ts'
import { archiveProject, createProject, createSpec, deleteSpec, putMember, removeMember, restoreSpec, type SpecsContext } from '../store.ts'
import { createSpecsFixture, type SpecsFixture } from './fixtures.ts'

const DAY = 86_400_000

let t: PlatformTestDb
let f: SpecsFixture
let inbox: Inbox

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
  inbox = new Inbox(t.db)
})
afterAll(() => t?.drop())

const ago = (days: number): SpecsContext => ({ ...f.ctx, now: () => Date.now() - days * DAY })
const inA = <T,>(fn: Parameters<SpecsFixture['inA']>[0]) => f.inA(fn, f.people.owner.userId) as Promise<T>
const uuid = () => Bun.randomUUIDv7()

/** A notice as `notify` writes it, some days old. */
async function told(who: { userId: string }, type: string, payload: Record<string, unknown>, daysAgo = 35): Promise<string> {
  const id = uuid()
  const resource = typeof payload.documentId === 'string' ? ['spec_document', payload.documentId] : typeof payload.projectId === 'string' ? ['spec_project', payload.projectId] : [null, null]
  await t.admin`insert into notifications (id, org_id, user_id, type, payload, resource_type, resource_id, created_at) values (${id}, ${f.orgA.id}, ${who.userId}, ${type}, ${payload}, ${resource[0]}, ${resource[1]}, ${new Date(Date.now() - daysAgo * DAY)})`
  return id
}
const inboxOf = async (who: { userId: string }) => (await inbox.list(who.userId, { limit: 100 })).items.map((i) => i.id)
const left = async (ids: readonly string[]) => {
  const rows = (await t.admin`select id from notifications where id = any(${`{${ids.join(',')}}`}::uuid[])`) as Array<{ id: string }>
  return ids.filter((id) => rows.some((r) => r.id === id))
}
const comment = (key: string, documentId: string, more: object = {}) => ({ projectKey: key, specSlug: null, documentKind: 'steering', documentId, threadId: uuid(), actorName: 'Olivia', ...more })

test('the notices of a closed project do not come back to somebody who lost their access, nor to the next project with its key', async () => {
  const { owner, viewer } = f.people
  const secret = await inA<{ id: string }>((tx) => createProject(tx, ago(40), owner, { name: 'Merger with Globex', key: 'MERGE', visibility: 'private' }))
  const doc = await inA<{ id: string }>((tx) => createProjectDoc(tx, ago(40), owner, secret.id, { kind: 'steering', name: 'the-price', title: 'The price' }))
  await inA((tx) => putMember(tx, ago(40), owner, secret.id, viewer.userId, 'viewer'))
  const setId = uuid()
  await t.admin`insert into question_sets (id, org_id, project_id, state, title) values (${setId}, ${f.orgA.id}, ${secret.id}, 'draft', 'Who may know')`
  const theirs = [
    await told(viewer, 'specs.member.added', { projectId: secret.id, projectKey: 'MERGE', projectName: 'Merger with Globex', role: 'viewer', actorName: 'Olivia' }),
    await told(viewer, 'specs.comment.mentioned', comment('MERGE', doc.id)),
  ]
  const asked = await told(viewer, 'specs.question_set.sent', { setId, count: 2, dueOn: null, actorName: 'Olivia' })
  const other = await told(viewer, 'specs.comment.mentioned', comment('NEX', f.documents[0]!.id, { specSlug: f.spec.slug, documentKind: 'requirements' }))
  const owners = await told(owner, 'specs.comment.replied', comment('MERGE', doc.id))
  expect((await inboxOf(viewer)).sort()).toEqual([...theirs, asked, other].sort())

  // they leave the project: what it told them is shut to them, also while it is archived
  await inA((tx) => removeMember(tx, ago(36), owner, secret.id, viewer.userId))
  expect((await inboxOf(viewer)).sort()).toEqual([asked, other].sort())
  await inA((tx) => archiveProject(tx, ago(29), owner, secret.id))
  await purgeSpecs(t.db, Date.now())
  expect(await left([...theirs, owners])).toEqual([...theirs, owners]) // it can still be brought back

  // two days later it is gone for good, and somebody begins another project with its key
  await purgeSpecs(t.db, Date.now() + 2 * DAY)
  expect(await t.admin`select 1 from spec_projects where id = ${secret.id}`).toHaveLength(0)
  await inA((tx) => createProject(tx, ago(0), owner, { name: 'Merge the two baskets', key: 'MERGE', visibility: 'organisation' }))
  expect(await inboxOf(viewer)).toEqual([other])
  expect(await left([...theirs, asked, owners])).toEqual([])
})

test('with a spec or a document go its notices and those of its work items; a newer spec with the same name, and what came back, keep theirs', async () => {
  const { owner, editor } = f.people
  const at = { projectId: f.project.id, projectKey: 'NEX' }
  const make = (name: string, days: number) => inA<{ spec: { id: string; slug: string }; documents: Array<{ id: string }> }>((tx) => createSpec(tx, ago(days), owner, f.project.id, { name, type: 'feature' }))
  const [old, back] = [await make('Pay later', 40), await make('Pay at the door', 40)]
  const [oldDoc, keptDoc] = [await inA<{ id: string }>((tx) => createProjectDoc(tx, ago(40), owner, f.project.id, { kind: 'steering', name: 'old-words', title: 'Old words' })), await inA<{ id: string }>((tx) => createProjectDoc(tx, ago(40), owner, f.project.id, { kind: 'steering', name: 'words', title: 'Words' }))]
  const [ofOld, ofNone] = [uuid(), uuid()]
  for (const [id, number, specId] of [[ofOld, 901, old.spec.id], [ofNone, 902, null]] as const) {
    await t.admin`insert into work_items (id, org_id, project_id, number, title, spec_id, status, created_by) values (${id}, ${f.orgA.id}, ${f.project.id}, ${number}, 'An item', ${specId}, 'ready', ${owner.userId})`
  }
  const inSpec = (made: typeof old) => ({ specSlug: made.spec.slug, documentKind: 'requirements' })
  const goes = [
    await told(editor, 'specs.comment.mentioned', comment('NEX', old.documents[0]!.id, inSpec(old))),
    await told(editor, 'specs.work_item.assigned', { ...at, itemKey: 'NEX-901', actorName: 'Olivia' }),
    await told(editor, 'specs.overlap.area', { ...at, specSlug: old.spec.slug, others: 2 }),
    await told(editor, 'specs.comment.resolved', comment('NEX', oldDoc.id)),
  ]
  await inA((tx) => deleteSpec(tx, ago(31), owner, old.spec.id))
  await inA((tx) => deleteSpec(tx, ago(31), owner, back.spec.id))
  await inA((tx) => deleteProjectDoc(tx, ago(31), owner, oldDoc.id))
  await inA((tx) => restoreSpec(tx, ago(30.5), owner, back.spec.id))
  const again = await make('Pay later', 10)
  expect(again.spec.slug).toBe(old.spec.slug)
  const stays = [
    await told(editor, 'specs.work_item.assigned', { ...at, itemKey: 'NEX-902', actorName: 'Olivia' }),
    await told(editor, 'specs.overlap.area', { ...at, specSlug: again.spec.slug, others: 1 }, 5),
    await told(editor, 'specs.comment.mentioned', comment('NEX', again.documents[0]!.id, inSpec(again)), 5),
    await told(editor, 'specs.comment.mentioned', comment('NEX', back.documents[0]!.id, inSpec(back))),
    await told(editor, 'specs.comment.resolved', comment('NEX', keptDoc.id)),
  ]
  expect(await purgeSpecs(t.db, Date.now())).toMatchObject({ specs: 1, documents: 1, failed: [] })
  expect(await left([...goes, ...stays])).toEqual(stays)
  expect((await inboxOf(editor)).filter((id) => [...goes, ...stays].includes(id)).sort()).toEqual([...stays].sort())
})

test('a project with more notices than one statement takes: some at a time, until none is left', async () => {
  const project = await inA<{ id: string }>((tx) => createProject(tx, ago(1), f.people.owner, { name: 'Loud', key: 'LOUD', visibility: 'organisation' }))
  const all: string[] = []
  for (let i = 0; i < 5; i++) all.push(await told(f.people.viewer, 'specs.work_item.assigned', { projectId: project.id, projectKey: 'LOUD', itemKey: `LOUD-${i + 1}`, actorName: 'Olivia' }, 1))
  const some = () => inA<number>((tx) => forgetProjectNotices(tx, project.id, 2))
  expect([await some(), await some(), await some(), await some()]).toEqual([2, 2, 1, 0])
  expect(await left(all)).toEqual([])
})
