import { beforeAll, describe, expect, it } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ActivityItem } from '../TurnCard'
import { countFailedActivities, currentActivity, describeActivityNow, describeStep, summarizeWorkLog, turnFileChanges } from '../turn/work-log-summary'
import { computeEditWriteDiffStats, getToolDisplayName, permissionToolName } from '../turn/tool-display'

beforeAll(() => {
  setupI18n()
})

/**
 * Runs with some English sentences worded otherwise, then puts them back. The app is English only;
 * this stands in for a language whose sentence starts with the file name (German: "math.js gelesen").
 */
function withWording(words: Record<string, string>, run: () => void): void {
  const set = (key: string, value: string) => i18n.addResource('en', 'translation', key, value, { keySeparator: false, silent: true })
  const saved = Object.keys(words).map(key => [key, i18n.t(key)] as const)
  for (const [key, value] of Object.entries(words)) set(key, value)
  try {
    run()
  } finally {
    for (const [key, value] of saved) set(key, value)
  }
}

let nextId = 0
function step(toolName: string, toolInput: Record<string, unknown>, extra: Partial<ActivityItem> = {}): ActivityItem {
  nextId++
  return { id: `a${nextId}`, type: 'tool', status: 'completed', toolName, toolInput, timestamp: nextId, ...extra }
}

