/**
 * Each function of the kit shows an example in the editor, and each example is right (ADK-1). The editor shows the comment above a
 * function, so this test reads the comments. An example of a function is code of ./doc-examples.ts, which the type check compiles and
 * which this test builds. An example of a method of an expression is code of ./expression-examples.ts, which this test runs: the comment
 * says what it writes into the package, and the format reads and works out that text.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkExpression, evaluate, typeOfData } from '@nexgile/agent-spec/expr'
import { readPackage } from '@nexgile/agent-spec/files'
import * as kit from '../index.ts'
import { objectOf } from '../data.ts'
import { conditionText, describing, expressionText, root } from '../expr.ts'
import refundPackage, { everyExample } from './doc-examples.ts'
import { EXAMPLES, INPUT, VALUES } from './expression-examples.ts'

const KIT = join(import.meta.dir, '..')
const source = (file: string) => readFileSync(join(KIT, file), 'utf8').replaceAll('\r\n', '\n')

/** The examples of one comment: the lines after each "@example", without the star at their start. */
function examplesIn(comment: string): string[][] {
  const lines = comment.trim().split('\n').slice(1, -1).map((line) => line.replace(/^\s*\* ?/, ''))
  const examples: string[][] = []
  let at: string[] | null = null
  for (const line of lines) {
    const start = /^@example ?(.*)$/.exec(line)
    if (start) examples.push((at = start[1] ? [start[1]] : []))
    else at?.push(line)
  }
  return examples.map((example) => example.join('\n').trim().split('\n'))
}

/** The comment that stands directly above each declaration that the pattern finds, in the order of the file. Without one: "". */
function commentsAbove(code: string, declaration: RegExp): string[] {
  const found: string[] = []
  for (const match of code.matchAll(new RegExp(`((?:^[ \\t]*/\\*\\*(?:(?!\\*/)[\\s\\S])*?\\*/\\n)?)^[ \\t]*${declaration.source}`, 'gm'))) found.push(match[1] ?? '')
  return found
}

/** The body of an interface or a class of a file. */
function bodyOf(code: string, name: string): string {
  const start = code.search(new RegExp(`^(?:export )?interface ${name}\\b`, 'm'))
  if (start < 0) throw new Error(`No interface ${name}.`)
  return code.slice(start, code.indexOf('\n}\n', start))
}

/** The examples of ./doc-examples.ts by the name that stands at their start: "// @example <file> <name>" … "// @end". */
function compiled(): Map<string, string[][]> {
  const byName = new Map<string, string[][]>()
  let open: { name: string; lines: string[] } | null = null
  for (const line of readFileSync(join(import.meta.dir, 'doc-examples.ts'), 'utf8').replaceAll('\r\n', '\n').split('\n')) {
    const start = /^\s*\/\/ @example (\S+) (\S+)$/.exec(line)
    if (start) open = { name: `${start[1]} ${start[2]}`, lines: [] }
    else if (/^\s*\/\/ @end$/.test(line) && open) {
      const indent = Math.min(...open.lines.filter((one) => one.trim() !== '').map((one) => one.length - one.trimStart().length))
      const lines = open.lines.map((one) => one.slice(indent).trimEnd())
      // inside a longer statement a line ends with a comma that the example alone does not have
      lines[lines.length - 1] = lines.at(-1)!.replace(/,$/, '')
      byName.set(open.name, [...(byName.get(open.name) ?? []), lines])
      open = null
    } else open?.lines.push(line)
  }
  return byName
}

const FILES = ['agent.ts', 'build.ts', 'data.ts', 'entry.ts', 'expr.ts', 'judges.ts', 'kept.ts', 'map.ts', 'others.ts', 'package.ts', 'scores.ts', 'scripts.ts', 'simulated.ts', 'skill.ts', 'tests.ts', 'things.ts', 'workflow.ts', 'written-files.ts']

