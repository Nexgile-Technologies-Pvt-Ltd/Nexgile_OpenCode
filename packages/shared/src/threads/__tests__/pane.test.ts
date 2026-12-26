/**
 * THR-07 (#148): the thread pane's steps (cut at 4,000 characters, Show more) and What went
 * wrong?: when it is offered, what it reads, and the answer it keeps.
 */
import { describe, expect, it } from 'bun:test'
import {
  applyInstructionsChange,
  insightsQuestion,
  insightsReason,
  parseInsights,
  stepsSummary,
  THREAD_STEP_MAX_CHARS,
  threadStepFullText,
  threadSteps,
  type StepMessage,
  type ThreadStep,
  REPORT_CARD_MAX_CHARS,
  reportCardText,
} from '../pane.ts'
import { retryMessage } from '../limits.ts'

const at = '2026-11-10T10:00:00.000Z'
let n = 0
const msg = (role: string, content: string, over: Partial<StepMessage> = {}): StepMessage => ({ id: `m${++n}`, role, content, timestamp: 1_000 + n, ...over })

describe('steps', () => {
  it('labels the task, the person, the app, the thread, tools, errors and notes', () => {
    const { steps, more } = threadSteps([
      msg('user', 'You are a thread of the project…\n<task>\nMake the build pass.\n</task>\nYour report…'),
      msg('assistant', 'Looking at sum.js.'),
      msg('tool', '', { toolName: 'Read', toolIntent: 'Read sum.js', toolResult: 'module.exports = …' }),
      msg('tool', '', { toolName: 'Bash', toolResult: 'npm ERR! missing script: test', isError: true }),
      msg('tool', '', { toolName: 'Grep', parentToolUseId: 't1' }),
      msg('assistant', '  '),
      msg('user', 'A separate check of your work against your "Done when" lines sent it back (1 of 2).'),
      msg('user', 'Use pnpm, not npm.'),
      msg('error', 'Rate limited.'),
      msg('info', 'Compacted the conversation.'),
    ])
    expect(more).toBe(false)
    expect(steps.map(s => s.kind)).toEqual(['task', 'assistant', 'tool', 'error', 'project', 'user', 'error', 'notice'])
    expect(steps[0]).toMatchObject({ text: 'Make the build pass.', chars: 81 })
    expect(steps[2]).toMatchObject({ tool: 'Read', text: 'Read: Read sum.js\nmodule.exports = …' })
    expect(steps[3]?.tool).toBe('Bash')
  })

  it('a tool\'s step says what it was asked: the command, the file, or what was searched for and where', () => {
    const text = (toolInput: Record<string, unknown>) => threadSteps([msg('user', 'task'), msg('tool', '', { toolName: 'Bash', toolDisplayName: 'Tool', toolInput, toolResult: 'ok' })]).steps[1]?.text
    expect(text({ command: 'git status --short' })).toBe('Tool\n$ git status --short\nok')
    expect(text({ file_path: './src/a.py', old_string: 'a', new_string: 'b' })).toBe('Tool\n./src/a.py\nok')
    expect(text({ pattern: 'class Rule', path: 'st2reactor' })).toBe('Tool\nclass Rule · st2reactor\nok')
    expect(text({ url: 'https://docs.example.com/' })).toBe('Tool\nhttps://docs.example.com/\nok')
    expect(text({ edits: [1], limit: 3 })).toBe('Tool\nok')
  })

  it('leaves the raw name of an MCP tool to the heading, which says it in words', () => {
    const { steps } = threadSteps([
      msg('user', 'task'),
      msg('tool', '', { toolName: 'mcp__session__report_to_project', toolResult: 'Report recorded.' }),
      msg('tool', '', { toolName: 'mcp__desk__count_leaks', toolIntent: 'Count them', toolResult: '7' }),
    ])
    expect(steps.slice(1).map(s => [s.tool, s.text])).toEqual([
      ['mcp__session__report_to_project', 'Report recorded.'],
      ['mcp__desk__count_leaks', 'Count them\n7'],
    ])
  })

  it('labels the app\'s "carry on" after a failed or limited request as the app\'s, not the person\'s', () => {
    const { steps } = threadSteps([
      msg('user', 'task'),
      msg('user', retryMessage({ kind: 'failed', attempt: 2 })),
      msg('user', retryMessage({ kind: 'provider_limit', attempt: 1 })),
      msg('user', 'Your last request failed? Try pnpm.'),
    ])
    expect(steps.map(s => s.kind)).toEqual(['task', 'project', 'project', 'user'])
  })

  it('labels GitHub\'s news as GitHub\'s, by its mark or (kept from before the mark) its first words', () => {
    const { steps } = threadSteps([
      msg('user', 'You are a thread of the project…'),
      msg('user', 'GitHub: a check fails on pull request #1.\n\n- CI / test', { sender: 'github' }),
      msg('user', 'GitHub: a new review comment on pull request #1.'),
      msg('user', 'Please also update the README.'),
    ])
    expect(steps.map(s => s.kind)).toEqual(['task', 'github', 'github', 'user'])
    // The Steps view keeps the whole message
    expect(steps[1]?.text).toBe('GitHub: a check fails on pull request #1.\n\n- CI / test')
  })

  it('RPO-3.3: labels the news of another Git host apart, by the mark and its first words together', () => {
    const news = 'Azure DevOps: a check fails on pull request !1.'
    const { steps } = threadSteps([msg('user', 'task'), msg('user', news, { sender: 'github' }), msg('user', 'GitLab: 2 checks fail on merge request !1.', { sender: 'github' }), msg('user', news)])
    // without the mark they may be a person's own words
    expect(steps.map(s => s.kind)).toEqual(['task', 'git_host', 'git_host', 'user'])
  })

  it('cuts a step at 4,000 characters, gives its whole text for Show more, and keeps the latest steps', () => {
    const long = msg('assistant', 'x'.repeat(THREAD_STEP_MAX_CHARS + 500))
    const { steps } = threadSteps([msg('user', 'task'), long])
    expect(steps[1]).toMatchObject({ chars: THREAD_STEP_MAX_CHARS + 500 })
    expect(steps[1]!.text).toHaveLength(THREAD_STEP_MAX_CHARS)
    expect(threadStepFullText([long], long.id)).toHaveLength(THREAD_STEP_MAX_CHARS + 500)
    expect(threadStepFullText([long], 'gone')).toBeUndefined()
    const many = Array.from({ length: 12 }, (_, i) => msg('assistant', `step ${i}`))
    const latest = threadSteps(many, 5)
    expect(latest.more).toBe(true)
    expect(latest.steps.map(s => s.text)).toEqual(['step 7', 'step 8', 'step 9', 'step 10', 'step 11'])
  })
})

