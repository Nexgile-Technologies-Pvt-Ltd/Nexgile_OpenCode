/**
 * RVW-2, at the top of the Comments tab: what stands in the way of building the document. A sentence with the number, the numbers of each
 * kind, and a card for each open finding: its kind, the criterion it is on, the place that it contradicts, what it says, **Reply** and **Not a
 * problem**, or **Open the difference** where it marks one (DFT-2). The heaviest kind comes first, or the first one in the text.
 *
 * RVW-4: the first button takes the change that the finding offers (`OfferActions.tsx`). **Choose several** puts a box on each card that has one,
 * and takes them all with one press.
 *
 * RVW-6: **Ask agent** beside Reply opens the finding, where the answer comes, and the card says what the agent found.
 *
 * Findings whose text was deleted stand at the end under "The text is gone". When nothing is open and an agent reviewed the document, that
 * is said with the day.
 */
import { Fragment, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OFFERS_AT_ONCE } from '@nexgile/platform-client'
import type { SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { KIND_LOOK, KindChip } from '../components/KindChip'
import { ShellLink } from '../components/parts'
import { SheetLink } from '../components/SideSheet'
import { placeName } from '../sources/model'
import { langOf } from '../text-lang'
import { AskAgentButton, AskedMark } from './AskAgent'
import { COMMENT_BUTTON } from './buttons'
import { FindingChips } from './FindingsBar'
import type { FindingsView } from './findings-view'
import { CommentMarkdown } from './markdown'
import { allOf, inOrder, isDecided, isOpenFinding, numberKinds, type Finding, type FindingOrder, type KindCounts } from './kinds'
import { NotAProblemButton, NotAProblemForm } from './NotAProblem'
import { buttonWords, hasOfferActions, OfferActions, WaitingLine } from './OfferActions'
import { mainChange } from './offers'
import { DifferenceLine, OpenDifference } from './OpenDifference'
import { anchorWords, otherHref, placeWords } from './other-place'
import { passageSheet } from './PassageSheet'
import { FlagDecision, FlagWords } from './FlagDecision'
import { isFlagged, questionOf } from './flags'
import type { AskAgent } from './useAskAgent'
import type { Offers } from './useOffers'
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
  /** RVW-4: what the person may do with the changes that the findings offer. */
  offers: Offers | null
  /** The other place opens beside the text; else its link leads to its page (a document that is shared with the person). */
  hasSheet: boolean
  onView(view: Partial<FindingsView>): void
  onOpen(id: string): void
  onReply(id: string): void
  onNotAProblem(id: string, reason: string): Promise<string | null>
  /** RVW-6: absent for whom there is no agent. */
  ask?: AskAgent | undefined
  onAsk(id: string): void
}

