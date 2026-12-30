/**
 * The statements that make, change and drop tables, indexes and views. Columns and rules of a table are read word by word, because there the databases differ most:
 * what a model writes for one of them is a mistake in another. Of everything else that can be made only the form is looked at.
 */
import { Queries } from './queries.ts'
import { SQL_DATABASE_NAMES, type SqlDatabase } from './words.ts'
import { set } from './reader.ts'
import { ACTIONS, FOLLOWED_BY_ONE, RULES, TABLE_OPTIONS, THINGS, WORDS_BEFORE_A_KIND } from './making-words.ts'

/** From here on it is a program with statements of its own. */
const PROGRAM = set('function procedure trigger package type event')
/** What MySQL sets where nothing is written, without brackets around it. */
const NOW_OF_MYSQL = set('current_timestamp now localtime localtimestamp')
/** What stands behind NOT, beside NULL. */
const NOTS: Readonly<Record<SqlDatabase, readonly string[]>> = { postgres: ['deferrable', 'enforced', 'valid', 'distinct'], sqlserver: ['for'], mysql: ['enforced', 'secondary'], mariadb: ['ignored'], oracle: ['deferrable', 'persistable'] }
const RULE_BEGINS = ['primary', 'unique', 'foreign', 'check'] as const

const OR_REPLACE: Readonly<Record<SqlDatabase, ReadonlySet<string> | 'all'>> = {
  postgres: set('view function procedure trigger rule aggregate language transform recursive temp temporary trusted procedural constraint'),
  sqlserver: set(''),
  mysql: set('view spatial algorithm definer sql'),
  mariadb: 'all',
  oracle: 'all',
}
/** Where SQL Server and MySQL have no IF NOT EXISTS, or none for this. */
const IF_NOT_EXISTS: Readonly<Record<SqlDatabase, ReadonlySet<string> | 'all'>> = {
  postgres: set('table index schema sequence extension view statistics server mapping collation'),
  sqlserver: set(''),
  mysql: set('table database schema event view function procedure trigger user role'),
  mariadb: 'all',
  oracle: 'all',
}

const BEFORE_INDEX: Readonly<Record<SqlDatabase, ReadonlySet<string>>> = {
  postgres: set('unique'),
  sqlserver: set('unique clustered nonclustered columnstore primary xml spatial fulltext json vector'),
  mysql: set('unique fulltext spatial'),
  mariadb: set('unique fulltext spatial vector or replace online offline ignore'),
  oracle: set('unique bitmap vector'),
}

const CHANGES_A_COLUMN: Readonly<Record<SqlDatabase, string>> = {
  postgres: 'ALTER COLUMN name TYPE integer',
  sqlserver: 'ALTER COLUMN name int',
  mysql: 'MODIFY name int',
  mariadb: 'MODIFY name int',
  oracle: 'MODIFY name NUMBER',
}

export abstract class Making extends Queries {
  /** Whether a table is changed, and not made. */
  private isChange = false

  // --- CREATE -------------------------------------------------------------------------------------------------------------

  protected wordsBeforeAKind(): ReadonlySet<string> {
    const found = new Set<string>()
    for (;;) {
      if (this.isKind('word') && WORDS_BEFORE_A_KIND.has(this.look().text)) {
        found.add(this.look().text)
        this.at++
      }
      // DEFINER = root@localhost
      else if (this.isMy && this.isSign('=') && (this.at += 2)) while (!this.isKind('end') && !this.isSign(';') && !(this.isKind('word') && (THINGS[this.db].has(this.look().text) || WORDS_BEFORE_A_KIND.has(this.look().text)))) this.at++
      else break
    }
    return found
  }

  protected create(): void {
    const from = this.at++
    if (this.is('or') && this.isAt(1, 'replace')) {
      const may = OR_REPLACE[this.db]
      if (may !== 'all' && !(this.isKind('word', 2) && may.has(this.look(2).text))) this.wrong(this.db === 'sqlserver' ? 'OR ALTER. SQL Server has no OR REPLACE' : `the kind of what is made. ${SQL_DATABASE_NAMES[this.db]} has no OR REPLACE for this`, this.look(this.db === 'sqlserver' ? 1 : 0))
      if (this.db === 'oracle' && this.isAt(2, 'table', 'index', 'sequence', 'unique', 'materialized', 'user')) this.wrong('the kind of what is made. Oracle has no OR REPLACE for this')
    } else if (this.is('or') && this.isAt(1, 'alter') && this.db !== 'sqlserver') this.wrong('OR REPLACE', this.look(1))
    const before = this.wordsBeforeAKind()
    if (this.db === 'mariadb') this.take('aggregate')
    if (this.is('constraint') && this.isAt(1, 'trigger')) this.at++
    const kind = this.isKind('word') ? this.look().text : ''
    if (before.has('materialized') && (this.isMy || this.db === 'sqlserver')) this.wrong(`TABLE or VIEW. ${SQL_DATABASE_NAMES[this.db]} has no MATERIALIZED VIEW${this.db === 'sqlserver' ? ': make a view WITH SCHEMABINDING and a unique clustered index on it' : ': fill a table'}`, this.tokens[this.at - 1])
    if ((before.has('temporary') || before.has('temp')) && (kind === 'table' || kind === 'view')) this.temporary(kind, before)
    // `create index concurrently if not exists`
    const behind = this.is('index') && this.isAt(1, 'concurrently') ? 2 : 1
    const may = IF_NOT_EXISTS[this.db]
    if (this.isAt(behind, 'if') && this.isAt(behind + 1, 'not') && may !== 'all' && (!may.has(kind) || (this.db === 'postgres' && kind === 'view' && !before.has('materialized')))) {
      this.wrong(`its name. ${SQL_DATABASE_NAMES[this.db]} has no IF NOT EXISTS here${this.db === 'sqlserver' ? `: write IF OBJECT_ID('…') IS NULL before the statement` : ''}`, this.look(behind))
    }
    if (kind === 'type' && this.db !== 'postgres' && [2, 4].some((ahead) => this.isAt(ahead, 'as') && this.isAt(ahead + 1, 'enum'))) this.wrong('a kind of its own. Only PostgreSQL makes ENUM as a type: write a CHECK with the values', this.look(this.isAt(3, 'enum') ? 3 : 5))
    if (PROGRAM.has(kind) && THINGS[this.db].has(kind) && !(kind === 'type' && this.db === 'postgres')) return this.program()
    if (kind === 'view') return this.createView(before.has('materialized'))
    if (kind === 'index') return this.createIndex(before)
    if (kind === 'table') return this.createTable(before.has('foreign') || before.has('external') || this.look(-1).text === 'foreign')
    if (this.at > from + 1 && this.isKind('word') && THINGS[this.db].has(this.look(-1).text)) return this.form()
    if (!THINGS[this.db].has(kind)) this.wrong('what is made, such as TABLE or VIEW')
    this.at++
    this.form()
  }

