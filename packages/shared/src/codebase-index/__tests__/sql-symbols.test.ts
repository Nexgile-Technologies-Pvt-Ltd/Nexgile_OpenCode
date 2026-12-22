/**
 * CIX-4: what the files of a database define, with made-up files of the forms people keep them in, and what Oracle's
 * `wrap` encoded.
 */
import { describe, expect, test } from 'bun:test'
import { ENCODED_NOTE, encodedLines, isEncodedFile, readableLines } from '../sql-symbols.ts'
import { extractSymbols, hasSymbolRules, isDatabaseCode } from '../symbols.ts'

/** `line kind name (of) [half schema]` of each symbol. */
const read = (path: string, text: string): string[] =>
  extractSymbols(path, text.split('\n')).map(s => `${s.line} ${s.kind} ${s.name}${s.of ? ` (${s.of})` : ''}${s.half ? ` [${[s.half, s.schema].filter(Boolean).join(' ')}]` : ''}`)

/** The lines `wrap` writes below a unit's head. */
const WRAPPED = ['a000000', '1f', 'abcd', 'abcd', 'b', '5e 92', "nK9hq0pXG8R0a1xPq1dPj9d2T0gwg0xK3wXWfC9Amv8Yv3mC1xJkbU0Tn6yBq9Vd3m0x7Q'", 'pr0cedure+calc/tax==', '']

