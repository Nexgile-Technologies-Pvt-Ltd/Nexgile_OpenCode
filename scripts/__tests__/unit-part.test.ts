/** The parts of the unit tests on GitHub (scripts/ci/unit-part.ts): every file is in one part, and the isolated ones run once. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MOST_AGAIN, readPart, type Run, runPart } from '../ci/unit-part'

describe('readPart', () => {
  test('a part of a whole', () => {
    expect(readPart('1/6')).toEqual({ part: 1, parts: 6 })
    expect(readPart('12/12')).toEqual({ part: 12, parts: 12 })
  })

  test('anything else is refused, so a job never runs nothing or everything by mistake', () => {
    for (const text of [undefined, '', '1', '0/6', '7/6', '6', '/6', '1/', '1/0', '-1/6', '1/6/2', '01/6', '1 / 6', '${{ matrix.part }}/6']) expect({ text, is: readPart(text) }).toEqual({ text, is: null })
  })
})

describe('runPart', () => {
  const END = 'Ran 9 tests across 4 files. [1.00s]'
  /** What Bun says to each command: `answers` by its words, and 0 for every other one. */
  const bun = (answers: Record<string, { code: number; output: string }>) => {
    const asked: string[] = []
    const run: Run = async (args) => (asked.push(args.join(' ')), answers[args.join(' ')] ?? { code: 0, output: END })
    return { asked, run }
  }
  const PARALLEL = 'test --parallel --shard=2/6'
  const redIn = (...files: string[]) => ({ code: 1, output: [...files.flatMap(file => [`${file}:`, '(fail) a > b [1ms]']), END].join('\n') })

  test('a part without a red file is one run, and the isolated files run in the first part alone, after the others', async () => {
    const second = bun({})
    expect(await runPart({ part: 2, parts: 6 }, second.run)).toEqual({ code: 0, red: [], passedAlone: [] })
    expect(second.asked).toEqual([PARALLEL])
    const first = bun({})
    expect(await runPart({ part: 1, parts: 6 }, first.run)).toEqual({ code: 0, red: [], passedAlone: [] })
    expect(first.asked).toEqual(['test --parallel --shard=1/6', 'scripts/run-isolated-tests.ts'])
  })

  test('a red file runs once more alone: what is red then makes the part red, and what passes is named', async () => {
    const { asked, run } = bun({ [PARALLEL]: redIn('a/slow.test.ts', 'a/wrong.test.ts'), 'test ./a/wrong.test.ts': redIn('a/wrong.test.ts') })
    expect(await runPart({ part: 2, parts: 6 }, run)).toEqual({ code: 1, red: ['a/wrong.test.ts'], passedAlone: ['a/slow.test.ts'] })
    expect(asked).toEqual([PARALLEL, 'test ./a/slow.test.ts', 'test ./a/wrong.test.ts'])
    expect(await runPart({ part: 2, parts: 6 }, bun({ [PARALLEL]: redIn('a/slow.test.ts') }).run)).toEqual({ code: 0, red: [], passedAlone: ['a/slow.test.ts'] })
  })

  test('with many red files none runs again: all of them are red', async () => {
    const many = Array.from({ length: MOST_AGAIN + 1 }, (_, at) => `f${at}.test.ts`)
    const { asked, run } = bun({ [PARALLEL]: redIn(...many) })
    expect(await runPart({ part: 2, parts: 6 }, run)).toEqual({ code: 1, red: many, passedAlone: [] })
    expect(asked).toEqual([PARALLEL])
  })

  test('a run that broke in the middle is red, also when its red files pass alone, and so is one that names none', async () => {
    const broken = { code: 134, output: 'a.test.ts:\n(fail) a > b [1ms]\npanic: Segmentation fault' }
    expect(await runPart({ part: 2, parts: 6 }, bun({ [PARALLEL]: broken }).run)).toEqual({ code: 134, red: [], passedAlone: ['a.test.ts'] })
    expect(await runPart({ part: 2, parts: 6 }, bun({ [PARALLEL]: { code: 1, output: 'error: No tests found!' } }).run)).toEqual({ code: 1, red: [], passedAlone: [] })
  })

  test('a red isolated file makes the first part red, also when all others pass', async () => {
    const isolated = { code: 1, output: 'x.isolated.ts:\n(fail) x > y [1ms]' }
    expect(await runPart({ part: 1, parts: 6 }, bun({ 'scripts/run-isolated-tests.ts': isolated }).run)).toEqual({ code: 1, red: ['x.isolated.ts'], passedAlone: [] })
  })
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
    // its process ends in the middle
    writeFileSync(join(folder, 'f8.test.ts'), `import { test } from 'bun:test'
test('f8', () => { process.exit(3) })
`)
  })
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  test.each(['', 'true'])('each file is in one part, has globals of its own, and a red one or one that ends in the middle is named (GITHUB_ACTIONS=%p)', async (GITHUB_ACTIONS) => {
    const passed: string[] = []
    const red: string[][] = []
    // without the variables that make Bun name red tests only
    const { CLAUDECODE: _, AGENT: __, REPL_ID: ___, ...env } = process.env
    const run: Run = async (args) => {
      const child = Bun.spawnSync([process.execPath, ...args], { cwd: folder, env: { ...env, GITHUB_ACTIONS }, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
      const output = child.stderr.toString() + child.stdout.toString()
      if (args[1] === '--parallel') passed.push(...Array.from(output.matchAll(/^\(pass\) (f\d)/gm), found => found[1]!))
      return { code: args[0] === 'test' ? child.exitCode : 0, output }
    }
    for (const part of [1, 2, 3]) {
      const ended = await runPart({ part, parts: 3 }, run)
      expect({ part, isRed: ended.code !== 0, passedAlone: ended.passedAlone }).toEqual({ part, isRed: ended.red.length > 0, passedAlone: [] })
      red.push(ended.red)
    }
    expect(passed.sort()).toEqual(['f1', 'f2', 'f3', 'f4', 'f6', 'f7'])
    expect(red.map(files => files.toSorted())).toEqual([[], ['f5.test.ts', 'f8.test.ts'], []])
  }, 60_000)
})
