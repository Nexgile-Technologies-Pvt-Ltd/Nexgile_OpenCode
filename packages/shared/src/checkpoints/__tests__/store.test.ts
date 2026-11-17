/**
 * Checkpoint store and capture hook (KR-107 Restore, KR-108 Revert; baselines for #34).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  applyCheckpointRestore,
  beginCheckpointTurn,
  captureCheckpointForToolUse,
  captureFileBeforeEdit,
  clearActiveCheckpointTurn,
  deleteCheckpointTurns,
  getTurnBaseline,
  isValidCheckpointTurnId,
  listCheckpointTurnIds,
  listTurnFiles,
  markCheckpointTurnReverted,
  planCheckpointRestore,
  readCheckpointManifest,
  resolveEditedPaths,
  setActiveCheckpointTurn,
} from '../index.ts'

let root: string
let sessionPath: string
let work: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'checkpoints-test-'))
  sessionPath = join(root, 'session')
  work = join(root, 'work')
  mkdirSync(sessionPath, { recursive: true })
  mkdirSync(work, { recursive: true })
})

afterEach(() => {
  clearActiveCheckpointTurn('s1')
  rmSync(root, { recursive: true, force: true })
})

const read = (p: string) => readFileSync(p, 'utf-8')

/** Simulates one turn: capture before each write, then write (what the backends do). */
async function editInTurn(turnId: string, path: string, content: string) {
  await captureFileBeforeEdit(sessionPath, turnId, path, 'Write')
  writeFileSync(path, content)
}

describe('checkpoint store', () => {
  it('starts an empty checkpoint per prompt and lists it', async () => {
    await beginCheckpointTurn(sessionPath, 'msg-1')
    await beginCheckpointTurn(sessionPath, 'msg-1') // idempotent
    expect(await listCheckpointTurnIds(sessionPath)).toEqual(['msg-1'])
    const manifest = await readCheckpointManifest(sessionPath, 'msg-1')
    expect(manifest?.files).toEqual([])
    expect(existsSync(join(sessionPath, 'checkpoints', 'msg-1', 'manifest.json'))).toBe(true)
  })

  it('keeps the first snapshot of a file in a turn (the content before the turn)', async () => {
    const file = join(work, 'a.txt')
    writeFileSync(file, 'original')
    await editInTurn('msg-1', file, 'first edit')
    expect(await captureFileBeforeEdit(sessionPath, 'msg-1', file, 'Edit')).toBe('already')
    writeFileSync(file, 'second edit')

    const baseline = await getTurnBaseline(sessionPath, 'msg-1', file)
    expect(baseline && 'content' in baseline ? baseline.content.toString() : null).toBe('original')
    const files = await listTurnFiles(sessionPath, 'msg-1')
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ path: file, existed: true, tool: 'Write', size: 8 })
  })

  it('records files that did not exist and returns null for untouched files', async () => {
    const file = join(work, 'new.txt')
    await editInTurn('msg-1', file, 'created')
    expect(await getTurnBaseline(sessionPath, 'msg-1', file)).toEqual({ existed: false })
    expect(await getTurnBaseline(sessionPath, 'msg-1', join(work, 'other.txt'))).toBeNull()
  })

  it('skips files over the size cap and symlinks, and restore leaves them alone', async () => {
    const big = join(work, 'big.bin')
    writeFileSync(big, Buffer.alloc(64, 1))
    expect(await captureFileBeforeEdit(sessionPath, 'msg-1', big, 'Write', { maxBytes: 16 })).toBe('skipped')
    const target = join(work, 'target.txt')
    writeFileSync(target, 'target')
    const link = join(work, 'link.txt')
    symlinkSync(target, link)
    expect(await captureFileBeforeEdit(sessionPath, 'msg-1', link, 'Write')).toBe('skipped')

    const files = await listTurnFiles(sessionPath, 'msg-1')
    expect(files.map(f => f.skipped)).toEqual(['too_large', 'not_a_file'])
    writeFileSync(big, 'changed')
    const plan = await planCheckpointRestore(sessionPath, ['msg-1'])
    expect(plan.map(p => p.action)).toEqual(['skip', 'skip'])
    const result = await applyCheckpointRestore(sessionPath, plan)
    expect(result.skipped).toEqual([big, link])
    expect(read(big)).toBe('changed')
  })

  it('reverts one turn (KR-108): rewrites edited files and deletes created ones', async () => {
    const existing = join(work, 'existing.txt')
    const created = join(work, 'nested', 'created.txt')
    writeFileSync(existing, 'v1')
    await editInTurn('msg-1', existing, 'v2')
    mkdirSync(join(work, 'nested'))
    await editInTurn('msg-1', created, 'new')

    const plan = await planCheckpointRestore(sessionPath, ['msg-1'])
    expect(plan.map(p => [p.path, p.action])).toEqual([[existing, 'write'], [created, 'delete']])
    const result = await applyCheckpointRestore(sessionPath, plan)
    expect(result).toEqual({ written: [existing], deleted: [created], skipped: [], failed: [] })
    expect(read(existing)).toBe('v1')
    expect(existsSync(created)).toBe(false)

    // A second plan sees nothing left to do.
    expect((await planCheckpointRestore(sessionPath, ['msg-1'])).map(p => p.action)).toEqual(['none', 'none'])
    await markCheckpointTurnReverted(sessionPath, 'msg-1')
    expect((await readCheckpointManifest(sessionPath, 'msg-1'))?.revertedAt).toBeGreaterThan(0)
  })

  it('restores to the start of turn N across later turns, earliest snapshot winning (KR-107)', async () => {
    const a = join(work, 'a.txt')
    const b = join(work, 'b.txt')
    writeFileSync(a, 'a0')
    await beginCheckpointTurn(sessionPath, 'msg-1')
    await editInTurn('msg-1', a, 'a1')
    await beginCheckpointTurn(sessionPath, 'msg-2')
    await editInTurn('msg-2', a, 'a2')
    await editInTurn('msg-2', b, 'b2')
    await beginCheckpointTurn(sessionPath, 'msg-3')
    await editInTurn('msg-3', b, 'b3')

    // Restore at msg-2: a back to its state before msg-2 (a1), b did not exist then.
    const atTwo = await planCheckpointRestore(sessionPath, ['msg-2', 'msg-3'])
    expect(atTwo.map(p => [p.path, p.turnId, p.action])).toEqual([[a, 'msg-2', 'write'], [b, 'msg-2', 'delete']])
    await applyCheckpointRestore(sessionPath, atTwo)
    expect(read(a)).toBe('a1')
    expect(existsSync(b)).toBe(false)

    // Restore at msg-1: a back to a0.
    await applyCheckpointRestore(sessionPath, await planCheckpointRestore(sessionPath, ['msg-1', 'msg-2', 'msg-3']))
    expect(read(a)).toBe('a0')

    await deleteCheckpointTurns(sessionPath, ['msg-2', 'msg-3'])
    expect((await listCheckpointTurnIds(sessionPath)).sort()).toEqual(['msg-1'])
  })

  it('serializes parallel captures into one manifest', async () => {
    const paths = Array.from({ length: 8 }, (_, i) => join(work, `f${i}.txt`))
    paths.forEach((p, i) => writeFileSync(p, `content ${i}`))
    await Promise.all(paths.map(p => captureFileBeforeEdit(sessionPath, 'msg-1', p, 'Edit')))
    const files = await listTurnFiles(sessionPath, 'msg-1')
    expect(files.map(f => f.path).sort()).toEqual([...paths].sort())
    for (const [i, p] of paths.entries()) {
      const baseline = await getTurnBaseline(sessionPath, 'msg-1', p)
      expect(baseline && 'content' in baseline ? baseline.content.toString() : null).toBe(`content ${i}`)
    }
  })

  it('refuses turn ids that could escape the checkpoints folder', async () => {
    expect(isValidCheckpointTurnId('msg-123-abc')).toBe(true)
    expect(isValidCheckpointTurnId('../evil')).toBe(false)
    expect(isValidCheckpointTurnId('..')).toBe(false)
    expect(isValidCheckpointTurnId('a/b')).toBe(false)
    expect(await readCheckpointManifest(sessionPath, '../x')).toBeNull()
  })
})