describe('symbols of made-up files', () => {
  const cases: Array<[file: string, what: string, lines: string[], expected: string[]]> = [
    [
      'hr/payroll_api.pks',
      'a specification: what it declares',
      [
        '-- Payroll, for the HR team',
        'CREATE OR REPLACE PACKAGE hr.payroll_api AUTHID CURRENT_USER AS',
        '  c_max CONSTANT NUMBER := 10;',
        '  TYPE t_ids IS TABLE OF NUMBER;',
        '  PROCEDURE raise_salary(p_id NUMBER, p_pct NUMBER DEFAULT 1);',
        '  FUNCTION net_salary (p_id IN NUMBER) RETURN NUMBER DETERMINISTIC;',
        'END payroll_api;',
        '/',
      ],
      ['2 package payroll_api [spec hr]', '5 procedure raise_salary (payroll_api)', '6 function net_salary (payroll_api)'],
    ],
    [
      'hr/payroll_api.pkb',
      'a body: what it defines, not what it only announces',
      [
        'CREATE OR REPLACE PACKAGE BODY hr.payroll_api AS',
        '  PROCEDURE audit_it(p_what VARCHAR2);',
        '  PROCEDURE raise_salary(p_id NUMBER, p_pct NUMBER DEFAULT 1) IS',
        "    v_text VARCHAR2(100) := 'procedure not_one is';",
        '    PROCEDURE check_it IS BEGIN NULL; END;',
        '  BEGIN',
        '    check_it; /* function not_two return number is */',
        "    EXECUTE IMMEDIATE q'[create table it's_not_three (id number)]';",
        '  END raise_salary;',
        '  FUNCTION net_salary',
        '    (p_id IN NUMBER)',
        '    RETURN NUMBER',
        '    RESULT_CACHE',
        '  AS',
        '  BEGIN RETURN 1; END;',
        '  PROCEDURE audit_it(p_what VARCHAR2) IS BEGIN NULL; END;',
        'END payroll_api;',
        '/',
      ],
      [
        '1 package payroll_api [body hr]', '3 procedure raise_salary (payroll_api)', '5 procedure check_it (payroll_api)', '10 function net_salary (payroll_api)',
        '16 procedure audit_it (payroll_api)',
      ],
    ],
    [
      'exports/HIRE_API.pkg',
      'both halves in one file, quoted, editionable, over several lines, with Windows line ends',
      [
        'CREATE OR REPLACE EDITIONABLE', 'PACKAGE "HR"."HIRE_API" IS', '  PROCEDURE "Hire Now"(p NUMBER);', 'END;', '/',
        'CREATE OR REPLACE NONEDITIONABLE PACKAGE', 'BODY "HR"."HIRE_API" IS', '  PROCEDURE "Hire Now"(p NUMBER) IS BEGIN NULL; END;', 'END;', '/',
      ].map(l => `${l}\r`),
      ['1 package HIRE_API [spec HR]', '3 procedure Hire Now (HIRE_API)', '6 package HIRE_API [body HR]', '8 procedure Hire Now (HIRE_API)'],
    ],
    [
      'dictionary/billing.pck',
      'as the data dictionary keeps it, without CREATE, and a deployment tool’s names',
      ['PACKAGE BODY billing IS', '  FUNCTION total RETURN NUMBER IS BEGIN RETURN 1; END;', 'END;', '/', 'create or replace package &&owner..tools as end;', '/', 'create package ${schema}.more as end;', '/'],
      ['1 package billing [body]', '2 function total (billing)', '5 package tools [spec owner]', '7 package more [spec]'],
    ],
    [
      'hr/employees_bi.trg',
      'a trigger with its table',
      ['CREATE OR REPLACE TRIGGER hr.employees_bi', '  BEFORE INSERT OR UPDATE OF salary, dept', '  ON hr.employees', '  FOR EACH ROW', 'BEGIN', '  :new.salary := 0;', 'END;', '/'],
      ['1 trigger employees_bi (employees)'],
    ],
    [
      'hr/other.trg',
      'triggers on a view, a nested table, a schema and a database',
      [
        'create trigger v_io instead of insert on "HR"."V_EMP" begin null; end;', '/',
        'create trigger n_io instead of insert on nested table lines of orders_v begin null; end;', '/',
        'create trigger logon_t after logon on database begin null; end;', '/',
        'create trigger ddl_t after create on hr.schema begin null; end;', '/',
        'create trigger big for update on orders compound trigger before statement is begin null; end before statement; end;', '/',
      ],
      ['1 trigger v_io (V_EMP)', '3 trigger n_io (orders_v)', '5 trigger logon_t', '7 trigger ddl_t', '9 trigger big (orders)'],
    ],
    ['hr/fire.prc', 'a procedure of its own', ['create or replace procedure hr.fire(p_id number) as', 'begin delete from employees; end;', '/'], ['1 procedure fire']],
    ['hr/age.fnc', 'a function of its own, after SQL*Plus commands with an apostrophe', ['set define off', "prompt Creating HR's function", "REM don't stop here", 'create or replace function age(d date)', 'return number is begin return 1; end;', '/', 'show errors'], ['4 function age']],
    ['hr/address.tps', 'a type with its methods', ['CREATE TYPE hr.t_address FORCE AS OBJECT (', '  street VARCHAR2(10),', '  CONSTRUCTOR FUNCTION t_address(s VARCHAR2) RETURN SELF AS RESULT,', '  MEMBER FUNCTION label RETURN VARCHAR2,', '  STATIC PROCEDURE clear);', '/'], ['1 type t_address [spec hr]', '3 function t_address (t_address)', '4 function label (t_address)', '5 procedure clear (t_address)']],
    ['hr/address.tpb', 'a type body', ['CREATE OR REPLACE TYPE BODY hr.t_address AS', '  CONSTRUCTOR FUNCTION t_address(s VARCHAR2) RETURN SELF AS RESULT IS BEGIN RETURN; END;', '  MEMBER FUNCTION label RETURN VARCHAR2 IS BEGIN RETURN street; END;', 'END;', '/'], ['1 type t_address [body hr]', '2 function t_address (t_address)', '3 function label (t_address)']],
    ['hr/ids.typ', 'a collection type', ['create or replace type t_ids as table of number;', '/'], ['1 type t_ids [spec]']],
    [
      'hr/schema.ddl',
      'tables, views, indexes, sequences and synonyms, not rights',
      [
        'create table hr.employees (', '  id number', ');', 'create unique index hr.employees_ux on hr.employees (id);', 'create or replace force editionable view hr.v_emp as select 1 from dual;',
        'create materialized view mv_emp as select 1 from dual;', 'create global temporary table tmp_ids (id number);', 'create sequence s_emp;', 'create or replace public synonym emp for hr.employees;',
        'grant create table, create procedure to hr;', 'alter procedure hr.fire compile;', 'drop package pay;', 'comment on table hr.employees is \'create table nope (a)\';',
      ],
      ['1 type employees', '4 type employees_ux', '5 type v_emp', '6 type mv_emp', '7 type tmp_ids', '8 type s_emp', '9 type emp'],
    ],
    [
      'pg/functions.pgsql',
      'PostgreSQL: bodies between dollar signs are text',
      [
        'CREATE OR REPLACE FUNCTION public.touch() RETURNS trigger LANGUAGE plpgsql AS $body$', 'BEGIN', "  -- it's only a comment", '  CREATE TABLE inner_one (id int);', '  RETURN NEW;', 'END $body$;',
        'CREATE CONSTRAINT TRIGGER touch_it AFTER UPDATE ON public."Orders" FOR EACH ROW EXECUTE FUNCTION touch();', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_ix ON orders (id);', 'create index on orders (id);',
        'ALTER FUNCTION public.touch() OWNER TO app;', 'DO $$BEGIN CREATE TABLE inner_two (id int); END$$;', 'CREATE TABLE IF NOT EXISTS app.items (tags text[]);',
      ],
      ['1 function touch', '7 trigger touch_it (Orders)', '8 type orders_ix', '12 type items'],
    ],
    [
      'mssql/usp.tsql',
      'SQL Server: brackets, GO, ALTER as a definition',
      [
        'CREATE OR ALTER PROCEDURE [dbo].[usp_Get Orders] @Id INT', 'AS', 'SELECT 1', 'GO', 'ALTER PROC dbo.usp_Fix AS UPDATE t SET a = 1', 'GO', 'CREATE TRIGGER dbo.trg_Orders ON dbo.[Order Details] AFTER INSERT AS SELECT 1', 'GO',
        'ALTER TRIGGER dbo.trg_Orders ON dbo.Orders AFTER INSERT AS SELECT 2', 'GO',
      ],
      ['1 procedure usp_Get Orders', '5 procedure usp_Fix', '7 trigger trg_Orders (Order Details)', '9 trigger trg_Orders (Orders)'],
    ],
    ['hive/events.hql', 'Hive: back ticks', ['CREATE EXTERNAL TABLE IF NOT EXISTS `web`.`events` (', '  id bigint) STORED AS ORC;'], ['1 type events']],
    ['db2/total.db2', 'Db2: BEGIN without IS', ['CREATE PROCEDURE PAY.TOTAL (IN P INT, OUT R INT)', 'LANGUAGE SQL', 'BEGIN', '  SET R = P;', 'END@'], ['1 procedure TOTAL']],
    ['hr/код.pkb', 'names of another script and an emoji in a text', ['create package body расчёт is', "  procedure выплата is begin put('🚀 procedure x is'); end;", 'end;', '/'], ['1 package расчёт [body]', '2 procedure выплата (расчёт)']],
    ['hr/cond.pkb', 'code behind a switch of the compiler', ['create package body cond as', '$if $$plsql_debug $then', '  procedure trace_it is begin log($$plsql_unit); end;', '$else', '  procedure trace_it is begin null; end;', '$end', '  procedure last_one is begin null; end;', 'end;', '/'], ['1 package cond [body]', '3 procedure trace_it (cond)', '5 procedure trace_it (cond)', '7 procedure last_one (cond)']],
    ['hr/data.dml', 'changes of data define nothing', ["insert into employees (name) values ('create table x (');", 'update employees set salary = 1;'], []],
    ['hr/empty.pkb', 'an empty file', [''], []],
  ]
  test.each(cases)('%s: %s', (file, _what, lines, expected) => {
    expect(read(file, lines.join('\n').replaceAll('\r\n', '\n').replace(/\r$/, ''))).toEqual(expected)
  })

  test('a quote that nobody closed hides one unit at most', () => {
    const text = ['create procedure one is', "begin put('open); end;", '/', 'create procedure two is begin null; end;', '/', "create procedure three is begin put('it''s'); end;", '/'].join('\n')
    expect(read('a.prc', text)).toEqual(['1 procedure one', '4 procedure two', '6 procedure three'])
  })

  test('the right line in a package body of 5,000 lines', () => {
    const lines = ['CREATE OR REPLACE PACKAGE BODY big AS']
    const expected: string[] = ['1 package big [body]']
    for (let n = 1; lines.length < 5_000; n++) {
      expected.push(`${lines.length + 1} procedure step_${n} (big)`)
      lines.push(`  PROCEDURE step_${n}(p NUMBER) IS`, '  BEGIN', `    /* it's step ${n},`, '       a comment of two lines */', `    UPDATE t SET a = 'it''s;`, `      two lines' WHERE id = p;`, '  END;')
    }
    lines.push('END big;', '/')
    expect(read('big.pkb', lines.join('\n'))).toEqual(expected)
  })

  test('files that try to be slow are not', () => {
    const size = 500_000
    const hostile = ["'", "''", '/', '$a$', "q'[", '"', '[', '{', '((', 'is procedure a(', ';procedure ${a', 'create trigger a ', ' \n', '/\n', "'\n/\n", 'create or ', '$$x', 'rem', '&', 'wrapped\n', '/*', 'package body a wrapped\n1\n']
    for (const piece of hostile) {
      const text = piece.repeat(Math.ceil(size / piece.length))
      const started = performance.now()
      extractSymbols('a.pkb', text.split('\n'))
      isEncodedFile(text.split('\n'))
      expect(performance.now() - started, JSON.stringify(piece)).toBeLessThan(4_000)
    }
  }, 60_000)
})

