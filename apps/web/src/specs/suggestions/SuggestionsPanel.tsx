/**
 * The Suggestions tab of the spec page's side panel (SPC-04 step 7): the document's pending suggestions in document
 * order, each with its author, a source badge (Person, Spec agent, Automation "<name>", MCP "<client>", API "<token
 * name>"), when it was made, its before and after text and note, Accept and Reject; filters by author and source;
 * "Accept all from…" and "Reject all from…" (one bulk call, after a confirmation); a click on one shows it in the
 * document. Decided and outdated ones are listed under "Decided" with who and when. A drift check's link (SAG-06,
 * `?drift=<id>`) shows only that check's suggestions until "Show all"; its bulk decision names their ids. A document's
 * link in an Ask the agent chat's Agent changes box (EDT-1, `?chat=<id>`) does the same for that chat's suggestions.
 * A suggestion the person's own agent made in a chat links back to the chat (AGT-2.4, **Open the chat**). One that
 * answers a comment thread (SYNC-4: a drift comment it fixes) says that accepting it resolves the comment (that it
 * stays open, while `specs.suggestion_answers` is off), with **Open the comment**.
 *
 * SRC-16: a pending one says how much the files count that it rests on (`SuggestionBasis.tsx`).
 *
 * The pending list is the page's records store (`records.ts`, shared with the marks' descriptions). It is read again
 * when a suggestion's marks leave the document (someone decided it, or its text was deleted and the server will call
 * it outdated), after this person's decisions, and when the tab opens. A failed decision shows its sentence
 * (`specs.suggestions.errors.*`, `notApplied` for a 5xx) with Retry, and nothing is half applied (the server decides
 * all or none).
 *
 * On an approved document (SPC-07) accepting asks first, naming the file: it changes the approved text, so the server
 * reopens the phase and every later approved one before it, for people who may reopen (others get 403). Rejecting leaves
 * the text as it was approved: it asks nothing and reopens nothing.
 *
 * EDT-2: the filters (author, source, and the address's chat and drift check) are the review bar's too
 * (`review-state.ts`): a change in one shows in the other and in the address. When the author or source chosen has
 * nothing pending here any more, the panel lists every suggestion again (SPC-04's `keptFilter`) while the filter stays
 * chosen in the store, so the bar says none is left here and its Next document goes on with it.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageSquarePlus } from 'lucide-react'
import type { Editor } from '@tiptap/core'
import { SUGGESTION_LIMITS, type DecideSuggestionsResult, type PlatformClient, type RequirementSource, type Suggestion, type SuggestionSource } from '@nexgile/platform-client'
import { suggestionsIn } from '@nexgile/spec-editor'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { keepUnsent, useUnsentText } from '../../studio/unsent'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { openThread } from '../comments/attach'
import { commentStoreFor } from '../comments/store'
import { ShellLink } from '../components/parts'
import { SPECS_AREA } from '../components/specs-styles'
import { tellRefused } from '../components/unsaved-elsewhere'
import { choosingWords } from '../editor/chosen-words'
import { uncoverText } from '../editor/document-frame'
import { showPlace } from '../editor/reveal'
import { nameOfDocument, type SpecDocumentContext } from '../editor/registries'
import { shownText } from '../editor/shown-text'
import { asksForRequest, WriteRequestLink } from '../change-requests/WriteRequestLink'
import { useAnswerOrder } from '../hooks/answer-order'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { useLinkedInView } from '../hooks/useStaysInSight'
import { askForSuggestion, useAskedSuggestion } from './asked'
import { decideSuggestion, lockedFileOf, useDecideRight } from './decide'
import { decidesHere, useDecidedHere } from './decided-here'
import { decisionErrorKey, RETRYABLE_ERRORS, suggestionErrorKey } from './errors'
import { useMarksInDocument, withMarks } from './marks-in-document'
import { suggestionColour } from './marks-view'
import {
  authorOf,
  bulkLabel,
  bulkOutcome,
  changedIds,
  chatLinkOf,
  decidedWords,
  driftCheckName,
  filterOptions,
  idsBulkBody,
  inDocumentOrder,
  keptFilter,
  matches,
  noteOf,
  ofAgentChat,
  ofAgentJob,
  ofDriftCheck,
  shortChange,
  shortText,
  sourceBadge,
  SOURCE_BADGE_KEYS,
  type FilterOptions,
  type PanelFilter,
} from './panel-model'
import { keptWhereSame, suggestionRecordsFor, type SuggestionRecords } from './records'
import { filtersKeyOf } from './review-model'
import { useReviewStore, type ReviewStore } from './review-state'
import { basisOf, SuggestionBasis } from './SuggestionBasis'
import { sourcesStoreFor, useSourcesSnapshot } from '../sources/store'
import { currentPath, useShellPath } from '../../shell/router'
import { useFlag, useSetFlag } from '../../shell/flags'
import { useSession } from '../../shell/session'
import { isHandledBySession } from '../../shell/errors'
import { useAgentDrawer } from '../agent/chat/drawer-state'
import { askPath } from '../paths'
import { serverNow } from '../../server-clock'
import { useNow } from '../../shell/use-now'
import { slideThere } from '@nexgile/ui/reduced-motion'

/** How many decided and outdated suggestions the Decided list shows (newest first), and how many more each press shows. */
export const DECIDED_SHOWN = 20
const DECIDED_MORE = 100
/** The newest ones that can be read here; what is older stands in the history of the document. */
const DECIDED_MOST = SUGGESTION_LIMITS.pendingPerDocument
/** After marks leave the document, the records are read again this long after (the server marks outdated ones once it stored the change). */
export const VANISHED_REREADS_MS = [300, 3000, 8000] as const

export type Decision = 'accept' | 'reject'

