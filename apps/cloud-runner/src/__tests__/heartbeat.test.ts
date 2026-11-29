/**
 * The heartbeat's body (`heartbeat.ts`): RUN-09's `diskFull` from the disk watcher, read at each beat, and
 * false when the runner gives no watcher. Every body still passes PLT-15's `RunnerHeartbeat` schema.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { RunnerHeartbeat, type RunnerHeartbeatResponse } from '@nexgile/platform-client/internal'
import { startHeartbeat, type HeartbeatOptions } from '../heartbeat.ts'
import { setLogWriters } from '../log.ts'
import type { PlatformApi, PlatformRequest } from '../platform-api.ts'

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