export function FindingCards(props: FindingCardsProps) {
  const { t } = useTranslation()
  const { counts, view, positions, threads, offers } = props
  const id = useId()
  const section = useRef<HTMLElement>(null)
  const [isWhole, setIsWhole] = useState(false)
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null)
  const all = allOf(counts)
  if (all === 0) {
    if (!props.reviewedAt) return null
    return (
      <div tabIndex={-1} className="flex flex-col gap-0.5 rounded-sm text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-findings-none="">
        <p className="font-semibold">{t('specs.comments.kinds.none')}</p>
        <p className="text-muted-foreground">{t('specs.comments.kinds.reviewedOn', { date: formatDate(props.reviewedAt) })}</p>
      </div>
    )
  }
  const numbers = numberKinds(threads, positions)
  // what somebody decided is not in the way any more, though its words are still to come
  const decided = threads.filter(isOpenFinding).filter(isDecided).length
  const isGone = (finding: Finding) => finding.orphanedAt !== null && !positions.has(finding.id)
  const findings = threads.filter(isOpenFinding).filter((f) => view.kind === null || f.kind === view.kind)
  const ordered = [...inOrder(findings.filter((f) => !isGone(f)), positions, view.order), ...inOrder(findings.filter(isGone), positions, view.order)]
  const shown = isWhole || chosen ? ordered : ordered.slice(0, CARDS_AT_FIRST)
  const more = ordered.length - shown.length
  // whose change one press can take now
  const takeable = offers?.maySuggest ? ordered.filter((f) => !isGone(f) && !f.suggestion && mainChange(f) && !offers.isOld(f, mainChange(f)!)) : []
  const picked = takeable.filter((f) => chosen?.has(f.id))
  const most = Math.min(takeable.length, OFFERS_AT_ONCE)
  const nameOf = (finding: Finding) => t('specs.comments.kinds.mark', { kind: t(KIND_LOOK[finding.kind].word), ...numbers.get(finding.id)! })
  const stopChoosing = () => {
    setChosen(null)
    focusSoon(() => section.current?.querySelector<HTMLElement>('[data-offers-choose]'))
  }
  const takePicked = async () => {
    const done = await offers!.onTake(picked.map((f) => ({ thread: f, change: mainChange(f)!, name: nameOf(f) })))
    if (done.length > 0) setChosen(null)
  }
  const isTaking = offers !== null && picked.some((f) => offers.isBusy(f))
  return (
    <section
      ref={section}
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-2"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !chosen || isTaking) return
        event.stopPropagation()
        stopChoosing()
      }}
      data-findings=""
    >
      <h3 id={`${id}-title`} tabIndex={-1} className="rounded-sm text-label-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent" data-findings-title="">
        {decided === all ? t('specs.comments.kinds.none') : t('specs.comments.kinds.title', { count: all - decided })}
      </h3>
      {decided > 0 && <p className="text-label-sm text-foreground/80" data-findings-decided="">{t('specs.comments.kinds.decided', { count: decided })}</p>}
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
      {offers?.isApproved && (takeable.length > 0 || ordered.some((f) => f.suggestion)) && (
        <p id={`${id}-approved`} className="text-label-sm text-foreground/80" data-offers-approved="">
          {t('specs.comments.offers.approved')}
        </p>
      )}
      {chosen ? (
        <SecondaryButton
          className={`self-start ${COMMENT_BUTTON}`}
          disabled={isTaking || picked.length === most}
          onClick={() => setChosen(new Set(takeable.slice(0, most).map((f) => f.id)))}
          data-offers-choose-all=""
        >
          {t('specs.comments.offers.chooseAll', { count: most })}
        </SecondaryButton>
      ) : (
        takeable.length > 1 && (
          <SecondaryButton
            className={`self-start ${COMMENT_BUTTON}`}
            onClick={() => {
              setChosen(new Set())
              focusSoon(() => section.current?.querySelector<HTMLElement>('[data-offers-choose-all]'))
            }}
            data-offers-choose=""
          >
            {t('specs.comments.offers.choose')}
          </SecondaryButton>
        )
      )}
      {shown.length > 0 && (
        <ol className="flex flex-col gap-2" aria-labelledby={`${id}-title`} data-findings-list="">
          {shown.map((finding, i) => (
            <Fragment key={finding.id}>
              {isGone(finding) && (i === 0 || !isGone(shown[i - 1]!)) && (
                <li className="pt-1 text-label-sm font-medium text-muted-foreground" data-findings-gone="">
                  {t('specs.comments.kinds.gone')}
                </li>
              )}
              <FindingCard
                {...props}
                finding={finding}
                name={nameOf(finding)}
                isGone={isGone(finding)}
                hintId={offers?.isApproved ? `${id}-approved` : undefined}
                choice={
                  chosen && {
                    isOffered: takeable.includes(finding),
                    isChosen: chosen.has(finding.id),
                    isLocked: isTaking || (picked.length >= OFFERS_AT_ONCE && !chosen.has(finding.id)),
                    onChoose: (isOn) => setChosen(isOn ? new Set([...chosen, finding.id]) : new Set([...chosen].filter((one) => one !== finding.id))),
                  }
                }
              />
            </Fragment>
          ))}
        </ol>
      )}
      {more > 0 && (
        <SecondaryButton className={`self-start ${COMMENT_BUTTON}`} onClick={() => setIsWhole(true)} data-findings-more="">
          {t('specs.comments.kinds.more', { count: more })}
        </SecondaryButton>
      )}
      {chosen && (
        <div className="sticky bottom-0 z-local flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-raised p-2 shadow-elev-2" data-offers-choosing="">
          {picked.length >= OFFERS_AT_ONCE && <p className="basis-full text-label-sm text-muted-foreground">{t('specs.comments.offers.most', { count: OFFERS_AT_ONCE })}</p>}
          <PrimaryButton className={COMMENT_BUTTON} disabled={picked.length === 0 || isTaking} aria-busy={isTaking || undefined} onClick={() => void takePicked()} data-offers-take="">
            {t(offers?.atOnce ? 'specs.comments.offers.takeChosen' : 'specs.comments.offers.suggestChosen', { count: picked.length })}
          </PrimaryButton>
          <SecondaryButton className={COMMENT_BUTTON} disabled={isTaking} onClick={stopChoosing} data-offers-choose-stop="">
            {t('specs.comments.kinds.cancel')}
          </SecondaryButton>
        </div>
      )}
    </section>
  )
}

