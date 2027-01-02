/**
 * RUN-09 step 6: the disk watcher (disk-watch.ts). Fake `statfs` readings drive it; one check reads the real
 * temp folder.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CodedError } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { setNewWorkGuard } from '@nexgile/shared/utils/new-work-guard'
import {
  DISK_CHECK_MS,
  DISK_CLEAR_BELOW,
  DISK_FULL_AT,
  DISK_FULL_CHANNELS,
  DISK_FULL_I18N_KEY,
  DISK_FULL_MESSAGE,
  STATUS_CHANGED_PUSH,
  createDiskWatch,
  diskFullOverride,
  nextFull,
  roomLeft,
  usedRatio,
  type DiskState,
  type StatFsLike,
} from '../disk-watch'

/** A volume of 1000 blocks with `usedPercent` in use and `reservedForRoot` blocks only root may use */
function volume(usedPercent: number, reservedForRoot = 0): StatFsLike {
  const blocks = 1000 + reservedForRoot
  const used = Math.round((usedPercent / 100) * 1000)
  return { blocks, bfree: blocks - used, bavail: 1000 - used, bsize: 4096 }
}

describe('usedRatio', () => {
  it('a file system without a place for one more file is as full as one without a free block', () => {
    const half = { blocks: 1000, bfree: 500, bavail: 500, bsize: 4096 }
    expect(usedRatio({ ...half, files: 655_360, ffree: 6_553 })).toBeCloseTo(0.99, 2)
    expect(usedRatio({ ...half, files: 655_360n, ffree: 655_349n })).toBe(0.5)
    // Btrfs has no such limit and says 0; a network share may say what cannot be
    for (const files of [{ files: 0, ffree: 0 }, { files: 10, ffree: 20 }, { files: 10, ffree: -1 }, { files: Number.NaN, ffree: 0 }, {}]) expect(usedRatio({ ...half, ...files })).toBe(0.5)
  })

  it('counts as df does', () => {
    expect(usedRatio(volume(50))).toBe(0.5)
    expect(usedRatio(volume(0))).toBe(0)
    expect(usedRatio(volume(100))).toBe(1)
  })

  it('leaves out the blocks reserved for root, as df does', () => {
    // 5% reserved: df shows 950 of 950 usable blocks used as 100%
    expect(usedRatio({ blocks: 1000, bfree: 50, bavail: 0, bsize: 4096 })).toBe(1)
    expect(usedRatio(volume(95, 50))).toBeCloseTo(0.95, 10)
  })

  it('reads bigint fields', () => {
    expect(usedRatio({ blocks: 1000n, bfree: 100n, bavail: 100n, bsize: 4096n })).toBe(0.9)
  })

  it('is 1 on a volume with nothing left', () => {
    expect(usedRatio({ blocks: 100, bfree: 0, bavail: 0, bsize: 1 })).toBe(1)
  })

  it('is null for a reading that makes no sense', () => {
    expect(usedRatio({ blocks: 0, bfree: 0, bavail: 0, bsize: 4096 })).toBeNull()
    expect(usedRatio({ blocks: 100, bfree: 200, bavail: 200, bsize: 4096 })).toBeNull()
    expect(usedRatio({ blocks: Number.NaN, bfree: 0, bavail: 0, bsize: 4096 })).toBeNull()
    expect(usedRatio({ blocks: 100, bfree: 100, bavail: 0, bsize: 4096 })).toBeNull()
  })
})

describe('roomLeft', () => {
  it('is what may be written until the volume counts as full', () => {
    // 950 of 1000 blocks may be used
    expect(roomLeft(volume(50))).toBe(450 * 4096)
    expect(roomLeft(volume(0))).toBe(950 * 4096)
    expect(roomLeft(volume(94))).toBe(10 * 4096)
    // As `usedRatio`, without the blocks reserved for root
    expect(roomLeft(volume(50, 50))).toBe(450 * 4096)
    // A volume that takes it all is just not full
    const left = roomLeft(volume(50))! / 4096
    expect(usedRatio(volume(50 + (left - 1) / 10))!).toBeLessThan(DISK_FULL_AT)
  })

  it('is never less than nothing, and null for a reading that makes no sense', () => {
    for (const percent of [95, 97, 100]) expect(roomLeft(volume(percent))).toBe(0)
    expect(roomLeft({ blocks: 0, bfree: 0, bavail: 0, bsize: 4096 })).toBeNull()
  })
})

