/**
 * The search language of Jira for `fake-jira.ts`: conditions with `and`, `or`, `not` and parentheses, lists, `is empty`, words, moments (also
 * counted from now: `-15m`), `currentUser()` and the order. What Jira refuses is refused here in its words: a value that it does not know, a
 * field that nobody sees, a sign that has to stand in quotes, words that its search cannot read.
 *
 * https://support.atlassian.com/jira-software-cloud/docs/use-advanced-search-with-jira-query-language-jql/
 */

/** What a field holds of one ticket. */
export type JqlField<T> =
  /** Each entry by all its names in small letters: its id, its key, its name. `isKnown`: whether anything of this name is there at all. */
  | { kind: 'choice'; of(ticket: T): string[][]; isKnown?(value: string): boolean; says?(value: string): string }
  | { kind: 'words'; of(ticket: T): string }
  | { kind: 'moment' | 'number'; of(ticket: T): number | null }
  /** The ticket itself. */
  | { kind: 'ticket' }

export interface JqlWorld<T> {
  field(name: string): JqlField<T> | undefined
  /** The number behind a number or a key. Undefined: nobody sees such a ticket. */
  ticket(value: string): number | undefined
  idOf(ticket: T): number
  /** The names of whoever asks. */
  me: string
  now: number
  /** The moment that a day, or a day and a time, means for whoever asks. */
  moment(text: string): number
}
export interface JqlFound<T> {
  fits(ticket: T): boolean
  order: Array<{ field: JqlField<T>; isDown: boolean }>
  /** When only these can fit: their numbers, or the names of their project. */
  only: { tickets: number[] } | { project: string } | null
  isBounded: boolean
}

type Token = { kind: 'word' | 'text' | 'sign'; text: string; at: number }
class Wrong extends Error {}

