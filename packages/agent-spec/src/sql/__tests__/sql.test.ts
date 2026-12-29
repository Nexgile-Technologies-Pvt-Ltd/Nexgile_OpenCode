import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../testing/index.ts'
import { SQL_OF_DIALECTS } from '../../testing/dialects.ts'
import { RARER_SQL } from '../../testing/rarer-sql.ts'
import { RIGHT_SQL, WRONG_SQL } from '../../testing/sql-texts.ts'
import { SQL_DATABASES, sqlProblem, type SqlDatabase } from '../index.ts'

describe.each([...SQL_DATABASES])('for %s', (database) => {
  test('30 right texts are taken, 30 wrong ones are not', () => {
    expect([RIGHT_SQL[database].length, WRONG_SQL[database].length, new Set(RIGHT_SQL[database]).size, new Set(WRONG_SQL[database]).size]).toEqual([30, 30, 30, 30])
    expect(RIGHT_SQL[database].filter((sql) => sqlProblem(sql, database) !== null)).toEqual([])
    expect(WRONG_SQL[database].filter((sql) => sqlProblem(sql, database) === null)).toEqual([])
  })

  test('rarer right texts are taken', () => {
    expect(RARER_SQL[database].length).toBeGreaterThan(90)
    expect(RARER_SQL[database].map((sql) => [sql, sqlProblem(sql, database)]).filter(([, problem]) => problem !== null)).toEqual([])
  })

  test('of the words of all databases, those of this one are taken and the others are not', () => {
    const answers = Object.entries(SQL_OF_DIALECTS).flatMap(([databases, statements]) => statements.map((sql) => ({ sql, isRight: databases.split(' ').includes(database), problem: sqlProblem(sql, database) })))
    expect(answers.length).toBeGreaterThan(400)
    expect(answers.filter(({ isRight, problem }) => isRight !== (problem === null))).toEqual([])
  })

  test('a text that ends too early is refused, wherever a bracket or a quote is open', () => {
    for (const sql of [...RIGHT_SQL[database], ...RARER_SQL[database]]) {
      const open = sql.lastIndexOf('(')
      // inside a comment or a text a bracket opens nothing
      if (open < 0 || /['"`$[]|--|\/\*|#/.test(sql)) continue
      expect({ sql: sql.slice(0, open + 1), refused: sqlProblem(sql.slice(0, open + 1), database) !== null }).toEqual({ sql: sql.slice(0, open + 1), refused: true })
    }
  })

  test('no text of any kind breaks the reader, and none takes long', () => {
    const random = randomFrom(168)
    const pieces = [...RIGHT_SQL[database], ...RARER_SQL[database]].flatMap((sql) => sql.split(/(\s+|\b)/)).concat("'", '"', '`', '$$', '/*', '*/', '--', '\0', '\u2028', '😀', '\ud800', ')))', '(((', ';;', '\\')
    const start = performance.now()
    for (let round = 0; round < 2_000; round++) {
      const sql = Array.from({ length: 1 + random.below(30) }, () => pieces[random.below(pieces.length)]).join(random.below(2) ? ' ' : '')
      const problem = sqlProblem(sql, database)
      if (problem !== null) expect(problem).toMatch(/^(?:Line \d+, place \d+: .+\.|There is no .+\.|.+\.)$/s)
    }
    expect(performance.now() - start).toBeLessThan(10_000)
  })
})

describe('what is said', () => {
  const said = (sql: string, database: SqlDatabase = 'postgres') => sqlProblem(sql, database)

  test('names the line, the place and what belongs there', () => {
    expect(said('select id\nfrom orders\nwhere')).toBe('Line 3, place 6: Here has to be a value, and there is the end of the text.')
    expect(said('select id from orders limit 10', 'sqlserver')).toMatch(/^Line 1, place 29: .* This is SQL Server. Write TOP /)
  })

  test.each([
    ['postgres', 'create table a (b int auto_increment)', 'AUTO_INCREMENT. This is PostgreSQL. Write GENERATED ALWAYS AS IDENTITY.'],
    ['sqlserver', 'create table a (b boolean)', 'Here has to be a type of SQL Server, and there is BOOLEAN. Write bit.'],
    ['oracle', 'create table a (b text)', 'TEXT. Write CLOB, or VARCHAR2(4000).'],
    ['mysql', 'create table a (b varchar)', 'Here has to be a length in brackets, as in VARCHAR(100), and there is the sign ).'],
    ['mariadb', 'select cast(a as text) from t', 'Here has to be a type to which MariaDB turns a value, and there is TEXT. Write CHAR.'],
    ['sqlserver', 'alter table t add column a int', 'there is COLUMN. SQL Server writes ADD alone, without COLUMN.'],
    ['postgres', 'alter table t modify a int', 'Write ALTER COLUMN name TYPE integer.'],
    ['oracle', 'alter table t alter column a int', 'Write MODIFY name NUMBER.'],
    ['mysql', 'alter table t delete a', 'Write DROP.'],
    ['sqlserver', 'select isnull(a) from t', 'ISNULL takes 2 values in SQL Server, and here is 1. Write ISNULL(value, 0), or value IS NULL.'],
    ['mysql', 'select nullif(a) from t', 'NULLIF takes 2 values in MySQL, and here is 1.'],
    ['oracle', "select string_agg(a, ',') within group (order by b) from t", "Write LISTAGG(name, ', ') WITHIN GROUP (ORDER BY name)."],
    ['mysql', 'select a from t group by grouping sets (a)', 'MySQL has no GROUPING SETS: write WITH ROLLUP behind the columns, or UNION ALL.'],
    ['mariadb', 'update t set a = 1 returning a', 'MariaDB takes RETURNING only behind INSERT, REPLACE and DELETE.'],
    ['mysql', 'select interval 7 day', 'A length of time is added to a date, or taken from it: it is no value of its own.'],
    ['postgres', 'select\u00a0a from t', 'A space stands here that is no ordinary one. It often comes with a text that was copied: write an ordinary space.'],
    ['mysql', 'select a\u200b from t', 'A sign stands here that nobody sees. It often comes with a text that was copied: take it out.'],
  ] as const)('%s, %p: names what to write instead', (database, sql, end) => {
    expect(said(sql, database)?.slice(-end.length)).toBe(end)
  })

  test('holds no value of the text', () => {
    for (const database of SQL_DATABASES) {
      for (const sql of ["select 'Erika Mustermann' 'x' from from", "select 'Erika Mustermann", "insert into t values ('Erika Mustermann' 5 6)", "select id from t where 'Erika Mustermann' = = 5", 'select 4711 4712 from t']) {
        expect(sqlProblem(sql, database)).not.toBeNull()
        expect(sqlProblem(sql, database)).not.toMatch(/Erika|Mustermann|471[12]/)
      }
    }
  })
})

/** Of these statements only the form is looked at, and what they make, change or drop. */
const FORM_ONLY: Partial<Record<SqlDatabase, string[]>> = {
  postgres: [
    'drop table if exists a, b cascade',
    'drop materialized view v',
    'drop owned by x',
    'alter default privileges in schema s grant select on tables to r',
    'create unlogged table t (a int)',
    'create foreign table f (a int) server s',
    'create event trigger e on ddl_command_start execute function f()',
    'create policy p on t for select using (a = 1)',
    'create role r login',
    'create text search configuration c (copy = simple)',
    'create constraint trigger c after insert on t for each row execute function f()',
    'create or replace recursive view v (a) as select 1',
    'alter system set x = 1',
    'alter large object 5 owner to x',
  ],
  sqlserver: [
    'drop proc p',
    'create clustered columnstore index i on t',
    'create primary xml index i on t (x)',
    `create login x with password = 'a'`,
    'alter authorization on schema::s to x',
    'create partition function f (int) as range left for values (1, 2)',
    'drop synonym s',
    'create external data source d with (type = hadoop)',
    'create fulltext index on t (a) key index i',
  ],
  mysql: [
    `create user if not exists a@b identified by 'x'`,
    'create definer=root@localhost view v as select 1',
    'create algorithm=merge view v as select 1',
    'create event e on schedule every 1 day do select 1',
    'drop temporary table t',
    'alter instance rotate innodb master key',
    'create fulltext index i on t (a)',
    'drop prepare s',
    'alter ignore table t add a int',
  ],
  oracle: [
    'create global temporary table t (a number) on commit delete rows',
    'create public synonym s for t',
    'create or replace force editionable view v as select 1 from dual',
    'create bitmap index i on t (a)',
    'alter session set x = 1',
    `create database link l connect to x identified by y using 'z'`,
    'create materialized view log on t',
    'create materialized view v refresh fast as select 1 from dual',
  ],
}
describe('a statement that makes, changes or drops something', () => {
  test('is right for all that the databases have', () => {
    for (const [database, texts] of Object.entries(FORM_ONLY)) for (const sql of texts) expect([sql, sqlProblem(sql, database as SqlDatabase)]).toEqual([sql, null])
  })

  test('is wrong for what none of them has, and when a bracket is open', () => {
    for (const database of SQL_DATABASES) for (const sql of ['drop it all', 'create chaos', 'alter everything now', 'create', 'drop', 'drop or', 'create the table t (a int)', 'drop table t (', 'alter table t add (a int']) expect({ database, sql, problem: sqlProblem(sql, database) }).toMatchObject({ problem: expect.any(String) })
  })
})

describe('at the edges', () => {
  test('nothing, blanks, a comment alone, a fence and prose are no SQL', () => {
    for (const database of SQL_DATABASES) for (const sql of ['', ' \n\t', '-- nothing', '/* nothing */', ';', '```sql\nselect 1\n```', 'Here is what you asked for: select 1', 'null', '{"sql": "select 1"}']) expect({ database, sql, problem: sqlProblem(sql, database) }).toMatchObject({ problem: expect.any(String) })
  })

  test('several statements, a last semicolon and Windows line ends are right', () => {
    for (const database of ['postgres', 'sqlserver', 'mysql', 'mariadb'] as const) expect(sqlProblem('select 1;\r\n-- the second\r\nselect 2;\r\n', database)).toBeNull()
  })

  test('a very long text, a long list and deep brackets end with an answer', () => {
    for (const database of SQL_DATABASES) {
      const from = database === 'oracle' ? ' from dual' : ''
      const start = performance.now()
      expect(sqlProblem(`select 1 from t where a in (${Array.from({ length: 20_000 }, (_, at) => at).join(', ')})`, database)).toBeNull()
      expect(sqlProblem(`select ${'('.repeat(100)}1${')'.repeat(100)}${from}`, database)).toBeNull()
      expect(sqlProblem(`select ${'('.repeat(50_000)}1${')'.repeat(50_000)}${from}`, database)).toMatch(/Too many brackets/)
      expect(sqlProblem('x'.repeat(200_001), database)).toMatch(/200,000/)
      expect(performance.now() - start).toBeLessThan(5_000)
    }
  })
})