  private temporary(kind: string, before: ReadonlySet<string>): void {
    if (this.db === 'sqlserver') this.wrong('TABLE. A temporary table of SQL Server has # before its name, as in CREATE TABLE #orders', this.tokens[this.at - 1])
    if (this.isMy && (kind === 'view' || before.has('temp') || before.has('global') || before.has('local'))) this.wrong('CREATE TEMPORARY TABLE', this.tokens[this.at - 1])
    if (this.db === 'oracle' && (before.has('temp') || !(before.has('global') || before.has('private')))) this.wrong('GLOBAL or PRIVATE before TEMPORARY TABLE', this.tokens[this.at - 1])
  }

  private createView(isKept: boolean): void {
    this.at++
    if (this.db === 'oracle' && this.is('log')) return this.form()
    this.take('if', 'not', 'exists')
    this.dotted('the name of the view')
    if (this.db === 'oracle') {
      while (!this.is('as') && !this.isKind('end') && !this.isSign(';')) {
        if (this.is('comment')) this.wrong('AS and the query')
        if (this.isSign('(')) this.inBrackets(() => this.form())
        else this.at++
      }
    } else {
      if (this.isSign('(')) this.columns()
      if (this.db === 'postgres') {
        if (isKept && this.take('using')) this.name()
        if (this.take('with')) this.inBrackets(() => this.form())
        if (isKept && this.take('tablespace')) this.name()
      }
      if (this.db === 'sqlserver' && this.take('with')) this.list(() => this.name('SCHEMABINDING, ENCRYPTION or VIEW_METADATA, without brackets'))
      if (!this.is('as')) this.wrong('AS and the query')
    }
    this.need('as')
    this.isView = true
    this.inside(() => this.query())
    if (!this.take('with')) return
    if (this.db === 'postgres' && isKept) {
      this.take('no')
      return this.need('data')
    }
    if (this.db === 'oracle') return this.form()
    if (this.db !== 'sqlserver') this.takeOne('cascaded', 'local')
    this.need('check', 'option')
  }

  private createIndex(before: ReadonlySet<string>): void {
    this.at++
    const isOwn = ['xml', 'spatial', 'fulltext', 'columnstore', 'json', 'vector', 'bitmap'].some((one) => before.has(one)) && !this.isMy
    for (const one of before) if (!BEFORE_INDEX[this.db].has(one)) this.wrong('CREATE INDEX or CREATE UNIQUE INDEX', this.tokens[this.at - 2])
    if (this.db === 'postgres') this.take('concurrently')
    this.take('if', 'not', 'exists')
    if (isOwn) {
      while (!this.is('on') && !this.isKind('end') && !this.isSign(';')) this.at++
      this.need('on')
      this.dotted('the name of a table')
      return this.form()
    }
    if (this.db === 'oracle') this.dotted('the name of the index')
    else if (this.db !== 'postgres' || !this.is('on')) this.name('the name of the index')
    if (this.isMy && this.takeOne('using', 'type')) this.name('BTREE or HASH')
    this.need('on')
    if (this.db === 'postgres') this.take('only')
    if (this.db === 'oracle' && this.take('cluster')) return this.form()
    this.dotted('the name of a table')
    if (this.db === 'oracle' && this.isName() && !this.isSign('(')) this.at++
    if (this.db === 'postgres' && this.take('using')) this.name('the name of a method, such as BTREE')
    this.inBrackets(() => this.list(() => this.indexed()))
    this.indexOptions()
  }

  /** One column of an index, or a value that is calculated from the row. */
  private indexed(): void {
    if (this.db === 'sqlserver') this.name('the name of a column. SQL Server makes an index only of columns')
    else if (this.isMy) {
      if (this.isSign('(') && this.db === 'mysql') this.inBrackets(() => this.value())
      else {
        this.name(this.db === 'mysql' ? 'the name of a column, or a calculation in brackets of its own' : 'the name of a column. MariaDB makes an index only of columns')
        if (this.isSign('(')) {
          if (!this.isKind('number', 1)) this.wrong(this.db === 'mysql' ? 'the number of characters. Around a calculation stand brackets of their own, as in ((LOWER(name)))' : 'the number of characters. MariaDB makes an index only of columns', this.look(1))
          this.at++
          this.at++
          this.needSign(')')
        }
      }
    } else {
      this.value()
      // `name text_pattern_ops`, `body gin_trgm_ops (siglen = 32)`
      if (this.db === 'postgres' && this.isName() && !this.is('asc', 'desc', 'nulls', 'with')) {
        this.dotted()
        if (this.isSign('(')) this.inBrackets(() => this.form())
      }
    }
    this.takeOne('asc', 'desc')
    if (this.is('nulls')) {
      if (this.db !== 'postgres') this.wrong('the closing bracket ). NULLS FIRST and NULLS LAST belong to an index of PostgreSQL')
      this.at++
      if (!this.takeOne('first', 'last')) this.wrong('FIRST or LAST')
    }
    if (this.db === 'postgres' && this.take('with')) this.at++
    if (!this.isSign(',') && !this.isSign(')')) this.wrong('the closing bracket )')
  }

  private indexOptions(): void {
    const noWhere = 'the end of the statement. This database has no index of a part of the rows'
    if (this.isMy || this.db === 'oracle') {
      for (; !this.isKind('end') && !this.isSign(';'); ) {
        if (this.is('where')) this.wrong(noWhere)
        if (this.is('include')) this.wrong(`the end of the statement. ${SQL_DATABASE_NAMES[this.db]} has no INCLUDE: write the columns behind the others`)
        if (this.db === 'oracle' && this.is('comment', 'using', 'with')) this.wrong('the end of the statement')
        if (this.isMy && this.isKind('word') && !this.is('using', 'type', 'comment', 'key_block_size', 'with', 'visible', 'invisible', 'ignored', 'not', 'algorithm', 'lock', 'engine_attribute', 'secondary_engine_attribute', 'clustering', 'm', 'distance', 'wait', 'nowait')) {
          // the value of an option, such as `algorithm = inplace`
          const last = this.look(-1)
          if (!(last.kind === 'sign' && last.text === '=') && !['using', 'type', 'algorithm', 'lock', 'with', 'parser', 'distance'].includes(last.text)) this.wrong('the end of the statement')
        }
        if (this.isMy && this.is('with') && !this.isAt(1, 'parser')) this.wrong('the end of the statement')
        if (this.isSign('(')) this.inBrackets(() => this.form())
        else if (this.isSign(')')) this.wrong('the end of the statement')
        else this.at++
      }
      return
    }
    if (this.take('include')) this.columns()
    if (this.db === 'postgres' && this.take('nulls')) {
      this.take('not')
      this.need('distinct')
    }
    if (this.db === 'sqlserver' && this.take('where')) this.condition()
    if (this.take('with')) this.inBrackets(() => this.form())
    if (this.db === 'postgres') {
      if (this.take('tablespace')) this.name()
      if (this.take('where')) this.condition()
      if (!this.isKind('end') && !this.isSign(';')) this.wrong('the end of the statement')
      return
    }
    while (this.takeOne('on', 'filestream_on')) {
      this.take('default')
      if (this.isName()) this.name()
      if (this.isSign('(')) this.inBrackets(() => this.form())
    }
  }

