import { describe, expect, test } from 'bun:test'
import type { ColumnKind } from '../describe.ts'
import { choicesInCheck } from '../postgres.ts'
import { choicesInSqlServerCheck } from '../sqlserver.ts'

describe('the values that a check allows, as PostgreSQL writes it', () => {
  test.each<[string, string, string[] | null]>([
    ['status', `CHECK ((status = ANY (ARRAY['open'::text, 'paid'::text])))`, ['open', 'paid']],
    ['channel', `CHECK (((channel)::text = ANY ((ARRAY['web'::character varying, 'it''s (new)'::character varying])::text[])))`, ['web', "it's (new)"]],
    ['level', `CHECK ((level = ANY (ARRAY[1, 2, '-3'::integer])))`, ['1', '2', '-3']],
    ['Größe', `CHECK ((("Größe" = 'S'::text) OR ("Größe" = 'M'::text)))`, ['S', 'M']],
    ['a "b" [c]', `CHECK (("a ""b"" [c]" = ANY (ARRAY['x'::text, 'y'::text])))`, ['x', 'y']],
    ['text', `CHECK (((text)::text = ANY ((ARRAY['a'::character varying, 'text'::character varying])::text[])))`, ['a', 'text']],
    ['state', `CHECK ((state = 'only'::text))`, ['only']],
    ['state', `CHECK (((state IS NULL) OR (state = ANY (ARRAY['a'::text, 'b'::text]))))`, ['a', 'b']],
    ['state', `CHECK (((state = 'a'::text) OR (state = 'b'::text) OR (state IS NULL)))`, ['a', 'b']],
    ['state', `CHECK (((state IS NOT NULL) AND ((state)::text = ANY ((ARRAY['a'::character varying, 'b'::character varying])::text[]))))`, ['a', 'b']],
    ['state', `CHECK (((state = ANY (ARRAY['a'::text, 'b'::text])) AND (state IS NOT NULL)))`, ['a', 'b']],
    ['state', `CHECK ((NOT (state = ANY (ARRAY['a'::text, 'b'::text]))))`, null],
    ['state', `CHECK ((NOT (state = 'a'::text)))`, null],
    ['state', `CHECK (((state IS NULL) OR (NOT (state = 'a'::text))))`, null],
    ['state', `CHECK ((state IS NULL))`, null],
    ['amount', `CHECK ((amount > 0))`, null],
    ['status', `CHECK ((status <> ALL (ARRAY['a'::text])))`, null],
    ['status', `CHECK (((status = 'open'::text) AND (kind = 'x'::text)))`, null],
    ['status', `CHECK ((status ~ '^[a-z]+$'::text))`, null],
    ['status', `CHECK (((status = ANY (ARRAY['a'::text])) OR (amount > 0)))`, null],
    ['status', `CHECK (((status = 'a'::text) OR (state = 'b'::text)))`, null],
  ])('%s: %s', (column, text, values) => { expect(choicesInCheck(text, column, column === 'level' ? 'integer' : 'text')).toEqual(values) })

  test.each<[string, ColumnKind, string]>([
    ['the letters', 'text', `CHECK (((lower(status) = 'open'::text) OR (lower(status) = 'paid'::text)))`],
    ['the spaces', 'text', `CHECK ((TRIM(BOTH FROM status) = 'open'::text))`],
    ['a list after a function', 'text', `CHECK ((lower(status) = ANY (ARRAY['open'::text, 'paid'::text])))`],
    ['the sign', 'integer', `CHECK ((abs(status) = ANY (ARRAY[1, 2])))`],
    ['the first letter', 'text', `CHECK (((status)::character(1) = ANY (ARRAY['a'::bpchar, 'b'::bpchar])))`],
    ['the first letters', 'text', `CHECK (((status)::character varying(3) = 'abc'::text))`],
    ['the number that is written there', 'text', `CHECK (((status)::numeric = ANY (ARRAY[(1)::numeric, (2)::numeric])))`],
    ['a number without its digits', 'decimal', `CHECK (((status)::integer = ANY (ARRAY[1, 2])))`],
    ['another order of letters', 'text', `CHECK (((status COLLATE shop.anyletters) = 'open'::text))`],
  ])('is none when it compares something made of the column: %s', (_, kind, text) => { expect(choicesInCheck(text, 'status', kind)).toBeNull() })

  test('a whole number compared as a text or as another number is still the same number', () => {
    expect(choicesInCheck(`CHECK (((level)::numeric = ANY (ARRAY[(1)::numeric, (2)::numeric])))`, 'level', 'integer')).toEqual(['1', '2'])
    expect(choicesInCheck(`CHECK (((level)::text = ANY (ARRAY['1'::text, '2'::text])))`, 'level', 'integer')).toEqual(['1', '2'])
  })
})

describe('and as SQL Server writes it: turned around, with the name of the column', () => {
  test.each<[string, { column: string; values: string[] } | null]>([
    [`([status]='closed' OR [status]='shipped' OR [status]='open')`, { column: 'status', values: ['open', 'shipped', 'closed'] }],
    [`([channel]=N'it''s (new)' OR [channel]=N'web')`, { column: 'channel', values: ['web', "it's (new)"] }],
    [`([level]=(-3) OR [level]=(2) OR [level]=(1))`, { column: 'level', values: ['1', '2', '-3'] }],
    [`([a ]]b]='x')`, { column: 'a ]b', values: ['x'] }],
    [`([quantity]>(0))`, null],
    [`([status]='open' OR [kind]='x')`, null],
    [`([status]='open' AND [status]='x')`, null],
    [`([status]='open' OR [amount]>(0))`, null],
    [`([status] like '[a-z]%')`, null],
    [`(len([status])=(3))`, null],
    ['', null],
  ])('%s', (text, found) => { expect(choicesInSqlServerCheck(text)).toEqual(found) })
})
