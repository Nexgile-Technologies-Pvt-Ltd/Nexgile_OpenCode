/**
 * RUN-09's check 2 on the Docker provider (Aryan's answer on #501, 2026-12-10): the workspace volume is an overlay
 * mounted `nosuid,nodev`, as `profile.json`'s `volume.options` asks. What only a real daemon shows:
 *
 * - through the provider (create, start, stop, wake, delete) the runner sees `/data` as an overlay with `nosuid` and
 *   `nodev`, writes to it as uid 10001, and a file written before the stop is there after the wake;
 * - `deleteVolume` removes the volume and its three layer volumes;
 * - a snapshot restore (OPS-11) makes the same overlay for the target workspace;
 * - a plain volume of that name is refused before any container is made, never mounted without the flags;
 * - a daemon that cannot mount the overlay fails with `OVERLAY_MOUNT_FAILED`'s message (shown here by removing the
 *   work layer, so the mount fails), and no runner runs.
 *
 * A `*.test.ts` that needs Docker only (#367's test-file convention): it skips with a printed reason when `docker info`
 * fails or the image (DOCKER_VOLUME_TEST_IMAGE, default nexgile/cloud-runner:dev: RUN-02's runner, which answers health
 * without a platform and has /data owned by uid 10001) is not present. It never pulls. cloud-runner.yml's
 * `breakout-stack` job runs it with the image it builds and DOCKER_VOLUME_TEST_REQUIRED=1, so there a skip fails.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contractSpec } from '../provider-contract.ts'
import type { RunnerSpec } from '../provider.ts'
import { DockerVolumeSnapshots } from './docker-snapshots.ts'
import { snapshotTags } from '../volume-snapshots.ts'
import {
  DockerRunnerProvider,
  isWorkspaceOverlay,
  layerVolumeName,
  OVERLAY_MOUNT_FAILED,
  plainVolumeMessage,
  spawnDocker,
  VOLUME_LAYERS,
  VOLUME_MOUNT_FLAGS,
  volumeName,
} from './docker.ts'

const IMAGE = process.env.DOCKER_VOLUME_TEST_IMAGE?.trim() || 'nexgile/cloud-runner:dev'
const NETWORK = `nexgile-run09-volume-${process.pid}`
const bootstrapDir = join(mkdtempSync(join(tmpdir(), 'run09-volume-')), 'runner-bootstrap')
const snapshotRoot = mkdtempSync(join(tmpdir(), 'run09-volume-snapshots-'))
const provider = new DockerRunnerProvider({ env: 'test', network: NETWORK, platformUrl: 'http://127.0.0.1:1', bootstrapDir, devGhCaFile: join(bootstrapDir, 'none.pem') })
const workspaces = new Set<string>()

const skipReason: Promise<string | null> = (async () => {
  const info = await spawnDocker(['info', '--format', '{{.ServerVersion}}'])
  if (info.code !== 0) return `docker info failed: ${(info.stderr.trim().split('\n')[0] ?? '').slice(0, 200)}`
  if ((await spawnDocker(['image', 'inspect', '--format', '{{.Id}}', IMAGE])).code !== 0) return `the image ${IMAGE} is not present (DOCKER_VOLUME_TEST_IMAGE; this test never pulls)`
  return null
})()
void skipReason.then((reason) => {
  if (reason) console.log(`[docker-volume] skipping the Docker checks: ${reason}`)
})

/** True when the checks cannot run here; with DOCKER_VOLUME_TEST_REQUIRED=1 (CI) that is a failure instead. */
async function skipped(): Promise<boolean> {
  const reason = await skipReason
  if (reason && process.env.DOCKER_VOLUME_TEST_REQUIRED === '1') throw new Error(`DOCKER_VOLUME_TEST_REQUIRED is set, but ${reason}`)
  return reason !== null
}