export interface SuggestionsPanelViewProps {
  compactEmpty?: boolean
  /** `failed`: they could not be read, so nobody knows whether some wait. */
  status: 'loading' | 'ready' | 'failed'
  onReadAgain?: () => void
  isReadingAgain?: boolean
  now: number
  /** Pending suggestions, in document order. */
  pending: readonly Suggestion[]
  /** Decided and outdated ones, newest first. */
  decided: readonly Suggestion[]
  /** There are older ones: `onMoreDecided` shows more of them, and without it they are too many for this list. */
  hasMoreDecided?: boolean
  onMoreDecided?: (() => void) | undefined
  /** RVW-4: the decided one that a link led to. */
  asked?: string | null
  /** Ids whose marks are in the document now (the others cannot be shown there). */
  inDocument: ReadonlySet<string>
  filter: PanelFilter
  options: FilterOptions
  canDecide: boolean
  /** The person decides suggestions, but not on this approved document, which they may not reopen: the panel says so. */
  needsReopen?: boolean
  busy: boolean
  /** Ids a bulk accept skipped because someone typed in them after a program proposed them. */
  changed: ReadonlySet<string>
  /** A bulk decision waiting for its confirmation. */
  confirming: Decision | null
  /** The suggestions that it was asked for: one that comes while the question stands is not decided with them, because nobody has read it. */
  confirmingIds?: ReadonlySet<string>
  /** The document's file name when it is approved (SPC-07): accepting reopens its phase, so it asks first. */
  lockedFile?: string | null
  /** The suggestion of an approved document that is accepted once the person confirms the reopening. */
  reopening?: { id: string } | null
  onReopen?(target: { id: string } | null): void
  /** The sentence of the last failure (an i18n key), shown with Retry. */
  error: string | null
  /** What helps instead of Retry, for a failure that another try does not. */
  errorAction?: ReactNode
  /** What the last decision did (i18n keys and values). */
  outcome: ReadonlyArray<{ key: string; values: Record<string, unknown> }>
  onFilter(filter: PanelFilter): void
  /** SAG-06: the drift check whose suggestions alone are shown (the address's `?drift=<id>`), with its name when known. */
  drift?: { id: string; name: string | null } | null
  onClearDrift?(): void
  /** EDT-1: the Ask the agent chat whose suggestions alone are shown (the address's `?chat=<id>`). */
  chat?: { id: string } | null
  /** AGT-2.4: where a suggestion's chat is (`chatLinkOf`), or null when it has none the person may open. */
  chatHref?(record: Suggestion): string | null
  onClearChat?(): void
  /** DFT-6: the agent job whose suggestions alone are shown (the address's `?job=<id>`): the changes of one answer for several differences. */
  job?: { id: string } | null
  onClearJob?(): void
  /** SRC-16: the sources that wait with the document's suggestions, and the page's path for the links to their passages. */
  proposed?: readonly RequirementSource[]
  pathname?: string
  onShow(id: string): void
  /** SYNC-4: opens the comment thread a suggestion answers in the Comments tab. */
  onOpenThread?(threadId: string): void
  /** SYNC-4: false while `specs.suggestion_answers` is off: accepting then leaves the comment open, and the card says so. */
  answersOn?: boolean
  /** TIM-2: true where a model has a word in place of its name: the badge of the agent then names no model. */
  hidesModels?: boolean
  /** `why`: the reason that the person wrote, for whoever suggested it. */
  onDecide(id: string, decision: Decision, why?: string): void
  /** The person signed in: who may only suggest takes their own suggestion back (whoever decides rejects it instead). */
  me?: string | null
  onWithdraw?(id: string): void
  /** A bulk decision on what the panel shows (`shownIds`: the ids listed, which a drift check's decision names). */
  onBulk(decision: Decision, shownIds: readonly string[]): void
  onConfirm(decision: Decision | null, ids?: readonly string[]): void
  onRetry(): void
}

function Badge({ record, chatHref, hidesModels }: { record: Pick<Suggestion, 'source' | 'sourceRef'>; chatHref?: string | null; hidesModels?: boolean }) {
  const { t } = useTranslation()
  const named = sourceBadge(record, t)
  const badge = hidesModels && record.source === 'agent' ? { ...named, name: null } : named
  return (
    <span className="inline-flex min-w-0 max-w-full items-baseline gap-1" data-source-badge={badge.source}>
      <span className="shrink-0 rounded border border-border bg-foreground/[0.04] px-1 text-label-sm font-medium">{badge.label}</span>
      {badge.name !== null && <span className="min-w-0 truncate text-label-sm" dir="auto" data-source-name="">{badge.name}</span>}
      {chatHref && (
        <ShellLink href={chatHref} className="shrink-0 text-label-sm text-accent underline-offset-2 hover:underline" aria-label={t('specs.suggestions.panel.openChatLabel')} data-suggestion-chat="">
          {t('specs.suggestions.panel.openChat')}
        </ShellLink>
      )}
    </span>
  )
}

function Texts({ record }: { record: Suggestion }) {
  const { t } = useTranslation()
  const words = shortChange(shownText(record.beforeText, t, record.afterText), shownText(record.afterText, t, record.beforeText))
  return (
    <span className="flex min-w-0 flex-col gap-0.5 text-left text-label-sm">
      {record.beforeText !== '' && (
        <span className="min-w-0 break-words whitespace-pre-line">
          <span className="sr-only">{t('specs.suggestions.panel.before')} </span>
          <del className="text-foreground/70 line-through decoration-2" data-suggestion-before="">{words.before}</del>
        </span>
      )}
      {record.afterText !== '' && (
        <span className="min-w-0 break-words whitespace-pre-line">
          <span className="sr-only">{t('specs.suggestions.panel.after')} </span>
          <ins className="underline decoration-2 underline-offset-2" data-suggestion-after="">{words.after}</ins>
        </span>
      )}
      {record.beforeText === '' && record.afterText === '' && <span className="text-foreground/70">{t('specs.suggestions.panel.noText')}</span>}
    </span>
  )
}

/** RVW-5: the question of a review that it answers, the answer that somebody took, and what spoke for it. */
function Answered({ record: { sourceRef } }: { record: Pick<Suggestion, 'sourceRef'> }) {
  const { t } = useTranslation()
  const { answerTo: question, answer, because } = sourceRef
  if (!question) return null
  return (
    <p className="break-words text-label-sm text-foreground/80" data-suggestion-answer="">
      <span className="font-medium">{question}</span> {answer ? t(because ? 'specs.suggestions.panel.answerBecause' : 'specs.suggestions.panel.answer', { answer, because: because?.replace(/\.+\s*$/, '') }) : t('specs.suggestions.panel.answerOwn')}
    </p>
  )
}

