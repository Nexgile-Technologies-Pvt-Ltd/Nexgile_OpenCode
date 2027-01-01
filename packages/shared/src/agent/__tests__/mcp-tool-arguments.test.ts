import { describe, expect, it } from 'bun:test';
import { argumentsChange, changesByStatement } from '../mcp-tool-arguments.ts';

const changes = (text: string, isStatement = false) => changesByStatement(text, isStatement);

describe('a statement that changes something', () => {
  it.each([
    'DELETE FROM users', 'DROP\n\tTABLE a', 'insert into a values (1)', 'REPLACE INTO a VALUES (1)', 'update "My Table" set a = 1', 'UPDATE a AS x SET y = 1', 'truncate users',
    'merge into a using b', 'create or replace function x() returns int as $$ $$', 'create table if not exists a (b int)', 'alter table a add b int', 'grant select on a to b',
    'call do_it(1)', 'exec sp_who', 'do $$ begin delete from a; end $$', "copy a from '/x'", 'vacuum', 'refresh materialized view a', 'pragma user_version = 5',
    // behind a read
    'select 1; drop table users', 'select 1 delete from users', 'select * into new from old', 'with gone as (delete from a returning *) select * from gone',
    'WITH x AS (SELECT 1) UPDATE a SET b = 1', 'explain analyze delete from a', 'explain (analyze, buffers) update a set b = 1', 'begin transaction; delete from a; commit',
    'if exists (select 1) drop table a', 'match (n) detach delete n',
    // behind a comment, in one, and where databases do not agree what a comment or a text is
    '/* x */ insert into a values (1)', '-- read\nDELETE FROM a', '/*!50000 drop table a */', 'select 5--1; delete from t', "select '\\'; delete from t; --'", "select 'it\\'s'; delete from t",
    // GraphQL
    'mutation { deleteUser(id: 1) { id } }', 'mutation CreateX($a: String!, $b: String!, $c: String!, $d: String!) { a }', 'query A { a } mutation B($x: Int) { b }',
    "query A { a } # it's\n mutation B { b }", 'mutation @x { a }',
  ])('%s', (text) => {
    expect(changes(text)).toBe(true);
  });

  it.each([
    "select * from users where action = 'delete from x'", 'SELECT "delete" from a', 'select count(*) from orders for update', '-- delete from old\nselect 1', '/* drop table x */ select 1',
    'with a as (select 1) select * from a', 'explain delete from a', 'show tables', 'pragma table_info(users)', "select insert('abc', 1, 2, 'x')", 'select update_time, deleted from a',
    "select replace(a, 'b', 'c') from d", 'select created, dropped, set from a', 'values (1)', 'table users', '', ';;',
    '{ users { id } }', 'query A($m: Int) { mutationCount }', '{ a mutation { id } }', '{ a(text: "mutation { b }") }',
    'how do I delete a branch', 'update on the order 12', 'call me when you are there', 'create a list of ideas', 'drop off points near me', 'mutation testing, what is it',
  ])('reads: %s', (text) => {
    expect(changes(text)).toBe(false);
  });

  it('where only statements can stand, what does not begin like a read changes something', () => {
    for (const text of ['frobnicate a', 'insert a values (1)', 'select 1; frobnicate a']) expect({ text, is: changes(text, true) }).toEqual({ text, is: true });
    for (const text of ['select 1', '-- x\nselect 1', '(select 1) union (select 2)', 'begin; select 1; commit', 'set search_path to a; select 1']) expect({ text, is: changes(text, true) }).toEqual({ text, is: false });
  });

  it('a long one is read in a moment', () => {
    const started = performance.now();
    for (const text of [`select ${'a,'.repeat(200_000)}b`, "'".repeat(200_001), "'\\".repeat(100_000), '/*!'.repeat(60_000), 'mutation '.repeat(60_000), 'update '.repeat(60_000)]) changes(text);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe('the arguments of a tool whose name says that it reads', () => {
  it('may tell it to change something', () => {
    for (const [name, input] of [
      ['query', { sql: 'delete from a' }], ['query', { query: 'mutation { a }' }], ['get_rows', { statement: 'drop table a' }], ['query', { queries: ['select 1', 'drop table a'] }],
      ['query', { statements: [{ sql: 'select 1' }, { sql: 'delete from a' }] }], ['fetch', { url: 'https://a.test', method: 'delete' }], ['fetch', { http_method: 'POST' }], ['search_rows', { sql: 'drop table a' }],
    ] as const) expect({ name, input, is: argumentsChange(name.split('_'), input) }).toEqual({ name, input, is: true });
  });

  it('or not', () => {
    for (const [name, input] of [
      ['query', { sql: 'select 1' }], ['search', { query: 'delete from the cart' }], ['find_docs', { query: 'create table in the handbook' }], ['fetch', { method: 'GET' }], ['get_shipping', { method: 'express' }],
      ['get_issue', { title: 'drop table a' }], ['query', null], ['query', 'delete from a'], ['query', { sql: 5 }],
    ] as const) expect({ name, input, is: argumentsChange(name.split('_'), input) }).toEqual({ name, input, is: false });
  });
});