describe('the examples of the functions', () => {
  const inCode = compiled()
  // every function and class that a project can import from the kit, with the file that declares it
  const exported = Object.entries(kit).filter(([, value]) => typeof value === 'function').map(([name]) => name).sort()
  const declaredIn = (name: string) => FILES.find((file) => new RegExp(`^export (?:function|class) ${name}\\b`, 'm').test(source(file)))
  const builder = [...bodyOf(source('workflow.ts'), 'StepBuilder').matchAll(/^  ([a-zA-Z]+)[<(]/gm)].map((match) => match[1]!)

  const RESULTS = [...new Set([...bodyOf(source('workflow.ts'), 'ResultBuilder').matchAll(/^  ([a-z]+)[<(]/gm)].map((match) => match[1]!))]

  test('the kit exports its functions, and the builder of a workflow has a method for each of its twenty-five kinds of step, and four for the one with a key', () => {
    expect(exported.length).toBeGreaterThanOrEqual(39)
    for (const name of ['action', 'agent', 'agentPackage', 'build', 'money', 'not', 'testCase', 'text', 'workflow', 'DescriptionError']) expect(exported).toContain(name)
    expect([...new Set(builder)].sort()).toEqual(['action', 'agent', 'ask', 'checkSignature', 'choose', 'classify', 'code', 'computer', 'data', 'decrypt', 'each', 'encrypt', 'end', 'improve', 'keepInKnowledge', 'parallel', 'plan', 'rank', 'read', 'remember', 'repeat', 'rule', 'script', 'sign', 'wait', 'workbench', 'workflow', 'writeFile'])
  })

  for (const name of exported) {
    test(`${name}() shows an example that uses it, and the example is code that compiles`, () => {
      const file = declaredIn(name)
      expect([name, file]).not.toEqual([name, undefined])
      const [comment] = commentsAbove(source(file!), new RegExp(`export (?:function|class) ${name}\\b`))
      const shown = examplesIn(comment!)
      expect(shown.length).toBeGreaterThanOrEqual(1)
      for (const example of shown) expect(example.join('\n')).toMatch(new RegExp(`\\b${name}\\b`))
      expect(shown).toEqual(inCode.get(`${file} ${name}`) ?? [])
    })
  }

  test('each kind of step shows an example at each of its forms, and the example is code that compiles', () => {
    const comments = commentsAbove(bodyOf(source('workflow.ts'), 'StepBuilder'), /([a-zA-Z]+)[<(]/).map(examplesIn)
    expect(comments.length).toBe(builder.length)
    const seen = new Map<string, number>()
    builder.forEach((name, index) => {
      const form = seen.get(name) ?? 0
      seen.set(name, form + 1)
      const shown = comments[index]!
      expect([name, form, shown.length]).toEqual([name, form, 1])
      expect(shown[0]!.join('\n')).toContain(`.${name}(`)
      expect(shown[0]).toEqual(inCode.get(`workflow.ts StepBuilder.${name}`)?.[form] as string[])
    })
    // these four have two forms, and both are there
    expect([...seen].filter(([, forms]) => forms > 1)).toEqual([['choose', 2], ['writeFile', 3], ['keepInKnowledge', 2], ['workflow', 2]])
  })

  test('each function that writes a result of a step "data" shows one too', () => {
    for (const name of RESULTS) {
      const [comment] = commentsAbove(bodyOf(source('workflow.ts'), 'ResultBuilder'), new RegExp(`${name}[<(]`))
      expect([name, examplesIn(comment!)]).toEqual([name, inCode.get(`workflow.ts ResultBuilder.${name}`) as string[][]])
    }
  })

  test('no example in the code is left without its comment', () => {
    const used = new Set([...exported.map((name) => `${declaredIn(name)} ${name}`), ...builder.map((name) => `workflow.ts StepBuilder.${name}`), ...RESULTS.map((name) => `workflow.ts ResultBuilder.${name}`), 'entry.ts Ref'])
    expect([...inCode.keys()].filter((name) => !used.has(name))).toEqual([])
    // the one type with an example
    expect(examplesIn(commentsAbove(source('entry.ts'), /export type Ref\b/)[0]!)).toEqual(inCode.get('entry.ts Ref')!)
  })

  test('the examples build: the package that the comment of agentPackage() shows, and one with every example in it', () => {
    for (const [description, files, workflow] of [[refundPackage, 14, 'workflows/refund.yaml'], [everyExample, 49, 'workflows/steps.yaml']] as const) {
      const built = kit.build(description)
      if (!built.ok) throw new Error(JSON.stringify(built.problems))
      expect(built.files.size).toBe(files)
      expect([...built.files.keys()]).toContain(workflow)
      expect(readPackage(built.files).ok).toBe(true)
    }
  })

  test('the two errors are thrown as their examples say', () => {
    expect(() => kit.build({} as never)).toThrow(kit.DescriptionError)
    expect(() => kit.build({} as never)).toThrow('build() takes what agentPackage() gave.')
    expect(() => kit.not(true as never)).toThrow(kit.ExpressionError)
    expect(() => kit.not(true as never)).toThrow('not() got true of JavaScript and not a condition of the case.')
  })
})

describe('the examples of the methods of an expression', () => {
  const code = source('expr.ts')
  const INTERFACES = ['Any', 'TextExpr', 'IntegerExpr', 'DecimalExpr', 'BooleanExpr', 'DateExpr', 'TimeExpr', 'ListExpr']
  // every declaration of a method, in the order of the file, with the examples of its comment
  const methods = INTERFACES.flatMap((name) => {
    const body = bodyOf(code, name)
    const names = [...body.matchAll(/^  ([a-zA-Z0-9]+)[(<]/gm)].map((match) => match[1]!)
    const comments = commentsAbove(body, /([a-zA-Z0-9]+)[(<]/)
    return names.map((method, index) => ({ method: `${name}.${method}`, shown: examplesIn(comments[index]!) }))
  })
  // the code of each entry, as it is written in the file of the examples
  const written = [...readFileSync(join(import.meta.dir, 'expression-examples.ts'), 'utf8').matchAll(/^  \['([A-Za-z]+\.[A-Za-z0-9]+)', \(input\) => (.+)\],$/gm)].map((match) => ({ method: match[1]!, code: match[2]! }))
  const types = { input: typeOfData(objectOf(INPUT)) }
  // most examples are a condition; these methods give a text, a list or a value that somebody else wrote, and their example shows just that
  const GIVES: Record<string, string> = {
    'TextExpr.asJson': 'unknown', 'TextExpr.asShortRows': 'unknown', 'ListExpr.asShortTable': 'text', 'TextExpr.base64Encoded': 'text', 'TextExpr.urlEncoded': 'text', 'TextExpr.hashed': 'text', 'IntegerExpr.writtenIn': 'text', 'DecimalExpr.writtenIn': 'text',
    'DateExpr.written': 'text', 'TimeExpr.written': 'text', 'ListExpr.sorted': 'list', 'ListExpr.sortedBy': 'list', 'ListExpr.joined': 'text', 'ListExpr.mergedWith': 'list', 'ListExpr.flattened': 'list', 'ListExpr.asCsv': 'text',
  }

  test('every interface of an expression is looked at', () => {
    const all = [...code.matchAll(/^(?:export )?interface ([A-Za-z]+)(?:<[^{]*>)? (?:extends [^{]+ )?\{$/gm)].map((match) => match[1]!).filter((name) => name === 'Any' || name.endsWith('Expr'))
    // these two have no methods: a value without a schema, and the type that all of them share
    expect(all.filter((name) => !INTERFACES.includes(name)).sort()).toEqual(['AnyExpr', 'UnknownExpr'])
    expect(methods.length).toBe(103)
  })

  test('every method has one entry in the file of the examples, in the order of the interfaces', () => {
    expect(written.length).toBe(EXAMPLES.length)
    expect(written.map(({ method }) => method)).toEqual(EXAMPLES.map(([method]) => method))
    expect(methods.map(({ method }) => method)).toEqual(EXAMPLES.map(([method]) => method))
  })

  methods.forEach(({ method, shown }, index) => {
    test(`${method}() shows "${written[index]?.code}", and the text that this writes`, () => {
      const write = GIVES[method] === undefined ? conditionText : expressionText
      const result = describing(() => EXAMPLES[index]![1](root('input', INPUT, 'the input')), (value) => write(value, 'the example')) as never
      const text = write(result, 'the example')
      expect(shown).toEqual([[`${written[index]!.code} // ${text}`]])
      expect(written[index]!.code).toContain(`.${method.split('.')[1]}(`)
      // the format reads the text with the kinds of these fields, and works it out
      const check = checkExpression(text, types, GIVES[method] === undefined ? { result: 'boolean' } : {})
      expect(check.errors).toEqual([])
      const outcome = evaluate(check.expression!, { input: VALUES, run: { id: 'run-1', caseId: 'case-1', startedAt: '2027-03-15T08:00:00Z', timeZone: 'UTC' } } as never)
      expect(outcome).toMatchObject({ ok: true, type: { kind: GIVES[method] ?? 'boolean' } })
    })
  })
})
