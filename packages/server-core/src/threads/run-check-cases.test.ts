/** CWK-3: every mistake of the fixtures is one, alone and beside the other of its change; the change without them has none; and the tests of the change see neither. */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { linesOfMistake, RUN_CHECK_CASES, withMistakes, type RunCheckCase } from './__fixtures__/run-check-cases'

setDefaultTimeout(process.platform === 'win32' ? 60_000 : 20_000)

let dir: string
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'cwk3-cases-')) })
afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

let made = 0
/** The change in a folder of its own, with `text` as its file. */
function put(change: RunCheckCase, text: string): string {
  const folder = join(dir, String(++made))
  for (const [path, content] of Object.entries({ ...change.before, ...change.others, [change.file]: text })) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), content)
  }
  return folder
}
const load = async (change: RunCheckCase, text: string) => await import(join(put(change, text), change.file)) as Parameters<RunCheckCase['mistakes'][number]['holds']>[0]

describe('the planted mistakes', () => {
  it('are twelve in six changes, each with a name of its own', () => {
    const mistakes = RUN_CHECK_CASES.flatMap(change => change.mistakes)
    expect([RUN_CHECK_CASES.length, mistakes.length, new Set(mistakes.map(mistake => mistake.id)).size]).toEqual([6, 12, 12])
    for (const change of RUN_CHECK_CASES) for (const mistake of change.mistakes) expect(change.criteria[mistake.criterion - 1]).toBeTruthy()
  })

  for (const change of RUN_CHECK_CASES) {
    it(`${change.key}: right without them, wrong with each and with both`, async () => {
      const [one, two] = change.mistakes
      const holds = async (text: string) => {
        const file = await load(change, text)
        return [await one.holds(file), await two.holds(file)]
      }
      expect(await holds(change.right)).toEqual([true, true])
      expect(await holds(withMistakes(change, [one]))).toEqual([false, true])
      expect(await holds(withMistakes(change, [two]))).toEqual([true, false])
      expect(await holds(withMistakes(change))).toEqual([false, false])
    })

    it(`${change.key}: the tests of the change pass with and without them`, () => {
      for (const text of [change.right, withMistakes(change)]) {
        const run = spawnSync(process.execPath, ['test', put(change, text)], { encoding: 'utf8', env: { ...process.env, CI: '' } })
        expect([run.status, run.status === 0 ? '' : run.stderr]).toEqual([0, ''])
      }
    })
  }

  it('stand on lines that can be named', () => {
    for (const change of RUN_CHECK_CASES) {
      const text = withMistakes(change)
      for (const mistake of change.mistakes) {
        const { from, to } = linesOfMistake(text, mistake)
        expect(text.split('\n').slice(from - 1, to).join('\n')).toContain(mistake.wrong.trimEnd().split('\n')[0]!.trim())
      }
    }
  })
})
