/** The workspace makes room by itself before its disk is full (`disk-room.ts`). */
import { describe, expect, test } from 'bun:test'
import { createDiskRoom, MAKE_ROOM_AGAIN_MS, readRoom, type DiskRoomStep, type Room } from '../disk-room.ts'
import { createDiskWatch } from '../disk-watch.ts'

const GIB = 1024 ** 3

/** A disk of `size` GiB. */
function diskOf(size: number, used: number) {
  const disk = { size, used, at: 0, isReadable: true }
  const logged: Array<Record<string, unknown>> = []
  const read = (): Room | null => (disk.isReadable ? { usedRatio: disk.used / disk.size, freeBytes: (disk.size - disk.used) * GIB } : null)
  /** Things of `each` GiB that go one after the other. */
  const holding = (name: string, count: number, each: number): DiskRoomStep & { left: number } => ({
    name,
    left: count,
    async run(hasRoom) {
      let gone = 0
      while (this.left > 0 && !hasRoom()) {
        await Promise.resolve()
        this.left -= 1
        gone += 1
        disk.used -= each
      }
      return gone
    },
  })
  const made = (...steps: DiskRoomStep[]) => createDiskRoom({ read, steps, log: event => logged.push(event), now: () => disk.at })
  return { disk, logged, holding, made }
}

describe('room is made before the disk is full', () => {
  test('from 85% used on, and only until less than 80% is used', async () => {
    const { disk, logged, holding, made } = diskOf(10, 8.4)
    const threads = holding('threads', 20, 0.25)
    const check = made(threads)
    await check({ full: false })
    expect(threads.left).toBe(20)
    expect(logged).toEqual([])

    disk.used = 8.5
    await check({ full: false })
    expect(disk.used).toBe(7.75)
    expect(logged).toMatchObject([{ before: { usedRatio: 0.85 }, after: { usedRatio: 0.775 }, gone: { threads: 3 } }])
    await check({ full: false })
    expect(logged).toHaveLength(1)
  })

  test('the steps go in their order, and a later one has nothing to do once there is room', async () => {
    const { disk, logged, holding, made } = diskOf(10, 9)
    const [copies, threads, more] = [holding('copies', 2, 0.1), holding('threads', 9, 0.5), holding('more', 9, 1)]
    await made(copies, threads, more)({ full: false })
    expect([copies.left, threads.left, more.left]).toEqual([0, 7, 9])
    expect(disk.used).toBeCloseTo(7.8)
    expect(logged[0]!.gone).toEqual({ copies: 2, threads: 2 })
  })

  test('a large disk with a lot of room is left alone, until the workspace itself takes no new work', async () => {
    const { disk, holding, made } = diskOf(1000, 940)
    const threads = holding('threads', 100, 1)
    const check = made(threads)
    await check({ full: false })
    expect(threads.left).toBe(100)
    disk.used = 950
    await check({ full: true })
    // below 90% new work is taken again, and 10 GiB are more than free
    expect(disk.used).toBe(899)
  })

  test('a disk that runs out of places for files is short as well, with most of its bytes free', async () => {
    const { disk, logged, holding } = diskOf(10, 4)
    const files = { usedRatio: 0.9, free: 65_000 }
    const threads = holding('threads', 0, 0)
    threads.run = async (hasRoom) => {
      let gone = 0
      for (; !hasRoom(); gone += 1) files.usedRatio -= 0.05
      return gone
    }
    const check = createDiskRoom({ read: () => ({ usedRatio: disk.used / disk.size, freeBytes: 6 * GIB, files: { ...files } }), steps: [threads], log: event => logged.push(event) })
    await check({ full: false })
    expect(logged).toMatchObject([{ gone: { threads: 2 }, before: { files: { free: 65_000 } } }])
    // a large disk has places for many more
    Object.assign(files, { usedRatio: 0.9, free: 6_000_000 })
    await check({ full: false })
    expect(logged).toHaveLength(1)
  })

  test('with nothing left that may go, it is tried again after ten minutes, and at once when the disk has become full', async () => {
    const { disk, logged, holding, made } = diskOf(10, 9)
    const check = made(holding('threads', 0, 1))
    await check({ full: false })
    await check({ full: false })
    disk.at += MAKE_ROOM_AGAIN_MS - 1
    await check({ full: false })
    expect(logged).toHaveLength(1)
    await check({ full: true })
    await check({ full: true })
    expect(logged).toHaveLength(2)
    disk.at += MAKE_ROOM_AGAIN_MS
    await check({ full: true })
    expect(logged).toHaveLength(3)
  })

  test('a step that fails does not hold up the next one, and says so in the log', async () => {
    const { logged, holding, made } = diskOf(10, 9)
    const threads = holding('threads', 9, 1)
    await made({ name: 'copies', run: () => Promise.reject(new Error('no such folder')) }, threads)({ full: false })
    expect(threads.left).toBe(7)
    expect(logged).toMatchObject([{ gone: { threads: 2 }, failed: { copies: 'no such folder' } }])
  })

  test('the checks that come while room is made start nothing, and a disk that cannot be read any more takes nothing', async () => {
    const { disk, logged, holding, made } = diskOf(10, 9)
    const threads = holding('threads', 20, 0.1)
    const check = made({ name: 'slow', run: async () => { await Bun.sleep(20); disk.isReadable = false; return 0 } }, threads)
    await Promise.all([check({ full: false }), check({ full: false }), check({ full: true })])
    expect(logged).toHaveLength(1)
    expect(threads.left).toBe(20)
    await check({ full: true })
    expect(logged).toHaveLength(1)
  })

  test('the room of a real folder is read, and that of one that is not there is not known', () => {
    const room = readRoom(import.meta.dir)!
    expect(room.usedRatio).toBeGreaterThan(0)
    expect(room.freeBytes).toBeGreaterThan(0)
    expect(readRoom('/not/there')).toBeNull()
    const stats = { blocks: 100n, bfree: 20n, bavail: 15n, bsize: 4096n }
    expect(readRoom('/data', () => stats)).toEqual({ usedRatio: 80 / 95, freeBytes: 15 * 4096 })
    expect(readRoom('/data', () => ({ ...stats, files: 1000n, ffree: 10n }))).toMatchObject({ usedRatio: 80 / 95, files: { usedRatio: 0.99, free: 10 } })
  })

  test('the watch tells of each check, after it has told that the disk is full', () => {
    const heard: string[] = []
    const stats = { blocks: 100, bfree: 20, bavail: 20, bsize: 4096 }
    const watch = createDiskWatch({ dataDir: '/data', statfs: () => stats, onChange: ({ full }) => heard.push(`full ${full}`), onCheck: ({ full }) => heard.push(`check ${full}`) })
    watch.check()
    stats.bfree = stats.bavail = 3
    watch.check()
    expect(heard).toEqual(['check false', 'full true', 'check true'])
  })
})
