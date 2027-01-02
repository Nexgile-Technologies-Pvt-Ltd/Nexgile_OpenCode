/**
 * The heartbeat's body (`heartbeat.ts`): RUN-09's `diskFull` from the disk watcher, read at each beat, and
 * false when the runner gives no watcher. Every body still passes PLT-15's `RunnerHeartbeat` schema.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { RunnerHeartbeat, type RunnerHeartbeatResponse } from '@nexgile/platform-client/internal'
import { startHeartbeat, type HeartbeatOptions } from '../heartbeat.ts'
import { setLogWriters } from '../log.ts'
import { PlatformApiError, type PlatformApi, type PlatformRequest } from '../platform-api.ts'

let restore = () => {}
beforeAll(() => { restore = setLogWriters({ info: () => {}, warn: () => {}, error: () => {} }) })
afterAll(() => restore())

const ANSWER: RunnerHeartbeatResponse = { desiredState: 'running', secretsVersion: '1', repositoriesVersion: '1', protectorKeyId: 'k1' }

/** A platform that records each heartbeat body and answers ANSWER. */
function recordingApi() {
  const bodies: RunnerHeartbeat[] = []
  const api: PlatformApi = {
    baseUrl: 'http://platform.test',
    async call<T>(request: PlatformRequest<T>): Promise<T> {
      expect(request.route).toBe('heartbeat')
      bodies.push(RunnerHeartbeat.parse(request.body))
      return ANSWER as T
    },
  }
  return { api, bodies }
}

function start(api: PlatformApi, extra: Partial<HeartbeatOptions> = {}) {
  return startHeartbeat({
    api,
    token: () => 'token',
    // Long enough that only the beats the test sends go out
    intervalMs: 60_000,
    version: '1.2.3',
    state: () => 'ready',
    credentialKeyId: () => null,
    onAnswer: () => {},
    ...extra,
  })
}

describe('heartbeat diskFull (RUN-09)', () => {
  it('is false when the runner gives no disk watcher', async () => {
    const { api, bodies } = recordingApi()
    const beat = start(api)
    try {
      await beat.beat()
      expect(bodies).toHaveLength(1)
      expect(bodies[0]!.diskFull).toBe(false)
    } finally {
      beat.stop()
    }
  })

  it('carries the watcher\'s verdict, read again at each beat', async () => {
    const { api, bodies } = recordingApi()
    let full = false
    const beat = start(api, { diskFull: () => full })
    try {
      await beat.beat()
      full = true
      await beat.beat()
      await beat.beat()
      full = false
      await beat.beat()
      expect(bodies.map(b => b.diskFull)).toEqual([false, true, true, false])
    } finally {
      beat.stop()
    }
  })

  it('keeps every other field as before', async () => {
    const { api, bodies } = recordingApi()
    const beat = start(api, { diskFull: () => true, credentialKeyId: () => 'key-7' })
    try {
      await beat.beat()
      expect(bodies[0]).toMatchObject({ state: 'ready', busy: false, diskFull: true, credentialKeyId: 'key-7', version: '1.2.3' })
    } finally {
      beat.stop()
    }
  })
})

describe('a workspace in which many small things begin and end (LST-4)', () => {
  it('asks who left only where the platform can be asked, and the answer comes with what was asked (LST-3)', async () => {
    const { api, bodies } = recordingApi()
    const MIA = '01a00000-0000-7000-8000-000000000002'
    let doneFor: string[] | undefined
    const answered: Array<string[] | undefined> = []
    const beat = start(api, { doneFor: () => doneFor, onAnswer: (_, sent) => void answered.push(sent.doneFor) })
    try {
      await beat.beat()
      doneFor = [MIA]
      await beat.beat()
      expect('doneFor' in bodies[0]!).toBe(false)
      expect(bodies[1]!.doneFor).toEqual([MIA])
      expect(answered).toEqual([undefined, [MIA]])
    } finally {
      beat.stop()
    }
  })

  it('tells three changes at once, and the next beat of the clock carries the others', async () => {
    const { api, bodies } = recordingApi()
    let busySessions = 0
    const beat = start(api, {
      intervalMs: 1_500,
      report: () => ({ busy: busySessions > 0, busyReasons: [], idleSince: null, activeClients: 0, busySessions, lastActivityAt: null, nextWakeAt: null, watchedPullRequests: [], githubTriggers: [] }),
    })
    try {
      // the first is told after a tenth of a second
      for (let n = 1; n <= 8; n++) {
        busySessions = n
        beat.beatSoon()
        await Bun.sleep(130)
      }
      expect(bodies.map(body => body.busySessions)).toEqual([1, 2, 3])
      await Bun.sleep(1_000)
      expect(bodies.map(body => body.busySessions)).toEqual([1, 2, 3, 8])
      // the beginning of a drain is over before the clock comes, so it does not wait for it
      busySessions = 9
      beat.beatSoon(true)
      await Bun.sleep(300)
      expect(bodies.map(body => body.busySessions)).toEqual([1, 2, 3, 8, 9])
    } finally {
      beat.stop()
    }
  })

  it('one that the platform has no room for is no failure: the clock sends the next one', async () => {
    const times: number[] = []
    const api: PlatformApi = {
      baseUrl: 'http://platform.test',
      async call<T>(): Promise<T> {
        times.push(performance.now())
        if (times.length === 1) throw new PlatformApiError('POST /internal/v1/runner/heartbeat', 429, 'rate_limited', '429')
        return ANSWER as T
      },
    }
    const beat = start(api, { intervalMs: 400, retryBaseMs: 10 })
    try {
      expect(await beat.beat()).toBeNull()
      expect(beat.failures()).toBe(0)
      await Bun.sleep(300)
      expect(times).toHaveLength(1)
      await Bun.sleep(250)
      expect(times).toHaveLength(2)
    } finally {
      beat.stop()
    }
  })
})
