/** Queries, their tables, and the values and conditions in them, word by word. */
import { COUNT_HINTS, NO_FUNCTIONS, countOf } from './counts.ts'
import { CAST_KINDS, COLUMN_KINDS, INSTEAD_OF_KIND, LENGTH_IS_NUMBER, NEEDS_LENGTH, NO_KINDS, NO_LENGTH } from './kinds.ts'
import { MOST_LEVELS, Reader, set } from './reader.ts'
import { type Token, SqlProblem } from './tokens.ts'
import { FUNCTIONS_OF_SQL_SERVER, NO_BARE_LABEL, SQL_DATABASE_NAMES, type SqlDatabase } from './words.ts'

/** SQL Server has no true or false as a value: `a > 1` is a condition, `a` is none. `either`: this parser does not know it. */
type Kind = 'value' | 'condition' | 'either'
const COMPARES = set('= < > <= >= <> != !< !> ^= ~= <=>')
const JOINS = set('inner left right full cross natural')
const SETS = set('union intersect except minus')
/** Reserved words that are values without brackets. */
const VALUES = set('current_date current_time current_timestamp current_user current_role current_catalog current_schema session_user system_user localtime localtimestamp user utc_date utc_time utc_timestamp null true false level rownum rowid sysdate uid identitycol rowguidcol maxvalue')
/** Reserved words that are names of functions. */
const CALLED = set(
  'left right if replace insert repeat match char character mod values interval coalesce nullif convert database schema current_date current_time current_timestamp current_user current_role session_user system_user localtime localtimestamp user utc_date utc_time utc_timestamp grouping rank dense_rank row_number lag lead ntile first_value last_value nth_value percent_rank cume_dist default update contains freetext try_convert identity unique uid row exists json_table authorization binary collation varchar int decimal float lower upper trim date set key truncate openquery openrowset opendatasource openxml containstable freetexttable semantickeyphrasetable semanticsimilaritytable semanticsimilaritydetailstable',
)
const OVER_ROWS = set('row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value')
/** What is a value without brackets, where a model writes them. PostgreSQL and Oracle take a number between them for a time. */
const NO_BRACKETS: Readonly<Record<SqlDatabase, ReadonlySet<string>>> = {
  postgres: set('current_date current_user session_user user current_role current_catalog system_user current_timestamp current_time localtime localtimestamp'),
  sqlserver: set('current_timestamp current_user session_user system_user user'),
  mysql: new Set(),
  mariadb: new Set(),
  oracle: set('current_date user sysdate uid current_timestamp localtimestamp systimestamp'),
}
/** Words that these keep for themselves, but not where a kind stands. */
const MAY_BE_A_KIND: Readonly<Partial<Record<SqlDatabase, ReadonlySet<string>>>> = {
  postgres: set('authorization binary collation concurrently freeze verbose tablesample overlaps'),
  sqlserver: set('national double'),
  oracle: set('char date decimal float integer long number raw rowid smallint varchar varchar2'),
}
/** `from t as o (nolock)`: how a table is read, without WITH before it. */
const READINGS = set('nolock readuncommitted readcommitted repeatableread holdlock serializable updlock xlock tablock tablockx paglock rowlock readpast nowait noexpand index forceseek forcescan snapshot')
const COUNT_ONE = set('max min sum avg count')
const NOT_IN_SQL_SERVER = set('current_date current_time localtime localtimestamp current_role current_catalog current_schema utc_date utc_time utc_timestamp maxvalue')
const UNITS_OF_SQL_SERVER = set('year yy yyyy quarter qq q month mm m dayofyear dy y day dd d week wk ww weekday dw w hour hh minute mi n second ss s millisecond ms microsecond mcs nanosecond ns tzoffset tz iso_week isowk isoww')
const UNITS_OF_MYSQL = set('microsecond second minute hour day week month quarter year frac_second')
const LONG_UNITS_OF_MYSQL = set('second_microsecond minute_microsecond minute_second hour_microsecond hour_second hour_minute day_microsecond day_second day_minute day_hour year_month')
/** What Oracle takes out of a date. PostgreSQL reads every word here. */
const PARTS_OF_ORACLE = set('year month day hour minute second timezone_hour timezone_minute timezone_region timezone_abbr')
/** The functions of MySQL and MariaDB behind which OVER stands. */
const OVER_OF_MYSQL = set('row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value avg bit_and bit_or bit_xor count group_concat json_arrayagg json_objectagg max min std stddev stddev_pop stddev_samp sum var_pop var_samp variance st_collect percentile_cont percentile_disc median')
const DISTINCT_OF_MYSQL = set('avg count group_concat max min sum')
/** Functions whose words between the brackets are a language of their own. Only their brackets are looked at. */
const OWN_LANGUAGE = /^(?:xml\w*|json_\w+|jsonb?_table|treat|validate_conversion|cast_to\w*|weight_string|match_recognize|graph_table|vector_embedding|column_(?:get|create|add)|openrowset|approx_\w+)$/

/** Functions that a model takes from another database into SQL Server. */
const INSTEAD_OF_FUNCTION: Readonly<Record<string, string>> = {
  now: 'Write SYSDATETIME()', length: 'Write LEN', char_length: 'Write LEN', substr: 'Write SUBSTRING', ifnull: 'Write ISNULL or COALESCE', nvl: 'Write ISNULL or COALESCE', to_char: 'Write FORMAT or CONVERT', to_date: 'Write CONVERT(date, …)', date_trunc: 'Write DATETRUNC',
  extract: 'Write DATEPART(year, …)', group_concat: 'Write STRING_AGG', listagg: 'Write STRING_AGG', date_add: 'Write DATEADD', date_sub: 'Write DATEADD', date_format: 'Write FORMAT', curdate: 'Write CAST(GETDATE() AS date)', random: 'Write RAND()', trunc: 'Write ROUND or DATETRUNC',
  position: 'Write CHARINDEX', instr: 'Write CHARINDEX', ceil: 'Write CEILING', pow: 'Write POWER', mod: 'Write the sign %', lpad: 'Write RIGHT(REPLICATE(…) + …, …)', add_months: 'Write DATEADD(month, …)', decode: 'Write CASE WHEN',
}

/** The same for words of MySQL, MariaDB and Oracle that are no function there. */
const INSTEAD_OF_WORD: Readonly<Record<string, string>> = {
  random: 'Write RAND()', datetime: 'Write CAST(… AS DATETIME)', date: "Write TO_DATE(…, 'YYYY-MM-DD') or TRUNC(…)", json: 'Write CAST(… AS JSON)', array: 'Write JSON_ARRAY(…)', string: 'Write CAST(… AS CHAR)', text: 'Write CAST(… AS CHAR)', bool: 'Write a <> 0', char: 'Write CHR(…)',
  number: 'Write CAST(… AS DECIMAL(20, 6))', varchar: 'Write TO_CHAR(…)', any: 'Write MAX(…)', slice: 'Write JSON_EXTRACT(…)', checksum: 'Write MD5(…)', signed: 'Write CAST(… AS SIGNED)', national: "Write N'…'", insert: 'Write SUBSTR and ||',
}

export abstract class Queries extends Reader {
  protected abstract statement(): void

  // --- Queries ------------------------------------------------------------------------------------------------------------

  /** Whether the brackets that begin here hold a query. */
  protected beginsQuery(): boolean {
    let ahead = 0
    while (this.isSign('(', ahead)) ahead++
    // `values(a)` is a function of MySQL, and in MariaDB rows of values stand in the same words
    if (this.db === 'mariadb' && this.isAt(ahead, 'values') && this.isSign('(', ahead + 1)) {
      let behind = ahead + 2
      for (let depth = 1; depth > 0 && !this.isKind('end', behind); behind++) depth += this.isSign('(', behind) ? 1 : this.isSign(')', behind) ? -1 : 0
      return ahead > 0 && (this.isSign(',', behind) || this.isSign(')', behind) || this.isAt(behind, 'union', 'except', 'intersect', 'order', 'limit'))
    }
    return ahead > 0 && this.isAt(ahead, 'select', 'with', 'values', 'table') && !(this.isAt(ahead, 'values') && (this.isSign('(', ahead + 1) ? this.isMy : false)) && !(this.isAt(ahead, 'table') && this.db !== 'postgres' && this.db !== 'mysql')
  }

  /** `(query)`, when it is one. False: nothing is read, and it is something else. */
  protected bracketQuery(): boolean {
    if (!this.beginsQuery()) return false
    const from = this.at
    const known = this.queries.get(from)
    if (known) {
      if ('why' in known) return false
      this.at = known.end
      return true
    }
    try {
      this.inside(() => this.inBrackets(() => this.query()))
      this.queries.set(from, { end: this.at })
      return true
    } catch (error) {
      if (!(error instanceof SqlProblem)) throw error
      this.queries.set(from, { why: error })
      this.at = from
      // one bracket and the word SELECT behind it can be nothing else
      if (!this.isSign('(', 1)) throw error
      return false
    }
  }

  /** What a query stands in, when it is none of the outermost: brackets, WITH or a view. */
  protected inside(read: () => void): void {
    this.depth++
    try {
      this.deeper(read)
    } finally {
      this.depth--
    }
  }

  protected query(isBehindWith = false): void {
    if (!isBehindWith && this.is('with')) {
      if (this.db === 'sqlserver' && this.depth > 0 && !this.isView) this.wrong('SELECT. SQL Server takes WITH only at the beginning of a statement')
      this.isView = false
      this.withQueries()
    }
    this.isView = false
    let isOne = true
    let hasTop = this.operand()
    while (this.isKind('word') && SETS.has(this.look().text)) {
      if (this.is('minus') !== (this.db === 'oracle' && this.is('minus'))) this.wrong('the end of the query')
      if (this.db === 'sqlserver' && !this.is('union') && this.isAt(1, 'all')) this.wrong('SELECT. SQL Server has no ALL here', this.look(1))
      this.at++
      this.takeOne('all', ...(this.db === 'sqlserver' ? [] : ['distinct']))
      hasTop = this.operand() || hasTop
      isOne = false
    }
    this.tail(hasTop, isOne)
  }

