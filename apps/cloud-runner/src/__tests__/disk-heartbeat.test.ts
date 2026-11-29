/**
 * RUN-09 (A10) against a real runner in platform mode: its volume is a 16 MiB tmpfs and the platform is the
 * fake one. Filled past 95%, the runner answers `sessions:create` with DISK_FULL and sends a heartbeat with
 * `diskFull: true` at once (not at the next 30 s beat); emptied below 90%, it sends `diskFull: false` and
 * creates sessions again. A tmpfs needs root on Linux, so elsewhere the file skips and says why.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, statfsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DISK_FULL_AT } from '../disk-watch.ts'
import { connectRpc } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot } from './helpers/run-as.ts'
import { spawnRunner, type RunnerDirs } from './helpers/runner-process.ts'

const SCALE = 0.05
// register's heartbeatSeconds: a beat every 30 s × SCALE = 1.5 s would hide the "at once"; 600 s × SCALE is 30 s
const HEARTBEAT_SECONDS = 600

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}

const mountPoint = mkdtempSync(join(tmpdir(), 'runner-disk-'))
const mounted = process.platform === 'linux' && isRoot() && canDropRoot()
  && spawnSync('mount', ['-t', 'tmpfs', '-o', 'size=16m,mode=0700', 'tmpfs', mountPoint]).status === 0
afterAll(() => {
  if (mounted) spawnSync('umount', ['-l', mountPoint])
  rmSync(mountPoint, { recursive: true, force: true })
})
if (!mounted) console.log('[disk-heartbeat] skipped: cannot mount a tmpfs for the volume here (needs root on Linux and setpriv)')

const usedRatio = (path: string) => {
  const s = statfsSync(path)
  const used = s.blocks - s.bfree
  return used / (used + s.bavail)
}

/** Fills the volume to `ratio` used with one file (written as root, outside the runner's folders). */
function fillTo(path: string, ratio: number): void {
  const s = statfsSync(path)
  const used = s.blocks - s.bfree
  const target = Math.ceil(ratio * (used + s.bavail))
  const blocks = Math.max(1, target - used)
  spawnSync('dd', ['if=/dev/zero', `of=${join(path, 'filler')}`, `bs=${s.bsize}`, `count=${blocks}`], { stdio: 'ignore' })
}

async function until(what: string, check: () => boolean, timeoutMs: number): Promise<number> {
  const t0 = performance.now()
  while (!check()) {
    if (performance.now() - t0 > timeoutMs) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(50)
  }
  return Math.round(performance.now() - t0)
}

describe.skipIf(!mounted)('the disk watcher in the heartbeat (RUN-09)', () => {
  it('a full volume refuses new sessions and sends diskFull: true at once; freed, diskFull: false and sessions again', async () => {
    const platform: FakePlatform = await startFakePlatform({ onBootstrapReissued: () => {}, heartbeatSeconds: HEARTBEAT_SECONDS })
    const credentialDir = tempDir('runner-cred-')
    platform.writeCredentialFile(join(credentialDir, 'runner-credential'))
    giveToChild(credentialDir)
    const runnerTmp = tempDir('runner-tmp-')
    giveToChild(runnerTmp)
    giveToChild(mountPoint)
    const dirs: RunnerDirs = { root: mountPoint, config: join(mountPoint, 'config'), workspace: join(mountPoint, 'ws'), home: join(mountPoint, 'home'), devTokenFile: '', devToken: '' }
    const runner = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: join(credentialDir, 'runner-credential'),
        NEXGILE_RUNNER_TEST_TIME_SCALE: String(SCALE),
        TMPDIR: runnerTmp,
      },
    })
    try {
      await runner.waitReady(30_000)
      await until('the first heartbeat', () => platform.heartbeats().length > 0, 10_000)
      expect(platform.heartbeats().every(h => h.diskFull === false)).toBe(true)
      expect(usedRatio(mountPoint)).toBeLessThan(0.9)

      const wsLine = runner.output().split('\n').filter(l => l.includes(' runner.engine_workspace ')).at(-1)!
      const wsId = String((JSON.parse(wsLine.slice(wsLine.indexOf('{'))) as { id: string }).id)
      const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role: 'owner' }), { workspaceId: wsId })
      await conn.invoke('window:switchWorkspace', wsId)
      await conn.invoke('sessions:create', wsId, {})

      // Past 95%: the next check (every 30 s × SCALE) marks it full and beats at once
      fillTo(mountPoint, 0.97)
      expect(usedRatio(mountPoint)).toBeGreaterThanOrEqual(DISK_FULL_AT)
      const beatsBefore = platform.heartbeats().length
      const fullMs = await until('a heartbeat with diskFull: true', () => platform.heartbeats().slice(beatsBefore).some(h => h.diskFull), 10_000)
      const refusal = await conn.invoke('sessions:create', wsId, {}).then(() => null, (error: { code?: string }) => error.code)
      expect(refusal).toBe('DISK_FULL')

      // Below 90%: lifted, said in a heartbeat at once, and sessions are created again
      rmSync(join(mountPoint, 'filler'))
      expect(usedRatio(mountPoint)).toBeLessThan(0.9)
      const fullBeats = platform.heartbeats().length
      const freeMs = await until('a heartbeat with diskFull: false', () => platform.heartbeats().slice(fullBeats).some(h => !h.diskFull), 10_000)
      await conn.invoke('sessions:create', wsId, {})
      console.log(`[disk-heartbeat] diskFull true in a heartbeat ${fullMs} ms after the fill, false ${freeMs} ms after the delete (beats every ${HEARTBEAT_SECONDS * SCALE} s)`)
      await conn.close()
      expect(await runner.stop()).toBe(0)
    } finally {
      if (runner.proc.exitCode === null) await runner.stop()
      await platform.stop()
    }
  }, 90_000)
})
