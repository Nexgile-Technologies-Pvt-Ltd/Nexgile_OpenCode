export interface Job {
  id: string
  kind: string
  attempts: number
  payload: unknown
}

export interface Jobs {
  take(): Promise<Job | null>
  done(id: string): Promise<void>
  /** Puts it back, to be taken again after `delayMs`. */
  again(id: string, delayMs: number, error: string): Promise<void>
  /** Nobody takes it any more; a person looks at it. */
  bury(id: string, error: string): Promise<void>
}

export type Handler = (job: Job) => Promise<void>

export const MOST_ATTEMPTS = 5
export const backoffMs = (attempts: number): number => Math.min(60_000, 1_000 * 2 ** attempts)

const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** Takes one job and does it. False: there was none. */
export async function step(jobs: Jobs, handlers: Record<string, Handler>): Promise<boolean> {
  const job = await jobs.take()
  if (!job) return false
  const handler = handlers[job.kind]
  if (!handler) {
    await jobs.bury(job.id, `nobody handles ${job.kind}`)
    return true
  }
  try {
    await handler(job)
  } catch (error) {
    if (job.attempts + 1 >= MOST_ATTEMPTS) await jobs.bury(job.id, wordsOf(error))
    else await jobs.again(job.id, backoffMs(job.attempts), wordsOf(error))
    return true
  }
  await jobs.done(job.id)
  return true
}

/** Works until there is nothing left, with at most `width` jobs at the same moment. */
export async function drain(jobs: Jobs, handlers: Record<string, Handler>, width: number): Promise<number> {
  let count = 0
  const worker = async () => {
    while (await step(jobs, handlers)) count++
  }
  await Promise.all(Array.from({ length: width }, worker))
  return count
}
