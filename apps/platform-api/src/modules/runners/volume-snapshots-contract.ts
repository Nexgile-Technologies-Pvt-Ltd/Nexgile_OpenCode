/**
 * The contract every `VolumeSnapshots` passes (OPS-11 step 2), like PLT-07's `provider-contract.ts` for providers. A
 * new implementation adds a test file that calls it:
 *
 *   runSnapshotContract('docker', async () => ({ snapshots, createVolume, deleteVolume, writeFile, readFile, … }))
 *
 * Only for test files (it imports bun:test). The harness reaches the volumes directly (write and read a file), so the
 * suite proves that a restore brings back the same bytes, not only that the calls succeed.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { snapshotTags, SnapshotError, type SnapshotRef, type VolumeSnapshots } from './volume-snapshots.ts'

export interface SnapshotHarness {
  snapshots: VolumeSnapshots
  /** Creates the volume of a new workspace (the provider's `ensureVolume`) and returns its ref. */
  createVolume(workspace: { orgId: string; workspaceId: string }): Promise<string>
  deleteVolume(volumeRef: string): Promise<void>
  /** Writes a file under the volume's root (folders are created). */
  writeFile(volumeRef: string, path: string, bytes: Uint8Array): Promise<void>
  readFile(volumeRef: string, path: string): Promise<Uint8Array | null>
  /** The region snapshots are taken in, and another region to copy to. */
  region: string
  otherRegion: string
  /** GiB of the volume that the test of a build's disk restores into (default 20). */
  restoreSizeGiB?: number
  /** Size of the large test file (default 4 MiB). */
  largeFileBytes?: number
  /**
   * False for an implementation that cannot copy a snapshot to another region (OPS-11 M2's Kubernetes binding: a
   * cluster's VolumeSnapshots stay in its region): the suite then
   * checks that a copy is refused as `invalid` and leaves no snapshot behind. Default true. `'never'`: there is no other
   * place at all (MCH-9: a machine of a customer), so every copy is refused, also of a snapshot that nobody knows.
   */
  crossRegionCopy?: boolean | 'never'
  cleanup?(): Promise<void>
}

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n)
  for (let i = 0; i < n; i += 65_536) crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65_536)))
  return out
}

const ids = () => ({ orgId: Bun.randomUUIDv7(), workspaceId: Bun.randomUUIDv7() })

async function rejectsWith(promise: Promise<unknown>, code: SnapshotError['code']): Promise<void> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(SnapshotError)
  expect((err as SnapshotError).code).toBe(code)
}

