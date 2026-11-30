/**
 * The eval-free reading of filtrex (expression-interpreter.ts, WEB-10) against filtrex itself: for
 * every expression, both refuse it, or both give the same value (or an error of the same name and
 * message) for each context. A written list of the language's corners, every default view, then
 * 4,000 generated expressions. And the web's switch: views compile and match without
 * `new Function`.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { compileExpression, useDotAccessOperatorAndOptionalChaining } from 'filtrex'
import { compileExpressionWithoutEval, type ExpressionOptions } from '../expression-interpreter.ts'
import { VIEW_FUNCTIONS } from '../functions.ts'
import { getDefaultViews } from '../defaults.ts'
import { buildViewContext, compileAllViews, evaluateViews } from '../evaluator.ts'
import { compileViewsWithoutEval } from '../eval-policy.ts'

const VIEW_OPTIONS: ExpressionOptions = {
  customProp: useDotAccessOperatorAndOptionalChaining as ExpressionOptions['customProp'],
  extraFunctions: VIEW_FUNCTIONS,
  constants: { true: true, false: false },
}

const NOW = Date.now()
const CONTEXTS: unknown[] = [
  {
    name: 'feat: login', preview: 'Fix the login page', sessionStatus: 'todo', permissionMode: 'safe', model: 'Opus',
    lastMessageRole: 'assistant', lastUsedAt: NOW - 3 * 86_400_000, createdAt: NOW - 9 * 86_400_000, messageCount: 12,
    labelCount: 2, isFlagged: true, hasUnread: false, isProcessing: false, hasPendingPlan: true, labels: ['bug', 'ui'],
    tokenUsage: { inputTokens: 1200, outputTokens: 300, totalTokens: 1500, costUsd: 0.42, contextTokens: 900 },
    a: 1, b: { a: 5, c: { d: 'x' } }, c: { b: { a: 9 } }, n: 0, s: 'abc', arr: [1, 2, 3], one: [7], nil: null, t: true, f: false,
    'odd key': 4, nested: { 'odd key': 6 },
  },
  { name: '', labels: [], tokenUsage: {}, messageCount: 0, a: -2, b: null, s: '', arr: [], one: ['z'], t: false, f: true, n: 3.5 },
  {},
  null,
]

/** What a compiled function gives: a value, or an error by name and message. */
function outcome(fn: (data?: unknown) => unknown, data: unknown): unknown {
  let value: unknown
  try {
    value = fn(data)
  } catch (error) {
    return { threw: (error as Error).name }
  }
  if (value instanceof Error) return { error: value.name, message: value.message }
  if (typeof value === 'number' && Number.isNaN(value)) return { nan: true }
  return { value }
}

function compileBoth(expression: string, options: ExpressionOptions) {
  let filtrex: ((data?: unknown) => unknown) | null = null
  let interpreted: ((data?: unknown) => unknown) | null = null
  try {
    filtrex = compileExpression(expression, options as Parameters<typeof compileExpression>[1]) as (data?: unknown) => unknown
  } catch {
    filtrex = null
  }
  try {
    interpreted = compileExpressionWithoutEval(expression, options)
  } catch {
    interpreted = null
  }
  return { filtrex, interpreted }
}

/** Differences between filtrex and the interpreter for one expression (empty when they agree). */
function differences(expression: string, options: ExpressionOptions = VIEW_OPTIONS): string[] {
  const { filtrex, interpreted } = compileBoth(expression, options)
  if (!filtrex || !interpreted) {
    return !filtrex === !interpreted ? [] : [`${JSON.stringify(expression)}: filtrex ${filtrex ? 'compiles' : 'refuses'}, the interpreter ${interpreted ? 'compiles' : 'refuses'}`]
  }
  const found: string[] = []
  for (const [index, data] of CONTEXTS.entries()) {
    const expected = outcome(filtrex, data)
    const actual = outcome(interpreted, data)
    if (JSON.stringify(expected) !== JSON.stringify(actual)) found.push(`${JSON.stringify(expression)} in context ${index}: filtrex ${JSON.stringify(expected)}, interpreter ${JSON.stringify(actual)}`)
  }
  return found
}

