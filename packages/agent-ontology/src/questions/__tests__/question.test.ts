import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { askableOf, checkQuestion, type CheckedQuestion, type CheckedTable, everyTableOf, rowsFor } from '@nexgile/agent-spec/asked'
import { writeDay } from '@nexgile/agent-spec/expr'
import { readPackage } from '@nexgile/agent-spec/files'
import { SQL_ENGINES, type SqlEngine, type TableDescription } from '../../from-sql/index.ts'
import { tangleOf } from '../../from-sql/tangled.ts'
import { dayOfOldCalendar } from '../clock.ts'
import { daysLeft } from '../days-left.ts'
import { type Among, CHECKED_SQL, partRead, QUESTION_SQL, sayWithoutZone, writeQuestion, type QuestionTable, type WrittenQuestion } from '../index.ts'

const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/figures')
const FIGURES = (() => {
  const files = readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(FOLDER, path)).isFile())
  const read = readPackage(new Map(files.map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, path)))])))
  if (!read.ok) throw new Error(read.problems[0]!.message)
  return read.package.model
})()
const TODAY = '2027-06-01'
const ASKABLE = askableOf(FIGURES, Object.keys(FIGURES.objects), TODAY)

/** As a reader describes them: by the shape that the entry says. */
const described = (id: string): TableDescription => {
  const { table, fields } = FIGURES.objects[id]!
  const [schema, name] = table!.split('.') as [string, string]
  const column = (field: string) => {
    const { type, format, column: own = field } = fields[field] as { type: string; format?: string; column?: string }
    const [kind, written] = type === 'integer' ? ['integer', 'integer'] : type === 'boolean' ? ['boolean', 'boolean'] : format === 'decimal' ? ['decimal', 'numeric(14,2)'] : format === 'date' ? ['date', 'date'] : format === 'date-time' ? ['moment', 'timestamp with time zone'] : ['text', 'character varying(80)']
    return { name: own, kind, type: written, nullable: true, scale: 2 }
  }
  return { schema, name, kind: 'table', columns: Object.keys(fields).map(column), key: null, unique: [], references: [] } as unknown as TableDescription
}
const write = (text: string, { engine = 'postgresql' as SqlEngine, roles = ['finance-lead'], limit = 1000, clock = null as string | null } = {}): WrittenQuestion => {
  const found = checkQuestion(text, ASKABLE, { today: TODAY, limit })
  if (!found.ok) throw new Error(found.problems[0]!.message)
  return written(found.question, { engine, roles, clock })
}
const written = (question: CheckedQuestion, { engine = 'postgresql' as SqlEngine, roles = ['finance-lead'], clock = null as string | null } = {}): WrittenQuestion => {
  const tables = question.tables.map(({ as, id }): [string, QuestionTable] => {
    const { fields, zone } = ASKABLE.tables.find((one) => one.id === id)!
    return [as, { alias: as, fields, table: described(id), clocks: { from: 'UTC', to: clock ?? zone ?? 'UTC' }, seen: rowsFor(FIGURES.objects[id]!, roles)!.where }]
  })
  return writeQuestion(QUESTION_SQL[engine], question, new Map(tables), { today: TODAY, person: { id: 'u-7', email: 'mia@acme.test' } })
}
const textOf = ({ parts }: WrittenQuestion): string => parts.map((part) => (typeof part === 'string' ? part : `{${part}}`)).join('')

