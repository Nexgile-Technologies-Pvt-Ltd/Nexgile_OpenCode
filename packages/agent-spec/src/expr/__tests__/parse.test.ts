import { describe, expect, test } from 'bun:test'
import { MAX_EXPRESSION_DEPTH, MAX_EXPRESSION_LENGTH, parseExpression, writeReference } from '../index.ts'
import type { Expr } from '../index.ts'

const problemOf = (text: string) => {
  const parsed = parseExpression(text)
  if (parsed.ok) throw new Error(`${text} was read`)
  return parsed.problem
}
const exprOf = (text: string) => {
  const parsed = parseExpression(text)
  if (!parsed.ok) throw new Error(`${text}: ${parsed.problem.message}`)
  return parsed.expr
}
/** The tree with brackets around every part, to see what belongs together. */
function shape(expr: Expr): string {
  switch (expr.kind) {
    case 'literal': return String(expr.value)
    case 'reference': return writeReference(expr.reference)
    case 'not': return `(not ${shape(expr.of)})`
    case 'minus': return `(- ${shape(expr.of)})`
    case 'call': return `${expr.name}(${expr.args.map(shape).join(', ')})`
    default: return `(${shape(expr.left)} ${expr.op} ${shape(expr.right)})`
  }
}

describe('the tree', () => {
  test.each([
    ['1 + 2 * 3 - 4', '((1 + (2 * 3)) - 4)'],
    ['10 - 3 - 2', '((10 - 3) - 2)'],
    ['100 / 10 / 5', '((100 / 10) / 5)'],
    ['not true == false', '(not (true == false))'],
    ['not true and false', '((not true) and false)'],
    ['true and false and true', '((true and false) and true)'],
    ['(true or false) and true', '((true or false) and true)'],
    ['1 + 2 > 3 and 4 < 5', '(((1 + 2) > 3) and (4 < 5))'],
    ['-${input.a} * 2', '((- ${input.a}) * 2)'],
    ['3--2', '(3 - -2)'],
    ['max(1, 2 + 3, min(4,5))', 'max(1, (2 + 3), min(4, 5))'],
    ['2027-01-31 > 2027-01-30', '(2027-01-31 > 2027-01-30)'],
  ])('%s', (text, wanted) => expect(shape(exprOf(text))).toBe(wanted))

  test('each part knows its place in the text', () => {
    const text = '  lower( ${ input.name } ) == ("x")'
    const expr = exprOf(text) as Extract<Expr, { kind: 'compare' }>
    expect(text.slice(expr.from, expr.to)).toBe('lower( ${ input.name } ) == ("x")')
    expect(text.slice(expr.left.from, expr.left.to)).toBe('lower( ${ input.name } )')
    expect(text.slice(expr.right.from, expr.right.to)).toBe('("x")')
  })
})

describe('a mistake', () => {
  test.each([
    ['1 === 1', '===', 'Write "=="'],
    ['1 => 1', '=>', 'Write ">="'],
    ['true || false', '||', 'Write "or"'],
    ['!true', '!', 'Write "not"'],
    ['5 – 3', '–', 'Write "-"'],
    ['${input.a} > 1,500', ',', 'no comma'],
    ['1,000,000', ',000', 'no comma'],
    ['5 % 2', '%', '0.19'],
    ['5EUR', '5EUR', 'not a number'],
    ['`x`', '`', 'straight quotes'],
    ['not is_missing(output.order.id)', 'output.order.id', 'write ${output.order.id}.'],
    ['steps.ask-lead.output.ok == true', 'steps.ask-lead.output.ok', 'write ${steps.ask-lead.output.ok}.'],
    ['input.a-input.b', 'input.a', 'write ${input.a}.'],
    ['.5 + 1', '.', 'a digit before the point'],
    ['${input.a}.b', '.', 'a field inside "${ }"'],
    ['${input.a} in ("a")', 'in', 'one_of'],
    ['if true', 'if', 'decision table'],
    ['${input.a} == None', 'None', 'is_missing'],
    ['München', 'ü', 'in quotes'],
    ['1\u00a02', '\u00a0', 'U+00A0'],
    ['"a" "b"', '"b"', 'without a sign'],
    ['1 +', '+', 'missing after "+"'],
    ['and true', 'and', 'missing before "and"'],
    ['true and or', 'or', 'missing before "or"'],
    ['${}', '${}', 'names nothing'],
    ['${input.amount + 1}', '${input.amount + 1}', 'around them'],
    ['${step.a.output}', '${step.a.output}', 'Did you mean "steps"?'],
    ['${steps.Read.output}', '${steps.Read.output}', 'not the id of a step'],
    ['"\\d"', '\\d', 'for a backslash'],
    ['[1, 2]', '[', 'one_of'],
    ['foo(1', 'foo', 'has no ")"'],
  ])('%s', (text, at, hint) => {
    const problem = problemOf(text)
    expect(text.slice(problem.from, problem.to)).toBe(at)
    expect(problem.message).toContain(hint)
  })

  test('is always inside the text, and every beginning of a good expression is read or refused without a crash', () => {
    const text = 'not matches(${input.iban}, "^\\d{2}") and (days_between(2027-01-01T00:00:00Z, today()) >= -30.50 or one_of(${steps.a-1.output.b}, "x", \'y\'))'
    exprOf(text)
    for (let end = 0; end < text.length; end++) {
      for (const cut of [text.slice(0, end), text.slice(end), text.slice(0, end) + text.slice(end + 1)]) {
        const parsed = parseExpression(cut)
        if (parsed.ok) continue
        const { from, to, message } = parsed.problem
        expect([cut, from >= 0 && from <= to && to <= cut.length, message.length > 10]).toEqual([cut, true, true])
      }
    }
  })
})

describe('the limits', () => {
  test('the longest expression is read, and one more character is refused', () => {
    const longest = `"${'x'.repeat(MAX_EXPRESSION_LENGTH - 2)}"`
    exprOf(longest)
    expect(problemOf(`${longest} `).code).toBe('too_long')
  })

  test.each([['(', ')'], ['not ', ''], ['- ', ''], ['lower(', ')']])('%s nested as deep as allowed, and once more', (open, close) => {
    const inner = open === 'not ' ? 'true' : open === '- ' ? '${input.a}' : '"a"'
    const nested = (depth: number) => open.repeat(depth) + inner + close.repeat(depth)
    exprOf(nested(MAX_EXPRESSION_DEPTH))
    expect(problemOf(nested(MAX_EXPRESSION_DEPTH + 1)).code).toBe('too_deep')
    expect(problemOf(nested(240)).code).toBe('too_deep')
  })
})
