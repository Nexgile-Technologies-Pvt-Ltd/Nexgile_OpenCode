/**
 * The code of a part of Specs that a page can do without at first: the agent's chat, the dialog of a file. It comes when somebody opens the
 * part, or a moment after the page on a line that has room for it. On a slow line (a train, a VPN) the page is there earlier by all that it
 * does not wait for: with the chat came the text editor, a third of what the first page had to load.
 *
 * - `useOnDemand` gives the code once it is there: at once, when it was fetched before.
 * - `OnItsWay` stands in the part's place until then. Without a network it says so and tries again by itself when the network is back
 *   (`React.lazy` would keep the failure for as long as the tab is open); after a release, which took the file away, it offers to reload.
 * - An error in the code itself is thrown where the part is drawn: the page's to report.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isLoadFailure } from '@nexgile/ui/lazy-part'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { loadAgain, newBuild } from '../../shell/new-build'
import type { SpecsProblem } from '../specs-errors'
import { SkeletonRows, SpecsProblemNotice } from './parts'

export interface PartCode<M> {
  there: M | null
  fetch(): Promise<M>
}

export function partCode<M>(load: () => Promise<M>): PartCode<M> {
  let asked: Promise<M> | null = null
  const part: PartCode<M> = {
    there: null,
    fetch: () => (asked ??= load().then(
      (code) => (part.there = code),
      (error: unknown) => {
        asked = null
        throw error
      },
    )),
  }
  return part
}

const OFFLINE: SpecsProblem = { key: 'specs.project.errors.offline', retryable: true }

export interface OnDemand<M> {
  code: M | null
  problem: 'offline' | 'newBuild' | null
  again(): Promise<void>
}

export function useOnDemand<M>(part: PartCode<M>): OnDemand<M> {
  const [code, setCode] = useState<{ is: M } | null>(() => (part.there === null ? null : { is: part.there }))
  const [problem, setProblem] = useState<OnDemand<M>['problem']>(null)
  const again = useCallback(async () => {
    try {
      const is = await part.fetch()
      setCode({ is })
    } catch (error) {
      if (!isLoadFailure(error)) setProblem(() => { throw error })
      else setProblem((await newBuild()) === null ? 'offline' : 'newBuild')
    }
  }, [part])
  useEffect(() => {
    if (part.there === null) void again()
  }, [part, again])
  return { code: code?.is ?? null, problem, again }
}

/** What stands in the part's place until its code is there. */
export function OnItsWay({ part: { problem, again }, rows = 3 }: { part: Pick<OnDemand<unknown>, 'problem' | 'again'>; rows?: number }) {
  const { t } = useTranslation()
  if (problem === 'offline') return <SpecsProblemNotice problem={OFFLINE} onRetry={() => void again()} comesBack={again} />
  if (problem === 'newBuild') {
    return (
      <div className="flex flex-col items-start gap-2" data-part-new-build="">
        <Notice>{t('specs.project.errors.newBuild')}</Notice>
        <SecondaryButton onClick={loadAgain}>{t('web.shell.crash.reload')}</SecondaryButton>
      </div>
    )
  }
  return <SkeletonRows rows={rows} />
}

interface Line {
  saveData?: boolean
  /** `slow-2g`, `2g`, `3g` or `4g`, as the browser measured it. Firefox and Safari do not say. */
  effectiveType?: string
}

export function isSlowLine(line: Line | undefined = (navigator as { connection?: Line }).connection): boolean {
  return line?.saveData === true || /[23]g$/.test(line?.effectiveType ?? '')
}

/** So long after the page: what the page itself asks for goes first. */
export const FETCHED_AHEAD_MS = 3_000

/** Fetches the code before somebody needs it, so that the first press is answered at once. Not on a slow line. */
export function useFetchedAhead(part: PartCode<unknown>, isWanted: boolean): void {
  useEffect(() => {
    if (!isWanted || part.there !== null || isSlowLine()) return
    const timer = setTimeout(() => void part.fetch().catch(() => undefined), FETCHED_AHEAD_MS)
    return () => clearTimeout(timer)
  }, [part, isWanted])
}