  // --- Tables -------------------------------------------------------------------------------------------------------------

  protected createTable(isForeign: boolean): void {
    this.at++
    this.take('if', 'not', 'exists')
    this.dotted('the name of the table')
    let noKind: number | null = null
    let hasKind = false
    if (this.db === 'postgres' && this.partOrTyped(isForeign)) return
    if (this.isSign('(') && !this.beginsQuery()) {
      if (this.db === 'postgres' && this.isSign(')', 1)) this.at += 2
      else if (this.isMy && this.isAt(1, 'like')) {
        this.at += 2
        this.dotted('the name of a table')
        this.needSign(')')
      } else {
        this.inBrackets(() =>
          this.list(() => {
            // SQL Server takes a comma behind the last column
            if (this.db === 'sqlserver' && this.isSign(')') && this.isSign(',', -1)) return
            const at = this.at
            if (this.element()) noKind ??= at
            else hasKind = true
          }),
        )
      }
    } else if (!this.beginsQuery() && !this.is('as', 'like', 'select', 'with', 'of', 'partition') && !(this.isMy && this.is('values', 'table', 'ignore', 'replace')) && !(this.isKind('word') && TABLE_OPTIONS[this.db].has(this.look().text))) this.wrong('an opening bracket (')
    else if (this.is('like') && !this.isMy) this.wrong(this.db === 'postgres' ? 'an opening bracket (, as in CREATE TABLE a (LIKE b)' : `the columns in brackets, or AS and a query`)
    if (this.isMy && this.take('like')) return void this.dotted('the name of a table')
    this.tableOptions(isForeign)
    if (noKind !== null && !this.is('as', 'select', 'with')) this.wrong('the kind of the column', this.tokens[noKind + 1]!)
    if (this.is('with') && !this.isAt(1, 'recursive') && !(this.isName(1) && (this.isAt(2, 'as') || this.isSign('(', 2)))) {
      if (this.db !== 'postgres' && this.db !== 'sqlserver') this.wrong('the end of the statement')
      return this.form()
    }
    if (this.isMy) this.takeOne('ignore', 'replace')
    if (hasKind && this.is('as') && (this.db === 'postgres' || this.db === 'oracle')) this.wrong('the end of the statement. Beside a query the columns have only names, and no types')
    if (this.takeOne('as') || this.is('select', 'with') || (this.isMy && this.is('values', 'table')) || this.isSign('(')) {
      if (this.db === 'sqlserver') {
        // `as node`, `as edge`, `as filetable`, and behind a table without a semicolon the next statement
        if (this.takeOne('node', 'edge', 'filetable')) return this.form()
        if (this.look(-1).text === 'as') this.wrong('SELECT … INTO in place of CREATE TABLE … AS', this.look(-1))
        return
      }
      if (this.db === 'postgres' && this.take('execute')) return this.form()
      this.query()
      this.form()
    }
  }

  /** `partition of orders for values from (…) to (…)` and `of a_type`. True: it is one of them. */
  private partOrTyped(isForeign: boolean): boolean {
    const isPart = this.take('partition', 'of')
    if (!isPart && !this.take('of')) return false
    this.dotted('the name of a table')
    if (this.isSign('(')) this.inBrackets(() => this.form())
    if (isPart) {
      if (this.take('for')) {
        this.need('values')
        if (!this.is('from', 'in', 'with')) this.wrong('FROM, IN or WITH')
        do this.at++, this.inBrackets(() => this.form())
        while (this.is('to'))
      } else if (!this.take('default')) this.wrong('FOR VALUES or DEFAULT')
    }
    if (isForeign) {
      this.form()
      return true
    }
    this.tableOptions(false)
    if (this.take('with')) this.inBrackets(() => this.form())
    this.tableOptions(false)
    if (!this.isKind('end') && !this.isSign(';')) this.wrong('the end of the statement')
    return true
  }

  /** What stands behind the columns: how the table is kept. */
  private tableOptions(isForeign: boolean): void {
    if (isForeign) return this.form()
    const isNext = () => this.is('as', 'select') || (this.is('with') && !this.isAt(1, 'system') && this.db !== 'sqlserver') || (this.isMy && this.is('ignore', 'replace', 'values', 'table')) || (this.isMy && this.isSign('(') && !this.isSign('=', -1) && this.look(-1).text !== 'union')
    let isFirst = true
    for (; !this.isKind('end') && !this.isSign(';') && !isNext(); isFirst = false) {
      if (this.db === 'sqlserver' && !this.is('with') && this.beginsStatement()) return
      const last = this.look(-1)
      const isValue = last.kind === 'sign' && last.text === '='
      if (this.isSign(')')) this.wrong('the end of the statement')
      if (this.db !== 'oracle' && this.isKind('word') && !isValue && (isFirst || last.kind !== 'word') && !(last.kind === 'name') && !TABLE_OPTIONS[this.db].has(this.look().text) && !(this.db === 'mariadb' && this.isSign('=', 1))) this.wrong('the end of the statement')
      if ((this.db === 'oracle' || this.db === 'postgres') && this.is('on') && !this.isAt(1, 'commit', 'prebuilt')) this.wrong('the end of the statement')
      if (this.db === 'oracle' && this.is('engine', 'comment', 'inherits', 'auto_increment', 'charset', 'distributed', 'diststyle')) this.wrong('the end of the statement')
      if (this.db === 'oracle' && this.is('lob', 'varray', 'nested', 'xmltype', 'json') && !this.isSign(';', 1)) {
        // `lob (document) store as securefile (…)`: AS begins no query here
        while (!this.isKind('end') && !this.isSign(';') && !this.is('as')) this.isSign('(') ? this.inBrackets(() => this.form()) : this.at++
        if (this.look(-1).text === 'store') this.at++
        continue
      }
      if (this.isMy && this.is('partition')) return this.partitions()
      if (this.isSign('(')) this.inBrackets(() => this.form())
      else this.at++
    }
  }

  private partitions(): void {
    while (!this.isKind('end') && !this.isSign(';') && !this.is('as', 'select')) this.isSign('(') ? this.inBrackets(() => this.form()) : this.isSign(')') ? this.wrong('the end of the statement') : this.at++
  }

