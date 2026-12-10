/**
 * `DockerVolumeSnapshots` on a real Docker daemon (OPS-11 M1): the `VolumeSnapshots` contract suite on volumes the
 * Docker provider creates, then what only a real tar shows: owners and modes of uid 10001's files survive, a symbolic
 * link pointing outside the volume comes back as a link and is never followed, a corrupted archive is refused before
 * anything is created, and an extract that fails leaves no half-restored volume.
 *
 * A `*.test.ts` that needs Docker only (#367's test-file convention): it skips with a printed reason when `docker info`
 * fails or the helper image (SNAPSHOT_TEST_HELPER_IMAGE, default oven/bun:1.4.4-slim, the runner stub's base) is not
 * present, so plain `bun test` passes without Docker. It never pulls an image.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contractSpec } from '../provider-contract.ts'
import { DockerRunnerProvider, spawnDocker, volumeName } from './docker.ts'
import { DockerVolumeSnapshots } from './docker-snapshots.ts'
import { runSnapshotContract } from '../volume-snapshots-contract.ts'
import { SnapshotError, snapshotTags } from '../volume-snapshots.ts'

const HELPER = process.env.SNAPSHOT_TEST_HELPER_IMAGE?.trim() || 'oven/bun:1.4.4-slim'
const root = mkdtempSync(join(tmpdir(), 'ops11-snapshots-'))
const bootstrapDir = join(mkdtempSync(join(tmpdir(), 'ops11-bootstrap-')), 'runner-bootstrap')
const provider = new DockerRunnerProvider({ env: 'test', network: 'nexgile-ops11-test', platformUrl: 'http://host.docker.internal:8081', bootstrapDir, devGhCaFile: join(bootstrapDir, 'none.pem') })
const volumes = new Set<string>()

const skipReason: Promise<string | null> = (async () => {
  const info = await spawnDocker(['info', '--format', '{{.ServerVersion}}'])
  if (info.code !== 0) return `docker info failed: ${(info.stderr.trim().split('\n')[0] ?? '').slice(0, 200)}`
  if ((await spawnDocker(['image', 'inspect', '--format', '{{.Id}}', HELPER])).code !== 0) return `the helper image ${HELPER} is not present (SNAPSHOT_TEST_HELPER_IMAGE; this test never pulls)`
  return null
})()
void skipReason.then((reason) => {
  if (reason) console.log(`[docker-snapshots] skipping the Docker checks: ${reason}`)
})

/** Runs a shell in a throwaway helper container with the volume at /v (test only: the paths are fixed strings). */
async function inVolume(volumeRef: string, script: string, args: string[] = [], stdin?: Uint8Array): Promise<{ code: number; stdout: Uint8Array; stderr: string }> {
  const proc = Bun.spawn(['docker', 'run', '--rm', '-i', '--network', 'none', '--mount', `type=volume,source=${volumeRef},target=/v`, '--entrypoint', 'sh', HELPER, '-c', script, 'sh', ...args], {
    stdin: stdin ? new Blob([stdin]) : 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).arrayBuffer(), new Response(proc.stderr).text(), proc.exited])
  return { code, stdout: new Uint8Array(stdout), stderr }
}

async function createVolume(workspace: { orgId: string; workspaceId: string }): Promise<string> {
  const { volumeRef } = await provider.ensureVolume(contractSpec('unused', workspace))
  volumes.add(volumeRef)
  return volumeRef
}

const snapshots = new DockerVolumeSnapshots({ helperImage: HELPER, root })

afterAll(async () => {
  // The provider's deleteVolume also removes the overlay's three layer volumes (RUN-09).
  for (const v of volumes) {
    await provider.deleteVolume(v).catch(() => {})
    await spawnDocker(['volume', 'rm', '-f', v])
  }
  rmSync(root, { recursive: true, force: true })
  rmSync(join(bootstrapDir, '..'), { recursive: true, force: true })
})

runSnapshotContract('docker', async () => {
  const reason = await skipReason
  if (reason) return { skip: reason }
  return {
    snapshots,
    region: 'local',
    otherRegion: 'local-copy',
    largeFileBytes: 8 * 1024 * 1024,
    createVolume,
    deleteVolume: async (ref) => {
      await provider.deleteVolume(ref)
    },
    writeFile: async (ref, path, bytes) => {
      const r = await inVolume(ref, 'mkdir -p "$(dirname "/v/$1")" && cat > "/v/$1"', [path], bytes)
      if (r.code !== 0) throw new Error(`write failed: ${r.stderr}`)
    },
    readFile: async (ref, path) => {
      const r = await inVolume(ref, 'test -f "/v/$1" && cat "/v/$1"', [path])
      return r.code === 0 ? r.stdout : null
    },
  }
})