function When({ at, ago }: { at: string; ago: string }) {
  return (
    <time dateTime={at} className="shrink-0 text-label-sm text-foreground/70">
      {ago}
    </time>
  )
}

/** The button of a pending suggestion that opens the field for the reason of a rejection; it gets the focus back. */
const whyButton = (id: string) => document.querySelector<HTMLElement>(`[data-suggestions-pending] [data-suggestion-id="${CSS.escape(id)}"] [data-suggestion-why]`)

/** The reason that was begun: a filter, another panel and the other marks of the page take its form away. */
const unsentWhy = (id: string) => `suggestion.not.${id}`

/** Rejects a suggestion with the reason: whoever suggested it is told that there is one, and reads it under Decided. */
function RejectWithReason({ record, author, busy, onReject, onClose }: { record: Pick<Suggestion, 'id'>; author: string; busy: boolean; onReject(why: string): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [why, setWhy] = useUnsentText(unsentWhy(record.id))
  // at the lower edge of the panel the field alone would be in view, and not its buttons
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    form.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const close = () => {
    setWhy('')
    onClose()
    focusSoon(() => whyButton(record.id))
  }
  return (
    <form
      ref={form}
      aria-label={t('specs.suggestions.panel.rejectWhyOne', { name: author })}
      className="flex min-w-0 flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy) onReject(why.trim())
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        // the panel around it stays
        event.preventDefault()
        event.stopPropagation()
        close()
      }}
      data-suggestion-rejecting=""
    >
      <label htmlFor={`${id}-why`} className="text-label-sm font-medium">{t('specs.suggestions.panel.whyNot')}</label>
      <textarea id={`${id}-why`} autoFocus rows={3} maxLength={SUGGESTION_LIMITS.noteChars} value={why} onChange={(event) => setWhy(event.target.value)} aria-describedby={`${id}-hint`} className={SPECS_AREA} disabled={busy} data-suggestion-why-field="" />
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.suggestions.panel.whyNotHint')}</p>
      <div className="flex flex-wrap gap-1.5">
        <SecondaryButton type="submit" className="h-7 px-2 text-label-sm" disabled={busy} data-suggestion-reject-why="">{t('specs.suggestions.panel.reject')}</SecondaryButton>
        <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy} onClick={close}>{t('specs.suggestions.panel.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

/** What the buttons of an entry do. */
type ItemActions = Pick<SuggestionsPanelViewProps, 'onShow' | 'onOpenThread' | 'onDecide' | 'onReopen' | 'onWithdraw'>

interface PendingItemProps extends Pick<SuggestionsPanelViewProps, 'proposed' | 'pathname' | 'answersOn' | 'hidesModels' | 'canDecide' | 'busy'> {
  record: Suggestion
  /** When it was made, in words. */
  ago: string
  shown: boolean
  changed: boolean
  chatHref: string | null
  /** Accepting asks first, because the document is approved. */
  asksToReopen: boolean
  mayOpenThread: boolean
  /** The person who reads suggested it. */
  isMine: boolean
  mayWithdraw: boolean
  /** Always the same object: an entry is not drawn anew because the page made its functions anew. */
  actions: Readonly<Required<ItemActions>>
}

/**
 * Drawn anew only when something that it shows changed. The marks of all of them move with each letter that somebody types above, and one
 * decision tells this list about ten times: with 40 waiting, Safari stood still for more than a second after each.
 */
const PendingItem = memo(function PendingItem({ record, ago, shown, changed, chatHref, actions, ...props }: PendingItemProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isSayingWhy, setIsSayingWhy] = useState(false)
  const author = authorOf(record, t)
  const { note, pageHref } = noteOf(record)
  return (
    <li className="flex flex-col gap-1.5 px-2 py-2" data-suggestion-id={record.id} data-suggestion-source={record.source} data-suggestion-kind={record.kind}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-label-sm">
        <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: suggestionColour(record.source === 'person' ? (record.authorUserId ?? '') : `${record.source}:${record.authorUserId ?? ''}`) }} />
        <span className="min-w-0 break-words font-medium" data-suggestion-author="">{author}</span>
        <Badge record={record} chatHref={chatHref} hidesModels={props.hidesModels} />
        <When at={record.createdAt} ago={ago} />
      </div>
      <button
        type="button"
        className="rounded-sm text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default"
        onClick={() => actions.onShow(record.id)}
        disabled={!shown}
        data-suggestion-show=""
      >
        {/* Before the text, not in its place: the button's name must hold the words that are seen on it */}
        <span className="sr-only">{shown ? t('specs.suggestions.panel.show', { name: author }) : t('specs.suggestions.panel.notInDocument')} </span>
        <Texts record={record} />
      </button>
      {record.truncated && <p className="text-label-sm text-foreground/70">{t('specs.suggestions.panel.truncated')}</p>}
      {note !== '' && (
        <p className="break-words text-label-sm text-foreground/80" data-suggestion-note="">
          <span className="sr-only">{t('specs.suggestions.panel.note')} </span>
          <span id={`${id}-note`}>{shortText(note)}</span>
          {pageHref && (
            <>
              {' '}
              <a href={pageHref} target="_blank" rel="noopener noreferrer nofollow" className="rounded-sm text-accent underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-describedby={`${id}-note`} data-suggestion-page="">
                {t('specs.publishing.edits.open')}
              </a>
            </>
          )}
        </p>
      )}
      {record.sourceRef.requirements?.some((r) => r.unsure) && <p className="text-label-sm text-foreground/80" data-suggestion-unsure="">{t('specs.suggestions.panel.unsureFeature')}</p>}
      <Answered record={record} />
      <SuggestionBasis basis={basisOf(record.id, props.proposed ?? [])} pathname={props.pathname ?? ''} />
      {record.answersThreadId && (
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-label-sm text-foreground/80" data-suggestion-answers={record.answersThreadId}>
          <span className="min-w-0 break-words">{t(props.answersOn === false ? 'specs.suggestions.panel.answersCommentOff' : 'specs.suggestions.panel.answersComment')}</span>
          {props.mayOpenThread && (
            <button
              type="button"
              className="shrink-0 rounded-sm text-accent underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent"
              aria-label={t('specs.suggestions.panel.openCommentLabel', { name: author })}
              onClick={() => actions.onOpenThread(record.answersThreadId!)}
              data-suggestion-open-comment=""
            >
              {t('specs.suggestions.panel.openComment')}
            </button>
          )}
        </p>
      )}
      {changed && (
        <p className="text-label-sm font-medium text-foreground" data-suggestion-changed="">
          {t('specs.suggestions.panel.changedAfterProposal')}
        </p>
      )}
      {props.canDecide && isSayingWhy && (
        <RejectWithReason record={record} author={author} busy={props.busy} onReject={(why) => actions.onDecide(record.id, 'reject', why || undefined)} onClose={() => setIsSayingWhy(false)} />
      )}
      {props.canDecide && !isSayingWhy && (
        <div className="flex flex-wrap items-center gap-1.5">
          <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} aria-label={t('specs.suggestions.panel.acceptOne', { name: author })} onClick={() => (props.asksToReopen ? actions.onReopen({ id: record.id }) : actions.onDecide(record.id, 'accept'))} data-suggestion-accept="">
            {t('specs.suggestions.panel.accept')}
          </SecondaryButton>
          <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} aria-label={t('specs.suggestions.panel.rejectOne', { name: author })} onClick={() => actions.onDecide(record.id, 'reject')} data-suggestion-reject="">
            {t('specs.suggestions.panel.reject')}
          </SecondaryButton>
          {/* nobody has to tell themselves why */}
          {!(record.source === 'person' && props.isMine) && (
            <button
              type="button"
              className="rounded-sm px-1 text-label-sm text-accent underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent disabled:text-foreground/65"
              disabled={props.busy}
              aria-label={t('specs.suggestions.panel.rejectWhyOne', { name: author })}
              onClick={() => setIsSayingWhy(true)}
              data-suggestion-why=""
            >
              {t('specs.suggestions.panel.rejectWhy')}
            </button>
          )}
        </div>
      )}
      {!props.canDecide && props.isMine && props.mayWithdraw && (
        <div className="flex">
          <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} aria-label={t('specs.suggestions.panel.withdrawOne', { text: shortText(shownText(record.afterText || record.beforeText, t)) })} onClick={() => actions.onWithdraw(record.id)} data-suggestion-withdraw="">
            {t('specs.suggestions.panel.withdraw')}
          </SecondaryButton>
        </div>
      )}
    </li>
  )
})

