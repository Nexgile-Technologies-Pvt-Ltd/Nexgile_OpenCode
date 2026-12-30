/**
 * Reads a text in SQL as far as it takes to say whether the database would read it too. Queries, `insert`, `update`, `delete` and `merge` are read word by
 * word, and so are the columns and rules of a table, its changes and its indexes (`making.ts`). Of the statements that make other things only the form is
 * looked at.
 *
 * It does not know the tables and columns, so a name that is not there is no mistake here.
 */
import { Making } from './making.ts'
import { OTHERS } from './reader.ts'
import { SqlProblem } from './tokens.ts'
import { SQL_DATABASE_NAMES, type SqlDatabase } from './words.ts'

class Parser extends Making {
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

  protected statement(): void {
    if (this.is('with')) {
      const isAll = this.withQueries()
      if (this.db !== 'oracle') {
        if (this.is('insert') && !this.isMy) return this.insert()
        if (this.is('update') && this.db !== 'mariadb') return this.update()
        if (this.is('delete') && this.db !== 'mariadb') return this.delete()
        if (this.is('merge') && !this.isMy) return this.merge()
      }
      return isAll ? undefined : this.query(true)
    }
    if (this.is('select', 'values', 'table') || this.isSign('(')) return this.query()
    if (this.is('insert')) return this.insert()
    if (this.isMy && this.is('replace')) return this.insert()
    if (this.db === 'sqlserver' && ((this.is('update') && this.isAt(1, 'statistics')) || (this.is('end') && this.isAt(1, 'conversation')))) return void (this.at++, this.form())
    if (this.is('update')) return this.update()
    if (this.is('delete')) return this.delete()
    if (this.is('merge') && !this.isMy) return this.merge()
    // `sp_rename 'a', 'b'`: the first statement can call a procedure without EXEC
    if (this.db === 'sqlserver' && this.at === 0 && this.isKind('word') && /^[sx]p_/.test(this.look().text)) return void (this.at++, this.form())
    if (this.is('truncate')) {
      this.at++
      if (!this.takeOne('table') && (this.db === 'sqlserver' || this.db === 'oracle')) this.wrong('TABLE')
      if (this.db === 'postgres') this.list(() => (this.take('only'), this.dotted('the name of a table'), this.takeSign('*')))
      else {
        this.dotted('the name of a table')
        if (this.isSign(',')) this.wrong('the end of the statement. Only PostgreSQL empties several tables in one statement')
      }
      if (this.is('restart', 'continue') && this.db !== 'postgres') this.wrong('the end of the statement')
      if (this.db === 'oracle' || (this.db === 'sqlserver' && this.is('with'))) return this.form()
      if (this.db === 'postgres') {
        if (this.takeOne('restart', 'continue')) this.need('identity')
        this.takeOne('cascade', 'restrict')
      } else if (this.db === 'mariadb' && this.is('wait', 'nowait')) return this.form()
      return
    }
    if (this.is('explain', 'describe', 'desc') && this.db !== 'sqlserver') return this.explain()
    if (!this.isKind('word') || !OTHERS[this.db].has(this.look().text)) {
      const isFence = this.isMy && this.look().kind === 'name' && !this.look().isBare
      this.wrong(isFence ? 'the first word of a statement, without other signs around it' : 'the first word of a statement, such as SELECT')
    }
    if (this.is('create')) return this.create()
    if (this.is('alter')) return this.alter()
    if (this.is('drop')) return this.drop()
    if (this.is('grant', 'revoke')) return this.rights()
    if (this.is('set') && this.isName(1) && this.isSign('=', 2) && (this.db === 'sqlserver' || this.db === 'oracle')) this.wrong(this.db === 'sqlserver' ? 'the name of a variable, with @ before it' : 'ROLE, TRANSACTION or CONSTRAINTS', this.look(1))
    if (this.db === 'sqlserver' ? this.is('if', 'while') || this.isProgram() : this.is('begin', 'declare', 'do')) return this.program()
    this.at++
    this.form()
  }

  protected names(): void {
    this.list(() => this.dotted('the name of a table'))
    this.form()
  }