  /** One column or one rule of a table. True: a column without a kind, which only a table that a query fills may have. */
  protected element(): boolean {
    if (this.is('constraint')) {
      this.at++
      if (this.db === 'mariadb') this.take('if', 'not', 'exists')
      if (!(this.isMy && this.is(...RULE_BEGINS))) this.name('the name of the rule')
      if (this.db === 'sqlserver' && this.is('default')) return this.defaultFor()
      if (this.is('exclude') && this.db === 'postgres') return this.exclude()
      if (!this.is(...RULE_BEGINS) && !(this.db === 'postgres' && this.is('not'))) this.wrong('PRIMARY KEY, FOREIGN KEY, UNIQUE or CHECK')
      return this.rule()
    }
    if (this.db === 'sqlserver' && this.is('default')) return this.defaultFor()
    if (this.is(...RULE_BEGINS)) return this.rule()
    if (this.is('exclude') && this.db === 'postgres' && (this.isAt(1, 'using') || this.isSign('(', 1))) return this.exclude()
    if (this.is('like') && this.db === 'postgres') {
      this.at++
      this.dotted('the name of a table')
      while (this.takeOne('including', 'excluding')) this.at++
      return false
    }
    if (this.is('period') && this.isAt(1, 'for')) {
      this.at += 3
      this.columns()
      return false
    }
    if (this.db === 'oracle' && this.is('supplemental')) {
      while (!this.isKind('end') && !this.isSign(',') && !this.isSign(')')) this.isSign('(') ? this.inBrackets(() => this.form()) : this.at++
      return false
    }
    if (this.isMy && (this.is('index', 'key') || (this.is('fulltext', 'spatial') && !this.isSign(')', 1)) || (this.db === 'mariadb' && this.is('vector')))) return this.keyOfMysql()
    if (this.db === 'sqlserver' && this.is('index')) {
      this.at++
      this.name('the name of the index')
      this.takeOne('unique')
      while (this.takeOne('clustered', 'nonclustered', 'columnstore', 'hash'));
      if (this.isSign('(')) this.inBrackets(() => this.list(() => (this.name('the name of a column'), this.takeOne('asc', 'desc'))))
      this.rules()
      return false
    }
    // `index orders_by_day (day)` stands in a table of MySQL. Elsewhere it is a column of this name with a strange kind
    if ((this.is('index', 'key') || (this.db === 'sqlserver' && this.is('key'))) && this.isName(1) && this.isSign('(', 2) && this.isName(3)) this.wrong('the name of a column. Write CREATE INDEX … ON … behind the table')
    return this.column()
  }

  /** `default 0 for amount with values` */
  private defaultFor(): false {
    this.at++
    this.byDefault()
    this.need('for')
    this.name('the name of a column')
    this.take('with', 'values')
    return false
  }

  private exclude(): false {
    this.at++
    if (this.take('using')) this.name()
    this.inBrackets(() => this.form())
    this.rules()
    return false
  }

  private keyOfMysql(): false {
    if (this.takeOne('fulltext', 'spatial', 'vector')) this.takeOne('index', 'key')
    else this.at++
    if (this.db === 'mariadb') this.take('if', 'not', 'exists')
    if (this.isName() && !this.is('using', 'type')) this.name()
    if (this.takeOne('using', 'type')) this.name('BTREE or HASH')
    this.inBrackets(() => this.list(() => this.indexed()))
    this.rules()
    return false
  }

  /** `primary key (a, b)`, `foreign key (a) references c (d)`, `unique (a)` and `check (a > 0)`. */
  private rule(): false {
    if (this.take('not')) {
      this.need('null')
      this.name('the name of a column')
    } else if (this.take('check')) {
      if (this.db === 'sqlserver') this.take('not', 'for', 'replication')
      this.inBrackets(() => this.condition())
    } else if (this.is('foreign')) {
      this.need('foreign', 'key')
      if (this.db === 'mariadb') this.take('if', 'not', 'exists')
      if (this.isMy && this.isName()) this.name()
      this.inBrackets(() =>
        this.list(() => {
          if (this.db === 'postgres') this.take('period')
          this.name('the name of a column')
        }),
      )
      if (!this.is('references')) this.wrong('REFERENCES and the other table')
      this.references()
    } else {
      if (this.take('primary')) this.need('key')
      else {
        this.at++
        if (this.isMy) this.takeOne('key', 'index')
        if (this.db === 'postgres' && this.take('nulls')) {
          this.take('not')
          this.need('distinct')
        }
      }
      if (this.db === 'mariadb') this.take('if', 'not', 'exists')
      if (this.db === 'sqlserver') while (this.takeOne('clustered', 'nonclustered', 'hash'));
      if (this.isMy && this.isName() && !this.is('using', 'type')) this.name()
      if (this.isMy && this.takeOne('using', 'type')) this.name('BTREE or HASH')
      if (this.db === 'postgres' && this.take('using', 'index')) this.name('the name of an index')
      else {
        this.inBrackets(() =>
          this.list(() => {
            if (this.isMy) return this.indexed()
            this.name('the name of a column')
            if (this.db === 'sqlserver') this.takeOne('asc', 'desc')
            if (this.db === 'postgres' && this.take('without')) this.need('overlaps')
          }),
        )
      }
    }
    this.rules()
    return false
  }

  /** `references orders (id) on delete cascade` */
  private references(): void {
    this.need('references')
    this.dotted('the name of the other table')
    if (this.isSign('(')) {
      this.inBrackets(() =>
        this.list(() => {
          if (this.db === 'postgres') this.take('period')
          this.name('the name of a column')
        }),
      )
    }
    for (;;) {
      if (this.db !== 'sqlserver' && this.db !== 'oracle' && this.take('match')) {
        if (!this.takeOne('full', 'partial', 'simple')) this.wrong('FULL or SIMPLE')
      } else if (this.is('on') && this.isAt(1, 'delete', 'update')) {
        this.at++
        if (this.db === 'oracle' && this.is('update')) this.wrong('ON DELETE. Oracle has no ON UPDATE')
        this.at++
        if (this.db === 'oracle') {
          if (!this.take('cascade') && !this.take('set', 'null')) this.wrong('CASCADE or SET NULL. Without ON DELETE, Oracle keeps the row that others point to')
        } else if (this.take('set')) {
          if (!this.takeOne('null', 'default')) this.wrong('NULL or DEFAULT')
          if (this.db === 'postgres' && this.isSign('(')) this.columns()
        } else if (this.is('restrict') && this.db === 'sqlserver') this.wrong('NO ACTION, CASCADE, SET NULL or SET DEFAULT')
        else if (!this.takeOne('cascade', 'restrict')) this.need('no', 'action')
      } else return
    }
  }

