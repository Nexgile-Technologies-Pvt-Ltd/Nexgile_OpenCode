import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { closeSync, constants, fstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isAt, isSameWay, namesOnSameWay, namesPlaced, NEW_FILE, openPlaced, openPlacedFile, wayTo } from '../open-place.ts'

let top = ''
let inside = ''
beforeEach(() => {
  top = realpathSync.native(mkdtempSync(join(tmpdir(), 'open-place-')))
  inside = join(top, 'work', 'sub')
  mkdirSync(inside, { recursive: true })
  mkdirSync(join(top, 'closed', 'sub'), { recursive: true })
  writeFileSync(join(inside, 'a.txt'), 'mine')
  writeFileSync(join(top, 'closed', 'sub', 'a.txt'), 'SECRET')
  writeFileSync(join(top, 'closed', 'sub', 'secret-name'), '')
})
afterEach(() => rmSync(top, { recursive: true, force: true }))

const notClosed = (place: string) => {
  if (place.startsWith(join(top, 'closed'))) throw new Error('closed')
}
const link = (to: string, at: string) => symlinkSync(to, at, 'junction')
/** The clock of a disk goes in steps of some milliseconds on Linux and on Windows. */
const pause = () => Bun.sleep(30)

describe('the way to a place', () => {
  it('is the same while nothing on it changes, whatever happens in the folder itself and beside it', async () => {
    // Other programs make files of their own beside `top` at any moment, and that is a change on the way
    let isSame = false
    for (let turn = 0; turn < 50 && !isSame; turn++) {
      const way = wayTo(inside)
      await pause()
      writeFileSync(join(inside, `new-${turn}.txt`), 'x')
      writeFileSync(join(top, 'closed', `new-${turn}.txt`), 'x')
      isSame = isSameWay(inside, way)
    }
    expect(isSame).toBe(true)
  })

  it('is another one after a folder on it, or the last one, gave way to a link and came back', async () => {
    for (const [at, other] of [[join(top, 'work'), join(top, 'closed')], [inside, join(top, 'closed', 'sub')]] as const) {
      await pause()
      const way = wayTo(inside)
      await pause()
      renameSync(at, join(top, 'aside'))
      link(other, at)
      expect(wayTo(inside)).toBeNull()
      expect(isSameWay(inside, way)).toBe(false)
      rmSync(at)
      renameSync(join(top, 'aside'), at)
      expect(readFileSync(join(inside, 'a.txt'), 'utf8')).toBe('mine')
      expect(isSameWay(inside, way)).toBe(false)
    }
  })

  it('is none for a path with a link and for what is not there', () => {
    link(join(top, 'work'), join(top, 'name'))
    expect(wayTo(join(top, 'name', 'sub'))).toBeNull()
    expect(wayTo(join(top, 'gone'))).toBeNull()
    expect(isSameWay(join(top, 'gone'), null)).toBe(false)
  })

  it('a file is at its place, and another one of the same name is not', () => {
    const stats = statSync(join(inside, 'a.txt'), { bigint: true })
    expect(isAt(join(inside, 'a.txt'), stats)).toBe(true)
    expect(isAt(join(top, 'closed', 'sub', 'a.txt'), stats)).toBe(false)
    expect(isAt(join(inside, 'gone.txt'), stats)).toBe(false)
    link(inside, join(top, 'name'))
    expect(isAt(join(top, 'name', 'a.txt'), stats)).toBe(false)
  })
})

describe('what is opened', () => {
  const textOf = (path: string): string => {
    const fd = openPlaced(path, constants.O_RDONLY, notClosed)
    try { return readFileSync(fd, 'utf8') } finally { closeSync(fd) }
  }

  it('a link is followed, and where it leads is judged', async () => {
    link(inside, join(top, 'name'))
    link(join(top, 'closed', 'sub'), join(top, 'out'))
    expect(textOf(join(top, 'name', 'a.txt'))).toBe('mine')
    expect(() => textOf(join(top, 'out', 'a.txt'))).toThrow('closed')
    const file = await openPlacedFile(join(top, 'name', 'a.txt'), 'r', notClosed)
    expect(await file.readFile('utf8')).toBe('mine')
    await file.close()
    await expect(openPlacedFile(join(top, 'out', 'a.txt'), 'r', notClosed)).rejects.toThrow('closed')
    for (const read of [namesPlaced, namesOnSameWay]) {
      expect(read(join(top, 'name'), notClosed)).toEqual(['a.txt'])
      expect(() => read(join(top, 'out'), notClosed)).toThrow('closed')
      expect(() => read(join(top, 'gone'), notClosed)).toThrow('ENOENT')
    }
  })

  it('a file that is not there yet is made where the path leads, and a new one takes no name that is taken', () => {
    link(inside, join(top, 'name'))
    const fd = openPlaced(join(top, 'name', 'new.txt'), 'w', notClosed)
    writeFileSync(fd, 'new')
    expect(fstatSync(fd).size).toBe(3)
    closeSync(fd)
    expect(readFileSync(join(inside, 'new.txt'), 'utf8')).toBe('new')
    writeFileSync(join(inside, 'made.txt'), 'made', { flag: NEW_FILE })
    expect(() => writeFileSync(join(inside, 'made.txt'), 'again', { flag: NEW_FILE })).toThrow('EEXIST')
    expect(() => openPlaced(join(inside, 'a.txt'), 'something', notClosed)).toThrow()
  })

  it.skipIf(process.platform === 'win32')('never a name or a word of the closed folder while somebody swaps the folder all the time', async () => {
    const swapping = Bun.spawn([process.execPath, '-e', `
      const { renameSync, rmSync, symlinkSync } = require('node:fs');
      for (;;) { renameSync('sub', 'was'); symlinkSync('../closed/sub', 'sub'); rmSync('sub'); renameSync('was', 'sub'); }`], { cwd: join(top, 'work'), stdout: 'ignore', stderr: 'ignore' })
    const came: string[] = []
    try {
      for (let turn = 0; turn < 300; turn++) {
        for (const read of [() => textOf(join(inside, 'a.txt')), () => namesPlaced(inside, notClosed).join()]) {
          try { came.push(read()) } catch { /* it was not there, or closed */ }
        }
      }
    } finally {
      swapping.kill(9)
      await swapping.exited
    }
    expect(came.filter((one) => one !== 'mine' && one !== 'a.txt')).toEqual([])
    expect(came.length).toBeGreaterThan(10)
  })
})
