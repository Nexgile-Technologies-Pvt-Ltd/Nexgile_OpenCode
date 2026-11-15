import { describe, expect, it } from 'bun:test'
import { DEFAULT_MODES, resolveSessionMode } from '../builtin.ts'
import { evaluateModeToolUse, modeRunsOneCommandPerCall } from '../policy.ts'
import { modeForbidsUnprintedOutput, outputBlocksIn, unprintedOutputBlocks, unprintedOutputNote } from '../output-blocks.ts'

const mode = (slug: string) => {
  const found = DEFAULT_MODES.find(m => m.slug === slug)
  if (!found) throw new Error(`no mode ${slug}`)
  return found
}

// Doc Gen ran `node --version; echo "---"; node --test 2>&1 | tail -n 20` as one call, and Refactor
// and Test Gen led with `cd … &&`, though their instructions say one command per call.
describe('one command per call', () => {
  it('is read from the instructions of the modes that have the rule', () => {
    for (const slug of ['refactor', 'testgen', 'docgen', 'security', 'devops', 'tester', 'dev']) {
      expect(modeRunsOneCommandPerCall(mode(slug))).toBe(true)
    }
    // Worded with the tool's name: "one per `execute_command` call", "one `git` or `gh` command per…"
    for (const slug of ['code-reviewer', 'docs-extractor', 'issue-investigator']) {
      expect(modeRunsOneCommandPerCall(mode(slug))).toBe(true)
    }
    // Code Reviewer ran `git ls-files | head -50`, though its rules say no pipes
    const piped = evaluateModeToolUse(mode('code-reviewer'), 'Bash', { command: 'git ls-files | head -50' })
    expect(piped.type === 'block' && piped.reason).toContain('Code Reviewer mode runs one command per call')
    expect(evaluateModeToolUse(mode('code-reviewer'), 'Bash', { command: 'git diff --staged --stat' })).toEqual({ type: 'allow' })
    for (const slug of ['code', 'chat', 'debug', 'plan']) {
      expect(modeRunsOneCommandPerCall(resolveSessionMode(slug))).toBe(false)
    }
  })

  it('refuses a chained or piped line and lets a single command through', () => {
    const docgen = mode('docgen')
    const chained = evaluateModeToolUse(docgen, 'Bash', { command: 'node --version; echo "---"; node --test 2>&1 | tail -n 20' })
    expect(chained.type).toBe('block')
    expect(chained.type === 'block' && chained.reason).toContain('Doc Gen mode runs one command per call, and this line runs 4')
    expect(evaluateModeToolUse(mode('refactor'), 'Bash', { command: 'cd "C:/work/demo" && npm test' }).type).toBe('block')
    expect(evaluateModeToolUse(docgen, 'Bash', { command: 'npm view nx-tiny-todo version 2>&1 | head -n 5' }).type).toBe('block')

    for (const command of ['npm test', 'node --test 2>&1', 'git --no-pager log --format="%h %cs %s"', 'echo "a && b; c | d"', "git commit -F - <<'EOF'\nfix: a; b && c\nEOF"]) {
      expect(evaluateModeToolUse(docgen, 'Bash', { command })).toEqual({ type: 'allow' })
    }
  })

  it('is about the shell tools: a dev server may be started with a variable set first', () => {
    const testgen = mode('testgen')
    const start = { action: 'start', command: '$env:PORT=3100; npm start' }
    expect(evaluateModeToolUse(testgen, 'mcp__session__dev_server', start)).toEqual({ type: 'allow' })
    expect(evaluateModeToolUse(testgen, 'PowerShell', { command: '$env:PORT=3100; npm start' }).type).toBe('block')
    expect(evaluateModeToolUse(testgen, 'bash', { command: 'npm test && npm run lint' }).type).toBe('block')
  })

  it('leaves Code mode alone', () => {
    expect(evaluateModeToolUse(resolveSessionMode('code'), 'Bash', { command: 'npm install && npm test' })).toEqual({ type: 'allow' })
  })

  it('no mode with the rule tells the agent to run a chained command itself', () => {
    const covered = DEFAULT_MODES.filter(modeRunsOneCommandPerCall)
    expect(covered.length).toBeGreaterThan(10)
    for (const m of covered) {
      const text = `${m.roleDefinition}\n${m.customInstructions ?? ''}`
      for (const [, command] of text.matchAll(/`((?:npm|npx|git|gh|node|pytest|go|cargo|dotnet) [^`\n]{1,200})`/g)) {
        expect({ mode: m.slug, command, decision: evaluateModeToolUse(m, 'Bash', { command: command! }).type }).toEqual({ mode: m.slug, command, decision: 'allow' })
      }
    }
  })
})

// Doc Gen's README showed what `todo list` prints ("1. [ ] Buy milk / 2. [x] Call Sam") though no
// command had run it, in an order the code does not produce.
describe('output blocks no command printed', () => {
  const readme = [
    '# nx-tiny-todo',
    '',
    '```bash',
    'todo list',
    '```',
    '',
    '`todo list` prints one line per item:',
    '',
    '```text',
    '1. [ ] Buy milk',
    '2. [x] Call Sam',
    '```',
    '',
    '```console',
    '$ node --version',
    'v22.11.0',
    '```',
    '',
    '```text',
    'output not shown: not run',
    '```',
    '',
    '```',
    '.',
    '├── bin/',
    '```',
  ].join('\r\n')

  it('is a rule of Doc Gen only', () => {
    expect(modeForbidsUnprintedOutput(mode('docgen'))).toBe(true)
    expect(modeForbidsUnprintedOutput(mode('testgen'))).toBe(false)
    expect(modeForbidsUnprintedOutput(resolveSessionMode('code'))).toBe(false)
  })

  it('counts only blocks fenced as output, not code, diagrams or trees', () => {
    expect(outputBlocksIn('README.md', readme).map(b => [b.language, b.line])).toEqual([['text', 9], ['console', 14], ['text', 19]])
  })

  // The second run fenced its output with a bare ``` after "`list` prints:" and after the command block
  it('counts a bare block that "prints:" introduces or that follows a command block, not a tree after a heading', () => {
    const doc = [
      '```bash',
      'node bin/todo.js',
      '```',
      '',
      '```',
      'Usage: todo add <text> | todo done <number> | todo list',
      '```',
      '',
      'With no items saved yet, `list` prints:',
      '',
      '```',
      'Nothing to do.',
      '```',
      '',
      '## Project Structure',
      '',
      '```',
      'bin/todo.js          CLI entry point',
      '```',
      '',
      'The data flows like this:',
      '',
      '```',
      'argv -> store -> stdout',
      '```',
    ].join('\n')
    expect(outputBlocksIn('README.md', doc).map(b => [b.language, b.line])).toEqual([['', 5], ['', 11]])
    const blocks = unprintedOutputBlocks([{ path: 'README.md', content: doc }], ['Nothing to do.\n'])
    expect(blocks.map(b => b.line)).toEqual([5])
    expect(unprintedOutputNote(blocks)).toContain('- README.md, line 5 (a block with no language): Usage: todo add')
  })

  it('lists the blocks no command printed, with their file and line', () => {
    const printed = ['$ node --version\nv22.11.0\n']
    const blocks = unprintedOutputBlocks([{ path: 'README.md', content: readme }], printed)
    expect(blocks.map(b => b.line)).toEqual([9])
    const note = unprintedOutputNote(blocks)
    expect(note).toContain('- README.md, line 9 (```text): 1. [ ] Buy milk')
    expect(note).toContain('output not shown: not run')
  })

  // A later chat added an Examples section, and the check listed the Usage block an earlier chat had
  // written (after running the command) as this request's
  it('leaves out blocks the file already had before the request changed it', () => {
    const before = readme.split('\r\n').slice(0, 13).join('\n')
    expect(unprintedOutputBlocks([{ path: 'README.md', content: readme, before }], []).map(b => b.line)).toEqual([14])
    expect(unprintedOutputBlocks([{ path: 'README.md', content: readme, before: null }], []).map(b => b.line)).toEqual([9, 14])
  })

  it('accepts output a command printed, whatever its line endings and trailing spaces', () => {
    const printed = ['TAP version 13\r\n1. [ ] Buy milk   \r\n2. [x] Call Sam\r\n# pass 2']
    expect(unprintedOutputBlocks([{ path: 'README.md', content: readme }], [...printed, 'v22.11.0', '$ node --version\nv22.11.0'])).toEqual([])
  })
})