  /** True: it has TOP. */
  protected operand(): boolean {
    if (this.isSign('(')) {
      this.inside(() => this.inBrackets(() => this.query()))
      return false
    }
    if (this.is('select')) return this.select()
    if (this.is('values') && this.db !== 'oracle' && this.db !== 'sqlserver') {
      if (this.db === 'mysql' && !this.isAt(1, 'row')) this.wrong('ROW behind VALUES', this.look(1))
      this.rows()
    }
    else if ((this.db === 'postgres' || this.db === 'mysql') && this.take('table')) {
      if (this.db === 'postgres') this.take('only')
      this.dotted('the name of a table')
      if (this.db === 'postgres') this.takeSign('*')
    }
    else this.wrong('SELECT')
    return false
  }

  protected tail(hasTop: boolean, isOne: boolean): void {
    const orderAt = this.look()
    let hasOrder = false
    if (this.db === 'oracle' ? this.take('order', 'siblings', 'by') || this.take('order', 'by') : this.take('order', 'by')) {
      this.ordered()
      hasOrder = true
    } else if (this.is('order')) {
      this.at++
      this.wrong('BY')
    }
    let hasRows = false
    if (this.db === 'sqlserver') {
      if (hasOrder && this.take('offset')) {
        this.value()
        if (!this.takeOne('rows', 'row')) this.wrong('ROWS')
        if (this.is('fetch')) this.fetch()
        hasRows = true
      }
    } else {
      for (;;) {
        if (this.db !== 'oracle' && this.take('limit')) {
          if (this.isMy) this.db === 'mariadb' && this.is('rows') ? undefined : this.count()
          else if (!this.take('all')) this.value()
          if (this.isMy && (this.takeSign(',') || this.take('offset'))) this.count()
          if (this.db === 'mariadb' && this.take('rows', 'examined')) this.value()
        } else if (this.db !== 'mysql' && this.take('offset')) {
          this.value()
          if (!this.takeOne('rows', 'row') && this.db !== 'postgres') this.wrong('ROWS')
        } else if (this.db !== 'mysql' && this.is('fetch')) this.fetch()
        else break
      }
    }
    if (this.db === 'sqlserver') {
      let isFor = false
      if (this.take('for')) {
        if (!this.is('xml', 'json', 'browse')) this.wrong('XML or JSON')
        while (!this.isKind('end') && !this.isSign(';') && !this.isSign(')') && !this.is('option', 'union')) {
          if (this.isSign('(')) this.inBrackets(() => this.form())
          else this.at++
        }
        isFor = true
      }
      if (this.take('option')) this.inBrackets(() => this.form())
      if (hasTop && hasRows && isOne) throw new SqlProblem(orderAt.at, 'SQL Server takes either TOP or OFFSET, and here are both.')
      if (hasOrder && this.depth > 0 && !hasTop && !hasRows && !isFor) throw new SqlProblem(orderAt.at, 'SQL Server takes ORDER BY inside of a query only together with TOP, OFFSET or FOR XML.')
      return
    }
    if (this.db === 'mariadb' && this.take('procedure')) this.function()
    while (this.is('for', 'lock') && !(this.is('lock') && !this.isMy)) this.locks()
    if (this.isMy && this.take('into')) this.form()
  }

  /** MySQL calculates nothing behind LIMIT. */
  protected count(): void {
    if (!this.isKind('number') && !this.isKind('param') && !this.isName()) this.wrong('a number of rows')
    if (this.isName()) this.dotted()
    else this.at++
    if (this.isOperator()) this.wrong('the end of the statement. Nothing is calculated behind LIMIT')
  }

  protected fetch(): void {
    this.need('fetch')
    if (!this.takeOne('first', 'next')) this.wrong('FIRST or NEXT')
    if (!this.is('row', 'rows')) this.sum()
    if (this.db === 'oracle') this.take('percent')
    if (!this.takeOne('row', 'rows')) this.wrong('ROWS')
    if (this.db !== 'sqlserver' && this.take('with')) return this.need('ties')
    this.need('only')
  }

  protected locks(): void {
    if (this.take('lock')) {
      this.need('in', 'share', 'mode')
      if (this.db === 'mariadb' && !this.take('nowait') && !this.take('skip', 'locked') && this.take('wait')) this.value()
      return
    }
    this.need('for')
    if (this.db === 'postgres') this.take('no')
    if (this.db === 'postgres') this.take('key')
    if (!this.takeOne('update', ...(this.db === 'oracle' ? [] : ['share']))) this.wrong('UPDATE')
    if (this.take('of')) this.list(() => this.dotted())
    if (this.take('nowait') || this.take('skip', 'locked')) return
    if (this.db !== 'postgres' && this.db !== 'mysql' && this.take('wait')) this.value()
  }

  protected top(): boolean {
    if (!this.take('top')) return false
    if (this.isSign('(')) this.bracketQuery() || this.inBrackets(() => this.value())
    else if (this.isKind('number') || this.isKind('param')) this.at++
    else this.wrong('a number of rows, such as TOP (10)')
    this.take('percent')
    this.take('with', 'ties')
    return true
  }

  protected select(): boolean {
    this.need('select')
    if (this.isMy) while (this.takeOne('high_priority', 'straight_join', 'sql_small_result', 'sql_big_result', 'sql_buffer_result', 'sql_no_cache', 'sql_cache', 'sql_calc_found_rows', 'distinct', 'distinctrow', 'all'));
    else if (this.take('distinct')) {
      if (this.db === 'postgres' && this.take('on')) this.inBrackets(() => this.list(() => this.value()))
    } else this.takeOne('all', ...(this.db === 'oracle' ? ['unique'] : []))
    const isDistinct = this.look(-1).text === 'distinct'
    const hasTop = this.db === 'sqlserver' && this.top()
    // PostgreSQL takes a query without a column: `where exists (select from orders …)`
    if (!(this.db === 'postgres' && !isDistinct && (this.isKind('end') || this.isSign(')') || this.isSign(';') || this.is('from', 'where', 'group', 'having', 'window', 'union', 'intersect', 'except', 'order', 'limit', 'offset', 'fetch', 'into')))) this.targets()
    if (this.db === 'oracle' && this.is('into')) this.wrong('FROM. Oracle takes INTO only in a program, as in BEGIN … END')
    if (this.take('into')) {
      if (this.isMy) while (!this.is('from', 'where', 'for', 'union', 'limit', 'order', 'group', 'lock') && !this.isKind('end') && !this.isSign(';') && !this.isSign(')')) this.at++
      else {
        if (this.db === 'postgres') while (this.takeOne('temporary', 'temp', 'unlogged', 'table'));
        if (this.isKind('param')) this.at++
        else this.target()
      }
    }
    if (this.take('from')) {
      if (this.isMy && this.take('dual')) void 0
      else this.list(() => this.joined())
    }
    if (this.take('where')) this.condition()
    if (this.db === 'oracle') this.hierarchy()
    if (this.take('group')) this.grouped()
    if (this.take('having')) this.condition()
    // Oracle takes the two the other way round
    if (this.db === 'oracle' && this.take('group')) this.grouped()
    if (this.db === 'oracle' && this.is('model')) this.form()
    if (this.take('window')) {
      this.list(() => {
        this.name('the name of a window')
        this.need('as')
        this.window()
      })
    }
    if ((this.db === 'mysql' || this.db === 'oracle') && this.take('qualify')) this.condition()
    return hasTop
  }

  protected hierarchy(): void {
    for (;;) {
      if (this.take('start')) {
        this.need('with')
        this.condition()
      } else if (this.take('connect')) {
        this.need('by')
        this.take('nocycle')
        this.condition()
      } else return
    }
  }

  protected targets(): void {
    let count = 0
    this.list(() => {
      const isAll = this.isSign('*')
      if (isAll && count > 0 && this.isMy) this.wrong('a column. MySQL takes * only as the first one: write the name of the table before it')
      count++
      if (isAll) {
        this.at++
        return
      }
      // `alias = value` and `@variable = value`
      if (this.db === 'sqlserver' && (this.isName() || this.isKind('param') || this.isKind('text')) && this.look(1).kind === 'sign' && /^[-+*/%&|^]?=$/.test(this.look(1).text)) this.at += 2
      if (this.isMy && this.isKind('param') && this.isSign(':=', 1)) this.at += 2
      this.value()
      this.label()
    })
  }

  /** The name of a column of the result. */
  protected label(): void {
    if (this.take('as')) {
      if (this.db === 'postgres' && this.isKind('word')) this.at++
      else if (this.db !== 'postgres' && this.db !== 'oracle' && this.isKind('text')) this.at++
      else this.name('the name of the column')
      return
    }
    if (this.isKind('text') && (this.isMy || this.db === 'sqlserver')) this.at++
    else if (this.db === 'postgres') {
      if (this.isKind('name') || (this.isKind('word') && !NO_BARE_LABEL.has(this.look().text))) this.at++
    } else if (this.isName() && !this.isEndWord()) this.at++
  }

  /** Words that go on with the query and that the database does not keep for itself, so that it takes them for a name elsewhere. */
  protected isEndWord(): boolean {
    const { kind, text } = this.look()
    if (kind !== 'word') return false
    if (this.beginsJoin()) return true
    // `from t window w as (order by a)`
    if (text === 'window') return this.isAt(2, 'as') && this.isSign('(', 3)
    if (text === 'using') return this.isSign('(', 1)
    if (SETS.has(text)) return this.isAt(1, 'select', 'all', 'distinct', 'with', 'values') || this.isSign('(', 1)
    if (['pivot', 'unpivot', 'match_recognize'].includes(text)) return this.isSign('(', 1) || this.isAt(1, 'include', 'exclude', 'xml')
    if (text === 'qualify') return this.db === 'oracle' && !this.isKind('end', 1) && !this.isKind('sign', 1) && !this.isAt(1, 'where', 'on', 'join', 'left', 'inner', 'group', 'order')
    if (text === 'offset' || text === 'fetch') return !this.isSign(',', 1) && !this.isSign(')', 1) && !this.isKind('end', 1) && !this.isAt(1, 'where', 'on', 'join', 'order')
    if (this.db === 'oracle') return (text === 'model' && this.look(1).kind === 'word') || (text === 'log' && this.isAt(1, 'errors')) || (['sample', 'partition', 'subpartition'].includes(text) && this.isSign('(', 1)) || (text === 'returning' || text === 'return')
    if (this.db === 'mysql' || this.db === 'mariadb') return text === 'returning' && this.db === 'mariadb'
    return text === 'output' && this.db === 'sqlserver'
  }

