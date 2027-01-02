/** RUL-6.1: `scripts/rule-runs.ts`: runs over the same code compared from the files a nightly run leaves. No model is asked. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ProposedRule } from '@nexgile/spec-model/skills/proposed-rules'
import { readRulesFile, writeRulesFile } from '../../apps/web/e2e/specs/support/rules-file.ts'
import { readArgs, runAll, runsReport, type StartRun } from '../rule-runs.ts'

const root = mkdtempSync(join(tmpdir(), 'rule-runs-test-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let folders = 0
const folder = () => join(root, String(++folders))

const rule = (text: string, path: string, line: number): ProposedRule => ({ document: 'refunds', id: null, text, evidence: [{ repository: null, path, lineFrom: line, lineTo: line, part: null, quote: `code of ${path} ${line}` }], named: false, concluded: null })
const LIMIT = (euros: number) => rule(`Refunds above ${euros} euros need a second person.`, 'src/refund.ts', 12)
const REASON = rule('Every refund needs a reason.', 'src/refund.ts', 30)
const REASON_2 = rule('A refund without a reason is refused.', 'src/refund.ts', 30)
const CARD = rule('Money goes back to the card that paid.', 'src/pay.ts', 4)
const run = (rules: ProposedRule[], out: string, minute = 0) => writeRulesFile(out, { skill: 'skills/reverse-engineering', model: 'a-model', rules }, new Date(Date.UTC(2026, 11, 20, 10, minute)))!
const read = (path: string) => readRulesFile(readFileSync(path, 'utf8'), path)

describe('the files of the runs', () => {
  test('a run leaves its rules with the lines they were read from, one file each', () => {
    const out = folder()
    const [a, b] = [run([LIMIT(500)], out), run([REASON], out, 1)]
    expect(a).not.toBe(b)
    expect(read(a)).toEqual({ skill: 'skills/reverse-engineering', model: 'a-model', at: '2026-12-20T10:00:00.000Z', rules: [{ text: LIMIT(500).text, code: [{ repository: null, path: 'src/refund.ts', from: 12, to: 12, text: 'code of src/refund.ts 12' }] }] })
    for (const none of [undefined, '', ' ']) expect(writeRulesFile(none, { skill: 'x', model: 'm', rules: [REASON] })).toBeNull()
  })
  test('another file is refused by its name', () => {
    for (const text of ['', '{}', 'null', '[]', '{"rules":[{"text":1}]}']) expect(() => readRulesFile(text, 'some.json')).toThrow('some.json holds no rules of a run.')
  })
})

describe('the report', () => {
  const three = () => {
    const out = folder()
    return [run([LIMIT(500), REASON], out), run([REASON_2, LIMIT(500), CARD], out, 1), run([LIMIT(300), REASON], out, 2)].map(read)
  }
  test('counts what every run says, only some say and where two disagree', () => {
    const report = runsReport(three())
    expect(report).toContain('3 runs over the same code with a-model: 2, 3, 2 rules.')
    for (const row of ['| Every run has it, and they say the same | 1 | 33.3 % |', '| Only some runs have it | 1 | 33.3 % |', '| Two runs say something else | 1 | 33.3 % |', '| Together | 3 | 100 % |']) expect(report).toContain(row)
  })
  test('names each rule that is not in all of them or not the same, with its line, for a person to read', () => {
    const report = runsReport(three())
    expect(report).toContain('- Runs 1, 2 and 3, another number:\n  - run 1: Refunds above 500 euros need a second person. (src/refund.ts:12)')
    expect(report).toContain('  - run 3: Refunds above 300 euros need a second person. (src/refund.ts:12)')
    expect(report).toContain('## Only in some runs\n\n- Run 2:\n  - run 2: Money goes back to the card that paid. (src/pay.ts:4)')
    expect(report).not.toContain('Every refund needs a reason.')
  })
  test('runs that say the same have nothing to list', () => {
    const out = folder()
    expect(runsReport([run([REASON], out), run([REASON_2], out, 1)].map(read))).not.toContain('##')
  })
})

describe('the runs', () => {
  test('starts the nightly test once for each run, on the fixtures or the folder, and answers the files', () => {
    const out = folder()
    const asked: Array<{ args: readonly string[]; env: Readonly<Record<string, string>> }> = []
    const start: StartRun = (args, env) => {
      asked.push({ args, env })
      run([LIMIT(500)], env.NEXGILE_E2E_RULES_DIR!, asked.length)
    }
    const files = runAll({ runs: 3, repository: null, out }, start)
    expect([files.length, new Set(files).size, asked.length]).toEqual([3, 3, 3])
    expect(asked[0]!.args).toContain('reverse-engineering on')
    expect(asked[0]!.env).toEqual({ NEXGILE_E2E_RULES_DIR: out })
    // a folder with earlier runs: those are not counted again
    const more = runAll({ runs: 2, repository: '/some/shop', out }, start)
    expect(more.some((f) => files.includes(f))).toBe(false)
    expect(asked.at(-1)!.env).toEqual({ NEXGILE_E2E_RULES_DIR: out, NEXGILE_E2E_REAL_REPOSITORY: '/some/shop' })
    expect(asked.at(-1)!.args).toContain('autonomous, on the folder')
  })
  test('the names it asks for are those of the nightly test', () => {
    const nightly = readFileSync(join(import.meta.dir, '../../apps/web/e2e/specs/specs-skills-real.nightly.e2e.ts'), 'utf8')
    const scenario = readFileSync(join(import.meta.dir, '../../apps/web/e2e/specs/skills-real/reverse-engineering.ts'), 'utf8')
    expect(nightly).toContain('test(`${scenario.skill} on ${scenario.fixture} @nightly`')
    expect(scenario).toContain("skill: 'reverse-engineering'")
    expect(nightly).toContain("test('autonomous, on the folder")
  })
  test('a run without a rule ends it, before the next one costs anything', () => {
    let started = 0
    expect(() => runAll({ runs: 3, repository: null, out: folder() }, () => void started++)).toThrow('Run 1 proposed no rule')
    expect(started).toBe(1)
  })
})

describe('the command line', () => {
  test('reads its arguments and refuses others', () => {
    expect(readArgs(['compare', '/a.json', '/b.json'])).toEqual({ compare: [resolve('/a.json'), resolve('/b.json')] })
    expect(readArgs(['run', '--runs', '4', '--repository', '/shop', '--out', '/out'])).toEqual({ run: { runs: 4, repository: resolve('/shop'), out: resolve('/out') } })
    for (const wrong of [[], ['compare', '/a.json'], ['compare', '/a.json', '--x'], ['run', '--runs'], ['run', '--model', 'x'], ['other']]) expect(() => readArgs(wrong)).toThrow('Usage')
    for (const runs of ['1', '11', 'two', '2.5']) expect(() => readArgs(['run', '--runs', runs, '--out', '/x'])).toThrow('from 2 to 10')
  })
  test('compares files without a stack or a key, and says what is missing for a run', () => {
    const out = folder()
    const files = [run([LIMIT(500), REASON], out), run([LIMIT(500), REASON_2], out, 1)]
    const env = { PATH: process.env.PATH!, HOME: root }
    const cli = (...args: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, '../rule-runs.ts'), ...args], { env, stdout: 'pipe', stderr: 'pipe' })
    const compared = cli('compare', ...files)
    expect(compared.stdout.toString()).toContain('| Together | 2 | 100 % |')
    expect(compared.exitCode).toBe(0)
    const refused = cli('run')
    expect([refused.exitCode, refused.stderr.toString().includes('NEXGILE_E2E_MODEL_API_KEY')]).toEqual([1, true])
    writeFileSync(join(out, 'other.txt'), 'x')
    expect(cli('compare', files[0]!, join(out, 'other.txt')).stderr.toString()).toContain('holds no rules of a run')
  })
})
