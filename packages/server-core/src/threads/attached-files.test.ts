import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_ATTACHED_FILES, MAX_PASTED_FILE_BYTES, attachedFilesOf, savePastedFile } from './attached-files'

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

describe('THR-03: a file pasted into the project chat', () => {
  it('is saved in the threads folder under a name of its own and attaches like a picked file', () => {
    dir = mkdtempSync(join(tmpdir(), 'pasted-'))
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47])
    const first = savePastedFile(dir, 'pasted-image-1.png', png.toString('base64'))
    const second = savePastedFile(dir, 'pasted-image-1.png', png.toString('base64'))
    expect(first).not.toBe(second)
    expect(first.startsWith(join(dir, 'pasted'))).toBe(true)
    expect(first.endsWith('-pasted-image-1.png')).toBe(true)
    expect(readFileSync(first)).toEqual(png)
    expect(attachedFilesOf([first, second])).toEqual([first, second])
  })

  it('keeps a name from leaving the folder, and refuses an empty or too large file', () => {
    dir = mkdtempSync(join(tmpdir(), 'pasted-'))
    const path = savePastedFile(dir, '..\..\evil.png', Buffer.from('x').toString('base64'))
    expect(path.startsWith(join(dir, 'pasted'))).toBe(true)
    expect(() => savePastedFile(dir, 'a.png', '')).toThrow('needs its contents')
    expect(() => savePastedFile(dir, 'a.png', Buffer.alloc(MAX_PASTED_FILE_BYTES + 1).toString('base64'))).toThrow('at most 25 MB')
  })
})
