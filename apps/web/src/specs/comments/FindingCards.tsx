/**
 * RVW-2, at the top of the Comments tab: what stands in the way of building the document. A sentence with the number, the numbers of each
 * kind, and a card for each open finding: its kind, the criterion it is on, the place that it contradicts, what it says, **Reply** and **Not a
 * problem**, or **Open the difference** where it marks one (DFT-2). The heaviest kind comes first, or the first one in the text.
 *
 * Findings whose text was deleted stand at the end under "The text is gone". When nothing is open and an agent reviewed the document, that
 * is said with the day.
 */
import { Fragment, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { KIND_LOOK, KindChip } from '../components/KindChip'
import { ShellLink } from '../components/parts'
import { SheetLink } from '../components/SideSheet'
import { placeName } from '../sources/model'
import { FindingChips } from './FindingsBar'
import type { FindingsView } from './findings-view'
import { CommentMarkdown } from './markdown'
import { allOf, inOrder, isOpenFinding, numberKinds, type Finding, type FindingOrder, type KindCounts } from './kinds'
import { FINDING_BUTTON, NotAProblemButton, NotAProblemForm } from './NotAProblem'
import { OpenDifference } from './OpenDifference'
import { anchorWords, otherHref } from './other-place'
import { passageSheet } from './PassageSheet'
import type { SpecCommentThread } from '@nexgile/platform-client'

/** So many cards are drawn at first; the button below them shows the others. */
export const CARDS_AT_FIRST = 10

export interface FindingCardsProps {
  threads: readonly SpecCommentThread[]
  counts: KindCounts
  view: FindingsView
  positions: ReadonlyMap<string, number>
  reviewedAt: string | null
  /** The open thread: its card has no buttons, they stand in the thread above. */
  active: string | null
  placeAt(position: number | undefined): SourceAnchor | null
  mayReply: boolean
  mayDecide(finding: Finding): boolean
  mayFollow?: ((href: string) => boolean) | undefined
  /** The other place opens beside the text; else its link leads to its page (a document that is shared with the person). */
  hasSheet: boolean
  onView(view: Partial<FindingsView>): void
  onOpen(id: string): void
  onReply(id: string): void
  onNotAProblem(id: string, reason: string): Promise<string | null>
}

export function FindingCards(props: FindingCardsProps) {
  const { t } = useTranslation()
  const { counts, view, positions, threads } = props
  const id = useId()
  const [isWhole, setIsWhole] = useState(false)
  const all = allOf(counts)
  if (all === 0) {
    if (!props.reviewedAt) return null
    return (
      <div className="flex flex-col gap-0.5 text-label-sm" data-findings-none="">
        <p className="font-semibold">{t('specs.comments.kinds.none')}</p>
        <p className="text-muted-foreground">{t('specs.comments.kinds.reviewedOn', { date: formatDate(props.reviewedAt) })}</p>
      </div>
    )
  }
  const numbers = numberKinds(threads, positions)
  const isGone = (finding: Finding) => finding.orphanedAt !== null && !positions.has(finding.id)
  const findings = threads.filter(isOpenFinding).filter((f) => view.kind === null || f.kind === view.kind)
  const ordered = [...inOrder(findings.filter((f) => !isGone(f)), positions, view.order), ...inOrder(findings.filter(isGone), positions, view.order)]
  const shown = isWhole ? ordered : ordered.slice(0, CARDS_AT_FIRST)
  const more = ordered.length - shown.length
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2" data-findings="">
      <h3 id={`${id}-title`} className="text-label-sm font-semibold" data-findings-title="">
        {t('specs.comments.kinds.title', { count: all })}
      </h3>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FindingChips counts={counts} kind={view.kind} onKind={(kind) => props.onView({ kind, hidden: false })} />
        <select
          aria-label={t('specs.comments.kinds.order')}
          value={view.order}
          onChange={(event) => props.onView({ order: event.target.value as FindingOrder })}
          className="h-7 max-w-full rounded-md border-0 bg-transparent px-1 text-label-sm text-muted-foreground outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:h-11"
          data-findings-order=""
        >
          <option value="weight">{t('specs.comments.kinds.byWeight')}</option>
          <option value="text">{t('specs.comments.kinds.byText')}</option>
        </select>
      </div>
      {shown.length > 0 && (
        <ol className="flex flex-col gap-2" aria-labelledby={`${id}-title`} data-findings-list="">
          {shown.map((finding, i) => (
            <Fragment key={finding.id}>
              {isGone(finding) && (i === 0 || !isGone(shown[i - 1]!)) && (
                <li className="pt-1 text-label-sm font-medium text-muted-foreground" data-findings-gone="">
                  {t('specs.comments.kinds.gone')}
                </li>
              )}
              <FindingCard {...props} finding={finding} number={numbers.get(finding.id)!} isGone={isGone(finding)} />
            </Fragment>
          ))}
        </ol>
      )}
      {more > 0 && (
        <SecondaryButton className={`self-start ${FINDING_BUTTON}`} onClick={() => setIsWhole(true)} data-findings-more="">
          {t('specs.comments.kinds.more', { count: more })}
        </SecondaryButton>
      )}
    </section>
  )
}