  /** A name, a kind and rules. True: it has no kind. */
  private column(): boolean {
    const first = this.look()
    // `current_date date`: these are no names in PostgreSQL
    if (this.db === 'postgres' && this.isKind('word') && ['user', 'current_user', 'session_user', 'current_date', 'current_time', 'current_timestamp', 'current_role', 'current_catalog', 'localtime', 'localtimestamp', 'system_user'].includes(first.text)) this.wrong('the name of a column. Write this one in double quotes')
    if (this.isMy) this.dotted('the name of a column')
    else this.name('the name of a column')
    if (this.isSign(',') || this.isSign(')')) {
      if (this.db === 'sqlserver' && first.text === 'timestamp') return false
      if (this.isMy || this.db === 'sqlserver') this.wrong('the kind of the column')
      return true
    }
    if (this.db === 'sqlserver' && this.take('as')) this.value()
    else if (this.db === 'oracle' && (this.is('generated', 'as', 'constraint', 'not', 'null', 'default', 'references', 'primary', 'unique', 'check', 'visible', 'invisible', 'encrypt', 'with', 'scope'))) void 0
    else if (this.db === 'postgres' && this.is('with') && this.isAt(1, 'options')) void 0
    else if (!this.isKind('word') && !this.isKind('name')) this.wrong('the kind of the column')
    else this.type('column')
    this.rules()
    return false
  }

  /** What stands behind the kind of a column, or behind a rule, up to the comma or the closing bracket. */
  private rules(): void {
    const words = RULES[this.db]
    let hasRule = false
    for (;;) {
      if (this.isKind('end') || this.isSign(',') || this.isSign(')') || this.isSign(';')) return
      // no sign stands between the statements of SQL Server
      if (this.db === 'sqlserver' && this.beginsStatement() && !this.is('with')) return
      const { text } = this.look()
      if (this.is('default')) {
        if (this.db === 'oracle' && hasRule) this.wrong('the end of the column. In Oracle DEFAULT stands before NOT NULL and the other rules')
        this.at++
        this.byDefault()
        continue
      }
      if (['constraint', 'not', 'null', 'primary', 'unique', 'check', 'references'].includes(text) && this.isKind('word')) hasRule = true
      // `alter table a add b int partition by …`
      if (this.isMy && (this.is('partition') || (this.is('remove') && this.isAt(1, 'partitioning')))) return
      if (this.take('constraint')) {
        if (!(this.isMy && this.is('check'))) this.name('the name of the rule')
        if (this.isMy && !this.is('check') && !(this.db === 'mariadb' && this.is('references'))) this.wrong('CHECK')
      } else if (this.is('references')) this.references()
      else if (this.take('check')) {
        if (this.db === 'sqlserver') this.take('not', 'for', 'replication')
        this.inBrackets(() => this.condition())
      } else if (this.take('primary')) this.need('key')
      else if (this.take('collate')) {
        if (this.isKind('text') || this.is('binary', 'default')) this.at++
        else this.dotted('the name of a collation')
      } else if (this.take('not')) {
        if (!this.takeOne('null', ...NOTS[this.db])) this.wrong('NULL behind NOT')
      } else if (this.take('generated')) this.generated()
      else if ((this.isMy || this.db === 'oracle') && this.take('as')) {
        if (this.db === 'oracle' && this.take('identity')) this.isSign('(') && this.inBrackets(() => this.form())
        else if (this.db === 'mariadb' && this.take('row')) this.takeOne('start', 'end') || this.wrong('START or END')
        else this.inBrackets(() => this.value())
      } else if (this.isMy && (this.take('character', 'set') || this.take('char', 'set') || this.take('charset'))) this.at++
      else if (this.db === 'sqlserver' && this.take('foreign')) this.need('key')
      // `with fillfactor = 90`, the old form
      else if (this.db === 'sqlserver' && this.is('with') && this.isSign('=', 2)) this.at += 4
      else if (this.isMy && this.is('first', 'after') && !this.isChange) this.wrong('the end of the column. The place of a column is written only in ALTER TABLE')
      else if (this.isMy && this.take('comment')) {
        this.takeSign('=')
        if (!this.isKind('text')) this.wrong('a text in quotes')
        this.at++
      } else if (this.isMy && this.is('on') && this.isAt(1, 'update')) {
        this.at += 2
        this.now()
      } else if (this.isKind('word') && words.has(text)) {
        this.at++
        if (this.takeSign('=') || FOLLOWED_BY_ONE[this.db].has(text)) {
          if (!this.isSign('(') && !this.isSign(',') && !this.isSign(')') && !this.isKind('end')) this.at++
          while (this.takeSign('.')) this.part()
        }
      } else if (this.isSign('(') && this.look(-1).kind !== 'sign') this.inBrackets(() => this.form())
      else if (this.db === 'mariadb' && this.isSign('=', 1)) this.at += 3
      else this.wrong('the end of the column, or a rule such as NOT NULL or DEFAULT')
    }
  }

  /** `always as (a + b) stored`, `by default as identity`, `always as row start`. */
  private generated(): void {
    if (!this.take('always')) {
      if (this.db === 'postgres' || this.db === 'oracle') {
        if (this.take('by', 'default')) this.db === 'oracle' && this.take('on', 'null')
        else if (this.db === 'postgres') this.wrong('ALWAYS or BY DEFAULT')
      } else if (this.is('by')) this.wrong('ALWAYS AS', this.look(-1))
    }
    this.need('as')
    if (this.is('identity') && (this.db === 'postgres' || this.db === 'oracle')) {
      this.at++
      if (this.isSign('(')) this.inBrackets(() => this.form())
      // `as identity start with 100 nocache`
      else if (this.db === 'oracle') while (this.takeOne('minvalue', 'maxvalue', 'increment', 'by', 'start', 'with', 'limit', 'value', 'cache', 'nocache', 'cycle', 'nocycle', 'order', 'noorder', 'nomaxvalue', 'nominvalue', 'nokeep', 'noscale') || (this.isKind('number') && ++this.at > 0) || (this.isSign('-') && ++this.at > 0));
    } else if (this.is('identity')) this.wrong('the calculation in brackets')
    else if (this.isSign('(') && this.db !== 'sqlserver') this.inBrackets(() => this.value())
    else if ((this.db === 'sqlserver' || this.db === 'mariadb') && this.takeOne('row', 'transaction_id', 'sequence_number')) {
      if (!this.takeOne('start', 'end')) this.wrong('START or END')
    } else this.wrong(this.db === 'sqlserver' ? 'ROW START or ROW END. A calculated column is written as total AS (price * amount)' : 'the calculation in brackets')
  }

