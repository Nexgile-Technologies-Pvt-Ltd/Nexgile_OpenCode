/** The parts of the unit tests on GitHub (scripts/ci/unit-part.ts): every file is in one part, and the isolated ones run once. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commandsOf, readPart } from '../ci/unit-part'

describe('readPart', () => {
  test('a part of a whole', () => {
    expect(readPart('1/6')).toEqual({ part: 1, parts: 6 })
    expect(readPart('12/12')).toEqual({ part: 12, parts: 12 })
  })

  test('anything else is refused, so a job never runs nothing or everything by mistake', () => {
    for (const text of [undefined, '', '1', '0/6', '7/6', '6', '/6', '1/', '1/0', '-1/6', '1/6/2', '01/6', '1 / 6', '${{ matrix.part }}/6']) expect({ text, is: readPart(text) }).toEqual({ text, is: null })
  })
})

test('the isolated files run in the first part alone, after its other files', () => {
  expect(commandsOf({ part: 1, parts: 6 })).toEqual([['test', '--parallel', '--shard=1/6'], ['scripts/run-isolated-tests.ts']])
  expect(commandsOf({ part: 6, parts: 6 })).toEqual([['test', '--parallel', '--shard=6/6']])
})

describe('Bun itself', () => {
  let folder: string
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'unit-part-'))
    for (let at = 1; at <= 7; at++) {
      // the fifth is red, and each file sees whether another one was there before it
      writeFileSync(join(folder, `f${at}.test.ts`), `import { expect, test } from 'bun:test'
const seen = globalThis as { other?: true }
test('f${at}', () => { expect(seen.other).toBeUndefined(); seen.other = true; expect(${at}).not.toBe(5) })
`)
    }
  })
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  test('each file is in one part, has globals of its own, and a red one makes its part red', () => {
    const files: string[] = []
    const red: number[] = []
    for (const part of [1, 2, 3]) {
      const args = commandsOf({ part, parts: 3 })[0]!
      // without the variables that make Bun name red tests only
      const { CLAUDECODE: _, AGENT: __, REPL_ID: ___, ...env } = process.env
      const run = Bun.spawnSync([process.execPath, ...args], { cwd: folder, env, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
      const output = run.stdout.toString() + run.stderr.toString()
      files.push(...Array.from(output.matchAll(/^\((?:pass|fail)\) (f\d)/gm), found => found[1]!))
      if (run.exitCode !== 0) red.push(part)
    }
    expect(files.sort()).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'])
    expect(red).toEqual([2])
  }, 30_000)
})
