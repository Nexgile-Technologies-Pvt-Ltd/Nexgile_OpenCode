/**
 * Reads the text of an expression into a tree.
 *
 * A parser of our own and not `filtrex`, which the coding product uses (packages/shared/src/tasks/expressions.ts): filtrex turns the text
 * into a JavaScript function and shows no tree. Without the tree the types cannot be checked before a run, no message can name the
 * place of a mistake, and no page can say in a sentence what a rule means. Its numbers are floating point numbers, it makes `undefined`
 * from what it does not know, and it needs `new Function`, which the pages of the web app forbid.
 *
 *   ${input.country} == "DE" and decimal(${input.amount}) > 500
 *
 * From the weakest to the strongest: `or`, `and`, `not`, a comparison, `+ -`, `* /`, a minus sign. `and` and `or` next to each other need
 * brackets, and a comparison has two sides, so that nobody has to know this order to read a rule.
 */
import { ExprError, closest, shown } from './problem.ts'
import type { ExprProblem } from './problem.ts'
import { tokensOf } from './tokens.ts'
import type { Token } from './tokens.ts'
import { isKeptWord, RUN_PERSON_FIELDS } from './tree.ts'
import type { CompareOp, DeadlineField, Expr, LogicOp, MathOp, PersonField, Reference, RunField } from './tree.ts'

export const MAX_EXPRESSION_LENGTH = 2_000
export const MAX_EXPRESSION_DEPTH = 50

const RUN_FIELDS: readonly RunField[] = ['id', 'caseId', 'startedAt', ...RUN_PERSON_FIELDS.map((name) => `person.${name}` as const)]
const DEADLINE_FIELDS: readonly DeadlineField[] = ['day', 'time']
const PERSON_FIELDS: readonly PersonField[] = ['id', 'email']
const COMPARE = new Set(['==', '!=', '<', '<=', '>', '>='])
const ROOTS = ['steps', 'input', 'output', 'item', 'index', 'kept', 'run', 'deadline']
const STEP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const FIELD = /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_-]{0,99}$/u

const FORMS = '${steps.<id>.output.<field>}, ${input.<field>}, ${output.<field>}, ${item}, ${index}, ${kept.<name>}, ${run.id}, ${run.caseId}, ${run.startedAt} and ${run.person.email}'

/** What stands in `${…}` where the names of columns stand without it: the person who asks, and a column whose name is a word of the language. */
function readInRows(written: string, wrong: (message: string) => never): Reference {
  const [root = '', name = '', ...rest] = written.split('.')
  if (root === 'row' && rest.length === 0 && FIELD.test(name)) return { root, path: [name.normalize('NFC')] }
  const field = root === 'person' && rest.length === 0 ? PERSON_FIELDS.find((one) => one === name) : undefined
  if (field) return { root: 'person', field }
  return wrong(root === 'person' ? 'Of the person who asks you can use ${person.email} and ${person.id}.' : `${shown(`\${${written}}`)} is not known here. Write the name of a column as it is, without "\${ }". Of the person who asks there are \${person.email} and \${person.id}.`)
}