describe('.sql', () => {
  test('keeps the symbols it has always had, with their names and kinds', () => {
    const text = [
      'create table hr.employees (id number);', '  CREATE OR REPLACE FUNCTION public.touch() RETURNS trigger AS $$', 'create table inside (a int);', '$$ language plpgsql;', 'create index if not exists "Ix" on t (a);',
      'create unique index not_seen_before on t (a);', 'create trigger not_seen_either before update on t for each row execute function touch();', 'create type mood as enum (\'x\');', '-- create table comment_only (a int), for the package of the shop',
    ].join('\n')
    expect(read('db/001_init.sql', text)).toEqual(['1 type hr.employees', '2 type public.touch', '3 type inside', '5 type "Ix"', '8 type mood'])
  })

  test('gets packages, what is in them, type bodies and triggers on top', () => {
    const text = [
      'create or replace package body pay as', '  procedure run_it is begin null; end;', 'end;', '/', 'create or replace type body t_a as member function f return number is begin return 1; end; end;', '/',
      'create trigger pay_bi before insert on payments for each row begin null; end;', '/', 'create or replace procedure late is begin null; end;', '/', 'create or replace editionable function early return number is begin return 1; end;', '/',
    ].join('\n')
    expect(read('db/pay.sql', text)).toEqual([
      '1 package pay [body]', '2 procedure run_it (pay)', '5 type t_a [body]', '5 function f (t_a)', '7 trigger pay_bi (payments)', '9 type late', '11 function early',
    ])
  })
})

