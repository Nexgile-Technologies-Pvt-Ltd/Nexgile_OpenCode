/**
 * A test that waits while another worker times something alone does not lose its own time by it (`machineShare` in
 * support/fixtures.ts), nor does a timing that waits for a long test beside it (`alone`). Played with two workers of Playwright and without a browser: machine-share/.
 */
import { expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface Suite {
  suites?: Suite[]
  specs?: Array<{ title: string; tests: Array<{ results: Array<{ status: string }> }> }>
}
const specsOf = (suite: Suite): NonNullable<Suite['specs']> => [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(specsOf)]

it.skipIf(!Bun.which('node'))('a test waits for a timing longer than its own time and passes, and the other way round; without a wait its time is as short as before', async () => {
  const results = mkdtempSync(join(tmpdir(), 'machine-share-'))
  const id = `unit-${randomUUID()}`
  try {
    const cli = createRequire(import.meta.url).resolve('@playwright/test/cli')
    const child = spawn('node', [cli, 'test', '--config', join(import.meta.dir, 'machine-share/playwright.config.ts')], {
      env: { ...process.env, NEXGILE_E2E_RUN_ID: id, MACHINE_SHARE_RESULTS: results },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let out = ''
    child.stdout.on('data', (chunk) => (out += String(chunk)))
    await new Promise((resolve) => child.on('close', resolve))
    const status = Object.fromEntries((JSON.parse(out) as Suite).suites!.flatMap(specsOf).map((s) => [s.title, s.tests[0]!.results.map((r) => r.status)]))
    expect(status).toEqual({
      'a timing of seven seconds': ['passed'],
      'a timing that waits longer than its own time': ['passed'],
      'runs until the timing asks for the machine': ['passed'],
      'waits for the timing, and has its own time after it': ['passed'],
      'has no more than its own time': ['timedOut'],
      'runs on for six seconds beside a timing that waits for it': ['passed'],
    })
  } finally {
    rmSync(results, { recursive: true, force: true })
    rmSync(join(tmpdir(), `nexgile-web-e2e-${id}`), { recursive: true, force: true })
  }
}, 180_000)
