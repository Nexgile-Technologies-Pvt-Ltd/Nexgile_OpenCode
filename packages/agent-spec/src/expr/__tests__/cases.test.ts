import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import list from './cases.json'
import { differences, outcomesOf } from './run-cases.ts'
import type { CaseList } from './run-cases.ts'

const cases = list as unknown as CaseList
const here = import.meta.dir
let folder = ''

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'expr-cases-'))
  const entry = join(folder, 'entry.ts')
  writeFileSync(entry, `import { differences } from ${JSON.stringify(join(here, 'run-cases.ts'))}\nglobalThis.runCases = differences\n`)
  const built = await Bun.build({ entrypoints: [entry], target: 'browser', format: 'iife', minify: true })
  expect(built.success).toBe(true)
  writeFileSync(join(folder, 'cases.js'), await built.outputs[0]!.text())
})

afterAll(() => rmSync(folder, { recursive: true, force: true }))

async function node(...args: string[]) {
  const process = Bun.spawn(['node', ...args], { stdout: 'pipe', stderr: 'pipe' })
  const [out, error, code] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited])
  return { out, error, code }
}

describe('the shared list of cases', () => {
  test('has at least 200 different expressions, and uses every function', () => {
    expect(new Set(cases.cases.map((one) => one.id)).size).toBe(cases.cases.length)
    expect(new Set(cases.cases.map((one) => one.text)).size).toBeGreaterThanOrEqual(200)
    const text = cases.cases.map((one) => one.text).join('\n')
    for (const name of ['contains', 'starts_with', 'ends_with', 'matches', 'lower', 'trim', 'len', 'number', 'decimal', 'round', 'min', 'max', 'days_between', 'today', 'one_of', 'is_missing']) {
      expect(text).toContain(`${name}(`)
    }
  })

  test('gives the same in Bun', () => {
    expect(differences(cases)).toEqual([])
  })

  test('gives the same on a second run, and does not change the values', () => {
    const before = JSON.stringify(cases)
    expect(outcomesOf(cases)).toEqual(outcomesOf(cases))
    expect(JSON.stringify(cases)).toBe(before)
  })

  test('gives the same in Node.js', async () => {
    const script = join(folder, 'node.cjs')
    writeFileSync(script, `require('./cases.js')\nconst list = JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8'))\nconsole.log(JSON.stringify(runCases(list)))\n`)
    const { out, error, code } = await node(script, join(here, 'cases.json'))
    expect({ code, error }).toEqual({ code: 0, error: '' })
    expect(JSON.parse(out)).toEqual([])
  }, 30_000)

  test('gives the same in a page of Chromium', async () => {
    const { out, error, code } = await node(join(here, 'in-chromium.mjs'), join(folder, 'cases.js'), join(here, 'cases.json'))
    if (code === 3) return console.warn('cases.test.ts: no Chromium is installed, so the cases did not run in a page.')
    expect({ code, error }).toEqual({ code: 0, error: '' })
    const found = JSON.parse(out)
    expect(found.agent).toContain('Chrome')
    expect(found.differences).toEqual([])
  }, 60_000)
})
