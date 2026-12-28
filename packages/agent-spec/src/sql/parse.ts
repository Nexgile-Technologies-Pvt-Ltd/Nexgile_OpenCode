/**
 * Reads a text in SQL as far as it takes to say whether the database would read it too. Queries, `insert`, `update`, `delete` and `merge` are read word by
 * word. Of the statements that make tables and other things only the form is looked at: their words differ in every version of a database.
 *
 * It does not know the tables and columns, so a name that is not there is no mistake here.
 */
import { type Token, tokensOf, SqlProblem } from './tokens.ts'
import { FUNCTIONS_OF_SQL_SERVER, NO_BARE_LABEL, RESERVED, SQL_DATABASE_NAMES, type SqlDatabase } from './words.ts'

/** SQL Server has no true or false as a value: `a > 1` is a condition, `a` is none. `either`: this parser does not know it. */
type Kind = 'value' | 'condition' | 'either'

const set = (words: string): ReadonlySet<string> => new Set(words.trim().split(/\s+/))

/** More of them inside each other is no text that somebody wrote. */
const MOST_LEVELS = 300

const COMPARES = set('= < > <= >= <> != !< !> ^= ~= <=>')
const JOINS = set('inner left right full cross natural')
const SETS = set('union intersect except minus')
/** Reserved words that are values without brackets. */
const VALUES = set('current_date current_time current_timestamp current_user current_role current_catalog current_schema session_user system_user localtime localtimestamp user utc_date utc_time utc_timestamp null true false level rownum rowid sysdate uid identitycol rowguidcol maxvalue')
/** Reserved words that are names of functions. */
const CALLED = set(
  'left right if replace insert repeat match char character mod values interval coalesce nullif convert database schema current_date current_time current_timestamp current_user current_role session_user system_user localtime localtimestamp user utc_date utc_time utc_timestamp grouping rank dense_rank row_number lag lead ntile first_value last_value nth_value percent_rank cume_dist default update contains freetext try_convert identity unique uid row exists json_table authorization binary collation varchar int decimal float lower upper trim date set key truncate openquery openrowset opendatasource openxml containstable freetexttable semantickeyphrasetable semanticsimilaritytable semanticsimilaritydetailstable',
)
const CAST_TO = set('signed unsigned binary char character nchar national date datetime time decimal dec json float double real year point linestring polygon multipoint multilinestring multipolygon geometrycollection')
const OVER_ROWS = set('row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value')
/** Functions whose words between the brackets are a language of their own. Only their brackets are looked at. */
const OWN_LANGUAGE = /^(?:xml\w*|json_\w+|jsonb?_table|treat|validate_conversion|cast_to\w*|weight_string|match_recognize|graph_table|vector_embedding|approx_\w+)$/
/** What may begin a statement of which only the form is looked at. */
const OTHERS: Readonly<Record<SqlDatabase, ReadonlySet<string>>> = {
  postgres: set('create alter drop grant revoke comment set reset show begin start commit end rollback abort savepoint release call do copy analyze analyse vacuum lock listen notify unlisten prepare execute deallocate declare fetch move close refresh reindex cluster checkpoint discard security reassign import load'),
  sqlserver: set('create alter drop grant revoke deny set use begin commit rollback save exec execute declare print if while return go raiserror throw waitfor open close fetch deallocate backup restore dbcc bulk disable enable kill goto break continue checkpoint reconfigure add'),
  mysql: set('create alter drop grant revoke rename set show use begin start commit rollback savepoint release call do lock unlock analyze optimize check repair load handler prepare execute deallocate flush kill reset signal resignal get install uninstall help xa declare'),
  mariadb: set('create alter drop grant revoke rename set show use begin start commit rollback savepoint release call do lock unlock analyze optimize check repair load handler prepare execute deallocate flush kill reset signal resignal get install uninstall help xa declare'),
  oracle: set('create alter drop grant revoke comment rename set begin commit rollback savepoint declare call lock analyze audit noaudit purge flashback associate disassociate administer'),
}
/** From here on it is a program with statements of its own. */
const PROGRAM = set('function procedure trigger package type event')
const TABLE_KINDS = set('table')
/** The first word of everything that can be made, changed or dropped in one of the five. A database knows some of them, and "drop it all" none. */
const THINGS = set(`
  access aggregate analytic application assembly asymmetric attribute audit authorization availability broker cast certificate cluster collation column constraint contract context conversion credential cryptographic database default
  dimension directory disk diskgroup domain edition encryption endpoint error event extension external flashback foreign fulltext function group hierarchy index indextype inmemory instance java json key language
  large library lockdown log logfile login mapping master materialized message mle network operator outline owned package partition pfile placement pluggable plan pmem policy prepare primary procedure proc
  profile property public publication queue remote resource restore role rollback route routine rule schema search security selective sequence server service session signature spatial spfile statistics
  subscription symmetric synonym system table tablespace text transform trigger type undo user view workload xml
`)
const WORDS_BEFORE_A_KIND = set('or replace alter ignore global local temporary temp unlogged external private public materialized recursive unique clustered nonclustered bitmap fulltext spatial force noforce editionable noneditionable definer invoker sql security algorithm merge temptable undefined shared duplicated sharded immutable blockchain json foreign columnstore online offline primary xml vector')

/** What a model takes from another database, and what is written here in its place. */
const INSTEAD: Readonly<Record<SqlDatabase, Readonly<Record<string, string>>>> = {
  postgres: { top: 'Write LIMIT 10 at the end in place of TOP 10', '[': 'Write a name in double quotes', ifnull: 'Write COALESCE', '?': 'Write a parameter as $1', ':': 'Write a parameter as $1' },
  sqlserver: {
    limit: 'Write TOP (10) after SELECT, or ORDER BY … OFFSET 0 ROWS FETCH NEXT 10 ROWS ONLY',
    '::': 'Write CAST(… AS …)',
    ilike: 'Write LIKE',
    conflict: 'Write MERGE',
    duplicate: 'Write MERGE',
    returning: 'Write OUTPUT inserted.…',
    using: 'Write ON with the two columns',
    ':': 'Write a parameter as @name',
    fetch: 'It needs ORDER BY … OFFSET 0 ROWS before FETCH NEXT 10 ROWS ONLY',
    nulls: 'Sort by CASE WHEN … IS NULL THEN 1 ELSE 0 END first',
    interval: 'Write DATEADD(day, -30, …)',
  },
  mysql: {
    top: 'Write LIMIT 10 at the end in place of TOP 10', '::': 'Write CAST(… AS …)', ilike: 'Write LIKE', fetch: 'Write LIMIT 10', first: 'Write LIMIT 10', conflict: 'Write ON DUPLICATE KEY UPDATE', full: 'There is no FULL JOIN: write a LEFT JOIN and a RIGHT JOIN with UNION',
    outer: 'There is no FULL OUTER JOIN: write a LEFT JOIN and a RIGHT JOIN with UNION', returning: 'Read the row again with a SELECT', nulls: 'Sort by … IS NULL first', ':': 'Write a parameter as ?',
  },
  mariadb: {
    top: 'Write LIMIT 10 at the end in place of TOP 10', '::': 'Write CAST(… AS …)', ilike: 'Write LIKE', conflict: 'Write ON DUPLICATE KEY UPDATE', outer: 'There is no FULL OUTER JOIN: write a LEFT JOIN and a RIGHT JOIN with UNION', nulls: 'Sort by … IS NULL first',
    ':': 'Write a parameter as ?', '->': 'Write JSON_EXTRACT or JSON_VALUE', '>': 'Write JSON_EXTRACT or JSON_VALUE',
  },
  oracle: {
    top: 'Write FETCH FIRST 10 ROWS ONLY at the end in place of TOP 10', limit: 'Write FETCH FIRST 10 ROWS ONLY', ':': 'Write CAST(… AS …)', ilike: 'Write UPPER(…) LIKE UPPER(…)', as: 'Write the short name of a table without AS', conflict: 'Write MERGE', duplicate: 'Write MERGE',
    '->': 'Write JSON_VALUE',
  },
}