afterAll(async () => {
  for (const id of workspaces) {
    const left = await spawnDocker(['container', 'ls', '-aq', '--filter', `label=nexgile.workspace=${id}`])
    for (const c of left.stdout.split('\n').filter(Boolean)) await spawnDocker(['container', 'rm', '-f', c])
    await provider.deleteVolume(volumeName(id)).catch(() => {})
    await spawnDocker(['volume', 'rm', '-f', volumeName(id), ...VOLUME_LAYERS.map((l) => layerVolumeName(id, l))])
  }
  await spawnDocker(['network', 'rm', NETWORK])
  rmSync(join(bootstrapDir, '..'), { recursive: true, force: true })
  rmSync(snapshotRoot, { recursive: true, force: true })
})

function newWorkspace(): { orgId: string; workspaceId: string } {
  const workspace = { orgId: Bun.randomUUIDv7(), workspaceId: Bun.randomUUIDv7() }
  workspaces.add(workspace.workspaceId)
  return workspace
}

/** Runs `script` in the running container, retrying while the runner starts (a `docker exec` needs it running). */
async function inRunner(ref: string, script: string): Promise<string> {
  const deadline = Date.now() + 30_000
  for (;;) {
    const r = await spawnDocker(['container', 'exec', ref, 'sh', '-c', script])
    if (r.code === 0) return r.stdout
    if (Date.now() > deadline) throw new Error(`docker exec in ${ref} failed: ${r.stderr.trim().slice(0, 300)}`)
    await Bun.sleep(250)
  }
}

/** The `/data` line of the container's /proc/mounts: its type and options. */
async function dataMount(ref: string): Promise<{ type: string; options: string[] }> {
  const line = (await inRunner(ref, 'grep " /data " /proc/mounts')).trim()
  const [, , type = '', options = ''] = line.split(' ')
  return { type, options: options.split(',') }
}

async function volumesOf(workspaceId: string): Promise<string[]> {
  const r = await spawnDocker(['volume', 'ls', '-q', '--filter', `label=nexgile.workspace=${workspaceId}`])
  return r.stdout.split('\n').filter(Boolean).sort()
}