describe('nextFull', () => {
  it('is full from 95%', () => {
    expect(DISK_FULL_AT).toBe(0.95)
    expect(nextFull(false, 0.95)).toBe(true)
    expect(nextFull(false, 0.9499)).toBe(false)
    expect(nextFull(true, 1)).toBe(true)
  })

  it('clears below 90%', () => {
    expect(DISK_CLEAR_BELOW).toBe(0.9)
    expect(nextFull(true, 0.8999)).toBe(false)
    expect(nextFull(true, 0.9)).toBe(true)
  })

  it('stays as it was between 90% and 95%', () => {
    for (const ratio of [0.9, 0.92, 0.9499]) {
      expect(nextFull(true, ratio)).toBe(true)
      expect(nextFull(false, ratio)).toBe(false)
    }
  })

  it('stays as it was when the volume cannot be read', () => {
    expect(nextFull(true, null)).toBe(true)
    expect(nextFull(false, null)).toBe(false)
  })
})

function harness(readings: Record<string, StatFsLike | Error>) {
  const changes: DiskState[] = []
  let clock = Date.parse('2026-11-29T10:00:00Z')
  const watch = createDiskWatch({
    dataDir: '/data',
    tmpDir: '/tmp',
    statfs: path => {
      const reading = readings[path]
      if (!reading) throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' })
      if (reading instanceof Error) throw reading
      return reading
    },
    onChange: state => changes.push(state),
    now: () => new Date((clock += 1000)),
  })
  return { watch, changes, readings }
}

describe('createDiskWatch', () => {
  it('reads the volume and /tmp at each check', () => {
    const { watch, changes } = harness({ '/data': volume(40), '/tmp': volume(10) })
    const state = watch.check()
    expect(state.full).toBe(false)
    expect(state.data).toEqual({ path: '/data', usedRatio: 0.4 })
    expect(state.tmp).toEqual({ path: '/tmp', usedRatio: 0.1 })
    expect(state.checkedAt).toBe('2026-11-29T10:00:02.000Z')
    expect(watch.state()).toBe(state)
    expect(changes).toEqual([])
  })

  it('refuses new work with DISK_FULL from 95%, and lifts it below 90%', () => {
    const { watch, changes, readings } = harness({ '/data': volume(94), '/tmp': volume(10) })
    watch.check()
    expect(watch.isFull()).toBe(false)
    expect(watch.refusal('session')).toBeNull()

    readings['/data'] = volume(95)
    watch.check()
    expect(watch.isFull()).toBe(true)
    for (const kind of ['session', 'thread', 'clone'] as const) {
      const refusal = watch.refusal(kind)
      expect(refusal).toBeInstanceOf(CodedError)
      expect(refusal?.code).toBe('DISK_FULL')
      expect(refusal?.message).toBe(DISK_FULL_MESSAGE)
    }
    expect(changes.map(state => state.full)).toEqual([true])

    // Between the two lines: no flap either way
    for (const percent of [93, 91, 90, 94, 92]) {
      readings['/data'] = volume(percent)
      watch.check()
      expect(watch.isFull()).toBe(true)
    }
    expect(changes).toHaveLength(1)

    readings['/data'] = volume(89)
    watch.check()
    expect(watch.isFull()).toBe(false)
    expect(watch.refusal('thread')).toBeNull()
    expect(changes.map(state => state.full)).toEqual([true, false])

    readings['/data'] = volume(94)
    watch.check()
    expect(watch.isFull()).toBe(false)
    expect(changes).toHaveLength(2)
  })

  it('is full at its first check when the volume starts full', () => {
    const { watch, changes } = harness({ '/data': volume(99), '/tmp': volume(10) })
    expect(watch.check().full).toBe(true)
    expect(changes.map(state => state.full)).toEqual([true])
  })

  it('looks only at the volume: a full /tmp refuses nothing', () => {
    const { watch, changes } = harness({ '/data': volume(10), '/tmp': volume(100) })
    const state = watch.check()
    expect(state.full).toBe(false)
    expect(state.tmp.usedRatio).toBe(1)
    expect(changes).toEqual([])
  })

  it('keeps the last state while the volume cannot be read, and says why', () => {
    const { watch, changes, readings } = harness({ '/data': volume(97), '/tmp': volume(10) })
    watch.check()
    readings['/data'] = Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })
    const state = watch.check()
    expect(state.full).toBe(true)
    expect(state.data).toEqual({ path: '/data', usedRatio: null, error: 'EIO' })
    expect(changes).toHaveLength(1)

    delete readings['/tmp']
    expect(watch.check().tmp).toEqual({ path: '/tmp', usedRatio: null, error: 'ENOENT' })
  })

  it('reports an error without a code by its message', () => {
    const { watch } = harness({ '/data': new Error('boom'), '/tmp': volume(1) })
    expect(watch.check().data.error).toBe('boom')
  })

  it('says how much room there is, read at that moment; none while it is full, null when it cannot be read', () => {
    const { watch, readings } = harness({ '/data': volume(50) })
    expect(watch.room()).toBe(450 * 4096)
    readings['/data'] = volume(80)
    expect(watch.room()).toBe(150 * 4096)
    readings['/data'] = volume(96)
    watch.check()
    // Still full until it is below 90%
    readings['/data'] = volume(92)
    watch.check()
    expect(watch.room()).toBe(0)
    const unread = harness({ '/data': new Error('EIO') })
    expect(unread.watch.room()).toBeNull()
  })

  it('starts not full and unread before the first check', () => {
    const { watch } = harness({ '/data': volume(99), '/tmp': volume(1) })
    expect(watch.isFull()).toBe(false)
    expect(watch.state().data.usedRatio).toBeNull()
  })

  it('checks at start, then on its interval, and stops', async () => {
    const readings: Record<string, StatFsLike> = { '/data': volume(10), '/tmp': volume(10) }
    let reads = 0
    const watch = createDiskWatch({
      dataDir: '/data',
      tmpDir: '/tmp',
      intervalMs: 20,
      statfs: path => {
        if (path === '/data') reads++
        return readings[path]!
      },
    })
    watch.start()
    expect(reads).toBe(1)
    watch.start()
    expect(reads).toBe(1)
    readings['/data'] = volume(96)
    await Bun.sleep(70)
    expect(reads).toBeGreaterThanOrEqual(2)
    expect(watch.isFull()).toBe(true)
    watch.stop()
    const after = reads
    await Bun.sleep(60)
    expect(reads).toBe(after)
    watch.stop()
  })

  it('checks every 30 seconds by default', () => {
    expect(DISK_CHECK_MS).toBe(30_000)
  })

  it('reads a real folder with the default statfs', () => {
    const watch = createDiskWatch({ dataDir: tmpdir(), tmpDir: tmpdir() })
    const state = watch.check()
    expect(state.data.error).toBeUndefined()
    expect(state.data.usedRatio).toBeGreaterThanOrEqual(0)
    expect(state.data.usedRatio).toBeLessThanOrEqual(1)
  })

  it('reads a missing folder as unreadable', () => {
    const watch = createDiskWatch({ dataDir: '/no/such/folder/run09', tmpDir: tmpdir() })
    expect(watch.check().data).toEqual({ path: '/no/such/folder/run09', usedRatio: null, error: 'ENOENT' })
  })
})

