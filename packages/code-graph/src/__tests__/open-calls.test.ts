/**
 * Calls on something whose type the code does not say (`../host/open-calls.cjs`), from a graph that the packed engine built:
 * the engine has no link for them, and an answer that left them out would say that nothing uses what they call.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { UsesOfThing } from '../index.ts'
import { ask, build, hasNode } from './helpers.ts'

const TARIFFS: Record<string, string> = {
  'billing/tariffs.py': 'class Tariffs:\n    def __init__(self, store):\n        self._store = store\n\n    def tariff_of(self, line):\n        plan = self._store.read_plan(line)\n        return plan.name\n\n    def unused_one(self):\n        return len(self._store)\n',
  'billing/store.py': 'class PlanStore:\n    def read_plan(self, line):\n        return line\n',
  'billing/invoice.py': 'import json\n\nclass Invoice:\n    def __init__(self, tariffs):\n        self._tariffs = tariffs\n\n    def total(self, line):\n        json.dumps(line)\n        return self._tariffs.tariff_of(line)\n\n    def print_it(self, line):\n        first = self._tariffs.tariff_of(line)\n        return self._tariffs.tariff_of(first)\n',
  'web/page.py': 'def show(request):\n    return request.book.tariff_of(request.line)\n',
  'web/coder.py': 'class Coder:\n    def dumps(self, value):\n        return value\n',
  'tests/test_tariffs.py': 'from billing.tariffs import Tariffs\n\ndef test_tariff(given):\n    assert given.book.tariff_of("1")\n    assert Tariffs(None).tariff_of("1")\n',
  // The same name in a language that Python does not call
  'app/line.ts': 'export function show(line: { tariff_of(): string }) {\n  return line.tariff_of()\n}\n',
  // A name that says little: 60 calls of it, and 25 things that have it
  'common/calls.py': Array.from({ length: 60 }, (_, at) => `def call_${at}(shelf):\n    return shelf.book.fetch(${at})\n`).join('\n'),
  ...Object.fromEntries(Array.from({ length: 25 }, (_, at) => [`common/kind${at}.py`, `class Kind${at}:\n    def fetch(self, line):\n        return line\n`])),
  ...Object.fromEntries(Array.from({ length: 12 }, (_, at) => [`many/part${String(at).padStart(2, '0')}.py`, `def part_${at}(shelf):\n    return shelf.book.read_plan(${at})\n`])),
}

describe.skipIf(!hasNode)('calls without a link', () => {
  let dir: string
  let root: string
  let store: string

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-open-calls-')))
    root = join(dir, 'project')
    store = join(dir, 'store')
    for (const [path, text] of Object.entries(TARIFFS)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    expect(build({ root, store }).last.type).toBe('done')
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('the callers and the impact of a method name them, the nearest first and tests last', async () => {
    const [callers, impact] = await ask(store, root, [['nxgraph_callers', { symbol: 'tariff_of' }], ['nxgraph_impact', { symbol: 'tariff_of' }]])
    for (const answer of [callers!, impact!]) {
      const listed = answer.slice(answer.indexOf('more calls that may be of tariff_of'))
      expect(listed.split('\n').filter(line => line.startsWith('- '))).toEqual([
        '- total (method) - billing/invoice.py:9 — `self._tariffs.tariff_of`',
        '- print_it (method) - billing/invoice.py:12 — `self._tariffs.tariff_of`',
        '- print_it (method) - billing/invoice.py:13 — `self._tariffs.tariff_of`',
        '- show (function) - web/page.py:2 — `….tariff_of`',
        '- test_tariff (function) - tests/test_tariffs.py:4 — `….tariff_of`',
      ])
    }
    expect(callers).not.toContain('do not count them')
    expect(impact).toContain('the risk and the numbers above do not count them')
  }, 60_000)

  it('a name with many of them has the nearest, with how many there are', async () => {
    const [callers] = await ask(store, root, [['nxgraph_callers', { symbol: 'read_plan' }]])
    expect(callers).toContain('13 more calls that may be of read_plan')
    expect(callers).toContain('billing/tariffs.py:6')
    expect(callers).toContain('> The 10 nearest of 13. Search the code for `read_plan(` for the others.')
  }, 60_000)

  it('a common name has three of them and the advice to search, and is no callee', async () => {
    const [callers, callees] = await ask(store, root, [['nxgraph_callers', { symbol: 'fetch', file: 'common/kind3.py' }], ['nxgraph_callees', { symbol: 'call_7' }]])
    expect(callers).toContain('60 more calls that may be of fetch')
    expect(callers).toContain('most of these calls may be of something else')
    expect(callers).toContain('> The 3 nearest of 60.')
    expect(callees).not.toContain('without a link')
  }, 60_000)

  it('the callees name what a call may be of, and not what a library or the language has', async () => {
    const [tariff, total, none] = await ask(store, root, [['nxgraph_callees', { symbol: 'tariff_of' }], ['nxgraph_callees', { symbol: 'total' }], ['nxgraph_callees', { symbol: 'unused_one' }]])
    expect(tariff).toContain('- `self._store.read_plan` - billing/tariffs.py:6 — may be billing/store.py:2')
    expect(total).toContain('- `self._tariffs.tariff_of` - billing/invoice.py:9 — may be billing/tariffs.py:5')
    // `json` is imported from outside, though a class here has a method `dumps`
    expect(total).not.toContain('dumps')
    expect(none).not.toContain('without a link')
  }, 60_000)

  it('nothing is said of a name that nobody calls so', async () => {
    const answers = await ask(store, root, [['nxgraph_callers', { symbol: 'unused_one' }], ['nxgraph_impact', { symbol: 'unused_one' }]])
    for (const answer of answers) expect(answer).not.toContain('may be of')
  }, 60_000)

  it('the uses for people have them apart, each piece of code once, without what a hidden file has', async () => {
    const files = JSON.parse((await ask(store, root, [['files', {}]]))[0]!) as string[]
    const [uses, narrow] = (await ask(store, root, [
      ['uses', { symbol: 'tariff_of' }],
      ['uses', { symbol: 'tariff_of', hidden: [files.indexOf('web/page.py')] }],
    ])).map(text => JSON.parse(text) as UsesOfThing)
    // The test has a link too, so it is a use
    expect(uses!.rows.map(row => `${row.file}:${row.line}`)).toEqual(['tests/test_tariffs.py:5'])
    expect(uses!.maybe.map(row => `${row.in ?? ''}.${row.name} ${row.what} ${row.how} ${row.file}:${row.line}`)).toEqual([
      'Invoice.total method calls billing/invoice.py:9',
      'Invoice.print_it method calls billing/invoice.py:12',
      '.show function calls web/page.py:2',
    ])
    expect(narrow!.maybe.map(row => row.name)).toEqual(['total', 'print_it'])
  }, 60_000)
})
