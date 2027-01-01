import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { folderForNow, takeAwayLeft } from '../folders.ts'

let root: string
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), 'nexgile-folders-test-'))))
afterEach(() => rmSync(root, { recursive: true, force: true }))

const until = async (is: () => boolean): Promise<void> => {
  for (const last = performance.now() + 3_000; !is() && performance.now() < last; ) await Bun.sleep(5)
}
/** A folder as another program has left it, so many minutes ago. */
function leftBy(kind: string, minutes: number): string {
  const path = join(root, `nexgile-${kind}-now-Ab3dE9`)
  mkdirSync(path)
  writeFileSync(join(path, 'letter.pdf'), 'the letter of a customer')
  const then = new Date(Date.now() - minutes * 60_000)
  utimesSync(path, then, then)
  return path
}

test('a folder is there for one piece of work, and goes with all that is in it', async () => {
  const [one, two] = [folderForNow('own', root), folderForNow('own', root)]
  expect(one.path).not.toBe(two.path)
  expect(one.path).toMatch(/\/nexgile-own-now-[A-Za-z0-9]{6}$|\\nexgile-own-now-[A-Za-z0-9]{6}$/)
  writeFileSync(join(one.path, 'letter.pdf'), 'x')
  await one.away()
  expect(existsSync(one.path)).toBe(false)
  two.awayNow()
  expect(readdirSync(root)).toEqual([])
  // twice is no mistake
  await one.away()
  two.awayNow()
})

test('where nobody can write, it says what the system says', () => {
  expect(() => folderForNow('own', join(root, 'not-there'))).toThrow('ENOENT')
})

test('what a killed program has left goes at the start of the next one, and a folder that somebody works in stays', async () => {
  const left = leftBy('own', 11)
  const young = leftBy('recording', 9)
  const ours = folderForNow('export', root)
  // it would look old, if it were not ours
  const then = new Date(Date.now() - 60 * 60_000)
  utimesSync(ours.path, then, then)
  const stop = takeAwayLeft({ root })
  await until(() => !existsSync(left))
  stop()
  expect(readdirSync(root).sort()).toEqual([ours.path, young].map((path) => path.slice(root.length + 1)).sort())
  await ours.away()
})

test('nothing else in the temporary folder is touched', async () => {
  const old = new Date(Date.now() - 24 * 60 * 60_000)
  const outside = join(root, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'kept.txt'), 'x')
  for (const name of ['nexgile-own-abc123', 'nexgile-own-now-abc', 'nexgile-own-now-abc1234', 'nexgile-Own-now-abc123', 'own-now-abc123']) mkdirSync(join(root, name))
  writeFileSync(join(root, 'nexgile-file-now-abc123'), 'a file, and no folder')
  if (process.platform !== 'win32') symlinkSync(outside, join(root, 'nexgile-link-now-abc123'))
  const there = readdirSync(root).sort()
  for (const name of there) utimesSync(join(root, name), old, old)
  const left = leftBy('own', 11)
  const stop = takeAwayLeft({ root })
  await until(() => !existsSync(left))
  stop()
  expect(readdirSync(root).sort()).toEqual(there)
  expect(readdirSync(outside)).toEqual(['kept.txt'])
})

test('one that became old is taken away at a later look, when nobody has touched it since the look before', async () => {
  const left = leftBy('own', 0)
  const alive = leftBy('doc-file', 0)
  const touching = setInterval(() => utimesSync(alive, new Date(), new Date()), 20)
  const stop = takeAwayLeft({ root, leftAfterMs: 200, everyMs: 50 })
  await until(() => !existsSync(left))
  await Bun.sleep(300)
  clearInterval(touching)
  expect([existsSync(left), existsSync(alive)]).toEqual([false, true])
  // now nobody works in it any more
  await until(() => !existsSync(alive))
  expect(existsSync(alive)).toBe(false)
  stop()
  // and after the end nobody looks
  const late = leftBy('own', 60)
  await Bun.sleep(150)
  expect(existsSync(late)).toBe(true)
})

test('after a sleep of the machine, one that looks old is given the time to be touched', async () => {
  const folder = leftBy('own', 0)
  const stop = takeAwayLeft({ root, leftAfterMs: 60_000, everyMs: 200 })
  await Bun.sleep(100)
  // since the look before it was touched, and then the machine slept for an hour: at this look it is old
  const before = new Date(Date.now() - 60 * 60_000)
  utimesSync(folder, before, before)
  await Bun.sleep(200)
  expect(existsSync(folder)).toBe(true)
  utimesSync(folder, new Date(), new Date())
  await Bun.sleep(400)
  expect(existsSync(folder)).toBe(true)
  stop()
})

test('this program touches its folders each minute, as long as there is one', async () => {
  jest.useFakeTimers()
  try {
    const [one, two] = [folderForNow('own', root), folderForNow('own', root)]
    const then = new Date(Date.now() - 60 * 60_000)
    for (const { path } of [one, two]) utimesSync(path, then, then)
    jest.advanceTimersByTime(60_000)
    jest.useRealTimers()
    await until(() => [one, two].every(({ path }) => Date.now() - statSync(path).mtimeMs < 60_000))
    expect([one, two].map(({ path }) => Date.now() - statSync(path).mtimeMs < 60_000)).toEqual([true, true])
    await one.away()
    two.awayNow()
  } finally {
    jest.useRealTimers()
  }
})

test('neither the touching nor the looks keep a program alive', async () => {
  const program = `
    import { folderForNow, takeAwayLeft } from ${JSON.stringify(join(import.meta.dir, '../folders.ts'))}
    takeAwayLeft({ root: ${JSON.stringify(root)} })
    folderForNow('own', ${JSON.stringify(root)})
  `
  const from = performance.now()
  const child = Bun.spawn([process.execPath, '-e', program], { stdout: 'ignore', stderr: 'inherit' })
  expect(await child.exited).toBe(0)
  expect(performance.now() - from).toBeLessThan(20_000)
  // it has ended without taking it away: that is what the next one finds
  expect(readdirSync(root)).toHaveLength(1)
})
