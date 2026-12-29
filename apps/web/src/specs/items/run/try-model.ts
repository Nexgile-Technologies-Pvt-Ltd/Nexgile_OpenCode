/**
 * How a run's change was tried out in the running application (CWK-4), without React: which try the page of the run shows, what became of
 * it, and the time in its recording in words. `DoneWhen.tsx` draws it; `try-model.test.ts` checks it.
 */
import { isActiveCloudRunStatus, type CloudRun, type CloudRunTry, type CloudRunTryResult } from '@nexgile/platform-client'

export interface ShownTry {
  tried: CloudRunTry
  held: number
  /** Of a round before the one that is at work: nothing was tried since somebody asked for a change. */
  isOfBefore: boolean
  /** No later one was made. */
  isLast: boolean
  /** What does not hold is being repaired, and is tried again. */
  isRepaired: boolean
  /** Files were changed after it. */
  isOutdated: boolean
  /** The pull request that says so (the platform writes it there once the step is over). */
  toldIn: string | null
}

/**
 * The last time that lines were tried; null while none was, and when the last time nothing could be (its step says why). `askedRound`: the
 * one that an address names is shown instead, when lines were tried in it.
 */
export function shownTry(run: Pick<CloudRun, 'status' | 'round' | 'steps' | 'tries' | 'prUrl'>, askedRound: number | null = null): ShownTry | null {
  const last = run.tries.reduce<CloudRunTry | null>((last, t) => (last && last.round > t.round ? last : t), null)
  const tried = run.tries.find((t) => t.round === askedRound && t.lines.length > 0) ?? last
  if (!tried || tried.lines.length === 0) return null
  const step = run.steps.find((s) => s.step === 'try' && s.round === tried.round)
  const isOfBefore = tried.round < run.round
  return {
    tried,
    held: tried.lines.filter((line) => line.result === 'holds').length,
    isOfBefore,
    isLast: tried === last,
    isRepaired: !isOfBefore && isActiveCloudRunStatus(run.status) && (step?.state === 'waits' || step?.state === 'running') && tried.lines.some((line) => line.result === 'does_not_hold'),
    isOutdated: step?.reason === 'try_outdated',
    toldIn: tried === last && (step?.state === 'done' || step?.state === 'failed' || step?.state === 'not_possible') ? run.prUrl : null,
  }
}

/** Changes when something else is known of how the changes of `runs` were tried out: the lines of the item then say it (`ItemLines`). */
export const triedKey = (runs: readonly Pick<CloudRun, 'id' | 'round' | 'steps' | 'tries'>[]): string =>
  runs.flatMap(({ id, round, steps, tries }) => {
    const step = steps.find((s) => s.step === 'try' && s.round === round)
    return tries.length > 0 ? [`${id}:${round}:${tries.map((tried) => tried.at).join()}:${step?.state}:${step?.reason}`] : []
  }).join(' ')

export const RESULT_WORDS: Readonly<Record<CloudRunTryResult, string>> = {
  holds: 'specs.cloudRun.try.result.holds',
  does_not_hold: 'specs.cloudRun.try.result.doesNotHold',
  could_not_try: 'specs.cloudRun.try.result.couldNotTry',
}

/** How it was used: with pages, with requests or with commands. */
export function wayKey(tried: Pick<CloudRunTry, 'kind' | 'phone'>): string {
  if (tried.kind === 'api') return 'specs.cloudRun.try.way.api'
  if (tried.kind === 'command') return 'specs.cloudRun.try.way.command'
  return tried.phone ? 'specs.cloudRun.try.way.webAndPhone' : 'specs.cloudRun.try.way.web'
}

/** The time in a recording: 0:14, 12:05, 1:02:05. */
export function clockTime(seconds: number): string {
  const two = (n: number) => String(n).padStart(2, '0')
  const [hours, minutes, rest] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), Math.floor(seconds % 60)]
  return hours > 0 ? `${hours}:${two(minutes)}:${two(rest)}` : `${minutes}:${two(rest)}`
}