export function runSnapshotContract(name: string, make: () => Promise<SnapshotHarness | { skip: string }>, opts: { timeoutMs?: number } = {}): void {
  const timeout = opts.timeoutMs ?? 120_000
  let harness: SnapshotHarness | null = null
  let skipped: string | null = null
  const volumes = new Set<string>()
  const taken = new Set<string>()

  const ready = async (): Promise<SnapshotHarness | null> => {
    if (harness || skipped) return harness
    const made = await make()
    if ('skip' in made) {
      skipped = made.skip
      console.log(`[snapshot-contract] ${name}: skipped (${made.skip})`)
      return null
    }
    harness = made
    return harness
  }

  // The suite's time limit, not bun's 5 s for a hook: on a real cluster each deletion waits for the API server.
  afterAll(async () => {
    if (!harness) return
    for (const id of taken) await harness.snapshots.deleteSnapshot(id).catch(() => {})
    for (const v of volumes) await harness.deleteVolume(v).catch(() => {})
    await harness.cleanup?.()
  }, timeout)

  const volume = async (h: SnapshotHarness, workspace = ids()) => {
    const ref = await h.createVolume(workspace)
    volumes.add(ref)
    return { ref, workspace }
  }

  const snapshot = async (h: SnapshotHarness, ref: string, workspace: { orgId: string; workspaceId: string }, reason: SnapshotRef['reason'] = 'manual') => {
    const s = await h.snapshots.snapshotVolume(ref, reason, snapshotTags(workspace, reason))
    taken.add(s.id)
    return s
  }

  describe(`VolumeSnapshots contract: ${name}`, () => {
    test(
      'snapshot then restore into a new workspace brings back every file byte for byte',
      async () => {
        const h = await ready()
        if (!h) return
        const { ref, workspace } = await volume(h)
        const large = randomBytes(h.largeFileBytes ?? 4 * 1024 * 1024)
        const small = new TextEncoder().encode('kept\n')
        await h.writeFile(ref, 'workspace/large.bin', large)
        await h.writeFile(ref, 'config/sessions/one/state.json', small)
        await h.writeFile(ref, 'workspace/empty', new Uint8Array(0))
        const before = Date.now()
        const s = await snapshot(h, ref, workspace, 'stop')
        expect(s).toMatchObject({ volumeRef: ref, region: h.region, reason: 'stop' })
        expect(Date.parse(s.takenAt)).toBeGreaterThanOrEqual(before - 5_000)
        expect(Date.parse(s.takenAt)).toBeLessThanOrEqual(Date.now() + 5_000)

        const target = ids()
        const restored = await h.snapshots.restoreVolume(s, { workspaceId: target.workspaceId })
        volumes.add(restored.volumeRef)
        expect(restored.volumeRef).not.toBe(ref)
        expect(sha256((await h.readFile(restored.volumeRef, 'workspace/large.bin')) ?? new Uint8Array())).toBe(sha256(large))
        expect(new TextDecoder().decode((await h.readFile(restored.volumeRef, 'config/sessions/one/state.json')) ?? new Uint8Array())).toBe('kept\n')
        expect((await h.readFile(restored.volumeRef, 'workspace/empty'))?.length).toBe(0)
      },
      timeout,
    )

    test(
      'a snapshot keeps the files as they were when it was taken',
      async () => {
        const h = await ready()
        if (!h) return
        const { ref, workspace } = await volume(h)
        await h.writeFile(ref, 'workspace/notes.txt', new TextEncoder().encode('first'))
        const s = await snapshot(h, ref, workspace)
        await h.writeFile(ref, 'workspace/notes.txt', new TextEncoder().encode('second'))
        await h.writeFile(ref, 'workspace/later.txt', new TextEncoder().encode('later'))
        const restored = await h.snapshots.restoreVolume(s, { workspaceId: ids().workspaceId })
        volumes.add(restored.volumeRef)
        expect(new TextDecoder().decode((await h.readFile(restored.volumeRef, 'workspace/notes.txt')) ?? new Uint8Array())).toBe('first')
        expect(await h.readFile(restored.volumeRef, 'workspace/later.txt')).toBeNull()
      },
      timeout,
    )

    test(
      'a restore never overwrites: a target workspace whose volume exists is refused and keeps its files',
      async () => {
        const h = await ready()
        if (!h) return
        const a = await volume(h)
        const b = await volume(h)
        await h.writeFile(b.ref, 'workspace/mine.txt', new TextEncoder().encode('b'))
        const s = await snapshot(h, a.ref, a.workspace)
        await rejectsWith(h.snapshots.restoreVolume(s, { workspaceId: b.workspace.workspaceId }), 'exists')
        expect(new TextDecoder().decode((await h.readFile(b.ref, 'workspace/mine.txt')) ?? new Uint8Array())).toBe('b')
        await rejectsWith(h.snapshots.restoreVolume(s, { workspaceId: '../escape' }), 'invalid')
      },
      timeout,
    )

    test(
      'listSnapshots names only that volume, newest first; delete removes one, twice is fine, an unknown id is fine',
      async () => {
        const h = await ready()
        if (!h) return
        const a = await volume(h)
        const b = await volume(h)
        const first = await snapshot(h, a.ref, a.workspace, 'scheduled')
        await Bun.sleep(1_100)
        const second = await snapshot(h, a.ref, a.workspace, 'stop')
        const other = await snapshot(h, b.ref, b.workspace)
        const listed = await h.snapshots.listSnapshots(a.ref)
        expect(listed.map((s) => s.id)).toEqual([second.id, first.id])
        expect(listed.some((s) => s.id === other.id)).toBe(false)
        expect(listed[0]).toEqual(second)

        await h.snapshots.deleteSnapshot(first.id)
        await h.snapshots.deleteSnapshot(first.id)
        await h.snapshots.deleteSnapshot(`snap-unknown-${Bun.randomUUIDv7()}`)
        expect((await h.snapshots.listSnapshots(a.ref)).map((s) => s.id)).toEqual([second.id])
        await rejectsWith(h.snapshots.restoreVolume(first, { workspaceId: ids().workspaceId }), 'not_found')
      },
      timeout,
    )

    test(
      'copySnapshotToRegion gives a restorable snapshot in the other region (or is refused where copies are not offered); bad regions and unknown ids are refused',
      async () => {
        const h = await ready()
        if (!h) return
        const { ref, workspace } = await volume(h)
        await h.writeFile(ref, 'workspace/copied.txt', new TextEncoder().encode('across'))
        const s = await snapshot(h, ref, workspace, 'scheduled')
        if (h.crossRegionCopy === false || h.crossRegionCopy === 'never') {
          await rejectsWith(h.snapshots.copySnapshotToRegion(s.id, h.otherRegion), 'invalid')
          expect((await h.snapshots.listSnapshots(ref)).map((x) => x.id)).toEqual([s.id])
          await rejectsWith(h.snapshots.copySnapshotToRegion(s.id, 'Not A Region'), 'invalid')
          await rejectsWith(h.snapshots.copySnapshotToRegion(`snap-unknown-${Bun.randomUUIDv7()}`, h.otherRegion), h.crossRegionCopy === false ? 'not_found' : 'invalid')
          return
        }
        const copy = await h.snapshots.copySnapshotToRegion(s.id, h.otherRegion)
        taken.add(copy.id)
        expect(copy.id).not.toBe(s.id)
        expect(copy).toMatchObject({ volumeRef: ref, region: h.otherRegion, reason: 'scheduled', takenAt: s.takenAt })
        expect((await h.snapshots.listSnapshots(ref)).map((x) => x.id).sort()).toEqual([s.id, copy.id].sort())
        const restored = await h.snapshots.restoreVolume(copy, { workspaceId: ids().workspaceId })
        volumes.add(restored.volumeRef)
        expect(new TextDecoder().decode((await h.readFile(restored.volumeRef, 'workspace/copied.txt')) ?? new Uint8Array())).toBe('across')

        await rejectsWith(h.snapshots.copySnapshotToRegion(s.id, h.region), 'invalid')
        await rejectsWith(h.snapshots.copySnapshotToRegion(s.id, 'Not A Region'), 'invalid')
        await rejectsWith(h.snapshots.copySnapshotToRegion(`snap-unknown-${Bun.randomUUIDv7()}`, h.otherRegion), 'not_found')
      },
      timeout,
    )

    test(
      'a snapshot of a volume that is gone: its reason is kept, and the size of the new volume can be said',
      async () => {
        const h = await ready()
        if (!h) return
        const { ref, workspace } = await volume(h)
        await h.writeFile(ref, 'workspace/built.txt', new TextEncoder().encode('built'))
        const s = await snapshot(h, ref, workspace, 'manual')
        expect(s.reason).toBe('manual')
        await h.deleteVolume(ref)
        volumes.delete(ref)
        expect((await h.snapshots.listSnapshots(ref)).map((x) => [x.id, x.reason])).toEqual([[s.id, 'manual']])
        const target = ids()
        for (const sizeGiB of [0, -1, 1.5, Number.NaN]) await rejectsWith(h.snapshots.restoreVolume(s, { workspaceId: target.workspaceId, sizeGiB }), 'invalid')
        const restored = await h.snapshots.restoreVolume(s, { workspaceId: target.workspaceId, sizeGiB: h.restoreSizeGiB ?? 20 })
        volumes.add(restored.volumeRef)
        expect(new TextDecoder().decode((await h.readFile(restored.volumeRef, 'workspace/built.txt')) ?? new Uint8Array())).toBe('built')
      },
      timeout,
    )

    test(
      'wrong tags, an unknown reason and a missing volume are refused and leave no snapshot',
      async () => {
        const h = await ready()
        if (!h) return
        const { ref, workspace } = await volume(h)
        await rejectsWith(h.snapshots.snapshotVolume(ref, 'manual', { 'nexgile:workspace-id': workspace.workspaceId }), 'invalid')
        await rejectsWith(h.snapshots.snapshotVolume(ref, 'manual', { ...snapshotTags(workspace, 'manual'), name: 'a person typed this' }), 'invalid')
        await rejectsWith(h.snapshots.snapshotVolume(ref, 'manual', { ...snapshotTags(workspace, 'manual'), 'nexgile:org-id': 'Acme Corp' }), 'invalid')
        await rejectsWith(h.snapshots.snapshotVolume(ref, 'stop', snapshotTags(workspace, 'manual')), 'invalid')
        await rejectsWith(h.snapshots.snapshotVolume(ref, 'hourly' as never, snapshotTags(workspace, 'manual')), 'invalid')
        expect(await h.snapshots.listSnapshots(ref)).toEqual([])
        const missing = ids()
        await rejectsWith(h.snapshots.snapshotVolume(`nexgile-ws-${missing.workspaceId}`, 'manual', snapshotTags(missing, 'manual')), 'not_found')
      },
      timeout,
    )
  })
}
