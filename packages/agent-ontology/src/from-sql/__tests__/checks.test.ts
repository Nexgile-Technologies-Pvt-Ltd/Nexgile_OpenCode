import { describe, expect, test } from 'bun:test'
import { choicesInCheck } from '../postgres.ts'
import { choicesInSqlServerCheck } from '../sqlserver.ts'

describe('the values that a check allows, as PostgreSQL writes it', () => {
  test.each<[string, string[] | null]>([
    [`CHECK ((status = ANY (ARRAY['open'::text, 'paid'::text])))`, ['open', 'paid']],
    [`CHECK (((channel)::text = ANY ((ARRAY['web'::character varying, 'it''s (new)'::character varying])::text[])))`, ['web', "it's (new)"]],
    [`CHECK ((level = ANY (ARRAY[1, 2, '-3'::integer])))`, ['1', '2', '-3']],
    [`CHECK (("Größe" = 'S'::text) OR ("Größe" = 'M'::text))`, ['S', 'M']],
    [`CHECK ((state = 'only'::text))`, ['only']],
    [`CHECK ((amount > 0))`, null],
    [`CHECK ((status <> ALL (ARRAY['a'::text])))`, null],
    [`CHECK (((status = 'open'::text) AND (kind = 'x'::text)))`, null],
    [`CHECK ((status ~ '^[a-z]+$'::text))`, null],
    [`CHECK (((status = ANY (ARRAY['a'::text])) OR (amount > 0)))`, null],
  ])('%s', (text, values) => { expect(choicesInCheck(text)).toEqual(values) })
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
