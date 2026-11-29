/**
 * The runner's heartbeat (PLT-15's `POST /internal/v1/runner/heartbeat`), every `heartbeatSeconds` of
 * the `register` answer. RUN-04 sends it for what it needs: `credentialKeyId` (the key the credential
 * file is encrypted with, so PLT-09 can retire a key no runner uses) and the answer's `secretsVersion`
 * and `protectorKeyId`, which tell the runner to fetch the secrets or the data keys again. RUN-09 adds
 * `diskFull` from the disk watcher. RUN-08 fills the busy and idle fields, which stay neutral here, and acts
 * on `desiredState`.
 *
 * A failed beat is logged and the next one is sent on time; nothing stops the runner.
 */
import { RunnerHeartbeat, RunnerHeartbeatResponse } from '@nexgile/platform-client/internal'
import { logEvent } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'

export interface HeartbeatOptions {
  api: PlatformApi
  token: () => string
  intervalMs: number
  version: string
  state: () => RunnerHeartbeat['state']
  credentialKeyId: () => string | null
  /** The disk watcher's verdict (RUN-09): `/data` at 95% used or more until it is below 90% again. False when not given. */
  diskFull?: () => boolean
  /** Called with each answer, one at a time (a slow handler delays the next beat's handler, not the beat). */
  onAnswer: (answer: RunnerHeartbeatResponse) => Promise<void> | void
  startedAt?: number
}

export interface Heartbeat {
  /** Sends one beat now and handles its answer. */
  beat(): Promise<RunnerHeartbeatResponse | null>
  stop(): void
}

export function startHeartbeat(opts: HeartbeatOptions): Heartbeat {
  const startedAt = opts.startedAt ?? Date.now()
  let stopped = false
  let failures = 0
  let handling: Promise<void> = Promise.resolve()
  let lastDesired: string | null = null

  const body = (): RunnerHeartbeat => RunnerHeartbeat.parse({
    state: opts.state(),
    busy: false,
    busyReasons: [],
    idleSince: null,
    activeClients: 0,
    busySessions: 0,
    lastActivityAt: null,
    uptimeSeconds: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
    nextWakeAt: null,
    watchedPullRequests: [],
    githubTriggers: [],
    diskFull: opts.diskFull?.() ?? false,
    credentialKeyId: opts.credentialKeyId(),
    version: opts.version.slice(0, 64),
  })

  async function beat(): Promise<RunnerHeartbeatResponse | null> {
    let answer: RunnerHeartbeatResponse
    try {
      answer = await opts.api.call({ method: 'POST', route: 'heartbeat', token: opts.token(), body: body(), schema: RunnerHeartbeatResponse })
    } catch (error) {
      failures++
      // One line for the first failure and then every tenth, not one every 30 s.
      if (failures === 1 || failures % 10 === 0) {
        logEvent('runner.heartbeat', { result: 'failed', status: error instanceof PlatformApiError ? error.status : null, failures }, 'warn')
      }
      return null
    }
    if (failures > 0) logEvent('runner.heartbeat', { result: 'ok', after: failures })
    failures = 0
    if (answer.desiredState !== lastDesired) {
      lastDesired = answer.desiredState
      if (answer.desiredState === 'stopped') logEvent('runner.heartbeat', { result: 'ok', desiredState: 'stopped', note: 'draining before a stop is RUN-08' }, 'warn')
    }
    handling = handling.then(() => opts.onAnswer(answer)).catch(error => {
      logEvent('runner.heartbeat', { result: 'answer_failed', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    })
    await handling
    return answer
  }

  let timer: ReturnType<typeof setTimeout> | null = null
  const loop = () => {
    if (stopped) return
    timer = setTimeout(() => { void beat().finally(loop) }, opts.intervalMs)
    timer.unref?.()
  }
  loop()

  return {
    beat,
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
    },
  }
}
