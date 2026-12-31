/**
 * The contract of `VolumeCopies` (MCH-1), which every provider passes that gives threads machines of their own: Docker, the
 * hosted adapter on the made-up host, and the doubles of Fly.io and Kubernetes. A test file calls it beside
 * `runProviderContract`, with the same harness.
 *
 * Only for test files (it imports bun:test).
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { contractSpec, type ContractHarness } from './provider-contract.ts'
import type { RunnerSpec } from './provider.ts'
import { newCopyRef, VolumeCopyError, type VolumeCopies } from './volume-copies.ts'

export interface CopiesHarness extends ContractHarness {
  volume: NonNullable<ContractHarness['volume']>
}

export function runVolumeCopiesContract(name: string, make: () => Promise<CopiesHarness | { skip: string }>, opts: { timeoutMs?: number } = {}): void {
  const timeout = opts.timeoutMs ?? 180_000
  let made: Promise<CopiesHarness | { skip: string }> | null = null
  const runners: string[] = []
  const volumes: string[] = []
  const refs: string[] = []

  const ready = async (): Promise<{ h: CopiesHarness; copies: VolumeCopies } | null> => {
    const h = await (made ??= make())
    if ('skip' in h) {
      console.log(`[volume-copies-contract] ${name}: skipped (${h.skip})`)
      return null
    }
    if (!h.provider.copies) throw new Error(`volume copies contract: ${name} has no copies`)
    return { h, copies: h.provider.copies }
  }

  afterAll(async () => {
    const h = await (made ?? { skip: '' })
    if ('skip' in h) return
    for (const ref of runners) await h.provider.delete(ref).catch(() => {})
    for (const ref of volumes) await h.provider.deleteVolume(ref).catch(() => {})
    for (const ref of refs) await h.provider.copies?.deleteCopy(ref).catch(() => {})
    await h.cleanup?.()
  }, timeout)

  const run = async (h: CopiesHarness, spec: RunnerSpec): Promise<string> => {
    volumes.push((await h.provider.ensureVolume(spec)).volumeRef)
    const { providerRef } = await h.provider.create(spec)
    runners.push(providerRef)
    await h.provider.start(providerRef)
    const deadline = Date.now() + (h.runningWithinMs ?? 30_000)
    while ((await h.provider.status(providerRef)).phase !== 'running') {
      if (Date.now() > deadline) throw new Error('volume copies contract: the runner reports running')
      await Bun.sleep(50)
    }
    return providerRef
  }

  const threadSpec = (h: CopiesHarness, workspace: RunnerSpec, copyRef: string): RunnerSpec => {
    const spec = contractSpec(h.image, { orgId: workspace.orgId, workspaceId: Bun.randomUUIDv7() })
    return { ...spec, volume: { ...spec.volume, from: { copyRef } } }
  }

  const copy = async (copies: VolumeCopies, workspace: RunnerSpec, whileHeld?: () => Promise<void>): Promise<string> => {
    const copyRef = newCopyRef()
    refs.push(copyRef)
    const started = await copies.begin(copyRef, { orgId: workspace.orgId, workspaceId: workspace.workspaceId })
    await whileHeld?.()
    await started.cut()
    await started.settled()
    return copyRef
  }

  const codeOf = (promise: Promise<unknown>): Promise<string> => promise.then(() => 'no error', (error: unknown) => (error instanceof VolumeCopyError ? error.code : String(error)))

  describe(`VolumeCopies contract: ${name}`, () => {
    test(
      'the machines of two threads start on one copy with the files of the workspace, and each writes for itself',
      async () => {
        const found = await ready()
        if (!found) return
        const { h, copies } = found
        const workspace = contractSpec(h.image)
        const runner = await run(h, workspace)
        await h.volume.write(runner, 'installed.txt', 'installed')
        await h.volume.write(runner, 'late.txt', 'first')
        // What is written until the cut is in the copy, also when the copy has begun
        const copyRef = await copy(copies, workspace, () => h.volume.write(runner, 'late.txt', 'before the cut'))
        await h.volume.write(runner, 'late.txt', 'after the cut')
        await h.volume.write(runner, 'new.txt', 'new in the workspace')

        const [a, b] = [threadSpec(h, workspace, copyRef), threadSpec(h, workspace, copyRef)]
        const [inA, inB] = [await run(h, a), await run(h, b)]
        for (const ref of [inA, inB]) {
          expect(await h.volume.read(ref, 'installed.txt')).toBe('installed')
          expect(await h.volume.read(ref, 'late.txt')).toBe('before the cut')
          expect(await h.volume.read(ref, 'new.txt')).toBeNull()
        }
        await h.volume.write(inA, 'installed.txt', 'changed by a')
        expect(await h.volume.read(inB, 'installed.txt')).toBe('installed')
        expect(await h.volume.read(runner, 'installed.txt')).toBe('installed')

        // A machine that sleeps wakes with its own disk
        await h.provider.stop(inA, { graceSeconds: 2 })
        const again = { ...contractSpec(h.image, { orgId: a.orgId, workspaceId: a.workspaceId }), volume: a.volume }
        const woke = (await h.provider.wake(inA, again)).providerRef
        runners.push(woke)
        const deadline = Date.now() + (h.runningWithinMs ?? 30_000)
        while ((await h.provider.status(woke)).phase !== 'running' && Date.now() < deadline) await Bun.sleep(50)
        expect(await h.volume.read(woke, 'installed.txt')).toBe('changed by a')
      },
      timeout,
    )

    test(
      'a copy is listed until it is deleted, deleted twice without an error, and never while a volume needs it',
      async () => {
        const found = await ready()
        if (!found) return
        const { h, copies } = found
        const workspace = contractSpec(h.image)
        const runner = await run(h, workspace)
        await h.volume.write(runner, 'a.txt', 'a')
        const copyRef = await copy(copies, workspace)
        const listed = (await copies.listCopies()).find((one) => one.copyRef === copyRef)
        expect(Date.parse(listed?.createdAt ?? '')).toBeGreaterThan(Date.parse('2026-01-01'))

        const thread = threadSpec(h, workspace, copyRef)
        const inThread = await run(h, thread)
        if (copies.neededUntil === 'volume_deleted') expect(await codeOf(copies.deleteCopy(copyRef))).toBe('in_use')
        await h.provider.delete(inThread)
        await h.provider.deleteVolume(h.provider.volumeRefOf?.(thread.workspaceId) ?? '')
        await copies.deleteCopy(copyRef)
        await copies.deleteCopy(copyRef)
        expect((await copies.listCopies()).some((one) => one.copyRef === copyRef)).toBe(false)
        await copies.deleteCopy(newCopyRef())
      },
      timeout,
    )

    test(
      'a copy that was given up, or begun a second time, leaves one whole copy or none',
      async () => {
        const found = await ready()
        if (!found) return
        const { h, copies } = found
        const workspace = contractSpec(h.image)
        const runner = await run(h, workspace)
        await h.volume.write(runner, 'a.txt', 'one')
        const copyRef = newCopyRef()
        refs.push(copyRef)
        const source = { orgId: workspace.orgId, workspaceId: workspace.workspaceId }
        await (await copies.begin(copyRef, source)).abandon()
        await h.volume.write(runner, 'a.txt', 'two')
        const second = await copies.begin(copyRef, source)
        await second.cut()
        await second.settled()
        expect((await copies.listCopies()).filter((one) => one.copyRef === copyRef)).toHaveLength(1)
        expect(await h.volume.read(await run(h, threadSpec(h, workspace, copyRef)), 'a.txt')).toBe('two')
      },
      timeout,
    )

    test(
      'no volume without its copy, no copy without a volume, and no other name',
      async () => {
        const found = await ready()
        if (!found) return
        const { h, copies } = found
        const workspace = contractSpec(h.image)
        const missing = threadSpec(h, workspace, newCopyRef())
        volumes.push(h.provider.volumeRefOf?.(missing.workspaceId) ?? '')
        expect(await codeOf(h.provider.ensureVolume(missing))).toBe('copy_missing')
        expect(await codeOf(copies.begin(newCopyRef(), { orgId: workspace.orgId, workspaceId: workspace.workspaceId }))).toBe('no_source')
        expect(await codeOf(copies.begin('nexgile-ws-1', { orgId: workspace.orgId, workspaceId: workspace.workspaceId }))).toBe('invalid')
        expect(await codeOf(copies.deleteCopy(`nexgile-ws-${workspace.workspaceId}`))).toBe('invalid')
      },
      timeout,
    )
  })
}