const WRITTEN = [
  // Literals, numbers as filtrex's generated code reads them
  '1', '0', '012', '08', '007', '00', '0.5', '1.50', '08.5', '00.5', '01.5', '1.2.3', '"text"', '"a \\"b\\" \\\\ c"', '"bad \\n"', "'odd key'",
  // Properties, dots, of, quoted names, constants
  'a', 'missing', 'b.a', 'b.c.d', 'b.missing.d', 'nil.x', 'a of b', 'a of b of c', "'odd key' of nested", 'true', 'false', 'true of b',
  'tokenUsage.costUsd', 'tokenUsage.costUsd > 0.4', 'length(labels)',
  // Arithmetic and precedence
  '1 + 2 * 3', '(1 + 2) * 3', '2 ^ 3 ^ 2', '-2 ^ 2', '2 ^ -1', '- - 3', '-a', '7 mod 3', '-7 mod 3', '7 % 3', '1 / 0', '"a" + "b"', '"a" + 1', 'a + s', 'arr + 1',
  'one + 1', 'one * 2', 'n - 1 - 1', '10 / 2 / 5', '2 * -3', 'a ^ b.a', '-a of b', 'a of b ^ 2', 'a of b + 1', 'a of -b', 'a of not t',
  // Logic
  't and f', 't or f', 'not t', 'not not t', 'not t and f', 'not a', 'a and t', 't and a', 'f and a', 't or a', 'not 1 == 1', 'not t == f',
  'not(t)', 'not (t)', 't and(f)', 'not', 'and', 't and', 'x of',
  // Relations and chains
  '1 < 2 < 3', '3 > 2 > 1', '1 < 3 < 2', 'a == 1 == true', '1 == 1', '"a" == "a"', 's != "abc"', 'a < "x"', 'n <= 0', 'n >= 0', '1 < 2 == true',
  's ~= "^a"', 's ~= "["', 'name ~= "feat"', 'a + 1 < 3', 'a < b.a < c.b.a', '1 < missing < 3',
  // in / not in, arrays
  '1 in arr', '4 in arr', '4 not in arr', '(1, 2) in arr', '(1, 4) in arr', 'arr in (1, 2, 3, 4)', 'one in (7, 8)', '"bug" in labels', 'nil in arr', 'arr in nil',
  '(1, 2)', '(1, (2, 3))', '(1)', '()', '(1,)', '1 in(1, 2)', 'a in arr and t', 'a < 2 in (true)', 'a in arr < 2',
  // Conditionals
  'if t then 1 else 2', 'if f then 1 else 2', 'if a then 1 else 2', 'if t then if f then 1 else 2 else 3', 'if f then 1 else if t then 2 else 3',
  't ? 1 : 2', 'f ? 1 : 2', 't ? f ? 1 : 2 : 3', 'f ? 1 : t ? 2 : 3', 'if t then 1 else f ? 2 : 3', 'a + if t then 1 else 2', 'if t then 1 else 2 + 3',
  't and if f then t else f', '1 + 1 ? 2 : 3', 'if t then 1', 't ? 1',
  // Functions
  'abs(-3)', 'max(1, 5, 3)', 'min()', 'max()', 'round(2.5)', 'sqrt(16)', 'log2(8)', 'exists(nil)', 'exists(a)', 'empty(arr)', 'empty("")', 'nope()', 'nope(1)',
  'contains(labels, "bug")', 'startsWith(name, "feat")', 'lower(model) == "opus"', 'daysSince(lastUsedAt) > 2', 'hoursSince(createdAt) > 24', 'length(s)',
  'abs(a) + max(1, 2) * 2', 'contains(missing, "x")',
  // Default views and the documented examples
  ...getDefaultViews().map(view => view.expression),
  'isFlagged == true and hasUnread == false', 'labelCount > 1 or messageCount > 10', 'permissionMode == "safe" and not isProcessing',
  // Lexer corners
  'index', 'android', 'orange', 'notice', 'offset', 'iffy', 'thenx', 'elsewhere', 'modulo', 'a$b', '$', '_', 'a.', '.a', '"unterminated', "'unterminated",
  '1and t', 't  and  f', 't\tand\nf', '1 ! 2', '@', '#', 'a = 1', 'a === 1',
]

