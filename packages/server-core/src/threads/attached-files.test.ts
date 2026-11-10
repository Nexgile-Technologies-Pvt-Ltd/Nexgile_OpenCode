import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_ATTACHED_FILES, attachedFilesOf } from './attached-files'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

describe('THR-03: attached files of a project chat message', () => {
  it('keeps absolute paths of files that exist, once each', () => {
    dir = mkdtempSync(join(tmpdir(), 'attached-'))
    const a = join(dir, 'a.png')
    writeFileSync(a, 'x')
    expect(attachedFilesOf(undefined)).toEqual([])
    expect(attachedFilesOf([a, a])).toEqual([a])
  })

  it('refuses what is not a file the person could have picked', () => {
    dir = mkdtempSync(join(tmpdir(), 'attached-'))
    const a = join(dir, 'a.png')
    writeFileSync(a, 'x')
    expect(() => attachedFilesOf('a.png')).toThrow('list of paths')
    expect(() => attachedFilesOf(['a.png'])).toThrow('Not a file path')
    expect(() => attachedFilesOf([join(dir, 'gone.png')])).toThrow('not there')
    expect(() => attachedFilesOf([dir])).toThrow('not there')
    const many = Array.from({ length: MAX_ATTACHED_FILES + 1 }, (_, i) => { const f = join(dir, `${i}.txt`); writeFileSync(f, 'x'); return f })
    expect(() => attachedFilesOf(many)).toThrow(`At most ${MAX_ATTACHED_FILES}`)
  })
})
