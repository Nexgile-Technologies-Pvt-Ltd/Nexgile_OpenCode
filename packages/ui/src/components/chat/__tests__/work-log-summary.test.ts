import { beforeAll, describe, expect, it } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ActivityItem } from '../TurnCard'
import { currentActivity, describeActivityNow, summarizeWorkLog } from '../turn/work-log-summary'
import { computeEditWriteDiffStats } from '../turn/tool-display'

beforeAll(() => {
  setupI18n()
})

let nextId = 0
function step(toolName: string, toolInput: Record<string, unknown>, extra: Partial<ActivityItem> = {}): ActivityItem {
  nextId++
  return { id: `a${nextId}`, type: 'tool', status: 'completed', toolName, toolInput, timestamp: nextId, ...extra }
}

// A turn that listed the folder and wrote three files read "4 steps · Check current contents"
// (its first step's intent) the whole time, even while it waited to write the third file.
describe('summarizeWorkLog: what the steps did, as Claude Code words it', () => {
  it('names kinds in the order they ran, one file by name, several by count', () => {
    const summary = summarizeWorkLog([
      step('Read', { file_path: 'C:\\code\\src\\math.js' }),
      step('Read', { file_path: '/code/test/math.test.js' }),
      step('Edit', { file_path: '/code/src/math.js', old_string: 'a', new_string: 'a\nb\nc' }),
      step('Bash', { command: 'npm test', description: 'Run the tests' }),
    ])
    expect(summary.text).toBe('Read 2 files, edited math.js, ran a command')
    // The same line counts the step rows show
    const stats = computeEditWriteDiffStats('Edit', { old_string: 'a', new_string: 'a\nb\nc' })!
    expect(stats.additions).toBeGreaterThan(0)
    expect(summary.additions).toBe(stats.additions)
    expect(summary.deletions).toBe(stats.deletions)
  })

  it('counts a file once however often it was touched', () => {
    const summary = summarizeWorkLog([
      step('Edit', { file_path: '/p/a.js', old_string: 'x', new_string: 'y' }),
      step('Edit', { file_path: '/p/a.js', old_string: 'y', new_string: 'z' }),
      step('Edit', { file_path: '/p/b.js', old_string: 'x', new_string: 'y' }),
    ])
    expect(summary.text).toBe('Edited 2 files')
    const one = computeEditWriteDiffStats('Edit', { old_string: 'x', new_string: 'y' })!
    expect(summary.additions).toBe(3 * one.additions)
    expect(summary.deletions).toBe(3 * one.deletions)
  })

  it("is a lone command's own description", () => {
    expect(summarizeWorkLog([step('Bash', { command: 'wc -l README.md', description: 'count lines in README.md' })]).text)
      .toBe('Count lines in README.md')
  })

  it("reads the Pi backend's lowercase tools and leaves out a sub-task's own steps", () => {
    const summary = summarizeWorkLog([
      step('ls', { path: '/code/src' }),
      step('write', { file_path: '/code/package.json', content: '{}\n' }),
      step('Task', { description: 'Explore the code' }, { toolUseId: 'task-1' }),
      step('Read', { file_path: '/code/x.js' }, { parentId: 'task-1', depth: 1 }),
    ])
    expect(summary.text).toBe('Listed src, wrote package.json, ran a sub-task')
  })

  it('does not count failed edits as changed lines', () => {
    const summary = summarizeWorkLog([step('Edit', { file_path: '/p/a.js', old_string: 'x', new_string: 'y' }, { status: 'error', error: 'no match' })])
    expect(summary.additions).toBe(0)
  })

  it('keeps a file name that leads the sentence as it is (German puts it first)', async () => {
    await i18n.changeLanguage('de')
    try {
      expect(summarizeWorkLog([step('Read', { file_path: '/p/math.js' })]).text).toBe('math.js gelesen')
      expect(summarizeWorkLog([step('Bash', { command: 'ls' })]).text).toBe('Einen Befehl ausgeführt')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})

describe('the live line: what the agent is doing now', () => {
  it('describes the latest running step by its file, pattern or description', () => {
    expect(describeActivityNow(step('Read', { file_path: '/p/src/math.js' }))).toBe('Reading math.js')
    expect(describeActivityNow(step('Write', { file_path: '/p/test/math.test.js' }))).toBe('Writing math.test.js')
    expect(describeActivityNow(step('Edit', { file_path: '/p/a.ts' }))).toBe('Editing a.ts')
    expect(describeActivityNow(step('Bash', { command: 'npm test', description: 'run the test suite' }))).toBe('Run the test suite')
    expect(describeActivityNow(step('Bash', { command: 'npm test' }))).toBe('Running npm test')
    expect(describeActivityNow(step('Grep', { pattern: 'completeTodo' }))).toBe('Searching for completeTodo')
    expect(describeActivityNow(step('TodoWrite', {}))).toBe('Updating the to-do list')
    expect(describeActivityNow(step('mcp__github__list_issues', {}, { intent: 'list open issues' }))).toBe('List open issues')
  })

  it('picks the newest step that is still running', () => {
    const activities = [
      step('Write', { file_path: '/p/package.json' }, { status: 'completed' }),
      step('Write', { file_path: '/p/src/math.js' }, { status: 'running' }),
      step('Write', { file_path: '/p/test/math.test.js' }, { status: 'running' }),
      step('Read', { file_path: '/p/README.md' }, { status: 'completed' }),
    ]
    expect(currentActivity(activities)?.toolInput?.file_path).toBe('/p/test/math.test.js')
  })

  it('keeps the latest step while the agent thinks after it (reads finish in milliseconds)', () => {
    const activities = [step('Read', { file_path: '/p/a.js' }), step('Edit', { file_path: '/p/b.js' })]
    expect(describeActivityNow(currentActivity(activities)!)).toBe('Editing b.js')
    expect(currentActivity([{ id: 'x', type: 'intermediate', status: 'completed', content: 'hi', timestamp: 1 }])).toBeUndefined()
  })
})
