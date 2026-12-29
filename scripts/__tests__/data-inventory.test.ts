/**
 * OPS-07 step 1: docs/privacy/data-inventory.md lists every table and column the migrations create, and nothing else.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  INVENTORY, inventoryFromMarkdown, inventoryProblems, listedTables, NOT_EXPORTED_YET, readMigrations, schemaFromMigrations, stripped, withoutReason, type MigrationSource,
} from '../data-inventory.ts'

const DOC = readFileSync(INVENTORY, 'utf8')
const MIGRATIONS = readMigrations()

const doc = (rows: string[]) =>
  ['# Inventory', '', '<!-- postgres:start -->', '| Table | Columns | What |', '|---|---|---|', ...rows, '<!-- postgres:end -->', ''].join('\n')

describe('docs/privacy/data-inventory.md', () => {
  test('lists every table and column of packages/db/migrations, and none that is not there', () => {
    const schema = schemaFromMigrations(MIGRATIONS)
    expect(schema.size).toBeGreaterThanOrEqual(70)
    expect(inventoryProblems(schema, inventoryFromMarkdown(DOC))).toEqual([])
  })

  test('a migration that adds a column without an inventory row fails, naming the table and column', () => {
    const extra: MigrationSource = { name: '9999_new_column.sql', sql: 'alter table users add column favourite_colour text;\n' }
    const problems = inventoryProblems(schemaFromMigrations([...MIGRATIONS, extra]), inventoryFromMarkdown(DOC))
    expect(problems).toEqual(['column users.favourite_colour is not in docs/privacy/data-inventory.md'])
  })

  test('a migration that creates a table without inventory rows fails, naming the table and its columns', () => {
    const extra: MigrationSource = { name: '9999_new_table.sql', sql: 'create table pets (\n  id uuid primary key,\n  owner_email text not null\n);\n' }
    const problems = inventoryProblems(schemaFromMigrations([...MIGRATIONS, extra]), inventoryFromMarkdown(DOC))
    expect(problems).toEqual(['table pets is not in docs/privacy/data-inventory.md (columns id, owner_email)'])
  })

  test('every row has a category, a basis, a retention, how it is deleted and whether it is exported', () => {
    const lines = DOC.slice(DOC.indexOf('<!-- postgres:start -->'), DOC.indexOf('<!-- postgres:end -->')).split('\n').filter((l) => l.startsWith('| `'))
    expect(lines.length).toBeGreaterThan(90)
    for (const line of lines) {
      const cells = line.slice(1, -1).split('|').map((c) => c.trim())
      expect({ line, cells: cells.length }).toEqual({ line, cells: 8 })
      expect({ line, category: /\b(personal|customer-content|credential|operational)\b/.test(cells[3] as string) }).toEqual({ line, category: true })
      expect({ line, basis: /\b(contract|instructions|legitimate interests|legal obligation|consent)\b/.test(cells[4] as string) }).toEqual({ line, basis: true })
      for (const i of [2, 5, 6, 7]) expect({ line, i, empty: (cells[i] as string).length === 0 }).toEqual({ line, i, empty: false })
    }
  })
})

describe('what is in no export says why (QAL-4)', () => {
  const row = (table: string, category: string, exported: string) => `| \`${table}\` | \`id\` | what | ${category} | contract | as the project | org | ${exported} |`

  test('every table with something that people wrote, or that is about somebody', () => {
    const [open, listed] = [withoutReason(DOC), listedTables(readFileSync(NOT_EXPORTED_YET, 'utf8'))]
    // a new table: export its columns (apps/platform-api/src/privacy/export-tables.ts), or write "no: <why>" in the last column of its row
    expect({ exportItOrSayWhy: open.filter((t) => !listed.includes(t)) }).toEqual({ exportItOrSayWhy: [] })
    // the list only gets shorter: nothing is added to it, and what is done leaves it
    expect({ doneSoTakeItOffTheList: listed.filter((t) => !open.includes(t)) }).toEqual({ doneSoTakeItOffTheList: [] })
    expect(new Set(listed).size).toBe(listed.length)
    expect(listed.length).toBeLessThanOrEqual(245)
  })

  test('a bare "no" is refused, and so is one that says nothing', () => {
    const rows = [
      row('a_bare', 'customer-content', 'no'), row('b_dash', 'personal', 'no: -'), row('c_word', 'customer-content', 'no (internal)'),
      row('d_said', 'customer-content', 'no: made again from the text'), row('e_said', 'personal', 'no (the ticket is in the tracker)'), row('f_part', '`note` customer-content, the rest operational', 'no'),
      row('g_key', 'credential', 'no'), row('h_run', 'operational', 'no'), row('i_there', 'customer-content', 'org export'),
      // one row says why and the other does not
      row('j_both', 'personal', 'no: of the service'), row('j_both', 'customer-content', 'no'),
    ]
    expect(withoutReason(doc(rows))).toEqual(['a_bare', 'b_dash', 'c_word', 'f_part', 'j_both'])
  })

  test('the list may have comments and empty lines', () => {
    expect(listedTables('# part 1\n\nusers\n  jobs # why\n#x\n')).toEqual(['users', 'jobs'])
  })
})

describe('schemaFromMigrations', () => {
  test('reads CREATE TABLE columns, skipping table constraints', () => {
    const schema = schemaFromMigrations([
      {
        name: '0001_a.sql',
        sql: `create table if not exists public.things (
  id uuid primary key,
  "Name" text not null check (length("Name") between 1 and 80),
  amount numeric(10, 2),
  constraint things_amount_check check (amount > 0),
  primary key (id),
  unique (id, amount),
  foreign key (id) references other(id),
  check (amount is not null)
);`,
      },
    ])
    expect([...schema]).toEqual([['things', ['id', 'name', 'amount']]])
  })

  test('reads every ADD COLUMN of an ALTER TABLE, and ignores other actions', () => {
    const schema = schemaFromMigrations([
      { name: '0001_a.sql', sql: 'create table t (id uuid);' },
      { name: '0002_b.sql', sql: 'alter table only t\n  add column if not exists a text,\n  add column b int default 1,\n  add constraint t_b check (b > 0),\n  alter column id set not null;\nalter table t add primary key (id);' },
    ])
    expect(schema.get('t')).toEqual(['id', 'a', 'b'])
  })

  test('comments, strings and function bodies with semicolons, commas or quotes do not confuse it', () => {
    const schema = schemaFromMigrations([
      {
        name: '0001_a.sql',
        sql: `-- the owner's table; it holds (a, b)
create table t (
  id uuid, -- the id; see 'x'
  note text default 'a; b, c -- not a comment',
  /* block; comment */ kind text
);
create function f() returns trigger language plpgsql as $$
begin
  create table not_a_table (x int);
  return new;
