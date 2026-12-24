/**
 * Changes of one project that meet, on PostgreSQL: a creation and a restore hold the project's row and wait for a
 * spec's, a change of a spec holds the spec's row and then writes the time of the project. None of them ends as a
 * deadlock (which was an error 500 for one of the two people).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ApiError } from '../../http/errors.ts'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { createProject, createSpec, deleteSpec, getProject, restoreSpec, touchProject, updateSpec } from '../store.ts'
import { createSpecsFixture, type SpecsFixture } from './fixtures.ts'

let t: PlatformTestDb
let f: SpecsFixture

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
})
afterAll(async () => {
  await t?.drop()
})

const project = (name: string, key: string) => f.inA((tx) => createProject(tx, f.ctx, f.people.owner, { name, key, visibility: 'private' }), f.people.owner.userId)
const spec = (projectId: string, name: string) => f.inA((tx) => createSpec(tx, f.ctx, f.people.owner, projectId, { name, type: 'feature' }), f.people.owner.userId)

/** What a refused change answers; anything that is not a refusal (a deadlock) stays an error of the test. */
const codeOf = (err: unknown): string => {
  if (err instanceof ApiError) return err.code
  throw err
}

/** Until another connection of the test's database waits for a lock. */
async function somebodyWaits(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const [row] = (await t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }]
    if (row.n > 0) return
    await Bun.sleep(25)
  }
  throw new Error('nobody waited for a lock')
}

describe('two changes of one project at the same moment', () => {
  test('a spec is renamed while somebody restores it: the name is changed, the restore is refused', async () => {
    const p = await project('Renamed meanwhile', 'RNM')
    const made = await spec(p.id, 'Subscribers')
    let restored: Promise<string> | undefined
    await f.inA(async (tx) => {
      await tx.named('test.hold_spec')`select 1 from specs where id = ${made.spec.id} for update`
      restored = f.inA((other) => restoreSpec(other, f.ctx, f.people.owner, made.spec.id), f.people.owner.userId).then(() => 'restored', codeOf)
      restored.catch(() => {})
      await somebodyWaits()
      await updateSpec(tx, f.ctx, f.people.editor, made.spec.id, { title: 'Subscribers and SIM cards' })
    }, f.people.editor.userId)
    expect(await restored!).toBe('conflict')
    const [row] = (await t.admin`select title, deleted_at from specs where id = ${made.spec.id}`) as [{ title: string; deleted_at: Date | null }]
    expect(row).toEqual({ title: 'Subscribers and SIM cards', deleted_at: null })
  })

  test('a spec is created with the name of one that is deleted at this moment: both go through', async () => {
    const p = await project('Replaced meanwhile', 'RPM')
    const made = await spec(p.id, 'Billing')
    let created: Promise<string> | undefined
    await f.inA(async (tx) => {
      await tx.named('test.delete_spec')`update specs set deleted_at = now() where id = ${made.spec.id}`
      created = f.inA((other) => createSpec(other, f.ctx, f.people.owner, p.id, { name: 'Billing', type: 'feature' }), f.people.owner.userId).then((s) => s.spec.slug, codeOf)
      created.catch(() => {})
      await somebodyWaits()
      await touchProject(tx, p.id, new Date(f.ctx.now()))
    }, f.people.owner.userId)
    expect(await created!).toBe('billing')
  })

  test('many people rename, delete, restore and create in one project: nobody gets a deadlock', async () => {
    const p = await project('Busy', 'BSY')
    const made = await spec(p.id, 'Contended')
    const change = (n: number) => {
      if (n % 4 === 0) return f.inA((tx) => updateSpec(tx, f.ctx, f.people.owner, made.spec.id, { title: `Contended ${n}` }), f.people.owner.userId)
      if (n % 4 === 1) return f.inA((tx) => deleteSpec(tx, f.ctx, f.people.owner, made.spec.id), f.people.owner.userId)
      if (n % 4 === 2) return f.inA((tx) => restoreSpec(tx, f.ctx, f.people.owner, made.spec.id), f.people.owner.userId)
      return spec(p.id, 'Contended')
    }
    const answers = await Promise.all(Array.from({ length: 40 }, (_, n) => change(n).then(() => 'done', codeOf)))
    expect(answers.filter((a) => !['done', 'not_found', 'conflict'].includes(a))).toEqual([])
    expect(answers).toContain('done')
  })

  test('a change writes the time of the project, never an earlier one', async () => {
    const p = await project('Touched', 'TCH')
    const later = new Date(p.updatedAt.getTime() + 60_000)
    await f.inA((tx) => touchProject(tx, p.id, later), f.people.owner.userId)
    await f.inA((tx) => touchProject(tx, p.id, p.updatedAt), f.people.owner.userId)
    expect((await f.inA((tx) => getProject(tx, p.id), f.people.owner.userId))?.updatedAt).toEqual(later)
  })
})
