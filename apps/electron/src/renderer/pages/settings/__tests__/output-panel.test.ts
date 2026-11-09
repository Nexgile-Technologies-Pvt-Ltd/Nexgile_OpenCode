import { describe, expect, it } from 'bun:test'
import type { OutputLogEntry } from '@nexgile/shared/output-logs'
import { filterOutputLines, formatBytes, formatOutputLine, mergeOutputLines, outputSources } from '../output-panel'

const line = (seq: number, over: Partial<OutputLogEntry> = {}): OutputLogEntry => ({
  seq, ts: new Date(2026, 10, 9, 10, 0, 0, 5).getTime(), channel: 'mcp', level: 'info', source: 'linear', message: `m${seq}`, ...over,
})

describe('mergeOutputLines', () => {
  it('appends only newer lines and caps the list', () => {
    const current = [line(1), line(2)]
    expect(mergeOutputLines(current, [line(2), line(3)]).map(l => l.seq)).toEqual([1, 2, 3])
    expect(mergeOutputLines(current, [])).toBe(current)
    expect(mergeOutputLines(current, [line(1)])).toBe(current)
    expect(mergeOutputLines([line(1), line(2), line(3)], [line(4)], 2).map(l => l.seq)).toEqual([3, 4])
  })
})

describe('filterOutputLines', () => {
  const lines = [line(1), line(2, { source: 'github', level: 'error', message: 'Connection failed' }), line(3, { level: 'warn' })]
  it('filters by source, text and problems only', () => {
    expect(filterOutputLines(lines, { source: 'github', query: '', problemsOnly: false }).map(l => l.seq)).toEqual([2])
    expect(filterOutputLines(lines, { source: '', query: 'FAILED', problemsOnly: false }).map(l => l.seq)).toEqual([2])
    expect(filterOutputLines(lines, { source: '', query: 'git', problemsOnly: false }).map(l => l.seq)).toEqual([2])
    expect(filterOutputLines(lines, { source: '', query: '', problemsOnly: true }).map(l => l.seq)).toEqual([2, 3])
  })
  it('lists sources sorted and unique', () => {
    expect(outputSources(lines)).toEqual(['github', 'linear'])
  })
})

describe('formatting', () => {
  it('formats a line for Copy', () => {
    expect(formatOutputLine(line(1))).toBe('2026-11-09 10:00:00.005 [info] [linear] m1')
  })
  it('formats sizes', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB')
  })
})
