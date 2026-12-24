import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileChangePreview } from '../file-change-preview.ts'

let folder: string
beforeAll(() => { folder = mkdtempSync(join(tmpdir(), 'change-preview-')) })
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const shown = (change: ReturnType<typeof fileChangePreview>) => change?.lines.map(line => `${{ same: ' ', added: '+', removed: '-', gap: '…' }[line.kind]}${line.text}`)

describe('what a file edit that waits for permission would change (#1113)', () => {
  it('shows every line of a new file, and says nothing of replacing one', () => {
    const change = fileChangePreview('Write', { file_path: join(folder, 'new.md'), content: '# Late trains\n\nMoney back.\n' })
    expect(shown(change)).toEqual(['+# Late trains', '+', '+Money back.'])
    expect(change).toMatchObject({ added: 3, removed: 0 })
    expect(change?.replaces).toBeUndefined()
  })

  it('says how many lines the file has that is written again, and never what is in it', () => {
    writeFileSync(join(folder, 'old.env'), 'A=1\nSECRET=kept\nB=2\n')
    const absolute = fileChangePreview('Write', { file_path: join(folder, 'old.env'), content: 'A=1\n' })
    expect(absolute?.replaces).toBe(3)
    expect(JSON.stringify(absolute)).not.toContain('kept')
    expect(fileChangePreview('Write', { file_path: 'old.env', content: '' }, folder)).toEqual({ lines: [], added: 0, removed: 0, replaces: 3 })
  })

  it('shows an edit with two unchanged lines around it, and a gap between far changes', () => {
    const before = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'].join('\n')
    const after = before.replace('one', 'ONE').replace('nine', 'NINE')
    expect(shown(fileChangePreview('Edit', { file_path: 'a.txt', old_string: before, new_string: after })))
      .toEqual(['-one', '+ONE', ' two', ' three', '…', ' seven', ' eight', '-nine', '+NINE'])
    // Nothing changes far after the last change: no gap at the end
    expect(shown(fileChangePreview('Edit', { file_path: 'a.txt', old_string: before, new_string: before.replace('one', 'ONE') })))
      .toEqual(['-one', '+ONE', ' two', ' three'])
  })

  it('reads several edits in one call, with the field names of either backend', () => {
    expect(shown(fileChangePreview('MultiEdit', { file_path: 'a.txt', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: '' }] })))
      .toEqual(['-a', '+b', '…', '-c'])
    expect(shown(fileChangePreview('Edit', { file_path: 'a.txt', edits: [{ oldText: 'a', newText: 'b' }] }))).toEqual(['-a', '+b'])
    expect(shown(fileChangePreview('NotebookEdit', { notebook_path: 'a.ipynb', new_source: 'print(1)' }))).toEqual(['+print(1)'])
  })

  it('stays small for a very large file and a very long line', () => {
    const change = fileChangePreview('Write', { file_path: 'big.txt', content: `${'x'.repeat(10_000)}\n${'line\n'.repeat(5_000)}` })
    expect(change?.lines).toHaveLength(200)
    expect(change?.more).toBe(4_801)
    expect(change?.added).toBe(5_001)
    expect(change?.lines[0]?.text.length).toBe(401)
  })

  it('has nothing to show for a call that edits no file, or one without its text', () => {
    expect(fileChangePreview('Bash', { command: 'ls' })).toBeUndefined()
    expect(fileChangePreview('Write', { file_path: 'a.txt' })).toBeUndefined()
    expect(fileChangePreview('Edit', { file_path: 'a.txt', edits: [null, 3] })).toBeUndefined()
  })
})