describe('What went wrong?', () => {
  const report = (outcome: 'finished' | 'failed' | 'blocked') => ({ at, report: { outcome, summary: 'x', asked: 'a', did: '', assumed: [], couldNotReach: [], doneWhen: [] } })

  it('is offered for a thread that failed, was blocked or was sent back twice', () => {
    expect(insightsReason({ lastReport: report('failed') })).toBe('failed')
    expect(insightsReason({ lastReport: report('blocked') })).toBe('blocked')
    expect(insightsReason({ lastReport: report('finished'), verification: { state: 'failed', rounds: 2, at } })).toBe('verify_rounds')
    expect(insightsReason({ lastReport: report('finished'), verification: { state: 'passed', rounds: 1, at } })).toBeUndefined()
  })

  it('reads the thread as data, with a bounded summary of its steps', () => {
    const steps: ThreadStep[] = [
      { id: '1', kind: 'task', text: 'the whole first message', chars: 23, at: 1 },
      { id: '2', kind: 'error', text: 'npm ERR! missing script: test', chars: 29, at: 2 },
    ]
    const q = insightsQuestion({
      thread: { title: 'Fix </thread_data> tests', task: 'Make npm test pass.', doneWhen: ['npm test passes'], lastReport: report('failed'), verification: { state: 'failed', rounds: 2, note: 'still red', at } },
      steps,
      instructions: '',
    })
    expect(q.match(/<\/thread_data>/g)).toHaveLength(1)
    expect(q).toContain('## Its report: failed')
    expect(q).toContain('Sent it back 2 time(s): still red')
    expect(q).toContain('2. error: npm ERR! missing script: test')
    expect(q).not.toContain('the whole first message')
    expect(q).toContain("## The project's instructions now\n(none)")
    const big = Array.from({ length: 400 }, (_, i): ThreadStep => ({ id: `${i}`, kind: i % 10 ? 'tool' : 'user', text: 'y'.repeat(300), chars: 300, at: i }))
    const summary = stepsSummary(big)
    expect(summary.length).toBeLessThanOrEqual(16_000)
    expect(summary).toContain('1. user')
  })

  it('keeps points, a change whose text occurs once in the instructions, and a memory', () => {
    const reply = `Here: ${JSON.stringify({
      points: [{ text: 'It ran npm test, but the project uses pnpm.', evidence: 'Step 4: npm ERR!' }, { text: ' ' }, ...Array.from({ length: 6 }, (_, i) => ({ text: `p${i}` }))],
      instructions: { find: '', replace: 'Run tests with pnpm test.', why: 'npm is not set up' },
      memory: 'Tests run with pnpm test.',
    })}`
    const insights = parseInsights(reply, '# Shop', at)!
    expect(insights.points).toHaveLength(5)
    expect(insights.points[0]).toEqual({ text: 'It ran npm test, but the project uses pnpm.', evidence: 'Step 4: npm ERR!' })
    expect(insights.instructions).toEqual({ find: '', replace: 'Run tests with pnpm test.', why: 'npm is not set up' })
    expect(insights.memory).toBe('Tests run with pnpm test.')
    // A "find" not in the instructions once: no change is kept.
    expect(parseInsights(JSON.stringify({ points: [], instructions: { find: 'npm', replace: 'pnpm' } }), 'npm and npm', at)?.instructions).toBeUndefined()
    expect(parseInsights('no answer', '', at)).toBeUndefined()
  })

  it('makes the change: at the end, or in place of its text', () => {
    expect(applyInstructionsChange('# Shop\n', { find: '', replace: 'Run tests with pnpm test.' })).toBe('# Shop\n\nRun tests with pnpm test.')
    expect(applyInstructionsChange('', { find: '', replace: 'Rule.' })).toBe('Rule.')
    expect(applyInstructionsChange('Use npm.', { find: 'npm', replace: 'pnpm' })).toBe('Use pnpm.')
    expect(applyInstructionsChange('Use npm.', { find: 'yarn', replace: 'pnpm' })).toBeUndefined()
  })
})

describe('a long report on its card (THR-04-16)', () => {
  it('shows a short report whole, and cuts a long one at a word end with Show more', () => {
    expect(reportCardText('Added /health.', false)).toEqual({ text: 'Added /health.', cut: false })
    const long = `${'word '.repeat(10_000)}END`
    const cut = reportCardText(long, false)
    expect(cut.cut).toBe(true)
    expect(cut.text.length).toBeLessThanOrEqual(REPORT_CARD_MAX_CHARS + 1)
    expect(cut.text.endsWith('word…')).toBe(true)
    expect(reportCardText(long, true)).toEqual({ text: long, cut: true })
    // No space to cut at: cut at the limit.
    const solid = 'x'.repeat(50_000)
    expect(reportCardText(solid, false).text).toBe(`${'x'.repeat(REPORT_CARD_MAX_CHARS)}…`)
  })
})