  protected grouped(): void {
    this.need('by')
    if (this.db === 'postgres') this.takeOne('all', 'distinct')
    if (this.db === 'sqlserver') this.take('all')
    if (this.db === 'oracle' && this.take('all')) return
    this.list(() => this.group())
    // `create materialized view … with no data` and `create view … with check option` go on behind the query
    if (!this.isAt(1, 'no', 'data', 'check', 'local', 'cascaded') && this.take('with') && ((!this.isMy && this.db !== 'sqlserver') || !this.takeOne('rollup', 'cube'))) this.wrong('ROLLUP')
  }

  /** `(a, b)` inside of CUBE, ROLLUP and GROUPING SETS. */
  protected columnsOrValue(): void {
    // `(a, b)` is no value in SQL Server
    let ahead = 1
    for (let depth = 1; depth > 0 && !this.isKind('end', ahead); ahead++) depth += this.isSign('(', ahead) ? 1 : this.isSign(')', ahead) ? -1 : 0
    if (this.db === 'sqlserver' && this.isSign('(') && !this.beginsQuery() && (this.isSign(',', ahead) || this.isSign(')', ahead))) this.inBrackets(() => this.list(() => this.value()))
    else this.value()
  }

  protected group(isInSets = false): void {
    if (this.isMy && this.is('grouping') && this.isAt(1, 'sets')) this.wrong(`the name of a column. ${SQL_DATABASE_NAMES[this.db]} has no GROUPING SETS: write WITH ROLLUP behind the columns, or UNION ALL`)
    if (this.take('grouping', 'sets')) return this.inBrackets(() => this.list(() => this.group(true)))
    if (this.is('rollup', 'cube') && this.isSign('(', 1)) {
      this.at++
      return this.inBrackets(() => this.list(() => this.columnsOrValue()))
    }
    if (this.isSign('(') && this.isSign(')', 1)) this.at += 2
    else if (isInSets) this.columnsOrValue()
    else this.value()
    if (this.db === 'mysql' && this.is('asc', 'desc')) this.wrong('the next column. MySQL sorts with ORDER BY, and no longer with GROUP BY')
    if (this.db === 'mariadb') this.takeOne('asc', 'desc')
  }

  protected ordered(): void {
    this.list(() => {
      this.value()
      if (this.db === 'postgres' && this.take('using')) this.at++
      else this.takeOne('asc', 'desc')
      if (this.is('nulls') && (this.db === 'postgres' || this.db === 'oracle')) {
        this.at++
        if (!this.takeOne('first', 'last')) this.wrong('FIRST or LAST')
      }
    })
  }

  // --- Tables -------------------------------------------------------------------------------------------------------------

  /** The table that a statement changes. */
  protected target(): void {
    const from = this.at
    if (this.db === 'sqlserver' && this.isKind('param')) return void this.at++
    if (this.db === 'oracle' && this.bracketQuery()) return
    if (this.db === 'sqlserver' && this.is('openquery', 'openrowset', 'opendatasource')) return this.function()
    this.dotted('the name of a table')
    this.partsOf(from)
    if (this.db === 'oracle' && this.is('partition', 'subpartition')) {
      this.at++
      this.inBrackets(() => this.form())
    }
  }

  protected beginsJoin(): boolean {
    if (this.is('join')) return true
    if (this.is('straight_join')) return this.isMy
    if (this.is('outer', 'cross') && this.isAt(1, 'apply')) return this.db === 'sqlserver' || this.db === 'oracle'
    if (!this.isKind('word') || !JOINS.has(this.look().text)) return false
    // elsewhere FULL is no word of the language, and a table may have it as its short name
    if (this.is('full') && this.isMy) return false
    const hints = this.db === 'sqlserver' ? ['loop', 'hash', 'merge', 'remote'] : []
    return this.isAt(1, 'join', 'outer', 'inner', 'left', 'right', 'full', ...hints)
  }

  /** Takes the words of a join. Null: none begins here. */
  protected join(): { needsOn: boolean; takesOn: boolean; isApply: boolean } | null {
    if (!this.beginsJoin()) return null
    if (this.takeOne('straight_join')) return { needsOn: false, takesOn: true, isApply: false }
    if (this.is('outer', 'cross') && this.isAt(1, 'apply')) {
      this.at += 2
      return { needsOn: false, takesOn: false, isApply: true }
    }
    const isNatural = this.db !== 'sqlserver' && this.take('natural')
    const isCross = this.take('cross')
    const isInner = !isCross && this.take('inner')
    const isOuter = !isCross && !isInner && this.takeOne('left', 'right', 'full')
    if (isOuter) this.take('outer')
    if (this.db === 'sqlserver') this.takeOne('loop', 'hash', 'merge', 'remote')
    this.need('join')
    const isFree = isNatural || isCross
    return { needsOn: !isFree && !(this.isMy && !isOuter), takesOn: !isNatural && (!isCross || this.isMy), isApply: false }
  }

  /** True: it is a join, and no table alone. */
  protected joined(): boolean {
    const isBracket = this.isSign('(') && !this.beginsQuery()
    this.factor()
    return this.joins() || (isBracket && this.isSign(')', -1))
  }

  protected joins(): boolean {
    let hasOne = false
    // MySQL reads `a join b join c on … on …`, where the first join has none of its own yet
    let open = 0
    for (;;) {
      while (open > 0 && this.is('on', 'using')) {
        if (this.take('on')) this.condition()
        else (this.at++, this.columns())
        open--
      }
      const join = this.join()
      if (!join) return hasOne
      hasOne = true
      this.factor()
      if (!join.takesOn) continue
      // `a join b join c on … on …`
      if (!this.is('on', 'using') && join.needsOn) this.deeper(() => this.joins())
      if (this.take('on')) this.condition()
      else if (this.db !== 'sqlserver' && this.take('using')) {
        this.columns()
        if (this.db === 'postgres' && this.take('as')) this.name()
      } else if (join.needsOn) this.wrong('ON with a condition')
      else open++
    }
  }

  /** MySQL and Oracle know no more than two parts of the name of a table, and SQL Server four. */
  protected partsOf(from: number): void {
    const most = this.db === 'sqlserver' ? 4 : this.db === 'postgres' ? 3 : 2
    let parts = 1
    for (let i = from; i < this.at && !(this.tokens[i]!.kind === 'sign' && this.tokens[i]!.text === '@'); i++) if (this.tokens[i]!.kind === 'sign' && this.tokens[i]!.text === '.' && ++parts > most) this.wrong(`the end of the name. The name of a table has at most ${most} parts`, this.tokens[i]!)
  }

  protected factor(): void {
    let isTable = false
    if (this.db === 'postgres' && this.take('only')) {
      if (this.isSign('(')) this.inBrackets(() => this.dotted())
      else this.dotted()
      return void this.alias()
    }
    const isLateral = this.db !== 'sqlserver' && this.db !== 'mariadb' && this.take('lateral')
    // `insert into kept select … from (merge … output …) as changed`
    if (this.db === 'sqlserver' && this.isSign('(') && this.isAt(1, 'merge', 'insert', 'update', 'delete')) {
      this.inBrackets(() => this.statement())
      if (!this.alias(true)) this.wrong('a short name for the statement before this')
      return
    }
    if (this.isSign('(')) {
      const isRows = this.isAt(1, 'values') && this.db !== 'mysql'
      if (isRows || this.bracketQuery()) {
        if (isRows) this.inBrackets(() => (this.db === 'postgres' || this.db === 'mariadb' ? this.query() : this.rows()))
        if (isRows && this.db === 'oracle') this.take('as')
        const hasName = this.pivots() || this.alias(isRows || this.db !== 'oracle')
        // Oracle and the newest PostgreSQL need none
        if (!hasName && (this.db === 'sqlserver' || this.isMy)) this.wrong('a short name for the query before this')
        if (hasName) this.pivots()
        return
      }
      this.deeper(() =>
        this.inBrackets(() => {
          const isJoined = this.joined()
          if (this.isMy) while (this.takeSign(',')) this.joined()
          // PostgreSQL and SQL Server take no brackets around a table alone
          else if (!isJoined && this.db !== 'oracle') this.wrong('JOIN. Brackets around one table alone are wrong here')
        }),
      )
      this.pivots()
      return void (this.db === 'postgres' && this.alias(true))
    }
    if (this.isKind('param') && this.db === 'sqlserver') {
      this.at++
      while (this.takeSign('.')) this.name()
      if (this.isSign('(')) this.inBrackets(() => this.arguments())
      this.alias(true)
      return
    }
    if (this.db === 'sqlserver') this.takeSign('::')
    if (this.db === 'postgres' && this.take('rows', 'from')) this.inBrackets(() =>
        this.list(() => {
          this.function()
          if (this.take('as')) this.inBrackets(() => this.form())
        }),
      )
    else if (this.db === 'postgres' && this.is('values') && this.isSign('(', 1)) this.wrong('a table or a query. Write FROM (VALUES (1, 2)) AS t (a, b)')
    else if (this.isCall() || (this.db === 'postgres' && this.is('cast') && this.isSign('(', 1))) {
      if (this.isMy && !this.is('json_table')) this.wrong(`a table or a query. ${SQL_DATABASE_NAMES[this.db]} has no functions that give rows, but JSON_TABLE: write WITH RECURSIVE for a row of numbers`)
      this.function()
    }
    else if (this.db === 'postgres' && this.is('collation') && this.isAt(1, 'for')) this.value()
    else if (isLateral && this.db !== 'oracle') this.wrong('a query in brackets')
    else if (this.db === 'oracle' && this.is('table', 'the') && this.isSign('(', 1)) {
      this.at++
      this.inBrackets(() => (this.beginsQuery() || this.is('select') ? this.query() : this.value()))
    } else {
      const from = this.at
      this.dotted('the name of a table')
      this.partsOf(from)
      if (this.db === 'postgres') this.takeSign('*')
      if ((this.isMy || this.db === 'oracle') && this.takeOne('partition', 'subpartition')) this.inBrackets(() => this.form())
      isTable = this.db !== 'postgres'
    }
    this.beforeAlias()
    this.alias(!isTable)
    if (this.db === 'sqlserver' && isTable && this.isSign('(') && this.isKind('word', 1) && READINGS.has(this.look(1).text)) this.inBrackets(() => this.form())
    // the columns get other names only where the rows come from a query or a function
    if (isTable && this.isSign('(') && this.look(-1).kind !== 'sign') this.wrong('the end of the short name. The columns of a table get no other names here')
    this.behindAlias()
    this.pivots()
  }