describe('DockerVolumeSnapshots on a real daemon', () => {
  const ids = () => ({ orgId: Bun.randomUUIDv7(), workspaceId: Bun.randomUUIDv7() })

  test('owners, modes, a link outside the volume and a folder of uid 10001 come back as they were, and nothing is followed', async () => {
    if (await skipReason) return
    const a = ids()
    const ref = await createVolume(a)
    const setup = await inVolume(
      ref,
      'mkdir -p /v/config && echo secret > /v/config/credentials.enc && chmod 600 /v/config/credentials.enc && chown -R 10001:10001 /v/config && ln -s /etc /v/escape && ln -s ../config/credentials.enc /v/relative',
    )
    expect(setup.code).toBe(0)
    const s = await snapshots.snapshotVolume(ref, 'stop', snapshotTags(a, 'stop'))
    const target = ids()
    const restored = await snapshots.restoreVolume(s, { workspaceId: target.workspaceId })
    volumes.add(restored.volumeRef)
    const seen = await inVolume(restored.volumeRef, 'stat -c "%u:%g %a %F" /v/config/credentials.enc /v/config; readlink /v/escape /v/relative; test -L /v/escape && echo link')
    expect(new TextDecoder().decode(seen.stdout).trim().split('\n')).toEqual(['10001:10001 600 regular file', '10001:10001 755 directory', '/etc', '../config/credentials.enc', 'link'])
    // The restored volume holds only what the archive held: nothing of the helper's /etc was copied in.
    const listed = await inVolume(restored.volumeRef, 'ls -A /v | sort')
    expect(new TextDecoder().decode(listed.stdout).trim().split('\n')).toEqual(['config', 'escape', 'relative'])
    await snapshots.deleteSnapshot(s.id)
  }, 120_000)

  test('an archive with a member that climbs out of the volume cannot write outside it', async () => {
    if (await skipReason) return
    const a = ids()
    const ref = await createVolume(a)
    expect((await inVolume(ref, 'echo ok > /v/ok')).code).toBe(0)
    const s = await snapshots.snapshotVolume(ref, 'manual', snapshotTags(a, 'manual'))
    // Replace the archive with one whose members are ../outside and /abs (built in a container, never on the host),
    // and record its checksum so the restore gets as far as the extract.
    const tarFile = join(root, 'local', `${s.id}.tar`)
    const crafted = Bun.spawn(['docker', 'run', '--rm', '--network', 'none', '--entrypoint', 'sh', HELPER, '-c', 'mkdir -p /w && cd /w && echo x > f && echo y > g && tar -cPf - --transform "s,^f$,../outside," --transform "s,^g$,/abs," f g'], { stdout: 'pipe', stderr: 'pipe' })
    const bytes = new Uint8Array(await new Response(crafted.stdout).arrayBuffer())
    expect(await crafted.exited).toBe(0)
    writeFileSync(tarFile, bytes)
    const metaFile = join(root, 'local', `${s.id}.json`)
    const meta = JSON.parse(readFileSync(metaFile, 'utf-8'))
    meta.sha256 = new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
    writeFileSync(metaFile, JSON.stringify(meta))
    // GNU tar refuses the `../outside` member ("Member name contains '..'") and exits 2, so the restore fails and
    // removes the volume it created; nothing is written outside it (the extract runs in a throwaway container).
    const target = ids()
    const err = await snapshots.restoreVolume(s, { workspaceId: target.workspaceId }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SnapshotError)
    expect((err as SnapshotError).code).toBe('failed')
    expect((err as SnapshotError).message).toContain('docker exit 2')
    expect((await spawnDocker(['volume', 'inspect', volumeName(target.workspaceId)])).code).not.toBe(0)
    await snapshots.deleteSnapshot(s.id)
  }, 120_000)

  test('a corrupted archive is refused before any volume is created; a failed extract leaves no volume behind', async () => {
    if (await skipReason) return
    const a = ids()
    const ref = await createVolume(a)
    expect((await inVolume(ref, 'echo data > /v/data')).code).toBe(0)
    const s = await snapshots.snapshotVolume(ref, 'manual', snapshotTags(a, 'manual'))
    const tarFile = join(root, 'local', `${s.id}.tar`)
    const original = readFileSync(tarFile)

    writeFileSync(tarFile, Buffer.concat([original.subarray(0, 100), Buffer.from('tampered'), original.subarray(108)]))
    const first = ids()
    const err = await snapshots.restoreVolume(s, { workspaceId: first.workspaceId }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SnapshotError)
    expect((err as SnapshotError).code).toBe('failed')
    expect((await spawnDocker(['volume', 'inspect', volumeName(first.workspaceId)])).code).not.toBe(0)

    // Garbage with a matching checksum gets to the extract, which fails; the target volume is removed again.
    const garbage = Buffer.from('this is not a tar archive at all '.repeat(40))
    writeFileSync(tarFile, garbage)
    const metaFile = join(root, 'local', `${s.id}.json`)
    const meta = JSON.parse(readFileSync(metaFile, 'utf-8'))
    meta.sha256 = new Bun.CryptoHasher('sha256').update(garbage).digest('hex')
    writeFileSync(metaFile, JSON.stringify(meta))
    const second = ids()
    const err2 = await snapshots.restoreVolume(s, { workspaceId: second.workspaceId }).catch((e: unknown) => e)
    expect((err2 as SnapshotError).code).toBe('failed')
    expect((await spawnDocker(['volume', 'inspect', volumeName(second.workspaceId)])).code).not.toBe(0)
    await snapshots.deleteSnapshot(s.id)
  }, 120_000)

  test('snapshot files are private to the user (0700 folders, 0600 files) and a torn metadata file is ignored', async () => {
    if (await skipReason) return
    const a = ids()
    const ref = await createVolume(a)
    const s = await snapshots.snapshotVolume(ref, 'manual', snapshotTags(a, 'manual'))
    const dir = join(root, 'local')
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    for (const name of readdirSync(dir).filter((n) => n.startsWith(s.id))) expect({ name, mode: statSync(join(dir, name)).mode & 0o777 }).toEqual({ name, mode: 0o600 })
    writeFileSync(join(dir, `${s.id}.json`), '{"id": "snap-')
    expect(await snapshots.listSnapshots(ref)).toEqual([])
  }, 120_000)
})
