import { describe, expect, test } from 'bun:test'
import type { ColumnKind } from '../describe.ts'
import { changingGrants, choicesInMysqlCheck, rulesInCreateTable } from '../mysql.ts'
import { choicesInOracleCheck } from '../oracle.ts'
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

describe('and as MySQL and MariaDB write it', () => {
  test.each<[string, { column: string; values: string[] } | null]>([
    [String.raw`(${'`status`'} in (_utf8mb4\'open\',_utf8mb4\'paid\'))`, { column: 'status', values: ['open', 'paid'] }],
    [String.raw`((${'`status`'} = _utf8mb4\'a\') or (${'`status`'} = _utf8mb4\'b\'))`, { column: 'status', values: ['a', 'b'] }],
    ["(`s` in (_utf8mb4\\'it\\\\\\'s\\',_utf8mb4\\'a\\\\\\\\b\\',_latin1\\'€\\'))", { column: 's', values: ["it's", 'a\\b', '€'] }],
    ["(`level` in (1,-2,3))", { column: 'level', values: ['1', '-2', '3'] }],
    ["`status` in ('open','paid')", { column: 'status', values: ['open', 'paid'] }],
    [String.raw`${'`a``b`'} in ('it\'s','a\\b','(x) or','b''c')`, { column: 'a`b', values: ["it's", 'a\\b', '(x) or', "b'c"] }],
    ["`status` = 'a' or `status` = 'b'", { column: 'status', values: ['a', 'b'] }],
    ["(`amount` > 0)", null],
    ["`status` = 'a' or `kind` = 'b'", null],
    ["`status` = 'a' and `status` = 'b'", null],
    ["lcase(`status`) = 'open'", null],
    [String.raw`(lower(${'`status`'}) in (_utf8mb4\'open\'))`, null],
    ["`status` not in ('open')", null],
    ["`status` in ('open',lcase('X'))", null],
    ['', null],
  ])('%s', (text, found) => { expect(choicesInMysqlCheck(text)).toEqual(found) })

  test('the links and the checks stand in the text that makes a table', () => {
    const text = ['CREATE TABLE `orders` (', "  `status` varchar(9) DEFAULT NULL COMMENT 'it\\'s a CHECK (x)' CHECK (`status` in ('open','paid')),", "  `note` varchar(9) DEFAULT 'a CHECK (b',", '  `buyer` int(11) DEFAULT NULL,', '  PRIMARY KEY (`id`),',
      '  CONSTRAINT `to buyer` FOREIGN KEY (`buyer`, `land`) REFERENCES `crm`.`cust``omers` (`id`, `land`) ON DELETE CASCADE,', '  CONSTRAINT `own` FOREIGN KEY (`parent`) REFERENCES `orders` (`id`),', '  CONSTRAINT `positive` CHECK (`amount` > 0)', ') ENGINE=InnoDB'].join('\n')
    expect(rulesInCreateTable(text, 'shop')).toEqual({
      checks: ["(`status` in ('open','paid'))", '(`amount` > 0)'],
      links: [{ name: 'to buyer', columns: ['buyer', 'land'], to: { schema: 'crm', name: 'cust`omers' }, toColumns: ['id', 'land'] }, { name: 'own', columns: ['parent'], to: { schema: 'shop', name: 'orders' }, toColumns: ['id'] }],
    })
  })

  test.each<[string, string[]]>([
    ['GRANT USAGE ON *.* TO `r`@`%`', []],
    ['GRANT SELECT, SHOW VIEW ON `shop`.* TO `r`@`%`', []],
    ['GRANT SELECT (`insert`, `a)b`), UPDATE (`status`) ON `shop`.`orders` TO `r`@`%`', ['UPDATE on shop.orders']],
    ['GRANT ALL PRIVILEGES ON *.* TO `r`@`%` WITH GRANT OPTION', ['ALL PRIVILEGES on everything']],
    // only this session sees such a table
    ['GRANT SELECT, CREATE TEMPORARY TABLES ON `shop`.* TO `r`@`%`', []],
    ["GRANT FILE ON *.* TO `r`@`%` IDENTIFIED BY PASSWORD '*AB'", ['FILE on everything']],
    ['GRANT `readers`@`%` TO `r`@`%`', []],
    ["GRANT PROXY ON ''@'%' TO 'r'@'%'", []],
  ])('the rights that change something: %s', (line, changes) => {
    expect(changingGrants([line]).changes.map(({ right, on }) => `${right} on ${on ?? 'everything'}`)).toEqual(changes)
  })
})

describe('and as somebody wrote it for Oracle, which keeps it', () => {
  test.each<[string, { column: string; values: string[] } | null]>([
    [`status in ('open', 'paid')`, { column: 'STATUS', values: ['open', 'paid'] }],
    [`"status" IN (N'größe','it''s')`, { column: 'status', values: ['größe', "it's"] }],
    [`( status = 'a' or STATUS = 'b' )`, { column: 'STATUS', values: ['a', 'b'] }],
    [`"status" = 'a' or "STATUS" = 'b'`, null],
    [`status = 'a' or status = 'b'`, { column: 'STATUS', values: ['a', 'b'] }],
    [`lvl in (1, 2)`, { column: 'LVL', values: ['1', '2'] }],
    [`"STATUS" IS NOT NULL`, null],
    [`upper(status) in ('OPEN')`, null],
    [`status not in ('x')`, null],
    [`status in ('a') and amount > 0`, null],
    [`amount > 0`, null],
    ['', null],
  ])('%s', (text, found) => { expect(choicesInOracleCheck(text)).toEqual(found) })
})
