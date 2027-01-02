/** Reads what a SQL Server database says about itself, from version 2016 on. The same answers as `postgres.ts`, from other catalogues. */
import { SqlFailed, asNumber, asText, orNothing, orNull, withoutBroken, type SqlConnection, type WhyOf } from './connection.ts'
import { digitsOf, placeOf, tableKey, type AccountReport, type ColumnDescription, type ColumnKind, type DatabaseReader, type Found, type HiddenIn, type KeyAnswer, type KeyQuestion, type LinkQuestion, type Matches, type NotRead, type RowCount, type SearchAnswer, type SearchQuestion, type TableDescription, type TableListing, type TableName } from './describe.ts'
import { LARGE, ROWS, SEARCHED, VALUES } from './limits.ts'
import { MASK_ROWS, withMasks } from './masks.ts'
import { countRates } from './rates.ts'
import { countTree } from './trees.ts'
import { countDays } from './written-days.ts'

const KINDS: Record<string, ColumnKind> = {
  char: 'text', varchar: 'text', nchar: 'text', nvarchar: 'text', text: 'text', ntext: 'text', sysname: 'text', xml: 'text',
  tinyint: 'integer', smallint: 'integer', int: 'integer', bigint: 'integer', decimal: 'decimal', numeric: 'decimal', money: 'decimal', smallmoney: 'decimal', float: 'decimal', real: 'decimal',
  bit: 'boolean', date: 'date', datetime: 'moment', datetime2: 'moment', smalldatetime: 'moment', datetimeoffset: 'moment', time: 'time', uniqueidentifier: 'uuid', json: 'json',
  binary: 'binary', varbinary: 'binary', image: 'binary', timestamp: 'binary', rowversion: 'binary',
}
/** These cannot be compared or put into groups as they are. */
const LONG_TEXTS = new Set(['text', 'ntext', 'xml'])

/** A name as it is written in a query. */
export const quoted = (name: string): string => `[${name.replaceAll(']', ']]')}]`
export const tableName = (name: TableName): string => `${quoted(name.schema)}.${quoted(name.name)}`
const table = tableName
/**
 * Whether something stands in a column. Many systems never write `null`: what nobody has filled in is a text without a letter there, and that
 * is no value that has to be on another side, and no key. Spaces at the end count for nothing here. A number is not compared with a text,
 * because 0 is the same as a blank one then.
 */
const hasValue = (column: string, kind: ColumnKind | undefined): string => (kind === 'text' ? `${column} <> ''` : `${column} is not null`)
export const valueOrNull = (column: string, kind: ColumnKind | undefined): string => (kind === 'text' ? `case when ${hasValue(column, kind)} then ${column} end` : column)

/** The code of a query that took longer than its time. The driver ends it at the server, and SQL Server has no number for it. */
export const SQLSERVER_TIMEOUT = 'timeout'
/** What a row, a view or another server under it can answer with: a division by zero, a text that is no number, a view whose tables changed. */
const BY_A_ROW = new Set(['220', '232', '241', '242', '244', '245', '248', '295', '512', '530', '3930', '4413', '4502', '8114', '8115', '8134', '8152', '9100'])
export const whyOf: WhyOf = ({ code }) => {
  if (['229', '230', '300', '916'].includes(code)) return 'no_right'
  // 1222: somebody else holds the rows. 601: they moved while they were read
  if ([SQLSERVER_TIMEOUT, '1222', '601'].includes(code)) return 'too_slow'
  if (['207', '208', '5313'].includes(code)) return 'gone'
  return BY_A_ROW.has(code) || /^7[34]\d\d$/.test(code) ? 'failed' : null
}
/** 701, 8645, 1105, 9002: no memory or no place, which says nothing about a view. */
const IN_TROUBLE = new Set(['701', '802', '1105', '1205', '8645', '8651', '9002'])
/** Without the words of the database, because those can quote a value. */
const brokenView = (error: SqlFailed): string | null => {
  const { code } = error
  if (['no_right', 'too_slow'].includes(whyOf(error)!) || IN_TROUBLE.has(code)) return null
  const what = code === '8134' ? 'it divides by zero' : ['207', '208', '4413', '4502', '5313'].includes(code) ? 'something that it uses is not there' : /^7[34]\d\d$/.test(code) ? 'the server behind it does not give it' : BY_A_ROW.has(code) ? 'a value in it does not fit' : 'it fails'
  return `The database cannot read it: ${what} (${code}).`
}

/** Two texts with different orders of letters. */
const differentOrders = (error: unknown): boolean => error instanceof SqlFailed && ['468', '457'].includes(error.code)

/** A value that says by itself where it belongs (`TELLING`). */
const telling = (value: string): string => `(len(cast(${value} as nvarchar(4000))) > 3 and cast(${value} as nvarchar(4000)) like '%[0-9]%' and cast(${value} as nvarchar(4000)) like '%[A-Za-z]%' or cast(${value} as nvarchar(4000)) like '%_@_%')`

