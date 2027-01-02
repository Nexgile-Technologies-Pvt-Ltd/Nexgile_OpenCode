/**
 * From the SQL of a warehouse to the SQL of the PostgreSQL behind the fake, word by word. The rows then come from a real database, so a
 * condition, an order or a null means what it has to. What differs between the vendors stays theirs: how a name is written and found, which
 * functions there are, how a type is called, how a value gets its place. A function that the documents of the vendor do not have is refused,
 * also when PostgreSQL has it.
 */
import { CannotRead, tokensOf, type Token, type Vendor } from './tokens.ts'

/** What a value beside the text is for the warehouse. */
export interface GivenValue {
  /** The type in the words of the vendor, or null for one that takes the type of whatever stands beside it. */
  type: string | null
  value: string | null | ReadonlyArray<string | null>
}

export interface VendorSql {
  vendor: Vendor
  /** The schema with the functions of this vendor. */
  schema: string
  /** Functions that PostgreSQL has with the same name and meaning. */
  native: ReadonlySet<string>
  /** Functions that the fake makes, in `schema`. */
  own: ReadonlySet<string>
  /** Whose first argument is a part of a date: `dateadd(day, …)`. */
  partFirst: ReadonlySet<string>
  /** The type of PostgreSQL for one of the vendor, or null when there is none of this name. `inside`: what stands in the brackets. */
  typeOf(name: string, args: readonly string[], inside: string): { pg: string; said: string } | null
  /** How a name of a column or an alias is kept: with the capitals that the warehouse gives it. */
  nameOf(name: string, isQuoted: boolean): string
  /** Where a table is kept, or null when it is nowhere. Without a schema the session looks for it. */
  placeOf(parts: ReadonlyArray<{ name: string; isQuoted: boolean }>): { schema: string; name: string } | null
}

export class UnknownFunction extends Error {}
export class UnknownType extends Error {}
export class UnknownTable extends Error {}

export interface Translated {
  text: string
  /** The first word of the statement, in small letters. */
  verb: string
  /** The tables after "from" and "join", as they are kept. */
  tables: { schema: string; name: string }[]
  /** How the names of the answer are written, for a vendor that does not look at capitals. */
  written: Map<string, string>
  /** For a statement that makes a table or changes a column: the types in the words of the vendor. */
  columns: { name: string; written: string; said: string }[]
  /** The table that is made or changed. */
  target: { schema: string; name: string } | null
  /** A column with a new name. */
  renamed: { name: string; written: string } | null
  /** Of a view that is made: the statement as it came, which its owner can read again. */
  made: string | null
}

/** Words that stay what they are. Every other word is a name. */
const WORDS = new Set(
  (
    'select from where and or not null is in exists between like escape case when then else end distinct as on join left right inner outer full cross group by order asc desc nulls first last limit offset having ' +
    'union all except intersect with recursive true false values insert into update set delete create table view or replace drop alter rename to column add primary key references foreign constraint unique check default ' +
    'over partition rows range unbounded preceding following current row current_date current_timestamp any some using natural lateral cascade if type schema cube rollup grouping sets filter within ' +
    'for share with'
  ).split(' '),
)
/** Before a bracket they are no function. */
const NO_FUNCTION = new Set('in and or not on where select values as from exists when then else by having union all over any some distinct key references join using set between like limit offset case intersect except check unique with table lateral is order into'.split(' '))

interface Frame {
  /** The function whose arguments these are, or null for a bracket. */
  call: string | null
  /** The next name is one of a table. */
  isTableNext: boolean
  /** A comma here is followed by a table. */
  isInFrom: boolean
  isWith: boolean
  /** What ends the frame in the place of its bracket. */
  end: string
}

export const quotedName = (name: string): string => `"${name.replaceAll('"', '""')}"`
const placed = ({ schema, name }: { schema: string; name: string }): string => (schema === '' ? quotedName(name) : `${quotedName(schema)}.${quotedName(name)}`)
export const textLiteral = (text: string): string => {
  if (text.includes('\0')) throw new CannotRead('Invalid character in a text', '\\0', 0)
  return `'${text.replaceAll("'", "''")}'`
}

export function translate(statement: string, sql: VendorSql, values: ReadonlyMap<string, GivenValue> = new Map()): Translated {
  const made = new Translation(tokensOf(statement, sql.vendor), sql, values).run()
  return made.verb === 'create' && made.columns.length === 0 && /^\s*create\s+view\b/i.test(statement) ? { ...made, made: statement.trim() } : made
}

