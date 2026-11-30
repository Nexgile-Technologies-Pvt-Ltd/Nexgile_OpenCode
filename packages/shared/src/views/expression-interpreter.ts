/**
 * Filtrex expressions without `new Function` (WEB-10).
 *
 * filtrex (the language of session list views, `views/evaluator.ts`) compiles an expression into
 * JavaScript source and runs it with `new Function`. The web app's policy allows no eval
 * (`script-src` without `'unsafe-eval'`), so there every view failed to compile and the list showed
 * none. This module reads the same language into a tree and evaluates the tree: the same tokens
 * (in the same order of trial, including a keyword taking the character after it), the same
 * precedence, the same operators, standard functions, constants, `customProp` and errors, and a
 * failure at run time is returned, not thrown, as filtrex does.
 * `expression-interpreter.test.ts` compares the two on a list of expressions and on generated
 * ones. The desktop keeps filtrex; the web app switches with `compileViewsWithoutEval()`.
 *
 * Grammar (filtrex 3.1, `src/generateParser.mjs`), lowest precedence first:
 *   if…then…else and `? :` (right) · or · and · in, not in · relations (a chain `a < b < c`
 *   compares each neighbouring pair, each operand once) · + - · * / mod % · not, unary - ·
 *   ^ (right) · `of`
 */

/** Options as filtrex's `compileExpression` takes them. */
export interface ExpressionOptions {
  extraFunctions?: Record<string, Function>
  constants?: Record<string, unknown>
  customProp?: (name: string, get: (name: string) => unknown, obj: unknown, type: SymbolType) => unknown
  operators?: Record<string, Function>
}

type SymbolType = 'unescaped' | 'single-quoted'

// ---------------------------------------------------------------------------------------------
// Errors (as filtrex's `src/errors.mjs`: its messages, and the name of the class they extend)
// ---------------------------------------------------------------------------------------------

export class UnknownFunctionError extends ReferenceError {
  readonly I18N_STRING = 'UNKNOWN_FUNCTION'
  constructor(readonly functionName: string) {
    super(`Unknown function: ${functionName}()`)
  }
}

export class UnknownPropertyError extends ReferenceError {
  readonly I18N_STRING = 'UNKNOWN_PROPERTY'
  constructor(readonly propertyName: string) {
    super(`Property “${propertyName}” does not exist.`)
  }
}

export class UnknownOptionError extends TypeError {
  readonly I18N_STRING = 'UNKNOWN_OPTION'
  constructor(readonly keyName: string) {
    super(`Unknown option: ${keyName}`)
  }
}

export class UnexpectedTypeError extends TypeError {
  readonly I18N_STRING = 'UNEXPECTED_TYPE'
  constructor(readonly expectedType: string, readonly recievedType: string) {
    super(`Expected a ${expectedType}, but got a ${recievedType} instead.`)
  }
}

/** A text filtrex cannot read (its lexer and parser throw a plain `Error`, so does this). */
export class ExpressionSyntaxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExpressionSyntaxError'
  }
}

// ---------------------------------------------------------------------------------------------
// Values (filtrex's `src/utils.mjs`)
// ---------------------------------------------------------------------------------------------

function hasOwnProperty(obj: unknown, prop: string): boolean {
  if (typeof obj === 'object' || typeof obj === 'function') return Object.prototype.hasOwnProperty.call(obj, prop)
  return false
}

function unbox(value: unknown): unknown {
  if (typeof value !== 'object') return value
  if (value instanceof Number || value instanceof String || value instanceof Boolean) return value.valueOf()
  return undefined
}

function unwrap(value: unknown): unknown {
  if (Array.isArray(value) && value.length === 1) value = value[0]
  return unbox(value)
}

function prettyType(value: unknown): string {
  value = unwrap(value)
  if (value === undefined) return 'undefined'
  if (value === null) return 'null'
  if (value === true) return 'true'
  if (value === false) return 'false'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'string') return 'text'
  if (typeof value !== 'object' && typeof value !== 'function') return 'unknown type'
  if (Array.isArray(value)) return 'list'
  return 'object'
}

function num(value: unknown): number {
  value = unwrap(value)
  if (typeof value === 'number') return value
  throw new UnexpectedTypeError('number', prettyType(value))
}