end;
$$;
alter table t add column later text;`,
      },
    ])
    expect([...schema]).toEqual([['t', ['id', 'note', 'kind', 'later']]])
  })

  test('an ADD COLUMN on a table no migration created is an error naming the file', () => {
    expect(() => schemaFromMigrations([{ name: '0003_c.sql', sql: 'alter table missing add column x int;' }])).toThrow('0003_c.sql: ADD COLUMN on missing')
  })

  test('stripped empties strings and dollar-quoted bodies and drops comments', () => {
    expect(stripped("select 'it''s; here' -- gone\n, $tag$ body; $tag$ /* c */ x")).toBe("select '' \n, ''   x")
  })
})

describe('inventoryFromMarkdown and inventoryProblems', () => {
  const schema = new Map([
    ['users', ['id', 'email']],
    ['jobs', ['id']],
  ])

  test('no problems when every column is listed, across several rows of a table', () => {
    const inventory = inventoryFromMarkdown(doc(['| `users` | `id` | the id |', '| `users` | `email` | the address |', '| `jobs` | `id` | x |']))
    expect(inventoryProblems(schema, inventory)).toEqual([])
  })

  test('names a missing table, a missing column, a table and a column that do not exist', () => {
    const inventory = inventoryFromMarkdown(doc(['| `users` | `id`, `name` | x |', '| `ghosts` | `id` | x |']))
    expect(inventoryProblems(schema, inventory)).toEqual([
      'column users.email is not in docs/privacy/data-inventory.md',
      'table jobs is not in docs/privacy/data-inventory.md (columns id)',
      'docs/privacy/data-inventory.md:6 names column users.name, which no migration adds',
      'docs/privacy/data-inventory.md names table ghosts, which no migration creates',
    ])
  })

  test('a row without a table in backticks, or a document without the section, is an error', () => {
    expect(() => inventoryFromMarkdown(doc(['| users | `id` | x |']))).toThrow('the first cell names no table')
    expect(() => inventoryFromMarkdown('# nothing here\n')).toThrow('no <!-- postgres:start -->')
  })
})
