/**
 * A package that another one of the repository brings in by its name: who uses it is in the graph, also when its
 * manifest names a built file below two build folders and no setting of the package says where the source is.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ENGINE } from '../index.ts'
import { ask, build, hasNode, host } from './helpers.ts'

const { sourcesOf } = createRequire(import.meta.url)(join(dirname(host), 'packages.cjs')) as { sourcesOf(published: string): string[] }

describe('where the source of a published file may be', () => {
  it('leaves the build folders out, the kind of module too', () => {
    expect(sourcesOf('./build/dist/common/index.js')).toEqual(['src/dist/common/index', 'dist/common/index', 'src/common/index', 'common/index', 'src/index', 'index'])
    expect(sourcesOf('dist/esm/prices/list.d.mts')).toEqual(['src/esm/prices/list', 'esm/prices/list', 'src/prices/list', 'prices/list'])
    expect(sourcesOf('dist/src/index.js')).toEqual(['src/index'])
  })
  it('looks nowhere for what is no built file, and never leaves the package', () => {
    expect(['./src/index.ts', 'index', 'common/index.js', '../dist/index.js', 'dist'].flatMap(sourcesOf)).toEqual([])
  })
  it('keeps a folder of the source that is called like a kind of module', () => {
    expect(sourcesOf('dist/web/types/price.js')).toEqual(['src/web/types/price', 'web/types/price'])
  })
})

/** Two packages have a `total`, so the name alone tells nothing. */
const FILES: Record<string, string> = {
  'package.json': '{ "name": "shop", "private": true, "workspaces": ["packages/*"] }',
  'packages/money/package.json': '{ "name": "@shop/money", "main": "./build/dist/common/index.js", "exports": { ".": "./build/dist/common/index.js", "./rates": "./build/dist/esm/rates/index.js" } }',
  'packages/money/tsconfig.json': '{ "files": [], "references": [{ "path": "./tsconfig-common.json" }] }',
  'packages/money/src/index.ts': "export * from './sum'\n",
  'packages/money/src/sum.ts': 'export function total(prices: number[]): number {\n  return prices.reduce((sum, price) => sum + price, 0)\n}\n',
  'packages/money/src/rates/index.ts': 'export function rateOf(country: string): number {\n  return country === "NL" ? 21 : 19\n}\n',
  'packages/stock/package.json': '{ "name": "@shop/stock", "main": "./src/index.ts" }',
  'packages/stock/src/index.ts': 'export function total(crates: number[]): number {\n  return crates.length\n}\nexport function rateOf(crate: number): number {\n  return crate\n}\n',
  'packages/till/package.json': '{ "name": "@shop/till" }',
  'packages/till/src/receipt.ts': "import { total } from '@shop/money'\nimport { rateOf } from '@shop/money/rates'\n\nexport function receipt(prices: number[], country: string): number {\n  return total(prices) * (1 + rateOf(country) / 100)\n}\n",
  'packages/till/src/crates.ts': "import { total } from '@shop/stock'\n\nexport function cratesLeft(crates: number[]): number {\n  return total(crates)\n}\n",
}

describe.skipIf(!hasNode)('who uses a package of the same repository', () => {
  let dir: string
  let root: string

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-packages-')))
    root = join(dir, 'shop')
    for (const [file, text] of Object.entries(FILES)) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), text)
    }
    spawnSync('git', ['init', '-q'], { cwd: root })
    spawnSync('git', ['add', '.'], { cwd: root })
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('is in the graph', async () => {
    const store = join(dir, 'store')
    expect(build({ root, store }).last).toMatchObject({ type: 'done' })
    const [totals, rates, used] = await ask(store, root, [
      ['nxgraph_callers', { symbol: 'total', file: 'packages/money/src/sum.ts' }],
      ['nxgraph_callers', { symbol: 'rateOf', file: 'packages/money/src/rates/index.ts' }],
      ['nxgraph_callees', { symbol: 'receipt' }],
    ])
    expect(totals).toContain('receipt (function) - packages/till/src/receipt.ts:4')
    expect(totals).not.toContain('cratesLeft')
    expect(rates).toContain('receipt (function) - packages/till/src/receipt.ts:4')
    expect(used).toContain('packages/money/src/sum.ts:1')
    expect(used).toContain('packages/money/src/rates/index.ts:1')
    expect(used).not.toContain('packages/stock')
  }, 60_000)

  // The engine gives the links of a large repository (from 150,000 on) to worker threads, and each of them loads it again
  it('is looked for by the engine\'s worker threads too', () => {
    const engine = join(dir, 'engine', 'dist', 'resolution')
    mkdirSync(engine, { recursive: true })
    writeFileSync(join(engine, 'workspace-packages.js'), "exports.workspaceEntryCandidates = () => ['own']\nexports.packageEntryPaths = fields => [fields.main]\n")
    writeFileSync(join(engine, 'python-image-modules.js'), 'exports.pythonImageModule = () => null\nexports.clearPythonImageMemos = () => {}\n')
    writeFileSync(join(engine, 'resolver-worker.js'), `const packages = require('./workspace-packages.js')
const workspaces = { byName: new Map([['@shop/money', 'packages/money']]), manifestByName: new Map([['@shop/money', { fields: { main: 'dist/esm/index.js' } }]]) }
require('node:worker_threads').parentPort.postMessage(packages.workspaceEntryCandidates('@shop/money', workspaces))
`)
    const run = spawnSync('node', ['-e', `
      const engine = ${JSON.stringify(join(dir, 'engine'))}
      require(${JSON.stringify(join(dirname(host), 'packages.cjs'))}).findPackageSources(engine)
      new (require('node:worker_threads').Worker)(require('node:path').join(engine, 'dist', 'resolution', 'resolver-worker.js')).on('message', places => console.log(JSON.stringify(places)))
    `], { encoding: 'utf8' })
    expect(JSON.parse(run.stdout)).toEqual(['own', 'packages/money/src/esm/index', 'packages/money/esm/index', 'packages/money/src/index', 'packages/money/index'])
    expect(existsSync(join(import.meta.dir, '..', '..', '..', '..', 'node_modules', ENGINE.package, 'dist', 'resolution', 'resolver-worker.js'))).toBe(true)
  })
})
