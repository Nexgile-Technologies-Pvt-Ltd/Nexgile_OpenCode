/**
 * Wrong programs do not compile, and what TypeScript says names the mistake (ADK-1). The programs are the files in ./wrong: each one has
 * one mistake, and above the line of the mistake a comment with the code and the words that `tsc` has to say there. This test runs `tsc`
 * over the folder once and compares. The file 00-right.ts has the same statements without a mistake, and `tsc` says nothing about it.
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const PACKAGE = resolve(import.meta.dir, '../../..')
const FOLDER = join(import.meta.dir, 'wrong')
// the TypeScript of the repository, which the type check of every package uses
const TSC = resolve(import.meta.dir, '../../../../../node_modules/typescript/lib/tsc.js')

interface Said {
  file: string
  line: number
  code: string
  /** The whole message, with the lines that explain it. */
  text: string
}

/** What `tsc --pretty false` printed: "file(line,column): error TS1234: words", and below it more lines that begin with spaces. */
function saidBy(output: string): Said[] {
  const said: Said[] = []
  for (const line of output.split(/\r?\n/)) {
    const head = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(line)
    if (head) said.push({ file: head[1]!.replaceAll('\\', '/').split('/').at(-1)!, line: Number(head[2]), code: head[3]!, text: head[4]! })
    else if (line.startsWith(' ') && said.length > 0) said.at(-1)!.text += `\n${line.trim()}`
    else if (line.trim() !== '') throw new Error(`tsc printed a line that this test does not know: ${line}`)
  }
  return said
}

/** The comment above the mistake: "// tsc: TS2345 words of the message". */
function expected(file: string): { line: number; code: string; words: string }[] {
  return readFileSync(join(FOLDER, file), 'utf8')
    .split(/\r?\n/)
    .flatMap((text, index) => {
      const mark = /^\s*\/\/ tsc: (TS\d+) (.+)$/.exec(text)
      return mark ? [{ line: index + 2, code: mark[1]!, words: mark[2]! }] : []
    })
}

describe('wrong programs', () => {
  const files = readdirSync(FOLDER).filter((name) => name.endsWith('.ts')).sort()
  const wrong = files.filter((name) => name !== '00-right.ts')
  // run by the program that runs this test
  const run = spawnSync(process.execPath, [TSC, '--noEmit', '--pretty', 'false', '-p', FOLDER], { cwd: PACKAGE, encoding: 'utf8' })
  const said = saidBy(run.stdout)

  test('tsc ran, found mistakes, and nothing else went wrong', () => {
    expect(run.stderr).toBe('')
    // 2: there are mistakes, and tsc writes no files anyway
    expect(run.status).toBe(2)
    expect(said.length).toBeGreaterThan(0)
  })

  test('there are at least twenty of them, each with one marked mistake', () => {
    expect(wrong.length).toBeGreaterThanOrEqual(20)
    for (const file of wrong) expect([file, expected(file).length]).toEqual([file, 1])
    expect(files).toContain('00-right.ts')
    expect(expected('00-right.ts')).toEqual([])
  })

  test('the same statements without a mistake compile, and so does everything that the programs import', () => {
    expect(said.filter(({ file }) => !wrong.includes(file))).toEqual([])
  })

  for (const file of wrong) {
    test(`${file} does not compile, and the message names the mistake at its line`, () => {
      const [mark] = expected(file)
      const mine = said.filter((one) => one.file === file)
      // nothing is said about another line: one mistake gives no row of messages across the file
      expect(mine.map(({ line }) => line).filter((line) => line !== mark!.line)).toEqual([])
      const named = mine.filter(({ code }) => code === mark!.code)
      expect(named.map(({ code }) => code)).toEqual([mark!.code])
      expect(named[0]!.text).toContain(mark!.words)
    })
  }
})