/** Tables of the database itself are not shown, and neither are those that it fills with the old rows of another one. */
const TABLES = `
  from sys.objects o join sys.schemas s on s.schema_id = o.schema_id left join sys.tables t on t.object_id = o.object_id
  where o.type in ('U', 'V') and o.is_ms_shipped = 0 and isnull(t.temporal_type, 0) <> 1`
const FULL_NAME = `(quotename(s.name) + '.' + quotename(o.name))`
/** The same as `isAnyCaseInMysql`, for a collation such as `Latin1_General_100_CI_AS_SC`. CP1254 is the Turkish one: there the capital of "i" is another letter. */
export const isAnyCaseOnSqlServer = (order: string): boolean => /^(?!.*_CP1254_)(?:SQL_)?(?:Latin1_General|French|German_PhoneBook|Modern_Spanish|Finnish_Swedish|Polish|Cyrillic_General)_(?:\w+_)?CI_A[SI](?:_|$)/i.test(order)

const READABLE = `cast(case when has_perms_by_name(${FULL_NAME}, 'OBJECT', 'SELECT') = 1 then 1 when exists (select 1 from sys.columns c where c.object_id = o.object_id and has_perms_by_name(${FULL_NAME}, 'OBJECT', 'SELECT', c.name, 'COLUMN') = 1) then 1 else 0 end as int)`
const WRITABLE = `(has_perms_by_name(${FULL_NAME}, 'OBJECT', 'INSERT') = 1 or has_perms_by_name(${FULL_NAME}, 'OBJECT', 'UPDATE') = 1 or has_perms_by_name(${FULL_NAME}, 'OBJECT', 'DELETE') = 1)`
/** Whether the account sees what a mask hides. Before 2022 there was only one such right, for the whole database, and the server answers NULL for the two others. */
const UNMASKED = `1 in (isnull(has_perms_by_name(${FULL_NAME}, 'OBJECT', 'UNMASK', c.name, 'COLUMN'), 0), isnull(has_perms_by_name(${FULL_NAME}, 'OBJECT', 'UNMASK'), 0), isnull(has_perms_by_name(db_name(), 'DATABASE', 'UNMASK'), 0))`
/**
 * Whether a table has rules for its rows. An ordinary account does not see them in the catalogue. But a server of 2022 or later keeps the statistics of such a table from everybody who is not its owner, and
 * gives those of every other one to whoever may read its columns. An older one gives them all (`TELLS_NOTHING`).
 */
const ROW_RULES = `(exists (select 1 from sys.security_predicates p join sys.security_policies y on y.object_id = p.object_id where p.target_object_id = o.object_id and p.predicate_type = 0 and y.is_enabled = 1)
  or exists (select 1 from (
    select top (1) a.stats_id from sys.stats a where a.object_id = o.object_id and exists (select 1 from sys.stats_columns k where k.object_id = a.object_id and k.stats_id = a.stats_id)
      and not exists (select 1 from sys.stats_columns k where k.object_id = a.object_id and k.stats_id = a.stats_id and isnull(has_perms_by_name(${FULL_NAME}, 'OBJECT', 'SELECT', col_name(k.object_id, k.column_id), 'COLUMN'), 0) = 0)
    order by a.stats_id) t where not exists (select 1 from sys.dm_db_stats_properties(o.object_id, t.stats_id))))`
/** A table with fewer rows is counted, to see whether its rules hide any of them from this account. */
const COUNTED = 100_000
/** The tables of one question are so few, and the question reads them all the same. Its answer is kept for some minutes. */
const FEW = { tables: 10, rows: 2_000_000 } as const
const ROWS_BELIEVED = `(select sum(p.rows) from sys.partitions p where p.object_id = o.object_id and p.index_id in (0, 1))`
/**
 * 2016, 2017 and 2019 tell an ordinary account nothing of a rule for rows. But they say how many rows the table has, and whoever counts fewer gets only some of them. A table that is kept by its columns
 * counts deleted rows along, so it is left out. The databases of Azure call themselves version 12 and are counted too.
 */
const TELLS_NOTHING = `(cast(parsename(cast(serverproperty('ProductVersion') as nvarchar(128)), 4) as int) < 16 and exists (select 1 from sys.indexes i where i.object_id = o.object_id and i.index_id in (0, 1) and i.type in (0, 1)))`
const commentOf = (column: string): string => `(select top (1) cast(e.value as nvarchar(4000)) from sys.extended_properties e where e.class = 1 and e.major_id = o.object_id and e.minor_id = ${column} and e.name = 'MS_Description')`

interface Known {
  rows: number | null
  view: boolean
  types: Map<string, string>
}

