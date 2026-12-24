/**
 * RUN-04 step 2: the volume's identity file and lease (`volume.ts`), on a temporary folder, with a
 * clock the test moves for the wait and expiry cases and real (short) times for the refresh.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setLogWriters } from '../log.ts'
import { claimVolume, DEFAULT_VOLUME_TIMINGS, VOLUME_IDENTITY_FILE, VOLUME_LEASE_FILE, VolumeClaimError, type ClaimVolumeOptions } from '../volume.ts'

const WS = '6f0c5c2e-3c55-4c1e-9d7b-1b1f2a3b4c5d'
const OTHER_WS = '0b8d7a1c-1111-4222-8333-944455566677'
const RUNNER_A = '11111111-1111-4111-8111-111111111111'
const RUNNER_B = '22222222-2222-4222-8222-222222222222'

let data: string
let lines: string[]
let restore: () => void
beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), 'runner-volume-'))
  lines = []
  restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterEach(() => restore())

/** A clock the test owns: `sleep` moves it instead of waiting. */
function fakeClock(start = Date.parse('2026-11-29T12:00:00Z')) {
  let t = start
  const sleeps: number[] = []
  return {
    now: () => t,
    sleep: async (ms: number) => { sleeps.push(ms); t += ms },
    advance: (ms: number) => { t += ms },
    sleeps,
  }
}

const opts = (extra: Partial<ClaimVolumeOptions> = {}): ClaimVolumeOptions => ({ dataDir: data, configDir: join(data, 'config'), workspaceId: WS, runnerId: RUNNER_A, ...extra })
const identity = () => JSON.parse(readFileSync(join(data, VOLUME_IDENTITY_FILE), 'utf8'))
const lease = () => JSON.parse(readFileSync(join(data, VOLUME_LEASE_FILE), 'utf8'))
const events = (name: string) => lines.filter(l => l.includes(` ${name} `)).map(l => JSON.parse(l.slice(l.indexOf('{'))))

async function refusal(promise: Promise<unknown>): Promise<VolumeClaimError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(VolumeClaimError)
    return error as VolumeClaimError
  }
  throw new Error('the claim was not refused')
}