class Parser {
  private readonly tokens: Token[]
  private readonly reserved: ReadonlySet<string>
  private readonly isMy: boolean
  private at = 0
  private level = 0
  /** What stands behind an opening bracket: where the query in it ends, or why it is none. So nothing is read twice for each bracket around it. */
  private readonly queries = new Map<number, { end: number } | { why: SqlProblem }>()

  private readonly db: SqlDatabase

  constructor(sql: string, db: SqlDatabase) {
    this.db = db
    this.tokens = tokensOf(sql, db)
    this.reserved = RESERVED[db]
    this.isMy = db === 'mysql' || db === 'mariadb'
  }

  // --- Words and signs ----------------------------------------------------------------------------------------------------

  private look(ahead = 0): Token {
    return this.tokens[Math.min(this.at + ahead, this.tokens.length - 1)]!
  }

  private is(...words: string[]): boolean {
    const { kind, text } = this.look()
    return kind === 'word' && words.includes(text)
  }

  private isAt(ahead: number, ...words: string[]): boolean {
    const { kind, text } = this.look(ahead)
    return kind === 'word' && words.includes(text)
  }

  private isSign(sign: string, ahead = 0): boolean {
    const { kind, text } = this.look(ahead)
    return kind === 'sign' && text === sign
  }

  private isKind(kind: Token['kind'], ahead = 0): boolean {
    return this.look(ahead).kind === kind
  }

  /** Takes these words when all of them stand here, one behind the other. */
  private take(...words: string[]): boolean {
    if (!words.every((word, i) => this.isAt(i, word))) return false
    this.at += words.length
    return true
  }

  private takeOne(...words: string[]): boolean {
    if (!this.is(...words)) return false
    this.at++
    return true
  }

  private takeSign(sign: string): boolean {
    if (!this.isSign(sign)) return false
    this.at++
    return true
  }

  private need(...words: string[]): void {
    if (!this.take(...words)) this.wrong(words.join(' ').toUpperCase())
  }

  private needSign(sign: string): void {
    if (!this.takeSign(sign)) this.wrong(sign === ')' ? 'the closing bracket )' : sign === '(' ? 'an opening bracket (' : `the sign ${sign}`)
  }

  private wrong(wanted: string, token = this.look()): never {
    const before = this.at > 0 ? this.tokens[this.at - 1]! : null
    const instead = INSTEAD[this.db]
    const own = (one: Token | null | undefined) => (one && (one.kind === 'word' || one.kind === 'sign') && Object.hasOwn(instead, one.text) ? instead[one.text]! : null)
    const hint = own(token) ?? (before?.text === 'as' ? null : own(before)) ?? (token.kind === 'word' ? own(this.tokens[this.tokens.indexOf(token) + 1]) : null)
    throw new SqlProblem(token.at, `Here has to be ${wanted}, and there is ${this.said(token)}.${hint ? ` This is ${SQL_DATABASE_NAMES[this.db]}. ${hint}.` : ''}`)
  }

  /** In words that hold nothing of the text but words of SQL: what is wrong is written down, and a value could stand there. */
  private said({ kind, text }: Token): string {
    if (kind === 'end') return 'the end of the text'
    if (kind === 'word') return this.reserved.has(text) || Object.hasOwn(INSTEAD[this.db], text) ? text.toUpperCase() : 'a name'
    if (kind === 'sign') return `the sign ${text}`
    return { name: 'a name in quotes', text: 'a text in quotes', number: 'a number', param: 'a parameter' }[kind]
  }

  private deeper<T>(read: () => T): T {
    if (++this.level > MOST_LEVELS) throw new SqlProblem(this.look().at, 'Too many brackets or conditions stand inside each other.')
    try {
      return read()
    } finally {
      this.level--
    }
  }

  /** One or more, with commas between them. */
  private list(read: () => void): void {
    do read()
    while (this.takeSign(','))
  }

  private inBrackets(read: () => void): void {
    this.needSign('(')
    read()
    this.needSign(')')
  }

  /** The words up to the closing bracket, or to the end of the statement: only brackets and commas are looked at. */
  private form(): void {
    const open: Token[] = []
    for (let last = this.look(-1); ; last = this.look(-1)) {
      const token = this.look()
      const isEnd = token.kind === 'end' || (token.kind === 'sign' && ((token.text === ';' && open.length === 0) || (token.text === ')' && open.length === 0)))
      if (last.kind === 'sign' && last.text === ',' && (isEnd || (token.kind === 'sign' && [',', ')'].includes(token.text)))) this.wrong('something behind the comma')
      if (isEnd) {
        if (open.length > 0) throw new SqlProblem(open.at(-1)!.at, 'This bracket has no closing one.')
        return
      }
      if (token.kind === 'sign') {
        if (token.text === '(') open.push(token)
        else if (token.text === ')') open.pop()
        else if (token.text === ',' && last.kind === 'sign' && last.text === '(') this.wrong('something before the comma')
      }
      this.at++
    }
  }

  /** Whether this word is a name here, and not a part of the language. */
  private isName(ahead = 0): boolean {
    const { kind, text } = this.look(ahead)
    return kind === 'name' || (kind === 'word' && !this.reserved.has(text))
  }

  private name(what = 'a name'): void {
    if (!this.isName()) this.wrong(what)
    this.at++
  }

  /** `schema.table`, and `database..table` in SQL Server. Behind a point PostgreSQL and MySQL take every word. */
  private dotted(what = 'a name'): void {
    this.name(what)
    while (this.isSign('.') || (this.db === 'sqlserver' && this.isSign('..'))) {
      this.at++
      if (this.db === 'sqlserver') while (this.takeSign('.'));
      this.part()
    }
    if (this.db === 'oracle' && this.isSign('@') && this.isName(1)) this.at += 2
  }

  private part(): void {
    if (this.isKind('word') && (this.db === 'postgres' || this.isMy)) this.at++
    else this.name()
  }

  // --- Statements ---------------------------------------------------------------------------------------------------------

  all(): void {
    if (this.tokens.length === 1) throw new SqlProblem(0, 'There is no SQL in this text.')
    let isFirst = true
    for (;;) {
      while (this.takeSign(';') || (this.db === 'oracle' && this.look().isNewLine && this.takeSign('/')));
      if (this.isKind('end')) {
        if (isFirst) throw new SqlProblem(0, 'There is no SQL in this text.')
        return
      }
      isFirst = false
      this.statement()
      if (this.isKind('end') || this.isSign(';')) continue
      if (this.db === 'oracle' && this.look().isNewLine && this.isSign('/')) continue
      // only SQL Server needs no sign between two statements, but before WITH
      if (this.db === 'sqlserver' && !this.is('with') && this.beginsStatement()) continue
      this.wrong('the end of the statement')
    }
  }

  private beginsStatement(): boolean {
    return this.is('select', 'insert', 'update', 'delete', 'merge', 'truncate', 'with') || (this.isKind('word') && OTHERS[this.db].has(this.look().text))
  }

