import { afterEach, beforeEach, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SANDBOX_REQUIRED_ENV } from '../../sandbox/settings.ts'
import { createSecretMask } from '../secret-output.ts'
import { withBothEnds } from './long-output.ts'

const before = process.env[SANDBOX_REQUIRED_ENV]
let sessionPath: string
beforeEach(() => {
  process.env[SANDBOX_REQUIRED_ENV] = '1'
  sessionPath = mkdtempSync(join(tmpdir(), 'long-output-'))
})
afterEach(() => {
  if (before === undefined) delete process.env[SANDBOX_REQUIRED_ENV]
  else process.env[SANDBOX_REQUIRED_ENV] = before
  rmSync(sessionPath, { recursive: true, force: true })
})

const line = 'one line of a very long log\n'
const log = (characters: number, end: string) => `it begins\n${line.repeat(Math.ceil(characters / line.length))}${end}\n`
const of = async (response: object, mask: ReturnType<typeof createSecretMask> | null = null) => (await withBothEnds(response, { mask, sessionPath })) as { stdout: string; persistedOutputPath?: string; interrupted?: boolean }

it('shows the beginning and the end of a long output, and a file that a command sees too', async () => {
  const stdout = log(100_000, '3 tests failed')
  const shown = await of({ stdout, stderr: '', interrupted: false })
  expect(shown.stdout.length).toBeLessThan(25_000)
  expect(shown.stdout).toStartWith('it begins\n')
  expect(shown.stdout).toEndWith('3 tests failed')
  expect(shown.interrupted).toBe(false)
  const file = /Full output saved to: (\S+\/long_responses\/[\w.:-]+)/.exec(shown.stdout)![1]!
  expect(file).toStartWith(sessionPath)
  expect(readFileSync(file, 'utf8')).toBe(stdout)
  for (const shownLine of shown.stdout.split('\n')) expect(['it begins', line.trim(), '', '3 tests failed', shownLine.startsWith('[This is') ? shownLine : '']).toContain(shownLine)
})

it('reads the end of one that the program did not read whole in its file, and hides the values there as well', async () => {
  const value = `made-up-${'x9'.repeat(40)}`
  const kept = join(sessionPath, 'kept.txt')
  writeFileSync(kept, log(900_000, `the key is ${value}\nexit 0`))
  const shown = await of({ stdout: log(150_000, ''), persistedOutputPath: kept, persistedOutputSize: statSync(kept).size }, createSecretMask([['KEY', value]] as never))
  expect(shown.stdout).toEndWith('exit 0')
  expect(shown.stdout).toContain('879 KB')
  expect(shown.stdout).not.toContain(value)
  expect(shown.stdout).toContain('[secret KEY]')
  expect(shown.stdout).toContain(`${kept}: look in it with Read`)
  // the program would show its own first 2 KB in place of these words
  expect(shown).not.toHaveProperty('persistedOutputPath')
  expect(existsSync(join(sessionPath, 'long_responses'))).toBe(false)
})

it('says so where the program did not keep the end, and takes no middle for it', async () => {
  const kept = join(sessionPath, 'kept.txt')
  writeFileSync(kept, log(200_000, 'the middle'))
  const shown = await of({ stdout: log(150_000, ''), persistedOutputPath: kept, persistedOutputSize: 100_000_000 })
  expect(shown.stdout).toStartWith('it begins\n')
  expect(shown.stdout).not.toContain('the middle')
  expect(shown.stdout).toEndWith('its end was not. To see the end, run the command again with `2>&1 | tail -n 200`.]')
  expect(shown).not.toHaveProperty('persistedOutputPath')
})

it('leaves a short output, one line without an end, other results and everything on a computer as they are', async () => {
  const short = { stdout: log(29_000, 'ok') }
  expect(await withBothEnds(short, { mask: null, sessionPath })).toBe(short)
  const gone = { stdout: 'x', persistedOutputPath: join(sessionPath, 'not-there') }
  expect(await withBothEnds(gone, { mask: null, sessionPath })).toBe(gone)
  for (const other of ['text', null, [{ type: 'text' }], { backgroundTaskId: 'b1' }]) expect(await withBothEnds(other, { mask: null, sessionPath })).toBe(other as never)
  const one = await of({ stdout: 'y'.repeat(90_000) })
  expect(one.stdout.length).toBeGreaterThan(20_000)
  expect(one.stdout.length).toBeLessThan(21_000)
  delete process.env[SANDBOX_REQUIRED_ENV]
  const long = { stdout: log(100_000, 'ok') }
  expect(await withBothEnds(long, { mask: null, sessionPath })).toBe(long)
})