  /** The value of a column where a new row has none. */
  private byDefault(): void {
    if (this.db === 'oracle' && this.take('on', 'null')) {
      if (this.take('for', 'insert') && !this.take('only') && this.take('and')) this.need('update')
    }
    if (this.db === 'postgres' || this.db === 'sqlserver') {
      let ahead = 0
      while (this.isName(ahead) && this.isSign('.', ahead + 1)) ahead += 2
      if (this.isName(ahead) && !this.isSign('(', ahead + 1) && !this.isKind('text', ahead + 1) && !(this.db === 'postgres' && this.is('interval', 'double', 'timestamp', 'time', 'bit', 'character', 'array', 'current_date', 'current_time', 'current_timestamp', 'current_user', 'current_role', 'current_catalog', 'current_schema', 'session_user', 'system_user', 'user', 'localtime', 'localtimestamp')) && !this.is('next')) {
        this.wrong(`a number, a text or a function such as ${this.db === 'postgres' ? 'now()' : 'GETDATE()'}. The name of a column is no value here`)
      }
    }
    if (this.db === 'mariadb') {
      this.unary()
      if (this.isOperator()) this.wrong('the end of the value. MariaDB takes a calculation only in brackets, as in DEFAULT (1 + 2)')
      return
    }
    if (this.db !== 'mysql') return void this.sum()
    if (this.isSign('(')) return this.inBrackets(() => this.value())
    if (this.isKind('word') && NOW_OF_MYSQL.has(this.look().text)) return this.now()
    if (this.isSign('-') || this.isSign('+')) this.at++
    if (this.isKind('text') || this.isKind('number') || this.is('null', 'true', 'false')) {
      this.at++
      while (this.isKind('text')) this.at++
      if (this.isOperator()) this.wrong('the end of the value. MySQL takes a calculation only in brackets, as in DEFAULT (1 + 2)')
      return
    }
    if (this.is('date', 'time', 'timestamp') && this.isKind('text', 1)) return void (this.at += 2)
    this.wrong('a number, a text, CURRENT_TIMESTAMP, or a calculation in brackets, as in DEFAULT (UUID())')
  }

  private now(): void {
    if (!this.isKind('word') || !NOW_OF_MYSQL.has(this.look().text)) this.wrong('CURRENT_TIMESTAMP')
    if (this.is('now') && !this.isSign('(', 1)) this.wrong('CURRENT_TIMESTAMP, or NOW with its brackets')
    this.at++
    if (this.isSign('(')) this.inBrackets(() => void (this.isKind('number') && this.at++))
  }

  // --- ALTER and DROP -----------------------------------------------------------------------------------------------------

  protected alter(): void {
    this.at++
    if (this.isMy) this.wordsBeforeAKind()
    while (this.isKind('word') && WORDS_BEFORE_A_KIND.has(this.look().text) && !THINGS[this.db].has(this.look().text)) this.at++
    // the program of an event has statements in it
    if (this.isMy && this.is('event')) return this.program()
    if (!this.isKind('word') || !THINGS[this.db].has(this.look().text)) this.wrong('what is changed, such as TABLE or VIEW')
    if (this.db === 'sqlserver' && this.is('procedure', 'proc', 'function', 'trigger')) return this.program()
    if (this.is('table') && !this.isAt(1, 'space')) return this.alterTable()
    this.at++
    this.form()
  }

  private alterTable(): void {
    this.at++
    this.isChange = true
    if (this.is('if') && this.isAt(1, 'exists')) {
      if (this.db === 'mysql' || this.db === 'sqlserver') this.wrong(`the name of the table. ${SQL_DATABASE_NAMES[this.db]} has no IF EXISTS here`)
      this.at += 2
    }
    if (this.db === 'postgres') {
      if (this.take('all')) return this.form()
      this.take('only')
    }
    this.dotted('the name of the table')
    if (this.db === 'postgres') this.takeSign('*')
    if (this.db === 'mariadb' && !this.take('nowait') && this.take('wait')) this.at++
    if (this.isMy && (this.isKind('end') || this.isSign(';'))) return
    let isMore = false
    do {
      this.action(isMore)
      isMore = true
      if (this.isKind('end') || this.isSign(';')) return
      if (this.db === 'sqlserver') return
      // Oracle writes no comma between them, and MySQL none before PARTITION
    } while ((this.db !== 'oracle' && this.takeSign(',')) || (this.db === 'oracle' && !this.isSign(',')) || (this.isMy && this.is('partition', 'remove')))
    this.wrong(this.db === 'oracle' ? 'the next change, without a comma before it' : 'a comma, or the end of the statement')
  }

  /** One of the changes, such as `add a int`. */
  private action(isMore: boolean): void {
    if (this.db === 'mariadb' && this.isSign('=', 1)) return this.upToComma()
    if (!this.isKind('word') || !ACTIONS[this.db].has(this.look().text)) {
      const advice = this.is('modify', 'change', 'alter') ? `. Write ${CHANGES_A_COLUMN[this.db]}` : this.is('delete', 'remove') ? '. Write DROP' : ''
      this.wrong(`${isMore ? 'the next change' : 'what is changed in the table'}, such as ADD or DROP${advice}`)
    }
    if (this.is('add')) return this.add()
    if (this.is('drop')) return this.dropPart()
    if (this.is('alter')) return this.alterColumn()
    if (this.is('modify')) return this.modify()
    if (this.isMy && this.take('change')) {
      this.take('column')
      if (this.db === 'mariadb') this.take('if', 'exists')
      this.name('the name of the column')
      if (!this.isName() || this.isSign('(', 1) || this.isSign(',', 1) || this.isKind('end', 1)) this.wrong('its new name, and behind it the kind of the column. MODIFY leaves the name as it is')
      this.column()
      return
    }
    if (this.is('rename')) return this.rename()
    if (this.db === 'sqlserver' && this.takeOne('with')) {
      if (this.isSign('(')) return this.form()
      if (!this.takeOne('check', 'nocheck')) this.wrong('CHECK or NOCHECK')
      if (this.is('add')) return this.add()
      if (this.takeOne('check', 'nocheck')) return this.upToComma()
      this.wrong('ADD CONSTRAINT or CHECK CONSTRAINT')
    }
    const isOf = (...words: string[]) => this.isAt(1, ...words)
    if (this.isMy) {
      if (this.is('check', 'analyze', 'optimize', 'rebuild', 'reorganize', 'repair', 'truncate', 'coalesce', 'exchange') && !isOf('partition')) this.wrong('PARTITION', this.look(1))
      if (this.is('enable', 'disable') && !isOf('keys')) this.wrong('KEYS', this.look(1))
      if (this.is('remove') && !isOf('partitioning')) this.wrong('PARTITIONING. A column goes with DROP COLUMN', this.look(1))
      if (this.is('with', 'without') && !isOf('validation', 'system')) this.wrong('VALIDATION', this.look(1))
      if (this.is('set') && !isOf('statement')) this.wrong('ADD, MODIFY or DROP')
    }
    if (this.db === 'postgres' && this.is('enable', 'disable') && !isOf('trigger', 'rule', 'row', 'replica', 'always')) this.wrong('TRIGGER, RULE or ROW LEVEL SECURITY', this.look(1))
    if (this.db === 'sqlserver' && this.is('enable', 'disable') && !isOf('trigger', 'change_tracking', 'filetable_namespace')) this.wrong('TRIGGER', this.look(1))
    if (this.db === 'oracle' && this.is('enable', 'disable') && isOf('trigger')) this.wrong('ALL TRIGGERS. One trigger is changed with ALTER TRIGGER', this.look(1))
    if (this.db === 'oracle' && this.is('enable') && isOf('row') && this.isAt(2, 'level')) this.wrong('ROW MOVEMENT. Oracle keeps rows apart with DBMS_RLS', this.look(2))
    this.at++
    this.upToComma()
  }

