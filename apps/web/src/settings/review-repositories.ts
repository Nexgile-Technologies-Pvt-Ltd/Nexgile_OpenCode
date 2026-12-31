/**
 * PRQ-1: which repositories have the automatic review, for the lists of Settings › Git. One answer has all of them, because each list loads its repositories
 * page by page. A press saves at once: the switch follows it, takes no other press until the answer is there, and goes back with the reason when it was refused.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReviewRepository } from '@nexgile/platform-client'
import { platform } from '../shell/platform'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'

export interface ReviewChoice {
  isOn: boolean
  /** Pull requests from forks are read too. */
  forks: boolean
}

export interface ReviewRepositories {
  /** Null while it is read, or when that failed. */
  choices: ReadonlyMap<string, ReviewChoice> | null
  /** Repositories whose change is on its way. */
  busy: ReadonlySet<string>
  /** Why the choices cannot be read, or the last change was refused. */
  problem: SettingsProblem | null
  retry(): void
  change(repositoryId: string, next: ReviewChoice): Promise<void>
}

/** The platform's refusals in words; the rest as on every settings page. */
function reviewProblem(error: unknown): SettingsProblem {
  const problem = settingsProblem(error)
  if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
  return problem
}

const OFF: ReviewChoice = { isOn: false, forks: false }
/** A repository that the answer does not name was never switched on: it is new, or its host cannot be reviewed. */
export const choiceOf = (choices: ReadonlyMap<string, ReviewChoice>, repositoryId: string): ReviewChoice => choices.get(repositoryId) ?? OFF

export function useReviewRepositories(orgId: string, isOffered: boolean): ReviewRepositories {
  const [choices, setChoices] = useState<ReadonlyMap<string, ReviewChoice> | null>(null)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [round, setRound] = useState(0)
  const running = useRef(new Set<string>())
  const latest = useRef(choices)
  latest.current = choices

  useEffect(() => {
    if (!isOffered) return
    let live = true
    setProblem(null)
    platform.call('reviews.repositories.list', { params: { orgId } }).then(
      answer => {
        if (live) setChoices(new Map(answer.repositories.map((r: ReviewRepository) => [r.repositoryId, { isOn: r.isOn, forks: r.forks }])))
      },
      (error: unknown) => {
        if (live) setProblem(reviewProblem(error))
      },
    )
    return () => {
      live = false
    }
  }, [orgId, isOffered, round])

  const change = useCallback(
    async (repositoryId: string, next: ReviewChoice) => {
      if (running.current.has(repositoryId)) return
      running.current.add(repositoryId)
      setBusy(new Set(running.current))
      setProblem(null)
      const before = choiceOf(latest.current ?? new Map(), repositoryId)
      const put = (choice: ReviewChoice) => setChoices(all => new Map(all ?? []).set(repositoryId, choice))
      put(next)
      try {
        const saved = await platform.call('reviews.repositories.update', { params: { orgId, repositoryId }, body: { isOn: next.isOn, forks: next.forks } })
        put({ isOn: saved.isOn, forks: saved.forks })
      } catch (error) {
        put(before)
        setProblem(reviewProblem(error))
      } finally {
        running.current.delete(repositoryId)
        setBusy(new Set(running.current))
      }
    },
    [orgId],
  )
  return { choices, busy, problem, retry: useCallback(() => setRound(n => n + 1), []), change }
}
