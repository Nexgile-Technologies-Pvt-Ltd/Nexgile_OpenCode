/** What every part of the reader needs: the words and signs of a text, one behind the other, and the sentence about the first one that does not fit. */
import { type Token, tokensOf, SqlProblem } from './tokens.ts'
import { RESERVED, SQL_DATABASE_NAMES, type SqlDatabase } from './words.ts'

export const set = (words: string): ReadonlySet<string> => new Set(words.trim().split(/\s+/))

/** More of them inside each other is no text that somebody wrote. */
export const MOST_LEVELS = 300

/** What may begin a statement of which only the form is looked at. */
export const OTHERS: Readonly<Record<SqlDatabase, ReadonlySet<string>>> = {
  postgres: set('create alter drop grant revoke comment set reset show begin start commit end rollback abort savepoint release call do copy analyze analyse vacuum lock listen notify unlisten prepare execute deallocate declare fetch move close refresh reindex cluster checkpoint discard security reassign import load'),
  sqlserver: set('create alter drop grant revoke deny set use begin commit rollback save exec execute declare print if while return go raiserror throw waitfor open close fetch deallocate backup restore dbcc bulk disable enable kill goto break continue checkpoint reconfigure add revert shutdown receive send get move readtext writetext updatetext'),
  mysql: set('create alter drop grant revoke rename set show use begin start commit rollback savepoint release call do lock unlock analyze optimize check repair load handler prepare execute deallocate flush kill reset signal resignal get install uninstall help xa declare'),
  mariadb: set('create alter drop grant revoke rename set show use begin start commit rollback savepoint release call do lock unlock analyze optimize check repair load handler prepare execute deallocate flush kill reset signal resignal get install uninstall help xa declare'),
  oracle: set('create alter drop grant revoke comment rename set begin commit rollback savepoint declare call lock analyze audit noaudit purge flashback associate disassociate administer'),
}

/** What a model takes from another database, and what is written here in its place. */
const INSTEAD: Readonly<Record<SqlDatabase, Readonly<Record<string, string>>>> = {
  postgres: {
    top: 'Write LIMIT 10 at the end in place of TOP 10', '[': 'Write a name in double quotes', ifnull: 'Write COALESCE', '?': 'Write a parameter as $1', ':': 'Write a parameter as $1', cross: 'In place of CROSS APPLY write CROSS JOIN LATERAL',
    outer: 'In place of OUTER APPLY write LEFT JOIN LATERAL … ON true', auto_increment: 'Write GENERATED ALWAYS AS IDENTITY', autoincrement: 'Write GENERATED ALWAYS AS IDENTITY', max: 'Write text for a text of any length',
  },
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
    recursive: 'Leave RECURSIVE out: WITH alone does the same',
    '||': 'Write + or CONCAT(a, b)',
    double: 'Write FLOAT',
    if: 'Write IIF(condition, a, b), or CASE WHEN',
    current_date: 'Write CAST(GETDATE() AS date)',
    current_time: 'Write CAST(GETDATE() AS time)',
    localtimestamp: 'Write SYSDATETIME()',
    localtime: 'Write SYSDATETIME()',
    groups: 'Write ROWS or RANGE',
    leading: 'Write LTRIM(a)',
    trailing: 'Write RTRIM(a)',
  },
  mysql: {
    top: 'Write LIMIT 10 at the end in place of TOP 10', '::': 'Write CAST(… AS …)', ilike: 'Write LIKE', fetch: 'Write LIMIT 10', first: 'Write LIMIT 10', conflict: 'Write ON DUPLICATE KEY UPDATE', full: 'There is no FULL JOIN: write a LEFT JOIN and a RIGHT JOIN with UNION',
    outer: 'There is no FULL OUTER JOIN: write a LEFT JOIN and a RIGHT JOIN with UNION', returning: 'Read the row again with a SELECT', nulls: 'Sort by … IS NULL first', ':': 'Write a parameter as ?',
    distinct: 'Write NOT (a <=> b) for IS DISTINCT FROM', values: 'Write VALUES ROW(1, 2), ROW(3, 4)',
  },
  mariadb: {
    top: 'Write LIMIT 10 at the end in place of TOP 10', '::': 'Write CAST(… AS …)', ilike: 'Write LIKE', conflict: 'Write ON DUPLICATE KEY UPDATE', outer: 'There is no FULL OUTER JOIN: write a LEFT JOIN and a RIGHT JOIN with UNION', nulls: 'Sort by … IS NULL first',
    distinct: 'Write NOT (a <=> b) for IS DISTINCT FROM',
    ':': 'Write a parameter as ?', '->': 'Write JSON_EXTRACT or JSON_VALUE', '>': 'Write JSON_EXTRACT or JSON_VALUE',
  },
  oracle: {
    top: 'Write FETCH FIRST 10 ROWS ONLY at the end in place of TOP 10', limit: 'Write FETCH FIRST 10 ROWS ONLY', ':': 'Write CAST(… AS …)', ilike: 'Write UPPER(…) LIKE UPPER(…)', as: 'Write the short name of a table without AS', conflict: 'Write MERGE', duplicate: 'Write MERGE',
    '->': 'Write JSON_VALUE', '%': 'Write MOD(a, b)', recursive: 'Leave RECURSIVE out: WITH alone does the same', double: 'Write BINARY_DOUBLE or DOUBLE PRECISION', distinct: 'Write DECODE(a, b, 0, 1) = 1 for IS DISTINCT FROM',
  },
}

