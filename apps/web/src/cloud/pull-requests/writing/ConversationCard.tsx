/** One conversation at the Git host (PRQ-5), under its lines: who said what, an answer of one's own, and a repair by an agent. A solved one is folded. */
import { memo, useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { PullRequestComment, PullRequestConversation } from '@nexgile/platform-client'
import { formatDateTime, formatNumber, formatRelative } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { CARD, LINK } from '../../looks'
import { Marks } from '../Marks'
import { nameOf, REVIEWER_KEYS } from '../words'
import { RepairButton, RepairLine, type StartRepair } from './Repair'
import { linesWord } from './words'
import { useDrawnEachMinute } from '../../../shell/use-now'

function Comment({ comment, host }: { comment: PullRequestComment; host: string }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { author, body, isCut, at, url, verdict } = comment
  const name = author.name === null ? t('web.pullRequests.talk.nobody') : nameOf(author.name)
  const when = at && <time dateTime={at} title={formatDateTime(at)}>{formatRelative(at)}</time>
  return (
    <li className="flex min-w-0 flex-col gap-1" data-comment={comment.id} data-mine={author.isMe ? '' : undefined}>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-label-sm text-secondary">
        <span className="font-semibold wrap-anywhere text-foreground">{author.isMe ? t('web.pullRequests.reviewer.me', { name }) : name}</span>
        {author.isProgram && <span>{t('web.pullRequests.talk.program')}</span>}
        {verdict && <span data-verdict={verdict}>{t(REVIEWER_KEYS[verdict])}</span>}
        {when && (url && /^https?:\/\//i.test(url) ? <a href={url} target="_blank" rel="noopener noreferrer" className={`${LINK} inline-flex min-h-6 items-center`} aria-label={t('web.pullRequests.talk.at', { host, when: formatRelative(at) })}>{when}<ExternalLink aria-hidden="true" className="ms-1 inline size-3" /></a> : when)}
      </p>
      {body.trim() !== '' && <Marks text={body} />}
      {isCut && <p className="text-label-sm text-secondary">{t('web.pullRequests.talk.cut', { host })}</p>}
    </li>
  )
}

export interface ConversationCardProps {
  conversation: PullRequestConversation
  host: string
  /** Left out where this person may not write, or nobody can answer. */
  onAnswer?: ((key: string) => void) | undefined
  startRepair: StartRepair | null
  /** The answers of this person that are not sent yet. */
  children?: ReactNode
}
/** What the automatic review wrote stands on the page as its finding: here are the answers to it. */
const shownOf = ({ isAboutFinding, comments }: PullRequestConversation): readonly PullRequestComment[] => (isAboutFinding ? comments.slice(1) : comments)
export const isShown = (conversation: PullRequestConversation, hasFindings: boolean): boolean => !(conversation.isAboutFinding && hasFindings) || conversation.comments.length > 1

export const ConversationCard = memo(function ConversationCard({ conversation, host, onAnswer, startRepair, hasFindings = true, isApart = false, children }: ConversationCardProps & { /** The page shows the findings by themselves. */ hasFindings?: boolean; /** It stands away from its file, so it says which one it is about. */ isApart?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { key, place, path, isSolved, isOutdated, repair } = conversation
  const isSeen = isOutdated || !place || isApart || conversation.isAboutFinding
  const comments = hasFindings ? shownOf(conversation) : conversation.comments
  const says = conversation.isAboutFinding && hasFindings ? t('web.pullRequests.talk.finding') : place ? linesWord(t, place) : path ? t('web.pullRequests.talk.ofFile') : t('web.pullRequests.talk.ofAll')
  const all = (
    <>
      <ol role="list" className="flex min-w-0 flex-col gap-3">{comments.map((comment) => <Comment key={comment.id} comment={comment} host={host} />)}</ol>
      <RepairLine repair={repair} />
      {children && <ul role="list" className="flex min-w-0 flex-col gap-2">{children}</ul>}
      {key !== null && (onAnswer || (startRepair && !isSolved)) && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {onAnswer && !children && <SecondaryButton className="min-h-9 max-sm:min-h-11" onClick={() => onAnswer(key)} data-answer="">{t('web.pullRequests.talk.answer')}</SecondaryButton>}
          {startRepair && !isSolved && !conversation.isAboutFinding && <RepairButton about={{ kind: 'conversation', key }} repair={repair} host={host} start={startRepair} />}
        </div>
      )}
    </>
  )
  return (
    <li className={`${CARD} flex list-none flex-col gap-2 px-3 py-2.5 font-sans`} aria-labelledby={`${id}-says`} data-conversation={key ?? ''} data-solved={isSolved ? '' : undefined} data-at-once="">
      <p id={`${id}-says`} className={isSeen ? 'text-label-sm wrap-anywhere text-secondary' : 'sr-only'}>{isApart && path !== null && <><span dir="ltr">{nameOf(path)}</span> · </>}{says}{isOutdated && <> · {t('web.pullRequests.talk.outdated')}</>}</p>
      {isSolved && !children
        ? (
          <details>
            <summary className={`${LINK} inline-flex min-h-8 cursor-pointer items-center max-sm:min-h-11`} data-show-solved="">{t('web.pullRequests.talk.solved', { count: comments.length, number: formatNumber(comments.length) })}</summary>
            <div className="flex min-w-0 flex-col gap-2 pt-2">{all}</div>
          </details>
        )
        : all}
    </li>
  )
})
