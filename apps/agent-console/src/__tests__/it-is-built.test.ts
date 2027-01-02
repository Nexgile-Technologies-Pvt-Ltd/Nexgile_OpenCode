/**
 * The Console can be built. Its build refuses a start that is too large (scripts/size-budget.ts), and each of two changes that came on the same day may fit alone and not
 * with the other one. Then nobody can build the Console on `main`, and no browser test runs: so this stands among the guards (scripts/run-guard-tests.ts).
 */
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'bun:test'

test('the Console is built, and the start with its largest page fits into its budget', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-console-'))
  try {
    const build = Bun.spawn([process.execPath, '--bun', 'vite', 'build', '--outDir', folder, '--emptyOutDir'], { cwd: resolve(import.meta.dirname, '../..'), env: { ...process.env, NODE_ENV: 'production' }, stdout: 'pipe', stderr: 'pipe' })
    const said = (await Promise.all([new Response(build.stdout).text(), new Response(build.stderr).text()])).join('\n')
    // what a person has to read of a hundred lines
    expect({ code: await build.exited, why: said.split('\n').filter((line) => /error/i.test(line) && !line.trimStart().startsWith('at ')) }).toEqual({ code: 0, why: [] })
    expect(said).toMatch(/A start \(.+\) needs [\d.]+ KB of \d+ KB/)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}, 180_000)
