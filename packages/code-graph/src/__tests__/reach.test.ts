/**
 * What a change reaches from all its starts (`../host/reach.cjs`), from a graph that the packed engine built of a small
 * old system: Oracle, COBOL, a job, and some TypeScript with routes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ReachArguments, ReachOfChange } from '../index.ts'
import { ask, build, hasNode } from './helpers.ts'
import { OFFERS, PAYROLL_SYSTEM } from './payroll-system.ts'

const FILES: Record<string, string> = {
  ...PAYROLL_SYSTEM,
  ...OFFERS,
  'package.json': '{ "name": "shop", "dependencies": { "express": "^4.0.0" } }\n',
  'shop/limits.ts': 'export const MAX_REFUND = 500\n',
  'shop/refund.ts': `import { MAX_REFUND } from './limits'
export function mayRefund(amount: number): boolean {
  return amount <= MAX_REFUND
}
export function unrelated(): string {
  return 'nothing'
}
`,
  'shop/server.ts': `import express from 'express'
import { mayRefund } from './refund'
const app = express()
export function postRefund(req: any, res: any) { res.json({ ok: mayRefund(req.body.amount) }) }
app.post('/refunds', postRefund)
`,
  'shop/health.ts': `import express from 'express'
const health = express()
export function alive(req: any, res: any) { res.json({}) }
health.get('/refunds/:id/alive', alive)
`,
  'old/Limits.java': 'package old;\npublic class Limits {\n  public static final int MAX = 5;\n  public static final int MIN = 1;\n  boolean fits(int n) { return n <= MAX; }\n}\n',
  'old/Order.java': 'package old;\npublic class Order {\n  boolean ok(int n) { return n <= Limits.MAX; }\n  boolean some(int n) { return n >= Limits.MIN; }\n}\n',
  'old/Sender.java': 'package old;\npublic class Sender {\n  private final int port;\n  public Sender() { this(1); }\n  public Sender(int port) { this.port = port; }\n  void send() { }\n}\n',
  'old/Mailer.java': 'package old;\npublic class Mailer {\n  void run() { new Sender(25).send(); }\n}\n',
  // Two constants of an enum on one line, as people write them: the second begins where the first ends
  'old/Plan.groovy': 'package old\nenum Plan {\n  Both({ int n ->\n    [n, 40]\n  }), First({ int n ->\n    [n]\n  })\n  Closure steps\n  Plan(Closure steps) { this.steps = steps }\n}\n',
  'old/Runs.groovy': 'package old\nclass Runs {\n  def one() { Plan.Both }\n  def two() { Plan.First }\n}\n',
  // Packages from outside
  'web/named.ts': "// one\n\nimport { merge } from 'lodash'\nexport const one = () => merge({}, {})\n",
  'web/part.js': "const map = require('lodash/map')\nmodule.exports = () => map([])\n",
  'web/destructured.cjs': "\nconst { merge } = require(\"lodash\")\nmodule.exports = merge\n",
  'web/export.ts': "export { merge } from 'lodash'\n",
  'web/late.ts': "export async function late() {\n  return (await import('lodash')).default\n}\n",
  'web/other.js': "const merge = require('lodash.merge')\nmodule.exports = merge\n",
  'web/named.test.ts': "import { only } from 'only-tested'\nonly()\n",
  'tools/load.py': 'import os\nimport yaml\ndef load(x):\n    return yaml.load(x)\n',
  'tools/parts.py': 'from yaml.loader import Loader\nimport yamllint\n',
  'cmd/main.go': 'package main\n\nimport "golang.org/x/crypto/ssh"\n\nfunc main() { ssh.Dial() }\n',
  'cmd/main.rs': 'use tokio::net::TcpListener;\nuse tokio_util::codec;\nfn main() {}\n',
  'shop/refund.test.ts': "import { mayRefund } from './refund'\ntest('limit', () => { expect(mayRefund(500)).toBe(true) })\n",
}

describe.skipIf(!hasNode)('what a change reaches', () => {
  let dir: string
  let root: string
  let store: string
  const reach = async (args: ReachArguments) => JSON.parse((await ask(store, root, [['reach', { ...args }]]))[0]!) as ReachOfChange
  const lines = (answer: ReachOfChange) => answer.rows.map(row => `${row.steps} ${row.how} ${row.what} ${row.in ? `${row.in}.` : ''}${row.name} ${row.file}:${row.line}`)

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-reach-')))
    root = join(dir, 'project')
    store = join(dir, 'store')
    for (const [path, text] of Object.entries(FILES)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    expect(build({ root, store }).last.type).toBe('done')
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('a column: the program that writes it, the report that reads it, and not the code of another table with a column of that name', async () => {
    const answer = await reach({ starts: [{ symbol: 'employees.salary' }], steps: 5 })
    expect(answer.starts[0]).toMatchObject({ state: 'found', things: [{ name: 'employees', what: 'table', match: 'db/tables.sql:1', end: 1 }], thingsTotal: 1, column: { name: 'salary', without: 2, cut: false }, direct: 4, total: 6, risk: 'low', more: false })
    expect(lines(answer)).toEqual([
      '1 uses trigger CHECK_SALARY db/check_salary.trg.sql:3',
      '1 writes procedure PAYROLL_API.RAISE_SALARY db/payroll_api.pkb:6',
      '1 reads function PAYROLL_API.PAY_OF db/payroll_api.pkb:10',
      '1 uses view well_paid db/tables.sql:3',
      '2 calls procedure PAYROLL_API.YEARLY db/payroll_api.pkb:15',
      '2 calls procedure REPORT_API.YEARLY reports/report_api.pkb:4',
    ])
    expect(answer.rows[1]).toMatchObject({ through: null, test: false, start: 2, end: 7, from: [0] })
    // Names, files and lines: nothing of what the code says
    for (const source of ['SELECT', 'UPDATE', 'VARCHAR2', ':new']) expect(JSON.stringify(answer)).not.toContain(source)
  }, 60_000)

  it('a class is one thing with its constructors, and whoever makes one uses it', async () => {
    const { starts, rows } = await reach({ starts: [{ symbol: 'Sender' }, { symbol: 'Sender.Sender' }], steps: 1 })
    expect(starts.map(start => [start.state, ...start.things.map(thing => `${thing.what} ${thing.name} ${thing.line}`)])).toEqual([['found', 'class Sender 2'], ['found', 'method Sender 4']])
    expect(rows.map(row => `${row.in}.${row.name} ${row.file}:${row.line}`)).toEqual(['Mailer.run old/Mailer.java:3'])
  }, 60_000)

  it('lines stand for the routine they are in, for what they declare, or for one column; a file for all of it', async () => {
    const what = async (...starts: ReachArguments['starts']) => (await reach({ starts })).starts.map(start => [start.state, ...start.things.map(thing => `${thing.what} ${thing.name}`), ...(start.column ? [start.column.name] : [])])
    expect(await what(
      { file: 'shop/refund.ts', from: 3, to: 3 },
      { file: 'shop/refund.ts', from: 3, to: 6 },
      // The routine that was named wins over the other one at these lines; one that is not there says nothing
      { file: 'shop/refund.ts', from: 3, to: 6, routine: 'unrelated' },
      { file: 'shop/refund.ts', from: 3, to: 3, routine: 'gone' },
      { file: 'shop/limits.ts', from: 1 },
      { file: 'crm/tables.sql', from: 3 },
      { file: 'crm/tables.sql', from: 1, to: 2 },
      { file: 'db/payroll_api.pkb', from: 10, to: 10 },
      { file: 'shop/refund.ts' },
      { file: 'shop/new-file.ts' },
      { symbol: 'nothing_like_it' },
    )).toEqual([
      ['found', 'function mayRefund'], ['found', 'function mayRefund', 'function unrelated'], ['found', 'function unrelated'], ['found', 'function mayRefund'], ['found', 'constant MAX_REFUND'],
      ['found', 'table offers', 'salary'], ['found', 'table offers'], ['found', 'function PAY_OF'], ['found', 'file refund.ts'], ['not_found'], ['not_found'],
    ])
  }, 60_000)

  it('routes, job steps and tests at the end of the chain, each once by its shortest way, with the starts it uses', async () => {
    const answer = await reach({ starts: [{ file: 'shop/limits.ts', from: 1 }, { file: 'shop/refund.ts', from: 2, to: 4 }, { symbol: 'employees' }], steps: 5 })
    // mayRefund uses the limit, but the change starts from it too: it is no row
    expect(lines(answer).filter(line => line.includes('shop/') || line.includes('jobs/'))).toEqual([
      '1 calls file refund.test.ts shop/refund.test.ts:2',
      '1 calls function postRefund shop/server.ts:4',
      '2 runs step PAYJOB.STEP020 jobs/PAYJOB.jcl:3',
      '2 uses route POST /refunds shop/server.ts:5',
      '3 runs step PAYJOB.STEP010 jobs/PAYJOB.jcl:2',
    ])
    expect(answer.rows.find(row => row.what === 'route')).toMatchObject({ through: 'postRefund', from: [0, 1] })
    expect(answer.rows.find(row => row.test)?.file).toBe('shop/refund.test.ts')
  }, 60_000)

  it('counts the tests that reach each start, near enough to notice that it behaves differently (IMP-2)', async () => {
    const starts = [{ file: 'shop/refund.ts', from: 2, to: 4 }, { file: 'shop/limits.ts', from: 1 }, { file: 'shop/refund.ts', from: 5 }, { file: 'shop/refund.test.ts' }, { symbol: 'employees' }, { symbol: 'nothing_like_it' }]
    const tests = async (testSteps?: number) => (await reach({ starts, steps: 5, ...(testSteps ? { testSteps } : {}) })).starts.map(start => start.tests)
    // through mayRefund, one step further, for the limit; a test is no test of itself
    expect(await tests()).toEqual([1, 1, 0, 0, 0, 0])
    expect(await tests(1)).toEqual([1, 0, 0, 0, 0, 0])
    // the test is a start of its own here, as the evidence of another rule is: it counts in whatever order they are said
    expect((await reach({ starts: [starts[3]!, starts[1]!, starts[0]!], steps: 5 })).starts.map(start => start.tests)).toEqual([0, 1, 1])
  }, 60_000)

  it('names the routes that lead to each start, for who can find the tests that send them a request (#1332)', async () => {
    const starts = [{ file: 'shop/refund.ts', from: 2, to: 4 }, { file: 'shop/limits.ts', from: 1 }, { file: 'shop/refund.ts', from: 5 }, { symbol: 'POST /refunds' }]
    const routes = async (testSteps?: number) => (await reach({ starts, steps: 5, ...(testSteps ? { testSteps } : {}) })).starts.map(start => start.routes)
    const POST = 'POST /refunds'
    expect(await routes()).toEqual([[{ name: POST, steps: 2 }], [{ name: POST, steps: 3 }], [], [{ name: POST, steps: 0 }]])
    expect(await routes(2)).toEqual([[{ name: POST, steps: 2 }], [], [], [{ name: POST, steps: 0 }]])
    // the others are named where one leads to a start: a call of theirs is not one of it
    expect((await reach({ starts: [{ symbol: 'employees' }], steps: 5 })).otherRoutes).toEqual([])
    expect((await reach({ starts: [{ file: 'shop/refund.ts', from: 2 }], steps: 5 })).otherRoutes).toEqual(['GET /refunds/:id/alive'])
  }, 60_000)

  it('a constant that another file imports, and a field of a class: the routines whose lines name it', async () => {
    const limit = await reach({ starts: [{ file: 'shop/limits.ts', from: 1 }], steps: 5 })
    expect(lines(limit)).toEqual([
      '1 uses function mayRefund shop/refund.ts:3',
      '2 calls file refund.test.ts shop/refund.test.ts:2',
      '2 calls function postRefund shop/server.ts:4',
      '3 uses route POST /refunds shop/server.ts:5',
    ])
    expect(limit.rows.map(row => row.through)).toEqual([null, 'mayRefund', 'mayRefund', 'postRefund'])
    const field = await reach({ starts: [{ file: 'old/Limits.java', from: 3 }], steps: 5 })
    expect(field.starts[0]).toMatchObject({ things: [{ name: 'Limits', what: 'class' }], column: { name: 'MAX' } })
    expect(lines(field)).toEqual(['1 uses method Limits.fits old/Limits.java:5', '1 uses method Order.ok old/Order.java:3'])
  }, 60_000)

  it('lines that one member holds are that member, also when another one ends where it begins', async () => {
    const columns = async (from: number, to: number) => (await reach({ starts: [{ file: 'old/Plan.groovy', from, to }] })).starts[0]!
    expect(await columns(5, 6)).toMatchObject({ things: [{ name: 'Plan', what: 'enum' }], column: { name: 'First' } })
    expect(await columns(3, 4)).toMatchObject({ column: { name: 'Both' } })
    expect(lines(await reach({ starts: [{ file: 'old/Plan.groovy', from: 5, to: 7 }] }))).toEqual(['1 uses method Runs.two old/Runs.groovy:4'])
    // lines over both of them start from both
    expect((await columns(4, 6)).thingsTotal).toBe(2)
  }, 60_000)

  it('a name of several things asks which one, and takes the answer', async () => {
    const answer = await reach({ starts: [{ symbol: 'yearly' }, { symbol: 'yearly', match: 'db/payroll_api.pkb:13' }] })
    expect(answer.starts[0]).toMatchObject({ state: 'choose', things: [], matchesTotal: 2, risk: 'unknown', matches: [{ match: 'db/payroll_api.pkb:13', in: 'PAYROLL_API', uses: 1 }, { match: 'reports/report_api.pkb:2', in: 'REPORT_API', uses: 0 }] })
    expect(answer.starts[1]).toMatchObject({ state: 'found', direct: 1, matches: [] })
  }, 60_000)

  it('says the same each time, in whatever order the starts come', async () => {
    const starts: ReachArguments['starts'] = [{ symbol: 'employees' }, { file: 'shop/refund.ts' }, { symbol: 'salary_log' }]
    const [first, again, turned] = [await reach({ starts, steps: 5 }), await reach({ starts, steps: 5 }), await reach({ starts: [...starts].reverse(), steps: 5 })]
    expect(again).toEqual(first)
    const without = (answer: ReachOfChange) => answer.rows.map(({ from: _, ...row }) => row)
    expect(without(turned)).toEqual(without(first))
    expect(turned.starts).toEqual([...first.starts].reverse())
  }, 60_000)

  it('a package from outside: the lines that load it, in every way that people write it, and not another one with the same beginning', async () => {
    const { starts, rows } = await reach({
      starts: [{ imports: ['lodash'] }, { imports: ['yaml'], inside: '.' }, { imports: ['golang.org/x/crypto'] }, { imports: ['tokio'], inside: '::' }, { imports: ['only-tested'] }, { imports: ['nowhere'] }, { imports: ['lodash.merge'] }, { symbol: 'mayRefund' }],
    })
    const places = starts.map(({ state, things, direct, tests }) => [state, things.map(({ file, line }) => `${file}:${line}`).join(' '), direct, tests])
    expect(places).toEqual([
      ['found', 'web/destructured.cjs:2 web/export.ts:1 web/late.ts:2 web/named.ts:3 web/part.js:1', 5, 0],
      ['found', 'tools/load.py:2 tools/parts.py:1', 2, 0],
      ['found', 'cmd/main.go:3', 1, 0],
      ['found', 'cmd/main.rs:1', 1, 0],
      ['found', 'web/named.test.ts:1', 0, 1],
      ['not_found', '', 0, 0],
      ['found', 'web/other.js:1', 1, 0],
      ['found', 'shop/refund.ts:2', 2, 1],
    ])
    // nothing is followed from a package
    expect(rows.flatMap(({ from }) => from).every((index) => index === 7)).toBe(true)
  }, 60_000)

  it('leaves hidden files out, as starts and on the way', async () => {
    const files = JSON.parse((await ask(store, root, [['files', {}]]))[0]!) as string[]
    const hidden = [files.indexOf('shop/refund.ts'), files.indexOf('db/payroll_api.pkb')]
    const answer = await reach({ starts: [{ file: 'shop/refund.ts' }, { file: 'shop/limits.ts', from: 1 }, { symbol: 'employees' }], steps: 5, hidden })
    expect(answer.starts.map(start => start.state)).toEqual(['not_found', 'found', 'found'])
    for (const name of ['refund.ts', 'mayRefund', 'RAISE_SALARY', 'YEARLY', 'postRefund']) expect(JSON.stringify(answer)).not.toContain(name)
  }, 60_000)

  it('a digest of the code itself: the same after a change elsewhere in the file, another after a change of its lines', async () => {
    const print = async () => {
      const { rows } = await reach({ starts: [{ symbol: 'salary_log' }, { symbol: 'employees' }] })
      return Object.fromEntries(rows.map(row => [row.name, row.print]))
    }
    const before = await print()
    const file = join(root, 'db/payroll_api.pkb')
    const text = PAYROLL_SYSTEM['db/payroll_api.pkb']!
    writeFileSync(file, text.replace('RETURN n;', 'RETURN n + 1;'))
    const after = await print()
    writeFileSync(file, text.replace("SET name = 'x'", "SET  name  =  'x'"))
    const spaced = await print()
    writeFileSync(file, text)
    expect(after.PAY_OF).not.toBe(before.PAY_OF)
    expect({ ...after, PAY_OF: before.PAY_OF }).toEqual(before as never)
    expect(spaced).toEqual(before)
  }, 60_000)

  it('answers what is no start, and none, without an error', async () => {
    const odd = { starts: [null, 7, {}, { symbol: '' }, { file: '../../etc/passwd' }, { file: 'shop/refund.ts', from: -1, to: 'x' }] } as unknown as ReachArguments
    expect((await reach(odd)).starts.map(start => start.state)).toEqual(['not_found', 'not_found', 'not_found', 'found'])
    expect(await reach({ starts: [] })).toEqual({ starts: [], rows: [], otherRoutes: [], more: false })
  }, 60_000)
})
