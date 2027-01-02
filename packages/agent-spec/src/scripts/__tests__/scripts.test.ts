/** What the check reads out of a script without running it. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DataSchema, ObjectData, ScriptLanguage } from '../../schema/index.ts'
import { inTheBox, NODE_LIBRARY, PYTHON_PACKAGES, readScript, resultProblems, useProblems, type Written } from '../index.ts'
import { lineOf } from '../python.ts'

const BOX = join(import.meta.dir, '../../../../../infra/agent-runtime/box')
const wrong = (language: ScriptLanguage, text: string) => {
  const { problem } = readScript(language, text)
  return problem ? [`${lineOf(text, problem.at)}: ${problem.says}`] : []
}
const run = (body: string, head = 'def run(input):') => `${head}\n${body.split('\n').map((line) => `    ${line}`).join('\n')}\n`

describe('Python', () => {
  test('what Python 3.12 takes is no mistake', () => {
    for (const text of [
      '',
      '# only a comment',
      run('return {"a": 1}'),
      run('return {"a": 1}\n      '),
      run('match input["kind"]:\n    case "a" | "b":\n        return 1\n    case {"x": [first, *rest], **more} if first > 1:\n        return 2\n    case Point():\n        return 3\n    case _:\n        return 4'),
      run('type_ = 1\nif (n := len(input["a"])) > 1: return n\nreturn 20.'),
      run('with open("a") as (first, second), open("b") as store.file, open("c") as rows[0]:\n    pass\nreturn 1'),
      run('yield\nx = yield\nprint((yield))\nf = lambda: (yield)'),
      run('a[*b]\nx = f"{input["a"]!r:>{width}} {{}}"\ny = rf"\\d{x}"\nz = b"a" b"b"\nreturn x'),
      run("return '''a\nb'''"),
      run('try:\n    pass\nexcept* ValueError as e:\n    raise RuntimeError("x") from e\nelse:\n    pass\nfinally:\n    pass\nreturn 1'),
      'async def run(input):\n    async with a() as b:\n        return [x async for x in b]\n',
      'class A[T]:\n    x: int = 0\n    def b(self, /, *, c=1): return self\n\n@dataclass\nclass B: pass\n',
      'def run(input): return 1; x = 2\n',
      'if True:\n\tx = 1\n\ty = 2\n',
    ]) expect([text, wrong('python', text)]).toEqual([text, []])
  })

  test('each mistake is said with its line', () => {
    const cases: [text: string, first: string][] = [
      [run('x = (1 + 2\nreturn x'), '2: The bracket "(" is not closed'],
      [run('return "abc'), '2: A text is not closed: its last quotation mark is missing'],
      [run('return "abc\\"'), '2: A text is not closed: its last quotation mark is missing'],
      [run('x = 1\n  y = 2\nreturn x'), '3: This line is not indented like the ones around it'],
      ['  x = 1\n', '1: This line is not indented like the ones around it'],
      [run('print "a"\nreturn 1'), '2: "print" is a function'],
      [run('5 = x\nreturn 1'), '2: Something is given to a value that cannot take it. Compare with "==" and give a name with "="'],
      [run('a() += 1\nreturn 1'), '2: Something is given to a value that cannot take it. Compare with "==" and give a name with "="'],
      ['return 1\n', '1: "return" stands outside of a function'],
      [run('break'), '2: "break" stands outside of a loop'],
      [run('try:\n    x = 1\nreturn x'), '2: This "try" has no "except" and no "finally" below it'],
      [run('return 012'), '2: A number cannot begin with 0'],
      ['def run(input)\n    return 1\n', '1: Something is missing at the end of this line, such as ":"'],
      [run('return 1 +'), '2: The line ends too early'],
      ['const run = (input) => 1\n', '1: Python cannot read this here'],
      [`${run('x = 1\n'.repeat(3000))}def (\n`, '3003: Python cannot read this here'],
    ]
    for (const [text, first] of cases) {
      const [found = 'nothing'] = wrong('python', text)
      expect([text.slice(-60), found.slice(0, first.length)]).toEqual([text.slice(-60), first])
    }
  })

  test('a file of nothing but mistakes takes no long time', () => {
    const N = 100_000
    for (const text of ['('.repeat(N), 'a '.repeat(N / 2), '!'.repeat(N), '['.repeat(N / 2) + ']'.repeat(N / 2), `x = ${'f"{'.repeat(N / 4)}`, run(`return input${'["a"]'.repeat(N / 6)}`)]) {
      const began = performance.now()
      readScript('python', text)
      readScript('javascript', text)
      expect(performance.now() - began).toBeLessThan(3_000)
    }
  })

  test('the function run', () => {
    const of = (text: string) => {
      const { run: found } = readScript('python', text)
      return found && { takesOne: found.takesOne, givesNothing: found.givesNothing, isGenerator: found.isGenerator, results: found.results.length }
    }
    const right = { takesOne: true, givesNothing: false, isGenerator: false, results: 1 }
    for (const head of ['def run(input):', 'async def run(input):', 'def run(input: dict) -> dict:', 'def run(data, other=1):', 'def run(*all):', 'def run(input, /, *, a=1, **b):', '@cache\ndef run(input):']) expect([head, of(run('return 1', head))]).toEqual([head, right])
    for (const head of ['def run():', 'def run(a, b):', 'def run(a, *, b):', 'def run(**a):']) expect([head, of(run('return 1', head))]).toEqual([head, { ...right, takesOne: false }])
    expect(of(run('x = 1\nreturn'))).toEqual({ ...right, givesNothing: true, results: 0 })
    expect(of(run('raise NotImplementedError("later")'))).toEqual({ ...right, results: 0 })
    expect(of(run('yield 1'))).toMatchObject({ isGenerator: true })
    // what an inner function gives back is not the result
    expect(of(run('def inner():\n    return 1\nx = lambda: 2'))).toMatchObject({ givesNothing: true })
    expect(of('def other(input):\n    return 1\nrun = other\n')).toEqual({ takesOne: null, givesNothing: false, isGenerator: false, results: 0 })
    expect(of('class A:\n    def run(self):\n        return 1\n')).toBeNull()
  })

  test('what it takes from outside', () => {
    const text = 'import os.path as p, json\nfrom urllib import request as r, parse\nfrom .a.b import c\nimport numpy as np\ndef run(input):\n    from docx import Document\n'
    expect(readScript('python', text).imports.map(({ module }) => module)).toEqual(['os.path', 'json', 'urllib', 'urllib.request', 'urllib.parse', '.a.b', 'numpy', 'docx', 'docx.Document'])
  })
})

describe('JavaScript', () => {
  test('a module of Node.js 24 is no mistake, and a mistake is said with its line', () => {
    expect(wrong('javascript', 'export async function run({ rows = [] }) {\n  const all = await Promise.all(rows.map(async (row) => row?.n ?? 0n))\n  return { all, last: rows.at(-1)?.a, re: /\\p{L}/v.test("a") }\n}\n')).toEqual([])
    expect(wrong('javascript', 'import { openSync, closeSync } from "node:fs"\nexport function run(input) {\n  using file = { at: openSync(input.path), [Symbol.dispose]() { closeSync(this.at) } }\n  return { at: file.at }\n}\n')).toEqual([])
    expect(wrong('javascript', 'export function run(input) {\n  return { a: 1\n}\n')).toEqual(['4: Unexpected token'])
    expect(wrong('javascript', 'def run(input):\n  return 1\n')).toEqual(['1: Unexpected token'])
    expect(wrong('javascript', '('.repeat(100_000))).toHaveLength(1)
  })

  test('the function run', () => {
    const takes = (text: string) => readScript('javascript', text).run?.takesOne
    for (const text of ['export function run(input) { return 1 }', 'function run(input) { return 1 }\nexport { run }', 'export const run = (input) => 1', 'const run = async function (input) { return 1 }', 'export default function run(input, more = 1) { return 1 }', 'export function run({ a, b }) { return 1 }']) expect([text, takes(text)]).toEqual([text, true])
    expect(takes('export function run() { return 1 }')).toBe(false)
    expect(takes('export function run(a, b) { return 1 }')).toBe(false)
    expect(takes('export const run = make()')).toBeNull()
    expect(takes('export default (input) => 1')).toBeUndefined()
    expect(readScript('javascript', 'export function run(input) { throw new Error("later") }').run?.givesNothing).toBe(false)
    expect(readScript('javascript', 'export function run(input) { [1].map(() => { return 1 }) }').run?.givesNothing).toBe(true)
  })

  test('what it takes from outside', () => {
    const text = 'import { readFile } from "node:fs/promises"\nimport "./other.js"\nexport { x } from "x"\nexport async function run(input) {\n  const { a } = await import("axios")\n  return fetch(input.fetch, { fetch: 1 })\n}\n'
    expect(readScript('javascript', text).imports.map(({ module }) => module)).toEqual(['node:fs/promises', './other.js', 'x', 'axios', 'global:fetch'])
    expect(readScript('javascript', 'const fetch = (a) => a\nexport const run = (input) => fetch(input)\n').imports).toEqual([])
  })
})

describe('what is in the box', () => {
  test('the packages are those of the image, and no other', () => {
    const inImage = [...readFileSync(join(BOX, 'packages.txt'), 'utf8').matchAll(/^([a-z][\w.-]*)==/gm)].map((match) => match[1]!)
    expect(inImage.length).toBeGreaterThan(15)
    expect([...new Set(Object.values(PYTHON_PACKAGES))].sort()).toEqual(inImage.sort())
  })

  test('the library of Node.js is the one that this machine knows too', () => {
    const { builtinModules } = require('node:module') as typeof import('node:module')
    expect([...NODE_LIBRARY].filter((name) => !builtinModules.includes(name) && !['test', 'sqlite', 'sea', 'trace_events'].includes(name))).toEqual([])
  })

  test('each name says whether a script can have it', () => {
    const python = { 'os.path': 'there', numpy: 'there', 'PIL.Image': 'there', 'dateutil.parser': 'there', 'urllib.parse': 'there', 'urllib.request': 'needs_network', 'http.client': 'needs_network', http: 'there', socket: 'needs_network', requests: 'absent_and_outside', scipy: 'absent', '.other': 'other_file', readline: 'absent' }
    for (const [module, found] of Object.entries(python)) expect([module, inTheBox('python', module)]).toEqual([module, found as never])
    const node = { fs: 'there', 'node:fs/promises': 'there', 'node:sqlite': 'there', sqlite: 'absent', 'node:https': 'needs_network', 'dns/promises': 'needs_network', axios: 'absent_and_outside', lodash: 'absent', './a.js': 'other_file', '/tmp/a.js': 'other_file', 'https://a.test/x.js': 'absent_and_outside' }
    for (const [module, found] of Object.entries(node)) expect([module, inTheBox('javascript', module)]).toEqual([module, found as never])
  })
})

const SHAPE: DataSchema = {
  type: 'object',
  properties: { days: { type: 'integer', minimum: 0 }, sum: { type: 'string', format: 'decimal' }, note: { type: 'string', nullable: true, enum: ['a', 'b'] }, rows: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] } } },
  required: ['days', 'sum'],
}
describe('the results that stand in a script', () => {
  const problems = (language: ScriptLanguage, value: string) => {
    const text = language === 'python' ? run(`return ${value}`) : `export function run(input) {\n  return ${value}\n}\n`
    const results = readScript(language, text).run!.results as Written[]
    return results.flatMap((result) => resultProblems(result, SHAPE)).map(({ is, path, near }) => [is, path.join('.'), ...(near ? [near] : [])].join(' '))
  }

  test('one that fits has no problem, and what is worked out is not judged', () => {
    for (const value of ['{"days": 1, "sum": "1.50"}', '{"days": days, "sum": total, "note": None, "rows": [{"n": 1}, {"n": x}]}', '{"days": 1, **rest}', '{key: 1}', 'result', '{"days": 1 if late else 0, "sum": str(a)}', '{"days": 1.0, "sum": ("1" "0")}', '{"days": 1, "sum": "1", "rows": [*a]}']) expect([value, problems('python', value)]).toEqual([value, []])
    for (const value of ['{ days, sum: "1.50" }', '{ days: 1, ...rest }', '{ [key]: 1 }', '{ "days": 1, sum: `2`, note: null, rows: rows.map((n) => ({ n })) }']) expect([value, problems('javascript', value)]).toEqual([value, []])
  })

  test('what is missing, wrong or left out is said', () => {
    for (const language of ['python', 'javascript'] as const) {
      expect(problems(language, '{"days": 1}')).toEqual(['missing sum'])
      expect(problems(language, '{"days": "1", "sum": 1.5}')).toEqual(['wrong days', 'wrong sum'])
      expect(problems(language, '{"days": -1, "sum": "1,5", "note": "c"}')).toEqual(['wrong days', 'wrong sum', 'wrong note'])
      expect(problems(language, '{"days": 1, "sum": "1", "rows": [{"n": 1}, {"m": 1, "n": 2}, {}, 5]}')).toEqual(['left_out rows.1.m', 'missing rows.2.n', 'wrong rows.3'])
      // a name with a mistake is one mistake
      expect(problems(language, '{"dais": 1, "sum": "1"}')).toEqual(['missing days dais'])
      expect(problems(language, '[1]')).toEqual(['wrong '])
      expect(problems(language, '"text"')).toEqual(['wrong '])
    }
    expect(problems('python', 'None')).toEqual(['wrong '])
    expect(problems('javascript', 'null')).toEqual(['wrong '])
  })
})

describe('the fields that a script takes', () => {
  const INPUT: ObjectData = { type: 'object', properties: { due: { type: 'string' }, customer: { type: 'object', properties: { name: { type: 'string' } } }, rows: { type: 'array', items: { type: 'string' } } } }
  const unknown = (language: ScriptLanguage, body: string, head?: string) => {
    const text = language === 'python' ? run(`${body}\nreturn 1`, head) : `${head ?? 'export function run(input) {'}\n${body}\nreturn 1\n}\n`
    expect(wrong(language, text)).toEqual([])
    return useProblems(readScript(language, text).uses, INPUT).map(({ name, near }) => (near ? `${name} (${near})` : name))
  }

  test('one that is not there is found', () => {
    expect(unknown('python', 'a = input["due"]; b = input["dua"]; c = input.get("nobody", 1)')).toEqual(['dua (due)', 'nobody'])
    expect(unknown('python', 'a = input["customer"]["nam"]["x"]\nb = f"{input["other"]}"')).toEqual(['customer.nam (name)', 'other'])
    expect(unknown('python', 'a = data["x"]', 'def run(data):')).toEqual(['x'])
    expect(unknown('javascript', 'const a = input.due, b = input["dua"], c = input?.customer?.nam')).toEqual(['dua (due)', 'customer.nam (name)'])
    expect(unknown('javascript', 'const { due, other, customer: { nam } } = input')).toEqual(['other', 'customer.nam (name)'])
    expect(unknown('javascript', '', 'export function run({ due, other = 1 }) {')).toEqual(['other'])
  })

  test('nothing is said about what nobody sees here', () => {
    for (const body of ['a = input[key]', 'a = input["rows"][0]["x"]', 'a = input["due"].strip().x', 'input["extra"] = 1\nb = input["extra"]', 'input = {"x": 1}\nb = input["x"]', 'input.update(x=1)\nb = input["x"]', 'def other(input):\n    return input["x"]', 'a = input["rows"].count("x")']) expect([body, unknown('python', body)]).toEqual([body, []])
    for (const body of ['input[key]', 'input.rows.map((x) => x)', 'input.rows.length', 'input.extra = 1; input.extra', 'input = { x: 1 }; input.x', '[1].map((input) => input.x)', 'input.toString()', 'input.due.length']) expect([body, unknown('javascript', body)]).toEqual([body, []])
  })
})
