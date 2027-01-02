/**
 * RVW-5: the findings of the document one question at a time, in the place of their list (docs/specs/comments.md#go-through-them-one-question-at-a-time):
 * how far the walk is, what the last answer did with **Undo**, and the card (`WalkCard.tsx`). While the agent still writes the questions it says so
 * and lets the person begin without them; at the end it says what is left.
 *
 * The passage of each card is scrolled into view and the focus goes to its question, so that a screen reader says it.
 */
import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle } from 'lucide-react'
import type { PlatformClient, ReviewWalkStep, SpecCommentThread } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import type { SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { LoadingStatus } from '../../../shell/LoadingState'
import { JobTrouble } from '../../agent/JobTrouble'
import { jobProblem } from '../../agent/model'
import type { SpecDocumentContext } from '../../editor/registries'
import { showThreadText } from '../attach'
import { COMMENT_BUTTON } from '../buttons'
import { isOpenFinding } from '../kinds'
import type { CommentPeople } from '../model'
import type { CommentStore } from '../store'
import type { Offers } from '../useOffers'
import { countSteps, paragraphsOf, waitsFor } from './model'
import type { WalkSaid, WalkState, WalkStore } from './store'
import type { Walk } from './useWalk'
import { StopButton, WalkCard } from './WalkCard'

export interface WalkPanelProps {
  ctx: SpecDocumentContext
  client: Pick<PlatformClient, 'call'>
  comments: CommentStore
  walk: Walk
  offers: Offers
  people: CommentPeople
  placeAt(position: number | undefined): SourceAnchor | null
  /** A comment as one line of plain text. */
  plain(body: string, max?: number): string
}

export function WalkPanel(props: WalkPanelProps) {
  const { t } = useTranslation()
  const { ctx, comments } = props
  const { store, state } = props.walk
  const { walk, at } = state
  const userId = props.offers.userId
  const step = walk?.steps.find((one) => one.threadId === at) ?? null
  const phase = phaseOf(state, step, userId)

  // the question is said when it comes, and the whole card is in view, whatever stands above it in the panel
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    if (phase === 'loading') return
    section.current?.scrollIntoView({ block: 'start' })
    focusSoon(() => section.current?.querySelector<HTMLElement>('[data-walk-question]'), { preventScroll: true })
  }, [at, phase])
  // its passage comes into view, once for each card: as soon as the text has it
  const shown = useRef<string | null>(null)
  const isPlaced = at !== null && comments.placed().has(at)
  useEffect(() => {
    if (at === null) shown.current = null
    if (at === null || !isPlaced || shown.current === at) return
    shown.current = at
    showThreadText(ctx.editor, comments, at)
  }, [at, comments, ctx.editor, isPlaced])
  const { setPreview } = comments
  useEffect(() => () => setPreview(null), [setPreview])
  useEffect(() => {
    if (phase !== 'card') setPreview(null)
  }, [phase, setPreview])

  const n = walk && step ? walk.steps.indexOf(step) + 1 : 0
  return (
    <section ref={section} aria-label={t('specs.comments.walk.title')} className="flex min-w-0 scroll-mt-2 flex-col gap-3" data-walk="" data-walk-phase={phase}>
      {walk && walk.steps.length > 0 && <Progress n={n} walk={walk} userId={userId} />}
      <Said said={state.said} isUndoing={state.busy === 'undo'} isLocked={state.busy !== null} onUndo={() => void store.undo()} />
      {phase === 'loading' && <LoadingStatus>{t('specs.comments.panel.loading')}</LoadingStatus>}
      {phase === 'failed' && (
        <Notice>
          <span className="flex flex-col items-start gap-1.5">
            <span>{t('specs.comments.walk.notLoaded')}</span>
            <span className="flex gap-1.5">
              <SecondaryButton className={COMMENT_BUTTON} onClick={() => void store.load()} data-walk-retry="">
                {t('specs.comments.panel.retry')}
              </SecondaryButton>
              <StopButton onStop={store.stop} />
            </span>
          </span>
        </Notice>
      )}
      {phase === 'writing' && <Writing store={store} />}
      {phase === 'end' && walk && <End state={state} store={store} userId={userId} />}
      {phase === 'done' && step && <Done step={step} draft={store.draftOf(step.threadId)} store={store} userId={userId} />}
      {phase === 'card' && step && <Card {...props} step={step} />}
    </section>
  )
}

type Phase = 'loading' | 'failed' | 'writing' | 'end' | 'done' | 'card'

/** What stands below the numbers. A finding with a question is shown while the agent writes those of the others. */
export function phaseOf({ walk, at, hasFailed, isWithout }: Pick<WalkState, 'walk' | 'at' | 'hasFailed' | 'isWithout'>, step: ReviewWalkStep | null, userId: string): Phase {
  if (!walk) return hasFailed ? 'failed' : 'loading'
  if (at === null || !step) return 'end'
  if (!waitsFor(step, userId)) return 'done'
  return walk.writing.state === 'writing' && !step.question && !isWithout ? 'writing' : 'card'
}

