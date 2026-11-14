import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changeStats, toolCallChangeStats } from '../change-stats.ts'
import { getFileBaselinesDir, toolCallIdToFileName, type FileBaseline } from '../file-baselines.ts'

// Refactor mode rewrote a 39-line orders.js with Write: the card read "orders.js +49", every
// written line counted as added. Claude Code shows the real difference.
describe('changeStats', () => {
  it('counts the lines really added and removed', () => {
    expect(changeStats('a\nb\nc\n', 'a\nB\nc\nd\n')).toEqual({ additions: 2, deletions: 1 })
    expect(changeStats('same\n', 'same\n')).toEqual({ additions: 0, deletions: 0 })
  })
})

describe('toolCallChangeStats', () => {
  let session: string
  let work: string
  beforeEach(() => {
    session = mkdtempSync(join(tmpdir(), 'change-stats-'))
    work = join(session, 'work')
    mkdirSync(getFileBaselinesDir(session), { recursive: true })
    mkdirSync(work)
  })
  afterEach(() => rmSync(session, { recursive: true, force: true }))

  const baseline = (toolCallId: string, filePath: string, content: string | null, existed = true) => {
    const record: FileBaseline = { version: 1, toolCallId, toolName: 'Write', filePath, existed, content, capturedAt: 1 }
    writeFileSync(join(getFileBaselinesDir(session), toolCallIdToFileName(toolCallId)), JSON.stringify(record))
  }

  it('compares a rewrite with the file as it was before the call', async () => {
    const file = join(work, 'orders.js')
    baseline('call_1', file, 'var a = 1\nvar b = 2\nkeep\n')
    expect(await toolCallChangeStats(session, 'call_1', 'Write', { file_path: file, content: 'const a = 1\nconst b = 2\nkeep\n' }))
      .toEqual({ additions: 2, deletions: 2 })
  })

  it('reads a MultiEdit result from the file it left', async () => {
    const file = join(work, 'm.js')
    baseline('call_2', file, 'one\ntwo\n')
    writeFileSync(file, 'one\n2\nthree\n')
    expect(await toolCallChangeStats(session, 'call_2', 'MultiEdit', { file_path: file })).toEqual({ additions: 2, deletions: 1 })
  })

  it('leaves new files, Edit calls and calls without a baseline to the transcript', async () => {
    baseline('call_3', join(work, 'new.js'), null, false)
    expect(await toolCallChangeStats(session, 'call_3', 'Write', { content: 'x\n' })).toBeNull()
    expect(await toolCallChangeStats(session, 'call_1', 'Edit', { old_string: 'a', new_string: 'b' })).toBeNull()
    expect(await toolCallChangeStats(session, 'missing', 'Write', { content: 'x\n' })).toBeNull()
  })
})
