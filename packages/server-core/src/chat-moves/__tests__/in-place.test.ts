/**
 * CLI-6: a move that was changing the folder of a person when everything ended, its Git too. The folder is as before afterwards, or as somebody
 * left it who wrote in it since. Each Git here is a real one, and is ended in the middle of its work.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChosenPlace } from '../git-apply'
import { leaveInPlace } from '../in-place'
import { commit, env, files, git, patient, put, says, setUp, tearDown, world } from './move-lib'

setDefaultTimeout(patient(60_000))
beforeAll(setUp)
afterAll(tearDown)

const MANY = 20
const nameOf = (i: number) => `made/${String(i).padStart(4, '0')}.md`

/** The folder of a person at `before`, and a commit `after` that changes, adds and removes files. */
function folder(branch: 'the same branch' | 'another branch') {
  const { computer: at } = world()
  const before = git(at, 'rev-parse', 'HEAD').trim()
  git(at, 'checkout', '-q', '--detach')
  put(at, 'README.md', '# Another shop\n')
  git(at, 'rm', '-q', 'docs/a.md')
  for (let i = 0; i < MANY; i++) put(at, nameOf(i), `${i}\nthe second line\n`)
  put(at, 'zoo.md', 'the last one\n')
  commit(at, 'from the other side')
  const after = git(at, 'rev-parse', 'HEAD').trim()
  git(at, 'tag', 'voucher-after')
  git(at, 'checkout', '-q', 'voucher')
  const place: ChosenPlace = {
    folder: at, checkout: at, ...(branch === 'the same branch' ? { branch: 'voucher', makesBranch: false } : { branch: 'voucher-2', makesBranch: true }),
    inPlace: { head: before, branch: 'voucher', files: {}, staged: {}, since: Date.now() },
  }
  const stood = { says: says(at), files: files(at), branches: git(at, 'branch') }
  return { at, before, after, place, stood, now: () => ({ says: says(at), files: files(at), branches: git(at, 'branch') }) }
}
type Folder = ReturnType<typeof folder>
const there = ({ place: { branch }, after }: Folder) => (branch === 'voucher' ? ['merge', '--ff-only', '--quiet', after] : ['checkout', '--quiet', '--no-track', '-b', branch!, after])
const back = ({ place: { branch }, before }: Folder) => (branch === 'voucher' ? ['reset', '--hard', '--quiet', before] : ['checkout', '--force', '--quiet', 'voucher'])
const isLocked = (at: string) => existsSync(join(at, '.git/index.lock'))

/** Starts this Git, and ends it at a file in the middle, of which half is there. `goesOn`: it is let go on after a while instead. */
async function cut({ at, place, before, after }: Folder, args: string[], goesOn = false): Promise<number> {
  const isOnTheWay = args[0] === 'merge' || args.includes('-b')
  const [half, commitOf] = isOnTheWay ? [nameOf(MANY / 2), after] : ['docs/a.md', before]
  // Git hands the file to a program of its own, which does not come to its end
  const waits = join(at, '.git', 'waits')
  const isThere = join(at, '.git', 'is-there')
  writeFileSync(waits, '')
  writeFileSync(join(at, '.git/info/attributes'), `${half} filter=slow\n`)
  const slow = 'touch .git/is-there; while [ -e .git/waits ]; do sleep 0.1; done; cat'
  const program = spawn('git', ['-C', at, '-c', `filter.slow.smudge=${slow}`, ...args], { env, stdio: 'ignore' })
  const isOver = new Promise(resolve => program.on('exit', resolve))
  while (!existsSync(isThere)) await Bun.sleep(20)
  expect(isLocked(at)).toBe(true)
  if (goesOn) setTimeout(() => rmSync(waits), 4_500)
  else {
    program.kill('SIGKILL')
    await isOver
    rmSync(waits)
    put(at, half, git(at, 'show', `${commitOf}:${half}`).slice(0, 1))
  }
  rmSync(isThere)
  expect(git(at, 'rev-parse', 'HEAD').trim()).toBe(isOnTheWay ? before : after)
  expect(place.inPlace!.wasCutOff).toBeUndefined()
  return program.pid!
}
const leave = (f: Folder) => leaveInPlace(f.place, f.after, async () => {})

