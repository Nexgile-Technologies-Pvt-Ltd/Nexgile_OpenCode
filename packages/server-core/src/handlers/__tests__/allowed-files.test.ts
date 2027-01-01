import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setCloudDenyList } from '@nexgile/shared/agent/cloud-path-guard'
import { holdFolder, makeJudged, openJudged, readAllowedAttachment, readAllowedFile, readStoredAttachment } from '../allowed-files'
import { placeNew } from '../rpc/files-place'
import { writeWorkbenchTextFile } from '../rpc/workbench'
import { judgeOfPlaces, type PlaceJudge } from '../utils'

const SECRET = 'of the runner'

// Only Linux says of an open file where it is, and only there a runner works beside commands that may do less
describe.skipIf(process.platform !== 'linux')('a file that somebody swaps after its path was judged', () => {
  let root = ''
  let work = ''
  let closed = ''
  let judge: PlaceJudge
  const before = process.env.NEXGILE_SANDBOX_REQUIRED
  beforeEach(async () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'allowed-files-')))
    ;[work, closed] = [join(root, 'work'), join(root, 'runner')]
    for (const folder of [work, closed]) mkdirSync(folder)
    writeFileSync(join(work, 'a.txt'), 'mine')
    writeFileSync(join(closed, 'a.txt'), SECRET)
    setCloudDenyList([{ path: closed, pathClass: 'run', kind: 'tree' }])
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    judge = await judgeOfPlaces([work])
  })
  afterEach(() => {
    setCloudDenyList(null)
    if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
    else process.env.NEXGILE_SANDBOX_REQUIRED = before
    rmSync(root, { recursive: true, force: true })
  })
  /** What a command does in the moment between the look and the opening: a link stands in the place of the file, or of its folder. */
  const swapFile = () => {
    rmSync(join(work, 'a.txt'))
    symlinkSync(join(closed, 'a.txt'), join(work, 'a.txt'))
  }
  const swapFolder = () => {
    renameSync(work, join(root, 'moved'))
    symlinkSync(closed, work)
  }

  it('is not opened, neither through a link nor through a folder on the way', async () => {
    const file = await openJudged(join(work, 'a.txt'), judge)
    expect(await file.readFile('utf8')).toBe('mine')
    await file.close()
    swapFile()
    await expect(openJudged(join(work, 'a.txt'), judge)).rejects.toThrow('Access denied')
    rmSync(join(work, 'a.txt'))
    writeFileSync(join(work, 'a.txt'), 'mine')
    swapFolder()
    await expect(openJudged(join(work, 'a.txt'), judge)).rejects.toThrow('Access denied')
  })

  it('goes on being read when it was deleted or replaced meanwhile', async () => {
    const judged: string[] = []
    const file = await openJudged(join(work, 'a.txt'), (place) => { judged.push(place) })
    rmSync(join(work, 'a.txt'))
    expect(await file.readFile('utf8')).toBe('mine')
    await file.close()
    expect(judged).toEqual([join(work, 'a.txt')])
  })

  it('is not saved over, and no new file is made there', async () => {
    expect(await writeWorkbenchTextFile(join(work, 'a.txt'), 'longer than before', 'LF', undefined, judge)).toMatchObject({ ok: true, size: 18 })
    expect(await writeWorkbenchTextFile(join(work, 'a.txt'), 'short', 'LF', undefined, judge)).toMatchObject({ ok: true, size: 5 })
    expect(readFileSync(join(work, 'a.txt'), 'utf8')).toBe('short')
    expect(await writeWorkbenchTextFile(join(work, 'new', 'b.txt'), 'b', 'LF', undefined, judge)).toMatchObject({ ok: true, size: 1 })
    swapFile()
    await expect(writeWorkbenchTextFile(join(work, 'a.txt'), 'x', 'LF', undefined, judge)).rejects.toThrow('Access denied')
    // A link to a file that is not there: saving through it would make the file
    symlinkSync(join(closed, 'made.json'), join(work, 'made.json'))
    await expect(writeWorkbenchTextFile(join(work, 'made.json'), 'x', 'LF', undefined, judge)).rejects.toThrow('Access denied')
    symlinkSync(join(work, 'nowhere.json'), join(work, 'link.json'))
    await expect(writeWorkbenchTextFile(join(work, 'link.json'), 'x', 'LF', undefined, judge)).rejects.toMatchObject({ code: 'EEXIST' })
    swapFolder()
    await expect(writeWorkbenchTextFile(join(work, 'other.json'), 'x', 'LF', undefined, judge)).rejects.toThrow('Access denied')
    await expect(makeJudged(join(work, 'other.json'), judge)).rejects.toThrow('Access denied')
    expect(readdirSync(closed)).toEqual(['a.txt'])
    expect(readFileSync(join(closed, 'a.txt'), 'utf8')).toBe(SECRET)
  })

  it('is no attachment of a message that is sent again', async () => {
    expect(await readStoredAttachment(join(work, 'a.txt'))).toMatchObject({ path: join(work, 'a.txt'), name: 'a.txt', text: 'mine' })
    swapFile()
    expect(await readStoredAttachment(join(work, 'a.txt'))).toBeNull()
    for (const path of [join(closed, 'a.txt'), join(work, 'gone.txt'), work]) expect([path, await readStoredAttachment(path)]).toEqual([path, null])
  })

  it('a folder that is held stays the folder, and a new file goes into it or nowhere', async () => {
    const held = await holdFolder(work, judge)
    swapFolder()
    await writeFile(join(held.at, 'late.txt'), 'late', { flag: 'wx' })
    await held.close()
    expect(readFileSync(join(root, 'moved', 'late.txt'), 'utf8')).toBe('late')
    await expect(placeNew(work, 'b.txt', at => writeFile(at, 'x', { flag: 'wx' }))).rejects.toMatchObject({ data: { reason: 'bad_folder' } })
    expect(existsSync(join(closed, 'b.txt'))).toBe(false)
  })

  it('is not opened in the home folder for a page in the cloud, and is for an agent and on a computer', async () => {
    const home = mkdtempSync(join(homedir(), 'allowed-files-'))
    try {
      const file = join(home, 'x.txt')
      writeFileSync(file, 'of the home folder')
      const of = (judgeFor?: typeof judgeOfPlaces) => readAllowedAttachment(file, [work], judgeFor).then(read => read?.text, (error: Error) => error.message)
      expect([await of(), await of(judgeOfPlaces)]).toEqual(['Access denied: file path is outside allowed directories', 'of the home folder'])
      // A folder of the workspace counts wherever it is
      expect((await readAllowedFile(file, [home])).bytes.toString()).toBe('of the home folder')
      delete process.env.NEXGILE_SANDBOX_REQUIRED
      expect(await of()).toBe('of the home folder')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('never says what the runner keeps, however often the two are swapped while it is read', async () => {
    const mine = join(work, 'a.txt')
    const swapping = Bun.spawn(['sh', '-c', `cd "${work}"; while :; do ln -sfn "${join(closed, 'a.txt')}" l; mv -T l a.txt; echo mine > m; mv -T m a.txt; done`], { stdout: 'ignore', stderr: 'ignore' })
    const seen = new Set<string>()
    try {
      for (let n = 0; n < 1_500; n++) {
        const read = n % 2 === 0 ? readAllowedFile(mine, [work]).then(({ bytes }) => bytes.toString()) : readAllowedAttachment(mine, [work]).then(file => file?.text ?? '')
        seen.add((await read.catch((error: Error) => error.message)).trim())
      }
    } finally {
      swapping.kill()
      await swapping.exited
    }
    expect([...seen].filter(text => text.includes(SECRET))).toEqual([])
    // Both were met: the file of the person, and the link in its place
    expect(seen.has('mine')).toBe(true)
    expect([...seen].some(text => text.startsWith('Access denied'))).toBe(true)
  }, 30_000)
})
