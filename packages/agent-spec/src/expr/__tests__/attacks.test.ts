import { describe, expect, test } from 'bun:test'
import { checkExpression, evaluate, functionOf, parseExpression } from '../index.ts'
import type { ExprTypes } from '../index.ts'

/** Names that lead from a value to the program around it, or to all objects of JavaScript. */
const NAMES = [
  'constructor', '__proto__', 'prototype', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString',
  '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__',
]
const GLOBALS = ['eval', 'Function', 'require', 'import', 'fetch', 'process', 'globalThis', 'window', 'self', 'Bun', 'setTimeout', 'Object', 'Reflect', 'alert', 'this', 'new', 'async']

const types: ExprTypes = {
  input: { kind: 'object', fields: { a: { type: { kind: 'text' } }, o: { type: { kind: 'object', fields: {} } }, l: { type: { kind: 'list', of: { kind: 'text' } } }, u: { type: { kind: 'unknown' } } } },
  item: { kind: 'object', fields: {} },
  output: { kind: 'object', fields: {} },
  steps: { x: { type: { kind: 'object', fields: {} } } },
}

const refused = (text: string) => {
  const { expression, errors } = checkExpression(text, types)
  expect([text, expression, errors.length > 0]).toEqual([text, null, true])
}

describe('no expression leaves the list of functions and the values it was given', () => {
  test.each(NAMES)('%s is no field, no function and no step', (name) => {
    refused(`\${input.${name}}`)
    refused(`\${input.o.${name}}`)
    refused(`\${input.a.${name}}`)
    refused(`\${input.l.${name}}`)
    refused(`\${input.u.${name}}`)
    refused(`\${item.${name}}`)
    refused(`\${output.${name}}`)
    refused(`\${steps.x.output.${name}}`)
    refused(`\${steps.${name}.output}`)
    refused(`\${run.${name}}`)
    refused(`\${${name}}`)
    refused(`${name}(1)`)
    refused(`${name}`)
    refused(`is_missing(\${input.${name}})`)
    expect(functionOf(name)).toBeNull()
  })

  test.each(GLOBALS)('%s cannot be named or called', (name) => {
    refused(name)
    refused(`${name}()`)
    refused(`${name}("1")`)
    refused(`\${${name}}`)
    refused(`\${${name}.x}`)
    expect(functionOf(name)).toBeNull()
  })

  test.each([
    '"a".constructor', '"a"["constructor"]', '${input["constructor"]}', "${input['a']}", '${input.a}.constructor', 'lower.constructor("x")', 'lower("a").length', '(lower)("a")',
    '${input.a; process.exit(1)}', '"${input.a}"', '`${input.a}`', '() => 1', 'function() {}', 'x = 1', '1; 2', '1 // 2', '1 /* 2 */', '// 1', '{"a": 1}', '[1]', '...1', '1 ? 2 : 3', '\\u0063onstructor', 'lower\\u0028"a")',
    '${input.\\u005f_proto__}', '${input.a}\u0000', 'ｌｏｗｅｒ("a")', 'constructor.constructor("return this")()', '${${input.a}}', '${input.a.}', '${.input}', '${input.*}', '$${input.a}', 'matches("a", ${input.a})',
  ])('%s', refused)

  test('a field named like one of them can be described, and gives only what the value itself holds', () => {
    const own = (name: string): ExprTypes => ({ input: { kind: 'object', fields: Object.fromEntries([[name, { type: { kind: 'text' as const } }]]) } })
    for (const name of NAMES) {
      const { expression } = checkExpression(`\${input.${name}}`, own(name))
      expect(evaluate(expression!, { input: {} })).toMatchObject({ ok: false, problem: { code: 'missing' } })
      expect(evaluate(expression!, { input: JSON.parse(`{"${name}":"mine"}`) })).toMatchObject({ ok: true, value: 'mine' })
    }
  })

  test('steps named like one of them are not found when they are not there', () => {
    const { expression } = checkExpression('is_missing(${steps.constructor.output})', { steps: { ['constructor']: { type: { kind: 'text' } } } as ExprTypes['steps'] })
    expect(evaluate(expression!, { steps: {} })).toMatchObject({ ok: true, value: true })
  })

  test('evaluating changes nothing that all objects share', () => {
    const before = Object.getOwnPropertyNames(Object.prototype).join()
    const { expression } = checkExpression('${input.u}', types)
    evaluate(expression!, { input: { u: JSON.parse('{"__proto__":{"polluted":true}}') } })
    expect(Object.getOwnPropertyNames(Object.prototype).join()).toBe(before)
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
  })

  test('random texts of the signs of the language are read or refused, and never throw', () => {
    const parts = ['${input.a}', '${', '}', '"', "'", '(', ')', ',', '.', '==', '=', '<', '-', '+', '*', '/', 'and', 'or', 'not ', 'lower', 'matches(', '1', '0.5', '2027-01-01', 'T10:00', ' ', '\\', '\n', '\u0000', '😀', 'e\u0301', '__proto__', '\ud800']
    let seed = 7
    const random = (max: number) => (seed = (seed * 48_271) % 2_147_483_647) % max
    for (let i = 0; i < 20_000; i++) {
      const text = Array.from({ length: 1 + random(12) }, () => parts[random(parts.length)]).join('')
      const { expression, errors } = checkExpression(text, types)
      expect(expression === null).toBe(errors.length > 0)
      for (const error of errors) expect(error.from >= 0 && error.to <= text.length && error.from <= error.to).toBe(true)
      if (expression) evaluate(expression, { input: { a: 'x' } })
      parseExpression(text)
    }
  })
})

test('a table for people starts no formula in the program that opens it, and one for a program has each text as it is', () => {
  const list: ExprTypes = { input: { kind: 'object', fields: { rows: { type: { kind: 'list', of: { kind: 'object', fields: { note: { type: { kind: 'text' } }, sum: { type: { kind: 'decimal' } } } } } } } } }
  const rows = ['=1+1', '+49 170 1', '-2', '@SUM(A1)', '\t=1', ' =1', '＝1', "'=1", 'a=b', '5-3', ''].map((note) => ({ note, sum: '-1.50' }))
  const table = (more: string) => evaluate(checkExpression(`to_csv(\${input.rows}, "note, sum"${more})`, list).expression!, { input: { rows } })
  const lines = (notes: readonly string[], sum: string) => ({ ok: true, value: ['note;sum', ...notes.map((note) => `${note};${sum}`), ''].join('\r\n') })
  // a number stays one, also below zero
  expect(table(', ";", "de"')).toMatchObject(lines(["'=1+1", "'+49 170 1", "'-2", "'@SUM(A1)", "'\t=1", "' =1", "'＝1", "'=1", 'a=b', '5-3', ''], '-1,50'))
  expect(table(', ";"')).toMatchObject(lines(['=1+1', '+49 170 1', '-2', '@SUM(A1)', '"\t=1"', '" =1"', '＝1', "'=1", 'a=b', '5-3', ''], '-1.50'))
  // and it comes back as it was, from a table for people without the sign before such a text
  const kept = rows.filter(({ note }) => note !== "'=1" && note !== '')
  for (const more of [', ";", "de"', ', ";"', ', ",", "en"']) {
    const read = checkExpression(`parse_csv(to_csv(\${input.rows}, "note, sum"${more}), "note, sum: decimal"${more})`, list).expression!
    expect(evaluate(read, { input: { rows: kept } })).toMatchObject({ ok: true, value: kept })
  }
})
