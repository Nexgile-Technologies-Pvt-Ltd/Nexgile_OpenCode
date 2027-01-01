/**
 * MCH-11 (#2336): a program of an agent cannot lead this program, which may do everything on the machine, to a file of somebody else: not with a link, not with a second
 * name of a file, not at the moment when a snapshot is made or comes back. It needs an account beside an administrator's: as root on a Mac and on Linux, where nobody has
 * to be made for it, and on a Windows that is free for it (`NEXGILE_TEST_THIS_MACHINE=1`, ../scripts/ci.ts).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, chownSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import type { Log } from '../src/log.ts'
import { MacAccount, type Account, type Run } from '../src/native/account.ts'
import { Disks, DiskSnapshots } from '../src/native/disks.ts'
import { accountFor, closeFolder, removeNative } from '../src/native/native.ts'
import { foldersIn, systemHere, type NativeSystem } from '../src/native/system.ts'
import { isWindows, shortFolder } from './folders.ts'

const isWhole = process.env.NEXGILE_TEST_THIS_MACHINE === '1' && systemHere() !== 'linux'
const isRoot = process.getuid?.() === 0
/** A number that no account of this computer has: nobody has to be made for a program that runs with it. */
const NOBODY = 48_151
const ran = (out: string) => Promise.resolve({ code: 0, out, err: '' })
const madeUp: Run = (argv) => ran(argv.includes('-Gn') ? 'nexgile' : `UniqueID: ${NOBODY}\nPrimaryGroupID: ${NOBODY}`)