  /** `grant select on orders to reader` */
  private rights(): void {
    const isGiven = this.is('grant')
    const behind = isGiven ? ['to'] : this.db === 'sqlserver' || this.db === 'postgres' ? ['from', 'to'] : ['from']
    let isTold = false
    this.at++
    for (; !this.isKind('end') && !this.isSign(';'); ) {
      if (this.db === 'sqlserver' && isTold && this.beginsStatement() && !this.is('with')) return
      if (this.is(...behind)) isTold = true
      // `revoke grant option for select …`, `revoke admin option for a from b`
      if (this.isSign('(')) this.inBrackets(() => this.form())
      else if (this.isSign(')')) this.wrong('the end of the statement')
      else this.at++
    }
    if (!isTold) this.wrong(`${isGiven ? 'TO' : 'FROM'} and the name of a person or a role`)
  }

  protected explain(): void {
    this.at++
    if (this.db === 'oracle') {
      this.need('plan')
      while (!this.is('for') && !this.isKind('end') && !this.isSign(';')) this.at++
      this.need('for')
      return this.statement()
    }
    if (this.db === 'postgres' && this.isSign('(') && !this.beginsQuery()) this.inBrackets(() => this.form())
    while (this.takeOne('analyze', 'analyse', 'verbose', 'extended', 'partitions', 'format') || (this.takeSign('=') && ++this.at > 0));
    if (this.isMy && this.take('for', 'connection')) return void this.value()
    if (this.db === 'mysql') {
      if (this.take('into')) this.at++
      if (this.take('for', 'connection')) return void this.value()
      if (this.take('for', 'schema') || this.take('for', 'database')) this.name()
    }
    if (this.beginsStatement() || this.is('values', 'table', 'replace') || this.isSign('(')) return this.statement()
    // MySQL describes a table in the same words
    if (!this.isMy) this.wrong('a statement')
    this.names()
  }