class Translation {
  private out: string[] = []
  private at = 0
  private readonly frames: Frame[] = [{ call: null, isTableNext: false, isInFrom: false, isWith: false, end: '' }]
  private readonly known = new Set<string>()
  private readonly result: Omit<Translated, 'text' | 'verb'> = { tables: [], written: new Map(), columns: [], target: null, renamed: null, made: null }

  constructor(
    private readonly tokens: Token[],
    private readonly sql: VendorSql,
    private readonly values: ReadonlyMap<string, GivenValue>,
  ) {}

  run(): Translated {
    const [first] = this.tokens
    if (first === undefined) throw new CannotRead('Empty SQL statement.', '', 0)
    const verb = first.kind === 'word' ? first.text.toLowerCase() : first.text
    // one ";" may stand at the end
    if (this.tokens.at(-1)!.text === ';' && this.tokens.at(-1)!.kind === 'sign') this.tokens.pop()
    if (verb === 'create' && this.word(1) === 'table') this.createTable()
    else if (['create', 'drop'].includes(verb) && ['view', 'table'].includes(this.word(1))) {
      this.at += 2
      this.out.push(verb, this.word(-1))
      if (verb === 'drop' && this.word() === 'if' && this.word(1) === 'exists') {
        this.at += 2
        this.out.push('if exists')
      }
      this.result.target = this.target()
    }
    else if (verb === 'alter') this.alterTable()
    while (this.at < this.tokens.length) this.step()
    if (this.frames.length > 1) throw this.wrong(undefined, 'unexpected end of the statement')
    return { ...this.result, text: this.out.join(' '), verb }
  }

  private get frame(): Frame {
    return this.frames.at(-1)!
  }
  private peek(ahead = 0): Token | undefined {
    return this.tokens[this.at + ahead]
  }
  /** The word at this place in small letters, or an empty text when none stands there. */
  private word(ahead = 0): string {
    const token = this.peek(ahead)
    return token?.kind === 'word' ? token.text.toLowerCase() : ''
  }
  private isSign(sign: string, ahead = 0): boolean {
    const token = this.peek(ahead)
    return token?.kind === 'sign' && token.text === sign
  }
  private wrong(token: Token | undefined, why = 'syntax error'): CannotRead {
    return new CannotRead(why, token?.text ?? '<EOF>', token?.at ?? 0)
  }
  private take(): Token {
    const token = this.tokens[this.at++]
    if (token === undefined) throw this.wrong(undefined)
    return token
  }
  private takeSign(sign: string): void {
    const token = this.take()
    if (token.kind !== 'sign' || token.text !== sign) throw this.wrong(token)
  }
  private isName(ahead = 0): boolean {
    const token = this.peek(ahead)
    return token?.kind === 'name' || (token?.kind === 'word' && !WORDS.has(token.text.toLowerCase()))
  }
  private nameOf(token: Token): string {
    return this.sql.nameOf(token.text, token.kind === 'name')
  }
  private remember(token: Token): string {
    const name = this.nameOf(token)
    this.result.written.set(name, token.text)
    return quotedName(name)
  }

  private step(): void {
    const token = this.take()
    const { frame } = this
    switch (token.kind) {
      case 'text': return void this.out.push(this.sql.vendor === 'bigquery' ? `${textLiteral(token.text)}::text` : textLiteral(token.text))
      case 'bytes': return void this.out.push(`cast('\\x${token.text}' as bytea)`)
      case 'number': return void this.out.push(token.text)
      // the database behind it gets the values itself
      case 'place': return void this.out.push(this.sql.vendor === 'redshift' ? `$${token.text}` : this.valueAt(token))
      case 'name':
        if (frame.isTableNext) return this.fromItem(token)
        return this.column(token)
      case 'sign': return this.sign(token)
      case 'word': return this.oneWord(token)
    }
  }