interface FindingCardProps extends FindingCardsProps {
  finding: Finding
  /** "Missing, 2 of 3". */
  name: string
  isGone: boolean
  hintId: string | undefined
  /** While several are chosen: the box of this one. */
  choice: { isOffered: boolean; isChosen: boolean; isLocked: boolean; onChoose(isOn: boolean): void } | null
}

function FindingCard({ finding, name, isGone, hintId, choice, active, placeAt, positions, mayReply, mayDecide, mayFollow, offers, hasSheet, onOpen, onReply, onNotAProblem, ask, onAsk }: FindingCardProps) {
  const { t } = useTranslation()
  const [isAsking, setIsAsking] = useState(false)
  const place = isGone ? null : placeAt(positions.get(finding.id))
  const where = t(isGone ? 'specs.comments.kinds.gone' : finding.anchor.type === 'document' ? 'specs.comments.panel.onDocument' : 'specs.comments.kinds.inText')
  const first = finding.comments[0]
  const replies = finding.comments.length - 1
  const isOpen = finding.id === active
  const { difference } = finding
  // SOU-2: its card says what the other place has, and each answer is one press; "Both are right" stands in the place of "Not a problem"
  const flag = isFlagged(finding) && !isGone ? finding : null
  const mayDismiss = !difference && mayDecide(finding) && !(flag && offers?.maySuggest)
  return (
    <li
      aria-current={isOpen ? 'true' : undefined}
      tabIndex={-1}
      className={`relative flex min-w-0 scroll-my-24 flex-col gap-1.5 rounded-lg border bg-background p-2.5 outline-none focus-visible:ring-2 focus-visible:ring-accent ${isOpen ? 'border-foreground/40' : 'border-border'}`}
      data-finding-card={finding.id}
      data-finding-card-kind={finding.kind}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-muted-foreground">
        <KindChip kind={finding.kind} />
        <span className="min-w-0 wrap-anywhere">
          <button
            type="button"
            className="rounded-sm text-start underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11"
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
      {flag ? (
        <>
          <FlagWords finding={flag} isShort />
          <p className="text-label-sm font-medium wrap-anywhere" lang={langOf(questionOf(flag))} dir="auto" data-flag-question="">
            {questionOf(flag)}
          </p>
        </>
      ) : first && !first.deletedAt ? (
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
      {difference && isDecided(finding) && <DifferenceLine difference={difference} />}
      {!isOpen && <AskedMark thread={finding} />}
      {offers && !isOpen && <WaitingLine finding={finding} offers={offers} />}
      {choice?.isOffered && (
        <label className="flex min-h-7 w-fit items-center gap-2 text-label-sm font-medium wrap-anywhere pointer-coarse:min-h-11">
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-accent-solid"
            aria-label={t('specs.comments.kinds.of', { action: buttonWords(mainChange(finding)!, t), name })}
            checked={choice.isChosen}
            disabled={choice.isLocked}
            onChange={(event) => choice.onChoose(event.target.checked)}
            data-offer-choice={finding.id}
          />
          {buttonWords(mainChange(finding)!, t)}
        </label>
      )}
      {flag && offers && !isOpen && !choice && <FlagDecision finding={flag} name={name} offers={offers} isWhole={false} onStays={mayDecide(finding) ? (reason) => onNotAProblem(finding.id, reason) : undefined} />}
      {!isOpen && !choice && (mayReply || ask || mayDismiss || difference || (offers && hasOfferActions({ finding, offers, isGone }))) && (
        <div className="flex flex-wrap gap-1.5" data-finding-actions="">
          {offers && <OfferActions finding={finding} name={name} offers={offers} isGone={isGone} hintId={hintId} />}
          {difference && <OpenDifference difference={difference} name={name} className={COMMENT_BUTTON} />}
          {mayReply && (
            <SecondaryButton className={COMMENT_BUTTON} aria-label={t('specs.comments.kinds.of', { action: t('specs.comments.thread.reply'), name })} onClick={() => onReply(finding.id)} data-finding-reply="">
              {t('specs.comments.thread.reply')}
            </SecondaryButton>
          )}
          {ask && <AskAgentButton thread={finding} ask={ask} name={name} onAsk={() => onAsk(finding.id)} />}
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
export function OtherPlace({ finding, hasSheet }: { finding: Finding; hasSheet: boolean }) {
  const { t } = useTranslation()
  const { other } = finding
  if (!other) return null
  if (!other.readable) return <span data-finding-other="unreadable">{t('specs.comments.kinds.andHidden')}</span>
  const href = typeof window === 'undefined' ? null : otherHref(other, window.location.pathname)
  const link = 'text-foreground underline underline-offset-2'
  const name = placeWords(other, t)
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