describe('the workspace volume on a real daemon (RUN-09 check 2)', () => {
  test(
    "through the provider: /data is an overlay with nosuid,nodev; the runner's file is there after stop and wake; deleteVolume removes all four volumes",
    async () => {
      if (await skipped()) return
      const workspace = newWorkspace()
      const first: RunnerSpec = contractSpec(IMAGE, workspace)
      const { volumeRef } = await provider.ensureVolume(first)
      expect(volumeRef).toBe(volumeName(workspace.workspaceId))
      expect(await volumesOf(workspace.workspaceId)).toEqual([...VOLUME_LAYERS.map((l) => layerVolumeName(workspace.workspaceId, l)), volumeRef].sort())

      const { providerRef } = await provider.create(first)
      await provider.start(providerRef)
      const mounted = await dataMount(providerRef)
      expect(mounted.type).toBe('overlay')
      for (const flag of ['rw', ...VOLUME_MOUNT_FLAGS]) expect(mounted.options).toContain(flag)
      expect(await inRunner(providerRef, 'id -u; echo kept > /data/run09-volume-probe && cat /data/run09-volume-probe')).toBe('10001\nkept\n')

      await provider.stop(providerRef, { graceSeconds: 0 })
      const second = contractSpec(IMAGE, workspace)
      const woken = await provider.wake(providerRef, second)
      expect(woken.providerRef).not.toBe(providerRef)
      const again = await dataMount(woken.providerRef)
      expect(again.type).toBe('overlay')
      for (const flag of VOLUME_MOUNT_FLAGS) expect(again.options).toContain(flag)
      expect(await inRunner(woken.providerRef, 'cat /data/run09-volume-probe')).toBe('kept\n')

      await provider.delete(woken.providerRef)
      await provider.deleteVolume(volumeRef)
      expect(await volumesOf(workspace.workspaceId)).toEqual([])
    },
    120_000,
  )

  test(
    "a snapshot restore makes the target's volume the same overlay, with the snapshot's files",
    async () => {
      if (await skipped()) return
      const source = newWorkspace()
      const target = newWorkspace()
      const { volumeRef } = await provider.ensureVolume(contractSpec(IMAGE, source))
      // The runner image's tar, as root, as the snapshot helper runs it.
      expect((await spawnDocker(['run', '--rm', '--network', 'none', '--user', '0:0', '--mount', `type=volume,source=${volumeRef},target=/v`, '--entrypoint', 'sh', IMAGE, '-c', 'echo restored > /v/run09-file'])).code).toBe(0)
      const snapshots = new DockerVolumeSnapshots({ helperImage: IMAGE, root: snapshotRoot })
      const snap = await snapshots.snapshotVolume(volumeRef, 'manual', snapshotTags(source, 'manual'))
      const restored = await snapshots.restoreVolume(snap, { workspaceId: target.workspaceId })
      expect(restored.volumeRef).toBe(volumeName(target.workspaceId))
      const options = await spawnDocker(['volume', 'inspect', '--format', '{{json .Options}}', restored.volumeRef])
      expect(isWorkspaceOverlay(options.stdout.trim())).toBe(true)
      const label = await spawnDocker(['volume', 'inspect', '--format', '{{index .Labels "nexgile.restored-from"}}', restored.volumeRef])
      expect(label.stdout.trim()).toBe(snap.id)
      const read = await spawnDocker(['run', '--rm', '--network', 'none', '--user', '0:0', '--mount', `type=volume,source=${restored.volumeRef},target=/v`, '--entrypoint', 'sh', IMAGE, '-c', 'grep " /v " /proc/mounts; cat /v/run09-file'])
      expect(read.stdout).toContain(' /v overlay ')
      expect(read.stdout).toMatch(/nosuid,nodev/)
      expect(read.stdout).toEndWith('restored\n')
      await snapshots.deleteSnapshot(snap.id)
    },
    60_000,
  )

  test(
    'a plain volume of that name is refused by ensureVolume and create, and no container is made',
    async () => {
      if (await skipped()) return
      const workspace = newWorkspace()
      const name = volumeName(workspace.workspaceId)
      expect((await spawnDocker(['volume', 'create', '--label', `nexgile.workspace=${workspace.workspaceId}`, name])).code).toBe(0)
      const spec = contractSpec(IMAGE, workspace)
      await expect(provider.ensureVolume(spec)).rejects.toThrow(plainVolumeMessage(name))
      await expect(provider.create(spec)).rejects.toThrow(plainVolumeMessage(name))
      expect((await spawnDocker(['container', 'ls', '-aq', '--filter', `label=nexgile.workspace=${workspace.workspaceId}`])).stdout.trim()).toBe('')
      // Nothing of the overlay was made beside it.
      expect(await volumesOf(workspace.workspaceId)).toEqual([name])
    },
    60_000,
  )

  test(
    "a daemon that cannot mount the overlay fails with OVERLAY_MOUNT_FAILED's message, and no runner runs",
    async () => {
      if (await skipped()) return
      const workspace = newWorkspace()
      const spec = contractSpec(IMAGE, workspace)
      await provider.ensureVolume(spec)
      expect((await spawnDocker(['volume', 'rm', layerVolumeName(workspace.workspaceId, 'work')])).code).toBe(0)
      // Docker mounts the volume to fill it from the image at create, or at start: either call fails.
      const failed = await (async () => {
        const { providerRef } = await provider.create(spec)
        await provider.start(providerRef)
      })().catch((err: unknown) => err)
      expect(failed).toBeInstanceOf(Error)
      expect((failed as Error).message).toContain(OVERLAY_MOUNT_FAILED)
      // Docker's line ends with the overlay's options and the kernel's answer: the missing work layer.
      expect((failed as Error).message).toContain(`workdir=`)
      expect((failed as Error).message).toContain(layerVolumeName(workspace.workspaceId, 'work'))
      expect((failed as Error).message).toEndWith('no such file or directory')
      const running = await spawnDocker(['container', 'ls', '-q', '--filter', `label=nexgile.workspace=${workspace.workspaceId}`])
      expect(running.stdout.trim()).toBe('')
    },
    60_000,
  )
})