  private statement(): void {
    if (this.is('with')) {
      this.withQueries()
      if (this.db !== 'oracle') {
        if (this.is('insert') && !this.isMy) return this.insert()
        if (this.is('update') && this.db !== 'mariadb') return this.update()
        if (this.is('delete') && this.db !== 'mariadb') return this.delete()
        if (this.is('merge') && !this.isMy) return this.merge()
      }
      // behind the functions of `with function …` nothing is left
      return this.isKind('end') ? undefined : this.query(true)
    }
    if (this.is('select', 'values', 'table') || this.isSign('(')) return this.query()
    if (this.is('insert')) return this.insert()
    if (this.isMy && this.is('replace')) return this.insert()
    if (this.is('update')) return this.update()
    if (this.is('delete')) return this.delete()
    if (this.is('merge') && !this.isMy) return this.merge()
    if (this.is('truncate')) {
      this.at++
      if (!this.takeOne('table') && !this.isMy && this.db !== 'postgres') this.wrong('TABLE')
      return this.names()
    }
    if (this.is('explain', 'describe', 'desc') && this.db !== 'sqlserver') return this.explain()
    if (!this.isKind('word') || !OTHERS[this.db].has(this.look().text)) {
      const isFence = this.isMy && this.look().kind === 'name'
      this.wrong(isFence ? 'the first word of a statement, without other signs around it' : 'the first word of a statement, such as SELECT')
    }
    if (this.is('create')) return this.create()
    if (this.is('drop', 'alter')) {
      const what = this.look().text
      this.at++
      while (this.isKind('word') && WORDS_BEFORE_A_KIND.has(this.look().text) && !THINGS.has(this.look().text)) this.at++
      if (!this.isKind('word') || !THINGS.has(this.look().text)) this.wrong(`what is ${what === 'drop' ? 'dropped' : 'changed'}, such as TABLE or VIEW`)
    }
    if (this.db === 'sqlserver' ? this.is('if', 'while') || (this.is('begin') && !this.isAt(1, 'tran', 'transaction', 'distributed')) : this.is('begin', 'declare', 'do')) return this.program()
    this.at++
    this.form()
  }

  private names(): void {
    this.list(() => this.dotted('the name of a table'))
    this.form()
  }

  private explain(): void {
    this.at++
    if (this.db === 'oracle') {
      this.need('plan')
      while (!this.is('for') && !this.isKind('end') && !this.isSign(';')) this.at++
      this.need('for')
      return this.statement()
    }
    if (this.isSign('(')) this.inBrackets(() => this.form())
    while (this.takeOne('analyze', 'analyse', 'verbose', 'extended', 'partitions', 'format') || (this.takeSign('=') && ++this.at > 0));
    if (this.beginsStatement() || this.is('values', 'table', 'replace') || this.isSign('(')) return this.statement()
    // MySQL describes a table in the same words
    if (!this.isMy) this.wrong('a statement')
    this.names()
  }

  /** A program has statements in its middle, and what is around them differs. The brackets have to fit. */
  private program(): void {
    let depth = 0
    for (; !this.isKind('end'); this.at++) {
      if (this.isSign('(')) depth++
      if (this.isSign(')') && --depth < 0) this.wrong('an opening bracket before this one')
    }
    if (depth > 0) this.wrong('a closing bracket )')
  }

  private create(): void {
    const from = this.at++
    for (;;) {
      if (this.isKind('word') && WORDS_BEFORE_A_KIND.has(this.look().text)) this.at++
      // DEFINER = root@localhost
      else if (this.isMy && this.isSign('=')) while (!this.isKind('end') && !this.isSign(';') && !(this.isKind('word') && (THINGS.has(this.look().text) || WORDS_BEFORE_A_KIND.has(this.look().text)))) this.at++
      else break
    }
    if (this.is('constraint') && this.isAt(1, 'trigger')) this.at++
    if (this.isKind('word') && PROGRAM.has(this.look().text) && !(this.is('type') && this.db === 'postgres')) return this.program()
    if (this.is('view')) {
      this.at++
      if (this.db === 'oracle' && this.is('log')) return this.form()
      this.take('if', 'not', 'exists')
      this.dotted('the name of the view')
      while (!this.is('as') && !this.isKind('end') && !this.isSign(';')) {
        if (this.isSign('(')) this.inBrackets(() => this.form())
        else this.at++
      }
      this.need('as')
      this.query()
      return void (this.is('with') && this.form())
    }
    if (this.is('index')) {
      while (!this.is('on') && !this.isKind('end') && !this.isSign(';')) this.at++
      this.need('on')
      this.dotted('the name of a table')
      return this.form()
    }
    if (this.isKind('word') && TABLE_KINDS.has(this.look().text)) return this.createTable()
    if (this.at > from + 1 && this.isKind('word') && THINGS.has(this.look(-1).text)) return this.form()
    if (!this.isKind('word') || !THINGS.has(this.look().text)) this.wrong('what is made, such as TABLE or VIEW')
    this.at++
    this.form()
  }

  private createTable(): void {
    this.at++
    this.take('if', 'not', 'exists')
    this.dotted('the name of the table')
    if (this.isSign('(') && !this.beginsQuery()) {
      this.inBrackets(() =>
        this.list(() => {
          const isRule = this.is('constraint', 'primary', 'foreign', 'unique', 'check', 'key', 'index', 'exclude', 'like', 'fulltext', 'spatial', 'period', 'partition', 'supplemental')
          if (!isRule) this.name('the name of a column')
          else this.at++
          // a column has a kind, but where the values of a query fill the table
          if (!isRule && !this.isKind('word') && !this.isKind('name') && !this.isSign(',') && !this.isSign(')')) this.wrong('the kind of the column')
          this.column()
        }),
      )
    }
    while (!this.is('as', 'select', 'with') && !this.isKind('end') && !this.isSign(';')) {
      if (this.isSign('(')) this.inBrackets(() => this.form())
      else this.at++
    }
    if (this.is('with') && !(this.isName(1) && (this.isAt(2, 'as') || this.isSign('(', 2)))) return this.form()
    if (this.takeOne('as') || this.is('select', 'with')) {
      this.query()
      this.form()
    }
  }

  /** The rest of one column, up to the comma or the closing bracket. */
  private column(): void {
    for (; !this.isKind('end') && !this.isSign(',') && !this.isSign(')') && !this.isSign(';'); ) {
      if (this.isSign('(')) this.inBrackets(() => this.form())
      else this.at++
    }
  }

  private withQueries(): void {
    this.need('with')
    this.take('recursive')
    if (this.db === 'oracle' && this.is('function', 'procedure')) return this.program()
    this.list(() => {
      this.name('the name of a query')
      if (this.isSign('(')) this.columns()
      this.need('as')
      if (this.db === 'postgres') {
        this.take('not')
        this.take('materialized')
      }
      this.inBrackets(() => (this.db === 'postgres' && this.is('insert', 'update', 'delete', 'merge') ? this.statement() : this.query()))
      // `search breadth first by …` and `cycle …`
      if (this.is('search', 'cycle') && this.db !== 'sqlserver') while (!this.isSign(',') && !this.is('select', 'insert', 'update', 'delete') && !this.isKind('end') && !this.isSign(')')) this.at++
    })
  }

  private columns(): void {
    this.inBrackets(() => this.list(() => this.name('the name of a column')))
  }

  private insert(): void {
    const isReplace = this.is('replace')
    this.at++
    if (this.db === 'sqlserver') this.top()
    if (this.isMy) while (this.takeOne('low_priority', 'delayed', 'high_priority', 'ignore'));
    if (this.db === 'oracle' && this.is('all', 'first', 'when')) return this.insertAll()
    if (!this.take('into') && (this.db === 'postgres' || this.db === 'oracle')) this.wrong('INTO')
    this.target()
    if (this.db === 'postgres' && this.take('as')) this.name()
    if (this.db === 'oracle' && this.isName() && !this.isSign('(')) this.at++
    if (this.take('partition')) this.inBrackets(() => this.form())
    if (this.db === 'sqlserver' && this.is('with')) this.hints()
    if (this.isSign('(') && !this.beginsQuery()) this.inBrackets(() => (this.isMy && this.isSign(')') ? undefined : this.list(() => this.assigned())))
    if (this.db === 'postgres' && this.takeOne('overriding')) {
      if (!this.takeOne('system', 'user')) this.wrong('SYSTEM or USER')
      this.need('value')
    }
    if (this.db === 'sqlserver') this.output()
    if (this.take('default', 'values')) {
      if (this.isMy || this.db === 'oracle') this.wrong('VALUES (…)')
    } else if (this.isMy && this.take('set')) this.assignments()
    else if (this.is('values') || (this.isMy && this.is('value'))) this.rows()
    else if (this.db === 'sqlserver' && this.is('exec', 'execute')) return this.form()
    else if (this.is('select', 'with', 'table') || this.isSign('(')) this.query()
    else this.wrong('VALUES or a query')

    if (this.isMy) {
      if (this.db === 'mysql' && this.take('as')) {
        this.name()
        if (this.isSign('(')) this.columns()
      }
      if (!isReplace && this.take('on')) {
        this.need('duplicate', 'key', 'update')
        this.assignments()
      }
    }
    if (this.db === 'postgres' && this.take('on')) this.conflict()
    this.returning()
  }

