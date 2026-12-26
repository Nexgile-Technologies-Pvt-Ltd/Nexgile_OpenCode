/** RPO-15: the lines that say what a value counts that differs between a product and its fork (uses.ts). */
import { describe, expect, test } from 'bun:test'
import { differencesOfCell } from '../reading.ts'
import type { ReadPair } from '../cells.ts'
import { USES, usesOfChanged } from '../uses.ts'

const QUIET = [
  'QUIET_FROM = datetime.time(22, 0)',
  'MAX_WAITING = 250',
  '',
  ...Array.from({ length: 12 }, (_, i) => `# line ${i}`),
  'def can_wait(waiting):',
  '    return len(waiting) < MAX_WAITING - 1',
]
const forked = (lines: readonly string[]) => lines.map((l) => l.replace('250', '40'))
const hunk = { lines: ['-MAX_WAITING = 250', '+MAX_WAITING = 40'], numbers: [[2, null], [null, 2]] as Array<[number | null, number | null]> }

describe('the uses of a name whose value differs', () => {
  test('are found below, with their numbers on both sides', () => {
    expect(usesOfChanged(QUIET, ['# moved', ...forked(QUIET)], [{ ...hunk, numbers: [[2, null], [null, 3]] }])).toEqual([{ line: '    return len(waiting) < MAX_WAITING - 1', numbers: [17, 18] }])
  })

  test('are whole words, in the languages of old systems too, and never lines that a hunk shows', () => {
    const of = (gives: string, ...uses: string[]) => usesOfChanged([gives, ...uses], [gives, ...uses], [{ lines: [`-${gives}`], numbers: [[1, 1]] }]).map((u) => u.line)
    expect(of('  const maxDays: number = 14', 'if (days > maxDays) stop()', 'if (days > maxDaysOpen) stop()')).toEqual(['if (days > maxDays) stop()'])
    expect(of('       05 WS-MAX-WAITING PIC 9(3) VALUE 40.', '           IF WS-WAITING > WS-MAX-WAITING', '           MOVE X TO WS-MAX-WAITING-OLD')).toEqual(['           IF WS-WAITING > WS-MAX-WAITING'])
    expect(of('if (amount == limit) stop()', 'amount = limit')).toEqual([])
    expect(of('list.map((entry) => entry)', 'entry')).toEqual([])
    expect(usesOfChanged(['limit = 1', 'use(limit)'], ['limit = 2', 'use(limit)'], [{ lines: ['-limit = 1', '+limit = 2', ' use(limit)'], numbers: [[1, null], [null, 1], [2, 2]] }])).toEqual([])
  })

  test('are a few of each name', () => {
    const lines = ['limit = 1', ...Array.from({ length: 50 }, (_, i) => `use${i}(limit)`)]
    expect(usesOfChanged(lines, lines, [{ lines: ['-limit = 1'], numbers: [[1, 1]] }])).toHaveLength(USES.ofName)
  })

  test('the agent gets them with the difference, with credentials masked', async () => {
    const line = `    page(MAX_WAITING, "ghp_${'a1B2'.repeat(9)}")`
    const before = [...QUIET, line]
    const pair: ReadPair = { path: 'trials/quiet.py', previousPath: 'trials/quiet.py', before, after: forked(before), file: { base: 'trials/quiet.py', fork: 'trials/quiet.py', cause: 'fork' }, unread: false }
    const { files } = await differencesOfCell([pair], { files: { same: 0, changed: 1, missing: 0, only: 0 } }, null)
    expect(files[0]!.uses!.map((u) => u.numbers)).toEqual([[17, 17], [18, 18]])
    expect(files[0]!.uses![0]!.line).toBe('    return len(waiting) < MAX_WAITING - 1')
    expect(files[0]!.uses![1]!.line).not.toContain('a1B2a1B2')
  })
})