for (const branch of ['the same branch', 'another branch'] as const) {
  describe.concurrent(`Git was ended in the middle, for ${branch}`, () => {
    it('on the way there: the folder is as it was', async () => {
      const f = folder(branch)
      await cut(f, there(f))
      expect(f.now()).not.toEqual(f.stood)
      expect(await leave(f)).toBe(true)
      expect(f.now()).toEqual(f.stood)
      expect(isLocked(f.at)).toBe(false)
      expect(existsSync(join(f.at, 'made'))).toBe(false)
    })

    it('on the way back: the folder is as it was', async () => {
      const f = folder(branch)
      git(f.at, ...there(f))
      await cut(f, back(f))
      expect(await leave(f)).toBe(true)
      expect(f.now()).toEqual(f.stood)
    })

    it('when all files were there and the commit was not: the folder is as it was', async () => {
      const f = folder(branch)
      git(f.at, 'read-tree', '-m', '-u', f.before, f.after)
      if (branch === 'another branch') git(f.at, 'branch', 'voucher-2', f.after)
      writeFileSync(join(f.at, '.git/HEAD.lock'), '')
      expect(await leave(f)).toBe(true)
      expect(f.now()).toEqual(f.stood)
      expect(existsSync(join(f.at, '.git/HEAD.lock'))).toBe(false)
    })
  })
}

describe.concurrent('what somebody did since stays, and nothing else is touched', () => {
  const stays: Record<string, (at: string) => void> = {
    'the half file of the move, with something of their own': at => appendFileSync(join(at, nameOf(MANY / 2)), 'mine\n'),
    'a changed file of the move': at => appendFileSync(join(at, 'made/0003.md'), 'mine\n'),
    'a file of the move that got shorter': at => truncateSync(join(at, 'made/0003.md'), 3),
    'a file that got shorter, when the half one is whole again': at => { put(at, nameOf(MANY / 2), git(at, 'show', `voucher-after:${nameOf(MANY / 2)}`)); truncateSync(join(at, 'made/0003.md'), 3) },
    'a changed file that the move has nothing to do with': at => appendFileSync(join(at, 'src/total.ts'), 'mine\n'),
    'a new file': at => put(at, 'made/mine.md', 'mine\n'),
    'a staged file': at => { put(at, 'mine.md', 'mine\n'); git(at, 'add', 'mine.md'); git(at, 'reset', '-q', '--', 'README.md') },
  }
  for (const [what, does] of Object.entries(stays)) {
    it(what, async () => {
      const f = folder('the same branch')
      await cut(f, there(f))
      const lock = readFileSync(join(f.at, '.git/index.lock'))
      // Nobody can stage anything beside the lock: this one came back after it
      rmSync(join(f.at, '.git/index.lock'))
      does(f.at)
      writeFileSync(join(f.at, '.git/index.lock'), lock)
      const now = f.now()
      expect(await leave(f)).toBe(false)
      expect(f.now()).toEqual(now)
      // The lock was left by the move, and would be in the way of every Git of the person
      expect(isLocked(f.at)).toBe(false)
    })
  }

  it('a lock that was there before the move', async () => {
    const f = folder('the same branch')
    writeFileSync(join(f.at, '.git/index.lock'), '')
    const old = new Date(Date.now() - 60_000)
    utimesSync(join(f.at, '.git/index.lock'), old, old)
    expect(await leave(f)).toBe(false)
    expect(isLocked(f.at)).toBe(true)
  })
})

it.skipIf(process.platform === 'win32')('a Git that goes on without the app is waited for', async () => {
  const f = folder('the same branch')
  f.place.inPlace!.git = await cut(f, there(f), true)
  expect(await leave(f)).toBe(true)
  expect(f.now()).toEqual(f.stood)
  expect(isLocked(f.at)).toBe(false)
})
