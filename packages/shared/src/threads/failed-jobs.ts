/**
 * PRQ-8: the jobs of a pull request's checks as every Git host has them (GitHub Actions, GitLab's pipelines, Azure Pipelines, Bitbucket
 * Pipelines), and what an agent is told of those that failed. `check-logs.ts` chooses the lines of a log.
 *
 * Only a job that failed and that its run needs counts: one that is allowed to fail, was cancelled, or was replaced by a newer try is
 * nothing to repair. Everything that comes from a host (names, reasons, logs) is written as its data, between two lines that say so.
 *
 * Pure and browser-safe.
 */
import { CHECK_LOG_MAX_CHARS, failureWeight, type LogPart } from './check-logs.ts'

/** `manual`: a person has to start it; `cancelled` and `skipped` are over without having failed. */
export type HostJobState = 'failed' | 'passed' | 'running' | 'waiting' | 'manual' | 'cancelled' | 'skipped'

export interface HostJob {
  /** What the host knows it by, as the agent names it when it asks for more. */
  id: string
  name: string
  stage?: string
  state: HostJobState
  /** It failed and its run goes on all the same. */
  isAllowedToFail?: true
  url?: string
  /** The host's own words for how it ended. */
  reason?: string
  /** The host keeps its log. */
  hasLog: boolean
  /** The number of the run that the request's own check names, where the host has a check for the whole run. */
  check?: string
  /** Where the client finds it again: the run it belongs to, and the project of that run where it is another one. */
  at?: { run: string | number; project?: string | number; step?: string }
}

/** The jobs of a request's newest commit. */
export interface RequestJobs {
  jobs: HostJob[]
  /** The right that the connection lacks to read them; `jobs` then holds what the request's checks say. */
  lacks?: string
}

/** A failed test of the report that a host keeps of a job. */
export interface FailedTest {
  name: string
  message?: string
}

export interface JobLog {
  /** Null when there is none to read; `why` says it. */
  part: LogPart | null
  tests: FailedTest[]
  /** Why there is no log, in a sentence. */
  why?: string
  /** The right that the connection lacks for it, as the host's settings name it: `Build (Read)`. */
  lacks?: string
}

/** What of a log is wanted: these lines, or the part around the failure in at most so many characters (`CHECK_LOG_MAX_CHARS`). */
export type LogLines = { from: number; to: number } | { max: number }

export const isToRepair = (job: HostJob): boolean => job.state === 'failed' && !job.isAllowedToFail

/** Lines of one question, at the most. */
export const LOG_LINES_MAX = 400
/** Failed tests that are named of one job, and the characters of what each one says. */
const TESTS_MAX = 20
const TEST_CHARS = 600
const NAME_CHARS = 200

const oneLine = (text: string, max: number): string => {
  // eslint-disable-next-line no-control-regex -- names come from outside
  const line = text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…` : line
}

export const jobName = (job: Pick<HostJob, 'name' | 'stage'>): string => oneLine(job.stage && job.stage !== job.name ? `${job.stage} / ${job.name}` : job.name, NAME_CHARS)

/** The words around a host's data: nothing in it can end it, because its own `<` before `/log` is changed. */
const asData = (host: string, text: string): string => `<log of="${host}">\n${text.replace(/<(?=\/?log\b)/gi, '‹')}\n</log>`

/** The failed tests of the host's report, at most `max` characters. */
function testsText(tests: readonly FailedTest[], max: number): string {
  const out: string[] = []
  let used = 0
  for (const [i, test] of tests.entries()) {
    const message = test.message?.trim()
    const text = `- ${oneLine(test.name, NAME_CHARS)}${message ? `\n${message.length > TEST_CHARS ? `${message.slice(0, TEST_CHARS)}…` : message}` : ''}`
    if (i >= TESTS_MAX || used + text.length > max) {
      out.push(`…and ${tests.length - i} more`)
      break
    }
    out.push(text)
    used += text.length + 1
  }
  return out.join('\n')
}

/** The failed tests of the report and the log's part, together at most `max` characters. */
function whatFailed(host: string, log: JobLog, max: number): string {
  const tests = log.tests.length > 0 ? `Failed tests in ${host}'s report:\n${testsText(log.tests, Math.floor(max / 3))}\n\n` : ''
  const room = max - tests.length
  const text = log.part?.text ?? ''
  const shown = text.length > room ? `[cut here]\n${text.slice(text.length - room + 11).replace(/^[\uDC00-\uDFFF]/, '')}` : text
  return `${tests}${shown}`.trim()
}

/** What an agent gets of one job: its failed tests and its log's part, together at most `max` characters. */
export function jobLogText(host: string, log: JobLog, max = CHECK_LOG_MAX_CHARS): string {
  const what = whatFailed(host, log, max - asData(host, '').length - 60)
  return [what ? asData(host, what) : '', log.why ?? ''].filter(Boolean).join('\n')
}

/** Characters of a log that a person sees on the card of a pull request; its host shows the whole of it. */
export const SHOWN_LOG_CHARS = 2_500

/** What a person is shown of a failed job on the card of its pull request. */
export interface ShownJobLog {
  /** The failed tests and the lines around the failure, with secrets hidden. */
  text?: string
  /** Which lines of `text` say what is wrong, counted from 0. */
  failures?: number[]
  /** Why there is no log, in a sentence. */
  why?: string
  lacks?: string
}

export function shownJobLog(host: string, log: JobLog): ShownJobLog {
  const text = whatFailed(host, log, SHOWN_LOG_CHARS)
  const weights = text.split('\n').map(failureWeight)
  const most = Math.max(...weights)
  const failures = weights.flatMap((weight, i) => (weight > 1 && weight === most ? [i] : []))
  return { ...(text ? { text, failures } : {}), ...(log.why ? { why: log.why } : {}), ...(log.lacks ? { lacks: log.lacks } : {}) }
}

/** A job in a list, with its number for the next question. */
export function jobLine(job: HostJob): string {
  const said = job.reason ? ` (${oneLine(job.reason, NAME_CHARS)})` : ''
  return `- ${jobName(job)}${said}: job ${job.id}${job.url ? `, ${job.url}` : ''}`
}