  private sign(token: Token): void {
    const { frame } = this
    switch (token.text) {
      case '(':
        this.frames.push({ call: null, isTableNext: frame.isTableNext && this.word() !== 'select' && this.word() !== 'with' && !this.isSign('('), isInFrom: frame.isTableNext && this.word() !== 'select', isWith: false, end: ')' })
        frame.isTableNext = false
        return void this.out.push('(')
      case ')': {
        if (this.frames.length === 1 || frame.call === '[') throw this.wrong(token)
        this.out.push(this.frames.pop()!.end)
        return
      }
      case ',':
        this.out.push(',')
        if (frame.isInFrom) frame.isTableNext = true
        return
      case ';': throw this.wrong(token)
      case '::': {
        if (this.sql.vendor === 'bigquery') throw this.wrong(token)
        return void this.out.push(`::${this.type().pg}`)
      }
      case '=>': case '<=>':
        if (this.sql.vendor === 'redshift') throw this.wrong(token)
        return void this.out.push(token.text === '=>' ? '=>' : 'is not distinct from')
      case '[':
        // a list: `[1, 2]`. After a name it would be one item of it.
        if (this.sql.vendor !== 'bigquery' || /[\w")]$/.test(this.lastOut())) throw this.wrong(token)
        this.frames.push({ call: '[', isTableNext: false, isInFrom: false, isWith: false, end: ')' })
        return void this.out.push('jsonb_build_array(')
      case ']':
        if (frame.call !== '[') throw this.wrong(token)
        return void this.out.push(this.frames.pop()!.end)
      case '{': case '}': throw this.wrong(token)
      default: return void this.out.push(token.text)
    }
  }

  private oneWord(token: Token): void {
    const word = token.text.toLowerCase()
    const { frame } = this
    const isCall = this.isSign('(')
    if (frame.isWith && !['as', 'select', 'recursive'].includes(word)) {
      this.known.add(this.nameOf(token))
      return void this.out.push(quotedName(this.nameOf(token)))
    }
    if (frame.isTableNext && !(isCall && word !== 'table') && !['select', 'lateral', 'table', 'unnest'].includes(word)) return this.fromItem(token)
    switch (word) {
      case 'with':
        // "with time zone" and the like do not come here, because types are read as a whole
        // `insert into place (columns) with …` begins a question too
        if (['select', '('].includes(this.lastOut()) || this.out.length === 0 || this.lastOut() === 'as' || (this.result.target !== null && this.frames.length === 1)) frame.isWith = true
        return void this.out.push('with')
      case 'select':
        frame.isWith = frame.isInFrom = frame.isTableNext = false
        return void this.out.push('select')
      case 'from': {
        this.out.push('from')
        const isPart = frame.call !== null && ['extract', 'substring', 'trim'].includes(frame.call)
        if (!isPart && !/^(?:is|not) distinct$/.test(this.out.slice(-3, -1).join(' '))) frame.isTableNext = frame.isInFrom = true
        return
      }
      case 'join':
        frame.isTableNext = frame.isInFrom = true
        return void this.out.push('join')
      case 'where': case 'group': case 'order': case 'having': case 'limit': case 'union': case 'except': case 'intersect':
        if (frame.call === null) frame.isInFrom = false
        return void this.out.push(word)
      case 'as': {
        // `try_cast(a as date)`: a function here, told by the nothing behind it what to make
        if (frame.call === 'try_cast') return void this.out.push(`, null::${this.type().pg}`)
        this.out.push('as')
        if (frame.call === 'cast') return void this.out.push(this.type().pg)
        // here every word is a name, also one like "last"
        if (this.peek()?.kind === 'name' || !['', 'select', 'with', 'values', 'materialized', 'not'].includes(this.word())) this.out.push(this.remember(this.take()))
        return
      }
      case 'table':
        // `table(flatten(…))`
        if (frame.isTableNext && isCall && this.sql.vendor === 'snowflake') {
          this.take()
          frame.isTableNext = false
          this.frames.push({ call: null, isTableNext: false, isInFrom: false, isWith: false, end: '' })
          return
        }
        return void this.out.push('table')
      case 'into': case 'update':
        this.out.push(word)
        this.result.target = this.target()
        return
      case 'rlike':
        if (this.sql.vendor !== 'databricks') break
        return void this.out.push('~')
      case 'interval': return this.interval()
      case 'struct':
        if (this.sql.vendor !== 'bigquery' || !isCall) break
        return this.struct()
      case 'x':
        // bytes: `X'00ff'`
        if (this.peek()?.kind !== 'text' || this.sql.vendor === 'bigquery' || this.sql.vendor === 'redshift') break
        return void this.out.push(`cast('\\x${this.take().text}' as bytea)`)
      case 'date': case 'time': case 'timestamp': case 'datetime': case 'timestamp_ntz': case 'timestamp_ltz': case 'numeric': case 'bignumeric':
        if (this.peek()?.kind !== 'text') break
        return void this.out.push(`${this.typeNamed(token, [], '').pg} ${textLiteral(this.take().text)}`)
      case 'unnest':
        // as a table alone: `from unnest(@list) as item`
        if (this.sql.vendor === 'redshift') break
        if (!frame.isInFrom || !isCall) throw this.wrong(token)
        frame.isTableNext = false
        return void this.out.push(`unnest(${this.inBrackets()})`)
      case 'in':
        // `x in unnest(@list)`
        if (this.word() === 'unnest' && this.isSign('(', 1) && this.sql.vendor !== 'redshift') {
          this.take()
          return void this.out.push(`in (select unnest(${this.inBrackets()}))`)
        }
        return void this.out.push('in')
      case 'ilike':
        if (this.sql.vendor === 'bigquery') break
        return void this.out.push('ilike')
      case 'at':
        if (this.sql.vendor !== 'redshift' || this.word() !== 'time' || this.word(1) !== 'zone') break
        this.at += 2
        return void this.out.push('at time zone')
      case 'current_user': case 'session_user': case 'user':
        if (this.sql.vendor !== 'redshift' || isCall) break
        return void this.out.push(`${this.sql.schema}."current_user"()`)
      case 'sysdate':
        if (this.sql.vendor !== 'redshift') break
        return void this.out.push(`${this.sql.schema}."getdate"()`)
    }
    if (isCall && !NO_FUNCTION.has(word)) return this.call(token, word)
    if (WORDS.has(word)) return void this.out.push(word)
    this.column(token)
  }

  private lastOut(): string {
    return this.out.at(-1) ?? ''
  }

  /** What stands in the brackets that come next, as one text. */
  private inBrackets(): string {
    this.takeSign('(')
    const [before, depth] = [this.out, this.frames.length]
    this.out = []
    this.frames.push({ call: null, isTableNext: false, isInFrom: false, isWith: false, end: '' })
    while (this.frames.length > depth) this.step()
    const inside = this.out.join(' ')
    this.out = before
    return inside
  }

  /** `struct('x' as name, 1 as n)`: each value stands before its name, and PostgreSQL wants it behind. */
  private struct(): void {
    this.takeSign('(')
    const [before, depth, parts] = [this.out, this.frames.length + 1, [] as string[]]
    this.frames.push({ call: 'struct', isTableNext: false, isInFrom: false, isWith: false, end: ')' })
    do {
      this.out = []
      while (this.frames.length > depth || !(this.word() === 'as' || this.isSign(',') || this.isSign(')'))) this.step()
      if (this.word() !== 'as') throw this.wrong(this.peek())
      this.take()
      parts.push(textLiteral(this.take().text), this.out.join(' '))
    } while (this.isSign(',') && this.take())
    this.out = before
    this.out.push(`jsonb_build_object(${parts.join(', ')}`)
  }

  /** `interval 2 day`, `interval '1' minute`. */
  private interval(): void {
    if (this.sql.vendor === 'redshift' && this.peek()?.kind !== 'text') throw this.wrong(this.peek())
    const parts = /^(second|minute|hour|day|week|month|quarter|year)s?$/i
    if (this.peek()?.kind === 'text') {
      const text = this.take().text
      const part = parts.exec(this.word())
      if (part) this.take()
      return void this.out.push(`interval ${textLiteral(part ? `${text} ${part[1]!.toLowerCase()}` : text)}`)
    }
    let amount: string
    if (this.isSign('(')) amount = this.inBrackets()
    else {
      const token = this.take()
      if (token.kind !== 'number' && token.kind !== 'place') throw this.wrong(token)
      amount = token.kind === 'number' ? token.text : this.valueAt(token)
    }
    const token = this.take()
    const part = parts.exec(token.text)
    if (!part) throw this.wrong(token)
    this.out.push(`((${amount}) * interval '1 ${part[1]!.toLowerCase()}')`)
  }

  private call(token: Token, word: string): void {
    this.take()
    if (word === 'cast') {
      this.frames.push({ call: 'cast', isTableNext: false, isInFrom: false, isWith: false, end: ')' })
      return void this.out.push('cast(')
    }
    const isOwn = this.sql.own.has(word)
    if (!isOwn && !this.sql.native.has(word)) throw new UnknownFunction(token.text)
    this.out.push(isOwn ? `${this.sql.schema}.${quotedName(word)}(` : `${word}(`)
    this.frames.push({ call: word, isTableNext: false, isInFrom: false, isWith: false, end: ')' })
    if (this.sql.partFirst.has(word)) {
      const part = this.take()
      if (part.kind !== 'word' && part.kind !== 'text') throw this.wrong(part)
      this.out.push(textLiteral(part.text.toLowerCase()))
    }
    // `date_diff(a, b, day)`: a word that is alone between a comma and the end is a part of a date
    if (this.sql.vendor === 'bigquery' && word === 'date_diff') {
      let [depth, end] = [0, this.at]
      for (; end < this.tokens.length; end++) {
        const { kind, text } = this.tokens[end]!
        if (kind === 'sign' && text === '(') depth++
        if (kind === 'sign' && text === ')' && depth-- === 0) break
      }
      const last = this.tokens[end - 1]
      if (last?.kind !== 'word') throw this.wrong(last)
      this.tokens[end - 1] = { ...last, kind: 'text', text: last.text.toLowerCase() }
    }
  }

  /** A column, with the table before it when one is named. */
  private column(token: Token): void {
    const parts = [this.nameOf(token)]
    let last = token
    while (this.isSign('.')) {
      this.take()
      const next = this.take()
      if (next.kind === 'sign' && next.text === '*') return void this.out.push(`${parts.map(quotedName).join('.')}.*`)
      if (next.kind !== 'word' && next.kind !== 'name') throw this.wrong(next)
      parts.push(this.nameOf(next))
      last = next
    }
    this.result.written.set(parts.at(-1)!, last.text)
    this.out.push(parts.slice(-2).map(quotedName).join('.'))
  }

  private path(first: Token = this.take()): { name: string; isQuoted: boolean }[] {
    const tokens = [first]
    while (this.isSign('.')) {
      this.take()
      tokens.push(this.take())
    }
    for (const token of tokens) if (token.kind !== 'word' && token.kind !== 'name') throw this.wrong(token)
    // BigQuery takes a whole path in one pair of quotes
    if (this.sql.vendor === 'bigquery') return tokens.flatMap(({ text, kind }): { name: string; isQuoted: boolean }[] => (kind === 'name' ? text.split('.').map((name) => ({ name, isQuoted: true })) : [{ name: text, isQuoted: false }]))
    return tokens.map(({ text, kind }) => ({ name: text, isQuoted: kind === 'name' }))
  }
  private target(): { schema: string; name: string } {
    const path = this.path()
    const place = this.sql.placeOf(path)
    if (place === null) throw new UnknownTable(path.map(({ name }) => name).join('.'))
    this.out.push(placed(place))
    return place
  }

  /** A table of "from", with its alias. Without one it gets its own name as an alias, because it is kept under another one. */
  private fromItem(first: Token): void {
    this.frame.isTableNext = false
    if (this.sql.vendor === 'redshift' && first.text.toLowerCase() === LATE_COLUMNS) return this.lateColumns()
    const path = this.path(first)
    const last = path.at(-1)!
    const own = this.sql.nameOf(last.name, last.isQuoted)
    let text: string
    if (path.length === 1 && this.known.has(own)) text = quotedName(own)
    else {
      const place = this.sql.placeOf(path)
      if (place === null) throw new UnknownTable(path.map(({ name }) => name).join('.'))
      this.result.tables.push(place)
      text = placed(place)
    }
    let sample = this.sample('databricks')
    let alias = own
    if (this.word() === 'as') this.take()
    if (this.isName() && !['tablesample', 'sample', 'qualify', 'pivot', 'window'].includes(this.word())) alias = this.nameOf(this.take())
    sample ||= this.sample('snowflake', 'bigquery')
    this.out.push(`${text} as ${quotedName(alias)}${sample}`)
  }

  /** `pg_get_late_binding_view_cols() cols(view_schema name, …)`: Redshift gives rows without names, and whoever asks has to name them. */
  private lateColumns(): void {
    this.takeSign('(')
    this.takeSign(')')
    if (this.word() === 'as') this.take()
    const alias = this.take()
    this.takeSign('(')
    const names: string[] = []
    for (let isMore = true; isMore; ) {
      names.push(quotedName(this.nameOf(this.take())))
      this.take()
      isMore = this.isSign(',')
      if (isMore) this.take()
    }
    this.takeSign(')')
    if (names.length !== 5) throw this.wrong(alias, 'a column definition list is required for functions returning "record"')
    this.result.tables.push({ schema: this.sql.schema, name: LATE_COLUMNS })
    this.out.push(`${this.sql.schema}.${LATE_COLUMNS} as ${quotedName(this.nameOf(alias))} (${names.join(', ')})`)
  }

  /** They say it in several ways, and only one of them in front of the alias. */
  private sample(...vendors: Vendor[]): string {
    const word = this.word()
    if (!vendors.includes(this.sql.vendor) || (word !== 'tablesample' && !(word === 'sample' && this.sql.vendor === 'snowflake'))) return ''
    this.take()
    let how = 'bernoulli'
    if (this.sql.vendor !== 'databricks' && !this.isSign('(')) {
      const said = this.take()
      const known: Record<string, string> = this.sql.vendor === 'snowflake' ? { bernoulli: 'bernoulli', row: 'bernoulli', system: 'system', block: 'system' } : { system: 'system' }
      how = known[said.text.toLowerCase()] ?? ''
      if (how === '') throw this.wrong(said)
    } else if (this.sql.vendor === 'bigquery') throw this.wrong(this.peek())
    this.takeSign('(')
    const percent = this.take()
    if (percent.kind !== 'number') throw this.wrong(percent)
    if (this.sql.vendor !== 'snowflake' && this.word() !== 'percent') throw this.wrong(this.peek())
    if (this.word() === 'percent') this.take()
    this.takeSign(')')
    return ` tablesample ${how} (${percent.text})`
  }

  private valueAt(token: Token): string {
    const given = this.values.get(token.text)
    if (given === undefined) throw new MissingValue(token.text)
    const { type, value } = given
    const pg = type === null ? null : this.typeFrom(type).pg
    if (typeof value === 'object' && value !== null) return `array[${value.map((item) => (item === null ? 'null' : textLiteral(item))).join(', ')}]::${pg ?? 'text'}[]`
    const literal = value === null ? 'null' : textLiteral(value)
    return pg === null ? literal : `cast(${literal} as ${pg})`
  }

  private typeNamed(token: Token, args: readonly string[], inside: string): { pg: string; said: string } {
    const found = this.sql.typeOf(token.text.toUpperCase(), args, inside)
    if (found === null) throw new UnknownType(token.text)
    return found
  }
  /** A type as it stands at this place: `NUMBER(38, 0)`, `ARRAY<STRUCT<a: INT>>`, `STRING COLLATE UNICODE_CI`. */
  private type(): { pg: string; said: string } {
    const token = this.take()
    if (token.kind !== 'word') throw this.wrong(token)
    let named = token
    if (/^double$/i.test(token.text) && this.word() === 'precision') (this.take(), (named = { ...token, text: 'DOUBLE PRECISION' }))
    if (/^(?:character|binary)$/i.test(token.text) && this.word() === 'varying') (this.take(), (named = { ...token, text: `${token.text} VARYING` }))
    const args: string[] = []
    if (this.isSign('(')) {
      this.take()
      while (!this.isSign(')')) {
        const one = this.take()
        if (one.kind === 'number' || one.kind === 'word') args.push(one.text)
        else if (one.text !== ',') throw this.wrong(one)
      }
      this.take()
    }
    let inside = ''
    if (this.isSign('<')) {
      let depth = 0
      do {
        const one = this.take()
        if (one.text === '<') depth++
        if (one.text === '>') depth--
        // the space is a part of how it is said
        inside += one.kind === 'word' && /[\w:]$/.test(inside) && !inside.endsWith(':') ? ` ${one.text}` : one.kind === 'place' ? `:${one.text}` : one.text === ',' ? ', ' : one.text
      } while (depth > 0)
    }
    // `timestamp with time zone`
    if (/^time(?:stamp)?$/i.test(named.text) && ['with', 'without'].includes(this.word()) && this.word(1) === 'time' && this.word(2) === 'zone') {
      if (this.word() === 'with') named = { ...named, text: `${named.text}TZ` }
      this.at += 3
    }
    const found = this.typeNamed(named, args, inside)
    if (this.word() !== 'collate') return found
    this.take()
    const collation = this.take()
    return { pg: found.pg, said: `${found.said} COLLATE ${collation.kind === 'text' ? `'${collation.text}'` : collation.text}` }
  }
  private typeFrom(text: string): { pg: string; said: string } {
    return new Translation(tokensOf(text, this.sql.vendor === 'bigquery' ? 'bigquery' : this.sql.vendor), this.sql, new Map()).type()
  }

  /** `create table t (a type …, primary key (a))` and `create table t as select …`. */
  private createTable(): void {
    this.at += 2
    this.out.push('create table')
    this.result.target = this.target()
    if (!this.isSign('(')) return
    this.take()
    this.out.push('(')
    this.frames.push({ call: null, isTableNext: false, isInFrom: false, isWith: false, end: ')' })
    for (let isFirst = true; ; isFirst = false) {
      if (!isFirst) {
        const token = this.take()
        if (token.kind === 'sign' && token.text === ')') break
        if (token.kind !== 'sign' || token.text !== ',') throw this.wrong(token)
        this.out.push(',')
      }
      if (['primary', 'foreign', 'unique', 'constraint', 'check'].includes(this.word())) {
        this.untilComma()
        continue
      }
      const token = this.take()
      const name = this.nameOf(token)
      const { pg, said } = this.type()
      this.result.columns.push({ name, written: token.text, said })
      this.out.push(quotedName(name), pg)
      this.untilComma()
    }
    this.frames.pop()
    this.out.push(')')
  }
  /** The rest of a line of a table: `not null primary key`, `references t (a)`. */
  private untilComma(): void {
    for (let depth = 0; ; ) {
      const token = this.peek()
      if (token === undefined) throw this.wrong(undefined)
      if (depth === 0 && token.kind === 'sign' && (token.text === ',' || token.text === ')')) return
      const word = this.word()
      if (word === 'references') {
        this.take()
        this.out.push('references')
        this.target()
        continue
      }
      // such a key is only said, and nobody checks it
      if (word === 'not' && this.word(1) === 'enforced') {
        this.at += 2
        continue
      }
      if (word === 'comment') {
        this.at += 2
        continue
      }
      if (token.kind === 'sign' && token.text === '(') depth++
      if (token.kind === 'sign' && token.text === ')') depth--
      this.step()
    }
  }

  private alterTable(): void {
    if (this.word(1) !== 'table') return
    this.at += 2
    this.out.push('alter table')
    this.result.target = this.target()
    const word = this.word()
    if (word === 'rename' && this.word(1) === 'column') {
      this.at += 2
      const from = this.nameOf(this.take())
      if (this.word() !== 'to') throw this.wrong(this.peek())
      this.take()
      const to = this.take()
      this.result.renamed = { name: this.nameOf(to), written: to.text }
      this.out.push(`rename column ${quotedName(from)} to ${quotedName(this.nameOf(to))}`)
      return
    }
    if (word === 'rename' && this.word(1) === 'to') {
      this.at += 2
      const path = this.path()
      // BigQuery wants the new name alone
      if (this.sql.vendor === 'bigquery' && path.length > 1) throw this.wrong(this.peek())
      this.out.push(`rename to ${quotedName(this.sql.vendor === 'bigquery' ? path[0]!.name : this.sql.placeOf(path)!.name)}`)
      return
    }
    if (word === 'drop' && this.word(1) === 'column') {
      this.at += 2
      this.out.push(`drop column ${quotedName(this.nameOf(this.take()))}`)
      return
    }
    if (word === 'add' && this.word(1) === 'column') {
      this.at += 2
      const token = this.take()
      const { pg, said } = this.type()
      this.result.columns.push({ name: this.nameOf(token), written: token.text, said })
      this.out.push(`add column ${quotedName(this.nameOf(token))} ${pg}`)
      return
    }
    // `alter column c set data type t`, in Databricks `alter column c type t`
    if (word === 'alter' && this.word(1) === 'column') {
      this.at += 2
      const token = this.take()
      const name = this.nameOf(token)
      if (this.word() === 'set') this.at += 2
      if (this.word() !== 'type') throw this.wrong(this.peek())
      this.take()
      const { pg, said } = this.type()
      this.result.columns.push({ name, written: token.text, said })
      this.out.push(`alter column ${quotedName(name)} type ${pg} using ${quotedName(name)}::text::${pg}`)
      return
    }
    throw this.wrong(this.peek())
  }
}

/** What Redshift knows about the columns of a view that is bound late. */
const LATE_COLUMNS = 'pg_get_late_binding_view_cols'
export class MissingValue extends Error {}