describe.skipIf(!isRoot && !isWhole)('copies of what an agent wrote', () => {
  const folder = shortFolder('nc-')
  const said: Array<Record<string, unknown>> = []
  const log: Log = { info() {}, warn: (what, more) => void said.push({ what, ...more }) }
  let account: Account
  let disks: Disks
  let snapshots: DiskSnapshots
  /** Of the machine: the account reads and writes none of it. */
  const theirs = join(folder, 'theirs')
  const secret = join(theirs, 'key')
  beforeAll(async () => {
    if (isWhole) {
      account = await accountFor({ folder }, systemHere() as NativeSystem)
      await closeFolder(folder, systemHere() as NativeSystem)
    } else {
      account = new MacAccount(madeUp)
      chmodSync(folder, 0o711)
    }
    await account.ready()
    mkdirSync(theirs, { mode: 0o700 })
    writeFileSync(secret, 'the key of the machine', { mode: 0o600 })
    disks = new Disks(folder, account)
    snapshots = new DiskSnapshots(folder, disks, log)
  })
  afterAll(async () => {
    await removeFolder(folder, 20_000)
    if (isWhole) await removeNative({ folder }, systemHere() as NativeSystem)
  })

  const made = async () => {
    const workspaceId = Bun.randomUUIDv7()
    const disk = await disks.ensure({ workspaceId, orgId: Bun.randomUUIDv7() })
    mkdirSync(join(disk, 'd'))
    writeFileSync(join(disk, 'd', 'own.txt'), 'of the workspace')
    return { workspaceId, disk, ref: `nexgile-ws-${workspaceId}` }
  }
  const taken = (ref: string) => snapshots.snapshotVolume(ref, 'manual', { 'nexgile:workspace-id': ref.slice(11), 'nexgile:org-id': Bun.randomUUIDv7(), 'nexgile:reason': 'manual' })
  const back = async (of: Awaited<ReturnType<typeof taken>>) => {
    const workspaceId = Bun.randomUUIDv7()
    await snapshots.restoreVolume(of, { workspaceId })
    return foldersIn(folder).disk(workspaceId)
  }
  const everythingIn = (at: string): string => readdirSync(at, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => readFileSync(join(e.parentPath, e.name), 'utf8')).join('\n')
  const unfinished = () => readdirSync(foldersIn(folder).disks).filter((name) => /\.(new|copy)$/.test(name))

  test('a second name of a file of the machine is left out of a snapshot, which has everything else, and the log says so', async () => {
    const { disk, ref, workspaceId } = await made()
    linkSync(secret, join(disk, 'd', 'second-name'))
    said.length = 0
    const one = await taken(ref)
    expect(said).toEqual([{ what: 'snapshot.files_left_out', workspace: workspaceId, snapshot: one.id, files: 1 }])
    const kept = join(foldersIn(folder).snapshots, one.id)
    expect(everythingIn(kept)).not.toContain('the key of the machine')
    const again = await back(one)
    expect(readdirSync(join(again, 'd'))).toEqual(['own.txt'])
    expect(readFileSync(join(again, 'd', 'own.txt'), 'utf8')).toBe('of the workspace')
    expect(unfinished()).toEqual([])
  })

  test('a folder that becomes a link while the files come back leads none of them elsewhere', async () => {
    const { ref } = await made()
    const one = await taken(ref)
    const give = account.give.bind(account)
    // as fast as a program of an agent can be
    account.give = async (to) => {
      await give(to)
      if (to.endsWith('.new')) symlinkSync(theirs, join(to, 'd'), isWindows ? 'junction' : 'dir')
    }
    try {
      const came = await back(one).then((at) => at, (err: Error) => err)
      // Windows puts the folder of the snapshot in the place of the link; what it led to is as it was, below
      if (isWindows && typeof came === 'string') expect([lstatSync(join(came, 'd')).isSymbolicLink(), everythingIn(came)]).toEqual([false, 'of the workspace'])
      else expect(String(came)).toContain('restoring the snapshot failed')
    } finally {
      account.give = give
    }
    expect(readdirSync(theirs)).toEqual(['key'])
    expect(readFileSync(secret, 'utf8')).toBe('the key of the machine')
    expect(unfinished()).toEqual([])
    // and it works when nobody does that
    expect(everythingIn(await back(one))).toBe('of the workspace')
  })

  test('a link into a folder of the machine stays a link: nothing behind it is read or changes its owner', async () => {
    const { disk, ref } = await made()
    const before = isWindows ? null : statSync(secret)
    symlinkSync(theirs, join(disk, 'away'), isWindows ? 'junction' : 'dir')
    const again = await back(await taken(ref))
    expect(lstatSync(join(again, 'away')).isSymbolicLink()).toBe(true)
    if (before) expect([statSync(secret).uid, statSync(secret).mode]).toEqual([before.uid, before.mode])
  })

  test.skipIf(isWindows)('everything in a disk that came back belongs to the account, and a snapshot is out of its reach', async () => {
    const { disk, ref } = await made()
    const facts = account.facts()
    if (facts.kind !== 'macos') throw new Error('an account of its own is missing')
    for (const path of ['d', 'd/own.txt']) chownSync(join(disk, path), facts.uid, facts.gid)
    chmodSync(join(disk, 'd', 'own.txt'), 0o640)
    const one = await taken(ref)
    const again = await back(one)
    for (const path of ['', 'd', 'd/own.txt']) expect([path, statSync(join(again, path)).uid]).toEqual([path, facts.uid])
    expect(statSync(join(again, 'd', 'own.txt')).mode & 0o777).toBe(0o640)
    const look = Bun.spawnSync(['ls', join(foldersIn(folder).snapshots, one.id)], { uid: facts.uid, gid: facts.gid } as never)
    expect([look.exitCode === 0, look.stderr.toString()]).toEqual([false, expect.stringContaining('Permission denied')])
  })

  test.skipIf(isWindows)('a file that the workspace closed for itself is left out, and a disk that is closed as a whole makes no empty snapshot', async () => {
    const { disk, ref } = await made()
    const facts = account.facts()
    if (facts.kind !== 'macos') throw new Error('an account of its own is missing')
    writeFileSync(join(disk, 'closed'), 'x')
    chownSync(join(disk, 'closed'), facts.uid, facts.gid)
    chmodSync(join(disk, 'closed'), 0)
    expect(readdirSync(await back(await taken(ref))).sort()).toEqual(['d'])
    chmodSync(disk, 0)
    const kept = readdirSync(foldersIn(folder).snapshots).length
    await expect(taken(ref)).rejects.toThrow('snapshot of the volume failed')
    expect(readdirSync(foldersIn(folder).snapshots)).toHaveLength(kept)
    expect(unfinished()).toEqual([])
  })

  test.skipIf(isWindows)('a snapshot of which not every file can be read does not pass for a whole one', async () => {
    const { ref } = await made()
    const one = await taken(ref)
    const at = join(foldersIn(folder).snapshots, one.id)
    const files = join(at, readdirSync(at).find((name) => name !== 'snapshot.json')!)
    writeFileSync(join(files, 'd', 'of root'), 'x', { mode: 0o600 })
    await expect(back(one)).rejects.toThrow('not every file of the snapshot could be copied')
    expect(unfinished()).toEqual([])
  })

  test('what a runner gets for its start is there whole before the account can come in, and never in a folder that was there', async () => {
    const given = join(foldersIn(folder).givens, 'one')
    await account.put(given, { token: 'abc', key: 'def' })
    expect(readdirSync(given).sort()).toEqual(['key', 'token'])
    const facts = account.facts()
    if (facts.kind === 'macos') {
      expect([given, join(given, 'token'), join(given, 'key')].map((path) => [statSync(path).uid, statSync(path).mode & 0o777])).toEqual([[facts.uid, 0o700], [facts.uid, 0o600], [facts.uid, 0o600]])
      await expect(account.put(given, { other: 'x' })).rejects.toThrow('EEXIST')
    }
    expect(readFileSync(join(given, 'token'), 'utf8')).toBe('abc')
  })

  test('what a copy left behind that was broken off is gone after the next start', () => {
    const { disks: at } = foldersIn(folder)
    for (const name of ['0123456789abcdef.new', `${crypto.randomUUID()}.copy`]) mkdirSync(join(at, name, 'd'), { recursive: true })
    const others = readdirSync(at).filter((name) => !/\.(new|copy)$/.test(name))
    new Disks(folder, account)
    expect(readdirSync(at).sort()).toEqual(others.sort())
    expect(existsSync(foldersIn(folder).gone) ? readdirSync(foldersIn(folder).gone) : []).toEqual([])
  })
})