export function sqlServerReader(connection: SqlConnection, name: string): DatabaseReader {
  /** What a question about values has to know about its tables: how many rows, and the types of the columns. */
  const known = new Map<string, Known>()
  const rowCount = (rows: unknown, view: boolean): RowCount => (view || rows === null || rows === undefined ? { count: null, how: 'unknown' } : { count: asNumber(rows), how: 'statistics' })

  async function about(one: TableName): Promise<Known> {
    const before = known.get(tableKey(one))
    if (before) return before
    await describe([one])
    return known.get(tableKey(one)) ?? { rows: null, view: true, types: new Map() }
  }
  /** Pages by chance, the same ones each time. A view has none: the limit of time holds. */
  const sample = ({ rows, view }: Known): string => (rows === null || view || rows <= LARGE ? '' : ` tablesample system (${Math.max(0.000_001, (100 * ROWS) / rows).toFixed(6)} percent) repeatable (1)`)
  const value = (alias: string, column: string, type: string | undefined): string => (type !== undefined && LONG_TEXTS.has(type) ? `cast(cast(${alias}.${quoted(column)} as nvarchar(max)) as nvarchar(4000))` : `${alias}.${quoted(column)}`)
  const isThere = (column: string, type: string | undefined): string => hasValue(value('f', column, type), KINDS[type ?? ''])

  /**
   * One of a table equal to `s.<as>`. SQL Server turns a text into a number by itself, and fails at the first one that is none, so columns of
   * different sorts are compared as texts. `plain` is for two texts whose orders of letters are different.
   */
  function equal(to: { column: string; type: string | undefined }, from: { as: string; type: string | undefined }, plain: boolean): string {
    const sort = (type: string | undefined) => { const kind = KINDS[type ?? '']; return kind === 'integer' || kind === 'decimal' ? 'number' : kind }
    const target = value('t', to.column, to.type)
    if (sort(to.type) === sort(from.type)) return sort(to.type) === 'text' && plain ? `${target} collate database_default = s.${from.as} collate database_default` : `${target} = s.${from.as}`
    return `upper(cast(${target} as nvarchar(4000))) collate database_default = upper(cast(s.${from.as} as nvarchar(4000))) collate database_default`
  }
  async function inAnyOrder<T>(work: (plain: boolean) => Promise<T>): Promise<T> {
    try {
      return await work(false)
    } catch (error) {
      if (!differentOrders(error)) throw error
      return await work(true)
    }
  }

  async function describe(wanted: readonly TableName[]): Promise<{ tables: TableDescription[]; notRead: NotRead[] }> {
    if (wanted.length === 0) return { tables: [], notRead: [] }
    const chosen = wanted.flatMap((one) => [one.schema, one.name])
    const WANTED = `from sys.objects o join sys.schemas s on s.schema_id = o.schema_id where o.type in ('U', 'V', 'SN') and (${wanted.map((_, index) => `(s.name = @p${index * 2 + 1} and o.name = @p${index * 2 + 2})`).join(' or ')})`
    const heads = await connection.query(`select o.object_id as id, s.name as [schema], o.name as name, o.type as kind, ${ROWS_BELIEVED} as rows, ${READABLE} as readable, ${commentOf('0')} as comment ${WANTED}`, chosen)
    const ids = `(select o.object_id ${WANTED})`
    // A type that somebody made of another one ("create type dbo.Name from nvarchar(50)") is only shown to an account with a right on it, which
    // reads need not have: so it counts for nothing, and the type behind it is told
    const columns = await connection.query(
      `select o.object_id as id, c.name, isnull(type_name(c.system_type_id), y.name) as base, y.is_assembly_type as made, c.max_length, c.precision, c.scale, c.collation_name as letter_order, c.is_nullable as nullable, c.is_identity as counted, case when c.is_masked = 1 and not ${UNMASKED} then 1 else 0 end as masked, d.definition as filled, ${commentOf('c.column_id')} as comment
      from sys.columns c join sys.objects o on o.object_id = c.object_id join sys.schemas s on s.schema_id = o.schema_id left join sys.types y on y.user_type_id = c.user_type_id left join sys.default_constraints d on d.object_id = c.default_object_id
      where c.object_id in ${ids} order by c.object_id, c.column_id`,
      chosen,
    )
    // Another name for a table (a synonym) has no columns in the catalogue. The server says what comes out of it, also from another database
    for (const head of heads.filter(({ kind }) => String(kind).trim() === 'SN')) {
      const given = await connection.query(
        `select name, type_name(system_type_id) as base, max_length, precision, scale, collation_name as letter_order, is_nullable as nullable, is_identity_column as counted from sys.dm_exec_describe_first_result_set(@p1, null, 0) where error_number is null order by column_ordinal`,
        [`select * from ${tableName({ schema: String(head.schema), name: String(head.name) })}`],
      )
      columns.push(...given.map((row) => ({ ...row, id: head.id })))
    }
    const keys = await connection.query(
      `select i.object_id as id, i.index_id as number, i.is_primary_key as is_primary, col_name(k.object_id, k.column_id) as name from sys.indexes i join sys.index_columns k on k.object_id = i.object_id and k.index_id = i.index_id and k.key_ordinal > 0
      where i.is_unique = 1 and i.is_disabled = 0 and i.has_filter = 0 and i.object_id in ${ids} order by i.object_id, i.is_primary_key desc, i.name, k.key_ordinal`,
      chosen,
    )
    const links = await connection.query(
      `select f.parent_object_id as id, f.name, object_schema_name(f.referenced_object_id) as to_schema, object_name(f.referenced_object_id) as to_name, col_name(k.parent_object_id, k.parent_column_id) as from_column, col_name(k.referenced_object_id, k.referenced_column_id) as to_column
      from sys.foreign_keys f join sys.foreign_key_columns k on k.constraint_object_id = f.object_id where f.is_disabled = 0 and f.parent_object_id in ${ids} order by f.parent_object_id, f.name, k.constraint_column_id`,
      chosen,
    )
    // One that is not trusted was made, or switched on again, without a look at the rows that were there
    const checks = await connection.query(`select k.parent_object_id as id, k.definition as text from sys.check_constraints k where k.is_disabled = 0 and k.is_not_trusted = 0 and k.parent_object_id in ${ids}`, chosen)

    const tables = heads.map((head): TableDescription => {
      const own = <T extends Record<string, unknown>>(rows: readonly T[]): T[] => rows.filter((row) => row.id === head.id)
      const one = { schema: String(head.schema), name: String(head.name) }
      const view = String(head.kind).trim() !== 'U'
      const choices = new Map(own(checks).flatMap((row) => { const found = choicesInSqlServerCheck(String(row.text)); return found ? [[found.column, found.values] as const] : [] }))
      const comment = asText(head.comment)
      known.set(tableKey(one), { rows: head.rows === null ? null : asNumber(head.rows), view, types: new Map(own(columns).map((row) => [String(row.name), String(row.base)])) })
      const keysOf = [...Map.groupBy(own(keys), (row) => row.number).values()].map((rows) => ({ primary: rows[0]!.is_primary === true, columns: rows.map((row) => String(row.name)) }))
      return {
        ...one,
        kind: view ? 'view' : 'table',
        ...(comment ? { comment } : {}),
        rows: rowCount(head.rows, view),
        readable: head.readable === 1,
        columns: own(columns).map((row) => columnFrom(row, choices.get(String(row.name)))),
        primaryKey: keysOf.find((key) => key.primary)?.columns ?? null,
        uniqueKeys: keysOf.filter((key) => !key.primary).map((key) => key.columns),
        // The name of a table that the account may not see is null
        foreignKeys: [...Map.groupBy(own(links).filter((row) => row.to_name !== null), (row) => row.name).values()].map((rows) => ({ name: String(rows[0]!.name), columns: rows.map((row) => String(row.from_column)), to: { schema: String(rows[0]!.to_schema), name: String(rows[0]!.to_name) }, toColumns: rows.map((row) => String(row.to_column)) })),
      }
    })
    const there = new Set(tables.map(tableKey))
    return { tables, notRead: wanted.filter((one) => !there.has(tableKey(one))).map((one) => ({ table: { schema: one.schema, name: one.name }, why: 'gone', message: `There is no table "${placeOf(one)}" any more, or the account may not see it.` })) }
  }

  /** From which columns those of a view or of another name come, without running it. What is worked out there comes from none (`from: null`). */
  const behindView = async (one: TableName): Promise<{ column: string; from: (TableName & { column: string }) | null }[]> => (await orNothing(() => connection.query(
    `select name as [column], source_schema as [schema], source_table as [table], source_column as [from] from sys.dm_exec_describe_first_result_set(@p1, null, 1) where error_number is null and is_hidden = 0 and isnull(source_database, db_name()) = db_name()`,
    [`select * from ${table(one)}`],
  ))).map((row) => ({ column: String(row.column), from: row.table === null ? null : { schema: String(row.schema), name: String(row.table), column: String(row.from) } }))
  const tablesOf = (columns: Awaited<ReturnType<typeof behindView>>): TableName[] => columns.flatMap(({ from }) => from ?? [])

  /** Whether the account counts fewer rows than the table has. Others can write into it meanwhile, so it is asked before and after, and what they have not finished is counted on both sides. */
  const showsFewer = async (one: TableName): Promise<boolean> => {
    const has = `(select sum(p.rows) from sys.partitions p where p.object_id = object_id(@p1) and p.index_id in (0, 1))`
    const [found] = await orNothing(() => connection.query(
      `declare @before bigint = ${has}, @seen bigint; select @seen = count_big(*) from ${table(one)} with (nolock); select @before as before, @seen as seen, ${has} as after`, [table(one)]))
    return found !== undefined && asNumber(found.seen) < Math.min(asNumber(found.before), asNumber(found.after))
  }
  /** Those of them with rules that can hide rows from this account, also in a table behind a view. */
  async function hidingRows(tables: ReadonlyArray<TableName & Pick<TableDescription, 'kind'>>, behindOf = async (one: TableName) => tablesOf(await behindView(one))): Promise<ReadonlySet<string>> {
    const from = new Map<string, TableName[]>()
    for (const one of tables) from.set(tableKey(one), one.kind === 'table' ? [one] : await behindOf(one))
    const all = [...new Map([...from.values()].flat().map((one) => [tableKey(one), one])).values()]
    const ruled = new Set<string>()
    for (let at = 0; at < all.length; at += 500) {
      const some = all.slice(at, at + 500)
      const rows = await orNothing(() => connection.query(
        `select * from (select s.name as [schema], o.name as name, ${ROWS_BELIEVED} as rows, case when ${ROW_RULES} then 1 else 0 end as ruled, case when ${TELLS_NOTHING} then 1 else 0 end as unsaid
        from sys.objects o join sys.schemas s on s.schema_id = o.schema_id
        where o.type = 'U' and (${some.map((_, index) => `(s.name = @p${index * 2 + 1} and o.name = @p${index * 2 + 2})`).join(' or ')})) r where r.ruled = 1 or (r.unsaid = 1 and r.rows between 1 and ${all.length <= FEW.tables ? FEW.rows : COUNTED})`,
        some.flatMap((one) => [one.schema, one.name]),
      ))
      for (const row of rows) {
        const one = { schema: String(row.schema), name: String(row.name) }
        if (row.ruled !== 1) {
          if (await showsFewer(one)) ruled.add(tableKey(one))
          continue
        }
        // a rule that lets this account see everything hides nothing from it
        const [counted] = asNumber(row.rows) > COUNTED ? [] : await orNothing(() => connection.query(`select count_big(*) as rows from ${table(one)}`, []))
        if (!counted || asNumber(counted.rows) !== asNumber(row.rows)) ruled.add(tableKey(one))
      }
    }
    return new Set([...from].filter(([, behind]) => behind.some((one) => ruled.has(tableKey(one)))).map(([key]) => key))
  }

  return {
    engine: 'sqlserver',
    name,
    async hides(wanted) {
      if (wanted.length === 0) return []
      const placed = (tables: readonly TableName[]): [where: string, values: string[]] => [tables.map((_, index) => `(s.name = @p${index * 2 + 1} and o.name = @p${index * 2 + 2})`).join(' or '), tables.flatMap((one) => [one.schema, one.name])]
      const [where, values] = placed(wanted)
      const kinds = new Map((await connection.query(`select s.name as [schema], o.name as name, o.type as kind from sys.objects o join sys.schemas s on s.schema_id = o.schema_id where o.type in ('U', 'V', 'SN') and (${where})`, values))
        .map((row) => [tableKey({ schema: String(row.schema), name: String(row.name) }), String(row.kind).trim()]))
      const there = wanted.flatMap((one) => { const kind = kinds.get(tableKey(one)); return kind === undefined ? [] : [{ ...one, kind: kind === 'U' ? 'table' as const : 'view' as const }] })
      const behind = new Map<string, Awaited<ReturnType<typeof behindView>>>()
      for (const one of there) if (one.kind === 'view') behind.set(tableKey(one), await behindView(one))
      const ruled = await hidingRows(there, async (one) => tablesOf(behind.get(tableKey(one)) ?? []))

      const tables = [...new Map([...there.filter(({ kind }) => kind === 'table'), ...[...behind.values()].flatMap(tablesOf)].map(({ schema, name: one }) => [tableKey({ schema, name: one }), { schema, name: one }])).values()]
      const masked: { table: string; name: string; isText: boolean }[] = []
      for (let at = 0; at < tables.length; at += 500) {
        const [these, names] = placed(tables.slice(at, at + 500))
        const rows = await connection.query(
          `select * from (select s.name as [schema], o.name as [table], c.name, isnull(type_name(c.system_type_id), y.name) as base, case when c.is_masked = 1 and not ${UNMASKED} then 1 else 0 end as masked
          from sys.columns c join sys.objects o on o.object_id = c.object_id join sys.schemas s on s.schema_id = o.schema_id left join sys.types y on y.user_type_id = c.user_type_id where o.type = 'U' and c.is_masked = 1 and (${these})) m where m.masked = 1`, names)
        for (const row of rows) masked.push({ table: tableKey({ schema: String(row.schema), name: String(row.table) }), name: String(row.name), isText: KINDS[String(row.base)] === 'text' })
      }
      return wanted.map((one) => {
        const someRows = ruled.has(tableKey(one))
        const columns = behind.get(tableKey(one))
        if (columns === undefined) return { someRows, masked: masked.filter(({ table: of }) => of === tableKey(one)).map(({ name: column, isText }) => ({ name: column, isText, masked: 'shown' as const })) }
        // what a view works out can be made of a hidden value of its tables, and only running it would tell
        const canBe = tablesOf(columns).some((from) => masked.some(({ table: of }) => of === tableKey(from)))
        return { someRows, masked: columns.flatMap(({ column, from }): HiddenIn['masked'] => {
          if (from === null) return canBe ? [{ name: column, isText: false, masked: 'maybe' }] : []
          const found = masked.find(({ table: of, name: as }) => of === tableKey(from) && as === from.column)
          return found ? [{ name: column, isText: found.isText, masked: 'shown' }] : []
        }) }
      })
    },
    async describe(wanted) {
      // Into a table of its own, so that every column is needed
      const { tables: readable, notRead } = await withoutBroken(await describe(wanted), (one) => one.kind === 'view', (one) => connection.query(`select top (1) * into #row from ${table(one)}; select 1 as done`, []), brokenView)
      const hides = await hidingRows(readable.filter((one) => one.readable))
      const tables: TableDescription[] = []
      for (const one of readable) {
        const { types } = known.get(tableKey(one))!
        const isPlain = (base: string | undefined): boolean => base !== undefined && !LONG_TEXTS.has(base)
        // the catalogue says it of a table alone. What lies behind a view the account does not even have to see
        const seen = one.kind === 'view' && one.readable ? await withMasks(connection, one, { quoted, value: (column) => (isPlain(types.get(column.name)) ? quoted(column.name) : null), rows: (columns) => `select top (${MASK_ROWS}) ${columns} from ${table(one)}` }) : one
        // A table has columns. What another name (a synonym) leads to and the account may not read tells none
        tables.push({ ...seen, ...(hides.has(tableKey(one)) ? { someRowsOnly: true as const } : {}), ...(one.columns.length > 0 ? {} : { readable: false }) })
      }
      return { tables, notRead }
    },

    async account(): Promise<AccountReport> {
      const [row] = await connection.query(
        `select suser_sname() as name, is_srvrolemember('sysadmin') as super, is_rolemember('db_owner') as owner,
          has_perms_by_name(null, null, 'ALTER ANY LOGIN') as logins, has_perms_by_name(null, null, 'CREATE ANY DATABASE') as databases, has_perms_by_name(null, null, 'ALTER SERVER STATE') as server,
          has_perms_by_name(db_name(), 'DATABASE', 'CREATE TABLE') as tables, has_perms_by_name(db_name(), 'DATABASE', 'ALTER ANY USER') as users,
          (select count(*) ${TABLES} and o.type = 'U' and ${WRITABLE}) as writable, (select min(s.name + '.' + o.name) ${TABLES} and o.type = 'U' and ${WRITABLE}) as example,
          (select count(*) from sys.objects o join sys.schemas s on s.schema_id = o.schema_id where o.type in ('P', 'PC') and o.is_ms_shipped = 0 and has_perms_by_name(${FULL_NAME}, 'OBJECT', 'EXECUTE') = 1) as procedures`,
        [],
      )
      if (!row) return { name: '', tooMuch: ['The database did not say what this account may do.'] }
      const tooMuch: string[] = []
      if (row.super === 1) tooMuch.push('The account is an administrator of the server (sysadmin): it may read, change and delete everything, also in other databases.')
      else if (row.owner === 1) tooMuch.push('The account owns this database (db_owner): it may read, change and delete everything in it.')
      else {
        if (asNumber(row.writable) > 0) tooMuch.push(`The account may change the rows of ${asNumber(row.writable)} ${asNumber(row.writable) === 1 ? 'table' : 'tables'}, such as ${String(row.example)}.`)
        if (asNumber(row.procedures) > 0) tooMuch.push(`The account may run ${asNumber(row.procedures)} ${asNumber(row.procedures) === 1 ? 'procedure' : 'procedures'}, which can change something.`)
        if (row.tables === 1) tooMuch.push('The account may make new tables in this database.')
        if (row.users === 1) tooMuch.push('The account may change who else may use this database.')
      }
      if (row.super !== 1) {
        if (row.logins === 1) tooMuch.push('The account may make other accounts of the server and give them rights.')
        if (row.databases === 1) tooMuch.push('The account may make new databases.')
        if (row.server === 1) tooMuch.push('The account may stop the work of others on this server.')
      }
      return { name: String(row.name), tooMuch }
    },

    async find(names) {
      const found: (Found | null)[] = names.map((parts) => (parts.length > 3 ? null : 'elsewhere'))
      const local = names.flatMap((parts, at) => (parts.length > 3 ? [] : [{ at, database: parts.at(-3) ?? null, written: parts.slice(-2).map(quoted).join('.') }]))
      // the server takes 2,100 values at once
      for (let from = 0; from < local.length; from += 500) {
        const some = local.slice(from, from + 500)
        const rows = await connection.query(
          `select w.at, s.name as [schema], o.name, o.type as kind, case when o.type = 'SN' then 1 else ${READABLE} end as readable, object_id(w.written) as id
          from (values ${some.map((_, index) => `(${index}, nullif(@p${index * 2 + 1}, ''), @p${index * 2 + 2})`).join(', ')}) w(at, [database], written)
          left join sys.objects o on o.object_id = object_id(w.written) left join sys.schemas s on s.schema_id = o.schema_id where w.[database] is null or w.[database] = db_name()`,
          some.flatMap(({ database, written }) => [database ?? '', written]),
        )
        for (const row of rows) {
          // What has a number and is no object of this database belongs to the database itself
          const isOurs = row.schema !== null
          found[some[asNumber(row.at)]!.at] = isOurs && ['U', 'V', 'SN'].includes(String(row.kind).trim()) ? { schema: String(row.schema), name: String(row.name), readable: row.readable === 1 } : isOurs || row.id === null ? null : 'elsewhere'
        }
      }
      return found
    },

    async list(): Promise<TableListing[]> {
      const rows = await connection.query(`select s.name as [schema], o.name as name, o.type as kind, ${ROWS_BELIEVED} as rows, ${READABLE} as readable, ${commentOf('0')} as comment, (select count(*) from sys.columns c where c.object_id = o.object_id) as columns ${TABLES}`, [])
      return rows
        .map((row): TableListing => {
          const view = String(row.kind).trim() === 'V'
          const comment = asText(row.comment)
          return { schema: String(row.schema), name: String(row.name), kind: view ? 'view' : 'table', columns: asNumber(row.columns), rows: rowCount(row.rows, view), readable: row.readable === 1, ...(comment ? { comment } : {}) }
        })
        .sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : 1))
    },

    async matches({ from, to, when }: LinkQuestion): Promise<Matches | null> {
      return await orNull(async () => {
        const [left, right] = [await about(from), await about(to)]
        const columns = from.columns.map((column, index) => ({ from: value('f', column, left.types.get(column)), type: left.types.get(column), to: { column: to.columns[index]!, type: right.types.get(to.columns[index]!) }, as: `v${index}` }))
        const filled = from.columns.map((column) => isThere(column, left.types.get(column))).join(' and ') + (when ? ` and cast(f.${quoted(when.column)} as nvarchar(4000)) = @p1` : '')
        const run = async (sampled: string): Promise<Matches> =>
          await inAnyOrder(async (plain) => {
            const [row] = await connection.query(
              `select top (${ROWS + 1}) ${columns.map((one) => `${one.from} as ${one.as}`).join(', ')} into #part from ${table(from)} as f${sampled} where ${filled};
              select distinct top (${VALUES + 1}) * into #picked from #part;
              select (select count(*) from #part) as looked, (select count(*) from #picked) as [values], (select count(*) from #picked s where exists (select 1 from ${table(to)} as t where ${columns.map((one) => equal(one.to, one, plain)).join(' and ')})) as found, (select count(*) from #picked s where ${columns.map((one) => telling(`s.${one.as}`)).join(' or ')}) as telling`,
              when ? [when.equals] : [],
            )
            const [looked, count, found] = [asNumber(row!.looked), asNumber(row!.values), asNumber(row!.found)]
            return { values: count, found, all: sampled === '' && looked <= ROWS && count <= VALUES, telling: asNumber(row!.telling) }
          })
        const sampled = sample(left)
        const first = await run(sampled)
        // A column that is nearly always empty can be empty in every page of the sample
        return sampled !== '' && first.values === 0 ? await run('') : first
      }, whyOf)
    },

    async search({ from, to }: SearchQuestion): Promise<SearchAnswer | null> {
      return await orNull(async () => {
        const left = await about(from)
        const type = left.types.get(from.column)
        const targets: { one: TableName & { column: string }; type: string | undefined }[] = []
        for (const one of to) targets.push({ one, type: (await about(one)).types.get(one.column) })
        return await inAnyOrder(async (plain) => {
          const [row] = await connection.query(
            `select distinct top (${SEARCHED}) v into #picked from (select top (${ROWS}) ${value('f', from.column, type)} as v from ${table(from)} as f${sample(left)} where ${isThere(from.column, type)}) p;
            select (select count(*) from #picked) as [values], (select count(*) from #picked s where ${telling('s.v')}) as telling, concat('', ${targets.map(({ one, type: other }) => `(select count(*) from #picked s where exists (select 1 from ${table(one)} as t where ${equal({ column: one.column, type: other }, { as: 'v', type }, plain)}))`).join(", ',', ")}) as found`,
            [],
          )
          return { values: asNumber(row!.values), found: String(row!.found).split(',').map(Number), telling: asNumber(row!.telling) }
        })
      }, whyOf)
    },

    async isKey({ schema, name: one, columns }: KeyQuestion): Promise<KeyAnswer | null> {
      return await orNull(async () => {
        const { types } = await about({ schema, name: one })
        const list = columns.map((column, index) => ({ value: valueOrNull(value('f', column, types.get(column)), KINDS[types.get(column) ?? '']), as: `v${index}` }))
        const [row] = await connection.query(
          `select isnull(sum(g.n), 0) as rows, count(*) as different, isnull(sum(case when ${list.map(({ as }) => `g.${as} is null`).join(' or ')} then g.n else 0 end), 0) as empty
          from (select ${list.map(({ as }) => as).join(', ')}, count(*) as n from (select top (${ROWS + 1}) ${list.map(({ value: text, as }) => `${text} as ${as}`).join(', ')} from ${table({ schema, name: one })} as f) p group by ${list.map(({ as }) => as).join(', ')}) g`,
          [],
        )
        return { rows: asNumber(row!.rows), different: asNumber(row!.different), empty: asNumber(row!.empty), all: asNumber(row!.rows) <= ROWS }
      }, whyOf)
    },

    async examples(one: TableName, column: string, limit: number): Promise<string[] | null> {
      return await orNull(async () => {
        const here = await about(one)
        const rows = await connection.query(
          `select distinct top (${Math.floor(limit) + 1}) cast(v as nvarchar(4000)) as value from (select top (${ROWS}) ${value('f', column, here.types.get(column))} as v from ${table(one)} as f${sample(here)} where ${isThere(column, here.types.get(column))}) p`,
          [],
        )
        return rows.length > limit ? null : rows.map((row) => String(row.value)).sort()
      }, whyOf)
    },

    writtenDays: (one, asked) => orNull(async () => { const sampled = sample(await about(one)); return await countDays(connection, 'sqlserver', asked, (columns) => `select top (${ROWS}) ${columns} from ${table(one)} as f${sampled}`) }, whyOf),
    exchangeRates: (one, asked) => orNull(async () => { const sampled = sample(await about(one)); return await countRates(connection, 'sqlserver', asked, (columns) => `select top (${ROWS}) ${columns} from ${table(one)} as f${sampled}`, (text, rows) => text.replace(/^select /, `select top (${rows}) `)) }, whyOf),
    treeShape: (one, from, to) => orNull(async () => { const sampled = sample(await about(one)); return await countTree(connection, 'sqlserver', from, to, (columns) => `select top (${ROWS}) ${columns} from ${table(one)} as f${sampled}`) }, whyOf),
  }
}