  protected isCall(): boolean {
    let ahead = 0
    if (this.is('json_table', 'xmltable', 'unnest', 'openjson', 'openquery', 'openrowset', 'openxml', 'opendatasource', 'containstable', 'freetexttable')) return this.isSign('(', 1)
    while (this.isName(ahead) && this.isSign('.', ahead + 1)) ahead += 2
    return this.isName(ahead) && this.isSign('(', ahead + 1)
  }

  protected beforeAlias(): void {
    if (this.db === 'postgres' && this.take('with', 'ordinality')) return
    if (this.db === 'sqlserver' && this.is('with') && this.isSign('(', 1)) return this.hints()
    if (this.db === 'oracle') {
      if (this.isAt(1, 'of') && this.take('as', 'of')) {
        if (!this.takeOne('scn', 'timestamp')) this.wrong('SCN or TIMESTAMP')
        this.sum()
      }
      if (this.is('versions')) {
        while (!this.is('and') && !this.isKind('end')) this.at++
        this.need('and')
        this.sum()
      }
      if (this.takeOne('sample')) {
        this.take('block')
        this.inBrackets(() => (this.value(), this.takeSign(',') && this.value()))
        if (this.take('seed')) this.inBrackets(() => this.value())
      }
    }
    if ((this.db === 'sqlserver' || this.db === 'mariadb') && this.is('for') && this.isAt(1, 'system_time')) this.systemTime()
  }

  protected systemTime(): void {
    this.at += 2
    if (this.take('all')) return
    if (this.take('as')) {
      this.need('of')
      return void this.sum()
    }
    if (this.take('contained')) {
      this.need('in')
      return this.inBrackets(() => this.list(() => this.value()))
    }
    const isBetween = this.take('between')
    if (!isBetween) this.need('from')
    this.sum()
    this.need(isBetween ? 'and' : 'to')
    this.sum()
  }

  protected behindAlias(): void {
    if (this.db === 'sqlserver' && this.is('with') && this.isSign('(', 1)) this.hints()
    if (this.db !== 'mariadb' && this.db !== 'oracle' && this.take('tablesample')) {
      if (this.db === 'sqlserver') {
        this.take('system')
        this.inBrackets(() => (this.sum(), this.takeOne('percent', 'rows')))
      } else {
        if (!this.takeOne('bernoulli', 'system')) this.name('BERNOULLI or SYSTEM')
        this.inBrackets(() => this.list(() => this.value()))
      }
      if (this.take('repeatable')) this.inBrackets(() => this.form())
    }
    if (this.isMy) {
      while (this.is('use', 'force', 'ignore') && this.isAt(1, 'index', 'key')) {
        this.at += 2
        if (this.take('for') && !this.takeOne('join') && !this.take('order', 'by') && !this.take('group', 'by')) this.wrong('JOIN, ORDER BY or GROUP BY')
        this.inBrackets(() => (this.isSign(')') ? undefined : this.list(() => void (this.take('primary') || this.name('the name of an index')))))
        // a comma may stand between two of them, and otherwise the next table is behind it
        if (this.isAt(1, 'use', 'force', 'ignore') && this.isAt(2, 'index', 'key')) this.takeSign(',')
      }
    }
  }

  protected hints(): void {
    this.need('with')
    this.inBrackets(() => this.form())
  }

  /** `pivot (…) name`, one behind the other. */
  protected pivots(): boolean {
    let hasOne = false
    while ((this.db === 'sqlserver' || this.db === 'oracle') && this.is('pivot', 'unpivot', 'match_recognize') && this.isEndWord()) {
      this.at++
      while (this.takeOne('include', 'exclude', 'nulls', 'xml'));
      if (this.look(-1).text === 'pivot') this.inBrackets(() => this.pivot())
      else this.inBrackets(() => this.form())
      if (!this.alias() && this.db === 'sqlserver') this.wrong('a short name for the result')
      hasOne = true
    }
    return hasOne
  }

  /** `sum(a) for b in ('x', 'y')` */
  protected pivot(): void {
    this.list(() => {
      this.function()
      this.label()
    })
    this.need('for')
    if (this.isSign('(')) this.columns()
    else this.dotted('the name of a column')
    this.need('in')
    this.inBrackets(() =>
      this.list(() => {
        if (this.db === 'sqlserver') return this.name('the name of a column, without quotes or as [2026]')
        if (this.is('select', 'any')) return this.form()
        this.value()
        this.label()
      }),
    )
  }

  /** True: there is one. */
  protected alias(hasColumns = false): boolean {
    if (this.is('as') && this.db !== 'oracle') {
      this.at++
      if (this.db !== 'postgres' || !this.isSign('(')) this.name('a short name')
    } else if (this.is('as') || !this.isName() || this.isEndWord() || (this.db === 'postgres' && this.is('returning'))) return false
    else this.at++
    // `t(a, b)`, and in PostgreSQL `t(a int, b text)`
    if (this.isSign('(') && hasColumns) this.inBrackets(() => this.list(() => {
        this.name('the name of a column')
        if (this.db === 'postgres' && !this.isSign(',') && !this.isSign(')')) {
          this.type()
          if (this.take('collate')) this.dotted('the name of a collation')
        }
      }))
    return true
  }

  // --- Values and conditions ----------------------------------------------------------------------------------------------

  protected condition(): void {
    const from = this.look()
    if (this.expression() !== 'value' || this.db !== 'sqlserver') return
    throw new SqlProblem(from.at, 'Here has to be a condition, such as a = 1. SQL Server takes no value as true or false.')
  }

  protected value(): void {
    const from = this.look()
    if (this.expression() !== 'condition' || this.db !== 'sqlserver') return
    throw new SqlProblem(from.at, 'Here has to be a value, and this is a condition. In SQL Server write CASE WHEN … THEN 1 ELSE 0 END.')
  }

  protected expression(): Kind {
    return this.deeper(() => {
      let kind = this.term()
      while (this.is('or', 'and', ...(this.isMy ? ['xor'] : [])) || (this.isMy && (this.isSign('&&') || this.isSign('||')))) {
        this.isTrue(kind)
        this.at++
        this.isTrue(this.term())
        kind = 'condition'
      }
      return kind
    })
  }

  protected isTrue(kind: Kind): void {
    if (this.db === 'sqlserver' && kind === 'value') throw new SqlProblem(this.look(-1).at, 'Here ends a value, and AND, OR and NOT need a condition, such as a = 1.')
  }

  protected term(): Kind {
    let nots = 0
    while (this.is('not') || (this.isMy && this.isSign('!'))) {
      this.at++
      nots++
    }
    const kind = this.predicate()
    if (nots === 0) return kind
    this.isTrue(kind)
    return 'condition'
  }

  protected predicate(): Kind {
    let kind = this.sum()
    let compared = false
    for (;;) {
      if (this.isKind('sign') && COMPARES.has(this.look().text) && (this.look().text !== '<=>' || this.isMy)) {
        if (this.db === 'sqlserver' && kind === 'condition' && !compared) this.wrong('AND, OR or the end of the condition')
        // `a = b = c` has a meaning in MySQL alone
        if (compared && !this.isMy) this.wrong('AND, OR or the end of the condition')
        this.at++
        compared = true
        if (this.is('any', 'some', 'all') && this.isSign('(', 1)) {
          this.at++
          this.setOf(true)
        } else if (this.sum() === 'condition' && this.db === 'sqlserver') this.wrong('a value before this. In SQL Server write CASE WHEN … THEN 1 ELSE 0 END for a condition')
      } else if (this.take('is')) {
        this.take('not')
        if ((this.db === 'postgres' || this.db === 'sqlserver') && this.take('distinct')) {
          this.need('from')
          this.sum()
        } else if (this.db === 'postgres' && this.takeOne('nfc', 'nfd', 'nfkc', 'nfkd', 'normalized')) this.take('normalized')
        else if (this.db !== 'sqlserver' && this.takeOne('json')) {
          while (this.takeOne('value', 'scalar', 'array', 'object', 'with', 'without', 'unique', 'keys', 'strict', 'lax'));
          if (this.isSign('(')) this.inBrackets(() => this.form())
        } else if (this.db === 'oracle' && this.takeOne('empty', 'nan', 'infinite', 'dangling')) void 0
        else if (this.db === 'oracle' && this.take('a', 'set')) void 0
        else if (this.db === 'oracle' && this.take('of')) {
          this.take('type')
          this.inBrackets(() => this.list(() => (this.take('only'), this.dotted('the name of a type'))))
        }
        else if (this.db === 'postgres' && this.takeOne('document')) void 0
        else if (!this.takeOne('null', ...(this.db === 'sqlserver' ? [] : ['true', 'false', 'unknown']))) this.wrong('NULL')
      } else if (this.db === 'postgres' && this.takeOne('isnull', 'notnull')) void 0
      else if (this.db === 'postgres' && kind === 'condition' && this.takeSign('::')) {
        // `a is null::boolean`
        this.type()
        kind = 'value'
        continue
      }
      else if (this.isMy && this.take('member')) {
        this.take('of')
        this.inBrackets(() => this.value())
      } else if (this.isMy && this.take('sounds')) {
        this.need('like')
        this.sum()
      } else if (this.db === 'postgres' && this.take('overlaps')) this.sum()
      else {
        const isNot = this.is('not')
        if (isNot) this.at++
        if (!this.matches()) {
          if (isNot) this.wrong('IN, LIKE or BETWEEN')
          return kind
        }
      }
      kind = 'condition'
    }
  }

