/**
 * A report answers a thread's "Done when" lines in its own words: quotes, backticks, a list mark or
 * a full stop may come and go. The card still finds the answer for each line, so a finished thread
 * that met every line does not drop from 3/3 to 2/3.
 */
import { describe, expect, it } from 'bun:test'
import { doneWhenKey, reportedDoneWhen } from '../verify.ts'

describe('doneWhenKey', () => {
  it('reads past quotes, backticks, list marks, spacing, case and a closing stop', () => {
    expect(doneWhenKey('History rendered as "expression = result"')).toBe(doneWhenKey('history rendered as expression = result'))
    expect(doneWhenKey('Server runs with `python3 backend/server.py`')).toBe(doneWhenKey('Server runs with python3 backend/server.py.'))
    expect(doneWhenKey('- sin(30)  gives 0.5')).toBe('sin(30) gives 0.5')
    expect(doneWhenKey('2. Tests pass;')).toBe('tests pass')
  })

  it('keeps the words that make lines different', () => {
    expect(doneWhenKey('sin(30) gives 0.5')).not.toBe(doneWhenKey('cos(60) gives 0.5'))
  })
})

describe('reportedDoneWhen', () => {
  const lines = [
    'index.html exists',
    'History rendered as "expression = result"',
    'Runs with `python3 backend/server.py`',
  ]

  it('takes the line with the same text first', () => {
    const reported = [{ line: 'index.html exists', met: true }, { line: 'index.html exists.', met: false }]
    expect(reportedDoneWhen(lines, 0, reported)?.met).toBe(true)
  })

  it('finds a reworded line by its words (the 3/3 → 2/3 case)', () => {
    const reported = [
      { line: 'Runs with python3 backend/server.py', met: true },
      { line: 'index.html exists', met: true },
      { line: 'History rendered as expression = result', met: true },
    ]
    expect(lines.map((_, i) => reportedDoneWhen(lines, i, reported)?.met)).toEqual([true, true, true])
  })

  it('falls back to the same place when the report answers as many lines, else to nothing', () => {
    const rewritten = [{ line: 'a', met: true }, { line: 'b', met: false }, { line: 'c', met: true }]
    expect(reportedDoneWhen(lines, 1, rewritten)?.met).toBe(false)
    expect(reportedDoneWhen(lines, 1, rewritten.slice(0, 2))).toBeUndefined()
    expect(reportedDoneWhen(lines, 5, rewritten)).toBeUndefined()
  })

  it('does not guess between two lines that read the same', () => {
    const reported = [{ line: 'Tests pass', met: true }, { line: '`tests pass`', met: false }, { line: 'x', met: true }, { line: 'y', met: true }]
    expect(reportedDoneWhen(['tests pass.', 'z'], 0, reported)).toBeUndefined()
  })
})

describe('the thread pane\'s steps', () => {
  it('shows the coordinator\'s, a thread\'s and the app\'s words as the project\'s, never the person\'s', async () => {
    const { threadSteps } = await import('../pane.ts')
    const steps = threadSteps([
      { id: '1', role: 'user', content: 'brief', timestamp: 1 },
      { id: '2', role: 'user', content: 'A note', timestamp: 2, sender: 'coordinator' },
      { id: '3', role: 'user', content: 'From Backend', timestamp: 3, sender: 'thread' },
      { id: '4', role: 'user', content: 'Your checklist', timestamp: 4, sender: 'app' },
      { id: '5', role: 'user', content: 'side by side please', timestamp: 5 },
    ]).steps
    expect(steps.map(s => s.kind)).toEqual(['task', 'project', 'project', 'project', 'user'])
  })
})