describe('the query of a question', () => {
  test('holds the rows of the person, the condition of the number, and one more line than the limit', () => {
    const written = write("select region, turnover from order where region <> 'FR' group by region order by 2 desc limit 3", { roles: ['sales-person'] })
    expect(textOf(written)).toBe([
      'select r."region" as "region", (coalesce(sum(r."net_amount"), 0))::text as "sum_net_amount"', 'from (', '  select case when btrim(t0."ctry_cd"::text) <> \'\' then t0."ctry_cd" end as "region", (case when t0."net_amt" <> \'NaN\' then t0."net_amt"::numeric end) as "net_amount"', '  from "trade"."orders" t0',
      `  where (lower(t0."rep_mail") = lower({0}) or lower('I') <> 'i' and lower(t0."rep_mail" collate "C") = lower({1} collate "C"))`, '    and (t0."ctry_cd" is null or not (t0."ctry_cd" = {2})) and (t0."st" is null or not (t0."st" = {3}))'.replace(/^( {4}and )(.*)$/, '$1($2)'), ') r', 'group by r."region"',
      'order by coalesce(sum(r."net_amount"), 0) desc, case when r."region" is null then 1 else 0 end, r."region"', 'limit 4',
    ].join('\n'))
    expect(written.values).toEqual(['mia@acme.test', 'mia@acme.test', 'FR', 'cancelled'])
    expect(written.names).toEqual(['region', 'sum_net_amount'])
  })

  test('stays short: the clock of a zone by its name, or only its changes between the days of the question', () => {
    const query = "select date_trunc('month', order_day), turnover from order where during('this year', 'last year') group by 1"
    expect(textOf(write(query))).toContain(`(t0."ord_ts" at time zone 'Europe/Berlin')`)
    for (const engine of SQL_ENGINES) expect([engine, textOf(write(query, { engine })).length < 2_500]).toEqual([engine, true])
    // nobody can write another word where the zone stands
    expect(textOf(write(query, { clock: 'America/New_York' }))).toContain("at time zone 'America/New_York')")
    expect(() => write(query, { clock: "Europe/Berlin' or 1 = 1 --" })).toThrow()
  })

  test('minutes are counted by the clock of UTC, and a day without a time has none', () => {
    const found = checkQuestion('select avg(minutes_between(opened, closed)) from complaint', ASKABLE, { today: TODAY, limit: 9 })
    if (!found.ok) throw new Error(found.problems[0]!.message)
    const written = (from: string, kind: 'moment' | 'date', engine: SqlEngine = 'postgresql') => {
      const table = described('complaint')
      const own = new Set(['opened', 'closed'].map((name) => (FIGURES.objects.complaint!.fields[name] as { column?: string }).column ?? name))
      const columns = table.columns.map((column) => (own.has(column.name) ? { ...column, kind, type: kind === 'date' ? 'date' : 'timestamp without time zone' } : column))
      return textOf(writeQuestion(QUESTION_SQL[engine], found.question, new Map([['t0', { alias: 't0', fields: ASKABLE.tables.find(({ id }) => id === 'complaint')!.fields, table: { ...table, columns } as TableDescription, clocks: { from, to: 'America/Panama' }, seen: null }]]), { today: TODAY }))
    }
    // one clock that never changed is the same for both, and so is that of the company: nothing is moved
    const moved = /interval|then -?\d+ |else -?\d+ end|[-+] -?\d+\)/
    expect(written('Europe/Berlin', 'moment')).toMatch(moved)
    expect(written('UTC', 'moment')).not.toMatch(moved)
    expect(written('America/Panama', 'moment')).not.toMatch(moved)
    // that of Japan had four summers
    expect(written('Asia/Tokyo', 'moment')).toMatch(moved)
    // the clock of the database that changes twice a year is looked at for each of the two times, and each time for the beginning of the summer and for its end
    expect(written('Europe/Berlin', 'moment').match(/ between 19\d\d and 203\d then/g)).toHaveLength(4)
    for (const engine of SQL_ENGINES) expect([engine, written('UTC', 'moment', engine).length < 700]).toEqual([engine, true])
    expect(() => written('UTC', 'date')).toThrow('as a day without a time, so nobody knows the minutes. Count the days with days_between(start, end).')
  })

  test('the times at which a clock changes stand in groups, and a time by which a list is sorted brings them once', () => {
    for (const engine of SQL_ENGINES) {
      const text = textOf(write('select order_no, order_day from order order by order_day', { engine, clock: 'America/New_York' }))
      // as many conditions as stand beside each other in one "case". The years of one rule are numbers in a list or a rule, and no conditions
      const beside = (inside: string): number => (inside.match(/ >= [^()]* then /g) ?? []).length
      expect([engine, Math.max(...text.split('(case ').map(beside)) <= 6, tangleOf(text) < 100_000]).toEqual([engine, true, true])
      // PostgreSQL knows the clock itself. The others know when the summer begins, and when it ends
      expect([engine, (text.match(/ between 2007 and 203\d then/g) ?? []).length]).toEqual([engine, engine === 'postgresql' ? 0 : 2])
      // nothing in the source needs the clock of a time that only stands in the list
      expect([engine, textOf(write('select order_no, order_day from order order by order_no', { engine, clock: 'America/New_York' })).length < 1_300]).toEqual([engine, true])
    }
  })

  test('a portion of a part begins behind the row before it by the names of what stands in a row, however long it takes to make one of them', () => {
    const found = checkQuestion("select state, region, date_trunc('month', order_day) as month, count(*) as n from order group by 1, 2, 3", ASKABLE, { today: TODAY, limit: 9 })
    if (!found.ok) throw new Error(found.problems[0]!.message)
    for (const engine of SQL_ENGINES) {
      const { fields } = ASKABLE.tables.find((one) => one.id === 'order')!
      const tables = new Map([['t0', { alias: 't0', fields, table: described('order'), clocks: { from: 'America/New_York', to: 'Europe/Berlin' }, seen: null }]])
      const portion = (behind?: Array<string | null>) => writeQuestion(CHECKED_SQL[engine], { ...found.question, isPart: true }, tables, { today: TODAY, portion: { lines: 7, ...(behind && { behind }) } })
      const [first, next] = [portion(), portion(['A-17', null, '1519'])]
      const more = textOf(next).length - textOf(first).length
      expect([engine, more > 20, more < 600]).toEqual([engine, true, true])
      // the record has no value of a row in it, and the places of the values are those of this text
      expect([engine, first.shown, next.shown!.values, textOf(next as never).includes('A-17')]).toEqual([engine, undefined, first.values, false])
      expect([engine, next.parts.filter((part) => typeof part === 'number')]).toEqual([engine, next.values.map((_, at) => at)])
    }
  })

  test('the last day there is and the first one are the same by every clock, and nobody looks for them where the condition leaves them out', () => {
    for (const engine of SQL_ENGINES) {
      const far = (where: string): string => textOf(write(`select order_no, order_day from order${where} order by order_day`, { engine, clock: 'America/New_York' }))
      expect([engine, far('').includes('9999-12-31'), far('').includes('0001-01-02')]).toEqual([engine, true, true])
      expect([engine, far(" where order_day >= '2026-01-01' and order_day < '2026-02-01'")]).toEqual([engine, expect.not.stringMatching(/9999-12-31|0001-01-02/)])
      // nothing comes after the last day
      expect([engine, far(" where order_day > '9999-12-31'")]).toEqual([engine, expect.stringContaining('1 = 0')])
      expect([engine, far(" where order_day <= '9999-12-31'")]).toEqual([engine, expect.not.stringMatching(/10000-|[+]01/)])
    }
  })

  test('says which columns got another clock than the one that their source may have', () => {
    const asked = (text: string, type: string, to = 'Europe/Berlin'): string[] => {
      const found = checkQuestion(text, ASKABLE, { today: TODAY, limit: 9 })
      if (!found.ok) throw new Error(found.problems[0]!.message)
      const { fields } = ASKABLE.tables.find(({ id }) => id === 'order')!
      const own = fields.order_day!.column ?? 'order_day'
      const table = { ...described('order'), columns: described('order').columns.map((one) => (one.name === own ? { ...one, kind: 'moment' as const, type } : one)) }
      return writeQuestion(QUESTION_SQL.postgresql, found.question, new Map([['t0', { alias: 't0', fields, table, clocks: { from: 'UTC', to }, seen: null }]]), { today: TODAY }).withoutZone
    }
    const LOCAL = 'timestamp without time zone'
    for (const text of ["select date_trunc('month', order_day), count(*) from order group by 1", "select count(*) from order where order_day >= '2026-04-01'", 'select order_no, order_day from order', 'select max(order_day) from order']) {
      expect([text, asked(text, LOCAL), asked(text, 'timestamp with time zone'), asked(text, LOCAL, 'UTC')]).toEqual([text, ['t0.order_day'], [], []])
    }
    expect(asked('select region, count(*) from order group by region', LOCAL)).toEqual([])
    const tables = new Map([['t0', { title: 'Orders', fields: { order_day: { type: 'string', title: 'Ordered on' }, paid: { type: 'string' } } as never }], ['t1', { title: 'Claims', fields: { opened: { type: 'string' } } as never }]])
    expect(sayWithoutZone(['t0.order_day', 't1.opened', 't0.paid'], tables)).toEqual([
      'Times without a zone: "Ordered on" and "paid" of "Orders". The connection does not say which one is meant, so they are taken as UTC.',
      'Times without a zone: "opened" of "Claims". The connection does not say which one is meant, so they are taken as UTC.',
    ])
  })

  test('Oracle has the old calendar before 15 October 1582', () => {
    // the numbers that an Oracle 23 gave for these days
    const given = { '0001-01-01': -719_164, '0001-03-01': -719_105, '1500-02-28': -171_597, '1500-03-01': -171_595, '1582-10-04': -141_428, '1582-10-15': -141_427, '2027-03-15': 20_892 }
    expect(Object.fromEntries(Object.keys(given).map((day) => [day, writeDay(dayOfOldCalendar(given[day as keyof typeof given]))]))).toEqual(Object.fromEntries(Object.keys(given).map((day) => [day, day])))
    // what is before the first day, such as the Monday of its week
    expect(writeDay(dayOfOldCalendar(-719_170))).toBe('0001-01-01')
  })

  test('the days that a condition lets through', () => {
    const left = (where: string) => { const found = checkQuestion(`select count(*) from order where ${where}`, ASKABLE, { today: TODAY, limit: 9 }); if (!found.ok) throw new Error(where); const { first, last } = daysLeft(found.question.where, 't0.order_day'); return `${first}..${last}` }
    expect([left("order_day >= '2026-01-01' and order_day < '2026-02-01'"), left("'2026-01-01' <= order_day and region = 'DE'"), left("order_day in ('2026-01-01', '2026-03-01')"), left("during(order_day, 'last month')")]).toEqual(['2026-01-01..2026-02-01', '2026-01-01..9999-12-31', '2026-01-01..2026-03-01', '2027-05-01..2027-05-31'])
    // what says nothing about the days lets every one of them through, and so does "or" beside it and "not"
    for (const open of ["region = 'DE'", "order_day = '2026-01-01' or region = 'DE'", "not order_day = '2026-01-01'", "order_day <> '2026-01-01'", "shipped_day = '2026-01-01'", 'order_day is null']) expect([open, left(open)]).toEqual([open, '0001-01-01..9999-12-31'])
    expect(left("(order_day > '2027-01-01' and order_day < '2026-01-01') or order_day = '2025-05-05'")).toBe('2025-05-05..2025-05-05')
  })

  test('is one SELECT in the words of each database, and holds no text of the question', () => {
    for (const engine of SQL_ENGINES) {
      const written = write("select c.name as \"x; drop\", date_trunc('month', o.order_day) as when, turnover, orders_on_time from order o join customer c where c.name like '%zz9%' and o.region = 'DACH' group by 1, 2 having count(*) > 7 order by 3 desc limit 12", { engine, roles: ['sales-person'] })
      const text = textOf(written)
      expect([engine, /^select (top \(?13\)? )?/i.test(text), text.match(/\bselect\b/gi)!.length, /zz9|DACH|drop|'DE'|;|--/.test(text)]).toEqual([engine, true, 2, false])
      expect([...new Set(written.values)].sort()).toEqual(['AT', 'CH', 'DE', 'cancelled', 'mia@acme.test', 'shipped', 'zz9'])
      // each place once and in this order: some databases count the places and not their names
      expect([engine, written.parts.filter((part) => typeof part === 'number')]).toEqual([engine, written.values.map((_, at) => at)])
      expect(text).toMatch(/13/)
    }
  })

  test('has a condition for the rows of a joined table where it is joined, so that a line without a partner stays', () => {
    const text = textOf(write('select c.name, count(o.order_no) from customer c left join order o on o.customer = c.customer_no group by c.name', { roles: ['sales-de'] }))
    expect(text).toContain('left join "trade"."orders" t1 on t1."cust_id" = t0."cust_id" and t1."ctry_cd" = {0}\n) r')
    expect(text).not.toContain('where')
  })

  test('puts together first what a line has both of, or neither', () => {
    const asked = (isWith: boolean): string => {
      const found = checkQuestion('select c.name, l.pieces from customer c left join order o on o.customer = c.customer_no left join order_line l on l.order_no = o.order_no', ASKABLE, { today: TODAY, limit: 10 })
      if (!found.ok) throw new Error(found.problems[0]!.message)
      const [lead, order, line] = found.question.tables as [CheckedTable, CheckedTable, CheckedTable]
      return textOf(written({ ...found.question, tables: [lead, order, { ...line, ...(isWith && { isWith }) }] }))
    }
    expect(asked(false)).toMatch(/left join "trade"\."orders" t1 on [^\n]+\n  left join \S+ t2 on /)
    expect(asked(true)).toMatch(/left join \("trade"\."orders" t1 join \S+ t2 on t2\.\S+ = t1\.\S+\) on t1\."cust_id" = t0\."cust_id"\n\) r/)
  })
})