function str(value: unknown): string {
  value = unwrap(value)
  if (typeof value === 'string') return value
  throw new UnexpectedTypeError('text', prettyType(value))
}

function numstr(value: unknown): number | string {
  value = unwrap(value)
  if (typeof value === 'string' || typeof value === 'number') return value
  throw new UnexpectedTypeError('text or number', prettyType(value))
}

function bool(value: unknown): boolean {
  value = unwrap(value)
  if (typeof value === 'boolean') return value
  throw new UnexpectedTypeError('logical value (“true” or “false”)', prettyType(value))
}

function arr(value: unknown): unknown[] {
  if (value === undefined || value === null) throw new UnexpectedTypeError('list', prettyType(value))
  return Array.isArray(value) ? value : [value]
}

const mod = (a: number, b: number) => ((a % b) + b) % b

function isSubset(a: unknown, b: unknown): boolean {
  const A = arr(a)
  const B = arr(b)
  return A.every(value => B.includes(value))
}

/** filtrex warns at most three times per process about each deprecated operator. */
const warned = { ternary: 0, modulo: 0 }
function warnDeprecated<T>(cause: 'ternary' | 'modulo', value: T): T {
  if (cause === 'ternary' && warned.ternary++ < 3) {
    console.warn('The use of ? and : as conditional operators has been deprecated in Filtrex v3 in favor of the if..then..else ternary operator. See issue #34 for more information.')
  }
  if (cause === 'modulo' && warned.modulo++ < 3) {
    console.warn("The use of '%' as a modulo operator has been deprecated in Filtrex v3 in favor of the 'mod' operator. You can use it like this: '3 mod 2 == 1'. See issue #48 for more information.")
  }
  return value
}

/** A quoted literal's text: only `\\` and the quote itself may be escaped. */
function buildString(quote: string, literal: string): string {
  let built = ''
  for (let i = 1; i < literal.length - 1; i++) {
    if (literal[i] === '\\') {
      i++
      if (i >= literal.length - 1) throw new ExpressionSyntaxError('Unescaped backslash at the end of string literal.')
      if (literal[i] === '\\') built += '\\'
      else if (literal[i] === quote) built += quote
      else throw new ExpressionSyntaxError(`Invalid escaped character in string literal: ${literal[i]}`)
    } else {
      built += literal[i]
    }
  }
  return built
}

/**
 * A number as filtrex's generated code reads it: the digits go into a sloppy-mode function body,
 * so `012` is the legacy octal 10, `08` and `08.5` are decimal, and `01.5` does not compile.
 */
function numberLiteral(text: string): number {
  if (/^0[0-7]+$/.test(text)) return parseInt(text, 8)
  if (/^0[0-7]+\./.test(text)) throw new ExpressionSyntaxError(`Unexpected number in ${text}`)
  return Number(text)
}

// ---------------------------------------------------------------------------------------------
// Tokens (the lexer rules of `src/generateParser.mjs`, tried in the same order; the first that
// matches wins, and a keyword's pattern takes the character after it)
// ---------------------------------------------------------------------------------------------

type Token =
  | { kind: 'op'; value: string }
  | { kind: 'kw'; value: Keyword }
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'symbol'; name: string; type: SymbolType }
  | { kind: 'end' }

type Keyword = 'notIn' | 'and' | 'or' | 'not' | 'in' | 'of' | 'if' | 'then' | 'else' | 'mod'

const OPERATORS_FIRST = ['*', '/', '-', '+', '^', '(', ')', ',', '==', '!=', '~=', '>=', '<=', '<', '>']
const KEYWORDS: Array<[RegExp, Keyword]> = [
  [/^not\s+in[^\w]/, 'notIn'],
  [/^and[^\w]/, 'and'],
  [/^or[^\w]/, 'or'],
  [/^not[^\w]/, 'not'],
  [/^in[^\w]/, 'in'],
  [/^of[^\w]/, 'of'],
  [/^if[^\w]/, 'if'],
  [/^then[^\w]/, 'then'],
  [/^else[^\w]/, 'else'],
  [/^mod[^\w]/, 'mod'],
]

