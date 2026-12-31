/**
 * PRQ-8: the log of one job of a Git host, for an agent: the same for GitHub, GitLab, Azure DevOps and Bitbucket. `LogReader`
 * (`check-logs.ts`) chooses the lines while the bytes come in and hides secrets; here is what a host may answer instead of a log.
 */
import { LogReader } from './check-logs.ts'
import { LOG_LINES_MAX, type FailedTest, type HostJob, type JobLog, type LogLines } from './failed-jobs.ts'

export interface JobLogSource {
  /** `GitLab`, as the sentences name it. */
  host: string
  /** `isWhole` is false when the text is longer than what is read of it. */
  log(open: () => LogReader): Promise<{ reader: LogReader; isWhole: boolean }>
  failedTests(): Promise<FailedTest[]>
  /** The right that a refused call lacks, as the host's settings name it; null for another failure. */
  lacks(error: unknown): string | null
}

const statusOf = (error: unknown): number | null => {
  const status = error instanceof Error ? (error as { status?: unknown }).status : null
  return typeof status === 'number' ? status : null
}

export const lacksSentence = (host: string, right: string): string =>
  `${host} refused the log: the connection's token lacks ${right}. An owner or admin of the organisation can add it on the page of the connection. Until then run the project's checks here to find the reason.`

export async function readJobLog(source: JobLogSource, job: HostJob, lines?: LogLines): Promise<JobLog> {
  const asked = lines && 'from' in lines ? { from: lines.from, to: Math.min(lines.to, lines.from + LOG_LINES_MAX - 1) } : undefined
  const open = () => new LogReader(asked ?? (lines && 'max' in lines ? { max: lines.max } : {}))
  // its report says it in fewer words; without one, or without the right to it, the log is enough
  const tests = asked ? [] : await source.failedTests().catch(() => [])
  if (!job.hasLog) return { part: null, tests, why: `${source.host} keeps no log of this job${job.url ? `: its address is ${job.url}` : ''}.` }
  try {
    const { reader, isWhole } = await source.log(open)
    const part = reader.end()
    if (part.text) return { part: { ...part, isWhole: part.isWhole && isWhole }, tests, ...(isWhole || reader.isEnough ? {} : { why: `The log is longer than what is read of it: these are its first ${part.lines} lines.` }) }
    return { part: null, tests, why: asked && part.lines > 0 ? `The log has ${part.lines} lines, so there is nothing from line ${asked.from} on.` : 'The log is empty.' }
  } catch (error) {
    const right = source.lacks(error)
    if (right) return { part: null, tests, lacks: right, why: lacksSentence(source.host, right) }
    if (statusOf(error) === 404 || statusOf(error) === 410) return { part: null, tests, why: `${source.host} does not keep the log of this job any more.` }
    return { part: null, tests, why: `The log could not be read: ${error instanceof Error ? error.message : 'unknown error'}` }
  }
}