describe('the interpreter reads filtrex as filtrex does', () => {
  test('every written expression: the same refusal, value or error in each context', () => {
    expect(WRITTEN.flatMap(expression => differences(expression))).toEqual([])
  })

  test('without options, with operators and constants of the caller, and unknown options', () => {
    const plain: ExpressionOptions = {}
    expect(['a', 'b.a', "'odd key'", 'missing', 'a of b', '1 + 1', 'true'].flatMap(expression => differences(expression, plain))).toEqual([])
    const custom: ExpressionOptions = { operators: { '+': (x: number, y: number) => x * y, '==': () => 'yes' }, constants: { a: 100, pi: 3 } }
    expect(['2 + 3', 'a + 1', 'pi', "'a'", '1 == 2 == 3', 'a of b'].flatMap(expression => differences(expression, custom))).toEqual([])
    expect(() => compileExpressionWithoutEval('1', { nope: true } as ExpressionOptions)).toThrow('Unknown option: nope')
  })

  test('4,000 generated expressions agree', () => {
    // A small seeded generator over the grammar's pieces, joined with and without spaces
    let seed = 20261130
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % n
    }
    const pick = <T,>(items: readonly T[]): T => items[random(items.length)]!
    const ATOMS = ['a', 'n', 's', 'arr', 'one', 'nil', 't', 'f', 'b.a', 'missing', '1', '2', '0', '3.5', '"abc"', '"x"', "'odd key'", 'true', 'false', 'labels', 'tokenUsage.costUsd']
    const BINARY = ['+', '-', '*', '/', '^', 'mod', '%', 'and', 'or', 'in', 'not in', '==', '!=', '<', '<=', '>', '>=', '~=']
    function expression(depth: number): string {
      if (depth <= 0) return pick(ATOMS)
      switch (random(9)) {
        case 0: return `${expression(depth - 1)} ${pick(BINARY)} ${expression(depth - 1)}`
        case 1: return `${expression(depth - 1)} ${pick(BINARY)} ${expression(depth - 1)} ${pick(BINARY)} ${expression(depth - 1)}`
        case 2: return `(${expression(depth - 1)})`
        case 3: return `${pick(['-', 'not '])}${expression(depth - 1)}`
        case 4: return `if ${expression(depth - 1)} then ${expression(depth - 1)} else ${expression(depth - 1)}`
        case 5: return `${expression(depth - 1)} ? ${expression(depth - 1)} : ${expression(depth - 1)}`
        case 6: return `${pick(['abs', 'max', 'min', 'exists', 'empty', 'contains', 'length', 'lower', 'nope'])}(${expression(depth - 1)}${random(2) ? `, ${expression(depth - 1)}` : ''})`
        case 7: return `(${expression(depth - 1)}, ${expression(depth - 1)})`
        default: return `${pick(['a', 'b', 'c', "'odd key'"])} of ${expression(depth - 1)}`
      }
    }
    const generated = Array.from({ length: 4000 }, () => expression(1 + random(3)))
    const found = generated.flatMap(text => differences(text))
    expect(found.slice(0, 20)).toEqual([])
    // Not vacuous: most compile and many give a value
    const compiled = generated.filter(text => compileBoth(text, VIEW_OPTIONS).interpreted)
    expect(compiled.length).toBeGreaterThan(3000)
  })

  test('a deprecated operator warns at most three times, as filtrex does', () => {
    const warnings: string[] = []
    const original = console.warn
    console.warn = (message: string) => warnings.push(message)
    try {
      const fn = compileExpressionWithoutEval('7 % 3')
      for (let i = 0; i < 5; i++) expect(fn({})).toBe(1)
    } finally {
      console.warn = original
    }
    expect(warnings.length).toBeLessThanOrEqual(3)
    expect(warnings.every(message => message.includes("'%'"))).toBe(true)
  })
})

describe('views without eval (the web app)', () => {
  const realFunction = globalThis.Function

  afterEach(() => {
    globalThis.Function = realFunction
    compileViewsWithoutEval(false)
  })

  test('with Function refused as under the web policy, the default views compile and match with the interpreter', () => {
    compileViewsWithoutEval()
    // As `script-src` without 'unsafe-eval' does: every `new Function` throws
    globalThis.Function = new Proxy(realFunction, {
      construct() {
        throw new EvalError('Refused to evaluate a string as JavaScript')
      },
      apply() {
        throw new EvalError('Refused to evaluate a string as JavaScript')
      },
    })
    const views = getDefaultViews()
    const compiled = compileAllViews(views)
    expect(compiled.map(view => view.config.id)).toEqual(views.map(view => view.id))
    const context = buildViewContext({ hasUnread: true, permissionMode: 'safe', isProcessing: false, labels: [] })
    const matched = evaluateViews(context, compiled).map(view => view.expression)
    expect(matched).toContain('hasUnread == true')
    expect(matched).toContain('permissionMode == "safe"')
    expect(matched).not.toContain('isProcessing == true')
  })
})