export abstract class Reader {
  protected readonly tokens: Token[]
  protected readonly reserved: ReadonlySet<string>
  protected readonly isMy: boolean
  protected at = 0
  protected level = 0
  protected depth = 0
  /** Only before the query of a view, which may begin with WITH. */
  protected isView = false
  /** What stands behind an opening bracket: where the query in it ends, or why it is none. So nothing is read twice for each bracket around it. */
  protected readonly queries = new Map<number, { end: number } | { why: SqlProblem }>()

  protected readonly db: SqlDatabase

  constructor(sql: string, db: SqlDatabase) {
    this.db = db
    this.tokens = tokensOf(sql, db)
    this.reserved = RESERVED[db]
    this.isMy = db === 'mysql' || db === 'mariadb'
  }

  // --- Words and signs ----------------------------------------------------------------------------------------------------

  protected look(ahead = 0): Token {
    return this.tokens[Math.min(this.at + ahead, this.tokens.length - 1)]!
  }

  protected is(...words: string[]): boolean {
    const { kind, text } = this.look()
    return kind === 'word' && words.includes(text)
  }

  protected isAt(ahead: number, ...words: string[]): boolean {
    const { kind, text } = this.look(ahead)
    return kind === 'word' && words.includes(text)
  }

  protected isSign(sign: string, ahead = 0): boolean {
    const { kind, text } = this.look(ahead)
    return kind === 'sign' && text === sign
  }

  protected isKind(kind: Token['kind'], ahead = 0): boolean {
    return this.look(ahead).kind === kind
  }

  /** Takes these words when all of them stand here, one behind the other. */
  protected take(...words: string[]): boolean {
    if (!words.every((word, i) => this.isAt(i, word))) return false
    this.at += words.length
    return true
  }

  protected takeOne(...words: string[]): boolean {
    if (!this.is(...words)) return false
    this.at++
    return true
  }

  protected takeSign(sign: string): boolean {
    if (!this.isSign(sign)) return false
    this.at++
    return true
  }

  protected need(...words: string[]): void {
    if (!this.take(...words)) this.wrong(words.join(' ').toUpperCase())
  }

  protected needSign(sign: string): void {
    if (!this.takeSign(sign)) this.wrong(sign === ')' ? 'the closing bracket )' : sign === '(' ? 'an opening bracket (' : `the sign ${sign}`)
  }

  /** `wanted`: what belongs here. Behind a full stop, what to write instead: "the end of the type. TEXT has no length in PostgreSQL". */
  protected wrong(wanted: string, token = this.look()): never {
    const before = this.at > 0 ? this.tokens[this.at - 1]! : null
    const instead = INSTEAD[this.db]
    const own = (one: Token | null | undefined) => (one && (one.kind === 'word' || one.kind === 'sign') && Object.hasOwn(instead, one.text) ? instead[one.text]! : null)
    const hint = own(token) ?? (before?.text === 'as' ? null : own(before)) ?? (token.kind === 'word' ? own(this.tokens[this.tokens.indexOf(token) + 1]) : null)
    const [what, ...advice] = wanted.split(/\. (?=[A-Z])/)
    const more = advice.length > 0 ? advice : hint ? [`This is ${SQL_DATABASE_NAMES[this.db]}`, hint] : []
    throw new SqlProblem(token.at, `${[`Here has to be ${what}, and there is ${this.said(token)}`, ...more].join('. ')}.`)
  }