const SIGNS = ['!=', '>=', '<=', '!~', '&&', '||', '=', '>', '<', '~', '(', ')', ',', '!']
function tokensOf(jql: string): Token[] {
  const tokens: Token[] = []
  for (let at = 0; at < jql.length;) {
    const sign = jql[at]!
    if (/\s/.test(sign)) at++
    else if (sign === '"' || sign === "'") {
      let text = ''
      let end = at + 1
      for (; end < jql.length && jql[end] !== sign; end++) {
        if (jql[end] !== '\\') text += jql[end]
        else {
          const code = jql[++end]
          const plain = { n: '\n', r: '\r', t: '\t', '\\': '\\', '"': '"', "'": "'", ' ': ' ' }[code ?? '']
          if (code === 'u' && /^[0-9a-f]{4}$/i.test(jql.slice(end + 1, end + 5))) {
            text += String.fromCharCode(Number.parseInt(jql.slice(end + 1, end + 5), 16))
            end += 4
          } else if (plain === undefined) throw new Wrong(`Error in JQL Query: '\\${code ?? ''}' is an illegal JQL escape sequence. The valid escape sequences are \\', \\", \\t, \\n, \\r, \\\\, '\\ ' and \\uXXXX. (line 1, character ${end})`)
          else text += plain
        }
      }
      if (end >= jql.length) throw new Wrong(`Error in the JQL Query: The quoted string '${text}' has not been completed. (line 1, character ${at + 1})`)
      tokens.push({ kind: 'text', text, at })
      at = end + 1
    } else {
      const found = SIGNS.find((one) => jql.startsWith(one, at))
      const word = found ? null : /^(?:cf\[\d+\]|[^\s=!<>()~,|&"'[\]{}*/%^$#@?;+.\\]+)/i.exec(jql.slice(at))?.[0]
      if (!found && !word) throw new Wrong(`Error in the JQL Query: The character '${sign}' is a reserved JQL character. You must enclose it in a string or use the escape '\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}' instead. (line 1, character ${at + 1})`)
      tokens.push({ kind: found ? 'sign' : 'word', text: (found ?? word)!, at })
      at += (found ?? word)!.length
    }
  }
  return tokens
}

type Value = { kind: 'value'; text: string } | { kind: 'call'; name: string } | { kind: 'empty' }
type Clause<T> = { is: 'clause'; field: JqlField<T>; name: string; op: string; values: Value[] }
type Tree<T> = { is: 'and'; all: Tree<T>[] } | { is: 'or'; all: Tree<T>[] } | { is: 'not'; one: Tree<T> } | Clause<T>

class Parser<T> {
  private at = 0
  constructor(private readonly tokens: Token[], private readonly world: JqlWorld<T>) {}

  whole(): { tree: Tree<T> | null; order: Array<{ field: JqlField<T>; isDown: boolean }> } {
    const tree = this.tokens.length === 0 || this.isOrder() ? null : this.any()
    const order: Array<{ field: JqlField<T>; isDown: boolean }> = []
    if (this.isOrder()) {
      this.at += 2
      do {
        const field = this.field(this.next('a field name'))
        const way = this.word()
        if (way === 'asc' || way === 'desc') this.at++
        order.push({ field: field.field, isDown: way === 'desc' })
      } while (this.takes(','))
    }
    const rest = this.tokens[this.at]
    if (rest) throw new Wrong(`Error in the JQL Query: Expecting either 'OR' or 'AND' but got '${rest.text}'. (line 1, character ${rest.at + 1})`)
    return { tree, order }
  }

  private word(ahead = 0): string | null {
    const token = this.tokens[this.at + ahead]
    return token?.kind === 'word' ? token.text.toLowerCase() : null
  }
  private readonly isOrder = () => this.word() === 'order' && this.word(1) === 'by'
  private takes(...any: string[]): boolean {
    const token = this.tokens[this.at]
    const isIt = token !== undefined && token.kind !== 'text' && any.includes(token.text.toLowerCase())
    if (isIt) this.at++
    return isIt
  }
  private next(what: string): Token {
    const token = this.tokens[this.at++]
    if (!token) throw new Wrong(`Error in the JQL Query: Expecting ${what} but got the end of the query.`)
    return token
  }
  private needs(sign: string): void {
    const token = this.next(`'${sign}'`)
    if (token.kind !== 'sign' || token.text !== sign) throw new Wrong(`Error in the JQL Query: Expecting '${sign}' but got '${token.text}'. (line 1, character ${token.at + 1})`)
  }

  private any(): Tree<T> {
    const all = [this.every()]
    while (this.takes('or', '||')) all.push(this.every())
    return all.length === 1 ? all[0]! : { is: 'or', all }
  }
  private every(): Tree<T> {
    const all = [this.one()]
    while (this.takes('and', '&&')) all.push(this.one())
    return all.length === 1 ? all[0]! : { is: 'and', all }
  }
  private one(): Tree<T> {
    if (this.takes('not', '!')) return { is: 'not', one: this.one() }
    if (this.takes('(')) {
      const inside = this.any()
      this.needs(')')
      return inside
    }
    return this.clause()
  }
  private field(token: Token): { field: JqlField<T>; name: string } {
    if (token.kind === 'sign') throw new Wrong(`Error in the JQL Query: Expecting a field name but got '${token.text}'. You must surround '${token.text}' in quotation marks to use it as a field name. (line 1, character ${token.at + 1})`)
    const field = this.world.field(token.text)
    if (!field) throw new Wrong(`Field '${token.text}' does not exist or you do not have permission to view it.`)
    return { field, name: token.text }
  }
  private clause(): Clause<T> {
    const { field, name } = this.field(this.next('a field name'))
    const token = this.next('an operator')
    let op = token.text.toLowerCase()
    if (op === 'not' && this.takes('in')) op = 'not in'
    if (op === 'is' && this.takes('not')) op = 'is not'
    const isKnown = token.kind === 'sign' ? !['(', ')', ',', '!', '&&', '||'].includes(op) : token.kind === 'word' && ['in', 'not in', 'is', 'is not'].includes(op)
    if (!isKnown) throw new Wrong(`Error in the JQL Query: Expecting operator but got '${token.text}'. The valid operators are '=', '!=', '<', '>', '<=', '>=', '~', '!~', 'IN', 'NOT IN', 'IS' and 'IS NOT'. (line 1, character ${token.at + 1})`)
    const values: Value[] = []
    // a function that gives a list stands there without the brackets of a list
    if ((op === 'in' || op === 'not in') && SPRINTS.includes(this.word() ?? '')) values.push(this.value())
    else if (op === 'in' || op === 'not in') {
      this.needs('(')
      do values.push(this.value())
      while (this.takes(','))
      this.needs(')')
    } else values.push(this.value())
    const clause: Clause<T> = { is: 'clause', field, name, op, values }
    this.looksRight(clause)
    return clause
  }
  private value(): Value {
    const token = this.next('a value')
    if (token.kind === 'sign') throw new Wrong(`Error in the JQL Query: Expecting either a value, list or function but got '${token.text}'. (line 1, character ${token.at + 1})`)
    if (token.kind === 'word' && ['empty', 'null'].includes(token.text.toLowerCase())) return { kind: 'empty' }
    if (token.kind === 'word' && this.takes('(')) {
      this.needs(')')
      if (!['currentuser', 'now', ...SPRINTS].includes(token.text.toLowerCase())) throw new Wrong(`Unable to find JQL function '${token.text}()'.`)
      return { kind: 'call', name: token.text.toLowerCase() }
    }
    return { kind: 'value', text: token.text }
  }

  private looksRight({ field, name, op, values }: Clause<T>): void {
    const no = () => new Wrong(`The operator '${op}' is not supported by the '${name}' field.`)
    if (op.startsWith('is') !== (values[0]!.kind === 'empty') && !(values[0]!.kind === 'empty' && ['=', '!='].includes(op))) throw op.startsWith('is') ? new Wrong(`The operator '${op}' only supports the values EMPTY and NULL.`) : no()
    if (op.includes('~') ? field.kind !== 'words' : field.kind === 'words' && !op.startsWith('is')) throw no()
    if (/[<>]/.test(op) && (field.kind === 'choice' || field.kind === 'words')) throw no()
    for (const value of values) {
      if (value.kind === 'empty') continue
      if (value.kind === 'call') {
        if ((value.name === 'now') !== (field.kind === 'moment') || SPRINTS.includes(value.name) !== (name.toLowerCase() === 'sprint')) throw new Wrong(`The function '${value.name}' cannot be used with the field '${name}'.`)
      } else if (field.kind === 'choice' && field.isKnown?.(value.text) === false) throw new Wrong(field.says?.(value.text) ?? `The value '${value.text}' does not exist for the field '${name}'.`)
      else if (field.kind === 'ticket') {
        if (this.world.ticket(value.text) === undefined) throw new Wrong(op.includes('in') || !/^\d+$/.test(value.text) ? `Issue does not exist or you do not have permission to see it: ${value.text}` : `A value with ID '${value.text}' does not exist for the field '${name}'.`)
      } else if (field.kind === 'moment') {
        if (Number.isNaN(momentOf(value, this.world))) throw new Wrong(`Date value '${value.text}' for field '${name}' is invalid. Valid formats include: 'yyyy/MM/dd HH:mm', 'yyyy-MM-dd HH:mm', 'yyyy/MM/dd', 'yyyy-MM-dd', or a period format e.g. '-5d', '4w 2d'.`)
      } else if (field.kind === 'number') {
        if (!/^-?\d+(\.\d+)?$/.test(value.text)) throw new Wrong(`The value '${value.text}' for the field '${name}' is not a number.`)
      } else if (field.kind === 'words') wordsOf(value.text, name)
    }
  }
}

/** Those of a sprint. The field answers with their names, each with its brackets. */
const SPRINTS: readonly string[] = ['opensprints', 'futuresprints', 'closedsprints']
const LONG = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 } as const
function momentOf(value: Value, world: Pick<JqlWorld<never>, 'now' | 'moment'>): number {
  if (value.kind !== 'value') return world.now
  const text = value.text.trim()
  if (!/^[+-]?\d+[mhdw]?(?:\s+\d+[mhdw])*$/i.test(text)) return world.moment(text)
  const sign = text.startsWith('-') ? -1 : 1
  const all = [...text.matchAll(/(\d+)([mhdw]?)/gi)].reduce((sum, [, count, unit]) => sum + Number(count) * LONG[(unit!.toLowerCase() || 'm') as keyof typeof LONG], 0)
  return world.now + sign * all
}

const bare = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
/** The words to look for, and the phrases in quotes. */
function wordsOf(text: string, name: string): Array<{ words: string[]; isBeginning: boolean }> {
  const no = (why: string) => new Wrong(why)
  if (/^\s*[*?]/.test(text)) throw no(`The text query '${text}' for field '${name}' is not allowed to start with character '${text.trim()[0]}'`)
  const free = text.replace(/\\./gs, ' ')
  if (/[()[\]{}^!:/]|(?:&&|\|\|)|(?:^|\s)[+-](?:\s|$)/.test(free) || (free.match(/"/g)?.length ?? 0) % 2 === 1) throw no(`Unable to parse the text '${text}' for field '${name}'.`)
  const all = [...free.matchAll(/"([^"]*)"|([^\s"]+)/g)].map(([, phrase, word]) => ({ words: bare(phrase ?? word!), isBeginning: word?.endsWith('*') === true })).filter(({ words }) => words.length > 0)
  if (all.length === 0) throw no(`The field '${name}' does not support searching for an empty string.`)
  return all
}
function hasWords(text: string, wanted: ReturnType<typeof wordsOf>): boolean {
  const there = bare(text)
  return wanted.every(({ words, isBeginning }) => there.some((_, at) => words.every((word, index) => there[at + index] === word || (isBeginning && index === words.length - 1 && there[at + index]?.startsWith(word)))))
}