  /** `between`, `in` and `like`, with what stands behind them. */
  protected matches(): boolean {
    if (this.take('between')) {
      if (this.db === 'postgres') this.takeOne('symmetric', 'asymmetric')
      this.sum()
      this.need('and')
      this.sum()
      return true
    }
    if (this.take('in')) {
      if (this.db === 'oracle' && !this.isSign('(')) this.sum()
      else this.setOf()
      return true
    }
    const likes = { postgres: ['like', 'ilike', 'similar'], sqlserver: ['like'], mysql: ['like', 'regexp', 'rlike'], mariadb: ['like', 'regexp', 'rlike'], oracle: ['like', 'likec', 'like2', 'like4'] }[this.db]
    if (this.is(...likes)) {
      if (this.is('similar')) {
        this.at++
        this.need('to')
      } else this.at++
      if (this.db === 'postgres' && this.is('any', 'some', 'all') && this.isSign('(', 1)) {
        this.at++
        this.setOf(true)
      } else this.sum()
      if (this.take('escape')) this.sum()
      return true
    }
    if (this.db === 'oracle' && this.take('member')) {
      this.take('of')
      this.sum()
      return true
    }
    if (this.db === 'oracle' && this.take('submultiset')) {
      this.take('of')
      this.sum()
      return true
    }
    return false
  }

  /** `(1, 2)` or `(select …)`. Behind ANY and ALL only Oracle takes several values. */
  protected setOf(isAny = false): void {
    if (this.bracketQuery()) return
    if (isAny && this.db !== 'postgres' && this.db !== 'oracle') this.wrong('a query in brackets', this.look(1))
    this.inBrackets(() => {
      if (!isAny || this.db !== 'postgres') return this.list(() => this.value())
      this.value()
      if (this.isSign(',')) this.wrong('the closing bracket ). Behind ANY and ALL stands one array, such as ARRAY[1, 2]')
    })
  }

  protected sum(): Kind {
    let kind = this.unary()
    while (this.isOperator()) {
      if (this.db === 'sqlserver' && kind === 'condition') this.wrong('AND, OR or the end of the condition')
      if (this.is('operator')) {
        this.at++
        this.inBrackets(() => this.form())
      } else this.at++
      if (this.db === 'postgres' && this.is('any', 'some', 'all') && this.isSign('(', 1)) {
        this.at++
        this.setOf(true)
      } else if (this.db === 'mysql' && (this.isSign('->', -1) || this.isSign('->>', -1))) {
        const behind = this.tokens[this.at - 2]
        if (behind && behind.kind !== 'name' && behind.kind !== 'word') this.wrong('the name of a column before it. Write JSON_EXTRACT for another value', this.look(-1))
        if (!this.isKind('text')) this.wrong("the place in quotes, such as '$.name'")
        this.at++
      } else if (this.unary() === 'condition' && this.db === 'sqlserver') this.wrong('a value before this. In SQL Server write CASE WHEN … THEN 1 ELSE 0 END for a condition')
      kind = 'value'
    }
    return kind
  }

