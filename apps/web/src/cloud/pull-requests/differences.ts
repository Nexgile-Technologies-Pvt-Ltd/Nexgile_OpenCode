/**
 * The differences of one commit of a pull request, read when somebody comes near them: a page with a thousand files asks for the ones that are looked at.
 * What is wanted at the same moment is asked in one question of up to twenty files, two questions at a time.
 */
import { PULL_REQUEST_LIMITS, type PlatformClient } from '@nexgile/platform-client'
import { hunksOf, type Hunk } from './difference'
import { pullRequestRefusal } from './problems'

export type PullRequestClient = Pick<PlatformClient, 'call'>

/** One file. `waiting`: it is asked for. */
export type Difference = { state: 'waiting' } | { state: 'there'; hunks: Hunk[] | null; isCut: boolean } | { state: 'failed'; error: unknown }

export interface Differences {
  subscribe(listener: () => void): () => void
  of(file: number): Difference
  want(file: number): void
  /** Once more, after it failed. */
  again(file: number): void
  stop(): void
}

const WAITING: Difference = { state: 'waiting' }
const AT_ONCE = 2

export function createDifferences({ client, at, head, onMoved, soon = (run) => setTimeout(run, 20) }: {
  client: PullRequestClient
  at: { orgId: string; repositoryId: string; number: number }
  head: string
  /** The pull request has a newer commit, and what is not here yet of this one cannot be read any more. */
  onMoved?: () => void
  soon?: (run: () => void) => unknown
}): Differences {
  const known = new Map<number, Difference>()
  const listeners = new Set<() => void>()
  const stopped = new AbortController()
  let wanted: number[] = []
  let running = 0
  let isPlanned = false
  const tell = () => { for (const listener of [...listeners]) listener() }

  const ask = async (files: readonly number[]) => {
    running++
    try {
      const answer = await client.call('pullRequests.differences', { params: at, query: { head, files: files.join(',') } }, { signal: stopped.signal })
      const there = new Map(answer.files.map((one) => [one.file, one]))
      for (const file of files) {
        const one = there.get(file)
        known.set(file, { state: 'there', hunks: one?.difference ? hunksOf(one.difference) : null, isCut: one?.isCut ?? false })
      }
    } catch (error) {
      if (stopped.signal.aborted) return
      for (const file of files) known.set(file, { state: 'failed', error })
      if (pullRequestRefusal(error).newHead !== undefined) onMoved?.()
    } finally {
      running--
    }
    if (stopped.signal.aborted) return
    tell()
    go()
  }
  const go = () => {
    isPlanned = false
    while (running < AT_ONCE && wanted.length > 0 && !stopped.signal.aborted) void ask(wanted.splice(0, PULL_REQUEST_LIMITS.differencesAtOnce))
  }
  const want = (file: number) => {
    if (known.has(file)) return
    known.set(file, WAITING)
    wanted.push(file)
    if (isPlanned) return
    isPlanned = true
    soon(go)
  }
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    of: (file) => known.get(file) ?? WAITING,
    want,
    again(file) {
      if (known.get(file)?.state !== 'failed') return
      known.delete(file)
      want(file)
      tell()
    },
    stop() {
      stopped.abort()
      wanted = []
    },
  }
}