function Progress({ n, walk, userId }: { n: number; walk: NonNullable<WalkState['walk']>; userId: string }) {
  const { t } = useTranslation()
  const of = walk.steps.length
  const { settled, skipped, asked, left } = countSteps(walk.steps, userId)
  const share = Math.round(((of - left) / of) * 100)
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-sm" data-walk-progress="">
      <span className="shrink-0 font-semibold">{n > 0 ? t('specs.comments.walk.progress', { n: formatNumber(n), of }) : t('specs.comments.walk.progressAll', { of })}</span>
      <span aria-hidden="true" className="h-1.5 min-w-10 flex-1 overflow-hidden rounded-full border border-transparent bg-foreground/10">
        <span className="block h-full rounded-full bg-accent-solid motion-safe:transition-[width]" style={{ width: `${n > 0 ? Math.max(share, Math.round((n / of) * 100)) : 100}%` }} />
      </span>
      <span className="text-muted-foreground" data-walk-counts="">
        {t(asked > 0 ? 'specs.comments.walk.countsAsked' : 'specs.comments.walk.counts', { settled, skipped, asked })}
      </span>
    </div>
  )
}

const SAID: Record<WalkSaid['kind'], string | null> = {
  waits: 'specs.comments.walk.said.waits',
  accepted: 'specs.comments.walk.said.accepted',
  comment: 'specs.comments.walk.said.comment',
  asked: 'specs.comments.walk.said.asked',
  back: 'specs.comments.walk.said.back',
  refused: null,
  failed: null,
}

/** What the last press did. It is there from the start, so that a screen reader says what comes into it. */
function Said({ said, isUndoing, isLocked, onUndo }: { said: WalkSaid | null; isUndoing: boolean; isLocked: boolean; onUndo(): void }) {
  const { t } = useTranslation()
  const words = said && SAID[said.kind]
  const isProblem = said?.kind === 'failed' || said?.kind === 'refused'
  return (
    <div className={said ? 'flex items-start justify-between gap-2 text-label-sm' : 'sr-only'} data-walk-said={said?.kind ?? ''}>
      <p role="status" className="min-w-0 flex-1 wrap-anywhere">
        {words && t(words, { name: said.name })} {said?.reason && <span className={isProblem ? 'text-destructive' : ''}>{t(said.reason)}</span>} {said && said.dropped > 0 && <span data-walk-dropped="">{t('specs.comments.walk.said.dropped', { count: said.dropped })}</span>}
      </p>
      {(said?.undo || isUndoing) && (
        <SecondaryButton className={`shrink-0 ${COMMENT_BUTTON}`} disabled={isLocked} aria-busy={isUndoing || undefined} onClick={onUndo} data-walk-undo="">
          {t(isUndoing ? 'specs.comments.offers.undoing' : 'specs.comments.offers.undo')}
        </SecondaryButton>
      )}
    </div>
  )
}

const Title = ({ children }: { children: ReactNode }) => (
  <h3 tabIndex={-1} className="rounded-sm text-label-lg font-semibold outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-walk-question="">
    {children}
  </h3>
)

function Writing({ store }: { store: WalkStore }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-2" data-walk-writing="">
      <Title>{t('specs.comments.walk.writing.title')}</Title>
      <p className="flex items-start gap-2 text-label-sm text-muted-foreground">
        <LoaderCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 motion-safe:animate-spin" />
        {t('specs.comments.walk.writing.hint')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <SecondaryButton className={COMMENT_BUTTON} onClick={store.goOnWithout} data-walk-without="">
          {t('specs.comments.walk.writing.without')}
        </SecondaryButton>
        <StopButton onStop={store.stop} />
      </div>
    </div>
  )
}