const decidedTime = (record: Suggestion) => record.decidedAt ?? record.updatedAt

const DecidedItem = memo(function DecidedItem({ record, ago, chatHref, isAsked = false, hidesModels }: { record: Suggestion; ago: string; chatHref: string | null; isAsked?: boolean; hidesModels?: boolean }) {
  const { t } = useTranslation()
  return (
    <li
      aria-current={isAsked || undefined}
      tabIndex={-1}
      className={`flex flex-col gap-1 px-2 py-2 outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset ${isAsked ? 'chosen-row bg-accent-tint' : ''}`}
      data-suggestion-id={record.id}
      data-suggestion-status={record.status}
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-label-sm">
        <span className="min-w-0 break-words font-medium">{authorOf(record, t)}</span>
        <Badge record={record} chatHref={chatHref} hidesModels={hidesModels} />
      </div>
      {/* what was accepted, not what was proposed, where somebody changed it before */}
      <Texts record={record.acceptedText === undefined ? record : { ...record, afterText: record.acceptedText }} />
      <Answered record={record} />
      <p className="flex flex-wrap items-baseline gap-x-1.5 text-label-sm text-foreground/80">
        <span data-suggestion-decision="">{decidedWords(record, t)}</span>
        <When at={decidedTime(record)} ago={ago} />
      </p>
      {record.decisionNote?.trim() && (
        <p className="break-words whitespace-pre-line text-label-sm" data-suggestion-decision-note="">
          <span className="font-medium">{t(record.status === 'rejected' ? 'specs.suggestions.panel.why' : 'specs.suggestions.panel.note')}</span> <span dir="auto">{record.decisionNote.trim()}</span>
        </p>
      )}
    </li>
  )
})

function Select({ id, label, value, onChange, children }: { id: string; label: string; value: string; onChange(value: string): void; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <label htmlFor={id} className="text-label-sm text-foreground/70">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="h-8 min-w-0 rounded-md border border-border bg-background px-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent">
        {children}
      </select>
    </div>
  )
}

