/**
 * The code of a part of Specs that a page can do without at first: the agent's chat, the dialog of a file. It comes when somebody opens the
 * part, or a moment after the page on a line that has room for it. On a slow line (a train, a VPN) the page is there earlier by all that it
 * does not wait for: with the chat came the text editor, a third of what the first page had to load.
 *
 * - `useOnDemand` gives the code once it is there: at once, when it was fetched before.
 * - `OnItsWay` stands in the part's place until then. Without a network it says so and tries again by itself when the network is back
 *   (`React.lazy` would keep the failure for as long as the tab is open); after a release, which took the file away, it offers to reload, and
 *   so it does where the site answers and the file still does not arrive (Safari keeps that a file failed: `shell/new-build.ts`).
 * - An error in the code itself is thrown where the part is drawn: the page's to report.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fetchCode, isLoadFailure } from '@nexgile/ui/lazy-part'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { loadAgain, siteNow } from '../../shell/new-build'
import { isSlowLine } from '../../shell/slow-line'
import type { SpecsProblem } from '../specs-errors'
import { SkeletonRows, SpecsProblemNotice } from './parts'

export interface PartCode<M> {
  there: M | null
  load(): Promise<M>
}

export function partCode<M>(load: () => Promise<M>): PartCode<M> {
  let asked: Promise<M> | null = null
  const part: PartCode<M> = {
    there: null,
    load: () => (asked ??= fetchCode(load).then(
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
  problem: 'offline' | 'newBuild' | 'notLoaded' | null
  again(): Promise<void>
}

export function useOnDemand<M>(part: PartCode<M>): OnDemand<M> {
  const [code, setCode] = useState<{ is: M } | null>(() => (part.there === null ? null : { is: part.there }))
  const [problem, setProblem] = useState<OnDemand<M>['problem']>(null)
  const again = useCallback(async () => {
    const load = async (failed: () => Promise<void>) => {
      try {
        const is = await part.load()
        setCode({ is })
      } catch (error) {
        if (isLoadFailure(error)) await failed()
        else setProblem(() => { throw error })
      }
    }
    await load(async () => {
      const site = await siteNow()
      // the network is back meanwhile: once more before anybody is told
      if (site.is === 'same') await load(async () => setProblem('notLoaded'))
      else setProblem(site.is === 'new' ? 'newBuild' : 'offline')
    })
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
  if (problem !== null) {
    return (
      <div className="flex flex-col items-start gap-2" data-part-new-build="">
        <Notice>{t(problem === 'newBuild' ? 'specs.project.errors.newBuild' : 'specs.project.errors.partNotLoaded')}</Notice>
        <SecondaryButton onClick={loadAgain}>{t('web.shell.crash.reload')}</SecondaryButton>
      </div>
    )
  }
  return <SkeletonRows rows={rows} />
}

/** So long after the page: what the page itself asks for goes first. */
export const FETCHED_AHEAD_MS = 3_000
/** For a sheet that people open from the page right away: a work item from its list, what is connected to a page. */
export const SHEET_AHEAD_MS = 1_000

/** Fetches the code before somebody needs it, so that the first press is answered at once. Not on a slow line. */
export function useFetchedAhead(part: PartCode<unknown>, isWanted: boolean, afterMs = FETCHED_AHEAD_MS): void {
  useEffect(() => {
    if (!isWanted || part.there !== null || isSlowLine()) return
    const timer = setTimeout(() => void part.load().catch(() => undefined), afterMs)
    return () => clearTimeout(timer)
  }, [part, isWanted, afterMs])
}