/** Somebody settled the finding of the card. What the person typed for it stays to be read. */
function Done({ step, draft, store, userId }: { step: ReviewWalkStep; draft: string; store: WalkStore; userId: string }) {
  const { t } = useTranslation()
  const { by, asked } = step
  const isMe = by?.id === userId
  const words = {
    answered: isMe ? 'specs.comments.walk.done.byYou' : by?.name ? 'specs.comments.walk.done.answered' : 'specs.comments.walk.done.answeredBySomebody',
    dropped: 'specs.comments.walk.done.dropped',
    asked: 'specs.comments.walk.done.asked',
    skipped: 'specs.comments.walk.done.skipped',
    open: 'specs.comments.walk.done.settledBySomebody',
    settled: isMe ? 'specs.comments.walk.done.settledByYou' : by?.name ? 'specs.comments.walk.done.settled' : 'specs.comments.walk.done.settledBySomebody',
  }[step.state]
  return (
    <div className="flex flex-col gap-3" data-walk-done={step.state}>
      <Title>{t(words, { name: by?.name, asked: asked?.name ?? t('specs.comments.someone') })}</Title>
      {draft.trim() && (
        <p className="border-s-2 border-border ps-2 text-label-sm whitespace-pre-wrap wrap-anywhere" data-walk-typed="">
          {t('specs.comments.walk.done.typed', { text: draft.trim() })}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton className={COMMENT_BUTTON} onClick={store.goOn} data-walk-go-on="">
          {t('specs.comments.walk.start.goOn')}
        </PrimaryButton>
        <StopButton onStop={store.stop} />
      </div>
    </div>
  )
}

function End({ state, store, userId }: { state: WalkState; store: WalkStore; userId: string }) {
  const { t } = useTranslation()
  const walk = state.walk!
  const { settled, skipped, asked } = countSteps(walk.steps, userId)
  const isBusy = state.busy !== null
  return (
    <div className="flex flex-col gap-3" data-walk-end="">
      <Title>{t(skipped + asked + walk.others === 0 ? 'specs.comments.walk.end.all' : 'specs.comments.walk.end.last')}</Title>
      <ul className="flex flex-col gap-1 text-label-sm">
        {settled > 0 && <li>{t('specs.comments.walk.end.settled', { count: settled })}</li>}
        {asked > 0 && <li>{t('specs.comments.walk.end.asked', { count: asked })}</li>}
        {skipped > 0 && <li>{t('specs.comments.walk.end.skipped', { count: skipped })}</li>}
        {walk.others > 0 && <li>{t('specs.comments.walk.end.others', { count: walk.others })}</li>}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {skipped > 0 && (
          <PrimaryButton className={COMMENT_BUTTON} disabled={isBusy} onClick={() => void store.start({ again: true })} data-walk-again="">
            {t('specs.comments.walk.end.again', { count: skipped })}
          </PrimaryButton>
        )}
        {walk.others > 0 && skipped === 0 && (
          <PrimaryButton className={COMMENT_BUTTON} disabled={isBusy} onClick={() => void store.start()} data-walk-others="">
            {t('specs.comments.walk.start.goOn')}
          </PrimaryButton>
        )}
        <SecondaryButton className={COMMENT_BUTTON} onClick={store.stop} data-walk-close="">
          {t('specs.comments.walk.end.close')}
        </SecondaryButton>
      </div>
    </div>
  )
}

function Card({ ctx, comments, walk: { store, state }, offers, people, placeAt, plain, step }: WalkPanelProps & { step: ReviewWalkStep }) {
  const { t } = useTranslation()
  const finding = comments.get(step.threadId)
  const { setPreview } = comments
  const { threadId } = step
  const onPreview = useCallback((preview: Parameters<Parameters<typeof WalkCard>[0]['onPreview']>[0]) => setPreview({ threadId, ...preview }), [setPreview, threadId])
  if (!finding || !isOpenFinding(finding)) return <LoadingStatus>{t('specs.comments.panel.loading')}</LoadingStatus>
  const { writing } = state.walk!
  const isGone = finding.orphanedAt !== null && !comments.placed().has(finding.id)
  const problem = writing.state === 'failed' && writing.problem ? jobProblem(writing.problem) : null
  const [first, ...replies] = finding.comments.filter((one) => !one.deletedAt)
  const last = replies.at(-1)
  return (
    <WalkCard
      finding={finding}
      words={first ? paragraphsOf(first.body, plain) : ''}
      reply={last ? { authorUserId: last.authorUserId, authorName: last.authorName, source: last.source, sourceRef: last.sourceRef, text: plain(last.body, 300) } : null}
      question={step.question}
      place={placeAt(comments.placed().get(finding.id)?.from)}
      isGone={isGone}
      isOld={step.question !== null && comments.isPreviewOld()}
      hasSheet={!ctx.shared && !ctx.guest}
      isApproved={offers.isApproved}
      missing={writing.state === 'writing' ? 'writing' : problem ? { sentence: t(problem.key, problem.values), trouble: <JobTrouble projectId={ctx.projectId} errorCode={writing.problem!.code} at={writing.startedAt} /> } : writing.left > 0 && writing.state === 'none' ? null : 'none'}
      draft={store.draftOf(finding.id)}
      busy={state.busy === null ? null : state.busy === 'answer' ? 'answer' : 'other'}
      people={people.mention}
      unread={people.unread}
      userId={offers.userId}
      onDraft={(text) => store.setDraft(finding.id, text)}
      onPreview={onPreview}
      onTake={(pick) => void take(store, finding, pick, offers.atOnce)}
      onSkip={() => void store.skip(finding.id)}
      onAsk={(person, note) => store.ask(finding.id, { id: person.userId, name: person.name }, note)}
      onStop={store.stop}
      onWriteAgain={() => void store.start({ write: step.question ? 'missing' : 'again' })}
    />
  )
}

function take(store: WalkStore, finding: SpecCommentThread, pick: Parameters<Parameters<typeof WalkCard>[0]['onTake']>[0], accept: boolean): Promise<void> {
  if ('own' in pick) return store.answer(finding.id, pick, accept)
  const { take: how, change } = pick.choice
  if (how !== 'offer') return store.answer(finding.id, { answer: how }, accept)
  return change ? store.takeOffer(finding, change, accept) : Promise.resolve()
}