describe('names the runner uses', () => {
  it('refuses the RPC channels the cloud offers that make a new session while full, and nothing else', () => {
    expect([...DISK_FULL_CHANNELS].sort()).toEqual(['sessions:create', 'sessions:import'])
    for (const channel of ['sessions:sendMessage', 'sessions:delete', 'sessions:get', 'threads:sendMessage', 'sessions:importRemoteTransfer']) expect(DISK_FULL_CHANNELS.has(channel)).toBe(false)
    for (const channel of DISK_FULL_CHANNELS) {
      expect(CLOUD_CHANNELS[channel]).toMatchObject({ host: 'runner', status: 'available' })
      expect(CLOUD_CHANNELS[channel]!.note).toContain('(runner override)')
    }
  })

  it('its override refuses with the new-work guard error while it refuses, and runs core otherwise', async () => {
    const calls: unknown[][] = []
    const core = async (_ctx: unknown, ...args: unknown[]) => {
      calls.push(args)
      return { id: 's1' }
    }
    const handler = diskFullOverride()(core as never)
    const ctx = { clientId: 'c1', workspaceId: 'ws' } as never
    const { watch } = harness({ '/data': volume(99), '/tmp': volume(1) })
    watch.check()
    setNewWorkGuard(kind => watch.refusal(kind))
    try {
      let thrown: unknown
      try {
        await handler(ctx, 'ws', { name: 'x' })
      } catch (error) {
        thrown = error
      }
      expect((thrown as CodedError).code).toBe('DISK_FULL')
      expect(calls).toEqual([])
      setNewWorkGuard(null)
      expect(await handler(ctx, 'ws', { name: 'x' })).toEqual({ id: 's1' })
      expect(calls).toEqual([['ws', { name: 'x' }]])
    } finally {
      setNewWorkGuard(null)
    }
  })

  it('has the words clients show for DISK_FULL in en.json, the same as the message', () => {
    const en = JSON.parse(readFileSync(join(import.meta.dir, '../../../../packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
    expect(en[DISK_FULL_I18N_KEY]).toBe(DISK_FULL_MESSAGE)
  })

  it('pushes cloud-workspace:status-changed', () => {
    expect(STATUS_CHANGED_PUSH).toBe('cloud-workspace:status-changed')
  })
})