  private upToComma(): void {
    if (this.db === 'sqlserver') return this.form()
    // `drop partition a, b` and `order by a, b`
    const isInList = () => this.isSign(',') && (this.isMy || this.db === 'oracle') && !(this.isKind('word', 1) && ACTIONS[this.db].has(this.look(1).text))
    for (; !this.isKind('end') && !this.isSign(';') && (!this.isSign(',') || isInList()); ) this.isSign('(') ? this.inBrackets(() => this.form()) : this.isSign(')') ? this.wrong('the end of the statement') : this.at++
  }

  private add(): void {
    this.at++
    if (this.is('column')) {
      if (this.db === 'sqlserver' || this.db === 'oracle') this.wrong(`the name of the column. ${SQL_DATABASE_NAMES[this.db]} writes ADD alone, without COLUMN`)
      this.at++
    }
    if (this.is('partition') && this.db !== 'postgres') {
      if (this.isMy && !this.isSign('(', 1) && !this.isAt(1, 'partitions', 'if', 'no_write_to_binlog', 'local')) this.wrong('an opening bracket (, as in ADD PARTITION (PARTITION p1 VALUES LESS THAN (100))', this.look(1))
      return this.upToComma()
    }
    if (this.db === 'mariadb' && (this.take('system', 'versioning') || this.take('period', 'for'))) return this.upToComma()
    if (this.db === 'oracle' && this.is('supplemental', 'overflow')) return this.form()
    if (this.is('if') && this.isAt(1, 'not')) {
      if (this.db !== 'postgres' && this.db !== 'mariadb') this.wrong(`the name of the column. ${SQL_DATABASE_NAMES[this.db]} has no IF NOT EXISTS here`)
      this.need('if', 'not', 'exists')
    }
    if (this.isSign('(')) {
      if (this.db === 'postgres' || this.db === 'sqlserver') this.wrong('the name of the column, without brackets around it')
      this.inBrackets(() => this.list(() => void this.element()))
      if (this.db === 'oracle') this.rest()
      return
    }
    const what = this.look()
    if (this.element()) this.wrong('the kind of the column', this.look())
    if (what.kind === 'word' && what.text === 'index' && this.db === 'oracle') this.wrong('the name of a column', what)
    if (this.db === 'sqlserver') while (this.takeSign(',')) {
      if (this.is('add')) this.wrong('the next column. SQL Server writes ADD only once')
      this.element()
    }
    if (this.isSign(',') && this.db !== 'sqlserver' && !(this.isKind('word', 1) && ACTIONS[this.db].has(this.look(1).text))) this.wrong(this.db === 'oracle' ? 'the end of the statement. Oracle takes several columns in brackets: ADD (a NUMBER, b NUMBER)' : 'ADD before the next column', this.look(1))
  }

  /** What Oracle writes behind the brackets, such as where a document is kept. */
  private rest(): void {
    while (!this.isKind('end') && !this.isSign(';') && !(this.isKind('word') && ['add', 'modify', 'drop', 'rename'].includes(this.look().text))) this.isSign('(') ? this.inBrackets(() => this.form()) : this.isSign(')') || this.isSign(',') ? this.wrong('the end of the statement') : this.at++
  }

  private dropPart(): void {
    this.at++
    if (this.isKind('end') || this.isSign(';') || this.isSign(',')) this.wrong('what is dropped, such as COLUMN and its name')
    if (this.db === 'oracle') {
      if (!this.isSign('(') && !this.is('column', 'constraint', 'primary', 'unique', 'partition', 'subpartition', 'unused', 'columns', 'supplemental', 'overflow', 'logfile', 'clustering', 'annotations')) this.wrong('COLUMN, CONSTRAINT or the columns in brackets')
      if (this.isAt(1, 'if')) this.wrong('its name. Oracle has no IF EXISTS here', this.look(1))
      if (this.take('column')) {
        this.name('the name of the column')
        if (this.is('cascade') && !this.isAt(1, 'constraints', 'constraint')) this.wrong('CASCADE CONSTRAINTS')
        if (this.isSign(',')) this.wrong('the end of the statement. Oracle takes several columns in brackets: DROP (a, b)')
      }
      return this.upToComma()
    }
    if (this.db === 'mysql' && this.isAt(1, 'if')) this.wrong('its name. MySQL has no IF EXISTS here', this.look(1))
    if (this.db === 'sqlserver') {
      for (;;) {
        this.takeOne('constraint', 'column', 'index') && this.take('if', 'exists')
        if (this.isSign('(')) this.wrong('the name of the column, without brackets around it')
        if (this.is('drop')) this.wrong('the next name. SQL Server writes DROP COLUMN only once')
        if (this.is('period', 'system')) return this.form()
        this.name('the name of the column or of the rule')
        if (this.is('with') && this.isSign('(', 1)) this.hints()
        if (this.is('cascade')) this.wrong('the end of the statement. SQL Server has no CASCADE: drop first what points to it')
        if (!this.takeSign(',')) return
      }
    }
    if (this.db === 'postgres') {
      if (this.is('primary', 'foreign', 'index', 'key', 'unique', 'check') && !this.isKind('end', 1) && !this.isSign(',', 1) && !this.isSign(';', 1) && !this.isAt(1, 'cascade', 'restrict')) this.wrong(this.is('index', 'key') ? 'COLUMN or CONSTRAINT. Write DROP INDEX as a statement of its own' : 'COLUMN or CONSTRAINT. Write DROP CONSTRAINT with the name of the rule')
      this.takeOne('column', 'constraint')
      this.take('if', 'exists')
      this.name('the name of the column or of the rule')
      this.takeOne('cascade', 'restrict')
    } else {
      if (this.db === 'mariadb') this.is('constraint') && this.isAt(1, 'primary') && this.at++
      if (this.take('primary')) return this.need('key')
      if (this.is('partition') || (this.db === 'mariadb' && (this.take('system', 'versioning') || this.take('period', 'for')))) return this.upToComma()
      this.takeOne('column', 'constraint', 'check', 'index', 'key') || (this.take('foreign') && this.need('key'))
      if (this.db === 'mariadb') this.take('if', 'exists')
      if (this.isSign('(')) this.wrong('the name of the column, without brackets around it')
      this.name('the name of what is dropped')
      this.takeOne('cascade', 'restrict')
    }
    if (this.isSign(',') && !(this.isKind('word', 1) && ACTIONS[this.db].has(this.look(1).text))) this.wrong('DROP before the next name', this.look(1))
  }