  /** In words that hold nothing of the text but words of SQL: what is wrong is written down, and a value could stand there. */
  protected said({ kind, text, isBare }: Token): string {
    if (isBare) return 'a name'
    if (kind === 'end') return 'the end of the text'
    if (kind === 'word') return this.reserved.has(text) || Object.hasOwn(INSTEAD[this.db], text) ? text.toUpperCase() : 'a name'
    if (kind === 'sign') return `the sign ${text}`
    return { name: 'a name in quotes', text: 'a text in quotes', number: 'a number', param: 'a parameter' }[kind]
  }

  protected deeper<T>(read: () => T): T {
    if (++this.level > MOST_LEVELS) throw new SqlProblem(this.look().at, 'Too many brackets or conditions stand inside each other.')
    try {
      return read()
    } finally {
      this.level--
    }
  }

  /** One or more, with commas between them. */
  protected list(read: () => void): void {
    do read()
    while (this.takeSign(','))
  }

  protected inBrackets(read: () => void): void {
    this.needSign('(')
    read()
    this.needSign(')')
  }

  /** The words up to the closing bracket, or to the end of the statement: only brackets and commas are looked at. */
  protected form(): void {
    const open: Token[] = []
    for (let last = this.look(-1); ; last = this.look(-1)) {
      const token = this.look()
      // `declare @a int if … begin …`: no sign stands between the statements of SQL Server
      if (this.db === 'sqlserver' && open.length === 0 && this.isProgram()) return this.program()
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
  protected isName(ahead = 0): boolean {
    const { kind, text } = this.look(ahead)
    return kind === 'name' || (kind === 'word' && !this.reserved.has(text))
  }

  protected name(what = 'a name'): void {
    if (!this.isName()) this.wrong(what)
    this.at++
  }

  /** `schema.table`, and `database..table` in SQL Server. Behind a point PostgreSQL and MySQL take every word. */
  protected dotted(what = 'a name'): void {
    this.name(what)
    while (this.isSign('.') || (this.db === 'sqlserver' && this.isSign('..'))) {
      this.at++
      if (this.db === 'sqlserver') while (this.takeSign('.'));
      this.part()
    }
    this.link()
  }

  /** `orders@archive.example`: a table in another database of Oracle. */
  protected link(): void {
    if (this.db !== 'oracle' || !this.isSign('@') || !this.isName(1)) return
    this.at += 2
    while (this.isSign('.') && this.isName(1)) this.at += 2
  }

  protected part(): void {
    if (this.isKind('word') && (this.db === 'postgres' || this.isMy)) this.at++
    else this.name()
  }

  protected beginsStatement(): boolean {
    // `fetch next from a_cursor`, and not `… order by a fetch first 10 rows only`
    if (this.db === 'sqlserver' && this.is('fetch') && this.isAt(1, 'first', 'next') && !this.isAt(2, 'from')) return false
    return this.is('select', 'insert', 'update', 'delete', 'merge', 'truncate', 'with') || (this.isKind('word') && OTHERS[this.db].has(this.look().text))
  }

  /** BEGIN of SQL Server, when it begins no transaction and no conversation. */
  protected isProgram(): boolean {
    return this.is('begin') && !this.isAt(1, 'tran', 'transaction', 'distributed', 'dialog', 'conversation')
  }

  /** A program has statements in its middle, and what is around them differs. The brackets have to fit. */
  protected program(): void {
    let depth = 0
    let blocks = 0
    for (; !this.isKind('end'); this.at++) {
      if (this.db === 'sqlserver') {
        if (this.isProgram() || this.is('case')) blocks++
        if (this.is('end') && !this.isAt(1, 'conversation')) blocks--
      }
      if (this.isSign('(')) depth++
      if (this.isSign(')') && --depth < 0) this.wrong('an opening bracket before this one')
    }
    if (depth > 0) this.wrong('a closing bracket )')
    if (blocks > 0) this.wrong('END for each BEGIN and CASE')
  }
}
