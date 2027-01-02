import { describe, expect, it } from 'bun:test'
import { failedIn, hasTestsFor, isCodePath, testsCheckNote, testsDoubt, testsSeen, writtenFiles } from '../tests-seen.ts'
import type { RecordMessage } from '../types.ts'

let next = 0
const tool = (toolName: string, toolInput: Record<string, unknown>, toolResult = '', isError = false): RecordMessage =>
  ({ id: `m${++next}`, role: 'tool', content: '', timestamp: next, toolName, toolInput, toolResult, isError })
const bash = (command: string, output = '', isError = false) => tool('Bash', { command }, output, isError)
const edit = (path = '/work/src/sum.ts', isError = false) => tool('Edit', { file_path: path }, 'ok', isError)
const GREEN = ' Test Files  1 passed (1)\n      Tests  14 passed (14)\n'
const RED = ' Test Files  1 failed (1)\n      Tests  2 failed | 12 passed (14)\n'
const CHANGED = ['src/sum.ts']

describe('what the app saw of the tests', () => {
  it('says nothing when the tests ran after the last change and passed', () => {
    expect(testsSeen([edit(), bash('npx vitest run', GREEN)], CHANGED)).toBeNull()
    expect(testsSeen([bash('npx vitest run', RED, true), edit(), bash('npx vitest run', GREEN)], CHANGED)).toBeNull()
  })

  it('says that none ran', () => {
    expect(testsSeen([edit(), bash('cat package.json', '"test": "vitest"')], CHANGED)).toEqual({ state: 'not_run', failed: 0, total: 0 })
    expect(testsSeen([], CHANGED)?.state).toBe('not_run')
  })

  it('says how many failed in the last run, also where the shell said that all is well', () => {
    expect(testsSeen([edit(), bash('npx vitest run', RED, true)], CHANGED)).toEqual({ state: 'failed', failed: 2, total: 14 })
    expect(testsSeen([edit(), bash('npx vitest run 2>&1 | tail -5', RED)], CHANGED)).toEqual({ state: 'failed', failed: 2, total: 14 })
    // Every test passed and the command still ended with an error, for example an error outside of the tests
    expect(testsSeen([edit(), bash('npx vitest run', GREEN, true)], CHANGED)).toEqual({ state: 'failed', failed: 0, total: 14 })
  })

  it('says that files were changed after the last run, by a tool or by a command', () => {
    for (const after of [edit(), tool('Write', { file_path: 'src/sum.ts' }), bash("sed -i 's/a/b/' src/sum.ts"), tool('MultiEdit', { file_path: 'C:\\work\\src\\sum.ts' })]) {
      expect(testsSeen([bash('npx vitest run', GREEN), after], CHANGED)?.state).toBe('outdated')
      // also when that run was red: whether it still is, nobody knows
      expect(testsSeen([bash('npx vitest run', RED, true), after], CHANGED)).toEqual({ state: 'outdated', failed: 0, total: 0 })
    }
  })

  it('does not count what is no change of the work', () => {
    const after = [edit('/work/README.md'), edit('/work/src/sum.ts', true), edit('/tmp/try.ts'), tool('Read', { file_path: '/work/src/sum.ts' }), bash('cat src/sum.ts'), bash('echo done > /tmp/sum.log'), bash('git commit -am "sum.ts"')]
    for (const one of after) expect(testsSeen([edit(), bash('npx vitest run', GREEN), one], CHANGED)).toBeNull()
  })

  it('says that tests were started and nothing was counted', () => {
    expect(testsSeen([edit(), bash('npm test', 'sh: 1: vitest: not found', true)], CHANGED)?.state).toBe('no_result')
    // A runner that is not known here and ended well counts as a run
    expect(testsSeen([edit(), bash('npm test', 'all good')], CHANGED)).toBeNull()
  })

  it('reads the result of tests that ran in the background', () => {
    const started = bash('npx vitest run', 'Command running in background with ID: b1')
    expect(testsSeen([edit(), started, tool('BashOutput', { bash_id: 'b1' }, RED)], CHANGED)?.state).toBe('failed')
    expect(testsSeen([edit(), started, tool('BashOutput', { bash_id: 'b1' }, 'still starting')], CHANGED)).toBeNull()
  })

  it('is silent where it cannot know, and where no code was changed', () => {
    expect(testsSeen([edit(), tool('mcp__session__new_task', { prompt: 'run the tests' })], CHANGED)).toBeNull()
    expect(testsSeen([edit('/work/README.md')], ['README.md', 'site.css', 'logo.svg', 'package.json'])).toBeNull()
    expect(testsSeen([], [])).toBeNull()
  })
})

describe('where there are tests', () => {
  const FILES = ['package.json', 'apps/web/package.json', 'apps/web/src/a.ts', 'apps/web/src/a.test.ts', 'apps/old/package.json', 'apps/old/src/b.ts', 'tools/c.py']
  it('goes by the package of what was changed', () => {
    expect(hasTestsFor(FILES, ['apps/web/src/a.ts'])).toBe(true)
    expect(hasTestsFor(FILES, ['apps/old/src/b.ts'])).toBe(false)
    expect(hasTestsFor(FILES, ['tools/c.py'])).toBe(false)
    expect(hasTestsFor([...FILES, 'tests/test_c.py'], ['tools/c.py'])).toBe(true)
    expect(hasTestsFor(FILES, ['apps/web/README.md'])).toBe(false)
  })
  it('takes the whole repository where nothing names a package', () => {
    expect(hasTestsFor(['lib/a.rb', 'spec/a_spec.rb'], ['lib/a.rb'])).toBe(true)
    expect(hasTestsFor(['lib/a.rb'], ['lib/a.rb'])).toBe(false)
  })
  it('knows code from what is none', () => {
    expect(['a.ts', 'a.tsx', 'b.mjs', 'c.py', 'd.go', 'e.vue', 'F.java', 'g.sql'].every(isCodePath)).toBe(true)
    expect(['a.md', 'a.css', 'a.json', 'a.svg', 'a.html', 'a.lock', 'Makefile'].some(isCodePath)).toBe(false)
  })
})

it('names the files that a chat wrote below its folder', () => {
  const messages = [edit('/work/src/sum.ts'), edit('/work/src/sum.ts'), edit('src/b.ts'), edit('/elsewhere/c.ts'), edit('/work/d.ts', true), tool('Read', { file_path: '/work/e.ts' }), edit('/work-old/f.ts')]
  expect(writtenFiles(messages, '/work/')).toEqual(['src/sum.ts', 'src/b.ts'])
  expect(writtenFiles([edit('C:\\work\\src\\a.ts')], 'C:\\work')).toEqual(['src/a.ts'])
})

describe('the words', () => {
  it('can be read again by a page that says them in another language', () => {
    expect(failedIn(testsCheckNote({ state: 'failed', failed: 2, total: 14 }))).toEqual({ failed: 2, total: 14 })
    expect(failedIn(testsCheckNote({ state: 'failed', failed: 0, total: 14 }))).toBeNull()
    expect(failedIn(testsCheckNote({ state: 'not_run', failed: 0, total: 0 }))).toBeNull()
  })
  it('tell the agent to run them, or to say why it cannot', () => {
    for (const state of ['failed', 'outdated', 'no_result', 'not_run'] as const) {
      const words = testsDoubt({ state, failed: state === 'failed' ? 1 : 0, total: state === 'failed' ? 3 : 0 })
      expect(words).toContain('in one sentence of the summary, with the reason')
      expect(words).toContain('Then call report_to_project once more.')
    }
  })
})
