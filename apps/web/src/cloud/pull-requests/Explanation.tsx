/** What a model says about the change: what changes and why, each sentence with the lines that show it. Without a model it is one line that says so. */
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshCw } from 'lucide-react'
import { memberAllows, type PullRequestExplanation, type PullRequestSaid } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { LoadingStatus } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../looks'
import type { Read } from '../use-answer'
import type { Spot } from './address'
import { EXPLANATION_PROBLEM_KEYS, FOR_GOOD, OF_THE_MODEL, pullRequestRefusal } from './problems'
import { placeWord } from './words'
import { useDrawnEachMinute } from '../../shell/use-now'

/** Names a file of the page in short, and the address of lines in it; null: the page does not have this file. */
export interface Places {
  nameOf(path: string): string | null
  hrefOf(spot: Spot): string
}

/** A model writes a name of the code between two signs. */
const withCode = (text: string) => text.split(/(`[^`\n]+`)/).map((part, n) => (n % 2 === 1 ? <code key={n} dir="ltr" className="font-mono text-[0.92em]">{part.slice(1, -1)}</code> : part))

/** The lines stand before the end of the sentence, as in "… is rounded once total.ts:42–43." */
export function Sentence({ said, places }: { said: PullRequestSaid; places: Places }) {
  const text = written(said.text).trimEnd()
  const end = /[.!?…]$/.exec(text)?.[0] ?? ''
  const shown = said.places.filter(({ path }) => places.nameOf(path) !== null)
  return (
    <span dir="auto" data-said-of={shown.length}>
      {withCode(end ? text.slice(0, -end.length) : text)}
      {shown.map((place, n) => (
        <Fragment key={n}>{n > 0 ? ', ' : ' '}<ShellLink href={places.hrefOf({ path: place.path, lines: place })} title={written(place.path)} className={`${LINK} !text-[1em] wrap-anywhere hover:underline`} data-place=""><span dir="ltr">{placeWord(places.nameOf(place.path)!, place)}</span></ShellLink></Fragment>
      ))}
      {end}
    </span>
  )
}

export const isEmpty = (explanation: PullRequestExplanation | null): boolean => !explanation || (explanation.what.length === 0 && explanation.order.length === 0 && explanation.risks.length === 0 && explanation.untested.length === 0)

/** It was about an older commit, and a newer one took away every line that its sentences name: then it says nothing, and the change is explained anew (#2296). */
export const isGone = (explanation: PullRequestExplanation | null, head: string | null): boolean =>
  explanation !== null && explanation.head !== null && head !== null && explanation.head !== head && explanation.what.length === 0

export interface ExplanationProps {
  read: Read<PullRequestExplanation>
  head: string
  mayExplain: boolean
  busy: boolean
  /** Why the last press was refused. */
  refused: unknown
  places: Places
  onWrite(isAgain: boolean): void
}
export function Explanation({ read, head, mayExplain, busy, refused, places, onWrite }: ExplanationProps) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const explanation = read.isOther ? null : read.value
  const none = isEmpty(explanation)
  const problem = explanation?.state === 'failed' ? explanation.problem ?? 'busy' : null
  const isWriting = explanation?.state === 'writing' || busy
  const isOld = !none && explanation!.head !== null && explanation!.head !== head
  const failed = refused ?? read.error
  const again = mayExplain && explanation !== null && !isWriting && !(problem && FOR_GOOD.has(problem)) && (
    <button type="button" className={`${LINK} inline-flex min-h-8 items-center gap-1.5 max-sm:min-h-11`} onClick={() => onWrite(explanation.state !== 'none')} data-write-again=""><RefreshCw aria-hidden="true" className="size-3.5" />{t(none && explanation.state === 'none' ? 'web.pullRequests.explain.write' : 'web.pullRequests.explain.again')}</button>
  )
  return (
    <section aria-label={t('web.pullRequests.explain.title')} className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-sunken px-4 py-3" data-explanation={explanation?.state ?? 'reading'}>
      <h2 className="text-label font-semibold">{t('web.pullRequests.explain.title')}</h2>
      {!none && explanation!.what.length > 0 && <p className="text-label leading-6 wrap-anywhere" data-what="">{explanation!.what.map((said, n) => <Fragment key={n}>{n > 0 && ' '}<Sentence said={said} places={places} /></Fragment>)}</p>}
      {explanation === null && read.error === null && <LoadingStatus>{t('web.pullRequests.explain.reading')}</LoadingStatus>}
      {isWriting && <LoadingStatus data-writing="">{t('web.pullRequests.explain.writing')}</LoadingStatus>}
      {!isWriting && problem && (
        <p role="status" className="text-label-sm text-secondary" data-explain-problem={problem}>
          {t(EXPLANATION_PROBLEM_KEYS[problem])}
          {OF_THE_MODEL.has(problem) && memberAllows(org, 'org.update') && <> <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/ai`} className={LINK} data-ai-settings="">{t('web.pullRequests.explain.aiSettings')}</ShellLink></>}
        </p>
      )}
      {!isWriting && none && explanation?.state === 'none' && !mayExplain && <p className="text-label-sm text-secondary" data-nobody-asked="">{t('web.pullRequests.explain.nobody')}</p>}
      {!isWriting && none && explanation?.state === 'written' && <p className="text-label-sm text-secondary">{t('web.pullRequests.explain.problem.answer')}</p>}
      {failed !== null && !pullRequestRefusal(failed).silent && <p role="alert" className="text-label-sm text-destructive" data-explain-refused="">{t(pullRequestRefusal(failed).key, pullRequestRefusal(failed).values)}</p>}
      {(again || !none) && !isWriting && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-label-sm text-secondary">
          {!none && explanation!.model && explanation!.writtenAt && <span className="wrap-anywhere" title={formatDateTime(explanation!.writtenAt)}>{t('web.pullRequests.explain.by', { model: written(explanation!.model), when: formatRelative(explanation!.writtenAt) })}</span>}
          {isOld && <span className="text-info" data-of-older="">{t(isGone(explanation, head) ? 'web.pullRequests.explain.gone' : 'web.pullRequests.explain.older', { commit: explanation!.head!.slice(0, 7) })}</span>}
          {!none && explanation!.leftOut > 0 && <span data-left-out="">{t('web.pullRequests.explain.leftOut', { count: explanation!.leftOut, number: formatNumber(explanation!.leftOut) })}</span>}
          {again}
        </div>
      )}
      {failed !== null && explanation === null && <button type="button" className={`${LINK} min-h-8 self-start max-sm:min-h-11`} onClick={read.again} disabled={read.reading}>{t('cloud.common.tryAgain')}</button>}
    </section>
  )
}