function fits<T>(tree: Tree<T>, ticket: T, world: JqlWorld<T>): boolean {
  if (tree.is === 'and') return tree.all.every((one) => fits(one, ticket, world))
  if (tree.is === 'or') return tree.all.some((one) => fits(one, ticket, world))
  if (tree.is === 'not') return !fits(tree.one, ticket, world)
  const { field, name, op, values } = tree
  const [first] = values
  const isNo = op.startsWith('!') || op.includes('not')
  if (first!.kind === 'empty') {
    const isEmpty = field.kind === 'choice' ? field.of(ticket).length === 0 : field.kind === 'ticket' ? false : field.kind === 'words' ? field.of(ticket).trim() === '' : field.of(ticket) === null
    return isEmpty !== isNo
  }
  const compared = (a: number, b: number) => (op === '=' ? a === b : op === '!=' ? a !== b : op === '>' ? a > b : op === '>=' ? a >= b : op === '<' ? a < b : op === '<=' ? a <= b : (a === b) !== isNo)
  if (field.kind === 'choice') {
    const there = field.of(ticket)
    // a ticket without a value is in neither of the two answers
    if (there.length === 0) return false
    return values.some((value) => value.kind !== 'empty' && there.some((names) => names.includes((value.kind === 'call' && SPRINTS.includes(value.name) ? `${value.name}()` : value.kind === 'call' ? world.me : value.text).toLowerCase()))) !== isNo
  }
  if (field.kind === 'words') return hasWords(field.of(ticket), wordsOf((first as { text: string }).text, name)) !== isNo
  const own = field.kind === 'ticket' ? world.idOf(ticket) : field.of(ticket)
  if (own === null) return false
  const wanted = values.map((value) => (field.kind === 'ticket' ? world.ticket((value as { text: string }).text)! : field.kind === 'moment' ? momentOf(value, world) : Number((value as { text: string }).text)))
  return op === 'in' ? wanted.includes(own) : op === 'not in' ? !wanted.includes(own) : compared(own, wanted[0]!)
}

/** Reads a query. A text says what is wrong with it. */
export function readJql<T>(jql: string, world: JqlWorld<T>): JqlFound<T> | string {
  try {
    const { tree, order } = new Parser(tokensOf(jql), world).whole()
    const all = tree === null ? [] : tree.is === 'and' ? tree.all : [tree]
    const ids = all.find((one) => one.is === 'clause' && one.field.kind === 'ticket' && one.op === 'in') as Clause<T> | undefined
    const project = all.find((one) => one.is === 'clause' && one.name.toLowerCase() === 'project' && one.op === '=' && one.values[0]!.kind === 'value') as Clause<T> | undefined
    return {
      fits: (ticket) => tree === null || fits(tree, ticket, world),
      order,
      only: ids ? { tickets: ids.values.map((one) => world.ticket((one as { text: string }).text)!) } : project ? { project: (project.values[0] as { text: string }).text } : null,
      isBounded: tree !== null,
    }
  } catch (error) {
    if (error instanceof Wrong) return error.message
    throw error
  }
}