export function SuggestionsPanelView(props: SuggestionsPanelViewProps) {
  const { t, i18n } = useTranslation()
  const latest = useRef(props)
  latest.current = props
  const actions = useMemo<Required<ItemActions>>(
    () => ({
      onShow: (id) => latest.current.onShow(id),
      onOpenThread: (threadId) => latest.current.onOpenThread?.(threadId),
      onDecide: (...decided) => latest.current.onDecide(...decided),
      onReopen: (target) => latest.current.onReopen?.(target),
      onWithdraw: (id) => latest.current.onWithdraw?.(id),
    }),
    [],
  )
  const ago = (at: string) => relativeTime(at, props.now, i18n.language || 'en') ?? ''
  const empty = props.status === 'ready' && props.pending.length === 0
  const compact = props.compactEmpty && empty && !props.error
  const drift = props.drift ?? null
  const chat = props.chat ?? null
  const job = props.job ?? null
  const shown = props.pending.filter((r) => matches(r, props.filter) && ofDriftCheck(r, drift?.id ?? null) && ofAgentChat(r, chat?.id ?? null) && ofAgentJob(r, job?.id ?? null))
  const askedFor = props.confirmingIds ? shown.filter((r) => props.confirmingIds!.has(r.id)) : shown
  // somebody else decided them all while the question stood
  const confirming = askedFor.length > 0 ? props.confirming : null
  const filtered = props.filter.author !== null || props.filter.source !== null || drift !== null || chat !== null || job !== null
  const driftName = drift ? (drift.name ?? t('specs.suggestions.panel.thisDriftCheck')) : null
  const linkName = driftName ?? (chat ? t('specs.suggestions.panel.thisChat') : job ? t('specs.suggestions.panel.thisJob') : null)
  const bulkText = (decision: Decision) =>
    linkName !== null ? t(decision === 'accept' ? 'specs.suggestions.panel.acceptAllFrom' : 'specs.suggestions.panel.rejectAllFrom', { name: linkName, count: shown.length }) : bulkLabel(props.filter, decision, shown.length, props.options, t)
  return (
    <section className="flex flex-col gap-2" aria-labelledby="spec-suggestions-heading" aria-busy={props.busy || props.status === 'loading'} data-suggestions-panel="">
      <h2 id="spec-suggestions-heading" tabIndex={-1} className={compact ? 'flex flex-col items-center gap-3 py-5 text-center text-label font-medium' : 'text-label-lg font-semibold'}>
        {compact && <MessageSquarePlus aria-hidden className="size-10 rounded-xl bg-accent-tint p-2.5 text-accent" />}
        {compact ? t('specs.suggestions.panel.empty') : props.status !== 'ready' && props.pending.length === 0 ? t('specs.suggestions.panel.title') : t('specs.suggestions.panel.pendingHeading', { count: props.pending.length })}
      </h2>
      <div className="sr-only" role="status" data-suggestions-outcome="">
        {props.outcome.map((o) => t(o.key, o.values)).join(' ')}
      </div>
      {props.outcome.length > 0 && (
        <p className="text-label-sm text-foreground/80" aria-hidden="true">
          {props.outcome.map((o) => t(o.key, o.values)).join(' ')}
        </p>
      )}
      {props.error !== null && (
        <div data-suggestions-error={props.error}>
          <Notice>
            <span className="flex flex-col items-start gap-1.5">
              <span>{t(props.error)}</span>
              {props.errorAction ?? (RETRYABLE_ERRORS.has(props.error) && (
                <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onRetry} disabled={props.busy} data-suggestions-retry="">
                  {t('specs.suggestions.panel.retry')}
                </SecondaryButton>
              ))}
            </span>
          </Notice>
        </div>
      )}
      {props.status === 'failed' && (
        <div data-suggestions-not-read="">
          <Notice>
            <span className="flex flex-col items-start gap-1.5">
              <span>{t('specs.suggestions.panel.notRead')}</span>
              <SecondaryButton className="h-7 px-2 text-label-sm" onClick={() => !props.isReadingAgain && props.onReadAgain?.()} aria-disabled={props.isReadingAgain || undefined} aria-busy={props.isReadingAgain || undefined} data-suggestions-read-again="">
                {t('specs.suggestions.panel.retry')}
              </SecondaryButton>
            </span>
          </Notice>
        </div>
      )}
      {props.status === 'loading' && <LoadingStatus>{t('specs.suggestions.panel.loading')}</LoadingStatus>}
      {empty && !compact && <p className="text-label-sm text-foreground/70">{t('specs.suggestions.panel.empty')}</p>}
      {drift !== null && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border px-2 py-1 text-label-sm" data-suggestions-drift={drift.id}>
          <span>{t('specs.suggestions.panel.driftShown', { name: driftName })}</span>
          {props.onClearDrift && (
            <SecondaryButton className="ml-auto h-7 px-2 text-label-sm" onClick={props.onClearDrift} data-suggestions-drift-clear="">
              {t('specs.suggestions.panel.showAll')}
            </SecondaryButton>
          )}
        </div>
      )}
      {chat !== null && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border px-2 py-1 text-label-sm" data-suggestions-chat={chat.id}>
          <span>{t('specs.suggestions.panel.chatShown')}</span>
          {props.onClearChat && (
            <SecondaryButton className="ml-auto h-7 px-2 text-label-sm" onClick={props.onClearChat} data-suggestions-chat-clear="">
              {t('specs.suggestions.panel.showAll')}
            </SecondaryButton>
          )}
        </div>
      )}
      {job !== null && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border px-2 py-1 text-label-sm" data-suggestions-job={job.id}>
          <span>{t('specs.suggestions.panel.jobShown')}</span>
          {props.onClearJob && (
            <SecondaryButton className="ml-auto h-7 px-2 text-label-sm" onClick={props.onClearJob} data-suggestions-job-clear="">
              {t('specs.suggestions.panel.showAll')}
            </SecondaryButton>
          )}
        </div>
      )}
      {props.pending.length > 0 && (
        <div className="flex gap-1.5" data-suggestions-filters="">
          <Select id="spec-suggestions-author" label={t('specs.suggestions.panel.author')} value={props.filter.author ?? ''} onChange={(v) => props.onFilter({ ...props.filter, author: v === '' ? null : v })}>
            <option value="">{t('specs.suggestions.panel.everyone')}</option>
            {props.options.authors.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
          <Select id="spec-suggestions-source" label={t('specs.suggestions.panel.source')} value={props.filter.source ?? ''} onChange={(v) => props.onFilter({ ...props.filter, source: v === '' ? null : (v as SuggestionSource) })}>
            <option value="">{t('specs.suggestions.panel.allSources')}</option>
            {props.options.sources.map((s) => (
              <option key={s} value={s}>
                {t(SOURCE_BADGE_KEYS[s])}
              </option>
            ))}
          </Select>
        </div>
      )}
      {props.needsReopen && props.lockedFile && shown.length > 0 && (
        <p className="text-label-sm text-foreground/70" data-suggestions-needs-reopen="">
          {t('specs.suggestions.panel.needsReopen', { file: props.lockedFile })}
        </p>
      )}
      {props.canDecide && shown.length > 0 && (
        <div className="flex flex-col gap-1.5" data-suggestions-bulk="">
          {confirming === null ? (
            <div className="flex flex-wrap gap-1.5">
              <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={() => props.onConfirm('accept', shown.map((r) => r.id))} data-suggestions-bulk-accept="">
                {bulkText('accept')}
              </SecondaryButton>
              <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={() => props.onConfirm('reject', shown.map((r) => r.id))} data-suggestions-bulk-reject="">
                {bulkText('reject')}
              </SecondaryButton>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 rounded-md border border-border p-2" role="group" aria-labelledby="spec-suggestions-confirm" data-suggestions-confirm={confirming}>
              <p id="spec-suggestions-confirm" className="text-label-sm">
                {t(confirming === 'accept' ? 'specs.suggestions.panel.confirmAccept' : 'specs.suggestions.panel.confirmReject', { count: askedFor.length })}
                {props.lockedFile && confirming === 'accept' && <> {t('specs.suggestions.panel.reopenOnAccept', { file: props.lockedFile })}</>}
              </p>
              <div className="flex gap-1.5">
                <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={() => props.onBulk(confirming, askedFor.map((r) => r.id))} data-suggestions-confirm-yes="">
                  {t(confirming === 'reject' ? 'specs.suggestions.panel.reject' : props.lockedFile ? 'specs.suggestions.panel.reopenAndAccept' : 'specs.suggestions.panel.accept')}
                </SecondaryButton>
                <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={() => props.onConfirm(null)} data-suggestions-confirm-no="">
                  {t('specs.suggestions.panel.cancel')}
                </SecondaryButton>
              </div>
            </div>
          )}
        </div>
      )}
      {props.lockedFile && props.reopening && (
        <div className="flex flex-col gap-1.5 rounded-md border border-border p-2" role="group" aria-labelledby="spec-suggestions-reopen" data-suggestions-reopen="accept">
          <p id="spec-suggestions-reopen" className="text-label-sm">
            {t('specs.suggestions.panel.reopenOnAccept', { file: props.lockedFile })}
          </p>
          <div className="flex gap-1.5">
            <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} autoFocus onClick={() => props.onDecide(props.reopening!.id, 'accept')} data-suggestions-reopen-yes="">
              {t('specs.suggestions.panel.reopenAndAccept')}
            </SecondaryButton>
            <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={() => props.onReopen?.(null)} data-suggestions-reopen-no="">
              {t('specs.suggestions.panel.cancel')}
            </SecondaryButton>
          </div>
        </div>
      )}
      {shown.length > 0 && (
        <ol className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.suggestions.panel.pendingList')} data-suggestions-pending="">
          {shown.map((r) => (
            <PendingItem
              key={r.id}
              record={r}
              ago={ago(r.createdAt)}
              shown={props.inDocument.has(r.id)}
              changed={props.changed.has(r.id)}
              chatHref={props.chatHref?.(r) ?? null}
              proposed={props.proposed}
              pathname={props.pathname}
              answersOn={props.answersOn}
              hidesModels={props.hidesModels}
              canDecide={props.canDecide}
              asksToReopen={Boolean(props.lockedFile && props.onReopen)}
              mayOpenThread={props.onOpenThread !== undefined}
              isMine={r.authorUserId !== null && r.authorUserId === props.me}
              mayWithdraw={props.onWithdraw !== undefined}
              busy={props.busy}
              actions={actions}
            />
          ))}
        </ol>
      )}
      {filtered && shown.length === 0 && props.pending.length > 0 && <p className="text-label-sm text-foreground/70">{t('specs.suggestions.panel.noneShown')}</p>}
      {props.decided.length > 0 && (
        <>
          <h3 id="spec-suggestions-decided" className="mt-2 text-label-sm font-semibold">
            {t('specs.suggestions.panel.decidedHeading')}
          </h3>
          <ol className="flex flex-col divide-y divide-border rounded-md border border-border" aria-labelledby="spec-suggestions-decided" data-suggestions-decided="">
            {props.decided.map((r) => (
              <DecidedItem key={r.id} record={r} ago={ago(decidedTime(r))} chatHref={props.chatHref?.(r) ?? null} isAsked={r.id === props.asked} hidesModels={props.hidesModels} />
            ))}
          </ol>
          {props.hasMoreDecided && (props.onMoreDecided
            ? <SecondaryButton className="self-start" onClick={props.onMoreDecided} data-suggestions-decided-more="">{t('specs.suggestions.panel.moreDecided')}</SecondaryButton>
            : <p className="text-label-sm text-foreground/70" data-suggestions-decided-newest="">{t('common.newestOnly', { max: formatNumber(props.decided.length) })}</p>)}
        </>
      )}
    </section>
  )
}