function columnFrom(row: Record<string, unknown>, choices: string[] | undefined): ColumnDescription {
  // made by a program: a place on a map, or something of the company, of which an account without a right on it does not even see the name
  const isMade = row.made === true || row.base === null
  const base = isMade ? 'other' : String(row.base)
  const scale = asNumber(row.scale)
  const kind: ColumnKind = (base === 'decimal' || base === 'numeric') && scale === 0 ? 'integer' : (KINDS[base] ?? 'other')
  // In bytes, two for each sign of an n-type. -1 is without a limit
  const bytes = asNumber(row.max_length)
  const sized = ['char', 'varchar', 'nchar', 'nvarchar', 'binary', 'varbinary'].includes(base)
  const length = !sized || bytes < 0 ? null : base.startsWith('n') ? bytes / 2 : bytes
  const comment = asText(row.comment)
  return {
    name: String(row.name),
    kind,
    type: isMade ? String(row.base ?? 'a type of the company') : `${base}${sized ? `(${length ?? 'max'})` : base === 'decimal' || base === 'numeric' ? `(${asNumber(row.precision)},${scale})` : ''}`,
    nullable: row.nullable !== false,
    ...(kind === 'text' && length !== null ? { maxLength: length } : {}),
    // a text without a limit has no index, and the two old types of it not even an equal sign
    ...(kind === 'text' && length !== null && row.letter_order && isAnyCaseOnSqlServer(String(row.letter_order)) ? { anyCase: true as const } : {}),
    ...(base === 'bigint' || (kind === 'integer' && ['decimal', 'numeric'].includes(base)) ? { big: true } : {}),
    ...(base === 'decimal' || base === 'numeric' ? digitsOf(kind, scale) : {}),
    ...(row.counted === true || /^\(*next value for/i.test(String(row.filled ?? '')) ? { counted: true } : {}),
    ...(comment ? { comment } : {}),
    ...(choices && choices.length > 0 ? { choices } : {}),
    ...(row.masked === 1 ? { masked: 'shown' as const } : {}),
  }
}

/** The values of `([channel]='phone' OR [channel]='web')`, as SQL Server writes `channel in ('web', 'phone')`: turned around, and without the spaces at their ends, which count for nothing here. Null for every other check. */
export function choicesInSqlServerCheck(text: string): { column: string; values: string[] } | null {
  // Texts first, so that a bracket or a word inside of one changes nothing
  const texts: string[] = []
  const bare = text.replace(/N?'((?:[^']|'')*)'/g, (_, one: string) => { texts.push(one.replaceAll("''", "'").replace(/ +$/, '')); return `'${texts.length - 1}'` }).replace(/\[((?:[^\]]|\]\])+)\]|[()\s]/g, (all, column: string | undefined) => (column === undefined ? '' : all))
  const one = /^(\[(?:[^\]]|\]\])+\])=('\d+'|-?\d+)(?:OR|$)/i
  const values: string[] = []
  let column: string | null = null
  for (let rest = bare; rest !== '';) {
    const match = one.exec(rest)
    if (!match || (column !== null && match[1] !== column)) return null
    column = match[1]!
    values.unshift(match[2]!.startsWith("'") ? texts[Number(match[2]!.slice(1, -1))]! : match[2]!)
    rest = rest.slice(match[0].length)
  }
  return column === null ? null : { column: column.slice(1, -1).replaceAll(']]', ']'), values }
}