  private conflict(): void {
    this.need('conflict')
    if (this.take('on', 'constraint')) this.name()
    else if (this.isSign('(')) {
      this.inBrackets(() => this.form())
      if (this.take('where')) this.condition()
    }
    this.need('do')
    if (this.take('nothing')) return
    this.need('update', 'set')
    this.assignments()
    if (this.take('where')) this.condition()
  }

  private insertAll(): void {
    this.takeOne('all', 'first')
    const into = () => {
      this.need('into')
      this.target()
      if (this.isSign('(')) this.columns()
      if (this.is('values')) this.rows()
    }
    do {
      if (this.take('when')) {
        this.condition()
        this.need('then')
      } else this.take('else')
      into()
      while (this.is('into')) into()
    } while (this.is('when', 'else'))
    this.query()
  }

  /** The rows behind VALUES. */
  private rows(): void {
    this.at++
    this.list(() => {
      if (this.isMy) this.take('row')
      this.inBrackets(() => (this.isMy && this.isSign(')') ? undefined : this.list(() => void (this.take('default') || this.value()))))
    })
  }

  private update(): void {
    this.at++
    if (this.db === 'sqlserver') this.top()
    if (this.isMy) {
      while (this.takeOne('low_priority', 'ignore'));
      this.list(() => this.joined())
    } else {
      if (this.db === 'postgres') this.take('only')
      this.target()
      if (this.db === 'postgres') this.takeSign('*')
      if (this.db === 'sqlserver' && this.is('with')) this.hints()
      if (this.db !== 'sqlserver' && !this.is('set')) this.alias()
    }
    this.need('set')
    this.assignments()
    if (this.db === 'sqlserver') this.output()
    if (!this.isMy && this.take('from')) this.list(() => this.joined())
    this.end()
  }

  private assignments(): void {
    this.list(() => {
      if (this.isSign('(') && (this.db === 'postgres' || this.db === 'oracle')) this.inBrackets(() => this.list(() => this.assigned()))
      else if (this.isKind('param') && (this.db === 'sqlserver' || this.isMy)) this.at++
      else this.assigned()
      // `column.write(…)`
      if (this.db === 'sqlserver' && this.isSign('(')) return this.inBrackets(() => this.form())
      if (!this.isKind('sign') || !(this.isSign('=') || (this.isMy && this.isSign(':=')) || (this.db === 'sqlserver' && /^[-+*/%&|^]=$/.test(this.look().text)))) this.wrong('the sign =')
      this.at++
      if (this.db === 'sqlserver' && this.isName() && this.isSign('=', 1)) this.at += 2
      if (!(this.is('default') && !this.isSign('(', 1) && this.take('default'))) this.value()
    })
  }

  private assigned(): void {
    this.dotted('the name of a column')
    if (this.db === 'postgres') while (this.isSign('[')) this.subscript()
  }

  /** What stands behind the tables of UPDATE and DELETE. */
  private end(): void {
    if (this.take('where')) {
      if (this.take('current')) {
        this.need('of')
        this.at++
      } else this.condition()
    }
    if (this.isMy) {
      if (this.take('order', 'by')) this.ordered()
      if (this.take('limit')) this.value()
    }
    if (this.db === 'sqlserver' && this.take('option')) this.inBrackets(() => this.form())
    this.returning()
  }

  private returning(): void {
    if (this.db === 'mysql' || this.db === 'sqlserver') return
    if (this.takeOne('returning', ...(this.db === 'oracle' ? ['return'] : []))) {
      if (this.db === 'postgres' && this.is('with')) {
        this.at++
        this.inBrackets(() => this.form())
      }
      this.targets()
      if (this.db === 'oracle') {
        if (this.take('bulk')) this.need('collect')
        this.need('into')
        this.list(() => (this.isKind('param') ? void this.at++ : this.dotted()))
      }
    }
    if (this.db === 'oracle' && this.is('log')) this.form()
  }

  private output(): void {
    while (this.take('output')) {
      this.targets()
      if (this.take('into')) {
        this.target()
        if (this.isSign('(')) this.columns()
      }
    }
  }

  private delete(): void {
    this.at++
    if (this.db === 'sqlserver') this.top()
    if (this.isMy) while (this.takeOne('low_priority', 'quick', 'ignore'));
    const hasFrom = this.take('from')
    if (!hasFrom && this.db === 'postgres') this.wrong('FROM')
    if (this.isMy) return this.deleteMy(hasFrom)
    if (this.db === 'postgres') this.take('only')
    this.target()
    if (this.db === 'postgres') {
      this.takeSign('*')
      this.alias()
      if (this.take('using')) this.list(() => this.joined())
    } else if (this.db === 'sqlserver') {
      if (this.is('with')) this.hints()
      this.output()
      if (this.take('from')) this.list(() => this.joined())
    } else this.alias()
    this.end()
  }

  private deleteMy(hasFrom: boolean): void {
    let count = 0
    this.list(() => {
      count++
      this.name('the name of a table')
      while (this.takeSign('.')) if (!this.takeSign('*')) this.part()
    })
    if (hasFrom) {
      if (this.take('using')) this.list(() => this.joined())
      else if (count > 1) this.wrong('USING')
      else {
        this.alias()
        if (this.take('partition')) this.inBrackets(() => this.form())
      }
    } else {
      this.need('from')
      this.list(() => this.joined())
    }
    this.end()
  }

  private merge(): void {
    this.at++
    if (this.db === 'sqlserver') this.top()
    if (!this.take('into') && this.db !== 'sqlserver') this.wrong('INTO')
    if (this.db === 'postgres') this.take('only')
    this.target()
    if (this.db === 'sqlserver' && this.is('with')) this.hints()
    if (!this.is('using')) this.alias()
    this.need('using')
    this.factor()
    this.need('on')
    this.condition()
    if (!this.is('when')) this.wrong('WHEN MATCHED or WHEN NOT MATCHED')
    while (this.take('when')) this.mergeCase()
    if (this.db === 'sqlserver') {
      this.output()
      if (this.take('option')) this.inBrackets(() => this.form())
      if (!this.isSign(';')) this.wrong('the sign ; that ends every MERGE')
    } else this.returning()
  }

  private mergeCase(): void {
    this.take('not')
    this.need('matched')
    if (this.db !== 'oracle' && this.take('by') && !this.takeOne('target', 'source')) this.wrong('TARGET or SOURCE')
    if (this.db !== 'oracle' && this.take('and')) this.condition()
    this.need('then')
    if (this.take('update')) {
      this.need('set')
      this.assignments()
      if (this.db === 'oracle') {
        if (this.take('where')) this.condition()
        if (this.take('delete')) {
          this.need('where')
          this.condition()
        }
      }
    } else if (this.take('insert')) {
      if (this.isSign('(')) this.inBrackets(() => this.list(() => this.assigned()))
      if (this.db !== 'oracle' && this.take('default')) return this.need('values')
      if (!this.is('values')) this.wrong('VALUES')
      this.rows()
      if (this.db === 'oracle' && this.take('where')) this.condition()
    } else if (!(this.db !== 'oracle' && this.take('delete')) && !(this.db === 'postgres' && this.take('do', 'nothing'))) this.wrong('UPDATE SET, INSERT or DELETE')
  }