/** Shows a suggestion in the document: selects its text, moves the focus there and scrolls to it. */
export function showSuggestion(editor: Editor | null, id: string): boolean {
  if (!editor || editor.isDestroyed) return false
  const s = suggestionsIn(editor.state.doc, id).get(id)
  if (!s) return false
  uncoverText()
  choosingWords(editor, s).focus().scrollIntoView().run()
  showPlace(editor.view, s.from, slideThere())
  return true
}

export interface SuggestionsPanelDeps {
  client: Pick<PlatformClient, 'call'>
  records?: SuggestionRecords
  /** EDT-2: the filters shared with the review bar (the page's store of the document by default). */
  review?: ReviewStore
}

const decidedItem = (id: string) => document.querySelector<HTMLElement>(`[data-suggestions-decided] [data-suggestion-id="${CSS.escape(id)}"]`)

/** The review bar does not say of these that somebody else decided them. */
async function asMine<T>(ids: readonly string[], ask: () => Promise<T>, decidedOf: (answer: T) => readonly string[] = () => ids): Promise<T> {
  const settle = decidesHere(ids)
  try {
    const answer = await ask()
    settle(decidedOf(answer))
    return answer
  } catch (error) {
    settle([])
    throw error
  }
}

export function SuggestionsPanel({ ctx, deps }: { ctx: SpecDocumentContext; deps: SuggestionsPanelDeps }) {
  const { t } = useTranslation()
  const documentName = useDocumentNames()
  const { client } = deps
  const records = useMemo(() => deps.records ?? suggestionRecordsFor(client, ctx.orgId, ctx.documentId), [client, ctx.documentId, ctx.orgId, deps.records])
  // re-renders when the records change (the list is read below)
  useSyncExternalStore(records.subscribe, records.version, records.version)
  const marks = useMarksInDocument(ctx.editor)
  const positions = useMemo(() => new Map([...marks].map(([id, m]) => [id, m.from])), [marks])
  const isRead = useSyncExternalStore(records.subscribe, records.isRead, records.isRead)
  const isUnreadable = useSyncExternalStore(records.subscribe, records.isUnreadable, records.isUnreadable)
  const [loaded, setLoaded] = useState(false)
  const [decided, setDecided] = useState<Suggestion[]>([])
  const [decidedMost, setDecidedMost] = useState(DECIDED_SHOWN)
  const [hasMoreDecided, setHasMoreDecided] = useState(false)
  // EDT-2: shared with the review bar and the address
  const review = useReviewStore(ctx.documentId, deps.review)
  const filter: PanelFilter = useMemo(() => ({ author: review.filters.author, source: review.filters.source }), [review.filters.author, review.filters.source])
  const { remember } = useDecidedHere(ctx, review.filters, t)
  const latestRemember = useRef(remember)
  latestRemember.current = remember
  const driftId = review.filters.drift
  const chatId = review.filters.chat
  const jobId = review.filters.job
  // AGT-2.4: the Agent page of this document's project (ProjectFrame names it), for a suggestion's chat
  const { session } = useSession()
  const me = session?.user.id ?? null
  const { project } = useAgentDrawer()
  const askPage = project && project.projectId === ctx.projectId && !ctx.shared ? askPath(project.orgSlug, project.projectKey) : null
  const answersOn = useFlag('specs.suggestion_answers', ctx.guest ? null : ctx.orgId)
  const hidesModels = useSetFlag('specs.full_depth', ctx.guest ? null : ctx.orgId)
  const { proposed } = useSourcesSnapshot(sourcesStoreFor(client, ctx.orgId, ctx.documentId))
  const pathname = useShellPath()
  const documentWords = nameOfDocument(ctx)
  const right = useDecideRight(client, ctx)
  const [busy, setBusy] = useState(false)
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set())
  // a bulk decision waiting for its confirmation, under the filters it counted: a change of them (here, in the review
  // bar, or a chat's link followed while the document is open, EDT-1.2) drops it
  const filtersKey = filtersKeyOf(review.filters)
  const [asked, setAsked] = useState<{ decision: Decision; under: string; ids: ReadonlySet<string> } | null>(null)
  const confirming = asked !== null && asked.under === filtersKey ? asked.decision : null
  const setConfirming = useCallback((decision: Decision | null, ids: readonly string[] = []) => setAsked(decision === null ? null : { decision, under: filtersKey, ids: new Set(ids) }), [filtersKey])
  const [reopening, setReopening] = useState<{ id: string } | null>(null)
  const [error, setError] = useState<{ key: string; ids: readonly string[]; retry: () => void } | null>(null)
  const [outcome, setOutcome] = useState<ReadonlyArray<{ key: string; values: Record<string, unknown> }>>([])
  const [now, setNow] = useNow()
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const decidedOrder = useAnswerOrder()
  const loadDecided = useCallback(async () => {
    const counts = decidedOrder.ask()
    try {
      const [done, outdated] = await Promise.all([
        client.call('specs.suggestions.list', { params: { orgId: ctx.orgId, documentId: ctx.documentId }, query: { status: 'decided', limit: decidedMost, order: 'desc' } }),
        client.call('specs.suggestions.list', { params: { orgId: ctx.orgId, documentId: ctx.documentId }, query: { status: 'outdated', limit: decidedMost, order: 'desc' } }),
      ])
      if (!alive.current || !counts()) return
      const both = [...done.items, ...outdated.items].sort((a, b) => ((b.decidedAt ?? b.updatedAt) < (a.decidedAt ?? a.updatedAt) ? -1 : 1))
      setDecided((before) => keptWhereSame(both.slice(0, decidedMost), (id) => before.find((r) => r.id === id)))
      setHasMoreDecided(both.length > decidedMost || Boolean(done.nextCursor || outdated.nextCursor))
    } catch {
      // the Decided list is a convenience: the pending list and the document stay usable without it
    }
  }, [client, ctx.documentId, ctx.orgId, decidedMost, decidedOrder])
  // the button moves away under the entries that it brought: the first of them gets the focus
  const moreFrom = useRef<string | null>(null)
  useEffect(() => {
    const at = decided.findIndex((r) => r.id === moreFrom.current)
    const next = at < 0 ? undefined : decided[at + 1]
    if (!next) return
    moreFrom.current = null
    focusSoon(() => decidedItem(next.id))
  }, [decided])

  const reload = useCallback(async () => {
    await Promise.all([records.refresh(), loadDecided()])
    if (alive.current) {
      setLoaded(true)
      setNow(serverNow())
    }
  }, [loadDecided, records, setNow])

  useEffect(() => {
    void reload()
  }, [reload])

  // the button goes away with the sentence when the list has come: who pressed it goes on at the heading
  const [isReadingAgain, setReadingAgain] = useState(false)
  const readAgain = () => {
    setReadingAgain(true)
    void reload().then(() => {
      if (!alive.current) return
      setReadingAgain(false)
      if (records.isRead() && (isFocusLost() || document.activeElement?.matches('[data-suggestions-read-again]'))) focusSoon(() => document.getElementById('spec-suggestions-heading'))
    })
  }

  // RVW-4: a link names one that is decided, which can be older than those of the list
  const linked = useAskedSuggestion()
  const [found, setFound] = useState<Suggestion | null>(null)
  useEffect(() => {
    if (!loaded || !linked) return
    if (records.list().some((r) => r.id === linked)) return askForSuggestion(null)
    let isWanted = true
    const show = (record: Suggestion) => {
      if (!isWanted || record.documentId !== ctx.documentId || record.status === 'pending') return
      setFound(record)
      askForSuggestion(null)
      focusSoon(() => decidedItem(record.id))
    }
    const listed = decided.find((r) => r.id === linked)
    if (listed) show(listed)
    else void client.call('specs.suggestions.get', { params: { orgId: ctx.orgId, suggestionId: linked } }).then(show, () => undefined)
    return () => {
      isWanted = false
    }
  }, [linked, client, ctx.documentId, ctx.orgId, decided, loaded, records])
  // in view also while a page that was opened with the link still draws what stands above it, and where its heading has the focus
  const foundId = found?.id ?? null
  useLinkedInView(decidedItem, foundId)

  // marks that leave the document: someone decided them, or their text went (the server will call them outdated)
  // (the rereads outlive later changes of the document; they stop when the panel closes)
  const seen = useRef<ReadonlySet<string>>(new Set())
  const rereads = useRef<Array<ReturnType<typeof setTimeout>>>([])
  useEffect(() => {
    const before = seen.current
    seen.current = new Set(positions.keys())
    if (![...before].some((id) => !positions.has(id))) return
    for (const timer of rereads.current) clearTimeout(timer)
    rereads.current = VANISHED_REREADS_MS.map((ms) => setTimeout(() => void reload(), ms))
  }, [positions, reload])
  useEffect(
    () => () => {
      for (const timer of rereads.current) clearTimeout(timer)
    },
    [],
  )

  // at most 500 records: sorted on each render
  const pending = inDocumentOrder(records.list(), positions).map((r) => withMarks(r, marks.get(r.id)))
  const options = filterOptions(pending, t)
  // an author or source with nothing pending here any more shows every suggestion (the store keeps it for the bar)
  const shownFilter = keptFilter(filter, options)
  const inDocument = useMemo(() => new Set(positions.keys()), [positions])
  const driftRecord = driftId === null ? undefined : pending.find((r) => ofDriftCheck(r, driftId))
  const drift = driftId === null ? null : { id: driftId, name: driftRecord ? driftCheckName(driftRecord, t) : null }

  const run = useCallback(
    async (action: () => Promise<void>, ids: readonly string[], keyOf: (error: unknown) => string = decisionErrorKey) => {
      setBusy(true)
      setError(null)
      setOutcome([])
      const path = currentPath()
      try {
        await action()
      } catch (err) {
        if (alive.current) setError({ key: keyOf(err), ids, retry: () => void run(action, ids, keyOf) })
        // they went on before the answer was there
        else tellRefused({ orgId: ctx.orgId, name: documentWords, path }, err, (e) => ({ key: keyOf(e), retryable: RETRYABLE_ERRORS.has(keyOf(e)), silent: isHandledBySession(e) }), action)
      } finally {
        if (alive.current) setBusy(false)
        void reload()
      }
    },
    [ctx.orgId, documentWords, reload],
  )

  const decideOne = useCallback(
    (id: string, decision: Decision, why?: string) => {
      setReopening(null)
      void run(async () => {
        const at = Date.now()
        await asMine([id], () => decideSuggestion(client, { orgId: ctx.orgId, id, me, note: why }, decision))
        keepUnsent(unsentWhy(id), null)
        latestRemember.current(decision, [id], at)
        if (!alive.current) return
        setChanged((c) => (c.has(id) ? new Set([...c].filter((x) => x !== id)) : c))
        setOutcome([{ key: decision === 'accept' ? 'specs.suggestions.panel.acceptedCount' : 'specs.suggestions.panel.rejectedCount', values: { count: 1 } }])
      }, [id])
    },
    [client, ctx.orgId, me, run],
  )

  const withdraw = useCallback(
    (id: string) => {
      void run(async () => {
        await asMine([id], () => client.call('specs.suggestions.withdraw', { params: { orgId: ctx.orgId, suggestionId: id } }))
        if (alive.current) setOutcome([{ key: 'specs.suggestions.panel.withdrew', values: {} }])
      }, [id], suggestionErrorKey)
    },
    [client, ctx.orgId, run],
  )

  const decideAll = useCallback(
    (decision: Decision, shownIds: readonly string[]) => {
      setConfirming(null)
      // only what the question was about: one that came meanwhile has been read by nobody
      const body = idsBulkBody(shownIds, decision)
      void run(async () => {
        const at = Date.now()
        const decidedIn = (answer: DecideSuggestionsResult) => answer.decided.map((d) => d.id)
        const result = await asMine(records.list().map((r) => r.id), () => client.call('specs.suggestions.decide', { params: { orgId: ctx.orgId, documentId: ctx.documentId }, body }), decidedIn)
        latestRemember.current(decision, decidedIn(result), at)
        if (!alive.current) return
        const skipped = changedIds(result)
        setChanged((c) => new Set([...[...c].filter((id) => !result.decided.some((d) => d.id === id)), ...skipped]))
        setOutcome(bulkOutcome(result, decision))
      }, shownIds)
    },
    [client, ctx.documentId, ctx.orgId, records, run, setConfirming],
  )

  return (
    <SuggestionsPanelView
      compactEmpty={ctx.kind === 'knowledge'}
      status={!isRead && isUnreadable ? 'failed' : loaded && isRead ? 'ready' : 'loading'}
      onReadAgain={readAgain}
      isReadingAgain={isReadingAgain}
      now={now}
      pending={pending}
      decided={found && !decided.some((r) => r.id === found.id) ? [found, ...decided] : decided}
      hasMoreDecided={hasMoreDecided}
      onMoreDecided={
        decidedMost < DECIDED_MOST
          ? () => {
              moreFrom.current = decided.at(-1)?.id ?? null
              setDecidedMost((most) => Math.min(most + DECIDED_MORE, DECIDED_MOST))
            }
          : undefined
      }
      asked={foundId}
      inDocument={inDocument}
      filter={shownFilter}
      options={options}
      canDecide={right === 'yes'}
      needsReopen={right === 'needs_reopen'}
      busy={busy}
      changed={changed}
      confirming={confirming}
      confirmingIds={asked?.ids}
      lockedFile={lockedFileOf(ctx, documentName)}
      reopening={reopening}
      onReopen={setReopening}
      error={error?.key ?? null}
      errorAction={error && asksForRequest(error.key) ? <WriteRequestLink errorKey={error.key} suggestionIds={error.ids} documentId={ctx.documentId} /> : undefined}
      outcome={outcome}
      onFilter={(f) => {
        review.store.set({ author: f.author, source: f.source }, f.author === null ? null : (options.authors.find((a) => a.id === f.author)?.name ?? null))
        setConfirming(null)
      }}
      drift={drift}
      onClearDrift={() => {
        // the address no longer names the drift check (the store writes it), so a reload shows everything too
        review.store.set({ drift: null })
        setConfirming(null)
      }}
      chat={chatId === null ? null : { id: chatId }}
      chatHref={(record) => chatLinkOf(record, me, askPage)}
      onClearChat={() => {
        review.store.set({ chat: null })
        setConfirming(null)
      }}
      job={jobId === null ? null : { id: jobId }}
      onClearJob={() => {
        review.store.set({ job: null })
        setConfirming(null)
      }}
      onShow={(id) => void showSuggestion(ctx.editor, id)}
      onOpenThread={(threadId) => openThread(commentStoreFor(client, ctx.orgId, ctx.documentId), threadId)}
      answersOn={answersOn}
      hidesModels={hidesModels}
      proposed={proposed}
      pathname={pathname}
      onDecide={decideOne}
      me={me}
      onWithdraw={ctx.allowed.includes('document.suggest') ? withdraw : undefined}
      onBulk={decideAll}
      onConfirm={setConfirming}
      onRetry={() => error?.retry()}
    />
  )
}
