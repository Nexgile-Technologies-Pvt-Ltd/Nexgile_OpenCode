/**
 * A question in SOQL, read word by word before it goes out: it stays in the kinds of records that somebody has allowed, each of its fields is one that
 * the account may see, and a value of the input can only ever be a value.
 *
 * - https://developer.salesforce.com/docs/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select.htm
 * - https://developer.salesforce.com/docs/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select_dateformats.htm
 * - https://developer.salesforce.com/docs/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_relationships_and_polymorph_keys.htm
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import type { FieldType, RecordField, RecordKind } from '../fields.ts'
import type { FunctionParts } from '../index.ts'
import { CURRENCY, idOf, isDay, like, moment, quoted } from './records.ts'

export interface Column {
  /** As the question names it, or the other name that it gives. */
  column: string
  title: string
  type: FieldType | 'amount'
  /** Where it stands in a record of the answer. */
  at: string[]
  /** Where its currency stands. Null: the same for all, or it is no amount. */
  currencyAt: string[] | null
}
export interface Question {
  text: string
  kind: string
  columns: Column[]
  /** `SELECT COUNT()`: the answer has only a number. */
  isCount: boolean
  /** Its amounts are sums, in the one currency of the company. */
  isGrouped: boolean
  hasLongTexts: boolean
}
export type Given = ReadonlyMap<string, readonly string[]>

interface Token { is: 'word' | 'text' | 'number' | 'time' | 'money' | 'value' | 'sign'; value: string }
const TOKENS: ReadonlyArray<readonly [Token['is'], RegExp]> = [
  ['text', /'(?:[^'\\\n\r]|\\(?:[nrtbfNRTBF"'\\_%]|[uU][0-9A-Fa-f]{4}))*'/y],
  ['value', /:[A-Za-z]\w*/y],
  ['time', /\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:?\d\d))?(?![\w.])/y],
  ['number', /[+-]?\d+(?:\.\d+)?(?![\w.])/y],
  ['money', /[A-Z]{3}\d+(?:\.\d+)?(?![\w.])/y],
  ['word', /[A-Za-z]\w*(?:\.[A-Za-z]\w*)*(?::\d+)?/y],
  ['sign', /<=|>=|!=|<>|[=<>(),]/y],
]
function tokensOf(source: string): Token[] {
  const all: Token[] = []
  for (let at = 0; at < source.length; ) {
    if (/\s/.test(source[at]!)) { at++; continue }
    const found = TOKENS.map(([is, pattern]): Token | null => { pattern.lastIndex = at; const [value] = pattern.exec(source) ?? []; return value === undefined ? null : { is, value } }).find((one) => one !== null)
    if (!found) throw new BadInput(source[at] === "'" ? 'A text in the question has no end, or a "\\" that means nothing. A text stands between two \', and a \' inside of it is written \\\'.' : `The question has a sign that SOQL does not know here: ${JSON.stringify(source.slice(at, at + 20))}.`)
    all.push(found)
    at += found.value.length
  }
  return all
}

const LITERALS = /^(?:YESTERDAY|TODAY|TOMORROW|(?:LAST|NEXT)_90_DAYS|(?:LAST|THIS|NEXT)_(?:WEEK|MONTH|(?:FISCAL_)?(?:QUARTER|YEAR))|(?:(?:LAST|NEXT)_N_(?:DAYS|WEEKS|MONTHS|(?:FISCAL_)?(?:QUARTERS|YEARS))|N_(?:DAYS|WEEKS|MONTHS|(?:FISCAL_)?(?:QUARTERS|YEARS))_AGO):\d{1,4})$/i
const SUMS = new Set(['COUNT', 'COUNT_DISTINCT', 'SUM', 'AVG', 'MIN', 'MAX'])
const OF_DAYS = new Set(['CALENDAR_MONTH', 'CALENDAR_QUARTER', 'CALENDAR_YEAR', 'DAY_IN_MONTH', 'DAY_IN_WEEK', 'DAY_IN_YEAR', 'DAY_ONLY', 'FISCAL_MONTH', 'FISCAL_QUARTER', 'FISCAL_YEAR', 'HOUR_IN_DAY', 'WEEK_IN_MONTH', 'WEEK_IN_YEAR'])
const AS_READ = new Map([['TOLABEL', 'toLabel'], ['FORMAT', 'FORMAT']])
/** Of a record that can be of several kinds, this is all that each of them has. */
const NAMED: RecordKind = {
  kind: 'Name', title: 'Name',
  fields: ([['Id', 'record'], ['Name', 'text'], ['Type', 'text'], ['FirstName', 'text'], ['LastName', 'text'], ['Title', 'text'], ['Email', 'text'], ['Phone', 'text'], ['Username', 'text'], ['Alias', 'text'], ['IsActive', 'boolean']] as const).map(([name, type]) => ({ name, title: name, type })),
}
type Place = 'select' | 'where' | 'group' | 'having' | 'order'
/** What stands on one side of a condition, or in one column. */
interface Side { text: string; title: string; type: FieldType | 'amount'; field: RecordField | null; at: string[]; isSum: boolean }
interface Scope { there: RecordKind; names: string[] }
const MOST_TOKENS = 5_000
/** "Aggregate query does not support queryMore()": groups come in one answer of 2,000 lines, and one of them says that there are more. */
export const MOST_GROUPS = 1_999