  // --- Queries ------------------------------------------------------------------------------------------------------------

  /** Whether the brackets that begin here hold a query. */
  private beginsQuery(): boolean {
    let ahead = 0
    while (this.isSign('(', ahead)) ahead++
    return ahead > 0 && this.isAt(ahead, 'select', 'with', 'values', 'table') && !(this.isAt(ahead, 'values') && (this.isSign('(', ahead + 1) ? this.isMy : false)) && !(this.isAt(ahead, 'table') && this.db !== 'postgres' && this.db !== 'mysql')
  }

  /** `(query)`, when it is one. False: nothing is read, and it is something else. */
  private bracketQuery(): boolean {
    if (!this.beginsQuery()) return false
    const from = this.at
    const known = this.queries.get(from)
    if (known) {
      if ('why' in known) return false
      this.at = known.end
      return true
    }
    try {
      this.deeper(() => this.inBrackets(() => this.query()))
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

  private query(isBehindWith = false): void {
    if (!isBehindWith && this.is('with')) this.withQueries()
    let hasTop = this.operand()
    while (this.isKind('word') && SETS.has(this.look().text)) {
      if (this.is('minus') !== (this.db === 'oracle' && this.is('minus'))) this.wrong('the end of the query')
      this.at++
      this.takeOne('all', 'distinct')
      hasTop = this.operand() || hasTop
    }
    this.tail(hasTop)
  }

  /** True: it has TOP. */
  private operand(): boolean {
    if (this.isSign('(')) {
      this.deeper(() => this.inBrackets(() => this.query()))
      return false
    }
    if (this.is('select')) return this.select()
    if (this.is('values') && this.db !== 'oracle' && this.db !== 'sqlserver') this.rows()
    else if (this.take('table') && (this.db === 'postgres' || this.db === 'mysql')) this.dotted('the name of a table')
    else this.wrong('SELECT')
    return false
  }

  private tail(hasTop: boolean): void {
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
          if (!(this.db === 'postgres' && this.take('all'))) this.value()
          if (this.isMy && this.takeSign(',')) this.value()
          else if (this.isMy && this.take('offset')) this.value()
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
      if (hasOrder && this.level > 0 && !hasTop && !hasRows && !isFor) throw new SqlProblem(orderAt.at, 'SQL Server takes ORDER BY inside of a query only together with TOP, OFFSET or FOR XML.')
      return
    }
    while (this.is('for', 'lock') && !(this.is('lock') && !this.isMy)) this.locks()
    if (this.isMy && this.take('into')) this.form()
  }

  private fetch(): void {
    this.need('fetch')
    if (!this.takeOne('first', 'next')) this.wrong('FIRST or NEXT')
    if (!this.is('row', 'rows')) this.sum()
    if (this.db === 'oracle') this.take('percent')
    if (!this.takeOne('row', 'rows')) this.wrong('ROWS')
    if (this.db !== 'sqlserver' && this.take('with')) return this.need('ties')
    this.need('only')
  }

  private locks(): void {
    if (this.take('lock')) return this.need('in', 'share', 'mode')
    this.need('for')
    if (this.db === 'postgres') this.take('no')
    if (this.db === 'postgres') this.take('key')
    if (!this.takeOne('update', ...(this.db === 'oracle' ? [] : ['share']))) this.wrong('UPDATE')
    if (this.take('of')) this.list(() => this.dotted())
    if (this.take('nowait') || this.take('skip', 'locked')) return
    if (this.db !== 'postgres' && this.db !== 'mysql' && this.take('wait')) this.value()
  }

  private top(): boolean {
    if (!this.take('top')) return false
    if (this.isSign('(')) this.inBrackets(() => this.value())
    else if (this.isKind('number') || this.isKind('param')) this.at++
    else this.wrong('a number of rows, such as TOP (10)')
    this.take('percent')
    this.take('with', 'ties')
    return true
  }

  private select(): boolean {
    this.need('select')
    if (this.isMy) while (this.takeOne('high_priority', 'straight_join', 'sql_small_result', 'sql_big_result', 'sql_buffer_result', 'sql_no_cache', 'sql_cache', 'sql_calc_found_rows', 'distinct', 'distinctrow', 'all'));
    else if (this.take('distinct')) {
      if (this.db === 'postgres' && this.take('on')) this.inBrackets(() => this.list(() => this.value()))
    } else this.takeOne('all', ...(this.db === 'oracle' ? ['unique'] : []))
    const hasTop = this.db === 'sqlserver' && this.top()
    this.targets()
    if (this.take('into')) {
      if (this.isMy) while (!this.is('from') && !this.isKind('end') && !this.isSign(';')) this.at++
      else {
        if (this.db === 'postgres') while (this.takeOne('temporary', 'temp', 'unlogged', 'table'));
        this.list(() => (this.isKind('param') ? void this.at++ : this.target()))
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
    if (this.db === 'oracle' && this.is('model')) this.form()
    if (this.db !== 'oracle' && this.db !== 'mariadb' && this.take('window')) {
      this.list(() => {
        this.name('the name of a window')
        this.need('as')
        this.window()
      })
    }
    return hasTop
  }

  private hierarchy(): void {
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

  private targets(): void {
    let count = 0
    this.list(() => {
      const isAll = this.isSign('*')
      if (isAll && count > 0 && this.isMy) this.wrong('a column. MySQL takes * only as the first one: write the name of the table before it')
      count++
      if (isAll) {
        this.at++
        if (this.db === 'oracle' && this.isSign(',')) this.wrong('FROM. Beside other columns, * needs the name of the table before it')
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
  private label(): void {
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
  private isEndWord(): boolean {
    const { kind, text } = this.look()
    if (kind !== 'word') return false
    if (this.beginsJoin()) return true
    if (SETS.has(text)) return this.isAt(1, 'select', 'all', 'distinct', 'with', 'values') || this.isSign('(', 1)
    if (['pivot', 'unpivot', 'match_recognize'].includes(text)) return this.isSign('(', 1) || this.isAt(1, 'include', 'exclude', 'xml')
    if (text === 'offset' || text === 'fetch') return !this.isSign(',', 1) && !this.isSign(')', 1) && !this.isKind('end', 1) && !this.isAt(1, 'where', 'on', 'join', 'order')
    if (this.db === 'oracle') return (text === 'model' && this.look(1).kind === 'word') || (text === 'log' && this.isAt(1, 'errors')) || (['sample', 'partition', 'subpartition'].includes(text) && this.isSign('(', 1)) || (text === 'returning' || text === 'return')
    if (this.db === 'mysql' || this.db === 'mariadb') return text === 'returning' && this.db === 'mariadb'
    return text === 'output' && this.db === 'sqlserver'
  }

  private grouped(): void {
    this.need('by')
    if (this.db === 'postgres') this.takeOne('all', 'distinct')
    if (this.db === 'sqlserver') this.take('all')
    this.list(() => this.group())
    if (this.take('with') && ((!this.isMy && this.db !== 'sqlserver') || !this.takeOne('rollup', 'cube'))) this.wrong('ROLLUP')
  }

  private group(): void {
    if (this.take('grouping', 'sets')) return this.inBrackets(() => this.list(() => this.group()))
    if (this.is('rollup', 'cube') && this.isSign('(', 1)) {
      this.at++
      return this.inBrackets(() => this.list(() => this.value()))
    }
    if (this.isSign('(') && this.isSign(')', 1)) this.at += 2
    else this.value()
    if (this.isMy) this.takeOne('asc', 'desc')
  }

  private ordered(): void {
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
  private target(): void {
    if (this.db === 'sqlserver' && this.isKind('param')) return void this.at++
    if (this.db === 'oracle' && this.bracketQuery()) return
    if (this.db === 'sqlserver' && this.is('openquery', 'openrowset')) return this.function()
    this.dotted('the name of a table')
    if (this.db === 'oracle' && this.is('partition', 'subpartition')) {
      this.at++
      this.inBrackets(() => this.form())
    }
  }

  private beginsJoin(): boolean {
    if (this.is('join')) return true
    if (this.is('straight_join')) return this.isMy
    if (this.is('outer', 'cross') && this.isAt(1, 'apply')) return !this.isMy
    if (!this.isKind('word') || !JOINS.has(this.look().text)) return false
    // elsewhere FULL is no word of the language, and a table may have it as its short name
    if (this.is('full') && this.isMy) return false
    const hints = this.db === 'sqlserver' ? ['loop', 'hash', 'merge', 'remote'] : []
    return this.isAt(1, 'join', 'outer', 'inner', 'left', 'right', 'full', ...hints)
  }

  /** Takes the words of a join. Null: none begins here. */
  private join(): { needsOn: boolean; takesOn: boolean; isApply: boolean } | null {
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

  private joined(): void {
    this.factor()
    this.joins()
  }

  private joins(): void {
    for (let join = this.join(); join; join = this.join()) {
      this.factor()
      if (!join.takesOn) continue
      // `a join b join c on … on …`
      if (!this.is('on', 'using') && join.needsOn) this.deeper(() => this.joins())
      if (this.take('on')) this.condition()
      else if (this.db !== 'sqlserver' && this.take('using')) {
        this.columns()
        if (this.db === 'postgres' && this.take('as')) this.name()
      } else if (join.needsOn) this.wrong('ON with a condition')
    }
  }

  private factor(): void {
    if (this.db === 'postgres' && this.take('only')) {
      if (this.isSign('(')) this.inBrackets(() => this.dotted())
      else this.dotted()
      return void this.alias()
    }
    const isLateral = this.db !== 'sqlserver' && this.db !== 'mariadb' && this.take('lateral')
    if (this.isSign('(')) {
      const isRows = this.isAt(1, 'values') && this.db !== 'mysql' && this.db !== 'mariadb'
      if (isRows || this.bracketQuery()) {
        if (isRows) this.inBrackets(() => (this.db === 'postgres' ? this.query() : this.rows()))
        const hasName = this.pivots() || this.alias(true)
        // Oracle and the newest PostgreSQL need none
        if (!hasName && (this.db === 'sqlserver' || this.isMy)) this.wrong('a short name for the query before this')
        if (hasName) this.pivots()
        return
      }
      this.deeper(() => this.inBrackets(() => this.list(() => this.joined())))
      this.pivots()
      return void (this.db !== 'sqlserver' && this.alias())
    }
    if (this.isKind('param') && this.db === 'sqlserver') {
      this.at++
      while (this.takeSign('.')) this.name()
      if (this.isSign('(')) this.inBrackets(() => this.arguments())
      this.alias(true)
      return
    }
    if (this.db === 'postgres' && this.take('rows', 'from')) this.inBrackets(() => this.list(() => this.function()))
    else if (this.isCall()) this.function()
    else if (isLateral && this.db !== 'oracle') this.wrong('a query in brackets')
    else if (this.db === 'oracle' && this.is('table', 'the') && this.isSign('(', 1)) {
      this.at++
      this.inBrackets(() => (this.beginsQuery() || this.is('select') ? this.query() : this.value()))
    } else {
      this.dotted('the name of a table')
      if (this.db === 'postgres') this.takeSign('*')
      if ((this.isMy || this.db === 'oracle') && this.takeOne('partition', 'subpartition')) this.inBrackets(() => this.form())
    }
    this.beforeAlias()
    this.alias(true)
    this.behindAlias()
    this.pivots()
  }

  private isCall(): boolean {
    let ahead = 0
    if (this.is('json_table', 'xmltable', 'unnest', 'openjson', 'openquery', 'openrowset', 'openxml', 'opendatasource', 'containstable', 'freetexttable')) return this.isSign('(', 1)
    while (this.isName(ahead) && this.isSign('.', ahead + 1)) ahead += 2
    return this.isName(ahead) && this.isSign('(', ahead + 1)
  }

  private beforeAlias(): void {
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
        this.inBrackets(() => this.value())
      }
    }
    if ((this.db === 'sqlserver' || this.db === 'mariadb') && this.is('for') && this.isAt(1, 'system_time')) this.systemTime()
  }

  private systemTime(): void {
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

  private behindAlias(): void {
    if (this.db === 'sqlserver' && this.is('with') && this.isSign('(', 1)) this.hints()
    if ((this.db === 'postgres' || this.db === 'sqlserver') && this.take('tablesample')) {
      this.takeOne('bernoulli', 'system')
      this.inBrackets(() => this.form())
      if (this.take('repeatable')) this.inBrackets(() => this.form())
    }
    if (this.isMy) {
      while (this.is('use', 'force', 'ignore') && this.isAt(1, 'index', 'key')) {
        this.at += 2
        if (this.take('for') && !this.takeOne('join') && !this.take('order', 'by') && !this.take('group', 'by')) this.wrong('JOIN, ORDER BY or GROUP BY')
        this.inBrackets(() => (this.isSign(')') ? undefined : this.list(() => void (this.take('primary') || this.name('the name of an index')))))
        this.takeSign(',')
      }
    }
  }

  private hints(): void {
    this.need('with')
    this.inBrackets(() => this.form())
  }

  /** `pivot (…) name`, one behind the other. */
  private pivots(): boolean {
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
  private pivot(): void {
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
        if (this.is('select', 'any')) return this.form()
        this.value()
        this.label()
      }),
    )
  }

  /** True: there is one. */
  private alias(hasColumns = false): boolean {
    if (this.is('as') && this.db !== 'oracle') {
      this.at++
      if (this.db === 'postgres' && this.isSign('(')) this.inBrackets(() => this.form())
      else this.name('a short name')
    } else if (this.is('as') || !this.isName() || this.isEndWord() || (this.db === 'postgres' && this.is('returning'))) return false
    else this.at++
    // `t(a, b)`, and in PostgreSQL `t(a int, b text)`
    if (this.isSign('(') && hasColumns) this.inBrackets(() => (this.db === 'postgres' ? this.form() : this.list(() => this.name('the name of a column'))))
    return true
  }

  // --- Values and conditions ----------------------------------------------------------------------------------------------

  private condition(): void {
    const from = this.look()
    if (this.expression() !== 'value' || this.db !== 'sqlserver') return
    throw new SqlProblem(from.at, 'Here has to be a condition, such as a = 1. SQL Server takes no value as true or false.')
  }

  private value(): void {
    const from = this.look()
    if (this.expression() !== 'condition' || this.db !== 'sqlserver') return
    throw new SqlProblem(from.at, 'Here has to be a value, and this is a condition. In SQL Server write CASE WHEN … THEN 1 ELSE 0 END.')
  }

  private expression(): Kind {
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

  private isTrue(kind: Kind): void {
    if (this.db === 'sqlserver' && kind === 'value') throw new SqlProblem(this.look(-1).at, 'Here ends a value, and AND, OR and NOT need a condition, such as a = 1.')
  }

  private term(): Kind {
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

  private predicate(): Kind {
    let kind = this.sum()
    let compared = false
    for (;;) {
      if (this.isKind('sign') && COMPARES.has(this.look().text) && (this.look().text !== '<=>' || this.isMy)) {
        // `a = b = c` has a meaning in MySQL alone
        if (compared && !this.isMy) this.wrong('AND, OR or the end of the condition')
        this.at++
        compared = true
        if (this.is('any', 'some', 'all') && this.isSign('(', 1)) {
          this.at++
          this.setOf()
        } else this.sum()
      } else if (this.take('is')) {
        this.take('not')
        if (this.take('distinct')) {
          this.need('from')
          this.sum()
        } else if (this.db === 'postgres' && this.takeOne('nfc', 'nfd', 'nfkc', 'nfkd', 'normalized')) this.take('normalized')
        else if (this.db !== 'sqlserver' && this.takeOne('json')) {
          while (this.takeOne('value', 'scalar', 'array', 'object', 'with', 'without', 'unique', 'keys', 'strict', 'lax'));
          if (this.isSign('(')) this.inBrackets(() => this.form())
        } else if (this.db === 'oracle' && this.takeOne('empty', 'nan', 'infinite', 'dangling')) void 0
        else if (this.db === 'oracle' && this.take('a', 'set')) void 0
        else if (this.db === 'postgres' && this.takeOne('document')) void 0
        else if (!this.takeOne('null', ...(this.db === 'sqlserver' ? [] : ['true', 'false', 'unknown']))) this.wrong('NULL')
      } else if (this.db === 'postgres' && this.takeOne('isnull', 'notnull')) void 0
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
  private matches(): boolean {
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
        this.setOf()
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

  /** `(1, 2)` or `(select …)`. */
  private setOf(): void {
    if (this.bracketQuery()) return
    this.inBrackets(() => this.list(() => this.value()))
  }

  private sum(): Kind {
    let kind = this.unary()
    while (this.isOperator()) {
      if (this.db === 'sqlserver' && kind === 'condition') this.wrong('AND, OR or the end of the condition')
      this.at++
      if (this.db === 'postgres' && this.is('any', 'some', 'all') && this.isSign('(', 1)) {
        this.at++
        this.setOf()
      } else this.unary()
      kind = 'value'
    }
    return kind
  }

  private isOperator(): boolean {
    const { kind, text } = this.look()
    if (this.isMy && kind === 'word' && (text === 'div' || text === 'mod')) return true
    if (kind !== 'sign') return false
    if (this.db === 'postgres') {
      if (text === 'operator') return true
      return /^[-+*/<>=~!@#%^&|`?]+$/.test(text) && !COMPARES.has(text)
    }
    if (this.db === 'mysql' && (text === '->' || text === '->>')) return true
    if (this.db === 'oracle') return ['+', '-', '*', '/', '||', '%'].includes(text) || (text === '|' && this.isSign('|', 1))
    return ['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', ...(this.db === 'sqlserver' ? ['||'] : [])].includes(text)
  }

  private unary(): Kind {
    let signs = 0
    while (this.isSign('-') || this.isSign('+') || this.isSign('~') || (this.db === 'postgres' && this.isKind('sign') && /^(?:@|\|\/|\|\|\/|!!|@-@|@@|#|\?-|\?\||[-+]+|~)$/.test(this.look().text)) || (this.isMy && (this.isSign('!') || (this.is('binary') && !this.isSign('(', 1)))) || (this.db === 'oracle' && (this.is('prior', 'connect_by_root') || (this.is('unique', 'distinct') && !this.isSign('(', 1))))) {
      const isSign = this.isKind('sign')
      this.at++
      if (++signs > MOST_LEVELS || (this.db === 'oracle' && isSign && this.isKind('sign') && !this.isSign('('))) this.wrong('a value')
    }
    const isBracket = this.isSign('(')
    let kind = this.primary()
    if (signs > 0) kind = 'value'
    for (;;) {
      if (this.db === 'postgres' && this.takeSign('::')) this.type()
      else if (this.db === 'postgres' && this.isSign('[')) this.subscript()
      else if (this.db === 'postgres' && this.isSign('.') && (isBracket || this.isSign(')', -1))) {
        this.at++
        if (!this.takeSign('*')) this.part()
      } else if (this.db === 'sqlserver' && isBracket && this.isSign('.')) {
        // `(select … for xml path, type).value('.', 'nvarchar(max)')`
        this.at++
        this.name('the name of a method')
        this.inBrackets(() => this.arguments())
      } else if (this.take('collate')) {
        if (this.isMy && this.isKind('text')) this.at++
        else if (this.isMy && this.take('binary')) void 0
        else this.dotted('the name of a collation')
      } else if (this.is('at') && this.isAt(1, 'time', 'local') && !this.isMy) {
        if (!this.take('at', 'local')) {
          this.need('at', 'time', 'zone')
          this.unary()
        }
      } else if (this.db === 'oracle' && this.isSign('(') && this.isSign('+', 1) && this.isSign(')', 2)) this.at += 3
      else return kind
      kind = 'value'
    }
  }

  private subscript(): void {
    this.needSign('[')
    if (!this.isSign(':') && !this.isSign(']')) this.value()
    if (this.takeSign(':') && !this.isSign(']')) this.value()
    this.needSign(']')
  }

  private primary(): Kind {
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
    if (!this.isName()) {
      if (VALUES.has(token.text) && !this.isSign('(', 1)) {
        if (token.text === 'level' && this.db !== 'oracle') return this.wrong('a value')
        this.at++
        return 'value'
      }
      if (this.isSign('(', 1) && (CALLED.has(token.text) || (this.db === 'postgres' && !NO_BARE_LABEL.has(token.text)))) {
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
  private reference(): void {
    const first = this.look()
    let parts = 1
    this.name('a value')
    while (this.isSign('.') || (this.db === 'sqlserver' && this.isSign('::'))) {
      this.at++
      if (this.takeSign('*')) return
      this.part()
      parts++
    }
    if (this.db === 'oracle' && this.isSign('@') && this.isName(1)) this.at += 2
    if (this.isSign('(') && !(this.db === 'oracle' && this.isSign('+', 1) && this.isSign(')', 2))) {
      if (this.db === 'sqlserver' && parts === 1 && first.kind === 'word' && !FUNCTIONS_OF_SQL_SERVER.has(first.text)) {
        throw new SqlProblem(first.at, `SQL Server has no function with this name. ${INSTEAD_OF_FUNCTION[first.text] ?? 'One of your own has the name of its schema before it, such as dbo'}.`)
      }
      this.call(parts === 1 ? first.text : '')
    } else if (first.kind === 'word' && parts === 1 && this.isKind('text') && this.db === 'postgres') this.at++ // `date '2026-01-31'`
  }

  private function(): void {
    const first = this.look()
    this.at++
    while (this.takeSign('.')) this.part()
    this.call(first.kind === 'word' && this.isSign('(', -2) === false ? this.look(-1).text : '')
  }

  /** From the opening bracket of a function on. */
  private call(name: string): void {
    const from = this.look(-1)
    this.deeper(() => this.inBrackets(() => this.arguments(name)))
    if (OVER_ROWS.has(name) && !this.is('over', 'within', 'ignore', 'respect', 'from', 'filter') && !this.isSign('.')) throw new SqlProblem(from.at, 'This function looks at rows around the current one, so it needs OVER (…) behind it.')
    for (;;) {
      if (this.take('within', 'group')) this.inBrackets(() => (this.need('order', 'by'), this.ordered()))
      else if (this.db === 'postgres' && this.take('filter')) this.inBrackets(() => (this.need('where'), this.condition()))
      else if (this.db === 'oracle' && this.is('keep') && this.isSign('(', 1)) {
        this.at++
        this.inBrackets(() => {
          this.need('dense_rank')
          if (!this.takeOne('first', 'last')) this.wrong('FIRST or LAST')
          this.need('order', 'by')
          this.ordered()
        })
      } else if (this.is('ignore', 'respect') && this.isAt(1, 'nulls')) this.at += 2
      else if (this.is('from') && this.isAt(1, 'first', 'last') && this.isAt(2, 'over', 'respect', 'ignore')) this.at += 2
      else if (this.is('over') && (this.isSign('(', 1) || this.isName(1))) {
        this.at++
        if (this.isSign('(')) this.window()
        else this.name('the name of a window')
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
      } else return
    }
  }

  private arguments(name = ''): void {
    if (this.isSign(')')) return
    if (OWN_LANGUAGE.test(name) && name !== '') return this.form()
    switch (name) {
      case 'cast':
      case 'try_cast':
      case 'safe_cast':
      case 'parse':
      case 'try_parse':
        this.value()
        this.need('as')
        this.type(true)
        return this.db === 'oracle' || name.endsWith('parse') ? this.form() : undefined
      case 'extract':
        if (this.isAt(1, 'from')) {
          this.at += 2
          return this.value()
        }
        break
      case 'position':
        if (this.db !== 'oracle' && this.db !== 'sqlserver') {
          this.sum()
          this.need('in')
          return this.value()
        }
        break
      case 'trim':
        if (this.takeOne('leading', 'trailing', 'both')) {
          if (!this.is('from')) this.value()
          this.need('from')
          return this.value()
        }
        this.value()
        if (this.take('from')) return this.value()
        if (this.takeSign(',')) return this.list(() => this.value())
        return
      case 'substring':
      case 'substr':
      case 'overlay':
        this.value()
        if (this.db === 'postgres' && this.take('similar')) {
          this.value()
          this.need('escape')
          return this.value()
        }
        while (this.db !== 'sqlserver' && this.db !== 'oracle' && this.takeOne('from', 'for', 'placing')) this.value()
        if (this.takeSign(',')) this.list(() => this.value())
        return
      case 'convert':
      case 'try_convert':
        if (this.db === 'sqlserver') {
          this.type()
          this.needSign(',')
          this.value()
          return void (this.takeSign(',') && this.value())
        }
        if (this.isMy) {
          this.value()
          if (this.take('using')) return void this.at++
          this.needSign(',')
          return this.type(true)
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
    this.takeOne('distinct', 'all', ...(this.db === 'oracle' ? ['unique'] : []))
    this.list(() => {
      if (this.takeSign('*')) return
      if (this.db === 'postgres') this.take('variadic')
      if ((this.db === 'postgres' || this.db === 'oracle') && this.isName() && (this.isSign('=>', 1) || (this.db === 'postgres' && this.isSign(':=', 1)))) this.at += 2
      this.value()
    })
    if (this.take('order', 'by')) this.ordered()
    if (this.isMy && this.take('separator')) this.at++
    if (this.db === 'mariadb' && this.take('limit')) {
      this.value()
      if (this.takeSign(',')) this.value()
    }
    if (this.isMy && this.take('using')) this.at++
    if (this.is('ignore', 'respect') && this.isAt(1, 'nulls')) this.at += 2
    if (this.db === 'oracle' && (this.take('on', 'overflow') || this.is('default'))) this.form()
  }

  private window(): void {
    this.deeper(() =>
      this.inBrackets(() => {
        if (this.isName() && !this.is('partition', 'rows', 'range', 'groups')) this.at++
        if (this.take('partition')) {
          this.need('by')
          this.list(() => this.value())
        }
        if (this.take('order')) {
          this.need('by')
          this.ordered()
        }
        if (!this.takeOne('rows', 'range', 'groups')) return
        if (this.take('between')) {
          this.border()
          this.need('and')
        }
        this.border()
        if (this.take('exclude') && !this.take('no', 'others') && !this.take('current', 'row') && !this.takeOne('group', 'ties')) this.wrong('CURRENT ROW, GROUP, TIES or NO OTHERS')
      }),
    )
  }

  private border(): void {
    if (this.take('current', 'row')) return
    if (!this.take('unbounded')) this.sum()
    if (!this.takeOne('preceding', 'following')) this.wrong('PRECEDING or FOLLOWING')
  }

  private brackets(): Kind {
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
  private special(word: string): Kind | null {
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
      case 'interval':
        return this.interval()
      case 'array':
        if (this.db !== 'postgres') return null
        this.at++
        if (this.isSign('(')) {
          if (!this.bracketQuery()) this.wrong('a query in brackets')
        } else this.array()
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
  private typedText(): Kind | null {
    const from = this.at
    this.type()
    if (this.isKind('text')) {
      this.at++
      return 'value'
    }
    this.at = from
    return null
  }

  private array(): void {
    this.needSign('[')
    if (!this.isSign(']')) this.list(() => (this.isSign('[') ? this.array() : this.value()))
    this.needSign(']')
  }

  private case(): Kind {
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

  private interval(): Kind | null {
    if (this.db === 'sqlserver') return null
    if (this.isMy) {
      // `interval(1, 2, 3)` is a function, and `interval (1 + 2) day` a length of time
      this.at++
      if (this.isSign('(')) {
        let count = 0
        this.inBrackets(() => this.list(() => void (count++, this.value())))
        if (count > 1) return 'value'
        while (this.isOperator()) {
          this.at++
          this.unary()
        }
      } else this.value()
      if (!this.isKind('word')) this.wrong('a unit, such as DAY')
      this.at++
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
  private type(isCast = false): void {
    if (this.isKind('name')) this.dotted()
    else {
      if (!this.isKind('word') || this.is('from', 'as', 'where', 'select', 'null')) this.wrong('a type, such as VARCHAR(100)')
      const isInterval = this.is('interval')
      if (this.db === 'mysql' && isCast && !CAST_TO.has(this.look().text)) this.wrong('a type to which MySQL turns a value: SIGNED, UNSIGNED, DECIMAL(10, 2), CHAR(10), DATE, DATETIME, TIME, DOUBLE or JSON')
      this.at++
      while (this.takeSign('.')) this.part()
      while (this.takeOne('precision', 'varying', 'character', 'char', 'varchar', 'large', 'object', 'raw', 'unsigned', 'signed', 'integer', 'int')) if (this.isKind('sign') || this.isKind('end')) break
      if (isInterval) while (this.takeOne('year', 'month', 'day', 'hour', 'minute', 'second', 'to')) if (this.isSign('(')) this.inBrackets(() => this.form())
    }
    if (this.isSign('(')) {
      this.inBrackets(() =>
        this.list(() => {
          this.takeSign('-')
          if (!this.isKind('number') && !this.isKind('word') && !this.isKind('text') && !this.isKind('param') && !(this.db === 'oracle' && this.isSign('*'))) this.wrong('a number')
          this.at++
          this.takeOne('char', 'byte')
        }),
      )
    }
    if (this.is('with', 'without') && (this.isAt(1, 'time') || (this.isAt(1, 'local') && this.isAt(2, 'time')))) {
      this.at++
      this.take('local')
      this.need('time', 'zone')
    }
    if (this.isMy) {
      while (this.takeOne('unsigned', 'signed', 'zerofill', 'integer', 'array'));
      if (this.take('character', 'set') || this.takeOne('charset')) this.at++
    }
    if (this.db === 'postgres') {
      if (this.take('array')) void 0
      while (this.takeSign('[')) {
        if (this.isKind('number')) this.at++
        this.needSign(']')
      }
    }
  }
}

/** Functions that a model takes from another database into SQL Server. */
const INSTEAD_OF_FUNCTION: Readonly<Record<string, string>> = {
  now: 'Write SYSDATETIME()', length: 'Write LEN', char_length: 'Write LEN', substr: 'Write SUBSTRING', ifnull: 'Write ISNULL or COALESCE', nvl: 'Write ISNULL or COALESCE', to_char: 'Write FORMAT or CONVERT', to_date: 'Write CONVERT(date, …)', date_trunc: 'Write DATETRUNC',
  extract: 'Write DATEPART(year, …)', group_concat: 'Write STRING_AGG', listagg: 'Write STRING_AGG', date_add: 'Write DATEADD', date_sub: 'Write DATEADD', date_format: 'Write FORMAT', curdate: 'Write CAST(GETDATE() AS date)', random: 'Write RAND()', trunc: 'Write ROUND or DATETRUNC',
  position: 'Write CHARINDEX', instr: 'Write CHARINDEX', ceil: 'Write CEILING', pow: 'Write POWER', mod: 'Write the sign %', lpad: 'Write RIGHT(REPLICATE(…) + …, …)', add_months: 'Write DATEADD(month, …)', decode: 'Write CASE WHEN',
}

/** Throws a `SqlProblem` when the database would not read it. */
export function readSql(sql: string, database: SqlDatabase): void {
  new Parser(sql, database).all()
}
