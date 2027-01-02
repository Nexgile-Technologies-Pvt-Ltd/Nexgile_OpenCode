/**
 * #1281: a repository with a minified library in it never got its graph. The engine reads such a file as a script: one
 * line of a few hundred thousand characters, over which it runs its patterns again for every `this.field.method()`.
 * A build names these files to the engine as left out, and the rest is built as before.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ask, build, hasNode } from './helpers.ts'

const { asPattern, hasLineOver, writtenByTools, LONGEST_LINE } = createRequire(import.meta.url)('../../host/written-by-tools.cjs') as {
  asPattern: (rel: string) => string
  hasLineOver: (file: string, limit: number) => boolean
  writtenByTools: (root: string, skip?: string[]) => string[]
  LONGEST_LINE: number
}

/** A library as a bundler writes it: one class on one line, whose methods call methods of its fields `calls` times. */
function minified(calls: number): string {
  const methods = Array.from({ length: calls }, (_, i) => `m${i}(){return this.updater.enqueue(this.state${i % 7},${i})}`).join('')
  return `/*! chart 6.7.0 */\nclass v{constructor(t){this.updater=t;this.state0=0}${methods}}export{v as Chart};\n`
}

/** A name that a pattern would read as one. Windows has none with a star in it. */
const ODD = process.platform === 'win32' ? 'public/assets/libs/[odd] name.js' : 'public/assets/libs/[odd] name*.js'
const FILES: Record<string, string> = {
  'src/tax.ts': 'export function taxRate(country: string): number {\n  return country === "NL" ? 21 : 19\n}\n',
  'src/invoice.ts': 'import { taxRate } from "./tax"\n\nexport function invoiceTotal(net: number, country: string): number {\n  return net + (net * taxRate(country)) / 100\n}\n',
  'public/assets/libs/chart.v6.min.js': minified(4000),
  'public/assets/libs/sheets.core.min.0.19.3.js': minified(10),
  'public/assets/libs/diagram.esm.min/chunk-AB12CD34.mjs': 'export const a=1;\n',
  // no name says it: only its line does
  'public/assets/libs/query.4.5.1.js': minified(1500),
  [ODD]: minified(1500),
  'src/long-comment.ts': `// ${'a reason of a person '.repeat(400)}\nexport const kept = 1\n`,
  'docs/data.json': `{"rows":[${'1,'.repeat(20000)}1]}\n`,
}

let dir: string
let root: string
let store: string

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'written-by-tools-'))
  root = join(dir, 'portal')
  store = join(dir, 'store')
  for (const [rel, content] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    writeFileSync(join(root, rel), content)
  }
  spawnSync('git', ['init', '-q'], { cwd: root })
  spawnSync('git', ['add', '.'], { cwd: root })
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('files that a tool wrote for the browser', () => {
  it('are found by a name that says minified, of the file or of its folder, and by a line that no person wrote', () => {
    expect(FILES['public/assets/libs/query.4.5.1.js']!.length).toBeGreaterThan(LONGEST_LINE)
    expect(writtenByTools(root)).toEqual([
      ODD,
      'public/assets/libs/chart.v6.min.js',
      'public/assets/libs/diagram.esm.min/chunk-AB12CD34.mjs',
      'public/assets/libs/query.4.5.1.js',
      'public/assets/libs/sheets.core.min.0.19.3.js',
    ])
    expect(writtenByTools(root, ['public'])).toEqual([])
  })

  it('a long line is told across the pieces a file is read in, and a file of short lines is none', () => {
    const file = join(dir, 'lines.js')
    writeFileSync(file, `${'x'.repeat(70_000)}\n${'y'.repeat(100)}\n`)
    expect(hasLineOver(file, 65_536)).toBe(true)
    expect(hasLineOver(file, 70_000)).toBe(false)
    writeFileSync(file, `${`${'x'.repeat(999)}\n`.repeat(200)}`)
    expect(hasLineOver(file, 1000)).toBe(false)
    expect(hasLineOver(join(dir, 'none.js'), 10)).toBe(false)
  })

  it('names a path to the engine so that it means this file and no other', () => {
    expect(asPattern('public/assets/libs/[odd] name*.js')).toBe('/public/assets/libs/\\[odd\\] name\\*.js')
    expect(asPattern('a/b.min.js')).toBe('/a/b.min.js')
  })

  it.skipIf(!hasNode)('are left out of the graph, which is built in seconds and answers about the code of people', async () => {
    const started = Date.now()
    const { last } = build({ root, store })
    // the two files of people and the one with a long comment; without the repair this build does not end in a minute
    expect(last).toMatchObject({ type: 'done', mode: 'full', changed: true, manifest: { files: 3 } })
    expect(Date.now() - started).toBeLessThan(45_000)
    const [callers, library] = await ask(store, root, [
      ['nxgraph_callers', { symbol: 'taxRate' }],
      ['nxgraph_explore', { query: 'Chart enqueue updater' }],
    ])
    expect(callers).toContain('invoiceTotal')
    expect(library).not.toContain('chart.v6.min.js')
  }, 90_000)
})