describe('encoded code', () => {
  const body = ['CREATE OR REPLACE PACKAGE BODY hr.secret_api wrapped ', ...WRAPPED, '/']
  const spec = ['CREATE OR REPLACE PACKAGE hr.secret_api AS', '  PROCEDURE calc;', 'END;', '/']

  test('is found by the word after the name and the version below it', () => {
    expect(encodedLines(body)).toEqual([{ start: 2, end: 10 }])
    expect(encodedLines(['create procedure p wrapped', '0', 'abcd', "it's"])).toEqual([{ start: 2, end: 4 }])
    expect(encodedLines(['create or replace editionable package body', '"HR"."SECRET"', 'wrapped', '', 'a000000', 'x'])).toEqual([{ start: 5, end: 6 }])
    expect(encodedLines(['package body secret_api wrapped', 'a000000', 'x', '/', 'procedure other wrapped', 'a000000', 'y', '/'])).toHaveLength(2)
  })

  test('is not what only mentions it', () => {
    expect(encodedLines(['create procedure wrapped is', 'begin null; end;'])).toEqual([])
    expect(encodedLines(['-- the package is wrapped', '10'])).toEqual([])
    expect(encodedLines(['create package body pay wrapped', 'begin', '1'])).toEqual([])
    expect(encodedLines(['create procedure p wrapped'])).toEqual([])
    expect(encodedLines([''])).toEqual([])
  })

  test('a file of it is encoded, also with both halves, rights and synonyms; one with a readable half is not', () => {
    expect(isEncodedFile(body)).toBe(true)
    expect(isEncodedFile(['set define off', "prompt HR's package", 'CREATE OR REPLACE PACKAGE hr.secret_api wrapped', ...WRAPPED, '/', ...body, 'grant execute on hr.secret_api to app;', 'create public synonym secret_api for hr.secret_api;'])).toBe(true)
    expect(isEncodedFile([...spec, ...body])).toBe(false)
    expect(isEncodedFile([...body, 'create table notes (id number);'])).toBe(false)
    expect(isEncodedFile(spec)).toBe(false)
  })

  test('beside readable code its lines are not shown and define nothing', () => {
    const lines = [...spec, ...body]
    expect(read('hr/secret_api.pck', lines.join('\n'))).toEqual(['1 package secret_api [spec hr]', '2 procedure calc (secret_api)', '5 package secret_api [body hr]'])
    const shown = readableLines(lines)
    expect(shown.length).toBe(lines.length)
    expect(shown.filter(l => l !== null)).toEqual([...spec, body[0]!, ENCODED_NOTE, '/'])
    expect(readableLines(spec)).toBe(spec)
  })
})

test('which files are read as a database’s', () => {
  for (const e of ['pks', 'PKB', 'pck', 'pkg', 'prc', 'fnc', 'trg', 'typ', 'tps', 'tpb', 'vw', 'pls', 'plb', 'ddl', 'dml', 'tab', 'syn', 'psql', 'pgsql', 'tsql', 'db2', 'hql']) {
    expect(isDatabaseCode(`a/b.${e}`)).toBe(true)
    expect(hasSymbolRules(`a/b.${e}`)).toBe(true)
  }
  expect(['a.sql', 'a.ts', 'sql', 'pkb', 'a.pkb.txt'].some(isDatabaseCode)).toBe(false)
  expect(hasSymbolRules('a.sql')).toBe(true)
})