/** Every file under the folder with its bytes, to show a refusal wrote nothing. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      if (statSync(p).isDirectory()) walk(p)
      else out[p] = readFileSync(p).toString('base64')
    }
  }
  walk(dir)
  return out
}

describe('volume identity', () => {
  it('a first start on an empty volume writes the identity (0600) and takes the lease', async () => {
    const claim = await claimVolume(opts())
    try {
      expect(claim.firstStart).toBe(true)
      expect(identity()).toMatchObject({ formatVersion: 1, workspaceId: WS })
      expect(Date.parse(identity().createdAt)).toBeGreaterThan(0)
      // Windows has no POSIX file modes
      if (process.platform !== 'win32') expect(statSync(join(data, VOLUME_IDENTITY_FILE)).mode & 0o777).toBe(0o600)
      expect(lease()).toMatchObject({ runnerId: RUNNER_A })
      if (process.platform !== 'win32') expect(statSync(join(data, VOLUME_LEASE_FILE)).mode & 0o777).toBe(0o600)
      expect(events('volume.claim')).toEqual([{ result: 'first_start', workspaceId: WS }])
      // No temporary file is left behind
      expect(readdirSync(data).filter(n => n.includes('.tmp-'))).toEqual([])
    } finally {
      claim.release()
    }
    expect(existsSync(join(data, VOLUME_LEASE_FILE))).toBe(false)
  })

  it('a config folder that exists but is empty is still a first start', async () => {
    mkdirSync(join(data, 'config'))
    const claim = await claimVolume(opts())
    expect(claim.firstStart).toBe(true)
    claim.release()
  })

  it('the next start of the same workspace is "ok" and keeps the identity as it was', async () => {
    ;(await claimVolume(opts())).release()
    const before = readFileSync(join(data, VOLUME_IDENTITY_FILE), 'utf8')
    mkdirSync(join(data, 'config'))
    writeFileSync(join(data, 'config', 'config.json'), '{}')
    const claim = await claimVolume(opts({ runnerId: RUNNER_B }))
    expect(claim.firstStart).toBe(false)
    expect(readFileSync(join(data, VOLUME_IDENTITY_FILE), 'utf8')).toBe(before)
    expect(events('volume.claim').at(-1)).toEqual({ result: 'ok', workspaceId: WS })
    claim.release()
  })

  it('another workspace\'s volume: exit 78, both ids in the log, and nothing written', async () => {
    ;(await claimVolume(opts())).release()
    mkdirSync(join(data, 'config'))
    writeFileSync(join(data, 'config', 'config.json'), '{"x":1}')
    const before = snapshot(data)
    const error = await refusal(claimVolume(opts({ workspaceId: OTHER_WS, runnerId: RUNNER_B })))
    expect(error.exitCode).toBe(78)
    expect(error.result).toBe('other_workspace')
    expect(error.message).toContain('volume belongs to another workspace')
    expect(events('volume.claim').at(-1)).toEqual({ result: 'other_workspace', volumeWorkspaceId: WS, workspaceId: OTHER_WS })
    expect(snapshot(data)).toEqual(before)
  })

  it('data but no identity file: exit 78 "volume has data but no identity file", nothing written', async () => {
    mkdirSync(join(data, 'config'))
    writeFileSync(join(data, 'config', 'sessions.json'), '[]')
    const before = snapshot(data)
    const error = await refusal(claimVolume(opts()))
    expect(error.exitCode).toBe(78)
    expect(error.message).toContain('volume has data but no identity file')
    expect(events('volume.claim').at(-1)).toEqual({ result: 'no_identity' })
    expect(snapshot(data)).toEqual(before)
    expect(existsSync(join(data, VOLUME_LEASE_FILE))).toBe(false)
  })

  it('an identity file that is not JSON, not an identity, or of another format version: exit 78', async () => {
    for (const [content, why] of [['{oops', 'is not JSON'], ['{"hello":1}', 'does not hold a volume identity'], [JSON.stringify({ formatVersion: 2, workspaceId: WS, createdAt: 'x' }), 'format version 2']] as const) {
      writeFileSync(join(data, VOLUME_IDENTITY_FILE), content)
      const error = await refusal(claimVolume(opts()))
      expect(error.exitCode).toBe(78)
      expect(error.message).toContain(why)
      expect(readFileSync(join(data, VOLUME_IDENTITY_FILE), 'utf8')).toBe(content)
    }
  })
})

describe('volume lease', () => {
  it('another runner\'s fresh lease: waits, then exits 75 "volume in use by runner <id>" after 120 s, without writing', async () => {
    const clock = fakeClock()
    writeFileSync(join(data, VOLUME_LEASE_FILE), JSON.stringify({ runnerId: RUNNER_B, heartbeatAt: new Date(clock.now()).toISOString() }))
    // The other runner keeps its lease fresh while this one waits
    const sleep = async (ms: number) => {
      await clock.sleep(ms)
      writeFileSync(join(data, VOLUME_LEASE_FILE), JSON.stringify({ runnerId: RUNNER_B, heartbeatAt: new Date(clock.now()).toISOString() }))
    }
    const started = clock.now()
    const error = await refusal(claimVolume(opts({ now: clock.now, sleep })))
    expect(error.exitCode).toBe(75)
    expect(error.message).toBe(`volume in use by runner ${RUNNER_B}`)
    expect(clock.now() - started).toBe(DEFAULT_VOLUME_TIMINGS.waitMs)
    expect(Math.max(...clock.sleeps)).toBeLessThanOrEqual(DEFAULT_VOLUME_TIMINGS.pollMs)
    expect(events('volume.lease_wait')).toEqual([{ holder: RUNNER_B, seconds: 0, maxWaitSeconds: 120 }])
    expect(events('volume.claim').at(-1)).toMatchObject({ result: 'in_use', holder: RUNNER_B, waitedSeconds: 120 })
    expect(existsSync(join(data, VOLUME_IDENTITY_FILE))).toBe(false)
    expect(existsSync(join(data, 'config'))).toBe(false)
    expect(lease().runnerId).toBe(RUNNER_B)
  })

  it('a lease that stops being refreshed (kill -9) is taken over once it is 90 s old: within 100 s', async () => {
    const clock = fakeClock()
    // The other runner's last refresh was 20 s ago when it was killed
    writeFileSync(join(data, VOLUME_LEASE_FILE), JSON.stringify({ runnerId: RUNNER_B, heartbeatAt: new Date(clock.now() - 20_000).toISOString() }))
    const started = clock.now()
    const claim = await claimVolume(opts({ now: clock.now, sleep: clock.sleep }))
    const waited = clock.now() - started
    expect(waited).toBeGreaterThanOrEqual(70_000)
    expect(waited).toBeLessThanOrEqual(100_000)
    expect(lease().runnerId).toBe(RUNNER_A)
    expect(events('volume.claim').map(e => e.result)).toEqual(['lease_taken_over', 'first_start'])
    expect(readdirSync(data).filter(n => n.includes('.expired-'))).toEqual([])
    claim.release()
  })

  it('the lease of a runner that is known to have ended is taken at once; that of any other one still holds (#591)', async () => {
    const clock = fakeClock()
    const write = (runnerId: string) => writeFileSync(join(data, VOLUME_LEASE_FILE), JSON.stringify({ runnerId, heartbeatAt: new Date(clock.now()).toISOString() }))
    write(RUNNER_B)
    const claim = await claimVolume(opts({ now: clock.now, sleep: clock.sleep, endedRunnerIds: [RUNNER_B] }))
    expect(clock.sleeps).toEqual([])
    expect(lease().runnerId).toBe(RUNNER_A)
    expect(events('volume.claim')[0]).toMatchObject({ result: 'lease_taken_over', holder: RUNNER_B })
    claim.release()
    write(RUNNER_B)
    ;(await claimVolume(opts({ now: clock.now, sleep: clock.sleep, endedRunnerIds: ['33333333-3333-4333-8333-333333333333'] }))).release()
    expect(clock.sleeps.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(90_000)
  })

  it('a lease already 90 s old is taken at once', async () => {
    const clock = fakeClock()
    writeFileSync(join(data, VOLUME_LEASE_FILE), JSON.stringify({ runnerId: RUNNER_B, heartbeatAt: new Date(clock.now() - 90_000).toISOString() }))
    const claim = await claimVolume(opts({ now: clock.now, sleep: clock.sleep }))
    expect(clock.sleeps).toEqual([])
    claim.release()
  })

  it('a cut lease file (a crash during its exclusive create) is judged by its own time', async () => {
    const clock = fakeClock()
    writeFileSync(join(data, VOLUME_LEASE_FILE), '{"runnerId":"2222')
    const old = (clock.now() - 100_000) / 1000
    utimesSync(join(data, VOLUME_LEASE_FILE), old, old)
    const claim = await claimVolume(opts({ now: clock.now, sleep: clock.sleep }))
    expect(lease().runnerId).toBe(RUNNER_A)
    claim.release()
  })

  it('the same runner id (the same instance started again) takes its own lease back at once', async () => {
    const clock = fakeClock()
    writeFileSync(join(data, VOLUME_LEASE_FILE), JSON.stringify({ runnerId: RUNNER_A, heartbeatAt: new Date(clock.now()).toISOString() }))
    const claim = await claimVolume(opts({ now: clock.now, sleep: clock.sleep }))
    expect(clock.sleeps).toEqual([])
    claim.release()
  })

  it('a runner waiting for the lease stops at once when the holder wrote another workspace\'s identity', async () => {
    const clock = fakeClock()
    writeFileSync(join(data, VOLUME_LEASE_FILE), JSON.stringify({ runnerId: RUNNER_B, heartbeatAt: new Date(clock.now()).toISOString() }))
    let polls = 0
    const sleep = async (ms: number) => {
      await clock.sleep(ms)
      if (++polls === 1) writeFileSync(join(data, VOLUME_IDENTITY_FILE), JSON.stringify({ formatVersion: 1, workspaceId: OTHER_WS, createdAt: new Date().toISOString() }))
    }
    const error = await refusal(claimVolume(opts({ now: clock.now, sleep })))
    expect(error.exitCode).toBe(78)
    expect(polls).toBe(1)
  })

  it('two runners claiming one empty volume at the same moment: exactly one gets it', async () => {
    const results = await Promise.allSettled([
      claimVolume(opts({ runnerId: RUNNER_A, timings: { ...DEFAULT_VOLUME_TIMINGS, waitMs: 300, pollMs: 50 } })),
      claimVolume(opts({ runnerId: RUNNER_B, timings: { ...DEFAULT_VOLUME_TIMINGS, waitMs: 300, pollMs: 50 } })),
    ])
    const won = results.filter(r => r.status === 'fulfilled')
    const lost = results.filter(r => r.status === 'rejected') as PromiseRejectedResult[]
    expect(won).toHaveLength(1)
    expect(lost).toHaveLength(1)
    expect((lost[0]!.reason as VolumeClaimError).exitCode).toBe(75)
    ;(won[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof claimVolume>>>).value.release()
  })

  it('the holder refreshes its lease, and stops (lease lost) when another runner took it', async () => {
    let lost: string | null | undefined
    const timings = { refreshMs: 40, expiryMs: 2_000, waitMs: 1_000, pollMs: 100 }
    const claim = await claimVolume(opts({ timings, onLeaseLost: h => { lost = h } }))
    const first = lease().heartbeatAt
    const sameFile = join(data, 'the-lease-as-a-sandbox-mounts-it')
    linkSync(join(data, VOLUME_LEASE_FILE), sameFile)
    await Bun.sleep(120)
    expect(Date.parse(lease().heartbeatAt)).toBeGreaterThan(Date.parse(first))
    // In the same file: a rename over it would take away the mount that hides it from every command's sandbox (#1199)
    expect(Date.parse(JSON.parse(readFileSync(sameFile, 'utf8')).heartbeatAt)).toBeGreaterThan(Date.parse(first))
    expect(claim.holdsLease()).toBe(true)
    writeFileSync(join(data, VOLUME_LEASE_FILE), JSON.stringify({ runnerId: RUNNER_B, heartbeatAt: new Date().toISOString() }))
    await Bun.sleep(120)
    expect(lost).toBe(RUNNER_B)
    expect(claim.holdsLease()).toBe(false)
    expect(events('volume.claim').at(-1)).toEqual({ result: 'lease_lost', holder: RUNNER_B })
    // Release never deletes another runner's lease
    claim.release()
    expect(lease().runnerId).toBe(RUNNER_B)
  })
})
