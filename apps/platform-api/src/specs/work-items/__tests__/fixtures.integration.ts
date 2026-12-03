/**
 * SPC-10 step 11: `createWorkItemsFixture` on SPC-01's `createSpecsFixture` makes the five items of the seed's PLAN
 * in the fixture spec, keyed from 1 in its project, with the parents, statuses and requirement ids of their lines and
 * an `_Item:` line each in the live tasks.md; a second fixture in the same organisation gets its own project and keys.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { parseSpecMarkdown, readSpecTasks } from '@nexgile/spec-editor'
import { createSpecsFixture } from '../../__tests__/fixtures.ts'
import { createWorkItemsFixture, WORK_ITEMS_PLAN } from './fixtures.ts'

setDefaultTimeout(60_000)

let t: TestDatabase
beforeAll(async () => {
  t = await createTestDatabase()
})
afterAll(async () => {
  await t?.drop()
})

describe('createWorkItemsFixture', () => {
  test('the five items of the PLAN, by key and by task line, each named in tasks.md', async () => {
    const f = await createSpecsFixture(t.db)
    const w = await createWorkItemsFixture(t.db, f)
    const k = f.project.key
    expect(w.keys).toEqual([1, 2, 3, 4, 5].map((n) => `${k}-${n}`))
    expect(w.byTask['2.1']).toBe(w.items[`${k}-3`]!)
    expect(Object.values(w.items).map((i) => ({ title: i.title, status: i.status, parent: i.parentNumber, reqs: i.requirementIds, by: i.createdBy, spec: i.specId }))).toEqual([
      { title: 'Set up the project structure', status: 'ready', parent: null, reqs: ['1.1', '2.3'], by: f.people.owner.userId, spec: f.spec.id },
      { title: 'Implement the data models', status: 'ready', parent: null, reqs: [], by: f.people.owner.userId, spec: f.spec.id },
      { title: 'Create the User model', status: 'done', parent: 2, reqs: ['1.2'], by: f.people.owner.userId, spec: f.spec.id },
      { title: 'Write unit tests for the User model', status: 'ready', parent: 2, reqs: [], by: f.people.owner.userId, spec: f.spec.id },
      { title: 'Wire the API', status: 'in_progress', parent: null, reqs: [], by: f.people.owner.userId, spec: f.spec.id },
    ])
    const [doc] = (await f.inA((tx) => tx.sql`select markdown from spec_documents where id = ${w.documentId}`)) as Array<{ markdown: string }>
    expect(readSpecTasks(parseSpecMarkdown(doc?.markdown ?? '', 'tasks').doc).map((l) => [l.id, l.itemKey])).toEqual([
      ['1', `${k}-1`],
      ['2', `${k}-2`],
      ['2.1', `${k}-3`],
      ['2.2', `${k}-4`],
      ['3', `${k}-5`],
    ])
    expect(WORK_ITEMS_PLAN).toContain('- [-] 3. Wire the API')
  })

  test('a second fixture gets its own project and keys', async () => {
    const f = await createSpecsFixture(t.db)
    const w = await createWorkItemsFixture(t.db, f)
    expect(w.keys[0]).toBe(`${f.project.key}-1`)
    expect(Object.keys(w.items)).toHaveLength(5)
  })
})
