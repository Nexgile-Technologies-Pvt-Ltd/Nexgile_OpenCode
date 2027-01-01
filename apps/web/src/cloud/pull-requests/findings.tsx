/** What the automatic review (PRQ-1) found in a pull request, beside the lines that it is about, and in short where the page says what to look at. */
import { useMemo } from 'react'
import { memberAllows, type MemberStanding, type PullRequestReviewAnswer, type ReviewFinding } from '@nexgile/platform-client'
import { useFlagOffByDefault } from '../../shell/flags'
import { FindingCard } from '../review/FindingCard'
import { usePullRequestReview, type ReviewClient } from '../review/review-store'
import type { ReviewProblem } from '../review/review-words'
import type { Beside } from './DifferenceView'

export interface Found {
  /** By the path of the file. */
  beside: ReadonlyMap<string, readonly Beside[]>
  open: readonly ReviewFinding[]
  answer: PullRequestReviewAnswer | null
  /** Of the pull request at its host; empty while it is not known. */
  url: string
  /** Has it read once more; null: this person may not, or it is closed. */
  again: (() => Promise<ReviewProblem | null>) | null
}

/** Whether the lines of a finding are those of this commit: after a new one they may stand somewhere else. */
export const isOfCommit = (answer: PullRequestReviewAnswer | null, head: string): boolean => answer?.review?.headSha === head

export function useFindings({ client, orgId, who, url, number, head, isOpen }: { client: ReviewClient; orgId: string; who: MemberStanding; /** Of the pull request at its host; null: not known yet. */ url: string | null; number: number; head: string | null; isOpen: boolean }): Found {
  const isOn = useFlagOffByDefault('cloud.auto_review', orgId) === 'on'
  const canStart = useFlagOffByDefault('cloud.start_outside', orgId) === 'on'
  const at = useMemo(() => (isOn && url !== null ? { url, number } : null), [isOn, url, number])
  const { state, store } = usePullRequestReview(client, orgId, at, { isOpen, isInSight: isOn && head !== null })
  const mayWrite = memberAllows(who, 'workspace.create')
  const mayAsk = memberAllows(who, 'cowork.threads.start')
  const mayStart = mayAsk && canStart
  const { answer } = state
  return useMemo(() => {
    const beside = new Map<string, Beside[]>()
    // what an earlier commit had, and what a commit solved, is not in these lines any more
    const shown = (answer?.findings ?? []).filter((finding) => finding.status !== 'solved')
    for (const finding of shown) {
      const place = finding.side !== null && head !== null && isOfCommit(answer, head) ? { side: finding.side, line: finding.line } : null
      const node = <FindingCard finding={finding} url={url ?? ''} isOpen={isOpen} onStatus={mayWrite ? (status) => store.setStatus(finding.id, status) : undefined} onFix={mayStart ? () => store.fix(finding.id) : undefined} />
      beside.set(finding.path, [...(beside.get(finding.path) ?? []), { at: place, key: finding.id, node }])
    }
    return { beside, open: shown.filter((finding) => finding.status === 'open'), answer, url: url ?? '', again: isOpen && mayAsk ? () => store.again() : null }
  }, [answer, head, url, isOpen, mayWrite, mayAsk, mayStart, store])
}