  private alterColumn(): void {
    this.at++
    if (this.is('constraint', 'index', 'check', 'key') && this.db !== 'sqlserver') return this.upToComma()
    if (this.db === 'sqlserver') {
      if (this.is('index')) return this.form()
      this.need('column')
      this.name('the name of the column')
      if (this.is('type')) this.wrong('the new kind of the column, without TYPE before it')
      if (this.is('set')) this.wrong(this.isAt(1, 'default') ? 'the kind of the column. Write ADD DEFAULT … FOR the column' : 'the kind of the column, and NOT NULL behind it')
      if (this.is('drop') && this.isAt(1, 'default', 'not')) this.wrong(this.isAt(1, 'default') ? 'the kind of the column. Write DROP CONSTRAINT with the name of the value' : 'the kind of the column, and NULL behind it')
      if (this.takeOne('add', 'drop')) return this.form()
      this.type('column')
      this.rules()
      if (this.isSign(',')) this.wrong('the end of the statement. SQL Server changes one column in each ALTER TABLE')
      return
    }
    this.take('column')
    if (this.db === 'mariadb') this.take('if', 'exists')
    if (this.db === 'postgres' && this.isKind('number')) this.at++
    else this.name('the name of the column')
    if (this.isMy) {
      if (this.take('set')) {
        if (this.take('default')) return this.byDefault()
        if (!this.takeOne('visible', 'invisible')) this.wrong('DEFAULT. For another kind of the column, or NOT NULL, write MODIFY with the whole column')
        return
      }
      if (this.is('rename') && this.isAt(1, 'to')) return this.upToComma()
      if (!this.take('drop', 'default')) this.wrong('SET DEFAULT or DROP DEFAULT. For another kind of the column write MODIFY with the whole column')
      return
    }
    // PostgreSQL
    if (!this.is('type', 'set', 'drop', 'add', 'restart', 'reset', 'options')) this.wrong('TYPE, SET or DROP. The new kind of a column stands behind TYPE')
    const isType = this.take('type') || this.take('set', 'data', 'type')
    if (!isType) {
      if (this.take('set', 'default')) return void this.sum()
      return this.upToComma()
    }
    this.type('column')
    if (this.take('collate')) this.dotted('the name of a collation')
    if (this.take('using')) this.value()
    if (!this.isKind('end') && !this.isSign(',') && !this.isSign(';')) this.wrong('USING, a comma, or the end of the statement')
  }

  private modify(): void {
    this.at++
    if (this.db === 'oracle') {
      if (this.is('column')) this.wrong('the name of the column. Oracle writes MODIFY alone, without COLUMN')
      if (this.is('partition', 'subpartition', 'constraint', 'primary', 'unique', 'lob', 'nested', 'varray', 'default', 'clustering', 'opaque', 'nonpartitioned')) return this.upToComma()
      const one = () => {
        this.dotted('the name of the column')
        if (this.isKind('word') && !RULES.oracle.has(this.look().text) && !this.is('default', 'not', 'check', 'references', 'generated', 'drop', 'collate', 'constraint', 'primary', 'add')) this.type('column')
        if (this.take('drop')) this.need('identity')
        this.rules()
      }
      if (this.isSign('(')) this.inBrackets(() => this.list(one))
      else one()
      return
    }
    this.take('column')
    if (this.db === 'mariadb') this.take('if', 'exists')
    if (this.isSign('(')) this.wrong('the name of the column, without brackets around it')
    this.column()
  }

  private rename(): void {
    this.at++
    if (this.isMy) {
      if (this.takeOne('column', 'index', 'key')) {
        if (this.db === 'mariadb') this.take('if', 'exists')
        this.name()
        this.need('to')
      } else this.takeOne('to', 'as') || this.takeSign('=')
      return this.dotted('the new name')
    }
    if (this.take('to')) return this.dotted('the new name')
    if (this.db === 'oracle') {
      if (!this.takeOne('column', 'constraint')) return this.is('partition', 'subpartition', 'lob') ? this.upToComma() : this.wrong('COLUMN or TO')
    } else this.takeOne('column', 'constraint')
    this.name()
    this.need('to')
    this.name('the new name')
  }

  protected drop(): void {
    this.at++
    while (this.isKind('word') && WORDS_BEFORE_A_KIND.has(this.look().text) && !THINGS[this.db].has(this.look().text)) this.at++
    if (this.isMy && this.is('tables')) this.at++
    else {
      if (!this.isKind('word') || !THINGS[this.db].has(this.look().text)) this.wrong('what is dropped, such as TABLE or VIEW')
      if (this.isKind('end', 1) || this.isSign(';', 1)) this.wrong('the name of what is dropped', this.look(1))
      if (this.is('index') && this.dropIndex()) return
      if (!this.is('table', 'view')) return void (this.at++, this.form())
      this.at++
    }
    if (this.db === 'oracle' && this.look(-1).text === 'view' && this.is('log')) return this.form()
    this.take('if', 'exists')
    this.list(() => this.dotted('the name of what is dropped'))
    if (this.db === 'oracle' && this.isSign(',', -2)) this.wrong('the end of the statement. Oracle drops one thing in each statement', this.look(-2))
    if (this.db === 'sqlserver') {
      if (this.is('cascade', 'restrict', 'if')) this.wrong('the end of the statement. SQL Server has no CASCADE: drop first what points to it')
      return
    }
    if (this.db === 'oracle') {
      if (this.take('cascade') && !this.takeOne('constraints', 'constraint')) this.wrong('CONSTRAINTS')
      this.takeOne('purge', 'force')
      this.take('if', 'exists')
      if (this.is('preserve', 'including')) return this.form()
    } else this.takeOne('cascade', 'restrict')
    if (this.db === 'mariadb' && !this.take('nowait') && this.take('wait')) this.at++
    if (!this.isKind('end') && !this.isSign(';') && !(this.db === 'oracle' && this.isSign('/'))) this.wrong('the end of the statement')
  }

  /** True: it is read. */
  private dropIndex(): boolean {
    const isOf = this.isMy || this.db === 'sqlserver'
    this.at++
    if (this.db === 'postgres') this.take('concurrently')
    if (this.is('if') && this.db === 'mysql') this.wrong('the name of the index. MySQL has no IF EXISTS here')
    this.take('if', 'exists')
    this.dotted('the name of the index')
    if (!isOf) {
      if (this.is('on')) this.wrong(`the end of the statement. ${SQL_DATABASE_NAMES[this.db]} drops an index by its name alone`)
      this.form()
      return true
    }
    // `drop index orders.by_day` is the old form of SQL Server
    if (this.db === 'sqlserver' && this.look(-2).kind === 'sign' && this.look(-2).text === '.') {
      this.form()
      return true
    }
    if (!this.is('on')) this.wrong('ON and the name of the table')
    this.at++
    this.dotted('the name of a table')
    if (this.db === 'sqlserver' && this.beginsStatement() && !this.is('with')) return true
    this.form()
    return true
  }
}