// A turn that listed the folder and wrote three files read "4 steps · Check current contents"
// (its first step's intent) the whole time, even while it waited to write the third file.
describe('summarizeWorkLog: what the steps did, as Claude Code words it', () => {
  it('counts a step that a Stop or a crash cut off as stopped, not as failed', () => {
    const cut = step('Bash', { command: 'gradle build' }, { status: 'error', error: 'Interrupted' })
    const failed = step('Bash', { command: 'false' }, { status: 'error', error: 'exit code 1' })
    expect(summarizeWorkLog([cut, failed])).toMatchObject({ text: 'Ran 2 commands', stopped: 1 })
    expect(countFailedActivities([cut, failed])).toBe(1)
    expect(summarizeWorkLog([failed])).not.toHaveProperty('stopped')
  })

  it('says of a change whose text was left out which file it was, and nothing of its lines (SHW-4)', () => {
    const changed = (file: string) => step('left_out_write', { file_path: file }, { intent: `Changed ${file}. What was written is left out.` })
    expect(summarizeWorkLog([step('Bash', { command: 'npm test' }), changed('src/tax.ts')])).toEqual({ text: 'Ran a command, changed tax.ts', additions: 0, deletions: 0 })
    expect(summarizeWorkLog([changed('src/tax.ts'), changed('src/net.ts')]).text).toBe('Changed 2 files')
    expect(describeStep(changed('src/tax.ts'))).toEqual({ text: 'Changed src/tax.ts. What was written is left out.' })
    expect(turnFileChanges([changed('src/tax.ts')])).toEqual([])
  })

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

  it('never says that a file was written, edited or read when the step failed, was refused or still waits', () => {
    const no = { status: 'error', error: 'The user declined' } as const
    const write = (name: string, extra: Partial<ActivityItem> = {}) => step('Write', { file_path: `/p/${name}`, content: 'x' }, extra)
    expect(summarizeWorkLog([write('late.txt', no)])).toEqual({ text: "Couldn't write late.txt", additions: 0, deletions: 0 })
    expect(summarizeWorkLog([write('a.txt', no), write('b.txt', no)]).text).toBe("Couldn't write 2 files")
    expect(summarizeWorkLog([write('late.txt', { status: 'running' })]).text).toBe('Writing late.txt')
    // One that went through in the end, or beside it, is what the line names; the chip counts the failed one
    expect(summarizeWorkLog([write('a.txt', no), write('b.txt'), write('c.txt', no)]).text).toBe('Wrote b.txt')
    expect(summarizeWorkLog([step('Read', { file_path: '/p/gone.md' }, no), step('Edit', { file_path: '/p/a.js' }, no)]).text).toBe("Couldn't read gone.md, couldn't edit a.js")
    expect(describeStep(write('late.txt', no))).toEqual({ text: "Couldn't write late.txt", target: 'late.txt' })
  })

  it('does not say that a command or a tool ran while it waits for approval', () => {
    const waiting = { status: 'running' } as const
    const touch = (extra: Partial<ActivityItem> = {}) => step('Bash', { command: 'touch late.txt' }, extra)
    expect(summarizeWorkLog([touch(waiting)]).text).toBe('Running touch late.txt')
    expect(summarizeWorkLog([step('Read', { file_path: '/p/a.md' }), touch(waiting)]).text).toBe('Read a.md, running touch late.txt')
    expect(summarizeWorkLog([step('mcp__night__close_alert', { id: 3 }, waiting)]).text).not.toMatch(/^Used/)
    // Those that ran are counted, in either order; one that failed did run
    expect(summarizeWorkLog([touch(), touch(waiting)]).text).toBe('Ran a command')
    expect(summarizeWorkLog([touch(waiting), touch(), touch({ status: 'error', error: 'exit 1' })]).text).toBe('Ran 2 commands')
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

  // A Write that rewrote an existing file counted every line as added ("orders.js +49");
  // the server now measures it against the file's baseline
  it('uses the counts measured against the file as it was before', () => {
    const rewrite = step('Write', { file_path: '/p/orders.js', content: 'a\nb\nc\n' }, { diffStats: { additions: 12, deletions: 9 } })
    expect(summarizeWorkLog([rewrite])).toMatchObject({ text: 'Wrote orders.js', additions: 12, deletions: 9 })
    expect(turnFileChanges([rewrite])[0]).toMatchObject({ additions: 12, deletions: 9 })
  })

  it('does not count failed edits as changed lines', () => {
    const summary = summarizeWorkLog([step('Edit', { file_path: '/p/a.js', old_string: 'x', new_string: 'y' }, { status: 'error', error: 'no match' })])
    expect(summary.additions).toBe(0)
  })

  it('keeps a file name that leads the sentence as it is (a wording that puts it first)', () => {
    withWording({ 'turnCard.summary.readFile': '{{file}} gelesen', 'turnCard.summary.ranCommand': 'einen Befehl ausgeführt' }, () => {
      expect(summarizeWorkLog([step('Read', { file_path: '/p/math.js' })]).text).toBe('math.js gelesen')
      expect(summarizeWorkLog([step('Bash', { command: 'ls' })]).text).toBe('Einen Befehl ausgeführt')
    })
  })
})

// A row repeated a step up to four times: "Add modulo test · math.test.js · Add test for modulo ·
// test/math.test.js". Claude Code lists "Edited math.test.js".
describe('describeStep: one line per step', () => {
  it('says what a finished step did and which file it named', () => {
    expect(describeStep(step('Read', { file_path: '/p/src/math.js' }, { intent: 'Read current file' }))).toEqual({ text: 'Read math.js', target: 'math.js' })
    expect(describeStep(step('Edit', { file_path: '/p/test/math.test.js' }))).toEqual({ text: 'Edited math.test.js', target: 'math.test.js' })
    expect(describeStep(step('write', { file_path: '/p/package.json' }))).toEqual({ text: 'Wrote package.json', target: 'package.json' })
    expect(describeStep(step('Grep', { pattern: 'clearDone' }))).toEqual({ text: 'Searched for clearDone', target: 'clearDone' })
  })

  it("is a command's own description, else the command", () => {
    expect(describeStep(step('Bash', { command: 'npm test', description: 'verify modulo and existing tests pass' }))).toEqual({ text: 'Verify modulo and existing tests pass' })
    expect(describeStep(step('Bash', { command: 'npm test' }))).toEqual({ text: 'Ran npm test', target: 'npm test' })
  })

  it('is in the present tense while the step runs', () => {
    expect(describeStep(step('Edit', { file_path: '/p/a.js' }, { status: 'running' }))).toEqual({ text: 'Editing a.js', target: 'a.js' })
  })

  it('falls back to the intent, then the tool, for other tools', () => {
    expect(describeStep(step('TodoWrite', {})).text).toBe('Updated the to-do list')
    expect(describeStep(step('set_session_labels', {}, { intent: 'label this chat' })).text).toBe('Label this chat')
  })

  it('keeps a file name that leads the sentence as it is (a wording that puts it first)', () => {
    withWording({ 'turnCard.summary.readFile': '{{file}} gelesen' }, () => {
      expect(describeStep(step('Read', { file_path: '/p/math.js' }))).toEqual({ text: 'math.js gelesen', target: 'math.js' })
    })
  })
})

// The changes card under the answer ("Edited 2 files", a row per file), as in Claude Code
describe('turnFileChanges', () => {
  it('lists each changed file once, largest change first, and leaves out failed edits', () => {
    const files = turnFileChanges([
      step('Edit', { file_path: '/p/src/math.js', old_string: 'a', new_string: 'b' }),
      step('Read', { file_path: '/p/src/math.js' }),
      step('Edit', { file_path: '/p/test/math.test.js', old_string: 'a', new_string: 'a\nb\nc\nd\ne\nf' }),
      step('Edit', { file_path: '/p/src/math.js', old_string: 'c', new_string: 'd' }),
      step('Edit', { file_path: '/p/broken.js', old_string: 'x', new_string: 'y' }, { status: 'error', error: 'no match' }),
    ])
    expect(files.map(f => f.name)).toEqual(['math.test.js', 'math.js'])
    expect(files.every(f => f.edited)).toBe(true)
    const one = computeEditWriteDiffStats('Edit', { old_string: 'a', new_string: 'b' })!
    expect(files[1]!.additions).toBe(2 * one.additions)
  })

  it('leaves out an edit that still waits, as in Supervised mode for the review of the one before', () => {
    const files = turnFileChanges([
      step('Edit', { file_path: '/p/one.js', old_string: 'a', new_string: 'b' }),
      step('Edit', { file_path: '/p/two.js', old_string: 'a', new_string: 'b' }, { status: 'running' }),
      step('Write', { file_path: '/p/three.js', content: 'a' }, { status: 'pending' }),
    ])
    expect(files.map(f => f.name)).toEqual(['one.js'])
  })

  it('marks a file written whole as not only edited ("Changed", not "Edited")', () => {
    const [file] = turnFileChanges([step('Write', { file_path: '/p/README.md', content: '# Hi\n' })])
    expect(file!.edited).toBe(false)
  })

  // UI Designer wrote its preview and fixed it twice: "+705 −9" for a new file of 693 lines
  it('counts a file the turn created as it ended up, its edits replayed on the written text', () => {
    const written = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
    const [file] = turnFileChanges([
      step('Write', { file_path: '/p/ui/preview.html', content: written }),
      // Pi's edit: two replacements, one of them removing a line
      step('Edit', { file_path: '/p/ui/preview.html', edits: [{ oldText: 'line 2\n', newText: 'line two\n' }, { oldText: 'line 4\nline 5\n', newText: 'line 4-5\n' }], old_string: 'line 2\n', new_string: 'line two\n' }),
      step('Edit', { file_path: '/p/ui/preview.html', old_string: 'line 9', new_string: 'line nine' }),
    ])
    expect(file).toMatchObject({ additions: 9, deletions: 0, edited: false })
  })

  it('adds up the steps when an edit cannot be replayed, or the file was there before', () => {
    const created = [
      step('Write', { file_path: '/p/a.txt', content: 'a\nb\n' }),
      step('Edit', { file_path: '/p/a.txt', old_string: 'not there', new_string: 'x' }),
    ]
    const summed = computeEditWriteDiffStats('Write', { content: 'a\nb\n' })!.additions + computeEditWriteDiffStats('Edit', { old_string: 'not there', new_string: 'x' })!.additions
    expect(turnFileChanges(created)[0]!.additions).toBe(summed)
    // A rewrite measured against the file as it was, then an edit: not a new file
    const rewritten = [
      step('Write', { file_path: '/p/b.txt', content: 'a\nb\n' }, { diffStats: { additions: 2, deletions: 5 } }),
      step('Edit', { file_path: '/p/b.txt', old_string: 'a', new_string: 'c' }),
    ]
    expect(turnFileChanges(rewritten)[0]).toMatchObject({ deletions: 5 + computeEditWriteDiffStats('Edit', { old_string: 'a', new_string: 'c' })!.deletions })
  })

  it('counts an edit whose text stops in the middle of the file as the diff of the file does', () => {
    const edit = (old_string: string, new_string: string) => computeEditWriteDiffStats('Edit', { old_string, new_string })
    expect(edit('return x', 'return x\n\ndef y():\n    pass')).toEqual({ additions: 3, deletions: 0 })
    expect(edit('return x\n\n# a remark', 'return x')).toEqual({ additions: 0, deletions: 2 })
    expect(edit('import a', 'import a, b')).toEqual({ additions: 1, deletions: 1 })
    expect(edit('# a remark\n', '')).toEqual({ additions: 0, deletions: 1 })
  })

  it("counts every replacement of a Pi edit, not only the first", () => {
    const first = computeEditWriteDiffStats('Edit', { old_string: 'a', new_string: 'b' })!
    const pi = computeEditWriteDiffStats('Edit', { edits: [{ oldText: 'a', newText: 'b' }, { oldText: 'c', newText: 'd' }, { oldText: 'e', newText: 'f' }], old_string: 'a', new_string: 'b' })!
    expect(pi).toEqual({ additions: 3 * first.additions, deletions: 3 * first.deletions })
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

  it('names no step once they have all finished: the agent is thinking, and the line says so', () => {
    const activities = [step('Read', { file_path: '/p/a.js' }), step('Edit', { file_path: '/p/b.js' })]
    expect(currentActivity(activities)).toBeUndefined()
    expect(currentActivity([{ id: 'x', type: 'intermediate', status: 'completed', content: 'hi', timestamp: 1 }])).toBeUndefined()
  })
})

describe("the names of the agent's tools", () => {
  it("says the app's own tools in words, and a source's tool by the source", () => {
    expect(summarizeWorkLog([step('mcp__session__report_to_project', {})]).text).toBe('Used Report to Workstream')
    expect(summarizeWorkLog([step('mcp__session__recommend_setup', {})]).text).toBe('Used Recommend Setup')
    expect(summarizeWorkLog([step('mcp__npm__api_npm', {}, { toolDisplayMeta: { displayName: 'npm Registry', category: 'source' } })]).text).toBe('Used npm Registry')
    expect(getToolDisplayName('_bash')).toBe('Bash')
    // Another server's tool keeps the name its server gave it
    expect(getToolDisplayName('mcp__my_desk__token_check')).toBe('token_check')
    expect(getToolDisplayName('WebFetch')).toBe('WebFetch')
  })

  it('names the server of a tool that is not the app\'s own on a permission request', () => {
    expect(permissionToolName('mcp__session__dev_server')).toBe('Dev Server')
    expect(permissionToolName('mcp__freeze-desk__token_check')).toBe('token_check (freeze-desk)')
    expect(permissionToolName('Bash')).toBe('Bash')
  })
})

describe('a long command cut to one line', () => {
  it('never ends in half an emoji', () => {
    for (let before = 40; before < 65; before++) {
      const line = describeActivityNow(step('Bash', { command: `${'x'.repeat(before)}💳💳💳${'y'.repeat(40)}` }, { status: 'running' }))
      expect(line).toContain('…')
      expect(line.isWellFormed()).toBe(true)
    }
  })
})