describe('one row by its number', () => {
  const ID = '00000000-0000-4000-8abc-000000000017'
  /** What stands in a condition for this text, when the column of the table is of another type than the map says. */
  const condition = (engine: SqlEngine, column: Partial<TableDescription['columns'][number]>, text: string, keys?: string[], asked = 'region', all = QUESTION_SQL) => {
    const found = checkQuestion(`select order_no from order where ${asked} = '${text}'`, ASKABLE, { today: TODAY, limit: 5 })
    if (!found.ok) throw new Error(found.problems[0]!.message)
    const table = described('order')
    const own = { ...table, columns: table.columns.map((one) => (one.name === 'ctry_cd' ? { ...one, ...column } : one)) }
    const among = keys && { engine, columns: ['t0.region'], rule: null, keys }
    const written = writeQuestion(all[engine], { ...found.question, ...(keys && { isPart: true as const, where: null }) } as CheckedQuestion, new Map([['t0', { alias: 't0', fields: ASKABLE.tables.find(({ id }) => id === 'order')!.fields, table: own, clocks: { from: 'UTC', to: 'UTC' }, seen: null }]]), { today: TODAY, person: { id: 'u-7', email: null }, ...(among && { among }) })
    return { where: /\n {2}where ([\s\S]*?)\n\) r/.exec(textOf(written))![1]!, values: written.values }
  }

  test('is asked in the type of the column first, so that its index finds the row, and then to the letter', () => {
    expect(condition('postgresql', { kind: 'uuid', type: 'uuid' }, ID)).toEqual({ where: `t0."ctry_cd" = cast('${ID}' as uuid)`, values: [] })
    expect(condition('postgresql', { kind: 'uuid', type: 'uuid' }, ID.toUpperCase())).toEqual({ where: `(t0."ctry_cd" = cast('${ID.toUpperCase()}' as uuid) and t0."ctry_cd"::text = {0})`, values: [ID.toUpperCase()] })
    expect(condition('postgresql', { kind: 'integer', type: 'bigint' }, '0017')).toEqual({ where: '(t0."ctry_cd" = 17 and t0."ctry_cd"::text = {0})', values: ['0017'] })
    expect(condition('postgresql', { type: 'character(10)' }, 'K-17 ').where).toBe('(t0."ctry_cd" = {0}::text::bpchar and t0."ctry_cd"::text = {1})')
    // where the first one says it to the letter it stands alone: with the second one PostgreSQL takes 200 times fewer rows for it than there are (#2481)
    expect(condition('postgresql', { type: 'character(10)' }, 'K-17')).toEqual({ where: 't0."ctry_cd" = {0}::text::bpchar', values: ['K-17'] })
    for (const [text, isAlone] of [['17', true], ['0', true], ['-4', true], ['-0', false], ['017', false], ['17 ', false]] as const) expect([text, condition('postgresql', { kind: 'integer', type: 'bigint' }, text).where.includes('::text')]).toEqual([text, !isAlone])
    expect(condition('oracle', { type: 'CHAR(10)' }, 'K-17').where).toBe('(t0."ctry_cd" = cast({0} as char(2000)) and rtrim(t0."ctry_cd") = {1})')
    expect(condition('sqlserver', { type: 'varchar(40)' }, 'K-17').where).toStartWith('(t0.[ctry_cd] = cast({0} as varchar(8000)) and (t0.[ctry_cd] = {1} and ')
    expect(condition('mysql', { type: 'varchar(40)', signs: { set: 'latin1', order: 'latin1_german1_ci' } }, 'Łódź').where).toStartWith('(t0.`ctry_cd` = convert(cast({0} as char) using latin1) collate latin1_german1_ci and (upper(')
    expect(condition('postgresql', { type: '"My types".citext' }, 'K-17').where).toBe('(t0."ctry_cd" operator("My types".=) any (array[{0}::text::"My types".citext]) and lower(t0."ctry_cd"::text) = lower({1}))')
    // what an index finds by itself stays as it was
    expect(condition('postgresql', {}, 'AT').where).toBe('t0."ctry_cd" = {0}')
    expect(condition('mysql', { kind: 'integer', type: 'int(8) zerofill' }, '00000017').where).not.toContain('= 17')
  })

  test('for a program that lets no sign of a schema through, a text without a type takes the one of its column', () => {
    const column = { type: 'public.citext' }
    expect(condition('postgresql', column, 'K-17', undefined, 'region', CHECKED_SQL)).toEqual({ where: '(t0."ctry_cd" = {0} and lower(t0."ctry_cd"::text) = lower({1}))', values: ['K-17', 'K-17'] })
    expect(condition('postgresql', column, 'K-17', ['K-17', 'K-18'], 'region', CHECKED_SQL).where).toStartWith('t0."ctry_cd" in ({0}, {1}) and ')
    for (const type of ['character(10)', 'text']) expect(condition('postgresql', { type }, 'K-17', undefined, 'region', CHECKED_SQL)).toEqual(condition('postgresql', { type }, 'K-17'))
  })

  test('a text that no such column ever holds is no reason to look at the table', () => {
    for (const engine of ['postgresql', 'mysql', 'sqlserver', 'oracle'] as const) expect([engine, condition(engine, { kind: 'integer', type: 'bigint' }, "17'' or 1 = 1")]).toEqual([engine, { where: '1 = 0', values: [] }])
    for (const engine of ['postgresql', 'mariadb', 'sqlserver'] as const) for (const text of ['A-17', `${ID}''`, `{${ID}}`, ID.slice(1)]) expect([engine, text, condition(engine, { kind: 'uuid', type: 'uuid' }, text).where]).toEqual([engine, text, '1 = 0'])
    // who knows how a database writes it is the database
    for (const text of ['17 ', '9'.repeat(40), '1 7']) expect([text, condition('postgresql', { kind: 'integer', type: 'bigint' }, text).where]).toEqual([text, expect.stringContaining('::text = {0}')])
    expect(condition('sqlserver', { type: 'varchar(40)' }, 'Müller').where).not.toContain('varchar(8000)')
  })

  test('an address is asked as it stands first where capitals do not count for the column, so that its index finds the person', () => {
    const address = (engine: SqlEngine, column: Partial<TableDescription['columns'][number]>, text = 'mia@acme.test'): string => condition(engine, column, text, undefined, 'lower(region)').where
    expect(address('mysql', { type: 'varchar(80)', anyCase: true })).toStartWith('(t0.`ctry_cd` = {0} and (upper(convert(')
    expect(address('sqlserver', { type: 'nvarchar(80)', anyCase: true })).toStartWith('(t0.[ctry_cd] = {0} and upper(')
    // a varchar against a text of SQL Server's other kind would read every row again
    expect(address('sqlserver', { type: 'varchar(80)', anyCase: true })).toStartWith('(t0.[ctry_cd] = cast({0} as varchar(8000)) and upper(')
    expect(address('postgresql', { type: 'extensions.citext', anyCase: true })).toStartWith('(t0."ctry_cd" operator(extensions.=) any (array[{0}::text::extensions.citext]) and (lower(')
    // where capitals count, or where nobody knows, nothing may be left out by it. Nor for a letter that is no letter of every keyboard
    for (const engine of ['mysql', 'sqlserver', 'postgresql', 'oracle'] as const) expect([engine, address(engine, {})]).toEqual([engine, expect.stringMatching(/^(?!\(t0\.\S+ = \{0\} and )/)])
    expect(address('mysql', { anyCase: true }, 'müller@acme.test')).not.toContain('= {0} and ')
  })

  test('what begins with something has a pattern in front, where an index of the company can have it', () => {
    const begins = (engine: SqlEngine, column: Partial<TableDescription['columns'][number]>, text: string) => {
      const found = checkQuestion(`select order_no from order where region like '${text}%'`, ASKABLE, { today: TODAY, limit: 5 })
      if (!found.ok) throw new Error(found.problems[0]!.message)
      const table = described('order')
      const own = { ...table, columns: table.columns.map((one) => (one.name === 'ctry_cd' ? { ...one, ...column } : one)) }
      const written = writeQuestion(QUESTION_SQL[engine], found.question, new Map([['t0', { alias: 't0', fields: ASKABLE.tables.find(({ id }) => id === 'order')!.fields, table: own, clocks: { from: 'UTC', to: 'UTC' }, seen: null }]]), { today: TODAY })
      return { where: /\n {2}where ([\s\S]*?)\n\) r/.exec(textOf(written))![1]!, values: written.values }
    }
    expect(begins('postgresql', { type: 'character varying(20)' }, 'RE-20')).toEqual({ where: `(lower(t0."ctry_cd") like lower({0}) escape '!' and strpos(lower(t0."ctry_cd"), lower({1})) = 1)`, values: ['RE-20%', 'RE-20'] })
    expect(begins('oracle', { type: 'VARCHAR2(20)' }, 'RE-20!').values).toEqual(['RE-20!!%', 'RE-20!'])
    expect(begins('mysql', { type: 'varchar(20)', anyCase: true }, 'RE-20').where).toStartWith("(t0.`ctry_cd` like {0} escape '!' and locate(")
    expect(begins('mysql', { type: 'varchar(20)', anyCase: true, signs: { set: 'latin1', order: 'latin1_german1_ci' } }, 'RE-20').where).toStartWith("(t0.`ctry_cd` like convert(cast({0} as char) using latin1) collate latin1_german1_ci escape '!' and ")
    expect(begins('sqlserver', { type: 'varchar(20)', anyCase: true }, 'RE[20')).toMatchObject({ where: expect.stringMatching(/^\(t0\.\[ctry_cd\] like cast\(\{0\} as varchar\(8000\)\) escape '!' and charindex\(/), values: ['RE![20%', 'RE[20'] })
    // a letter at its end can be the half of another letter in some languages, a column in which capitals count finds too little, and a number is no text
    for (const [engine, column, text] of [
      ['mysql', { type: 'varchar(20)', anyCase: true }, 'Mus'], ['sqlserver', { type: 'nvarchar(20)', anyCase: true }, 'Mus'], ['mysql', { type: 'varchar(20)' }, 'RE-20'], ['sqlserver', { type: 'nvarchar(20)' }, 'RE-20'], ['mysql', { type: 'varchar(20)', anyCase: true }, 'Ä-20'],
      ['postgresql', { kind: 'integer', type: 'bigint' }, '47'], ['postgresql', { type: 'character(10)' }, 'RE-20'], ['oracle', { type: 'CHAR(10)' }, 'RE-20'], ['snowflake', {}, 'RE-20'], ['bigquery', {}, 'RE-20'],
    ] as const) expect([engine, column, text, begins(engine, column, text).where.includes(' like ')]).toEqual([engine, column, text, false])
  })

  test('and so are the numbers that another source gave', () => {
    const whole = { kind: 'integer', type: 'bigint' } as const
    expect(condition('postgresql', whole, 'x', ['17', 'K-1', '18'])).toEqual({ where: 't0."ctry_cd" in (17, 18) and t0."ctry_cd"::text in ({0}, {1}, {2})', values: ['17', 'K-1', '18'] })
    expect(condition('postgresql', whole, 'x', ['K-1'])).toEqual({ where: '1 = 0', values: [] })
    // one of them that only the database can read: all are read as texts, and no value is left over
    expect(condition('sqlserver', { type: 'varchar(40)' }, 'x', ['A-1', 'Ä-2']).values).toEqual(['A-1', 'Ä-2', 'A-1', 'Ä-2'])
    // SQL Server takes 2,100 values in one question, and a thousand keys still fit
    const keys = Array.from({ length: 1000 }, (_, at) => `A-${at}`)
    expect(condition('sqlserver', { type: 'varchar(40)' }, 'x', keys).values.length).toBe(2000)
  })
})

describe('a column with numbers', () => {
  /** The condition, and how the column is shown, when the table keeps the net amount in this type. */
  const about = (engine: SqlEngine, type: string, condition: string) => {
    const found = checkQuestion(`select order_no, net_amount from order where net_amount ${condition}`, ASKABLE, { today: TODAY, limit: 5 })
    if (!found.ok) throw new Error(found.problems[0]!.message)
    const table = described('order')
    const own = { ...table, columns: table.columns.map((one) => (one.name === 'net_amt' ? { ...one, kind: type === 'year' ? 'integer' : 'decimal', type } : one)) } as TableDescription
    const text = textOf(writeQuestion(QUESTION_SQL[engine], found.question, new Map([['t0', { alias: 't0', fields: ASKABLE.tables.find(({ id }) => id === 'order')!.fields, table: own, clocks: { from: 'UTC', to: 'UTC' }, seen: null }]]), { today: TODAY }))
    return { where: /\n {2}where ([\s\S]*?)\n\) r/.exec(text)![1]!, shown: /, (.*net_amt.*) as /.exec(text)![1]! }
  }

  test('stays as it is beside a number, so that its index is used, except where the database would say something else', () => {
    for (const engine of SQL_ENGINES) expect([engine, about(engine, 'numeric(14,2)', '>= 17.1').where.replace(/["`[\]]/g, '')]).toEqual([engine, engine === 'postgresql' ? "(t0.net_amt >= 17.1 and t0.net_amt <> 'NaN')" : 't0.net_amt >= 17.1'])
    for (const [engine, type] of [['postgresql', 'real'], ['mysql', 'float'], ['mariadb', 'float unsigned'], ['sqlserver', 'real']] as const) {
      const { where, shown } = about(engine, type, '= 17.1')
      // in PostgreSQL such a column can hold what is no number, and that is larger than 1000 there
      const larger = (than: string) => (engine === 'postgresql' ? `(${than} and (t0."net_amt" > '-Infinity' and t0."net_amt" < 'Infinity'))` : than)
      // a number of four bytes that is no more than near to 17.1 is the one that somebody wrote as 17.1
      expect([engine, where]).toEqual([engine, `${shown} = 17.1`])
      expect([engine, about(engine, type, '> 1000').where.replace(/["`[\]]/g, '')]).toEqual([engine, larger('t0.net_amt > 1000').replaceAll('"', '')])
      // 2 to the power of 24 and one more: the column has no such number
      expect([engine, about(engine, type, '> 16777217').where]).toEqual([engine, larger(`${shown} > 16777217`)])
    }
    expect(about('postgresql', 'money', '> 1000').where).toBe('t0."net_amt"::numeric > 1000')
    for (const engine of ['mysql', 'mariadb'] as const) expect(['= 2026', '= 26', '> 1900', '< 2156', '= 2026.5'].map((condition) => about(engine, 'year', condition).where.startsWith('t0.`net_amt` '))).toEqual([true, false, false, false, false])
  })

  test('of four bytes is read as the number that somebody wrote, and not with the digits that come from its bytes', () => {
    expect(about('postgresql', 'real', '> 1').shown).toContain(' then t0."net_amt"::text::numeric end)')
    expect(about('databricks', 'FLOAT', '> 1').shown).toContain(' then cast(cast(t0.`net_amt` as string) as decimal(38, 10)) end)')
    for (const [engine, type] of [['mysql', 'float'], ['mariadb', 'float'], ['sqlserver', 'real'], ['oracle', 'BINARY_FLOAT']] as const) expect([engine, /round\(.*log/.test(about(engine, type, '> 1').shown)]).toEqual([engine, true])
    // eight bytes hold fifteen digits
    for (const [engine, type] of [['mysql', 'double'], ['sqlserver', 'float'], ['oracle', 'BINARY_DOUBLE'], ['databricks', 'DOUBLE']] as const) expect([engine, /round|string/.test(about(engine, type, '> 1').shown)]).toEqual([engine, false])
  })
})

describe('a number that is none', () => {
  const about = (engine: SqlEngine, type: string, query: string) => {
    const found = checkQuestion(query, ASKABLE, { today: TODAY, limit: 5 })
    if (!found.ok) throw new Error(found.problems[0]!.message)
    const table = described('order')
    const own = { ...table, columns: table.columns.map((one) => (one.name === 'net_amt' ? { ...one, kind: 'decimal', type } : one)) } as TableDescription
    return textOf(writeQuestion(QUESTION_SQL[engine], found.question, new Map([['t0', { alias: 't0', fields: ASKABLE.tables.find(({ id }) => id === 'order')!.fields, table: own, clocks: { from: 'UTC', to: 'UTC' }, seen: null }]]), { today: TODAY }))
  }
  const FLOATS = [['postgresql', 'double precision'], ['oracle', 'BINARY_DOUBLE'], ['oracle', 'BINARY_FLOAT'], ['snowflake', 'FLOAT'], ['databricks', 'DOUBLE'], ['bigquery', 'FLOAT64'], ['redshift', 'double precision']] as const

  test('is looked for in each type that can hold one, and in no other', () => {
    for (const [engine, type] of FLOATS) {
      for (const query of ['select sum(net_amount) from order', 'select net_amount from order', 'select order_no from order where net_amount is null', 'select order_no from order where net_amount > 5', 'select order_no from order where not (net_amount < 5)', 'select count(distinct net_amount) from order']) {
        expect([engine, query, about(engine, type, query)]).toEqual([engine, query, expect.stringMatching(/inf/i)])
      }
      // what stands there is this number, and nobody has to look whether it is one
      expect([engine, about(engine, type, 'select order_no from order where net_amount = 5')]).toEqual([engine, expect.not.stringMatching(/inf/i)])
    }
    for (const [engine, type] of [['mysql', 'double'], ['mariadb', 'double'], ['sqlserver', 'float'], ['oracle', 'NUMBER(12,2)'], ['snowflake', 'NUMBER(12,2)'], ['databricks', 'DECIMAL(12,2)'], ['bigquery', 'NUMERIC'], ['redshift', 'numeric(12,2)'], ['postgresql', 'bigint'], ['postgresql', 'money']] as const) {
      expect([engine, type, about(engine, type, 'select sum(net_amount) from order where net_amount > 5')]).toEqual([engine, type, expect.not.stringMatching(/inf|nan/i)])
    }
  })
})

describe('an order that an index of the company has', () => {
  const ofIndex = (text: string, { engine = 'postgresql' as SqlEngine, nullable = true } = {}) => {
    const found = checkQuestion(text, ASKABLE, { today: TODAY, limit: 1000 })
    if (!found.ok) throw new Error(found.problems[0]!.message)
    const made = writeQuestion(QUESTION_SQL[engine], found.question, new Map(found.question.tables.map(({ as, id }): [string, QuestionTable] => {
      const table = described(id)
      const columns = table.columns.map((column) => ({ ...column, nullable }))
      return [as, { alias: as, fields: ASKABLE.tables.find((one) => one.id === id)!.fields, table: { ...table, columns }, clocks: { from: 'UTC', to: 'Europe/Berlin' }, seen: null }]
    })), { today: TODAY, person: { id: 'u-7', email: null } }, { isPlain: false })
    return { early: made.early, end: /\norder by [\s\S]*$/.exec(textOf(made))?.[0].trim() ?? null, where: /\n {2}where ([\s\S]*?)\n\) r/.exec(textOf(made))?.[1] ?? null, text: textOf(made) }
  }
  const NEWEST = 'select order_no, order_day from order order by order_day desc limit 20'

  test('is that of the column itself, and the rows without a value are left out where they would stand in front', () => {
    expect(ofIndex(NEWEST)).toMatchObject({ early: { isWhole: false }, end: 'order by r."in_order" desc\nlimit 21', where: 't0."ord_ts" is not null' })
    expect(ofIndex(NEWEST.replace(' desc', ''))).toMatchObject({ early: { isWhole: true }, end: 'order by r."in_order"\nlimit 21', where: null })
    // the database says that there are no such rows
    expect(ofIndex(NEWEST, { nullable: false })).toMatchObject({ early: { isWhole: true }, where: null })
    for (const [engine, newest, oldest] of [['mysql', null, "t0.`ord_ts` >= date '0001-01-01'"], ['mariadb', null, "t0.`ord_ts` >= date '0001-01-01'"], ['sqlserver', null, 't0.[ord_ts] is not null'], ['oracle', 't0."ord_ts" is not null', 't0."ord_ts" is not null']] as const) {
      expect([engine, ofIndex(NEWEST, { engine }).where, ofIndex(NEWEST.replace(' desc', ''), { engine }).where]).toEqual([engine, newest, oldest])
    }
    // in MySQL a day that is always there can be "0000-00-00"
    expect(ofIndex(NEWEST.replace(' desc', ''), { engine: 'mysql', nullable: false }).early).toEqual({ isWhole: false })
    // a partner that is not there has no day either
    expect(ofIndex('select c.name, o.order_day from customer c left join order o on o.customer = c.customer_no order by o.order_day desc', { nullable: false }).early).toEqual({ isWhole: false })
    // a text can be there and hold nothing but spaces
    expect(ofIndex('select order_no from order order by order_no desc', { nullable: false })).toMatchObject({ early: { isWhole: false }, where: `btrim(t0."ord_no"::text) <> ''` })
  })

  test('is only taken when what the answer shows has the same order, and never in a warehouse without an index', () => {
    const plain = [
      // two orders of one minute stand in the order of their numbers
      'select order_no, order_day from order order by order_day desc, order_no', 'select net_amount * 2 as twice from order order by 1', "select date_trunc('month', order_day) as month from order order by 1", 'select blocked from customer order by blocked',
      'select region, max(order_day) from order group by region', 'select order_no from order', 'select region, sum(net_amount) from order group by region order by 2 desc',
    ]
    for (const text of plain) expect([text, ofIndex(text).early, ofIndex(text).text.includes('in_order')]).toEqual([text, undefined, false])
    // a day and an amount show all that is there, so what stands behind them counts as ever
    expect(ofIndex('select order_no, net_amount from order order by net_amount desc, order_no').end).toBe('order by r."in_order" desc, case when r."order_no" is null then 1 else 0 end, r."order_no"\nlimit 1001')
    for (const engine of ['snowflake', 'bigquery', 'databricks', 'redshift'] as const) expect([engine, ofIndex(NEWEST, { engine }).early]).toEqual([engine, undefined])
    // nobody gets it who does not say that they can ask a second time
    expect(write(NEWEST)).not.toHaveProperty('early')
  })

  test('gives the last day and the smallest amount as its first row', () => {
    const { early, text } = ofIndex("select max(order_day) from order where region = 'AT'")
    expect(early).toEqual({ isWhole: true, isOne: true })
    expect(text).not.toContain('max(')
    expect(text).toEndWith('\n    and t0."ord_ts" is not null\n) r\norder by r."in_order" desc\nlimit 1')
    expect(ofIndex('select min(net_amount) from order', { engine: 'sqlserver' }).end).toBe('order by r.[in_order]\noffset 0 rows fetch next 1 rows only')
    for (const own of ['select min(net_amount), max(net_amount) from order', 'select max(net_amount - 5) from order', "select max(net_amount) filter (where state = 'open') from order"]) expect([own, ofIndex(own).early]).toEqual([own, undefined])
  })
})

describe('what comes back', () => {
  test('is a word for each part of a day', () => {
    const [monday, months] = [1, 12]
    expect([partRead('year', 2027), partRead('quarter', 2027 * 4 + 1), partRead('month', 2027 * months + 11), partRead('day', 0), partRead('day', 46_172), partRead('weekday', monday), partRead('month_of_year', 3)]).toEqual(['2027', '2027-Q2', '2027-12', '1900-01-01', '2026-06-01', '1', '3'])
    // the first week of 1900 has its Monday on the 1st. That of 2026 begins in 2025, and 2026 has 53 of them
    expect([partRead('week', 0), partRead('week', 6574), partRead('week', 6573), partRead('week', 6626), partRead('week', 6627)]).toEqual(['1900-W01', '2026-W01', '2025-W52', '2026-W53', '2027-W01'])
  })

  test('has as many digits as the number needs, and those that the query asks for', () => {
    const cells = (text: string, ...given: Array<string | null>) => write(text).read(given)
    expect(cells('select sum(net_amount), count(*) from order', '4812330.10', '12')).toEqual(['4812330.1', '12'])
    expect(cells('select avg(net_amount) from order', '100', '3')).toEqual(['33.33'])
    expect(cells('select round(avg(net_amount), 0) from order', '101', '2')).toEqual(['51'])
    expect(cells('select orders_on_time from order', '2', '3')).toEqual(['66.6667'])
    // of no row there is no average, and divided by zero is no number
    expect(cells('select avg(net_amount), min(net_amount) from order', '0', '0', null)).toEqual([null, null])
    expect(cells('select max(order_day), blocked from order o join customer c group by c.blocked', '1', '46172')).toEqual(['2026-06-01', 'true'])
    expect(cells("select case when net_amount > 5 then 'more' when net_amount > 2 then 'some' end as size, count(*) from order group by 1", '2', '5')).toEqual([null, '5'])
    expect(cells("select case when net_amount > 5 then 'more' when net_amount > 2 then 'some' end as size, count(*) from order group by 1", '1', '5')).toEqual(['some', '5'])
    expect(cells('select opened from complaint', String(46_172 * 1440 + 125))).toEqual(['2026-06-01 02:05'])
  })

  test('is no percentage of a change from 0 or from a loss: from -100 to 50 was -150 (#2481)', () => {
    const [may, april] = ["sum(net_amount) filter (where state = 'shipped')", "sum(net_amount) filter (where state = 'open')"]
    const change = `100 * (${may} - ${april}) / ${april}`
    const cells = (text: string, ...given: Array<string | null>) => write(text).read(given)
    for (const formula of [change, `100 * ${may} / ${april} - 100`]) {
      // the sums come in the order in which the formula names them
      const from = (now: string, before: string) => cells(`select ${formula} as change from order`, now, before)
      expect([formula, from('120', '100'), from('50', '200')]).toEqual([formula, ['20'], ['-75']])
      expect([formula, from('50', '-100'), from('-200', '-100'), from('-50', '-100'), from('50', '0')]).toEqual([formula, [null], [null], [null], [null]])
    }
    // a share of a loss is a share all the same
    expect(cells(`select 100 * ${may} / ${april} as part from order`, '-20', '-100')).toEqual(['20'])
    // and the database puts in order and chooses by the same
    const sql = textOf(write(`select region, ${change} as change from order group by region having ${change} > 10 order by change desc`))
    for (const part of ['having', 'order by case when']) expect(sql).toContain(`${part} (case when coalesce(sum(r."net_amount_2"), 0) > 0 then `)
  })
})

describe('a part of a question over several sources', () => {
  const part = (text: string, { engine = 'postgresql' as SqlEngine, among = null as Omit<Among, 'engine'> | null } = {}): WrittenQuestion => {
    const found = checkQuestion(text, ASKABLE, { today: TODAY, limit: 1000 })
    if (!found.ok) throw new Error(found.problems[0]!.message)
    const tables = found.question.tables.map(({ as, id }): [string, QuestionTable] => [as, { alias: as, fields: ASKABLE.tables.find((one) => one.id === id)!.fields, table: described(id), clocks: { from: 'UTC', to: 'UTC' }, seen: null }])
    return writeQuestion(QUESTION_SQL[engine], { ...found.question, isPart: true, order: [] }, new Map(tables), { today: TODAY, person: { id: 'u-7', email: null }, ...(among && { among: { ...among, engine } }) })
  }
  const where = (written: WrittenQuestion): string => /\n {2}where ([\s\S]*?)\n\) r/.exec(textOf(written))![1]!
  test('gives each text as it is, also where the database takes two of them as one, and no order that nobody asked for', () => {
    expect(textOf(part('select region, sum(net_amount) from order group by region'))).toBe('select r."region" as "region", (coalesce(sum(r."net_amount"), 0))::text as "sum_net_amount"\nfrom (\n  select t0."ctry_cd" as "region", (case when t0."net_amt" <> \'NaN\' then t0."net_amt"::numeric end) as "net_amount"\n  from "trade"."orders" t0\n) r\ngroup by r."region"\nlimit 1001')
    const apart: Partial<Record<SqlEngine, string>> = {
      mysql: 'utf8mb4_bin', sqlserver: 'Latin1_General_100_BIN2', snowflake: "collate(", databricks: 'UTF8_BINARY', bigquery: 'collate(', redshift: "'cs'",
    }
    for (const engine of SQL_ENGINES) {
      const text = textOf(part('select region, count(*) from order group by region', { engine }))
      expect([engine, text.includes(apart[engine] ?? 'region'), /order by (?!\(select null\))/i.test(text)]).toEqual([engine, true, false])
    }
  })
  test('numbers keep all of their digits', () => {
    const cell = '12345678901234567890123456.123456789012'
    const { read } = part('select order_no, net_amount from order')
    expect(read(['7', cell])[1]).toBe(cell)
    expect(part('select sum(net_amount) from order').read([cell])).toEqual([cell])
  })
  test('is asked only for the keys that another source gave: as they are, or as the common key', () => {
    const plain = part('select order_no from order', { among: { columns: ['t0.region'], rule: null, keys: ['DE', "A'T"] } })
    expect([where(plain), plain.values]).toEqual(['t0."ctry_cd" in ({0}, {1})', ['DE', "A'T"]])
    const common = part('select order_no from order', { among: { columns: ['t0.region'], rule: { strip: 'C-' }, keys: ['1'] } })
    expect(where(common)).toContain('in ({')
    expect(common.values).toContain('1')
    expect(() => part('select order_no from order', { among: { columns: ['t0.region', 't0.state'], rule: null, keys: ['1'] } })).toThrow('only with a rule')
    // none: nobody would ask, and if somebody does, no row comes
    expect(where(part('select order_no from order', { among: { columns: ['t0.region'], rule: null, keys: [] } }))).toBe('1 = 0')
  })
  test('whoever reads the query sees the column and how many keys there were, and none of them', () => {
    for (const engine of SQL_ENGINES) {
      for (const [columns, rule] of [[['t0.region'], null], [['t0.region', 't0.state'], { strip: 'C-', join: '-' }]] as const) {
        const { shown, values, parts } = part("select order_no from order where region <> 'AT'", { engine, among: { columns: [...columns], rule: rule as never, keys: ["A'T-1", 'Secret GmbH', '4711'] } })
        const text = shown!.parts.map((one) => (typeof one === 'string' ? one : `{${one}}`)).join('')
        expect([engine, text]).toEqual([engine, expect.stringMatching(/\/\* 3 keys \*\//)])
        expect([engine, JSON.stringify(shown).match(/Secret|4711|A'T/)]).toEqual([engine, null])
        // what the question itself says is still there, at its own places
        expect([engine, shown!.parts.filter((one) => typeof one === 'number')]).toEqual([engine, shown!.values.map((_, at) => at)])
        expect([engine, shown!.values.includes('AT'), values.length > shown!.values.length, parts.length >= shown!.parts.length]).toEqual([engine, true, true, true])
      }
    }
    expect(part('select order_no from order').shown).toBeUndefined()
  })
  test('where two texts are one for a database, its index finds them and a second look keeps the right ones', () => {
    for (const engine of ['mysql', 'sqlserver'] as const) {
      const written = part('select order_no from order', { engine, among: { columns: ['t0.region'], rule: null, keys: ['DE'] } })
      expect([engine, written.values.filter((value) => value.includes('DE')).length, where(written).includes(engine === 'mysql' ? 'utf8mb4_bin' : 'BIN2')]).toEqual([engine, 2, true])
    }
  })
  test('rows of another table that only choose stand in EXISTS, each with what the person may see of them, in every database', () => {
    const across = { ...ASKABLE, isAcross: true as const }
    const made = (text: string, engine: SqlEngine = 'postgresql', seen: string | null = null): WrittenQuestion => {
      const found = checkQuestion(text, across, { today: TODAY, limit: 1000 })
      if (!found.ok) throw new Error(found.problems[0]!.message)
      const roles = seen === null ? null : rowsFor({ ...FIGURES.objects.customer!, questions: { ...FIGURES.objects.customer!.questions!, rows: [{ who: 'role:one', where: seen }] } }, ['one'])
      const tables = everyTableOf(found.question).map(({ as, id }): [string, QuestionTable] => [as, { alias: as, fields: ASKABLE.tables.find((one) => one.id === id)!.fields, table: described(id), clocks: { from: 'UTC', to: 'UTC' }, seen: id === 'customer' && roles ? roles.where : null }])
      return writeQuestion(QUESTION_SQL[engine], found.question, new Map(tables), { today: TODAY, person: { id: 'u-7', email: null } })
    }
    const sql = "select o.region, count(*) from order o where o.net_amount > 5 and exists (select 1 from customer c where c.customer_no = o.customer and c.name = 'a''; --') group by 1"
    const written = made(sql, 'postgresql', 'name != "x"')
    expect(where(written)).toBe('(t0."net_amt" > 5 and t0."net_amt" <> \'NaN\')\n    and exists (select 1 from "trade"."customers" t1 where t1."cust_id" = t0."cust_id" and (t1."name1" is null or not (t1."name1" = {0})) and t1."name1" = {1})')
    expect(written.values).toEqual(['x', "a'; --"])
    for (const engine of SQL_ENGINES) expect([engine, textOf(made(sql, engine)).split('exists (select 1 from ').length]).toEqual([engine, 2])
    expect(textOf(made(sql.replace('and exists', 'and not exists')))).toContain('and not exists (select 1 from ')
    // some systems count the places of the values from the left, and the rights of the first table stand before all others
    for (const engine of SQL_ENGINES) {
      const places = made(sql.replace('o.net_amount > 5', "o.region = 'DE'"), engine).parts.filter((part) => typeof part === 'number')
      expect([engine, places]).toEqual([engine, places.map((_, at) => at)])
    }
  })
  test('a key is a number, a day or a text, and never a piece of SQL', () => {
    const among = (column: string, ...keys: string[]) => part('select order_no from order', { among: { columns: [`t0.${column}`], rule: null, keys } })
    expect(where(among('net_amount', '7', '-1.50'))).toBe('t0."net_amt" in (7, (-1.50))')
    expect(where(among('region', "'); drop schema trade; --"))).toBe('t0."ctry_cd" in ({0})')
    for (const evil of ['1); select 1 --', '1 or 1=1', '', 'NaN', '0x10']) expect(() => among('net_amount', evil)).toThrow()
    for (const evil of ["2026-01-01' or '1'='1", 'today', '2026-13-01']) expect(() => among('order_day', evil)).toThrow()
  })
})
