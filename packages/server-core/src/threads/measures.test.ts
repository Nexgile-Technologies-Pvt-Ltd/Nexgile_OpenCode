/** SCN-5: a number of a repair comes from what a program said, and never from the agent. */
import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Measurement, pairOf, isBetter, withMeasurement } from '@nexgile/shared/security-scan/measure'
import { Measures } from './measures'

const T = 'thread-1'
const now = new Date('2026-12-31T10:00:00Z')
let calls = 0
function world(folder?: string) {
  const measures = new Measures()
  let kept: Measurement[] = []
  const call = (toolName: string, input: Record<string, unknown>, result: string, isError = false) => {
    const toolUseId = `call-${++calls}`
    measures.heard(T, { type: 'tool_start', toolUseId, toolName, input })
    measures.heard(T, { type: 'tool_result', toolUseId, result, isError })
  }
  return {
    measures, call,
    ran: (command: string, output: string, isError = false) => call('Bash', { command }, output, isError),
    edit: () => call('Edit', { file_path: 'a.ts' }, 'ok'),
    page: (url: string, said: string) => call('mcp__session__browser_tool', { command: 'check-accessibility' }, `Accessibility check of ${url} (axe-core 4.12.1, WCAG 2.2 A and AA rules): ${said}`),
    ask(input: Record<string, unknown>): string | Measurement {
      try {
        const one = measures.take(T, input, kept, { folder, now })
        kept = withMeasurement(kept, one)
        return one
      } catch (error) {
        return (error as Error).message
      }
    },
    kept: () => kept,
  }
}

describe('a command that counts', () => {
  test('the same one before and after a repair', () => {
    const w = world()
    w.ran('bun test cart.count.test.ts', 'ok\nMEASURED 214 questions\n 1 pass')
    expect(w.ask({ finding: 1, moment: 'before', way: 'command', of: 'one page of 50 orders' })).toEqual({
      finding: 1, moment: 'before', way: 'command', value: 214, unit: 'questions', of: 'one page of 50 orders', by: 'bun test cart.count.test.ts', passed: true, missing: null, at: now.toISOString(),
    })
    w.edit()
    expect(w.ask({ finding: 1, moment: 'after', way: 'command' })).toContain('files changed after that run')
    w.ran('bun test other.test.ts', 'MEASURED 1 question')
    expect(w.ask({ finding: 1, moment: 'after', way: 'command' })).toContain('came from another command: bun test cart.count.test.ts')
    w.ran('bun  test cart.count.test.ts', 'MEASURED 2 rows')
    expect(w.ask({ finding: 1, moment: 'after', way: 'command' })).toContain('counted questions, and this one counts rows')
    w.ran('bun test cart.count.test.ts', 'MEASURED 214 questions\nMEASURED 2 questions')
    expect(w.ask({ finding: 1, moment: 'after', way: 'command' })).toMatchObject({ value: 2 })
    const pair = pairOf(w.kept(), (one) => one.finding === 1)!
    expect([pair.before.value, pair.after.value, isBetter(pair)]).toEqual([214, 2, true])
  })

  test('what the agent says itself, no number, no unit, and a run that failed', () => {
    const w = world()
    expect(w.ask({ finding: 1, moment: 'before', way: 'command' })).toContain('no command of this chat printed')
    w.ran('echo "MEASURED 2 questions"', 'MEASURED 2 questions')
    expect(w.ask({ finding: 1, moment: 'before', way: 'command' })).toContain('the command itself holds the number')
    w.ran('node count.mjs', 'MEASURED 12 bananas')
    expect(w.ask({ finding: 1, moment: 'before', way: 'command' })).toContain('names no unit')
    w.ran('node count.mjs', 'MEASURED 12 questions', true)
    const one = w.ask({ finding: 1, moment: 'after', way: 'command' }) as Measurement
    expect([one.value, one.passed]).toEqual([12, false])
    expect(Measures.said(one)).toContain('though the command failed')
    expect(w.ask({ finding: 1, moment: 'later', way: 'command' })).toContain('moment')
    expect(w.ask({ finding: 1, moment: 'before', way: 'command', value: 3 })).toMatchObject({ value: 12 })
    expect(w.ask({ finding: 99, moment: 'before', way: 'command' })).toBe('there is no finding 99')
  })

  test('one that ran in the background, and one of a helper', () => {
    const w = world()
    w.measures.heard(T, { type: 'tool_start', toolUseId: 'b', toolName: 'Bash', input: { command: 'make bench' } })
    w.measures.heard(T, { type: 'shell_backgrounded', toolUseId: 'b', shellId: 's1' })
    const file = join(mkdtempSync(join(tmpdir(), 'measures-')), 'out.txt')
    writeFileSync(file, 'MEASURED 90 rounds\n')
    w.measures.heard(T, { type: 'task_completed', taskId: 's1', status: 'completed', outputFile: file })
    expect(w.ask({ finding: 2, moment: 'before', way: 'command' })).toMatchObject({ value: 90, unit: 'rounds', by: 'make bench' })
  })

  test('a secret in a command is not kept', () => {
    const w = world()
    const key = ['ghp', '0123456789abcdefghijABCDEFGHIJ012345'].join('_')
    w.ran(`TOKEN=${key} node count.mjs`, 'MEASURED 3 requests')
    expect((w.ask({ finding: 1, moment: 'before', way: 'command' }) as Measurement).by).not.toContain(key)
  })
})