describe('captureCheckpointForToolUse', () => {
  it('resolves Claude and Pi path arguments against the working directory', () => {
    expect(resolveEditedPaths('Write', { file_path: 'src/a.ts' }, work)).toEqual([join(work, 'src/a.ts')])
    expect(resolveEditedPaths('Edit', { path: '@src/b.ts', file_path: '@src/b.ts' }, work)).toEqual([join(work, 'src/b.ts')])
    // Absolute paths are resolved too (on the current drive on Windows: `C:\abs\n.ipynb`)
    expect(resolveEditedPaths('NotebookEdit', { notebook_path: '/abs/n.ipynb' }, work)).toEqual([resolve('/abs/n.ipynb')])
    expect(resolveEditedPaths('Bash', { command: 'echo > x' }, work)).toEqual([])
    expect(resolveEditedPaths('Write', { file_path: 'rel.txt' }, undefined)).toEqual([])
  })

  it('captures into the active turn and ignores sessions without one', async () => {
    const file = join(work, 'x.txt')
    writeFileSync(file, 'before')
    await captureCheckpointForToolUse('s1', 'Write', { file_path: 'x.txt' })
    expect(await listCheckpointTurnIds(sessionPath)).toEqual([])

    setActiveCheckpointTurn('s1', { turnId: 'msg-1', sessionPath, workingDirectory: work })
    await captureCheckpointForToolUse('s1', 'Read', { file_path: 'x.txt' })
    expect(await listTurnFiles(sessionPath, 'msg-1')).toEqual([])
    await captureCheckpointForToolUse('s1', 'Edit', { file_path: 'x.txt' })
    expect((await listTurnFiles(sessionPath, 'msg-1')).map(f => f.path)).toEqual([file])
  })
})