  protected isOperator(): boolean {
    const { kind, text } = this.look()
    if (this.isMy && kind === 'word' && (text === 'div' || text === 'mod')) return true
    // `a operator(pg_catalog.+) b`
    if (this.db === 'postgres' && kind === 'word' && text === 'operator') return this.isSign('(', 1)
    if (kind !== 'sign') return false
    if (this.db === 'postgres') {
      return (/^[-+*/<>=~!@#%^&|`?]+$/.test(text) && !COMPARES.has(text) && text !== '=>') || text === '<=>'
    }
    if (this.db === 'mysql' && (text === '->' || text === '->>')) return true
    if (this.db === 'oracle') return ['+', '-', '*', '/', '||', '<=>', '<->'].includes(text) || (text === '|' && this.isSign('|', 1))
    return ['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>'].includes(text)
  }

  protected unary(): Kind {
    let signs = 0
    while (this.isSign('-') || this.isSign('+') || this.isSign('~') || (this.db === 'postgres' && this.isKind('sign') && /^(?:@|\|\/|\|\|\/|!!|@-@|@@|#|\?-|\?\||[-+]+|~)$/.test(this.look().text)) || (this.isMy && (this.isSign('!') || (this.is('binary') && !this.isSign('(', 1)))) || (this.db === 'oracle' && (this.is('prior', 'connect_by_root') || (this.is('unique', 'distinct') && !this.isSign('(', 1))))) {
      const isSign = this.isKind('sign')
      this.at++
      if (++signs > MOST_LEVELS || (this.db === 'oracle' && isSign && this.isKind('sign') && !this.isSign('('))) this.wrong('a value')
    }
    const isBracket = this.isSign('(')
    const first = this.look()
    const isArray = this.is('array')
    let kind = this.primary()
    if (this.db === 'postgres' && this.isSign('[') && (first.kind === 'text' || first.kind === 'number' || isArray || (this.isSign(')', -1) && !isBracket))) this.wrong('brackets around the value before this, as in (ARRAY[1, 2])[1]')
    if (signs > 0 && kind === 'condition' && this.db === 'sqlserver') this.wrong('a value before this. In SQL Server write CASE WHEN … THEN 1 ELSE 0 END for a condition')
    if (signs > 0) kind = 'value'
    for (;;) {
      if (this.db === 'postgres' && this.takeSign('::')) this.type()
      else if (this.db === 'postgres' && this.isSign('[')) this.subscript()
      else if (this.db === 'postgres' && this.isSign('.') && (isBracket || this.isSign(']', -1))) {
        this.at++
        if (!this.takeSign('*')) this.part()
      } else if (this.db === 'sqlserver' && isBracket && this.isSign('.')) {
        // `(select … for xml path, type).value('.', 'nvarchar(max)')`
        this.at++
        this.name('the name of a method or of a part')
        if (this.isSign('(')) this.inBrackets(() => this.arguments())
      } else if (this.take('collate')) {
        if (this.isMy && this.isKind('text')) this.at++
        else if (this.isMy && this.take('binary')) void 0
        else this.dotted('the name of a collation')
      } else if (this.is('at') && this.isAt(1, 'time', 'local') && !this.isMy) {
        if (!this.take('at', 'local')) {
          this.need('at', 'time', 'zone')
          this.unary()
        }
      } else if (this.db === 'oracle' && isBracket && this.is('day', 'year') && (this.isAt(1, 'to') || this.isSign('(', 1))) {
        // `(ended_at - started_at) day to second`
        this.at++
        if (this.isSign('(')) this.inBrackets(() => this.form())
        this.need('to')
        if (!this.takeOne('second', 'month')) this.wrong('SECOND or MONTH')
        if (this.isSign('(')) this.inBrackets(() => this.form())
      } else if (this.db === 'oracle' && this.isSign('(') && this.isSign('+', 1) && this.isSign(')', 2)) this.at += 3
      else return kind
      kind = 'value'
    }
  }

  protected subscript(): void {
    this.needSign('[')
    if (!this.isSign(':') && !this.isSign(']')) this.value()
    if (this.takeSign(':') && !this.isSign(']')) this.value()
    this.needSign(']')
  }

  protected primary(): Kind {
    const token = this.look()
    if (token.kind === 'number') {
      this.at++
      return 'value'
    }
    if (token.kind === 'param') {
      this.at++
      if (this.db === 'sqlserver') while (this.isSign('.') || this.isSign('(')) if (!this.takeSign('.')) this.inBrackets(() => this.arguments()); else this.name()
      if (this.isMy && this.takeSign(':=')) this.value()
      return 'value'
    }
    if (token.kind === 'text') {
      this.at++
      while (this.isKind('text') && (this.isMy || (this.db === 'postgres' && this.look().isNewLine))) this.at++
      return 'value'
    }
    if (this.isSign('(')) return this.brackets()
    if (token.kind === 'end' || token.kind === 'sign') return this.wrong('a value')
    if (token.kind === 'word') {
      const kind = this.special(token.text)
      if (kind) return kind
    }
    if (this.isSign('(', 1) && token.kind === 'word' && NO_BRACKETS[this.db].has(token.text)) {
      // `current_timestamp(3)`
      if (this.db === 'sqlserver' || !/time/.test(token.text) || this.isSign(')', 2)) {
        this.wrong(`${token.text.toUpperCase()} without brackets`, this.look(1))
      }
    }
    if (!this.isName()) {
      if (VALUES.has(token.text) && !this.isSign('(', 1)) {
        if ((token.text === 'level' && this.db !== 'oracle') || (this.db === 'sqlserver' && NOT_IN_SQL_SERVER.has(token.text))) return this.wrong('a value')
        this.at++
        return 'value'
      }
      if (this.isSign('(', 1) && !(this.db === 'sqlserver' && token.text !== 'exists' && !FUNCTIONS_OF_SQL_SERVER.has(token.text)) && !NO_FUNCTIONS[this.db].has(token.text) && (CALLED.has(token.text) || (this.db === 'postgres' && !NO_BARE_LABEL.has(token.text)))) {
        this.function()
        return ['contains', 'freetext', 'update'].includes(token.text) && this.db === 'sqlserver' ? 'condition' : 'value'
      }
      return this.wrong('a value')
    }
    if (this.db === 'sqlserver' && this.is('true', 'false') && !this.isSign('.', 1)) return this.wrong('a value. SQL Server has no TRUE and FALSE: write 1 or 0')
    this.reference()
    return 'value'
  }

  /** A column, or the call of a function. */
  protected reference(): void {
    const first = this.look()
    let parts = 1
    this.name('a value')
    while (this.isSign('.') || (this.db === 'sqlserver' && this.isSign('::'))) {
      this.at++
      if (this.takeSign('*')) return
      this.part()
      if (++parts > 3 && this.isMy) this.wrong('the end of the name. A column has at most the names of its database and of its table before it', this.look(-1))
    }
    this.link()
    if (this.isSign('(') && !(this.db === 'oracle' && this.isSign('+', 1) && this.isSign(')', 2))) {
      if (this.db === 'sqlserver' && parts === 1 && first.kind === 'word' && !FUNCTIONS_OF_SQL_SERVER.has(first.text)) {
        throw new SqlProblem(first.at, `SQL Server has no function with this name. ${INSTEAD_OF_FUNCTION[first.text] ?? 'One of your own has the name of its schema before it, such as dbo'}.`)
      }
      const isNone = parts === 1 && first.kind === 'word' && NO_FUNCTIONS[this.db].has(first.text)
      if (isNone && this.db !== 'postgres') throw new SqlProblem(first.at, `${first.text.toUpperCase()} is a word of ${SQL_DATABASE_NAMES[this.db]} and no function. ${INSTEAD_OF_WORD[first.text] ?? 'One of your own needs the name of its schema before it, or another name'}.`)
      this.call(parts === 1 && first.kind === 'word' ? first.text : '')
      // `numeric(3, 1) '1.5'`
      if (this.db === 'postgres' && first.kind === 'word' && this.isSign(')', -1) && this.isKind('text')) this.at++
      else if (isNone) throw new SqlProblem(first.at, `${first.text.toUpperCase()} is a kind of value in PostgreSQL and no function. Write CAST(… AS ${first.text}).`)
    } else if (first.kind === 'word' && parts === 1 && this.isKind('text') && this.db === 'postgres') this.at++ // `date '2026-01-31'`
  }

  protected function(): void {
    const first = this.look()
    const behindFirst = ++this.at
    while (this.takeSign('.')) this.part()
    this.call(first.kind === 'word' && this.at === behindFirst ? first.text : '')
  }

  /** From the opening bracket of a function on. */
  protected call(name: string): void {
    const from = this.look(-1)
    const open = this.at
    const isDistinct = this.isAt(1, 'distinct')
    this.deeper(() => this.inBrackets(() => this.arguments(name)))
    if (name !== '') this.counted(name, from, open)
    if (OVER_ROWS.has(name) && !(name === 'last_value' && this.db === 'mariadb') && !this.is('over', 'within', 'ignore', 'respect', 'filter') && !(this.is('from') && this.isAt(1, 'first', 'last')) && !this.isSign('.')) throw new SqlProblem(from.at, 'This function looks at rows around the current one, so it needs OVER (…) behind it.')
    let hasOver = false
    const isPercentile = this.db === 'sqlserver' && (name === 'percentile_cont' || name === 'percentile_disc')
    for (;;) {
      if (this.isMy && this.is('within') && !(this.db === 'mariadb' && name.startsWith('percentile_'))) this.wrong(`the end of the value. ${SQL_DATABASE_NAMES[this.db]} has no WITHIN GROUP: write GROUP_CONCAT(name ORDER BY name)`)
      if (this.isMy && this.is('over') && (this.isSign('(', 1) || this.isName(1)) && !OVER_OF_MYSQL.has(name)) this.wrong('the end of the value. This function takes no OVER')
      if (this.db === 'oracle' && this.is('within') && this.isAt(1, 'group') && !/^(?:listagg|percentile_\w+|rank|dense_rank|percent_rank|cume_dist|approx_\w+|)$/.test(name)) this.wrong('the end of the value. Write LISTAGG(name, \', \') WITHIN GROUP (ORDER BY name)')
      if (this.take('within', 'group')) this.inBrackets(() => (this.need('order', 'by'), this.ordered()))
      else if ((this.db === 'postgres' || (this.db === 'oracle' && this.isSign('(', 1) && this.isAt(2, 'where'))) && this.take('filter')) this.inBrackets(() => (this.need('where'), this.condition()))
      else if (this.db === 'oracle' && this.is('keep') && this.isSign('(', 1)) {
        this.at++
        this.inBrackets(() => {
          this.need('dense_rank')
          if (!this.takeOne('first', 'last')) this.wrong('FIRST or LAST')
          this.need('order', 'by')
          this.ordered()
        })
      } else if (this.db !== 'postgres' && this.db !== 'mariadb' && this.is('ignore', 'respect') && this.isAt(1, 'nulls')) {
        this.at += 2
        if (this.db !== 'oracle' && !this.is('over')) this.wrong('OVER')
      }
      else if (this.is('from') && this.isAt(1, 'first', 'last') && this.isAt(2, 'over', 'respect', 'ignore')) this.at += 2
      else if (this.is('over') && (this.isSign('(', 1) || this.isName(1))) {
        const over = this.look()
        hasOver = true
        this.at++
        if (isDistinct && this.db === 'sqlserver') throw new SqlProblem(over.at, 'SQL Server takes no DISTINCT together with OVER. Count in a query of its own.')
        if (!this.isSign('(')) this.name('the name of a window')
        else if (!this.window() && (this.db === 'sqlserver' || this.db === 'oracle') && OVER_ROWS.has(name) && !(this.db === 'oracle' && name.endsWith('_value'))) {
          throw new SqlProblem(over.at, `${name.toUpperCase()} needs an order in ${SQL_DATABASE_NAMES[this.db]}: write OVER (ORDER BY …).`)
        }
      } else if (this.db === 'sqlserver' && name === 'openjson' && this.is('with')) this.hints()
      else if (this.isMy && name === 'match' && this.take('against')) {
        this.inBrackets(() => {
          this.sum()
          this.form()
        })
      } else if (this.isSign('.') && (this.db === 'oracle' || this.db === 'sqlserver')) {
        // `x.getStringVal()`, `nodes.value(…)`
        this.at++
        if (this.takeSign('*')) return
        this.part()
        if (this.isSign('(')) this.inBrackets(() => this.arguments())
      } else {
        if (isPercentile && !hasOver) throw new SqlProblem(from.at, 'SQL Server takes this function only with OVER (PARTITION BY …) behind WITHIN GROUP (…).')
        return
      }
    }
  }

  protected arguments(name = ''): void {
    if (this.isSign(')')) return
    // most of what MySQL has for JSON are functions like others
    if (OWN_LANGUAGE.test(name) && name !== '' && !(this.isMy && name.startsWith('json_') && name !== 'json_table' && !(this.db === 'mysql' && name === 'json_value'))) return this.ownLanguage(name)
    switch (name) {
      case 'try_cast':
      case 'try_parse':
      case 'parse':
      case 'cast':
        if (name !== 'cast' && this.db !== 'sqlserver') break
        this.value()
        // `cast(a at time zone '+00:00' as datetime)`
        if (this.db === 'mysql' && this.take('at') && !this.take('local')) {
          this.need('time', 'zone')
          this.take('interval')
          this.at++
        }
        this.need('as')
        this.type('cast')
        if (this.db === 'mariadb' && this.take('collate')) this.at++
        return this.db === 'oracle' || name.endsWith('parse') ? this.form() : undefined
      case 'extract':
        if (this.isAt(1, 'from') && (this.db === 'postgres' || !this.isKind('text'))) {
          const unit = this.look().text
          if (this.isMy ? !(UNITS_OF_MYSQL.has(unit) || LONG_UNITS_OF_MYSQL.has(unit)) || unit === 'frac_second' : this.db === 'oracle' && !PARTS_OF_ORACLE.has(unit)) {
            this.wrong(this.isMy ? 'a unit of MySQL, such as YEAR. Write WEEKDAY(…) or DAYOFYEAR(…) for the number of a day, and UNIX_TIMESTAMP(…) for seconds' : "YEAR, MONTH, DAY, HOUR, MINUTE or SECOND. Write TO_CHAR(…, 'IW') for the week, and TO_CHAR(…, 'Q') for the quarter")
          }
          this.at += 2
          return this.value()
        }
        // `extract(document, '/a/b')` is about XML in Oracle
        if (this.db !== 'oracle' || this.isKind('text')) this.wrong(this.isKind('text') || this.isKind('word') ? 'FROM behind the unit, as in EXTRACT(YEAR FROM ordered_at)' : 'a unit, as in EXTRACT(YEAR FROM ordered_at)', this.isKind('text') && this.db !== 'postgres' ? this.look() : this.look(1))
        break
      case 'dateadd':
      case 'datediff':
      case 'datediff_big':
      case 'datepart':
      case 'datename':
      case 'datetrunc':
      case 'date_bucket':
        // the unit is a word of the language: `dateadd('day', …)` is a mistake
        if (this.db === 'sqlserver' && this.isSign(',', 1) && !this.isKind('name') && !(this.isKind('word') && UNITS_OF_SQL_SERVER.has(this.look().text))) this.wrong('a unit without quotes, such as day')
        break
      case 'timestampdiff':
      case 'timestampadd':
        if (this.isMy && !(this.isKind('word') && UNITS_OF_MYSQL.has(this.look().text.replace('sql_tsi_', '')))) this.wrong('a unit without quotes, such as DAY')
        break
      case 'date_add':
      case 'date_sub':
      case 'adddate':
      case 'subdate':
        if (!this.isMy) break
        this.value()
        this.needSign(',')
        if (this.is('interval')) return void this.interval(true)
        if (name.startsWith('date_')) this.wrong(`INTERVAL, as in ${name.toUpperCase()}(ordered_at, INTERVAL 7 DAY)`)
        return this.value()
      case 'position':
        if (this.db !== 'oracle' && this.db !== 'sqlserver') {
          this.sum()
          this.need('in')
          return this.value()
        }
        break
      case 'trim':
        if (this.takeOne('leading', 'trailing', 'both')) {
          if (!this.is('from') || this.db === 'sqlserver') this.value()
          if (this.db === 'postgres' && this.isSign(')')) return
          this.need('from')
          return this.value()
        }
        this.value()
        if (this.take('from')) return this.value()
        if (this.takeSign(',')) return this.list(() => this.value())
        return
      case 'substring':
      case 'substr':
      case 'mid':
      case 'overlay':
        // `similar 'a%g' escape '#'` is no comparison here
        if (this.db === 'postgres') this.sum()
        else this.value()
        if (this.db === 'postgres' && this.take('similar')) {
          this.value()
          this.need('escape')
          return this.value()
        }
        while (this.db !== 'sqlserver' && this.db !== 'oracle' && !(this.db === 'postgres' && name === 'substr') && this.takeOne('from', 'for', 'placing')) this.value()
        if (this.takeSign(',')) this.list(() => this.value())
        return
      case 'convert':
      case 'try_convert':
        if (this.db === 'sqlserver') {
          this.type('cast')
          this.needSign(',')
          this.value()
          return void (this.takeSign(',') && this.value())
        }
        if (this.isMy) {
          this.value()
          if (this.take('using')) return void this.at++
          this.needSign(',')
          return this.type('cast')
        }
        break
      case 'cursor':
      case 'multiset':
        if (this.db === 'oracle') return this.query()
        break
      case 'iif':
        this.condition()
        this.needSign(',')
        break
      default:
    }
    if (this.is('distinct') && ((this.isMy && !DISTINCT_OF_MYSQL.has(name) && !(this.db === 'mariadb' && name === 'json_arrayagg')) || name === 'coalesce' || name === 'nullif')) this.wrong('a value. This function takes no DISTINCT')
    this.takeOne('distinct', 'all', ...(this.db === 'oracle' ? ['unique'] : []))
    this.list(() => {
      if (this.isSign('*') && name !== 'count' && !((this.db === 'sqlserver' && ['count_big', 'checksum', 'binary_checksum'].includes(name)) || this.db === 'postgres' || (this.db === 'oracle' && name === 'approx_count'))) this.wrong('a value. Only COUNT takes *')
      if (this.takeSign('*')) return
      // the value that a function of SQL Server has for it
      if (this.db === 'sqlserver' && this.is('default') && (this.isSign(',', 1) || this.isSign(')', 1))) return void this.at++
      if (this.db === 'postgres') this.take('variadic')
      if ((this.isName() || (this.db === 'oracle' && this.isKind('word'))) && (this.db === 'postgres' || this.db === 'oracle') && (this.isSign('=>', 1) || (this.db === 'postgres' && this.isSign(':=', 1)))) this.at += 2
      this.value()
      // `lag(a ignore nulls, 1, 0)`
      if (this.db === 'oracle' && this.is('ignore', 'respect') && this.isAt(1, 'nulls')) this.at += 2
    })
    if (this.is('order') && this.isAt(1, 'by')) {
      if (this.db === 'sqlserver') this.wrong('the closing bracket ). SQL Server writes the order behind it: STRING_AGG(name, \', \') WITHIN GROUP (ORDER BY name)')
      if (this.isMy && name !== 'group_concat' && !(this.db === 'mariadb' && name === 'json_arrayagg')) this.wrong('the closing bracket ). Only GROUP_CONCAT takes an order')
      if (this.db === 'oracle' && name !== 'collect' && COUNT_ONE.has(name)) this.wrong('the closing bracket )')
      this.at += 2
      this.ordered()
    }
    if (this.isMy && this.take('separator')) this.at++
    if (this.db === 'mariadb' && this.take('limit')) {
      this.value()
      if (this.takeSign(',')) this.value()
    }
    if ((this.isMy || (this.db === 'oracle' && name !== 'convert')) && this.take('using')) this.at++
    if (this.db === 'oracle' && (this.take('on', 'overflow') || this.is('default'))) this.form()
  }

  /** Functions with words between their brackets, such as `json_value(a, '$.b' returning number)`. */
  protected ownLanguage(name: string): void {
    if (this.db !== 'sqlserver') {
      if (this.db === 'oracle' && name === 'json_object' && this.isKind('text') && this.isSign(',', 1)) this.wrong("VALUE behind the name, as in JSON_OBJECT('id' VALUE order_id)", this.look(1))
      return this.form()
    }
    if (name === 'json_value' || name === 'json_query') {
      this.value()
      if (this.takeSign(',')) this.value()
      if (this.is('returning', 'with', 'without', 'null', 'error', 'default')) this.wrong('the closing bracket ). SQL Server turns the value into another kind with CAST')
      return
    }
    if (name === 'json_object') {
      this.list(() => {
        this.sum()
        if (!this.isSign(':')) this.wrong("the sign : behind the name, as in JSON_OBJECT('id': order_id)")
        this.at++
        this.value()
      })
    }
    this.form()
  }

  /** True: it has an order, or the name of another window that may have one. */
  protected window(): boolean {
    let hasOrder = false
    this.deeper(() =>
      this.inBrackets(() => {
        if (this.isName() && !this.is('partition', 'rows', 'range', 'groups')) {
          this.at++
          hasOrder = true
        }
        if (this.take('partition')) {
          this.need('by')
          this.list(() => this.value())
        }
        if (this.take('order')) {
          this.need('by')
          this.ordered()
          hasOrder = true
        }
        if (this.is('rows', 'range', 'groups') && !hasOrder && (this.db === 'sqlserver' || this.db === 'oracle')) this.wrong('ORDER BY before the rows around the current one')
        if (!this.takeOne('rows', 'range', ...(this.db === 'sqlserver' || this.db === 'mariadb' ? [] : ['groups']))) return
        if (this.take('between')) {
          this.border()
          this.need('and')
        }
        this.border()
        if (this.db !== 'sqlserver' && this.take('exclude') && !this.take('no', 'others') && !this.take('current', 'row') && !this.takeOne('group', 'ties')) this.wrong('CURRENT ROW, GROUP, TIES or NO OTHERS')
      }),
    )
    return hasOrder
  }

  /** How many values stand between the brackets that open at `from`, when the database knows how many there have to be. */
  protected counted(name: string, { at }: Token, from: number): void {
    const count = countOf(this.db, name)
    if (!count) return
    let values = this.at - from > 2 ? 1 : 0
    for (let i = from, depth = 0; i < this.at - 1; i++) {
      const { kind, text } = this.tokens[i]!
      if (kind === 'sign') depth += text === '(' ? 1 : text === ')' ? -1 : 0
      if (depth !== 1) continue
      // `substring(a from 2 for 3)`
      if (kind === 'word' && ['from', 'for', 'using', 'as', 'in', 'order', 'separator', 'placing', 'default', 'on', 'over'].includes(text)) return
      if (kind === 'sign' && text === ',') values++
    }
    const [least, most] = count
    if (values >= least && values <= most) return
    const wanted = least === most ? (least === 0 ? 'no value' : least === 1 ? '1 value' : `${least} values`) : most === Infinity ? `at least ${least} value${least === 1 ? '' : 's'}` : `${least} to ${most} values`
    const hint = COUNT_HINTS[this.db]?.[name]
    throw new SqlProblem(at, `${name.toUpperCase()} takes ${wanted} in ${SQL_DATABASE_NAMES[this.db]}, and here ${values === 1 ? 'is 1' : `are ${values}`}.${hint ? ` ${hint}.` : ''}`)
  }

  protected border(): void {
    if (this.take('current', 'row')) return
    if (!this.take('unbounded')) {
      if ((this.db === 'mysql' || this.db === 'sqlserver') && !this.isKind('number') && !this.isKind('param') && !this.is('interval')) this.wrong('a number of rows, UNBOUNDED or CURRENT ROW')
      this.sum()
    }
    if (!this.takeOne('preceding', 'following')) this.wrong('PRECEDING or FOLLOWING')
  }

  protected brackets(): Kind {
    const from = this.at
    if (this.bracketQuery()) return this.db === 'sqlserver' ? 'value' : 'either'
    let kind: Kind = 'either'
    let count = 0
    this.deeper(() =>
      this.inBrackets(() =>
        this.list(() => {
          kind = this.expression()
          if (++count > 1 && this.db === 'sqlserver') this.wrong('the closing bracket )', this.tokens[from]!)
        }),
      ),
    )
    return kind
  }

  /** What has a form of its own. Null: it is a name or a function like others. */
  protected special(word: string): Kind | null {
    const isCall = this.isSign('(', 1)
    switch (word) {
      case 'case':
        this.at++
        return this.case()
      case 'exists':
        if (!isCall) return null
        this.at++
        if (!this.bracketQuery()) this.wrong('a query in brackets')
        return 'condition'
      case 'match':
        if (!this.isMy || isCall) return null
        this.at++
        this.list(() => this.dotted('the name of a column'))
        this.need('against')
        this.inBrackets(() => (this.sum(), this.form()))
        return 'value'
      case 'interval':
        return this.interval()
      case 'array':
        if (this.db !== 'postgres') return null
        this.at++
        if (this.isSign('(')) {
          if (!this.bracketQuery()) this.wrong('a query in brackets')
        } else this.array()
        return 'value'
      case 'collation':
        if (this.db !== 'postgres' || !this.take('collation', 'for')) return null
        this.inBrackets(() => this.value())
        return 'value'
      case 'next':
        if (!(this.isAt(1, 'value') && this.isAt(2, 'for')) || (this.db !== 'sqlserver' && this.db !== 'mariadb')) return null
        this.at += 3
        this.dotted('the name of a sequence')
        if (this.take('over')) this.window()
        return 'value'
      case 'date':
      case 'time':
      case 'timestamp':
      case 'datetime':
        if (this.db === 'sqlserver') return null
        if (this.isKind('text', 1)) {
          this.at += 2
          return 'value'
        }
        if (this.db === 'postgres' && (this.isAt(1, 'with', 'without') || isCall)) return this.typedText()
        return null
      default:
        // `double precision '1'`, `numeric(3, 1) '1.5'` and `pg_catalog.date '…'` are left to the names
        return null
    }
  }

  /** `timestamp with time zone '…'`. Without the text it is a function or a column. */
  protected typedText(): Kind | null {
    const from = this.at
    try {
      this.type()
      if (this.isKind('text')) {
        this.at++
        return 'value'
      }
    } catch (error) {
      // `date(now())`
      if (!(error instanceof SqlProblem)) throw error
    }
    this.at = from
    return null
  }

  protected array(): void {
    this.needSign('[')
    if (!this.isSign(']')) this.list(() => (this.isSign('[') ? this.array() : this.value()))
    this.needSign(']')
  }

  protected case(): Kind {
    let isCondition = true
    if (!this.is('when')) {
      this.value()
      isCondition = false
    }
    if (!this.is('when')) this.wrong('WHEN')
    while (this.take('when')) {
      if (isCondition) this.condition()
      else this.value()
      this.need('then')
      this.value()
    }
    if (this.take('else')) this.value()
    this.need('end')
    return 'value'
  }

  protected interval(isAdded = false): Kind | null {
    if (this.db === 'sqlserver') return null
    const from = this.at
    if (this.isMy) {
      // `interval(1, 2, 3)` is a function, and `interval (1 + 2) day` a length of time
      this.at++
      if (this.isSign('(')) {
        let count = 0
        if (!this.bracketQuery()) this.inBrackets(() => this.list(() => void (count++, this.value())))
        if (count > 1) return 'value'
        while (this.isOperator()) {
          this.at++
          this.unary()
        }
      } else this.value()
      if (!this.isKind('word') || !(UNITS_OF_MYSQL.has(this.look().text) || LONG_UNITS_OF_MYSQL.has(this.look().text)) || this.is('frac_second')) this.wrong('a unit, such as DAY')
      this.at++
      const before = this.tokens[from - 1]
      if (!isAdded && !this.isSign('+') && !(before?.kind === 'sign' && ['+', '-'].includes(before.text)) && before?.text !== 'range' && before?.text !== 'between' && before?.text !== 'and') this.wrong('the sign +. A length of time is added to a date, or taken from it: it is no value of its own')
      return 'value'
    }
    const isShort = this.db === 'postgres' && this.isSign('(', 1)
    // a column may have this name
    if (!this.isKind('text', isShort ? 4 : 1)) {
      if (this.isKind('number', 1)) this.wrong('a length of time in quotes, such as INTERVAL \'30 days\'', this.look(1))
      return null
    }
    this.at += isShort ? 5 : 2
    const unit = () => {
      const isThere = this.takeOne('year', 'month', 'day', 'hour', 'minute', 'second')
      if (isThere && this.isSign('(')) this.inBrackets(() => this.form())
      return isThere
    }
    const hasUnit = unit()
    if (!hasUnit && this.db === 'oracle') this.wrong('a unit, such as DAY')
    if (hasUnit && this.take('to') && !unit()) this.wrong('a unit, such as SECOND')
    return 'value'
  }

  /** The kind of a value, such as `numeric(10, 2)`, `double precision` or `timestamp with time zone`. */
  protected type(where: 'cast' | 'column' | 'other' = 'other'): void {
    const first = this.look()
    const name = first.text
    if (first.kind === 'name') this.dotted()
    else {
      if (first.kind !== 'word' || this.is('from', 'as', 'where', 'select', 'null') || (this.reserved.has(name) && !this.isMy && !MAY_BE_A_KIND[this.db]?.has(name))) this.wrong('a type, such as VARCHAR(100)')
      const isOwn = this.isSign('.', 1)
      const kinds = where === 'cast' ? CAST_KINDS[this.db] : where === 'column' ? COLUMN_KINDS[this.db] : null
      if (!isOwn && ((kinds && !kinds.has(name)) || (where !== 'other' && NO_KINDS[this.db]?.has(name)))) this.noKind(where === 'cast')
      if (this.db === 'mariadb' && where === 'cast' && this.isAt(1, 'precision')) this.wrong('the closing bracket ). Write DOUBLE alone', this.look(1))
      const needsPrecision = name === 'double' && (this.db === 'sqlserver' || this.db === 'oracle')
      if (needsPrecision && !this.isAt(1, 'precision')) this.noKind(where === 'cast')
      if (this.db === 'mysql' && where === 'cast' && this.is('double', 'real') && this.isSign('(', 1)) this.wrong('the closing bracket ). DOUBLE and REAL have no length in a CAST: write DECIMAL(10, 2)', this.look(1))
      this.at++
      while (this.takeSign('.')) this.part()
      const isInterval = name === 'interval'
      if (['double', 'national', 'character', 'char', 'nchar', 'binary', 'long', 'bit', 'varchar', 'signed', 'unsigned'].includes(name)) {
        while (!(this.isMy && this.is('character') && this.isAt(1, 'set')) && this.takeOne('precision', 'varying', 'character', 'char', 'varchar', 'text', 'large', 'object', 'raw', 'varbinary', 'integer', 'int')) if (this.isKind('sign') || this.isKind('end')) break
      }
      if (isInterval) while (this.takeOne('year', 'month', 'day', 'hour', 'minute', 'second', 'to') || (this.db === 'mariadb' && this.isKind('word') && LONG_UNITS_OF_MYSQL.has(this.look().text) && ++this.at > 0)) if (this.isSign('(')) this.inBrackets(() => this.form())
    }
    const hasLength = this.isSign('(')
    if (hasLength) {
      if (first.kind === 'word' && NO_LENGTH[this.db]?.has(name)) this.wrong(`the end of the type. ${name.toUpperCase()} has no length in ${SQL_DATABASE_NAMES[this.db]}`)
      const onlyNumbers = first.kind === 'word' && (this.db === 'postgres' ? LENGTH_IS_NUMBER.has(name) : this.isMy && name !== 'enum' && name !== 'set')
      this.inBrackets(() =>
        this.list(() => {
          if (this.db === 'postgres' || this.db === 'oracle') this.takeSign('-')
          if (!this.isKind('number') && (onlyNumbers || (!this.isKind('word') && !this.isKind('text') && !this.isKind('param') && !(this.db === 'oracle' && this.isSign('*'))))) this.wrong('a number')
          this.at++
          // `xml(content dbo.orders)`
          if (this.db === 'sqlserver' && name === 'xml' && this.isName()) this.dotted()
          this.takeOne('char', 'byte')
          if (name === 'float' && first.kind === 'word' && !this.isMy && this.isSign(',')) this.wrong('the closing bracket ). FLOAT has one number, and DECIMAL two')
        }),
      )
    }
    const isLong = name === 'varying' || this.look(-1).text === 'varying'
    if (!hasLength && first.kind === 'word' && where !== 'other' && (NEEDS_LENGTH[this.db].has(name) || (isLong && (this.isMy || this.db === 'oracle'))) && this.look(-1).text !== '.') this.wrong(`a length in brackets, as in ${name.toUpperCase()}(100)`)
    if (this.is('with', 'without') && (this.isAt(1, 'time') || (this.isAt(1, 'local') && this.isAt(2, 'time')))) {
      if (this.db === 'sqlserver') this.wrong('the end of the type. Write DATETIMEOFFSET for a time with its zone')
      if (this.isMy) this.wrong('the end of the type')
      this.at++
      this.take('local')
      this.need('time', 'zone')
    }
    if (this.isMy) {
      while (this.takeOne('unsigned', 'signed', 'zerofill', 'integer', ...(where === 'cast' ? ['array'] : [])));
      this.takeOne('ascii', 'unicode', 'byte')
      this.take('binary')
      if (this.take('character', 'set') || this.takeOne('charset')) this.at++
      this.take('binary')
    }
    if (this.db === 'postgres') {
      if (this.take('array')) void 0
      while (this.takeSign('[')) {
        if (this.isKind('number')) this.at++
        this.needSign(']')
      }
    }
  }

  protected noKind(isCast: boolean): never {
    const { at, text } = this.look()
    const instead = INSTEAD_OF_KIND[this.db][text]
    // in a table MySQL has the long forms too
    const hint = this.db === 'mysql' && !isCast ? { string: 'VARCHAR(255), or TEXT', number: 'DECIMAL(10, 2)' }[text] ?? instead : instead
    const wanted = `Here has to be a type ${isCast ? `to which ${SQL_DATABASE_NAMES[this.db]} turns a value` : `of ${SQL_DATABASE_NAMES[this.db]}`}, and there is ${instead ? text.toUpperCase() : 'another name'}.`
    throw new SqlProblem(at, `${wanted}${hint ? ` Write ${hint}.` : this.isMy && isCast ? ' Write SIGNED, UNSIGNED, DECIMAL(10, 2), CHAR(10), DATE, DATETIME, TIME, DOUBLE or JSON.' : ''}`)
  }

  /** True: nothing is left behind the functions of `with function …`. */
  protected withQueries(): boolean {
    this.need('with')
    if (this.db === 'sqlserver' && this.take('xmlnamespaces')) {
      this.inBrackets(() => this.form())
      if (!this.takeSign(',')) return false
    }
    if (this.db !== 'sqlserver' && this.db !== 'oracle') this.take('recursive')
    else if (this.is('recursive') && !this.isAt(1, 'as') && !this.isSign('(', 1)) this.wrong('the name of a query')
    if (this.db === 'oracle' && this.is('function', 'procedure')) {
      this.program()
      return true
    }
    this.list(() => {
      this.name('the name of a query')
      if (this.isSign('(')) this.columns()
      this.need('as')
      if (this.db === 'postgres') {
        this.take('not')
        this.take('materialized')
      }
      this.inBrackets(() => (this.db === 'postgres' && this.is('insert', 'update', 'delete', 'merge', 'with') ? this.statement() : this.inside(() => (this.db === 'oracle' && this.is('values') ? this.rows() : this.query()))))
      this.searchAndCycle()
    })
    return false
  }

  /** `search breadth first by a, b set place` and `cycle a, b set is_cycle using path`, behind a query that calls itself. */
  protected searchAndCycle(): void {
    if (this.db === 'mysql' || this.db === 'sqlserver') return
    if (this.db !== 'mariadb' && this.take('search')) {
      if (!this.takeOne('depth', 'breadth')) this.wrong('DEPTH or BREADTH')
      this.need('first', 'by')
      this.list(() => {
        this.name('the name of a column')
        if (this.db !== 'oracle') return
        this.takeOne('asc', 'desc')
        if (this.take('nulls') && !this.takeOne('first', 'last')) this.wrong('FIRST or LAST')
      })
      this.need('set')
      this.name('the name of a column')
    }
    if (!this.take('cycle')) return
    this.list(() => this.name('the name of a column'))
    if (this.db === 'mariadb') return this.need('restrict')
    this.need('set')
    this.name('the name of a column')
    if (this.db === 'oracle' ? (this.need('to'), true) : this.take('to')) {
      this.value()
      this.need('default')
      this.value()
    }
    if (this.db === 'postgres') {
      this.need('using')
      this.name('the name of a column')
    }
  }

  protected columns(): void {
    this.inBrackets(() => this.list(() => this.name('the name of a column')))
  }

  /** The rows behind VALUES. */
  protected rows(isOne = false): void {
    this.at++
    const row = () => {
      if (this.isMy) this.take('row')
      this.inBrackets(() => (this.isMy && this.isSign(')') ? undefined : this.list(() => void ((!this.isSign('(', 1) && this.take('default')) || this.value()))))
    }
    if (isOne) row()
    else this.list(row)
  }
}
