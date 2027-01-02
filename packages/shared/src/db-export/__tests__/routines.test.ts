import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compareRoutines, comparedTextOf, databaseRoutines, exportSchemas, objectPaths, readDbExport, repositoryRoutines, routinesIn, type DbObject } from '../index.ts'

const root = join(import.meta.dir, '../../../../..')
const DATABASES = ['oracle', 'sqlserver', 'postgresql', 'db2', 'mysql'] as const

const object = (kind: string, name: string, text: string, more: Partial<DbObject> = {}): DbObject => ({ kind, schema: 'sales', name, text, ...more })
const compare = (objects: DbObject[], files: Record<string, string>) =>
  compareRoutines(databaseRoutines(objects, objectPaths(objects)), Object.entries(files).map(([path, text]) => ({ repository: 0, path, routines: repositoryRoutines(text, exportSchemas(objects)) })))
/** Whether the database's text and the repository's are one routine. */
const same = (database: string, repository: string, schema: string | null = 'sales') => {
  const [a] = routinesIn(database)
  const [b] = routinesIn(repository)
  if (!a || !b) throw new Error(`no routine in ${a ? repository : database}`)
  return a.sign(schema) === b.sign(schema)
}

describe('what the real databases give back of a schema, against the script that made it', () => {
  for (const name of DATABASES) {
    test(`${name}: every routine is the same, and what is wrapped or encrypted is named`, () => {
      const exported = readDbExport(readFileSync(join(import.meta.dir, 'fixtures', `${name}.txt`), 'utf8'))
      const source = readFileSync(join(root, 'scripts/db-export/__tests__/schemas', `${name}.sql`), 'utf8')
      const found = compare(exported.objects, { 'db/schema.sql': source })
      const routines = exported.objects.filter(o => /^(?:procedure|function|package|package body|trigger|database trigger)$/.test(o.kind))
      expect({ different: found.different, onlyInDatabase: found.onlyInDatabase }).toEqual({ different: [], onlyInDatabase: [] })
      expect(found.unreadable.map(o => o.name.toLowerCase())).toEqual(routines.filter(o => o.unreadable).map(o => o.name.toLowerCase()))
      expect(found.same).toBe(routines.length - found.unreadable.length)
      expect(found.same).toBeGreaterThan(2)
    })
  }

  test('one changed line makes one routine differ, and one that is not in the script is only in the database', () => {
    const exported = readDbExport(readFileSync(join(import.meta.dir, 'fixtures/oracle.txt'), 'utf8'))
    const source = readFileSync(join(root, 'scripts/db-export/__tests__/schemas/oracle.sql'), 'utf8')
    const changed = source.replace(':new.total > c then', ':new.total > c * 2 then').replace(/create or replace function twice[^\n]*\n\//, '')
    const found = compare(exported.objects, { 'db/schema.sql': changed })
    const line = changed.split('\n').findIndex(l => l.startsWith('create or replace trigger check_credit')) + 1
    expect(found.different).toEqual([{ kind: 'trigger', schema: 'SALES', name: 'CHECK_CREDIT', detail: 'ORDERS', path: 'SALES/triggers/CHECK_CREDIT.sql', other: { repository: 0, path: 'db/schema.sql', line, endLine: line + 8 } }])
    expect(found.onlyInDatabase.map(o => o.name)).toEqual(['TWICE'])
  })
})

describe('what does not count', () => {
  const written = "create or replace procedure sales.close_order(p_id number) is\nbegin\n  update orders set state = 'Paid' where id = p_id;\nend close_order;"

  test('spaces, line ends and capital letters outside of strings', () => {
    expect(same(written, "CREATE  OR REPLACE\r\nPROCEDURE  SALES.CLOSE_ORDER ( P_ID NUMBER )\tIS BEGIN UPDATE ORDERS SET STATE='Paid' WHERE ID=P_ID ; END ;")).toBe(true)
  })
  test('comments in the head, wherever they stand there', () => {
    expect(same(written, "-- closes an order\n/* since 2009 */\ncreate or replace -- again\nprocedure sales.close_order /* the id */ (p_id number) -- who asked\nis\nbegin\n  update orders set state = 'Paid' where id = p_id;\nend close_order;")).toBe(true)
  })
  test('how it is made, quotes around names, its schema, its name behind the end', () => {
    for (const other of ['create procedure close_order(p_id number) is begin update sales.orders set state = \'Paid\' where id = p_id; end;', 'create or replace editionable procedure "SALES"."CLOSE_ORDER" ("P_ID" number) authid definer as begin update "SALES"."ORDERS" set state = \'Paid\' where id = p_id; end;'])
      expect(same(written, other)).toBe(true)
  })
  test('in T-SQL: brackets, `alter` and `create or alter`, `proc`', () => {
    const sql = 'create procedure [dbo].[close] @id int as\nbegin\n  update [dbo].[orders] set state = 1 where id = @id\nend'
    for (const head of ['alter procedure dbo.close', 'CREATE OR ALTER PROC [close]', 'create proc dbo.[CLOSE]'])
      expect(same(sql, `set quoted_identifier on\ngo\n${head} @id int as begin update orders set state = 1 where id = @id end\ngo\ngrant execute on close to app`, 'dbo')).toBe(true)
  })
  test('in PostgreSQL: the order of the properties, the defaults, two names of a type, the kind of quotes', () => {
    const given = "CREATE OR REPLACE FUNCTION sales.fee(p_total numeric, p_at timestamp with time zone DEFAULT now(), VARIADIC p_ids integer[] DEFAULT '{}'::integer[])\n RETURNS numeric\n LANGUAGE plpgsql\n STABLE STRICT\n SET search_path TO 'sales', 'public'\nAS $function$\nbegin\n  return p_total * 0.1;\nend\n$function$"
    expect(same(given, "create function fee(in p_total decimal(10,2), p_at timestamptz = now(), variadic p_ids int[] = '{}') returns decimal as $$\nBEGIN\n  RETURN p_total * 0.1;\nEND;\n$$ security invoker returns null on null input stable set search_path = sales, public language 'plpgsql';")).toBe(true)
    expect(same(given, "create function fee(in p_total decimal(10,2), p_at timestamptz = now(), variadic p_ids int[] = '{}') returns decimal as $$ begin return p_total * 0.1; end $$ volatile strict set search_path = sales, public language plpgsql;")).toBe(false)
  })
  test('in PostgreSQL: the events of a trigger, its condition as the catalogue writes it, `execute procedure`', () => {
    const given = "CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON sales.orders FOR EACH ROW WHEN ((new.total > (100)::numeric)) EXECUTE FUNCTION sales.log_it()"
    expect(same(given, 'create trigger audit after update or insert or delete on orders for each row when (new.total > 100) execute procedure log_it();')).toBe(true)
    expect(same(given, 'create trigger audit after update or insert on orders for each row when (new.total > 100) execute procedure log_it();')).toBe(false)
    expect(same(given, 'create trigger audit after update or insert or delete on orders for each row when (new.total > 200) execute procedure log_it();')).toBe(false)
    expect(same(given, 'create trigger audit after update or insert or delete on orders when (new.total > 100) execute procedure log_it();')).toBe(false)
  })
})

describe('what counts', () => {
  const written = "create or replace procedure p(a number) is begin -- the rule\n if a > 1 then raise_application_error(-20001, 'Too much'); end if; end;"
  for (const [what, other] of [
    ['another number', written.replace('a > 1', 'a > 2')],
    ['another letter case inside a string', written.replace('Too much', 'too much')],
    ['another space inside a string', written.replace('Too much', 'Too  much')],
    ['another comment in the body', written.replace('the rule', 'the old rule')],
    ['another argument', written.replace('a number', 'a varchar2')],
    ['another operator', written.replace('>', '>=')],
  ] as const) test(what, () => expect(same(written, other)).toBe(false))

  test('another schema in front of a name', () => {
    expect(same('create procedure sales.p as begin hr.f(); end;', 'create procedure sales.p as begin f(); end;')).toBe(false)
    expect(same('create procedure sales.p as begin sales.f(); end;', 'create procedure p as begin f(); end;')).toBe(true)
  })
})

describe('which routine of the repository is the other half', () => {
  const trigger = (on: string, limit: number) => `create or replace trigger check_it before insert on ${on} for each row begin if :new.x > ${limit} then raise_application_error(-20001, 'no'); end if; end;`

  test('a migration tool keeps every script: any that is the same will do, else the last by its number', () => {
    const files = { 'db/V2__p.sql': 'create or replace procedure p is begin a(2); end;\n/\n', 'db/V10__p.sql': 'create or replace procedure p is begin a(10); end;\n/\n', 'db/V9__p.sql': 'create or replace procedure p is begin a(9); end;\n/\n' }
    expect(compare([object('procedure', 'P', 'create procedure p is begin a(9); end;')], files).same).toBe(1)
    expect(compare([object('procedure', 'P', 'create procedure p is begin a(7); end;')], files).different[0]?.other).toMatchObject({ path: 'db/V10__p.sql', line: 1 })
  })
  test('a trigger of another table is another trigger', () => {
    const found = compare([object('trigger', 'CHECK_IT', trigger('orders', 1), { on: 'ORDERS' }), object('trigger', 'CHECK_IT', trigger('items', 1), { on: 'ITEMS' })], { 'a.trg': trigger('orders', 5) })
    expect(found.different.map(d => d.detail)).toEqual(['ORDERS'])
    expect(found.onlyInDatabase.map(d => d.detail)).toEqual(['ITEMS'])
  })
  test('routines of one name are told apart by their arguments', () => {
    const f = (type: string, body: string) => `create function sales.f(a ${type}) returns int language sql as $$ ${body} $$;`
    const found = compare(
      [object('function', 'f', f('integer', 'select 1'), { arguments: 'a integer' }), object('function', 'f', f('text', 'select 2'), { arguments: 'a text' }), object('function', 'f', f('boolean', 'select 3'), { arguments: 'a boolean' })],
      { 'f.sql': [f('int', 'select 1'), f('text', 'select 9')].join('\n') },
    )
    expect(found.same).toBe(1)
    expect(found.different).toMatchObject([{ detail: 'a text', other: { line: 2, endLine: 2 } }])
    expect(found.onlyInDatabase).toMatchObject([{ detail: 'a boolean' }])
  })
  test('a schema that the script names is looked at, and one without a name fits every schema', () => {
    const objects = [object('procedure', 'p', 'create procedure sales.p as begin sales.a(); end', { schema: 'sales' }), object('procedure', 'p', 'create procedure hr.p as begin hr.a(); end', { schema: 'hr' })]
    expect(compare(objects, { 'p.sql': 'create procedure hr.p as begin hr.a(); end' })).toMatchObject({ same: 1, onlyInDatabase: [{ schema: 'sales' }] })
    expect(compare(objects, { 'p.sql': 'create procedure p as begin a(); end' })).toMatchObject({ same: 2 })
    expect(compare(objects, { 'p.sql': 'create procedure p as begin hr.a(); end' })).toMatchObject({ same: 1, different: [{ schema: 'sales' }] })
    // however the script and the database write the schema
    expect(compare(objects, { 'p.sql': 'CREATE PROCEDURE P AS BEGIN HR.A(); END' })).toMatchObject({ same: 1, different: [{ schema: 'sales' }] })
  })
  test('a specification is not the body, and what only drops, grants or calls a routine is none', () => {
    const objects = [object('package', 'PAY', 'create package pay as procedure run; end;'), object('package body', 'PAY', 'create package body pay as procedure run is begin null; end; end;')]
    expect(compare(objects, { 'pay.pks': 'create package pay as procedure run; end;\n/\n' })).toMatchObject({ same: 1, onlyInDatabase: [{ kind: 'package body' }] })
    expect(routinesIn("drop procedure p;\ngrant execute on p to app;\nalter trigger t disable;\nalter procedure p compile;\nalter function f(int) owner to app;\ncomment on procedure p is 'create procedure q as begin null; end';\n-- create procedure r as\nexec p;")).toEqual([])
  })
  test('several units in a file without a line between them, MySQL\'s delimiter, Db2\'s @', () => {
    expect(routinesIn('create or replace procedure a is begin null; end;\ncreate or replace procedure b is begin null; end;\n').map(r => [r.name, r.line, r.endLine])).toEqual([['a', 1, 1], ['b', 2, 2]])
    expect(routinesIn('create trigger t before insert on o for each row begin set new.a = case when new.a > 1 then 1 else 2 end; if new.b then set new.b = 0; end if; end;\ncreate table x (a int);').map(r => [r.name, r.on, r.endLine])).toEqual([['t', 'o', 1]])
    expect(routinesIn('delimiter $$\ncreate procedure a() begin select 1; end$$\ncreate procedure b() select 2$$\ndelimiter ;\n').map(r => [r.name, r.line, r.endLine])).toEqual([['a', 2, 2], ['b', 3, 3]])
    expect(routinesIn('create procedure a() language sql begin set x = 1; end@\ncreate procedure b() language sql begin set x = 2; end@\n').map(r => r.name)).toEqual(['a', 'b'])
  })
})

describe('what comes from outside', () => {
  test('nothing in it makes the reader slow or fail', () => {
    const long = 200_000
    const cases = ['('.repeat(long), "'".repeat(long), '$a$ '.repeat(long / 4), '/*'.repeat(long), '"'.repeat(long), '['.repeat(long), 'create procedure '.repeat(long / 16), 'create procedure p '.repeat(long / 18), 'begin '.repeat(long / 5), `create function f(${'a int, '.repeat(long / 8)}) returns int`, `create procedure p as ${'case end if '.repeat(long / 12)}`, '\u0000\u2028\ud800'.repeat(1_000), '']
    for (const text of cases) {
      const start = performance.now()
      expect(Array.isArray(repositoryRoutines(text, ['sales']))).toBe(true)
      // GitHub's computers with Windows and macOS are slow
      expect(performance.now() - start).toBeLessThan(process.platform === 'linux' ? 2_000 : 6_000)
    }
  })
  test('4,000 routines are compared in seconds', () => {
    const text = (i: number) => `create or replace procedure sales.p_${i}(a number) is\nbegin\n${"  update sales.orders set state = 'paid' where id = a;\n".repeat(20)}end;`
    const objects = Array.from({ length: 4_000 }, (_, i) => object('procedure', `P_${i}`, text(i)))
    const files = Object.fromEntries(Array.from({ length: 3_999 }, (_, i) => [`db/p_${i}.prc`, i === 7 ? text(i).replace('paid', 'open') : text(i)]))
    const start = performance.now()
    const found = compare(objects, files)
    expect(found).toMatchObject({ same: 3_998, different: [{ name: 'P_7' }], onlyInDatabase: [{ name: 'P_3999' }] })
    expect(performance.now() - start).toBeLessThan(20_000)
  }, 30_000)
  test('the compared text can be read', () => {
    expect(comparedTextOf("create or replace procedure sales.p(a number) is begin -- why\n sales.f('A'); end p;")).toBe("( a number )  :: begin -- why f ( 'A' ) ; end")
  })
})