export async function readQuestion(source: string, { kinds, given, most }: { kinds: readonly string[]; given: Given; most: number }, { fields }: Pick<FunctionParts, 'fields'>): Promise<Question> {
  const tokens = tokensOf(source)
  if (tokens.length > MOST_TOKENS) throw new BadInput('This question is too long.')
  let at = 0
  const used = new Set<string>()
  const peek = (ahead = 0): Token | undefined => tokens[at + ahead]
  const isWord = (...words: string[]) => words.every((word, index) => peek(index)?.is === 'word' && peek(index)!.value.toUpperCase() === word)
  const take = (...words: string[]) => isWord(...words) && ((at += words.length), true)
  const isSign = (value: string, ahead = 0) => peek(ahead)?.is === 'sign' && peek(ahead)!.value === value
  const sign = (value: string) => isSign(value) && (at++, true)
  const odd = (wanted: string) => new BadInput(`The question cannot be read ${peek() ? `at ${JSON.stringify(startOf(tokens.slice(at, at + 4).map(({ value }) => value).join(' '), 60))}` : 'to its end'}: ${wanted} has to stand here.`)
  const needSign = (value: string) => { if (!sign(value)) throw odd(`"${value}"`) }

  async function kindNamed(name: string): Promise<RecordKind> {
    const kind = kinds.find((one) => one.toLowerCase() === name.toLowerCase())
    if (kind === undefined) throw new BadInput(`The question reads "${name}", and "kinds" does not name it.`)
    return kind === NAMED.kind ? NAMED : fields(kind)
  }
  /** "Account.Owner.Name", from the kind that is asked for. */
  async function fieldAt(path: string, { there: start, names }: Scope): Promise<{ text: string; field: RecordField; there: RecordKind; at: string[] }> {
    const steps = path.split('.')
    if (steps.length > 1 && names.includes(steps[0]!.toLowerCase())) steps.shift()
    const last = steps.pop()!
    const way: string[] = []
    let there = start
    for (const step of steps) {
      const leads = (one: RecordField): boolean => one.way?.toLowerCase() === step.toLowerCase()
      const over: RecordField | undefined = there.fields.find(leads) ?? (there === NAMED ? undefined : (await fields(there.kind, [/__r$/i.test(step) ? `${step.slice(0, -1)}c` : `${step}Id`])).fields.find(leads))
      if (!over) throw new BadInput(`From "${there.title}" no field leads to "${step}", or the account of the connection may not see it.`)
      way.push(over.way!)
      const to = over.to ?? []
      there = await kindNamed(to.length === 1 ? to[0]!.kind : NAMED.kind)
    }
    const named = (one: RecordField): boolean => one.name.toLowerCase() === last.toLowerCase()
    // an administrator over there may have made it today
    const field = there.fields.find(named) ?? (there === NAMED ? undefined : (await fields(there.kind, [last])).fields.find(named))
    if (!field) throw new BadInput(`"${there.title}" has no field "${last}" in Salesforce, or the account of the connection may not see it.`)
    return { text: [...way, field.name].join('.'), field, there, at: [...way, field.name] }
  }
  function name(what: string): string {
    const token = peek()
    if (token?.is !== 'word' || token.value.includes(':')) throw odd(what)
    at++
    return token.value
  }

  async function side(scope: Scope, place: Place): Promise<Side> {
    const word = name(place === 'select' ? 'a field' : 'a field or a function')
    const [upper, isCalled] = [word.toUpperCase(), isSign('(')]
    if (!isCalled) {
      const { text, field, at: where } = await fieldAt(word, scope)
      return { text, title: field.title, type: field.isAmount ? 'amount' : field.type, field, at: where, isSum: false }
    }
    at++
    const inside = async (): Promise<{ text: string; field: RecordField }> => {
      const { text, field } = await fieldAt(name('a field'), scope)
      return { text, field }
    }
    let found: Side
    if (SUMS.has(upper) && (place === 'select' || place === 'having' || place === 'order')) {
      const { text, field } = await inside()
      const [isNumber, isCount] = [field.type === 'integer' || field.type === 'decimal', upper.startsWith('COUNT')]
      if (!isCount && !isNumber && (upper === 'SUM' || upper === 'AVG')) throw new BadInput(`"${field.title}" is no number, so nobody can add it up.`)
      found = { text: `${upper}(${text})`, title: `${upper}(${field.title})`, type: isCount ? 'integer' : field.isAmount ? 'amount' : upper === 'AVG' ? 'decimal' : field.type, field: isCount ? null : field, at: [], isSum: true }
    } else if (OF_DAYS.has(upper)) {
      const isZoned = take('CONVERTTIMEZONE')
      if (isZoned) needSign('(')
      const { text, field } = await inside()
      if (isZoned) needSign(')')
      if (field.type !== 'date' && field.type !== 'date-time') throw new BadInput(`"${field.title}" is no day and no time.`)
      found = { text: `${upper}(${isZoned ? `convertTimezone(${text})` : text})`, title: `${upper}(${field.title})`, type: upper === 'DAY_ONLY' ? 'date' : 'integer', field: null, at: [], isSum: false }
    } else if (AS_READ.has(upper) && place === 'select') {
      const { text, field } = await inside()
      found = { text: `${AS_READ.get(upper)!}(${text})`, title: field.title, type: 'text', field: null, at: [], isSum: false }
    } else if (upper === 'TOLABEL' && place === 'where') {
      const { text, field } = await inside()
      found = { text: `toLabel(${text})`, title: field.title, type: 'text', field, at: [], isSum: false }
    } else if (upper === 'GROUPING' && place !== 'where' && place !== 'group') {
      const { text, field } = await inside()
      found = { text: `GROUPING(${text})`, title: `GROUPING(${field.title})`, type: 'integer', field: null, at: [], isSum: true }
    } else throw new BadInput(`"${word}(…)" cannot stand here. This action knows ${[...SUMS, 'the functions of days such as CALENDAR_MONTH', 'toLabel', 'FORMAT'].join(', ')}.`)
    needSign(')')
    return found
  }

  /** A value of the input, as what it is compared with takes it. */
  function valueFor({ type, title }: Side, value: string, isLike: boolean): string {
    if (isLike) return like(value)
    const no = (what: string) => new BadInput(`A value for "${title}" has to be ${what}.`)
    switch (type) {
      case 'record': return quoted(idOf(value, title))
      case 'integer': case 'decimal': case 'amount':
        if (!/^-?\d{1,18}(?:\.\d{1,18})?$/.test(value)) throw no('a number, such as "12.50"')
        return value
      case 'boolean':
        if (value !== 'true' && value !== 'false') throw no('"true" or "false"')
        return value
      case 'date':
        if (!isDay(value)) throw no('a day, such as "2027-03-31"')
        return value
      case 'date-time': return moment(value, title)
      default: return quoted(value)
    }
  }
  function literals(left: Side, { isLike = false, isList = false } = {}): string[] {
    const token = peek()
    if (token === undefined || token.is === 'sign') throw odd('a value')
    at++
    if (token.is === 'value') {
      const called = token.value.slice(1)
      const values = given.get(called)
      if (!values) throw new BadInput(`The question needs a value "${called}", and "values" does not have it.`)
      used.add(called)
      if (values.length === 0) throw new BadInput(`"${called}" has no value.`)
      if (values.length > 1 && !isList) throw new BadInput(`"${called}" has several values, and only one can stand here. With IN, several can.`)
      return values.map((value) => valueFor(left, value, isLike))
    }
    if (token.is === 'word' && !/^(?:null|true|false)$/i.test(token.value) && !LITERALS.test(token.value)) throw new BadInput(`"${startOf(token.value, 60)}" is no value. A text stands between two ', and SOQL cannot compare two fields.`)
    return [token.value]
  }
  const listed = (left: Side): string => {
    needSign('(')
    const all = literals(left, { isList: true })
    while (sign(',')) all.push(...literals(left, { isList: true }))
    needSign(')')
    return `(${all.join(', ')})`
  }

  async function comparison(scope: Scope, place: Place): Promise<string> {
    const left = await side(scope, place)
    if (left.type === 'other') throw new BadInput(`Nobody can ask for "${left.title}". Take a part of it.`)
    const isNot = isWord('NOT', 'IN')
    if (isNot || isWord('IN')) {
      at += isNot ? 2 : 1
      const how = isNot ? 'NOT IN' : 'IN'
      if (peek()?.is === 'value') return `${left.text} ${how} (${literals(left, { isList: true }).join(', ')})`
      if (!(isSign('(') && peek(1)?.is === 'word' && peek(1)!.value.toUpperCase() === 'SELECT')) return `${left.text} ${how} ${listed(left)}`
      if (place !== 'where') throw new BadInput('Another question can stand only behind WHERE.')
      at += 2
      return `${left.text} ${how} (${await inner()})`
    }
    for (const how of ['INCLUDES', 'EXCLUDES']) if (take(how)) return `${left.text} ${how} ${listed(left)}`
    if (take('LIKE')) return `${left.text} LIKE ${literals(left, { isLike: true })[0]!}`
    const how = ['<=', '>=', '!=', '<>', '=', '<', '>'].find((one) => sign(one))
    if (how === undefined) throw odd('=, !=, <, >, <=, >=, LIKE, IN, NOT IN, INCLUDES or EXCLUDES')
    return `${left.text} ${how} ${literals(left)[0]!}`
  }
  async function one(scope: Scope, place: Place, depth: number): Promise<string> {
    if (depth > 30) throw new BadInput('The question has too many brackets inside of each other.')
    if (take('NOT')) return `NOT ${await one(scope, place, depth + 1)}`
    if (!sign('(')) return comparison(scope, place)
    const inside = await conditions(scope, place, depth + 1)
    needSign(')')
    return `(${inside})`
  }
  async function conditions(scope: Scope, place: Place, depth = 0): Promise<string> {
    const all = [await one(scope, place, depth)]
    const word = ['AND', 'OR'].find((way) => isWord(way))
    if (word === undefined) return all[0]!
    while (take(word)) all.push(await one(scope, place, depth))
    if (isWord('AND') || isWord('OR')) throw new BadInput('AND and OR beside each other need brackets: (… AND …) OR ….')
    return all.join(` ${word} `)
  }
  async function from(): Promise<{ scope: Scope; text: string }> {
    const object = name('the kind of record')
    if (object.includes('.')) throw odd('one kind of record')
    const there = await kindNamed(object)
    if (there === NAMED) throw new BadInput('"Name" stands for the name of a linked record, and nobody can ask for it alone.')
    const other = peek()?.is === 'word' && !isWord('WHERE') && !isWord('GROUP', 'BY') && !isWord('ORDER', 'BY') && !['LIMIT', 'OFFSET', 'HAVING', 'USING', 'WITH', 'FOR', 'UPDATE', 'ALL', 'SET'].some((word) => isWord(word)) ? name('another name') : null
    if (isSign(',')) throw new BadInput('Only one kind of record can stand behind FROM. Go on from it with its fields: Account.Name.')
    return { scope: { there, names: [there.kind.toLowerCase(), ...(other === null ? [] : [other.toLowerCase()])] }, text: there.kind }
  }
  /** "Id IN (SELECT AccountId FROM Contact WHERE …)" */
  async function inner(): Promise<string> {
    const column = name('a field')
    if (!take('FROM')) throw odd('FROM')
    const { scope, text } = await from()
    const { text: what, field } = await fieldAt(column, scope)
    if (field.type !== 'record') throw new BadInput(`"${field.title}" is no number of a record, and only those can stand in another question.`)
    const where = take('WHERE') ? ` WHERE ${await conditions(scope, 'where')}` : ''
    needSign(')')
    return `SELECT ${what} FROM ${text}${where}`
  }

  // the columns can be read only by whoever knows the kind of record, which stands behind them
  if (!take('SELECT')) throw odd('SELECT')
  const begins = at
  for (let depth = 0; ; at++) {
    if (!peek()) throw odd('FROM')
    if (isSign('(')) depth++
    else if (isSign(')')) depth--
    else if (depth === 0 && take('FROM')) break
  }
  const { scope, text: kind } = await from()
  const goesOn = at
  at = begins

  const isCount = isWord('COUNT') && isSign('(', 1) && isSign(')', 2)
  const sides: Array<Side & { called: string | null }> = []
  if (isCount) at += 3
  else {
    do {
      if (isSign('(')) throw new BadInput('A question in the list of columns gives a list in each row. Ask for those records on their own: FROM Contact WHERE AccountId = …')
      if (isWord('TYPEOF') || (isWord('FIELDS') && isSign('(', 1))) throw new BadInput(`"${peek()!.value}" is not possible here. Name each field.`)
      const found = await side(scope, 'select')
      if (found.type === 'other') throw new BadInput(`"${found.title}" has no value of its own. Take its parts, such as BillingCity.`)
      sides.push({ ...found, called: !isWord('FROM') && peek()?.is === 'word' ? name('another name') : null })
    } while (sign(','))
  }
  if (!take('FROM')) throw odd('"," or FROM')
  at = goesOn

  const where = take('WHERE') ? ` WHERE ${await conditions(scope, 'where')}` : ''
  let group = ''
  if (take('GROUP', 'BY')) {
    const way = ['ROLLUP', 'CUBE'].find((one) => isWord(one) && isSign('(', 1))
    if (way) at += 2
    const all: string[] = []
    do all.push((await side(scope, 'group')).text)
    while (sign(','))
    if (way) needSign(')')
    group = ` GROUP BY ${way ? `${way}(${all.join(', ')})` : all.join(', ')}`
  }
  const having = take('HAVING') ? ` HAVING ${await conditions(scope, 'having')}` : ''
  let order = ''
  if (take('ORDER', 'BY')) {
    const all: string[] = []
    do {
      const { text } = await side(scope, 'order')
      const down = take('DESC') ? ' DESC' : take('ASC') ? ' ASC' : ''
      all.push(`${text}${down}${take('NULLS', 'LAST') ? ' NULLS LAST' : take('NULLS', 'FIRST') ? ' NULLS FIRST' : ''}`)
    } while (sign(','))
    order = ` ORDER BY ${all.join(', ')}`
  }
  const numberBehind = (word: string): number | null => {
    if (!take(word)) return null
    const [value] = literals({ text: word, title: word, type: 'integer', field: null, at: [], isSum: false })
    if (!/^\d{1,9}$/.test(value!)) throw new BadInput(`Behind ${word} has to stand a whole number.`)
    return Number(value)
  }
  const [limit, offset] = [numberBehind('LIMIT'), numberBehind('OFFSET')]
  const next = peek()
  if (next) throw ['FOR', 'UPDATE', 'WITH', 'USING', 'ALL', 'SET'].some((word) => isWord(word)) ? new BadInput(`"${next.value.toUpperCase()} …" is not possible here: this action only reads, with the rights of the account of the connection.`) : odd('the end')
  const needless = [...given.keys()].find((one) => !used.has(one))
  if (needless !== undefined) throw new BadInput(`"values" has "${needless}", and the question does not use it. There it is written :${needless}.`)

  const hasSums = sides.some(({ isSum }) => isSum)
  const isGrouped = hasSums || group !== ''
  // "You can't use a LIMIT clause in a query that uses an aggregate function, but does not use a GROUP BY clause"
  if (hasSums && group === '' && limit !== null) throw new BadInput('A question with sums and without GROUP BY has one row, so LIMIT cannot stand there.')
  const ends = isCount || (hasSums && group === '') ? (limit === null ? '' : ` LIMIT ${limit}`) : ` LIMIT ${Math.min(limit ?? Infinity, most + 1, isGrouped ? MOST_GROUPS + 1 : Infinity)}`

  const twice = sides.find(({ text }, index) => sides.findIndex((other) => other.text.toLowerCase() === text.toLowerCase()) !== index)
  if (twice) throw new BadInput(`${twice.text} stands in the list of columns twice.`)
  const prefixes = new Map<string, string[]>()
  const columns = await Promise.all(sides.map(async ({ text, title, type, at: place, called }, index): Promise<Column & { written: string }> => {
    // a sum has no name of its own, and two fields of the same name would be one
    const own = isGrouped || place.length === 0 ? `x${index}` : null
    let currencyAt: string[] | null = null
    if (type === 'amount' && own === null) {
      const way = place.slice(0, -1)
      const path = [...way, CURRENCY].join('.')
      const known = await fieldAt(path, { ...scope, names: [] }).then(({ at: found }) => found, (error: unknown) => { if (error instanceof BadInput) return null; throw error })
      if (known) prefixes.set(path.toLowerCase(), currencyAt = known)
    }
    return { column: called ?? text, title, type, at: own === null ? place : [own], currencyAt, written: own === null ? text : `${text} ${own}` }
  }))
  const written = columns.map((one) => one.written)
  for (const [path, place] of prefixes) if (!written.some((one) => one.toLowerCase() === path)) written.push(place.join('.'))
  return {
    text: `SELECT ${isCount ? 'COUNT()' : written.join(', ')} FROM ${kind}${where}${group}${having}${order}${ends}${offset === null ? '' : ` OFFSET ${offset}`}`,
    kind, columns: columns.map(({ written: _, ...column }) => column), isCount, isGrouped,
    hasLongTexts: sides.some(({ type, field }) => type === 'text' && (field?.most ?? 0) > 4_000),
  }
}