function tokenize(expression: string): Token[] {
  const tokens: Token[] = []
  let rest = expression
  for (;;) {
    const op = OPERATORS_FIRST.find(candidate => rest.startsWith(candidate))
    if (op) {
      tokens.push({ kind: 'op', value: op })
      rest = rest.slice(op.length)
      continue
    }
    const keyword = KEYWORDS.find(([pattern]) => pattern.test(rest))
    if (keyword) {
      tokens.push({ kind: 'kw', value: keyword[1] })
      rest = rest.slice(rest.match(keyword[0])![0].length)
      continue
    }
    let match: RegExpMatchArray | null
    if ((match = rest.match(/^\s+/))) {
      rest = rest.slice(match[0].length)
    } else if ((match = rest.match(/^[0-9]+(?:\.[0-9]+)?(?![0-9.])/))) {
      tokens.push({ kind: 'number', value: numberLiteral(match[0]) })
      rest = rest.slice(match[0].length)
    } else if ((match = rest.match(/^[a-zA-Z$_][.a-zA-Z0-9$_]*/))) {
      tokens.push({ kind: 'symbol', name: match[0], type: 'unescaped' })
      rest = rest.slice(match[0].length)
    } else if ((match = rest.match(/^'(?:\\'|\\\\|[^'\\])*'/))) {
      tokens.push({ kind: 'symbol', name: buildString("'", match[0]), type: 'single-quoted' })
      rest = rest.slice(match[0].length)
    } else if ((match = rest.match(/^"(?:\\"|\\\\|[^"\\])*"/))) {
      tokens.push({ kind: 'string', value: buildString('"', match[0]) })
      rest = rest.slice(match[0].length)
    } else if ((match = rest.match(/^[%?:]/))) {
      tokens.push({ kind: 'op', value: match[0] })
      rest = rest.slice(1)
    } else if (rest === '') {
      tokens.push({ kind: 'end' })
      return tokens
    } else {
      throw new ExpressionSyntaxError(`Lexical error: unrecognized text at ${JSON.stringify(rest.slice(0, 20))}`)
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Tree
// ---------------------------------------------------------------------------------------------

type Node =
  | { type: 'literal'; value: unknown }
  | { type: 'data' }
  | { type: 'prop'; name: string; symbolType: SymbolType; of: Node }
  | { type: 'call'; name: string; args: Node[] }
  | { type: 'array'; items: Node[] }
  | { type: 'negate'; operand: Node }
  | { type: 'not'; operand: Node }
  | { type: 'binary'; op: string; left: Node; right: Node }
  | { type: 'modulo'; deprecated: boolean; left: Node; right: Node }
  | { type: 'and' | 'or'; left: Node; right: Node }
  | { type: 'in'; negated: boolean; left: Node; right: Node }
  | { type: 'relation'; first: Node; rest: Array<[op: string, operand: Node]> }
  | { type: 'if'; deprecated: boolean; condition: Node; then: Node; else: Node }

const RELATIONAL = new Set(['==', '!=', '~=', '<', '<=', '>=', '>'])
const DATA: Node = { type: 'data' }

function parse(tokens: Token[]): Node {
  let position = 0
  const peek = () => tokens[position]!
  const isOp = (value: string) => peek().kind === 'op' && (peek() as { value: string }).value === value
  const isKeyword = (value: Keyword) => peek().kind === 'kw' && (peek() as { value: string }).value === value
  const fail = (): never => {
    const token = peek()
    const text = token.kind === 'end' ? 'end of expression' : token.kind === 'symbol' ? JSON.stringify(token.name) : JSON.stringify(token.value)
    throw new ExpressionSyntaxError(`Parse error: unexpected ${text}`)
  }
  const expectOp = (value: string) => (isOp(value) ? void position++ : fail())
  const expectKeyword = (value: Keyword) => (isKeyword(value) ? void position++ : fail())

  // if e then e else e: each part is a whole expression, so the else part reaches as far as it can
  function parseIf(): Node {
    expectKeyword('if')
    const condition = parseExpression()
    expectKeyword('then')
    const then = parseExpression()
    expectKeyword('else')
    return { type: 'if', deprecated: false, condition, then, else: parseExpression() }
  }

  function parseExpression(): Node {
    if (isKeyword('if')) return parseIf()
    const condition = parseOr()
    if (!isOp('?')) return condition
    position++
    const then = parseExpression()
    expectOp(':')
    return { type: 'if', deprecated: true, condition, then, else: parseExpression() }
  }

  function parseOr(): Node {
    let left = parseAnd()
    while (isKeyword('or')) {
      position++
      left = { type: 'or', left, right: parseAnd() }
    }
    return left
  }

  function parseAnd(): Node {
    let left = parseIn()
    while (isKeyword('and')) {
      position++
      left = { type: 'and', left, right: parseIn() }
    }
    return left
  }

  function parseIn(): Node {
    let left = parseRelation()
    while (isKeyword('in') || isKeyword('notIn')) {
      const negated = isKeyword('notIn')
      position++
      left = { type: 'in', negated, left, right: parseRelation() }
    }
    return left
  }

  function parseRelation(): Node {
    const first = parseAdditive()
    const rest: Array<[string, Node]> = []
    while (peek().kind === 'op' && RELATIONAL.has((peek() as { value: string }).value)) {
      const op = (tokens[position++] as { value: string }).value
      rest.push([op, parseAdditive()])
    }
    return rest.length ? { type: 'relation', first, rest } : first
  }

  function parseAdditive(): Node {
    let left = parseMultiplicative()
    while (isOp('+') || isOp('-')) {
      const op = (tokens[position++] as { value: string }).value
      left = { type: 'binary', op, left, right: parseMultiplicative() }
    }
    return left
  }

  function parseMultiplicative(): Node {
    let left = parseUnary()
    for (;;) {
      if (isOp('*') || isOp('/')) {
        const op = (tokens[position++] as { value: string }).value
        left = { type: 'binary', op, left, right: parseUnary() }
      } else if (isKeyword('mod') || isOp('%')) {
        const deprecated = isOp('%')
        position++
        left = { type: 'modulo', deprecated, left, right: parseUnary() }
      } else {
        return left
      }
    }
  }

  // Unary minus and not bind tighter than * and looser than ^: -2 ^ 2 is -(2 ^ 2)
  function parseUnary(): Node {
    if (isOp('-')) {
      position++
      return { type: 'negate', operand: parseUnary() }
    }
    if (isKeyword('not')) {
      position++
      return { type: 'not', operand: parseUnary() }
    }
    return parsePower()
  }

  function parsePower(): Node {
    const base = parsePrimary()
    if (!isOp('^')) return base
    position++
    return { type: 'binary', op: '^', left: base, right: parseUnary() }
  }

  function parsePrimary(): Node {
    const token = peek()
    if (token.kind === 'number' || token.kind === 'string') {
      position++
      return { type: 'literal', value: token.value }
    }
    if (token.kind === 'kw' && token.value === 'if') return parseIf()
    if (token.kind === 'op' && token.value === '(') {
      position++
      const first = parseExpression()
      if (!isOp(',')) {
        expectOp(')')
        return first
      }
      const items = [first]
      while (isOp(',')) {
        position++
        items.push(parseExpression())
      }
      expectOp(')')
      return { type: 'array', items }
    }
    if (token.kind === 'symbol') {
      position++
      if (isOp('(')) {
        position++
        const args: Node[] = []
        if (!isOp(')')) {
          args.push(parseExpression())
          while (isOp(',')) {
            position++
            args.push(parseExpression())
          }
        }
        expectOp(')')
        return { type: 'call', name: token.name, args }
      }
      if (isKeyword('of')) {
        position++
        // `of` binds tightest: its operand is one primary, or a unary minus or not
        const of = isOp('-') || isKeyword('not') ? parseUnary() : parsePrimary()
        return { type: 'prop', name: token.name, symbolType: token.type, of }
      }
      return { type: 'prop', name: token.name, symbolType: token.type, of: DATA }
    }
    return fail()
  }

  const tree = parseExpression()
  if (peek().kind !== 'end') fail()
  return tree
}

// ---------------------------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------------------------

const KNOWN_OPTIONS = ['extraFunctions', 'constants', 'customProp', 'operators']

/**
 * The function filtrex's `compileExpression(expression, options)` returns, without `new
 * Function`. Throws when the text is not an expression; the function returns a run-time error
 * instead of throwing it.
 */
export function compileExpressionWithoutEval(expression: string, options: ExpressionOptions = {}): (data?: unknown) => unknown {
  options = typeof options === 'object' && options !== null ? options : {}
  for (const key of Object.keys(options)) if (!KNOWN_OPTIONS.includes(key)) throw new UnknownOptionError(key)
  const { extraFunctions, customProp } = options
  const constants = options.constants ?? {}

  const functions: Record<string, Function> = {
    abs: Math.abs,
    ceil: Math.ceil,
    floor: Math.floor,
    log: Math.log,
    log2: Math.log2,
    log10: Math.log10,
    max: Math.max,
    min: Math.min,
    round: Math.round,
    sqrt: Math.sqrt,
    exists: (v: unknown) => v !== undefined && v !== null,
    empty: (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0),
    ...extraFunctions,
  }
  const operators: Record<string, Function> = {
    '+': (a: unknown, b: unknown) => (numstr(a) as number) + (numstr(b) as number),
    '-': (a: unknown, b: unknown) => (b === undefined ? -num(a) : num(a) - num(b)),
    '*': (a: unknown, b: unknown) => num(a) * num(b),
    '/': (a: unknown, b: unknown) => num(a) / num(b),
    '^': (a: unknown, b: unknown) => Math.pow(num(a), num(b)),
    mod: (a: unknown, b: unknown) => mod(num(a), num(b)),
    '==': (a: unknown, b: unknown) => a === b,
    '!=': (a: unknown, b: unknown) => a !== b,
    '<': (a: unknown, b: unknown) => num(a) < num(b),
    '<=': (a: unknown, b: unknown) => num(a) <= num(b),
    '>=': (a: unknown, b: unknown) => num(a) >= num(b),
    '>': (a: unknown, b: unknown) => num(a) > num(b),
    '~=': (a: unknown, b: unknown) => RegExp(str(b)).test(str(a)),
    ...options.operators,
  }

  const tree = parse(tokenize(expression))

  function nakedProp(name: string, obj: unknown, type: SymbolType): unknown {
    if (customProp) {
      const get = (key: string) => {
        if (hasOwnProperty(obj ?? {}, key)) return (obj as Record<string, unknown>)[key]
        throw new UnknownPropertyError(key)
      }
      return customProp(name, get, obj, type)
    }
    if (hasOwnProperty(obj ?? {}, name)) return (obj as Record<string, unknown>)[name]
    throw new UnknownPropertyError(name)
  }

  function evaluate(node: Node, data: unknown): unknown {
    switch (node.type) {
      case 'literal':
        return node.value
      case 'data':
        return data
      case 'prop': {
        const obj = evaluate(node.of, data)
        if (node.symbolType === 'unescaped' && hasOwnProperty(constants, node.name)) return constants[node.name]
        return nakedProp(node.name, obj, node.symbolType)
      }
      case 'call': {
        const args = node.args.map(arg => evaluate(arg, data))
        if (hasOwnProperty(functions, node.name) && typeof functions[node.name] === 'function') return functions[node.name]!(...args)
        throw new UnknownFunctionError(node.name)
      }
      case 'array':
        return node.items.map(item => evaluate(item, data))
      case 'negate':
        return operators['-']!(evaluate(node.operand, data))
      case 'not':
        return !bool(evaluate(node.operand, data))
      case 'binary':
        return operators[node.op]!(evaluate(node.left, data), evaluate(node.right, data))
      case 'modulo': {
        const value = operators.mod!(evaluate(node.left, data), evaluate(node.right, data))
        return node.deprecated ? warnDeprecated('modulo', value) : value
      }
      case 'and':
        return bool(evaluate(node.left, data)) && bool(evaluate(node.right, data))
      case 'or':
        return bool(evaluate(node.left, data)) || bool(evaluate(node.right, data))
      case 'in': {
        const subset = isSubset(evaluate(node.left, data), evaluate(node.right, data))
        return node.negated ? !subset : subset
      }
      case 'relation': {
        // ops[op1](a, t0 = b) && ops[op2](t0, t1 = c) && …
        let previous = evaluate(node.first, data)
        let result: unknown
        for (const [op, operand] of node.rest) {
          const current = evaluate(operand, data)
          result = operators[op]!(previous, current)
          if (!result) return result
          previous = current
        }
        return result
      }
      case 'if': {
        const value = bool(evaluate(node.condition, data)) ? evaluate(node.then, data) : evaluate(node.else, data)
        return node.deprecated ? warnDeprecated('ternary', value) : value
      }
    }
  }

  return (data?: unknown) => {
    try {
      return evaluate(tree, data)
    } catch (error) {
      return error
    }
  }
}
