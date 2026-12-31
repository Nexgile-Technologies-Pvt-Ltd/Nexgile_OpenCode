/**
 * PRQ-8: the jobs of a run and their logs, as the made-up GitLab, Azure DevOps and Bitbucket keep them. A test and `cloud:dev` say what
 * ran once (`MadeUpJob`), and each host answers it in its own form.
 *
 * `bigLog` is a log of many megabytes that is made while it is sent: it is in no memory as a whole.
 */
export type MadeUpJobState = 'failed' | 'passed' | 'running' | 'waiting' | 'manual' | 'cancelled' | 'skipped'

export interface MadeUpJob {
  name: string
  stage?: string
  /** `passed` when left out. */
  state?: MadeUpJobState
  /** Its failure does not fail the run. */
  allowedToFail?: boolean
  /** How long it took (AUT-7); left out: the host gives no end of it, or none that counts. */
  minutes?: number
  /** GitLab: the share of the code that its tests reached, as the job's own rule read it. */
  coverage?: number
  /** As the host's API gives it: `script_failure`, or a sentence. */
  reason?: string
  /** Null: the host does not keep it any more. */
  log?: MadeUpLog
  tests?: Array<{ name: string; message?: string }>
  /** GitLab: the pipeline that this job started, in another project when it has a `projectId`. */
  child?: { projectId?: number; jobs: MadeUpJob[] }
}

export type MadeUpLog = string | Uint8Array | { megabytes: number; line: string; last: string } | null

const STATES: readonly MadeUpJobState[] = ['failed', 'passed', 'running', 'waiting', 'manual', 'cancelled', 'skipped']

/** The jobs of a command to a made-up host, or an error that says what is wrong with them. */
export function madeUpJobs(value: unknown): MadeUpJob[] {
  if (!Array.isArray(value)) throw new Error('"jobs" is not a list')
  return value.map((job: Partial<MadeUpJob> | null, i) => {
    if (!job || typeof job !== 'object' || typeof job.name !== 'string' || job.name === '') throw new Error(`job ${i + 1} has no name`)
    if (job.state !== undefined && !STATES.includes(job.state)) throw new Error(`the state of "${job.name}" is none of ${STATES.join(', ')}`)
    return { ...job, name: job.name, ...(job.child ? { child: { ...job.child, jobs: madeUpJobs(job.child.jobs) } } : {}) }
  })
}

/** A log of `megabytes` whose last lines are `last`. */
export const bigLog = (megabytes: number, last: string, line = '\u001b[32m✓\u001b[0m a test that has nothing to do with it (3 ms)\n'): MadeUpLog => ({ megabytes, line, last })

/** When something that took so long began and ended, as a host's fields have it. */
export const timesOf = (minutes: number | undefined, ended = Date.parse('2026-12-31T08:00:00Z')): { from: string | null; to: string | null } =>
  minutes === undefined ? { from: null, to: null } : { from: new Date(ended - minutes * 60_000).toISOString(), to: new Date(ended).toISOString() }

/** The state of the whole run. */
export function stateOfRun(jobs: readonly MadeUpJob[]): MadeUpJobState {
  const states = jobs.map((j) => (j.state === 'failed' && j.allowedToFail ? 'passed' : j.state ?? 'passed'))
  for (const state of ['running', 'waiting', 'failed', 'manual', 'cancelled'] as const) if (states.includes(state)) return state
  return 'passed'
}

/** The bytes of a log, for an answer of any length; `from` and `to`: only these lines, counted from 1, where the host can. */
export function logBytes(log: Exclude<MadeUpLog, null>): Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array<ArrayBuffer>> {
  if (typeof log === 'string') return new TextEncoder().encode(log)
  if (log instanceof Uint8Array) return new Uint8Array(log)
  const piece = new TextEncoder().encode(log.line.repeat(Math.max(1, Math.floor(65_536 / log.line.length))))
  let left = Math.ceil((log.megabytes * 1024 * 1024) / piece.length)
  return new ReadableStream({
    pull(out) {
      if (left-- > 0) return void out.enqueue(piece)
      out.enqueue(new TextEncoder().encode(`${log.last}\n`))
      out.close()
    },
  })
}
