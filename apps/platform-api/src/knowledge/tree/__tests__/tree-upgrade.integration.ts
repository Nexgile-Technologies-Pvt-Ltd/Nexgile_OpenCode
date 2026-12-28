/**
 * KNW-2 (#1941): a database with folders, files, notes and links from before migration 0447 reads as before after it, in the old lists and as
 * a tree by name, and the release before this one keeps writing to it.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { SQL } from 'bun'
import { expect, test } from 'bun:test'
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MIGRATIONS_DIR, runMigrations } from '@nexgile/db/src/migrate.ts'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { listFolders } from '../../folders.ts'
import { readLevel } from '../store.ts'

test('folders, files and links of before are the same rows after it, and stand by name', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'knw2-migrations-'))
  const first = readdirSync(MIGRATIONS_DIR).find((f) => f.endsWith('_knowledge_pages_in_pages.sql'))!
  for (const f of readdirSync(MIGRATIONS_DIR)) if (f < first || !f.endsWith('.sql')) cpSync(join(MIGRATIONS_DIR, f), join(dir, f))
  const old = await createTestDatabase({ migrationsDir: dir, report: false })
  const sql = new SQL(old.url, { max: 2 })
  try {
    const [org, user, project] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await sql`insert into users (id, primary_email, email_verified, display_name) values (${user}, 'old@acme.test', true, 'Olga Old')`
    await sql`insert into organizations (id, slug, name) values (${org}, ${`old-${org.slice(-8)}`}, 'Old')`
    await sql`insert into memberships (org_id, user_id, role) values (${org}, ${user}, 'owner')`
    // a project has an owner by the end of the transaction that makes it
    await sql.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, name, key, visibility, created_by) values (${project}, ${org}, 'Old', 'OLD', 'organisation', ${user})`
      await tx`insert into spec_project_members (org_id, project_id, user_id, role) values (${org}, ${project}, ${user}, 'owner')`
    })
    const folder = async (name: string, parentId: string | null, by: string | null = user) => {
      const id = Bun.randomUUIDv7()
      await sql`insert into knowledge_folders (id, org_id, project_id, parent_id, name, created_by) values (${id}, ${org}, ${project}, ${parentId}, ${name}, ${by})`
      return id
    }
    const top = await folder('Interviews', null)
    let deep = top
    for (const name of ['2026', 'May', 'Berlin', 'Shop']) deep = await folder(name, deep)
    await folder('From a sync', null, null)
    const files: string[] = []
    for (const [name, at] of [['Interview 10.md', top], ['Interview 2.md', top], ['In the fifth.md', deep], ['At the top.md', null]] as const) {
      const id = await addKnowledgeFile(sql, { orgId: org, projectId: project, name, createdBy: user, chunks: [{ path: ['A'], text: 'Said so' }] })
      await sql`update knowledge_files set folder_id = ${at} where id = ${id}`
      files.push(id)
    }
    await sql`insert into knowledge_links (id, org_id, file_id, target_type, target_id) values (${Bun.randomUUIDv7()}, ${org}, ${files[0]!}, 'work_item', ${Bun.randomUUIDv7()})`

    const tables = ['knowledge_folders', 'knowledge_files', 'knowledge_versions', 'knowledge_links'] as const
    // later migrations add columns: the rows are compared in those of before
    const columns = Object.fromEntries(
      ((await sql`select table_name as "table", array_to_json(array_agg(column_name order by column_name)) as names from information_schema.columns where table_schema = 'public' and table_name in ${sql([...tables])} group by 1`) as Array<{ table: string; names: string[] }>).map((c) => [c.table, c.names]),
    )
    const rowsOf = async (table: (typeof tables)[number]) =>
      ((await sql.unsafe(`select ${columns[table]!.map((name) => `t."${name}"`).join(', ')} from ${table} t`)) as unknown[]).map((row) => JSON.stringify(row)).sort()
    const rows = async () => Object.fromEntries(await Promise.all(tables.map(async (table) => [table, await rowsOf(table)] as const)))
    const before = await rows()
    const result = await runMigrations({ url: old.url, dir: MIGRATIONS_DIR, env: 'test', print: () => {} })
    expect(result.applied).toContain(first)
    expect(await rows()).toEqual(before)
    expect(((await sql`select count(*)::int as n from knowledge_folders k, knowledge_files f where k.page_id is not null or k.position is not null or f.position is not null or f.deletion_id is not null`) as [{ n: number }])[0].n).toBe(0)

    await old.db.withOrg(
      org,
      async (tx) => {
        const names = async (id?: string) => (await readLevel(tx, project, { in: id, limit: 200 })).items.map((i) => i.name)
        expect(await names()).toEqual(['From a sync', 'Interviews', 'At the top.md'])
        expect(await names(top)).toEqual(['2026', 'Interview 2.md', 'Interview 10.md'])
        const fifth = await readLevel(tx, project, { in: deep, limit: 200 })
        expect([fifth.path.map((p) => p.name), fifth.items.map((i) => i.name), fifth.noPages]).toEqual([['Interviews', '2026', 'May', 'Berlin', 'Shop'], ['In the fifth.md'], null])
        expect((await listFolders(tx, project)).map((f) => [f.name, f.pageId ?? null])).toHaveLength(6)
      },
      { userId: user, files: { userId: user } },
    )
    // the release before this one names none of the new columns
    const late = await folder('Made late', top)
    expect((await old.db.withOrg(org, (tx) => readLevel(tx, project, { in: top, limit: 200 }), { userId: user })).items.map((i) => i.folderId)).toContain(late)
  } finally {
    await sql.close()
    await old.drop()
    rmSync(dir, { recursive: true, force: true })
  }
}, 120_000)