describe('a page', () => {
  test('is checked before and after, the same one', () => {
    const w = world()
    expect(w.ask({ finding: 1, moment: 'before', way: 'page' })).toContain('no page was checked')
    w.page('http://localhost:4000/cart', '2 rules failed on 7 elements. Listed worst first.')
    expect(w.ask({ finding: 1, moment: 'before', way: 'page' })).toMatchObject({ value: 7, unit: 'barriers', by: 'http://localhost:4000/cart', passed: null })
    w.edit()
    expect(w.ask({ finding: 1, moment: 'after', way: 'page' })).toContain('files changed after that check')
    w.page('http://localhost:4000/', 'no problems found.')
    expect(w.ask({ finding: 1, moment: 'after', way: 'page' })).toContain('before the repair another page was checked')
    w.page('http://localhost:5111/cart', 'no problems found.')
    expect(w.ask({ finding: 1, moment: 'after', way: 'page' })).toMatchObject({ value: 0 })
    expect(isBetter(pairOf(w.kept())!)).toBe(true)
  })
  test('that wants a sign-in', () => {
    const w = world()
    expect(w.ask({ finding: 1, moment: 'before', way: 'page', missing: 'The page wants a sign-in, and there is no made-up account.' })).toMatchObject({ value: null, missing: 'The page wants a sign-in, and there is no made-up account.' })
    // what was measured is not taken away by a later "could not"
    w.page('http://localhost:4000/cart', '1 rule failed on 1 element.')
    w.ask({ finding: 1, moment: 'before', way: 'page' })
    w.ask({ finding: 1, moment: 'before', way: 'page', missing: 'gone' })
    expect(w.kept()).toMatchObject([{ value: 1, missing: null }])
  })
})

describe('coverage and checks', () => {
  test('a coverage file in the folder of the thread, and nowhere else', () => {
    const root = mkdtempSync(join(tmpdir(), 'measures-'))
    const [folder, outside] = [join(root, 'work'), join(root, 'elsewhere')]
    mkdirSync(join(folder, 'coverage'), { recursive: true })
    mkdirSync(outside)
    const lcov = (hits: number) => `SF:${folder}/src/refund.ts\nDA:1,3\nDA:2,3\nDA:3,${hits}\nDA:4,${hits}\nend_of_record\n`
    writeFileSync(join(folder, 'coverage/lcov.info'), lcov(0))
    writeFileSync(join(outside, 'lcov.info'), lcov(1))
    symlinkSync(join(outside, 'lcov.info'), join(folder, 'coverage/link.info'))
    try {
      const w = world(folder)
      const ask = (moment: string, file = 'coverage/lcov.info', code = 'src/refund.ts') => w.ask({ finding: 1, moment, way: 'coverage', file, code })
      expect(ask('before')).toMatchObject({ value: 50, unit: 'percent', of: 'src/refund.ts', by: 'coverage/lcov.info' })
      expect(ask('before', '../elsewhere/lcov.info')).toContain('outside your folder')
      expect(ask('before', 'coverage/link.info')).toContain('outside your folder')
      expect(ask('before', join(outside, 'lcov.info'))).toContain('outside your folder')
      expect(ask('before', 'coverage/none.info')).toContain('there is no file')
      expect(ask('before', 'coverage')).toContain('no file')
      expect(ask('after', 'coverage/lcov.info', 'src/other.ts')).toContain('the coverage of another file was kept')
      expect(w.ask({ finding: 2, moment: 'before', way: 'coverage', file: 'coverage/lcov.info', code: 'src/other.ts' })).toContain('says nothing about src/other.ts')
      expect(w.ask({ finding: 2, moment: 'before', way: 'coverage' })).toContain('name the coverage file')
      writeFileSync(join(folder, 'coverage/lcov.info'), lcov(1))
      expect(ask('after', 'coverage/lcov.info', './src/refund.ts')).toMatchObject({ value: 100 })
      expect(isBetter(pairOf(w.kept())!)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  test('the tests are red before and green after', () => {
    const w = world()
    expect(w.ask({ finding: 1, moment: 'before', way: 'checks' })).toContain('no run of the tests')
    w.ran('ls -la', 'a.ts')
    expect(w.ask({ finding: 1, moment: 'before', way: 'checks' })).toContain('no run of the tests')
    w.ran('bun test', ' 3 pass\n 1 fail\n 8 expect() calls\nRan 4 tests across 1 file. [10.00ms]', true)
    expect(w.ask({ finding: 1, moment: 'before', way: 'checks' })).toMatchObject({ value: null, passed: false, of: '3 of 4 tests passed' })
    w.edit()
    w.ran('bun test', ' 4 pass\n 0 fail\n 8 expect() calls\nRan 4 tests across 1 file. [10.00ms]')
    expect(w.ask({ finding: 1, moment: 'after', way: 'checks' })).toMatchObject({ passed: true, of: '4 of 4 tests passed' })
    expect(isBetter(pairOf(w.kept())!)).toBe(true)
  })
})
