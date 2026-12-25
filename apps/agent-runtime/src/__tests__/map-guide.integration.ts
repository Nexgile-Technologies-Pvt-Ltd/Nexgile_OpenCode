/** docs/agents/map-to-code.md, followed line by line on a real PostgreSQL, with a person at a terminal who approves. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { installStockly, stocklyUrl } from '../../../../infra/dev/fake-business/stockly.ts'
import { atTerminal } from '../../../../infra/dev/terminal.ts'

const REPOSITORY = resolve(import.meta.dir, '../../../..')
/** The blocks of code of each step, by its number. */
const steps = readFileSync(join(REPOSITORY, 'docs/agents/map-to-code.md'), 'utf8').split(/^## \d\. /m)
const blocks = (step: number, language: string): string[] => [...steps[step]!.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].filter(([, name]) => name === language).map(([, , text]) => text!)
const lines = (step: number): string[] => blocks(step, 'sh').flatMap((block) => block.trimEnd().split('\n'))
const line = (step: number, start: string): string => {
  const found = lines(step).filter((one) => one.startsWith(start))
  if (found.length !== 1) throw new Error(`Step ${step} has ${found.length} lines that begin with "${start}"`)
  return found[0]!
}

let database: TestDatabase
let folder: string
let program: string
beforeAll(async () => {
  database = await createTestDatabase({ migrate: false, report: false })
  await installStockly(database.url)
  const root = mkdtempSync(join(tmpdir(), 'map guide '))
  folder = join(root, 'mine')
  mkdirSync(folder)
  const built = Bun.spawnSync(['bun', join(REPOSITORY, 'packages/adk/scripts/build.ts'), join(root, 'bin')])
  if (!built.success) throw new Error(built.stderr.toString())
  program = built.stdout.toString().trim()
}, 60_000)
afterAll(async () => {
  if (folder) rmSync(dirname(folder), { recursive: true, force: true })
  await database?.drop()
})

const env = () => ({ PATH: process.env.PATH!, HOME: folder, STOCKLY_URL: stocklyUrl(database.url, 'reader', true) })
/** One line of the guide in a shell, with the command and the compiler that are here. */
async function shell(text: string): Promise<{ exit: number; said: string }> {
  const ready = text.replace(/^npx tsc /, `node "${join(REPOSITORY, 'node_modules/typescript/bin/tsc')}" `)
  const { stdout, exited } = Bun.spawn(['bash', '-c', `nexgile-agents() { node "$PROGRAM" "$@"; }\n{ ${ready}\n} 2>&1`], { cwd: folder, env: { ...env(), PROGRAM: program }, stdin: 'ignore', stdout: 'pipe' })
  const [said, exit] = await Promise.all([new Response(stdout).text(), exited])
  return { exit, said }
}
const approve = (...ids: string[]) => atTerminal(['node', program, ...line(4, 'nexgile-agents map approve').split(' ').slice(1)], { cwd: folder, env: env(), asks: /as it is:$/, answers: ids })
const compile = () => shell(line(5, 'npx tsc'))
const inFile = (path: string, change: (text: string) => string) => writeFileSync(join(folder, path), change(readFileSync(join(folder, path), 'utf8')))
const STOCK = 'warehouse/ontology/objects/stock-level.yaml'

test.skipIf(process.platform === 'win32')('the guide from a database to typed code does what it says', async () => {
  // 1 and 2
  expect(line(1, 'export STOCKLY_URL=')).toContain('postgres://stockly_reader@')
  const [init, list, draft] = lines(2) as [string, string, string]
  expect((await shell(init)).exit).toBe(0)
  expect(await shell(list)).toEqual({ exit: 0, said: expect.stringMatching(/^public\.stock_levels {2}5 columns, about \d+ rows$[\s\S]*Nothing was written\./m) })
  expect(await shell(draft)).toEqual({ exit: 0, said: expect.stringMatching(/^5 new drafts, [\s\S]*^1 open point, /m) })
  // 3
  const [described] = blocks(3, 'yaml')
  inFile(STOCK, (text) => text.replace(/^ {2}reserved: .*\n/m, () => described!))
  expect(await shell(line(3, 'nexgile-agents check'))).toEqual({ exit: 0, said: expect.stringContaining('no findings') })
  // 4
  expect((await shell(line(4, 'nexgile-agents keygen'))).exit).toBe(0)
  expect(await approve('product', 'stock-level', 'warehouse', 'stock-level-product', 'stock-level-warehouse')).toEqual({ exit: 0, said: expect.stringContaining('\n5 approved.\n') })
  // 5
  const types = line(5, 'nexgile-agents map types')
  expect(await shell(types)).toEqual({ exit: 0, said: expect.stringContaining('\nTypes of 3 entries.\n') })
  const [code] = blocks(5, 'ts')
  writeFileSync(join(folder, 'src/to-order.ts'), code!)
  expect(await compile()).toEqual({ exit: 0, said: '' })
  writeFileSync(join(folder, 'src/to-order.ts'), code!.replaceAll('reserved', 'reservd'))
  expect(await compile()).toEqual({ exit: 2, said: expect.stringContaining("Property 'reservd' does not exist on type 'StockLevel'") })
  writeFileSync(join(folder, 'src/to-order.ts'), code!)
  // and the program is right, on the rows of the database
  writeFileSync(join(folder, 'src/run.ts'), `import { SQL } from 'bun'
import { toOrder } from './to-order.ts'
const database = new SQL(process.env.STOCKLY_URL!, { max: 1 })
const [products, levels] = [await database\`select * from products\`, await database\`select * from stock_levels\`]
const right = await database\`select sku from products p where active and (select coalesce(sum(quantity - reserved), 0) from stock_levels where sku = p.sku) < 400\`
console.log(JSON.stringify([toOrder(products, levels).map((line) => line.split('  ')[0]).sort(), right.map(({ sku }) => sku).sort()]))
await database.close()
`)
  const ran = await shell('bun src/run.ts')
  expect(ran.exit).toBe(0)
  const [given, right] = JSON.parse(ran.said) as [string[], string[]]
  expect(right.length).toBeGreaterThan(0)
  expect(given).toEqual(right)
  // 6
  const owner = new SQL(stocklyUrl(database.url, 'owner', true), { max: 1 })
  try {
    await owner.unsafe(/ -c '([^']+)'$/.exec(line(6, 'psql '))![1]!)
  } finally {
    await owner.close()
  }
  const [difference, error] = blocks(6, '')
  expect(await shell(line(6, 'nexgile-agents map draft'))).toEqual({ exit: 0, said: expect.stringContaining(difference!) })
  inFile(STOCK, (text) => text.replace('  reserved: ', '  held: '))
  expect(line(6, 'nexgile-agents map types')).toBe(types)
  expect((await shell(types)).said).toContain('- StockLevel: object/stock-level was changed after somebody approved it.')
  expect(await compile()).toEqual({ exit: 2, said: expect.stringContaining("has no exported member 'StockLevel'") })
  expect((await approve('stock-level')).said).toContain('  Changed since person:mia@acme.test approved it on ')
  expect((await shell(types)).exit).toBe(0)
  expect(await compile()).toEqual({ exit: 2, said: error! })
  // 7
  const before = readFileSync(join(folder, 'src/business-map.ts'), 'utf8')
  expect(lines(7).at(-1)).toBe('git diff --exit-code')
  for (const one of lines(7).slice(0, -1)) expect((await shell(one)).exit).toBe(0)
  expect(readFileSync(join(folder, 'src/business-map.ts'), 'utf8')).toBe(before)
}, 60_000)
