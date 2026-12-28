/** The check in a page of a browser, where Studio uses it: the same answers, and soon enough for somebody who is typing. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readPackage, wordsOf } from '../../files/index.ts'
import { walkSteps } from '../../schema/index.ts'
import { EXAMPLES, filesWith } from '../examples/index.ts'
import { checkPackage } from '../index.ts'
import { good } from './helpers.ts'
import type { PageResult } from './in-page.ts'
import { largePackage } from './large.ts'

const MOST_MS = 500
const middle = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!

test('the large package has 200 steps and no finding, and is checked in under 500 ms', () => {
  const files = largePackage()
  let steps = 0
  walkSteps(readPackage(files).package.model.workflows.large!, () => steps++)
  expect(steps).toBe(200)
  const ms = Array.from({ length: 5 }, () => {
    const started = performance.now()
    expect(checkPackage(files, { cedar }).findings).toEqual([])
    return performance.now() - started
  })
  expect(middle(ms)).toBeLessThan(MOST_MS)
})

test('in Chromium: every example has the same finding, and 200 steps take less than 500 ms', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'check-in-page-'))
  try {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'in-page.ts')], target: 'browser', format: 'iife', minify: true, define: { 'import.meta.url': '""' } })
    expect(built.success).toBe(true)
    const engine = readFileSync(Bun.resolveSync('@cedar-policy/cedar-wasm/web/cedar_wasm_bg.wasm', import.meta.dir)).toBase64()
    writeFileSync(join(folder, 'page.js'), `globalThis.CEDAR = '${engine}';\n${await built.outputs[0]!.text()}`)
    // the file that is too large would only make the list of this test large
    const examples = EXAMPLES.filter(({ code }) => code !== 'too_large')
    const packages = [largePackage(), ...examples.map((example) => filesWith(good(example.base), example, example.changes))]
    writeFileSync(join(folder, 'packages.json'), JSON.stringify(packages.map((files) => Object.fromEntries([...files].map(([path, bytes]) => [path, wordsOf(bytes)])))))
    const child = Bun.spawn(['node', join(import.meta.dir, '../../expr/__tests__/in-chromium.mjs'), join(folder, 'page.js'), join(folder, 'packages.json')], { stdout: 'pipe', stderr: 'pipe' })
    const [out, error, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    if (code === 3) return console.warn('browser.test.ts: no Chromium is installed, so the check did not run in a page.')
    expect({ code, error }).toEqual({ code: 0, error: '' })
    const { differences: results, agent } = JSON.parse(out) as { differences: PageResult[]; agent: string }
    expect(agent).toContain('Chrome')
    const [large, ...others] = results
    expect(large!.findings).toEqual([])
    console.log(`200 steps in Chromium: ${large!.ms.map((ms) => ms.toFixed(0)).join(', ')} ms`)
    expect(middle(large!.ms)).toBeLessThan(MOST_MS)
    expect(others.map(({ findings }) => findings)).toEqual(packages.slice(1).map((files) => checkPackage(files, { cedar }).findings))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}, 60_000)
