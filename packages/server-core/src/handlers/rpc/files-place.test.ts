/**
 * A file that a person adds to a folder of the workspace (SHW-8): the name it gets, that nothing is ever overwritten, and the folders that
 * take none.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FOLDER_NAME_MAX_BYTES, folderFileName, openFolder, PlaceError, placeNew } from './files-place'
import { addFileToFolder, WorkspaceUploadError } from './files-upload'

let root: string
let outside: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'place-ws-')))
  outside = realpathSync(mkdtempSync(join(tmpdir(), 'place-out-')))
})
afterEach(() => {
  for (const dir of [root, outside]) rmSync(dir, { recursive: true, force: true })
})

const b64 = (text: string | Buffer) => Buffer.from(text).toString('base64')
const bytes = (text: string) => Buffer.byteLength(text, 'utf8')
const reasonOf = async (promise: Promise<unknown>): Promise<string> => promise.then(() => 'taken', (error: unknown) => (error instanceof PlaceError ? error.reason : `other: ${String(error)}`))
const nameReason = (name: string) => reasonOf((async () => folderFileName(name))())

describe('the name of an added file', () => {
  it('is its own, in every script', () => {
    for (const name of ['report.pdf', 'خطة.xlsx', '計画 (1).txt', 'smile 😀.png', '.env.example', 'no extension', 'a..b']) expect(folderFileName(name)).toBe(name)
  })

  it('has no separators, control characters or marks that turn the direction of the text', () => {
    expect(folderFileName('../../etc/passwd')).toBe('passwd')
    expect(folderFileName('C:\\Users\\mia\\plan.txt')).toBe('plan.txt')
    expect(folderFileName('a\u0000b\nc.txt')).toBe('abc.txt')
    // Reads as "invoiceexe.pdf" and is a program
    expect(folderFileName('invoice\u202Efdp.exe')).toBe('invoicefdp.exe')
  })

  it('is cut to what a file system keeps, with its extension', () => {
    const letters = folderFileName(`${'a'.repeat(255)}.csv`)
    expect(bytes(letters)).toBe(FOLDER_NAME_MAX_BYTES)
    expect(letters.endsWith('.csv')).toBe(true)
    expect(folderFileName('a'.repeat(255))).toBe('a'.repeat(255))
    const wide = folderFileName(`${'計'.repeat(255)}.csv`)
    expect(bytes(wide)).toBeLessThanOrEqual(FOLDER_NAME_MAX_BYTES)
    expect(wide).toMatch(/^計+\.csv$/)
    // No half of a character
    expect(folderFileName(`${'😀'.repeat(200)}.csv`)).toMatch(/^(😀)+\.csv$/u)
    expect(bytes(folderFileName(`${'x'.repeat(100_000)}.bin`))).toBe(FOLDER_NAME_MAX_BYTES)
  })

  it('is refused when it is none, or one that decides something', async () => {
    for (const name of ['', '  ', '.', '..', '/', '\u0000', '.git', '.GIT', '.nexgile']) expect([name, await nameReason(name)]).toEqual([name, 'bad_name'])
  })
})

describe('the folder', () => {
  it('is one of the workspace, by its real path', async () => {
    mkdirSync(join(root, 'data'))
    symlinkSync(join(root, 'data'), join(root, 'link'))
    expect(await openFolder(join(root, 'data'), [root])).toBe(join(root, 'data'))
    expect(await openFolder(join(root, 'link'), [root])).toBe(join(root, 'data'))
    expect(await openFolder(root, [root])).toBe(root)
  })

  it('that is outside, gone, a file or no path is refused, also through a link', async () => {
    writeFileSync(join(root, 'file.txt'), 'x')
    symlinkSync(outside, join(root, 'out'))
    for (const folder of [outside, join(root, 'out'), `${root}/../${outside.split('/').pop()}`]) expect(await reasonOf(openFolder(folder, [root]))).toBe('bad_folder')
    for (const folder of [join(root, 'gone'), join(root, 'file.txt'), 'data', '', 5, undefined, null]) expect(await reasonOf(openFolder(folder, [root]))).toBe('bad_folder')
  })

  it("Git's own folder and the app's settings take none, however they are written or reached", async () => {
    mkdirSync(join(root, '.git', 'hooks'), { recursive: true })
    mkdirSync(join(root, '.nexgile', 'skills'), { recursive: true })
    symlinkSync(join(root, '.git', 'hooks'), join(root, 'hooks'))
    for (const folder of ['.git', '.git/hooks', '.nexgile', '.nexgile/skills', 'hooks']) expect([folder, await reasonOf(openFolder(join(root, folder), [root]))]).toEqual([folder, 'closed_folder'])
  })
})

describe('a name that is taken', () => {
  it('gets a number, and what stood there stays as it was', async () => {
    writeFileSync(join(root, 'plan.txt'), 'first')
    const put = (text: string) => (path: string) => writeFile(path, text, { flag: 'wx' })
    expect(await placeNew(root, 'plan.txt', put('second'))).toBe(join(root, 'plan (2).txt'))
    expect(await placeNew(root, 'plan.txt', put('third'))).toBe(join(root, 'plan (3).txt'))
    expect(['plan.txt', 'plan (2).txt', 'plan (3).txt'].map((name) => readFileSync(join(root, name), 'utf8'))).toEqual(['first', 'second', 'third'])
  })

  it('also when it is as long as a name can be, and also when the taken one is a link to nowhere', async () => {
    const long = `${'a'.repeat(251)}.csv`
    writeFileSync(join(root, long), 'x')
    const second = await placeNew(root, long, (path) => writeFile(path, 'y', { flag: 'wx' }))
    expect(second.endsWith(' (2).csv')).toBe(true)
    symlinkSync(join(outside, 'not-there'), join(root, 'l.txt'))
    expect(await placeNew(root, 'l.txt', (path) => writeFile(path, 'y', { flag: 'wx' }))).toBe(join(root, 'l (2).txt'))
    expect(readdirSync(outside)).toEqual([])
  })

  it('twenty of one name at once: twenty files, each with its own content', async () => {
    const paths = await Promise.all(Array.from({ length: 20 }, (_, i) => placeNew(root, 'same.txt', (path) => writeFile(path, String(i), { flag: 'wx' }))))
    expect(new Set(paths).size).toBe(20)
    expect(paths.map((path) => readFileSync(path, 'utf8'))).toEqual(Array.from({ length: 20 }, (_, i) => String(i)))
  })

  it('works with a link too, as the larger files come', async () => {
    writeFileSync(join(root, 'half'), 'whole')
    writeFileSync(join(root, 'big.bin'), 'before')
    expect(await placeNew(root, 'big.bin', async (path) => linkSync(join(root, 'half'), path))).toBe(join(root, 'big (2).bin'))
  })

  it('any other error ends it', async () => {
    await expect(placeNew(join(root, 'gone'), 'a.txt', (path) => writeFile(path, 'x', { flag: 'wx' }))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('addFileToFolder', () => {
  const options = () => ({ maxBytes: 100, allowedDirs: [root] })

  it('writes the bytes under the own name; an empty file is a file', async () => {
    mkdirSync(join(root, 'data'))
    const content = Buffer.from(Array.from({ length: 100 }, (_, i) => (i * 37) % 256))
    expect(await addFileToFolder({ name: 'a.bin', base64: b64(content), folder: join(root, 'data') }, options())).toEqual({ path: join(root, 'data', 'a.bin'), bytes: 100 })
    expect(readFileSync(join(root, 'data', 'a.bin')).equals(content)).toBe(true)
    expect(await addFileToFolder({ name: 'empty', base64: '', folder: root }, options())).toEqual({ path: join(root, 'empty'), bytes: 0 })
  })

  it('refuses what is too large, no text of bytes, and names that hold secrets, and writes nothing', async () => {
    for (const input of [{ name: 'a', base64: b64(Buffer.alloc(101)), folder: root }, { name: 'a', base64: '####', folder: root }, { name: 5, base64: '', folder: root }]) {
      await expect(addFileToFolder(input, options())).rejects.toBeInstanceOf(WorkspaceUploadError)
    }
    for (const name of ['.env', 'server.pem', '.git']) expect([name, await reasonOf(addFileToFolder({ name, base64: b64('x'), folder: root }, options()))]).toEqual([name, 'bad_name'])
    expect(readdirSync(root)).toEqual([])
  })
})
