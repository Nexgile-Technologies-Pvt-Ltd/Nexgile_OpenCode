/**
 * Copies of volumes for threads on a real Docker daemon (MCH-1): the contract of `VolumeCopies` with the runner stub image,
 * or RUN-02's with RUNNER_TEST_IMAGE=nexgile/cloud-runner:dev; what a copy leaves behind; and that it is one moment of the
 * disk while programs write, as Git and SQLite see it, measured with 300,000 files (NEXGILE_COPY_BENCH=1).
 *
 * Skipped with a printed reason when `docker info` fails or the image cannot be built.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { contractSpec } from '../src/modules/runners/provider-contract.ts'
import { DockerRunnerProvider, spawnDocker, volumeName } from '../src/modules/runners/providers/docker.ts'
import { runVolumeCopiesContract } from '../src/modules/runners/volume-copies-contract.ts'
import { newCopyRef } from '../src/modules/runners/volume-copies.ts'

const STUB = 'nexgile/runner-stub:dev'
const IMAGE = process.env.RUNNER_TEST_IMAGE?.trim() || STUB
const NETWORK = 'nexgile-mch1-test'
const bootstrapDir = join(mkdtempSync(join(tmpdir(), 'mch1-docker-')), 'runner-bootstrap')

const docker = (...args: string[]) => spawnDocker(args, { timeoutMs: 300_000 })

const skipReason: Promise<string | null> = (async () => {
  const info = await docker('info', '--format', '{{.ServerVersion}}')
  if (info.code !== 0) return `docker info failed: ${(info.stderr.trim().split('\n')[0] ?? '').slice(0, 200)}`
  if ((await docker('image', 'inspect', '--format', '{{.Id}}', IMAGE)).code === 0) return null
  if (IMAGE !== STUB) return `the image ${IMAGE} is not present (RUNNER_TEST_IMAGE)`
  const built = await docker('build', '-t', STUB, resolve(import.meta.dir, 'fixtures/runner-stub'))
  return built.code === 0 ? null : `could not build ${STUB}: ${(built.stderr.trim().split('\n').at(-1) ?? '').slice(0, 200)}`
})()

const provider = new DockerRunnerProvider({ env: 'test', network: NETWORK, platformUrl: 'http://host.docker.internal:1', bootstrapDir, devGhCaFile: join(bootstrapDir, '..', 'no-cert.pem'), copyImage: IMAGE })

runVolumeCopiesContract('docker', async () => {
  const reason = await skipReason
  if (reason) return { skip: reason }
  return {
    provider,
    image: IMAGE,
    runningWithinMs: 60_000,
    volume: {
      async write(ref, path, text) {
        const r = await docker('container', 'exec', ref, 'sh', '-c', 'mkdir -p /data/workspace && printf %s "$2" > "/data/workspace/$1"', 'sh', path, text)
        if (r.code !== 0) throw new Error(`docker exec write failed: ${r.stderr}`)
      },
      async read(ref, path) {
        const r = await docker('container', 'exec', ref, 'cat', `/data/workspace/${path}`)
        return r.code === 0 ? r.stdout : null
      },
    },
  }
})

describe('a copy on a Docker daemon', () => {
  const orgId = Bun.randomUUIDv7()
  const workspaces: string[] = []
  const copies: string[] = []

  afterAll(async () => {
    for (const id of workspaces) await provider.deleteVolume(volumeName(id)).catch(() => {})
    for (const ref of copies) await provider.copies?.deleteCopy(ref).catch(() => {})
    await docker('network', 'rm', NETWORK)
    rmSync(join(bootstrapDir, '..'), { recursive: true, force: true })
  }, 60_000)

  /** Runs a shell on a volume, as root or as the runner's user. */
  const on = async (volume: string, script: string, user = '10001:10001') => {
    const r = await docker('run', '--rm', '--pull', 'never', '--user', user, '--network', 'none', '--mount', `type=volume,source=${volume},target=/data`, '--entrypoint', 'sh', IMAGE, '-c', script)
    if (r.code !== 0) throw new Error(`${script.slice(0, 80)}: ${r.stderr.slice(0, 500)}`)
    return r.stdout
  }

  const workspace = async (script: string) => {
    const spec = contractSpec(IMAGE, { orgId, workspaceId: Bun.randomUUIDv7() })
    workspaces.push(spec.workspaceId)
    const { volumeRef } = await provider.ensureVolume(spec)
    await on(volumeRef, 'chown 10001:10001 /data; chmod 700 /data', '0:0')
    await on(volumeRef, script)
    return { spec, volumeRef }
  }

  const thread = async (workspaceId: string, whileCopying?: () => Promise<void>) => {
    const copyRef = newCopyRef()
    copies.push(copyRef)
    const started = await provider.copies!.begin(copyRef, { orgId, workspaceId })
    await whileCopying?.()
    await started.cut()
    await started.settled()
    const spec = contractSpec(IMAGE, { orgId, workspaceId: Bun.randomUUIDv7() })
    workspaces.push(spec.workspaceId)
    return { copyRef, volumeRef: (await provider.ensureVolume({ ...spec, volume: { ...spec.volume, from: { copyRef } } })).volumeRef }
  }

  test('the credentials, sign-ins and chats of the workspace are not in the copy, on the host either', async () => {
    if (await skipReason) return
    const { spec } = await workspace(`
      umask 077; cd /data
      mkdir -p config/sessions config/worktrees/thread-1 home/.claude home/.terminal home/.cache/pip home/.cargo/bin home/.composer workspace/.index workspace/acme/web/node_modules
      echo '{"formatVersion":1,"workspaceId":"w"}' > .nexgile-volume.json; echo '{"formatVersion":1}' > .nexgile-environment.json; echo NEEDLE > .lease
      echo NEEDLE > config/credentials.enc; echo NEEDLE > config/sessions/a.jsonl; echo NEEDLE > config/worktrees/thread-1/a.ts
      echo NEEDLE > home/.claude/.credentials.json; echo NEEDLE > home/.npmrc; echo NEEDLE > home/.terminal/bash_history; echo NEEDLE > home/.git-credentials
      echo NEEDLE > home/.cargo/credentials.toml; echo NEEDLE > home/.composer/auth.json; echo NEEDLE > workspace/.index/db
      echo kept > home/.cache/pip/a; echo kept > home/.cargo/bin/tool; echo kept > workspace/acme/web/node_modules/a.js; ln -s node_modules/a.js workspace/acme/web/link`)
    const { copyRef, volumeRef } = await thread(spec.workspaceId)
    expect((await on(copyRef, 'grep -rl NEEDLE /data || true', '0:0')).trim()).toBe('')
    const files = (await on(volumeRef, 'cd /data; find . -type f -o -type l | sort')).trim().split('\n')
    expect(files).toEqual(['./.nexgile-environment.json', './.nexgile-volume.json', './home/.cache/pip/a', './home/.cargo/bin/tool', './workspace/acme/web/link', './workspace/acme/web/node_modules/a.js'])
    // The top folder too: the runner takes its lease there
    expect((await on(volumeRef, 'stat -c "%u:%g %a" /data; echo mine > /data/.lease; cat /data/.lease; rm /data/.lease')).trim()).toBe(`${(await on(volumeName(spec.workspaceId), 'stat -c "%u:%g %a" /data')).trim()}\nmine`)
    // Owners and modes as they were, and the thread's commands may rename a folder of the copy (npm does)
    expect((await on(volumeRef, 'stat -c "%u:%g %a" /data/workspace/acme/web/node_modules /data/workspace/acme/web/node_modules/a.js; cd /data/workspace/acme/web; mv node_modules old; mkdir node_modules; cat old/a.js')).trim().split('\n')).toEqual(['10001:10001 700', '10001:10001 600', 'kept'])
  }, 180_000)

  test("the folder of the volume itself is the runner's as in the workspace, so a runner can write its lease beside what was copied", async () => {
    if (await skipReason) return
    const { spec } = await workspace(`cd /data; mkdir -p workspace; echo a > workspace/a`)
    const { volumeRef } = await thread(spec.workspaceId)
    // The runner's user, not root
    expect((await on(volumeRef, 'stat -c "%u:%g %a" /data; echo mine > /data/.lease; mkdir /data/config; cat /data/.lease /data/workspace/a')).trim().split('\n')).toEqual(['10001:10001 700', 'mine', 'a'])
  }, 180_000)

  test('what changed while the copy was made is in it as it was at the cut: moved, replaced, removed, grown, odd names', async () => {
    if (await skipReason) return
    const { spec, volumeRef } = await workspace(`
      cd /data; mkdir -p workspace/r/pkg/a workspace/r/pkg-new/a workspace/r/gone/deep workspace/r/moved/x home/.cache
      echo old > workspace/r/pkg/a/f; echo new > workspace/r/pkg-new/a/f; echo x > workspace/r/gone/deep/f; echo m > workspace/r/moved/x/f; echo 1 > workspace/r/log; echo f > workspace/r/turns; mkdir workspace/r/folder; echo i > workspace/r/folder/i
      printf 'n' > "workspace/r/$(printf 'new\\nline \\377 name')"; echo a > workspace/r/hard; ln workspace/r/hard workspace/r/hard2`)
    // Everything carries times of the past, as unpacked packages do
    const { volumeRef: copied } = await thread(spec.workspaceId, async () => {
      await on(volumeRef, `cd /data/workspace/r
        mv pkg pkg-old && mv pkg-new pkg && rm -rf pkg-old gone; mkdir -p target && mv moved target/moved; echo 2 >> log; rm turns && mkdir turns && echo in > turns/f; rm -r folder && echo file > folder
        mv "$(printf 'new\\nline \\377 name')" "$(printf 'a\\nb \\376')"; touch -d '2001-01-01' log; mkfifo pipe; mkdir empty`)
    })
    const look = `cd /data/workspace && find . -printf '%p|%y|%s|%m|%T@\\0' | grep -zv '|d|' | sort -z | od -An -tx1; find . -type d | sort; cat r/pkg/a/f r/log r/turns/f r/folder r/target/moved/x/f`
    expect(await on(copied, look)).toBe(await on(volumeRef, look))
    expect((await on(copied, 'ls -q /data/workspace/r | wc -l')).trim()).toBe('10')
  }, 180_000)
})
