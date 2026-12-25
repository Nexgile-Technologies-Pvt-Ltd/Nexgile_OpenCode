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

  it('finds a criterion by its number when the report words it in its own way', () => {
    const criteria = [
      '1.1 (only this item\'s part: IOT-10 does the rest) WHEN a twin is retired THEN THE platform SHALL mark it.',
      '1.10 WHEN a twin is taken back THEN THE platform SHALL show it again.',
      '2.3 IF 30 days are over THEN THE platform SHALL refuse the request.',
    ]
    const reported = [
      { line: '7.1 THE platform SHALL keep a record.', met: true },
      { line: '1.10 (model part) WHEN a twin is taken back THEN it is shown again.', met: false },
      { line: '1.1 (model part) WHEN a twin is retired THEN THE platform SHALL mark it.', met: true },
      { line: '2.3 first half', met: true },
      { line: '2.3 second half', met: false },
    ]
    expect(criteria.map((_, i) => reportedDoneWhen(criteria, i, reported)?.met)).toEqual([true, false, undefined])
    // once the lines changed after the report, a number says nothing of the new words
    expect(reportedDoneWhen(criteria, 0, reported, false)).toBeUndefined()
    // two lines with one number: no guess
    expect(reportedDoneWhen(['1.1 one', '1.1 two'], 0, [{ line: '1.1 three', met: true }])).toBeUndefined()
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
