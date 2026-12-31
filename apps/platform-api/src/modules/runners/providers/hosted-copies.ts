/**
 * Copies of a workspace's volume for its threads on a host (MCH-1, `volume-copies.ts`): what `HostedRunnerProvider` makes of
 * the host's own copies (`runner-host.ts` `HostCopy`): a fork of the volume on Fly.io, a VolumeSnapshot on Kubernetes.
 *
 * The host copies the whole disk, so nothing can be done before the workspace stands still, and what a thread may not have
 * is in the copy until the thread's runner removed it (`apps/cloud-runner/src/volume-copy.ts`); no other program runs on
 * the volume before that. The hold ends when the host says that the moment of the copy is over (`isCut`), not when the copy
 * can be used, which may take minutes.
 */
import { checkCopyRef, isCopyRef, VolumeCopyError, type CopyRef, type CopySource, type StartedCopy, type VolumeCopies } from '../volume-copies.ts'
import type { HostCall, HostCopy, RunnerHost } from './runner-host.ts'

export interface HostedCopiesOptions {
  host: RunnerHost
  /** `HostedRunnerProvider.call`: one host call under the deadline, its errors as `HostedProviderError`. */
  call<T>(method: string, fn: (c: HostCall) => Promise<T>): Promise<T>
  volumeNameOf(workspaceId: string): string
  codeOf(error: unknown): string | null
  pollMs: number
  deleteConfirmMs: number
  /** How long a host may take until a copy can be used (default 15 minutes: it may move the data to its own storage first). */
  settleWithinMs?: number
}

export class HostedVolumeCopies implements VolumeCopies {
  readonly neededUntil = 'started'
  readonly copiesBlocks = true

  constructor(private readonly o: HostedCopiesOptions) {}

  get holdMaxMs(): number {
    return this.o.host.copyHoldMaxMs
  }

  async begin(copyRef: string, source: CopySource): Promise<StartedCopy> {
    checkCopyRef(copyRef)
    const { host } = this.o
    const volumeName = this.o.volumeNameOf(source.workspaceId)
    if (!(await this.ask('beginCopy', (c) => host.getVolume(volumeName, c)))) throw new VolumeCopyError('no_source', 'the workspace has no volume')
    await this.deleteCopy(copyRef)
    return {
      cut: async () => {
        const deadline = Date.now() + host.copyHoldMaxMs
        let copy: HostCopy | null = await this.ask('cutCopy', (c) => host.createCopy({ name: copyRef, volumeName }, c))
        while (!copy?.isCut) {
          this.check(copy)
          if (Date.now() > deadline) throw new VolumeCopyError('failed', `the host did not take the copy within ${host.copyHoldMaxMs} ms`)
          await Bun.sleep(Math.min(this.o.pollMs, 100))
          copy = await this.ask('cutCopy', (c) => host.getCopy(copyRef, c))
        }
      },
      settled: async () => {
        const deadline = Date.now() + (this.o.settleWithinMs ?? 15 * 60_000)
        for (;;) {
          const copy = await this.ask('settleCopy', (c) => host.getCopy(copyRef, c))
          if (copy?.isReady) return
          this.check(copy)
          if (Date.now() > deadline) throw new VolumeCopyError('failed', 'the host did not finish the copy')
          await Bun.sleep(this.o.pollMs)
        }
      },
      abandon: async () => {},
    }
  }

  async deleteCopy(copyRef: string): Promise<void> {
    checkCopyRef(copyRef)
    const { host } = this.o
    try {
      await this.ask('deleteCopy', (c) => host.deleteCopy(copyRef, c))
    } catch (error) {
      if (!(error instanceof VolumeCopyError && error.code === 'copy_missing')) throw error
      return
    }
    const deadline = Date.now() + this.o.deleteConfirmMs
    while (await this.ask('deleteCopy', (c) => host.getCopy(copyRef, c))) {
      if (Date.now() > deadline) throw new VolumeCopyError('failed', `the host did not remove the copy within ${this.o.deleteConfirmMs} ms`)
      await Bun.sleep(this.o.pollMs)
    }
  }

  async listCopies(): Promise<CopyRef[]> {
    const all = await this.ask('listCopies', (c) => this.o.host.listCopies(c))
    return all.filter((copy) => isCopyRef(copy.name)).map((copy) => ({ copyRef: copy.name, createdAt: copy.createdAt }))
  }

  private check(copy: HostCopy | null): void {
    if (!copy) throw new VolumeCopyError('failed', 'the copy is gone')
    if (copy.failed) throw new VolumeCopyError('failed', `the host could not make the copy: ${copy.failed.slice(0, 200)}`)
  }

  private async ask<T>(method: string, fn: (c: HostCall) => Promise<T>): Promise<T> {
    try {
      return await this.o.call(method, fn)
    } catch (error) {
      throw toCopyError(error, this.o.codeOf(error))
    }
  }
}

export function toCopyError(error: unknown, code: string | null): unknown {
  if (error instanceof VolumeCopyError || code === null) return error
  const message = error instanceof Error ? error.message : String(error)
  return new VolumeCopyError(code === 'not_found' ? 'copy_missing' : code === 'quota' ? 'no_space' : code === 'conflict' ? 'in_use' : 'failed', message)
}