  protected insert(): void {
    const isReplace = this.is('replace')
    this.at++
    if (this.db === 'sqlserver') this.top()
    if (this.isMy) while (this.takeOne('low_priority', 'delayed', 'high_priority', 'ignore'));
    if (this.db === 'oracle' && this.is('all', 'first', 'when')) return this.insertAll()
    if (!this.take('into') && (this.db === 'postgres' || this.db === 'oracle')) this.wrong('INTO')
    this.target()
    if (this.db === 'postgres' && this.take('as')) this.name()
    if (this.db === 'oracle' && this.isName() && !this.isSign('(')) this.at++
    if ((this.isMy || this.db === 'oracle') && this.take('partition')) this.inBrackets(() => this.form())
    if (this.db === 'sqlserver' && this.is('with')) this.hints()
    if (this.isSign('(') && !this.beginsQuery()) this.inBrackets(() => (this.isMy && this.isSign(')') ? undefined : this.list(() => this.assigned())))
    if (this.db === 'postgres' && this.is('overriding')) this.overriding()
    if (this.db === 'sqlserver') this.output()
    if (this.take('default', 'values')) {
      if (this.isMy || this.db === 'oracle') this.wrong('VALUES (…)')
    } else if ((this.isMy || this.db === 'oracle') && this.take('set')) this.assignments()
    else if (this.db === 'mysql' && this.is('values') && this.isAt(1, 'row')) this.query()
    else if (this.is('values') || (this.isMy && this.is('value'))) this.rows()
    else if (this.db === 'sqlserver' && this.is('exec', 'execute')) return this.form()
    else if (this.is('select', 'table', ...(this.db === 'sqlserver' ? [] : ['with'])) || this.isSign('(')) this.query()
    else this.wrong(this.db === 'sqlserver' && this.is('with') ? 'VALUES or SELECT. SQL Server takes WITH only before INSERT' : 'VALUES or a query')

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

  protected conflict(): void {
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

  protected insertAll(): void {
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

  protected overriding(): void {
    this.need('overriding')
    if (!this.takeOne('system', 'user')) this.wrong('SYSTEM or USER')
    this.need('value')
  }

  protected update(): void {
    this.at++
    if (this.db === 'sqlserver') this.top()
    if (this.isMy) {
      while (this.takeOne('low_priority', 'ignore'));
      this.list(() => this.joined())
      if (this.db === 'mariadb') this.portion()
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
    this.end(true)
  }

  /** `for portion of valid from '2026-01-01' to '2026-02-01'` */
  protected portion(): void {
    if (!this.take('for', 'portion')) return
    this.need('of')
    this.name('the name of a period')
    this.need('from')
    this.sum()
    this.need('to')
    this.sum()
  }

  protected assignments(): void {
    this.list(() => {
      const hasSeveral = this.isSign('(') && (this.db === 'postgres' || this.db === 'oracle')
      if (hasSeveral) this.inBrackets(() => this.list(() => this.assigned()))
      else if (this.isKind('param') && (this.db === 'sqlserver' || this.isMy)) this.at++
      else this.assigned()
      // `column.write(…)`
      if (this.db === 'sqlserver' && this.isSign('(')) return this.inBrackets(() => this.form())
      if (!this.isKind('sign') || !(this.isSign('=') || (this.isMy && this.isSign(':=')) || (this.db === 'sqlserver' && /^[-+*/%&|^]=$/.test(this.look().text)))) this.wrong('the sign =')
      this.at++
      if (this.db === 'sqlserver' && this.isName() && this.isSign('=', 1)) this.at += 2
      if (this.is('default') && !this.isSign('(', 1)) this.at++
      else if (hasSeveral && this.isSign('(') && !this.beginsQuery()) this.inBrackets(() => this.list(() => void (this.take('default') || this.value())))
      else this.value()
    })
  }

  protected assigned(): void {
    this.dotted('the name of a column')
    if (this.db === 'postgres') while (this.isSign('[') || this.isSign('.')) this.isSign('[') ? this.subscript() : (this.at++, this.part())
  }

  /** What stands behind the tables of UPDATE and DELETE. */
  protected end(isUpdate = false): void {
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
    this.returning(isUpdate)
  }

  protected returning(isUpdate = false): void {
    if (this.db === 'mysql' || this.db === 'sqlserver') return
    if (isUpdate && this.db === 'mariadb' && this.is('returning')) this.wrong('the end of the statement. MariaDB takes RETURNING only behind INSERT, REPLACE and DELETE')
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

  protected output(): void {
    while (this.take('output')) {
      this.targets()
      if (this.take('into')) {
        this.target()
        if (this.isSign('(')) this.columns()
      }
    }
  }

  protected delete(): void {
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
    } else {
      if (!this.is('using')) this.alias()
      if (this.takeOne('from', 'using')) this.list(() => this.joined())
    }
    this.end()
  }

  protected deleteMy(hasFrom: boolean): void {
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
        if (this.db === 'mariadb') {
          this.portion()
          this.behindAlias()
        }
      }
    } else {
      this.need('from')
      this.list(() => this.joined())
    }
    this.end()
  }

  protected merge(): void {
    this.at++
    if (this.db === 'sqlserver') this.top()
    if (!this.take('into') && this.db !== 'sqlserver') this.wrong('INTO')
    if (this.db === 'postgres') this.take('only')
    this.target()
    if (this.db === 'sqlserver' && this.is('with')) this.hints()
    if (!this.is('using')) this.alias()
    this.need('using')
    if (this.db === 'oracle') this.factor()
    else this.joined()
    this.need('on')
    if (this.db === 'oracle') {
      if (!this.isSign('(')) this.wrong('an opening bracket (. Oracle needs brackets around the condition behind ON')
      this.inBrackets(() => this.condition())
    } else this.condition()
    if (!this.is('when')) this.wrong('WHEN MATCHED or WHEN NOT MATCHED')
    while (this.take('when')) this.mergeCase()
    if (this.db === 'sqlserver') {
      this.output()
      if (this.take('option')) this.inBrackets(() => this.form())
      if (!this.isSign(';') && !(this.isSign(')') && this.depth === 0)) this.wrong('the sign ; that ends every MERGE')
    } else this.returning()
  }

  protected mergeCase(): void {
    let isNew = this.take('not')
    this.need('matched')
    if (this.db !== 'oracle' && this.take('by') && !this.take('target')) {
      this.need('source')
      isNew = false
    }
    if (this.db !== 'oracle' && this.take('and')) this.condition()
    this.need('then')
    // what is new can only be inserted, and what is there cannot
    if (isNew ? this.is('update', 'delete') : this.is('insert')) this.wrong(isNew ? 'INSERT behind WHEN NOT MATCHED' : 'UPDATE SET or DELETE behind WHEN MATCHED')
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
      if (this.db === 'postgres' && this.is('overriding')) this.overriding()
      if (this.db !== 'oracle' && this.take('default')) return this.need('values')
      if (!this.is('values')) this.wrong('VALUES')
      this.rows(true)
      if (this.db === 'oracle' && this.take('where')) this.condition()
    } else if (!(this.db !== 'oracle' && this.take('delete')) && !(this.db === 'postgres' && this.take('do', 'nothing'))) this.wrong('UPDATE SET, INSERT or DELETE')
  }
}

/** Throws a `SqlProblem` when the database would not read it. */
export function readSql(sql: string, database: SqlDatabase): void {
  new Parser(sql, database).all()
}