function FindingCard({ finding, number, isGone, active, placeAt, positions, mayReply, mayDecide, mayFollow, hasSheet, onOpen, onReply, onNotAProblem }: FindingCardsProps & { finding: Finding; number: { n: number; of: number }; isGone: boolean }) {
  const { t } = useTranslation()
  const [isAsking, setIsAsking] = useState(false)
  const name = t('specs.comments.kinds.mark', { kind: t(KIND_LOOK[finding.kind].word), ...number })
  const place = isGone ? null : placeAt(positions.get(finding.id))
  const where = t(isGone ? 'specs.comments.kinds.gone' : finding.anchor.type === 'document' ? 'specs.comments.panel.onDocument' : 'specs.comments.kinds.inText')
  const first = finding.comments[0]
  const replies = finding.comments.length - 1
  const isOpen = finding.id === active
  const { difference } = finding
  const mayDismiss = !difference && mayDecide(finding)
  return (
    <li aria-current={isOpen ? 'true' : undefined} className={`relative flex min-w-0 flex-col gap-1.5 rounded-lg border bg-background p-2.5 ${isOpen ? 'border-foreground/40' : 'border-border'}`} data-finding-card={finding.id} data-finding-card-kind={finding.kind}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-muted-foreground">
        <KindChip kind={finding.kind} />
        <span className="min-w-0 wrap-anywhere">
          <button
            type="button"
            className="rounded-sm text-start underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-8"
            aria-label={t('specs.comments.kinds.of', { action: place ? placeName(place, t) : where, name })}
            onClick={() => onOpen(finding.id)}
            data-finding-open=""
          >
            {place ? anchorWords(place.id, place.text) : where}
          </button>{' '}
          <OtherPlace finding={finding} hasSheet={hasSheet} />
        </span>
        {finding.unread && <span className="absolute end-1.5 top-1.5 size-2 rounded-full bg-accent" role="img" aria-label={t('specs.comments.panel.unread')} />}
      </div>
      {first && !first.deletedAt ? (
        <div className="line-clamp-6 min-w-0 text-label-sm" data-finding-text="">
          <CommentMarkdown body={first.body} mentionLabel={(who) => t('specs.comments.thread.mention', { name: who })} {...(mayFollow ? { mayFollow } : {})} />
        </div>
      ) : (
        <p className="text-label-sm text-muted-foreground italic">{t('specs.comments.thread.deleted')}</p>
      )}
      {replies > 0 && !isOpen && (
        <button type="button" className="w-fit rounded-sm text-label-sm text-muted-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent" onClick={() => onOpen(finding.id)}>
          {t('specs.comments.panel.replies', { count: replies })}
        </button>
      )}
      {!isOpen && (mayReply || mayDismiss || difference) && (
        <div className="flex flex-wrap gap-1.5" data-finding-actions="">
          {difference && <OpenDifference difference={difference} name={name} className={FINDING_BUTTON} />}
          {mayReply && (
            <SecondaryButton className={FINDING_BUTTON} aria-label={t('specs.comments.kinds.of', { action: t('specs.comments.thread.reply'), name })} onClick={() => onReply(finding.id)} data-finding-reply="">
              {t('specs.comments.thread.reply')}
            </SecondaryButton>
          )}
          {mayDismiss && <NotAProblemButton name={name} isOpen={isAsking} onOpen={setIsAsking} />}
          {isAsking && mayDismiss && (
            <div className="basis-full pt-1">
              <NotAProblemForm name={name} onOpen={setIsAsking} onReason={(reason) => onNotAProblem(finding.id, reason)} />
            </div>
          )}
        </div>
      )}
    </li>
  )
}

/** "and Saved basket": what the finding contradicts, as a link that opens it beside the text. */
function OtherPlace({ finding, hasSheet }: { finding: Finding; hasSheet: boolean }) {
  const { t } = useTranslation()
  const { other } = finding
  if (!other) return null
  if (!other.readable) return <span data-finding-other="unreadable">{t('specs.comments.kinds.andHidden')}</span>
  const href = typeof window === 'undefined' ? null : otherHref(other, window.location.pathname)
  const link = 'text-foreground underline underline-offset-2'
  const name = other.code ? other.code.path : other.name
  return (
    <span data-finding-other={other.type}>
      {t('specs.comments.kinds.and')}{' '}
      {hasSheet ? (
        <SheetLink sheet={passageSheet(finding.id)} {...(href ? { href } : {})} className={link}>
          {name}
        </SheetLink>
      ) : href ? (
        <ShellLink href={href} className={link}>
          {name}
        </ShellLink>
      ) : (
        name
      )}
    </span>
  )
}