/** Reads what stands between `${` and `}`. Throws an `ExprError`. */
function readReference(inside: string, from: number, to: number, inRows: boolean): Reference {
  const written = inside.trim()
  const wrong = (message: string): never => {
    throw new ExprError('bad_reference', message, from, to)
  }
  if (/^(['"]).*\1$/.test(written)) wrong(`A reference stands without quotes inside "\${ }": write \${${written.slice(1, -1).trim()}}.`)
  if (inRows) return readInRows(written, wrong)
  if (written === '') wrong(`"\${}" names nothing. References are ${FORMS}.`)
  const [root = '', ...rest] = written.split('.')
  const fields = (names: string[]): string[] => {
    for (const name of names) {
      if (!FIELD.test(name)) {
        wrong(name === '' ? `${shown(`\${${written}}`)} has a point with no name after it.` : `${shown(name)} is not the name of a field. Only references stand inside "\${ }", and what is calculated stands around them.`)
      }
    }
    return names.map((name) => name.normalize('NFC'))
  }
  switch (root) {
    case 'input':
    case 'output':
    case 'item':
      return { root, path: fields(rest) }
    case 'index':
      if (rest.length > 0) wrong('"${index}" is a number and has no fields.')
      return { root }
    case 'run': {
      const field = RUN_FIELDS.find((name) => name === rest.join('.'))
      if (!field) return wrong(rest[0] === 'person' ? 'Of the person for whom a run works you can use ${run.person.email}, ${run.person.name} and ${run.person.id}.' : 'Of a run you can use ${run.id}, ${run.caseId}, ${run.startedAt} and ${run.person.email}.')
      return { root, field }
    }
    case 'deadline': {
      const field = DEADLINE_FIELDS.find((name) => name === rest[0])
      if (!field || rest.length !== 1) return wrong('Of a deadline you can use ${deadline.day} and ${deadline.time}.')
      return { root, field }
    }
    case 'kept': {
      const [name = '', ...path] = rest
      if (!STEP_ID.test(name)) return wrong(`${shown(name)} is not the name of a value that a workflow keeps. It is \${kept.<name>}, with a name of "kept" in this workflow.`)
      return { root, name, path: fields(path) }
    }
    case 'steps': {
      const [step = '', output, ...path] = rest
      if (!STEP_ID.test(step)) return wrong(`${shown(step)} is not the id of a step. A step's result is \${steps.<id>.output.<field>}.`)
      if (output !== 'output') return wrong(`A step's result is \${steps.${step}.output} or \${steps.${step}.output.<field>}.`)
      return { root, step, path: fields(path) }
    }
    default: {
      const near = closest(root, ROOTS)
      return wrong(`${shown(root)} is not known${near ? `. Did you mean "${near}"?` : ''}${near ? ' References' : '. References'} are ${FORMS}.`)
    }
  }
}

class Parser {
  private at = 0
  private depth = 0
  private readonly inBrackets = new WeakSet<Expr>()

  private readonly text: string
  private readonly tokens: Token[]
  /** A name without quotes is a column of a table. */
  private readonly inRows: boolean

  constructor(text: string, tokens: Token[], inRows: boolean) {
    this.text = text
    this.tokens = tokens
    this.inRows = inRows
  }

  parse(): Expr {
    const expr = this.either()
    const next = this.token
    if (next.kind !== 'end') throw this.unexpected(next)
    return expr
  }

  private get token(): Token {
    return this.tokens[this.at]!
  }

  private isSign(...signs: string[]): boolean {
    return this.token.kind === 'sign' && signs.includes(this.token.text)
  }

  private isName(name: string): boolean {
    return this.token.kind === 'name' && this.token.text === name
  }

  private deeper<T>(read: () => T): T {
    if (++this.depth > MAX_EXPRESSION_DEPTH) {
      throw new ExprError('too_deep', `The expression is nested more than ${MAX_EXPRESSION_DEPTH} deep. Make two rules of it.`, this.token.from, this.token.to)
    }
    const result = read()
    this.depth--
    return result
  }

  private either(): Expr {
    return this.logic('or', () => this.logic('and', () => this.not()))
  }

  private logic(op: LogicOp, part: () => Expr): Expr {
    let left = part()
    while (this.isName(op)) {
      this.at++
      const right = part()
      for (const side of [left, right]) {
        if (op === 'or' && side.kind === 'logic' && side.op === 'and' && !this.inBrackets.has(side)) {
          throw new ExprError('mixed_and_or', '"and" and "or" stand next to each other. Put brackets around the part that belongs together.', left.from, right.to)
        }
      }
      left = { kind: 'logic', op, left, right, from: left.from, to: right.to }
    }
    return left
  }

  private not(): Expr {
    const { from } = this.token
    if (!this.isName('not')) return this.comparison()
    this.at++
    const of = this.deeper(() => this.not())
    return { kind: 'not', of, from, to: of.to }
  }

  private comparison(): Expr {
    const left = this.sum()
    if (!this.isCompare()) return left
    const op = this.tokens[this.at++]!.text as CompareOp
    const right = this.sum()
    if (this.isCompare()) {
      throw new ExprError('chained_comparison', 'A comparison has two sides. Write "a < b and b < c".', left.from, this.token.to)
    }
    return { kind: 'compare', op, left, right, from: left.from, to: right.to }
  }

  private isCompare(): boolean {
    return this.token.kind === 'sign' && COMPARE.has(this.token.text)
  }

  private sum(): Expr {
    return this.math(['+', '-'], () => this.math(['*', '/'], () => this.signed()))
  }

  private math(ops: string[], part: () => Expr): Expr {
    let left = part()
    while (this.isSign(...ops)) {
      const op = this.tokens[this.at++]!.text as MathOp
      const right = part()
      left = { kind: 'math', op, left, right, from: left.from, to: right.to }
    }
    return left
  }

  private signed(): Expr {
    const { from } = this.token
    if (!this.isSign('-')) return this.single()
    this.at++
    if (this.token.kind === 'number') {
      const { text, to } = this.tokens[this.at++]!
      return { kind: 'literal', type: text.includes('.') ? 'decimal' : 'whole', value: `-${text}`, from, to }
    }
    const of = this.deeper(() => this.signed())
    return { kind: 'minus', of, from, to: of.to }
  }

  private single(): Expr {
    const token = this.tokens[this.at]!
    const { from, to } = token
    switch (token.kind) {
      case 'number':
        this.at++
        return { kind: 'literal', type: token.text.includes('.') ? 'decimal' : 'whole', value: token.text, from, to }
      case 'date':
      case 'time':
        this.at++
        return { kind: 'literal', type: token.kind, value: token.text, from, to }
      case 'text':
        if (token.oddEscape !== undefined) {
          const at = token.oddEscape
          throw new ExprError('bad_text', `${shown(this.text.slice(at, at + 2))} is not known in a text. Write "\\\\" for a backslash.`, at, at + 2)
        }
        return this.quoted(token)
      case 'reference':
        this.at++
        return { kind: 'reference', reference: readReference(token.text, from, to, this.inRows), from, to }
      case 'name':
        return this.named(token)
      case 'sign':
        if (token.text !== '(') break
        this.at++
        return this.deeper(() => {
          const inner = this.either()
          if (!this.isSign(')')) {
            throw this.token.kind === 'end' ? new ExprError('unfinished', 'A "(" has no ")".', from, to) : this.unexpected(this.token)
          }
          const whole = { ...inner, from, to: this.tokens[this.at++]!.to }
          this.inBrackets.add(whole)
          return whole
        })
      case 'end': break
    }
    throw this.unexpected(token)
  }

  private quoted(token: Token): Expr {
    this.at++
    return { kind: 'literal', type: 'text', value: token.text, from: token.from, to: token.to }
  }

  private named(token: Token): Expr {
    const { text: name, from, to } = token
    const isCall = this.tokens[this.at + 1]?.kind === 'sign' && this.tokens[this.at + 1]!.text === '('
    if (isCall && name !== 'and' && name !== 'or') {
      this.at += 2
      return this.deeper(() => {
        const args: Expr[] = []
        if (!this.isSign(')')) {
          do {
            if (args.length > 0) this.at++
            // a pattern has backslashes of its own, and matches() checks them
            args.push(name === 'matches' && args.length === 1 && this.token.kind === 'text' ? this.quoted(this.token) : this.either())
          } while (this.isSign(','))
        }
        if (!this.isSign(')')) {
          throw this.token.kind === 'end' ? new ExprError('unfinished', `"${name}(" has no ")".`, from, to) : this.unexpected(this.token)
        }
        return { kind: 'call', name, args, from, to: this.tokens[this.at++]!.to }
      })
    }
    if (name === 'true' || name === 'false') {
      this.at++
      return { kind: 'literal', type: 'boolean', value: name === 'true', from, to }
    }
    if (this.inRows && !isKeptWord(name)) {
      this.at++
      return { kind: 'reference', reference: { root: 'row', path: name.split('.') }, from, to }
    }
    throw this.unexpected(token)
  }

  private unexpected(token: Token): ExprError {
    const before = this.tokens[this.at - 1]
    if (token.kind === 'end') {
      return new ExprError('unfinished', before ? `Something is missing after ${shown(this.text.slice(before.from, before.to))}.` : 'The expression is empty.', before?.from ?? 0, token.to)
    }
    const found = shown(this.text.slice(token.from, token.to))
    const error = (message: string) => new ExprError('unexpected', message, token.from, token.to)
    if (token.kind === 'name') {
      const lower = token.text.toLowerCase()
      if (lower !== token.text && ['and', 'or', 'not', 'true', 'false'].includes(lower)) return error(`Write "${lower}" in small letters.`)
      if (['null', 'none', 'nil', 'undefined'].includes(lower)) return error(`${found} is not known. Ask with is_missing(${this.inRows ? 'column' : '\${input.field}'}) whether a value is there.`)
      if (lower === 'if') return error('There is no "if". Write a decision table with a row for each case.')
      if (lower === 'in') return error(this.inRows ? 'Write one_of(country, "DE", "AT").' : 'Write one_of(${input.country}, "DE", "AT"), or contains(${input.list}, "DE") for a list.')
      if (['and', 'or', 'not'].includes(lower)) return error(`Something is missing before ${found}.`)
      if (before && isValue(before)) return error(`${found} follows ${shown(this.text.slice(before.from, before.to))} without a sign between them.`)
      return error(`${found} alone has no meaning. Write a text in quotes: "${token.text}", and a value with its reference: \${input.${token.text}}.`)
    }
    if (token.text === ',' && before?.kind === 'number') return error('A number has no comma. Write 5000.00 for five thousand.')
    if (before && isValue(before) && isValue(token)) return error(`${found} follows ${shown(this.text.slice(before.from, before.to))} without a sign between them.`)
    return error(`${found} is not expected here.`)
  }
}

const isValue = (token: Token) => token.kind !== 'sign' && token.kind !== 'end' && !(token.kind === 'name' && ['and', 'or', 'not'].includes(token.text))

export interface ParseOptions {
  /** For a condition over the rows of a table, and for the formula of a number: a name without quotes is one of its columns. */
  inRows?: boolean
  /** Beside `inRows`: the columns are those of several tables, and the name of a table can stand in front: `order_line.pieces`. */
  ofTables?: boolean
}

export type Parsed = { ok: true; expr: Expr } | { ok: false; problem: ExprProblem }

/** The tree of an expression, or the first mistake in how it is written. It never throws. */
export function parseExpression(text: string, { inRows = false, ofTables = false }: ParseOptions = {}): Parsed {
  try {
    if (text.length > MAX_EXPRESSION_LENGTH) {
      throw new ExprError('too_long', `An expression has at most ${MAX_EXPRESSION_LENGTH} characters, this one has ${text.length}. Make two rules of it.`, MAX_EXPRESSION_LENGTH, text.length)
    }
    if (text.trim() === '') throw new ExprError('empty', 'The expression is empty.', 0, text.length)
    return { ok: true, expr: new Parser(text, tokensOf(text, inRows, ofTables), inRows).parse() }
  } catch (error) {
    if (error instanceof ExprError) return { ok: false, problem: error.problem }
    throw error
  }
}
