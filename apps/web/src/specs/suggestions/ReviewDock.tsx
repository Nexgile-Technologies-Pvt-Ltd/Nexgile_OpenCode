/**
 * LIV-5: the one bar with which a person goes through what waits for them, over the documents of an answer (docs/specs/suggestions.md).
 * It lies at the lower edge of the text, in the frame of a document and in one that is shared alone.
 *
 * - "**1** of 4 changes" counts what stands in the text, in its order, under the filters of the Suggestions panel and the address (a
 *   chat, a drift check, one answer for several differences). What is decided leaves the number when it leaves the text, so bar, text and the agent's box are never apart.
 * - The change that is shown is decided where it stands (`ChangeCard.tsx`). After a decision the same button of the next one has the
 *   focus, and after the last one **Next**, so nine changes in three documents take eleven presses.
 * - **Reject all** and **Accept all** are for the open document. For every document of a chat they are in the menu and ask once.
 * - **Undo** brings back the last decision of the session, also of many changes, also in another document (`undo-stack.ts`).
 * - What went without the person is said: the agent took a change back, somebody else decided.
 * - Keys: Alt+] and Alt+[ go from change to change from anywhere on the page, Alt+Enter and Alt+Backspace decide while the focus is in
 *   the bar, at the change, or in the text of the change; Alt+\ goes to the bar and back to the change. ⌥ on a Mac, where these types
 *   characters: in a field that is typed in they stay typing there. Ctrl+Z (⌘Z) is Undo in the bar and at the change; in the text it is
 *   Undo while a decision is the last thing that the person did there, and else the editor's (`undo-key.ts`); so is Undo of the browser's
 *   menu and of a phone (`browser-undo.ts`).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { ArrowRight, Check, ChevronDown, ChevronUp, CircleCheck, Undo2, X } from 'lucide-react'
import type { PendingSuggestionsDocuments, PlatformClient, Suggestion } from '@nexgile/platform-client'
import { suggestionsIn } from '@nexgile/spec-editor'
import { isFocusLost, standInFor } from '@nexgile/ui/focus-soon'
import { isMac } from '@/lib/platform'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { navigateShell, useShellPath, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import type { ChatPlace } from '../agent/chat/answer'
import { outcomeWords } from '../agent/chat/changes'
import { useChatChanges } from '../agent/chat/changes-live'
import { GoesOn } from '../agent/chat/TodoCard'
import { useApproveInBar } from '../approvals/left-to-approve'
import { requestApprove, useSpecApprovals } from '../approvals/store'
import { WriteRequestLink } from '../change-requests/WriteRequestLink'
import { allOf, countKinds, inOrder, isOpenFinding } from '../comments/kinds'
import { useDocumentComments, useFindings } from '../comments/useFindings'
import { useGoThrough } from '../comments/walk/useGoThrough'
import { useOnlyReadWords } from '../components/only-read'
import { MoreMenu, type PageBarGroup } from '../components/PageBar'
import { useProjectEventsOf } from '../design-docs/links-store'
import { historyAsked } from '../editor/browser-undo'
import { choosingWords, isChosenByPage } from '../editor/chosen-words'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import { useAnswerOrder } from '../hooks/answer-order'
import { backToOldSystemPath, differencesPath, keepOldSystem, projectOfPath, suggestionOf } from '../paths'
import { mayReadSources } from '../sources/rights'
import { sourcesStoreFor, useSourcesSnapshot } from '../sources/store'
import { installChangeCard, type ChangeCardView } from './change-card'
import { ChangeCard, sourcesOfChange } from './ChangeCard'
import { bringIntoView } from './change-view'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { decideSuggestion, lockedFileOf, useDecideRight } from './decide'
import { decidesHere, isMine, isTakenBackHere, useDecidedHere, waitsAgain } from './decided-here'
import { ASKED_ONE_BY_ONE, BAR_ARIA_KEY, barKeyLabel, changeAfter, changedDocumentName, describeChange, isBarKey, wentWords } from './dock-model'
import { decisionErrorKey, RETRYABLE_ERRORS } from './errors'
import { useEverywhere } from './everywhere'
import { useRunDecision } from './RunDecision'
import { marksStoreOf, useMarksInDocument, withMarks } from './marks-in-document'
import { suggestionMarksKey } from './marks-view'
import { clearOpenChanges, goThrough, openChangeOf, setOpenChanges, useGoingTo, wentThrough } from './open-review'
import { bulkOutcome, idsBulkBody, inDocumentOrder } from './panel-model'
import { isBehind, suggestionRecordsFor, type SuggestionRecords } from './records'
import { countedAsOne, currentIndex, filtersKeyOf, isFiltered, NO_REVIEW_FILTERS, nextDocumentHref, passes, pendingDocumentsQuery, REVIEW_ARIA_KEYS, reviewKeyLabel, reviewKeyOf, reviewList, stepIndex, type ReviewCurrent, type ReviewKey } from './review-model'
import { useReviewStore, type ReviewStore } from './review-state'
import { undoDecision, undoWords } from './undo-decision'
import { isUndoKey, lastStepAt, timeSteps, undoAriaKey, undoKeyLabel } from './undo-key'
import { decidedCounts, useDecided, type DecidedEntry, type Decision, type UndoStack } from './undo-stack'
import './review-dock.css'

/** What is on its way to the server. */
export type DockBusy = Decision | 'acceptAll' | 'rejectAll' | 'undo' | null

export interface DockNote {
  words: string[]
  /** Where what the note speaks of is, when that is another document. */
  link?: { href: string; documentId: string; words: string } | undefined
}

export interface ReviewDockViewProps {
  /** The change that is shown (-1: none). */
  index: number
  total: number
  /** Changes that wait here and that the filters leave out. */
  hidden: number
  /** The text and its changes are not read yet. */
  isReading: boolean
  /** They could not be read: said instead of `isReading`, with a way to try again. */
  notRead?: { isTrying: boolean; onTryAgain: () => void } | null
  canDecide: boolean
  /** Why this person sees no buttons. */
  whoDecides: string | null
  busy: DockBusy
  nextBusy: boolean
  /** Which of the documents this is; null when it is the only one, or not known. */
  place: { position: number; documents: number } | null
  /** The next document with changes; null: none is known. */
  next: { name: string } | null
  /** Where the person came from, once nothing is left anywhere: its name. */
  back: string | null
  /** What the person accepted and rejected, said once nothing is left. */
  decided: Record<Decision, number>
  /** What **Undo** brings back, in words; null when there is nothing. */
  undo: string | null
  /** The server has not said yet what the last decision did. */
  undoWaits?: boolean
  /** The file that the person may approve now, once nothing is left in it. */
  approveFile: string | null
  /** Flags that are open in the document: they come before the approval. */
  flags?: number
  /** The questions about the flags stand beside the text already. */
  isAskedAboutFlags?: boolean
  onFlags?(): void
  note: DockNote | null
  problem: string | null
  problemAction?: ReactNode
  canRetry: boolean
  announcement: string
  menu: readonly PageBarGroup[]
  mac: boolean
  onStep(delta: 1 | -1): void
  onDecideAll(decision: Decision): void
  onNext(): void
  onBack(): void
  onUndo(): void
  onApprove(): void
  onShowAll(): void
  onRetry(): void
  onCloseNote(): void
  onFollowNote(link: { href: string; documentId: string }): void
  /** Takes the bar away once all is decided. */
  onClose(): void
}

function DockButton({ label, hint, ariaKeys, off = false, busy = false, look, onClick, children, data }: {
  /** Of a button that shows only a picture. */
  label?: string
  hint?: string | undefined
  ariaKeys?: string
  off?: boolean
  busy?: boolean
  look?: 'main' | 'next' | 'icon'
  onClick(): void
  children: ReactNode
  data: Readonly<Record<`data-${string}`, string>>
}) {
  // It stays where the keyboard is when it turns off: `disabled` would drop the focus
  return (
    <button type="button" className="review-dock-button" data-look={look} aria-label={label} title={hint ?? label} aria-keyshortcuts={ariaKeys} aria-disabled={off || busy || undefined} aria-busy={busy || undefined} onClick={() => !off && !busy && onClick()} {...data}>
      {busy && <GoesOn />}
      {children}
    </button>
  )
}

/** "**1** of 4 changes": the number of the one that is shown stands out. */
function Counter({ index, total }: { index: number; total: number }) {
  const { t } = useTranslation()
  const [before, after] = t('specs.suggestions.dock.counter', { index: '\u0000', count: total }).split('\u0000')
  return (
    <span className="review-dock-counter" data-dock-counter={`${index + 1}/${total}`}>
      {before}<strong>{index + 1}</strong>{after}
    </span>
  )
}

export function ReviewDockView(props: ReviewDockViewProps) {
  const { t } = useTranslation()
  const { total, mac, busy } = props
  const hint = (key: ReviewKey, action: string) => t('specs.suggestions.review.withShortcut', { action, shortcut: reviewKeyLabel(key, mac) })
  const undoHint = props.undo === null ? undefined : t('specs.suggestions.review.withShortcut', { action: props.undo, shortcut: undoKeyLabel(mac) })
  const isEmpty = total === 0
  const isDone = isEmpty && !props.isReading
  const notRead = props.isReading && isEmpty ? (props.notRead ?? null) : null
  const { accept: accepted, reject: rejected } = props.decided
  // the bar is about what is left here: with another document next, or other changes, the flags wait for their turn
  const flags = isDone && props.hidden === 0 && props.next === null ? (props.flags ?? 0) : 0
  const decidedWords = [accepted > 0 && t('specs.suggestions.dock.accepted', { count: accepted }), rejected > 0 && t('specs.suggestions.dock.rejected', { count: rejected }), flags > 0 && t('specs.suggestions.dock.flags', { count: flags })].filter(Boolean).join(', ')
  const isWaiting = busy !== null
  const place = props.place !== null && props.place.documents > 1 ? props.place : null
  return (
    <section aria-label={t('specs.suggestions.dock.label', { keys: barKeyLabel(mac) })} aria-keyshortcuts={BAR_ARIA_KEY} aria-busy={isWaiting || props.nextBusy || (notRead === null ? props.isReading : notRead.isTrying)} tabIndex={-1} className="review-dock dark" data-review-dock="" data-at-once="" data-dock-done={isDone || undefined}>
      {props.note !== null && props.note.words.length > 0 && (
        <div className="review-dock-line" data-dock-note="">
          <span>{props.note.words.join(' ')}</span>
          {props.note.link && (
            <a className="review-dock-link" href={props.note.link.href} onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
              event.preventDefault()
              props.onFollowNote(props.note!.link!)
            }}>{props.note.link.words}</a>
          )}
          <DockButton look="icon" label={t('specs.suggestions.dock.closeNote')} onClick={props.onCloseNote} data={{ 'data-dock-close-note': '' }}><X aria-hidden="true" /></DockButton>
        </div>
      )}
      {props.problem !== null && (
        <div role="alert" className="review-dock-line" data-tone="bad" data-dock-problem={props.problem}>
          <span>{t(props.problem)}</span>
          {props.problemAction}
          {props.canRetry && <DockButton off={isWaiting || props.nextBusy} onClick={props.onRetry} data={{ 'data-dock-retry': '' }}>{t('specs.suggestions.panel.retry')}</DockButton>}
        </div>
      )}
      <div className="review-dock-row">
        {notRead !== null && (
          <div role="alert" className="review-dock-all" data-dock-not-read="">
            <span className="review-dock-words">{t('specs.suggestions.dock.notRead')}</span>
            <DockButton busy={notRead.isTrying} onClick={notRead.onTryAgain} data={{ 'data-dock-read-again': '' }}>{t('specs.suggestions.panel.retry')}</DockButton>
          </div>
        )}
        {props.isReading && isEmpty && notRead === null && <span role="status" className="review-dock-words" data-dock-reading=""><GoesOn />{t('specs.suggestions.dock.reading')}</span>}
        {!isEmpty && (
          <div className="review-dock-steps">
            <DockButton look="icon" label={t('specs.suggestions.dock.previous')} hint={hint('previous', t('specs.suggestions.dock.previous'))} ariaKeys={REVIEW_ARIA_KEYS.previous} off={props.index <= 0} onClick={() => props.onStep(-1)} data={{ 'data-dock-previous': '' }}><ChevronUp aria-hidden="true" /></DockButton>
            <Counter index={props.index} total={total} />
            <DockButton look="icon" label={t('specs.suggestions.dock.next')} hint={hint('next', t('specs.suggestions.dock.next'))} ariaKeys={REVIEW_ARIA_KEYS.next} off={props.index >= total - 1} onClick={() => props.onStep(1)} data={{ 'data-dock-next': '' }}><ChevronDown aria-hidden="true" /></DockButton>
          </div>
        )}
        {!isEmpty && props.canDecide && (
          <div className="review-dock-all">
            <DockButton busy={busy === 'rejectAll'} off={isWaiting} hint={t('specs.suggestions.dock.rejectAllHint', { count: total })} onClick={() => props.onDecideAll('reject')} data={{ 'data-dock-reject-all': '' }}>{t('specs.suggestions.dock.rejectAll')}</DockButton>
            <DockButton look="main" busy={busy === 'acceptAll'} off={isWaiting} hint={t('specs.suggestions.dock.acceptAllHint', { count: total })} onClick={() => props.onDecideAll('accept')} data={{ 'data-dock-accept-all': '' }}>{t('specs.suggestions.dock.acceptAll')}</DockButton>
            {props.undo !== null && <DockButton look="icon" label={props.undo} hint={undoHint} ariaKeys={undoAriaKey(mac)} busy={busy === 'undo'} off={isWaiting || props.undoWaits === true} onClick={props.onUndo} data={{ 'data-dock-undo': '' }}>{busy !== 'undo' && <Undo2 aria-hidden="true" />}</DockButton>}
          </div>
        )}
        {!isEmpty && props.whoDecides !== null && <span className="review-dock-words" data-dock-who-decides="">{props.whoDecides}</span>}
        {isDone && (
          <div className="review-dock-all">
            <span className="review-dock-words" data-dock-all-decided="">
              <CircleCheck aria-hidden="true" />
              <span>
                <strong>{props.hidden > 0 ? t('specs.suggestions.dock.noneOfThese') : props.next !== null ? t('specs.suggestions.dock.allDecidedHere') : t('specs.suggestions.dock.allDecided')}</strong>
                {decidedWords !== '' && <span data-dock-decided={`${accepted}/${rejected}`}> {decidedWords}</span>}
              </span>
            </span>
            {props.hidden > 0 && <DockButton onClick={props.onShowAll} data={{ 'data-dock-show-all': '' }}>{t('specs.suggestions.dock.showOthers', { count: props.hidden })}</DockButton>}
            {props.undo !== null && <DockButton hint={undoHint} ariaKeys={undoAriaKey(mac)} busy={busy === 'undo'} off={isWaiting || props.undoWaits === true} onClick={props.onUndo} data={{ 'data-dock-undo': '' }}>{t('specs.suggestions.dock.undo')}</DockButton>}
            {flags > 0 && !props.isAskedAboutFlags && <DockButton look="main" onClick={() => props.onFlags?.()} data={{ 'data-dock-flags': String(flags) }}>{t('specs.alerts.goThrough', { count: flags })}</DockButton>}
            {flags === 0 && props.approveFile !== null && <DockButton look="main" onClick={props.onApprove} data={{ 'data-dock-approve': '' }}>{t('specs.approvals.actions.approveFile', { file: props.approveFile })}</DockButton>}
          </div>
        )}
        <div className="review-dock-end">
          {(place !== null || props.next !== null) && (
            <div className={`review-dock-documents${props.next === null ? '' : ' review-dock-goes-on'}`}>
              {place !== null && <span className="review-dock-place" data-dock-place={`${place.position}/${place.documents}`}>{t('specs.suggestions.dock.place', place)}</span>}
              {props.next !== null && (
                <DockButton look="next" busy={props.nextBusy} hint={t('specs.suggestions.dock.nextDocumentHint', { name: props.next.name })} onClick={props.onNext} data={{ 'data-dock-next-document': '' }}>
                  <span>{t('specs.suggestions.dock.nextDocument', { name: props.next.name })}</span>
                  <ArrowRight aria-hidden="true" />
                </DockButton>
              )}
            </div>
          )}
          {isDone && props.next === null && props.back !== null && (
            <DockButton look="next" onClick={props.onBack} data={{ 'data-dock-back': '' }}>
              <span>{t('specs.suggestions.dock.back', { name: props.back })}</span>
              <ArrowRight aria-hidden="true" />
            </DockButton>
          )}
          {props.menu.some((group) => group.entries.some(Boolean)) && <MoreMenu menu={props.menu} className="review-dock-button" label={t('specs.suggestions.dock.more')} data={{ 'data-look': 'icon', 'data-dock-menu': '' }} />}
          {isDone && <DockButton look="icon" label={t('specs.suggestions.dock.close')} onClick={props.onClose} data={{ 'data-dock-close': '' }}><X aria-hidden="true" /></DockButton>}
        </div>
      </div>
      <div className="sr-only" role="status" data-dock-announcement="">{props.announcement}</div>
    </section>
  )
}

// ── the bar at work ──────────────────────────────────────────────────────────

export interface ReviewDockDeps {
  client: Pick<PlatformClient, 'call'>
  records?: SuggestionRecords
  review?: ReviewStore
  navigate?: (href: string) => void
  mac?: boolean
  undo?: UndoStack
}

/** Where the person decided: the focus goes on from there. */
type From = 'bar' | 'card' | 'text'

/** A decision on its way: it is through once its changes have left the text. */
interface Settling {
  /** The changes in the order they had when the person decided. */
  order: readonly string[]
  /** Those that the server decided; null while it has not answered. */
  gone: readonly string[] | null
  /** The only one that was asked for: when it leaves the text, the person can go on, before the server has answered too. */
  one: string | null
  decision: Decision
  from: From
  said: string
}

/** Accepting in an approved document takes the approval back: asked first. */
type Asking = { kind: 'one'; id: string; from: From } | { kind: 'all' }

/** After this time a decided change counts as gone although its marks are still there (the text's own connection is broken). */
const MARKS_GO_MS = 2000
/** What a person loses when the focus goes from there: an open menu closes, and what they type goes nowhere. */
const IN_USE = 'input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], dialog'
/** Something else than a suggestion event that changes which documents wait, or who may decide. */
const WAY_EVENTS: ReadonlySet<string> = new Set(['suggestion.changed', 'approval.changed', 'spec.changed'])
/**
 * How long until the server is asked, and asked again, why a change went: a decision is known a moment after it went from the text, one
 * whose text somebody deleted only once the document is stored.
 */
const WENT_MS = [150, 1200, 3000, 5000] as const
const NO_IDS: ReadonlySet<string> = new Set()
/** So long a press is not taken for a change that came under the person's hand because the one before it went. */
const JUMPED_MS = 600

/** Whether the person has scrolled, pressed or typed something in the text since it is open. */
function useIsReading(editor: Editor | null): boolean {
  const [readIn, setReadIn] = useState<Editor | null>(null)
  const isReading = editor !== null && readIn === editor
  useEffect(() => {
    if (!editor || editor.isDestroyed || isReading) return
    const text = editor.view.dom.closest('[data-frame-part="text"]') ?? editor.view.dom
    const begins = () => setReadIn(editor)
    const events = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const
    for (const event of events) text.addEventListener(event, begins, { passive: true })
    return () => events.forEach((event) => text.removeEventListener(event, begins))
  }, [editor, isReading])
  return isReading
}

/** So long after a press a second one makes it a double click. */
const SECOND_PRESS_MS = 350

/**
 * The caret goes into a change, or it is pressed: that one is shown. Its card moves the lines below it, so nothing may move while a
 * button of the mouse is held, nor until a double click had its time: the second press has to meet the word that the first one met.
 */
function useChosenInText(editor: Editor | null, choose: (ids: readonly { id: string; from: number }[]) => void): void {
  const latest = useRef(choose)
  latest.current = choose
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const dom = editor.view.dom
    /** From the press until no second one comes any more. */
    let isPressed = false
    let isHeld = false
    /** What the press leads to, once it is over. */
    let due: (() => void) | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    /** `isByPage`: the page chose the words (a link to a change, the list beside the text). The focus comes later, or never to a text that is not open for typing yet. */
    const read = (isByPage = false) => {
      due = null
      if (editor.isDestroyed || !(isByPage || editor.view.hasFocus())) return
      // most texts have none: with every key all of the text would be read for nothing
      if (suggestionMarksKey.getState(editor.state)?.ids.size === 0) return latest.current([])
      const { from, to } = editor.state.selection
      // the end of one new paragraph is the beginning of the next: of two that meet there it is the one whose words are chosen
      const chosen = (m: { from: number; to: number }) => Math.min(to, m.to) - Math.max(from, m.from)
      const here = [...marksStoreOf(editor).get()].filter(([, m]) => from >= m.from && from <= m.to)
      latest.current(here.sort(([, a], [, b]) => chosen(b) - chosen(a)).map(([id, m]) => ({ id, from: m.from })))
    }
    const onSelection = ({ transaction }: { transaction: Transaction }) => {
      if (isChosenByPage(transaction)) read(true)
      else if (isPressed) due = read
      else read()
    }
    const onDown = () => {
      isPressed = isHeld = true
      clearTimeout(timer)
    }
    const release = () => {
      isHeld = false
      timer = setTimeout(() => {
        isPressed = false
        due?.()
      }, SECOND_PRESS_MS)
    }
    const onUp = (event: PointerEvent) => {
      if (!isHeld) return
      release()
      // a text that cannot be typed in has no caret
      if (editor.isDestroyed || editor.isEditable || !(event.target instanceof Element) || event.target.closest('.spec-change-card')) return
      const pressed = event.target.closest<HTMLElement>('[data-suggestion-ids], [data-suggestion-id]')
      const ids = pressed ? (pressed.dataset.suggestionIds ?? pressed.dataset.suggestionId ?? '').split(' ') : []
      due = () => {
        due = null
        if (editor.isDestroyed) return
        const all = ids.length > 0 ? suggestionsIn(editor.state.doc) : new Map()
        latest.current(ids.flatMap((id) => (all.has(id) ? [{ id, from: all.get(id)!.from }] : [])))
      }
    }
    const onLeave = () => {
      if (isHeld) release()
    }
    editor.on('selectionUpdate', onSelection)
    // words that were chosen before this bar was there
    if (!editor.state.selection.empty) read(true)
    dom.addEventListener('pointerdown', onDown)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onLeave, true)
    return () => {
      clearTimeout(timer)
      editor.off('selectionUpdate', onSelection)
      dom.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onLeave, true)
    }
  }, [editor])
}

const isTypedIn = (target: Element) => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable)

export function ReviewDock({ ctx, deps }: { ctx: SpecDocumentContext; deps: ReviewDockDeps }) {
  const { t, i18n } = useTranslation()
  const { client } = deps
  const { editor, documentId, orgId, projectId } = ctx
  const onlyRead = useOnlyReadWords()
  const mac = deps.mac ?? isMac
  const navigate = deps.navigate ?? navigateShell
  const me = useSession().session?.user.id ?? null

  // a flag is a question about the text: whoever approves it answers that first
  const comments = useDocumentComments(ctx)
  const { threads, all: flags, positions: places } = useFindings(comments)
  const { isWalking, go } = useGoThrough(ctx, comments)

  // ── what waits in the text ─────────────────────────────────────────────────
  const records = useMemo(() => deps.records ?? suggestionRecordsFor(client, orgId, documentId), [client, documentId, orgId, deps.records])
  useSyncExternalStore(records.subscribe, records.version, records.version)
  const isRead = useSyncExternalStore(records.subscribe, records.isRead, records.isRead)
  const isUnreadable = useSyncExternalStore(records.subscribe, records.isUnreadable, records.isUnreadable)
  const [isTrying, setTrying] = useState(false)
  const { filters, store: filterStore } = useReviewStore(documentId, deps.review)
  const { stack, remember } = useDecidedHere(ctx, filters, t, deps.undo)
  const decidedHere = useDecided(stack)
  const marks = useMarksInDocument(editor)
  const positions = useMemo(() => new Map([...marks].map(([id, m]) => [id, m.from])), [marks])
  const [stuck, setStuck] = useState<ReadonlySet<string>>(NO_IDS)
  const inDocument = useMemo(() => new Set(marks.keys()), [marks])
  // marks that are back, or not gone yet, are counted before and after the list of the server says so
  const known = [...records.list(), ...[...marks.keys()].flatMap((id) => (records.get(id) ? [] : (records.was(id) ?? [])))]
  const waiting = reviewList(inDocumentOrder(known, positions).map((r) => withMarks(r, marks.get(r.id))), NO_REVIEW_FILTERS, inDocument, stuck)
  const list = waiting.filter((r) => passes(r, filters))
  const [current, setCurrent] = useState<ReviewCurrent | null>(null)
  const index = currentIndex(list, current, positions)
  const shown: Suggestion | null = index >= 0 ? (list[index] ?? null) : null
  const shownId = shown?.id ?? null
  const filtersKey = filtersKeyOf(filters)

  // the text comes over its own connection: before its marks are there, "nothing waits" would be wrong
  const hasMarks = useRef(false)
  hasMarks.current ||= marks.size > 0
  // and a change can stand in the text before the list has it
  const isCounted = editor !== null && isRead && (hasMarks.current || records.list().length === 0) && !(waiting.length === 0 && isBehind(marks.keys(), records))
  // Who has begun to read keeps the change that is shown when somebody adds one above it, also when they have not gone to one yet.
  // Before that the bar begins with the first, in whichever order the agent writes them.
  const isReading = useIsReading(editor)
  if (isReading && current === null && isCounted && shown && positions.has(shown.id)) setCurrent({ id: shown.id, from: positions.get(shown.id)! })
  const beforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect
  beforePaint(() => {
    if (isCounted) setOpenChanges(documentId, waiting.map((r) => openChangeOf(records.get(r.id) ?? r)))
  })
  useEffect(() => () => clearOpenChanges(documentId), [documentId])

  // shown once something waits, or the address names a filter, and from then on until the document is approved or the person closes it.
  // In a document that is approved already it stays too: with the last change rejected, Undo and the focus are here
  const [wasShown, setWasShown] = useState(false)
  const [isClosed, setClosed] = useState(false)
  const [wasLocked, setWasLocked] = useState(ctx.locked)
  if (wasLocked !== ctx.locked) {
    setWasLocked(ctx.locked)
    if (ctx.locked) setWasShown(false)
  }
  const isWanted = marks.size > 0 || isFiltered(filters) || wasShown
  if (isWanted && !wasShown) setWasShown(true)
  if (isClosed && list.length > 0) setClosed(false)
  const isVisible = isWanted && !(isClosed && list.length === 0)

  const canRead = useRef(true)
  useEffect(() => {
    canRead.current = true
    return () => {
      canRead.current = false
    }
  }, [])
  const [announcement, setAnnouncement] = useState('')
  const announce = useCallback((text: string) => {
    // the same words twice in a row are still read: clear first
    setAnnouncement('')
    requestAnimationFrame(() => canRead.current && setAnnouncement(text))
  }, [])
  const describe = (id: string) => {
    const at = list.findIndex((r) => r.id === id)
    return at < 0 ? '' : describeChange(list[at]!, at, list.length, t)
  }

  // ── the card at the change, the focus and the view ─────────────────────────
  const area = useRef<HTMLDivElement>(null)
  const dock = () => area.current?.querySelector<HTMLElement>('[data-review-dock]') ?? null
  const card = useRef<ChangeCardView | null>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const view = installChangeCard(editor)
    card.current = view
    setHost(view.host)
    return () => {
      card.current = null
      setHost(null)
      view.remove()
    }
  }, [editor])
  useEffect(() => card.current?.show(isVisible ? shownId : null), [host, isVisible, shownId])

  /** The change to bring into view once its card is there, and the button that gets the focus. */
  const sightNext = useRef<string | null>(null)
  const focusNext = useRef<{ id: string; on: Decision } | { until: number } | null>(null)
  /** What had the focus when the person decided. */
  const decidedFrom = useRef<Element | null>(null)
  /** The person went on while the answer was on its way, to a menu or a field: nothing takes the focus from there (QAL-1). */
  const isElsewhere = (): boolean => {
    if (document.querySelector('[role="menu"][data-state="open"]')) return true
    const at = document.activeElement
    if (isFocusLost() || at === null || at === decidedFrom.current || dock()?.contains(at) || host?.contains(at)) return false
    return at.closest(IN_USE) !== null
  }
  /** They typed or pressed something since they decided: their next letters would take the place of the words that are chosen now (#1865). */
  const wentOn = useRef(false)
  useEffect(() => {
    const goOn = (event: Event) => {
      // a shortcut writes nothing by itself; what is pasted comes as input
      if (!(event instanceof KeyboardEvent) || !(event.ctrlKey || event.metaKey || event.altKey || event.key === 'Shift')) wentOn.current = true
    }
    const kinds = ['keydown', 'pointerdown', 'beforeinput'] as const
    for (const kind of kinds) document.addEventListener(kind, goOn, true)
    return () => {
      for (const kind of kinds) document.removeEventListener(kind, goOn, true)
    }
  }, [])
  const show = (id: string, how: { focus?: Decision; select?: boolean } = {}) => {
    const m = marks.get(id)
    setCurrent({ id, from: m?.from ?? 0 })
    sightNext.current = id
    if (how.focus) focusNext.current = { id, on: how.focus }
    if (how.select && m && editor && !editor.isDestroyed && (editor.view.dom.contains(document.activeElement) || !isElsewhere())) choosingWords(editor, m).focus(undefined, { scrollIntoView: false }).run()
  }
  useEffect(() => {
    if (sightNext.current !== null && sightNext.current === shownId && host?.isConnected) {
      sightNext.current = null
      bringIntoView(host, dock())
    }
    const next = focusNext.current
    if (next === null) return
    if ('until' in next) {
      if (list.length > 0 && Date.now() < next.until) return
      focusNext.current = null
      if (isElsewhere()) return
      const bar = dock()
      ;(bar?.querySelector<HTMLElement>('[data-dock-next-document], [data-dock-back]') ?? bar)?.focus({ preventScroll: true })
      return
    }
    if (next.id !== shownId || !host?.isConnected) return
    const button = host.querySelector<HTMLElement>(`[data-change-decision="${next.on}"]`) ?? host.querySelector<HTMLElement>('[data-change-card]')
    if (!button) return
    focusNext.current = null
    if (!isElsewhere()) button.focus({ preventScroll: true })
  })

  // a change that the caret is in before it is listed (one just typed, whose record comes after its marks) is shown once it is listed
  const [caretIn, setCaretIn] = useState<string | null>(null)
  if (caretIn !== null && list.some((r) => r.id === caretIn)) {
    setCaretIn(null)
    setCurrent({ id: caretIn, from: positions.get(caretIn) ?? 0 })
  }
  useChosenInText(editor, (here) => {
    const listed = here.find(({ id }) => list.some((r) => r.id === id))
    setCaretIn(listed ? null : (here[0]?.id ?? null))
    if (listed && listed.id !== current?.id) setCurrent(listed)
  })

  // ── the other documents ────────────────────────────────────────────────────
  const search = useShellSearch()
  const place: ChatPlace | null = useMemo(() => {
    const p = typeof window === 'undefined' ? null : projectOfPath(window.location.pathname)
    return p ? { orgSlug: p.orgSlug, projectKey: p.key } : null
  }, [])
  const goesOn = !ctx.shared && !ctx.part && place !== null
  const [way, setWay] = useState<{ under: string; answer: PendingSuggestionsDocuments } | null>(null)
  const wayOrder = useAnswerOrder()
  const readWay = useCallback(
    async (): Promise<PendingSuggestionsDocuments> => {
      const counts = wayOrder.ask()
      const answer = await client.call('specs.suggestions.pendingDocuments', { params: { orgId, projectId }, query: pendingDocumentsQuery(filters, documentId) })
      if (canRead.current && counts()) setWay({ under: filtersKey, answer })
      return answer
    },
    [client, documentId, filters, filtersKey, orgId, projectId, wayOrder],
  )
  // one that fails is read again with the next event, or when Next is pressed
  const lookAhead = useCallback(() => void readWay().catch(() => undefined), [readWay])
  useEffect(() => {
    if (goesOn && isVisible) lookAhead()
  }, [goesOn, isVisible, lookAhead])
  useProjectEventsOf(orgId, ctx.shared || ctx.part ? null : projectId, (event) => WAY_EVENTS.has(event.type), () => {
    void records.refresh(true)
    if (goesOn && isVisible) lookAhead()
  })
  const ahead = goesOn && way?.under === filtersKey ? way.answer : null
  const nextDocument = ahead?.documents[0] ?? null
  const [isLeaving, setLeaving] = useState(false)

  // ── deciding ───────────────────────────────────────────────────────────────
  const right = useDecideRight(client, ctx)
  const canDecide = right === 'yes'
  const documentName = useDocumentNames()
  const lockedFile = lockedFileOf(ctx, documentName)
  const [busy, setBusy] = useState<DockBusy>(null)
  /** One press decides once, also before the page is drawn again. */
  const isAtWork = useRef(false)
  const [settling, setSettling] = useState<Settling | null>(null)
  /** When the last decision was through. */
  const settledAt = useRef(0)
  /** What is said about a decision once the server has taken it: until then somebody else can have been first. */
  const untold = useRef<{ of: Settling; tell(said: string | null): void } | null>(null)
  /** Decisions that the server has not answered yet: what Undo brings back is not known before. */
  const [unanswered, setUnanswered] = useState(0)
  const [returning, setReturning] = useState<{ ids: readonly string[]; from: From } | null>(null)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [note, setNote] = useState<DockNote | null>(null)
  const [problem, setProblem] = useState<{ key: string; ids: readonly string[]; retry: (() => void) | null } | null>(null)
  const pathname = useShellPath()

  const tellOf = (settles: Settling, said: string | null) => {
    if (untold.current?.of !== settles) return
    const { tell } = untold.current
    untold.current = null
    if (canRead.current) tell(said)
  }
  /** That nothing is left here. A flag that the last change answers is decided with it, so they are read again before their number is said. */
  const tellEnd = async (said: string | null) => {
    if (nextDocument) return announce([said, t('specs.suggestions.dock.allDecidedHere'), t('specs.suggestions.dock.nextDocument', { name: changedDocumentName(nextDocument, t) })].filter(Boolean).join(' '))
    if (flags > 0) await comments.refresh()
    if (!canRead.current) return
    const left = allOf(countKinds(comments.list()))
    announce([said, t('specs.suggestions.dock.allDecided'), left > 0 && `${t('specs.suggestions.dock.flags', { count: left })}.`].filter(Boolean).join(' '))
  }

  const decideThese = (ids: readonly string[], decision: Decision, from: From, what: Exclude<DockBusy, 'undo' | null>, send: () => Promise<{ decided: readonly string[]; said?: string }>) => {
    if (!canDecide || isAtWork.current || ids.length === 0) return
    isAtWork.current = true
    decidedFrom.current = document.activeElement
    wentOn.current = false
    const at = Date.now()
    const settle = decidesHere(ids)
    const order = list.map((r) => r.id)
    const settles: Settling = { order, gone: null, one: ids.length === 1 ? ids[0]! : null, decision, from, said: t(decision === 'accept' ? 'specs.suggestions.review.accepted' : 'specs.suggestions.review.rejected') }
    setSettling(settles)
    setBusy(what)
    setProblem(null)
    setNote(null)
    setUnanswered((n) => n + 1)
    void send()
      .then(
        ({ decided, said }) => {
          remember(decision, decided, at)
          settle(decided)
          // where the person has gone on already, there is nothing to do any more
          if (canRead.current) setSettling((now) => (now === settles ? { ...settles, gone: decided, said: said ?? settles.said } : now))
          tellOf(settles, said ?? settles.said)
        },
        (error) => {
          settle([])
          if (!canRead.current) return
          const key = decisionErrorKey(error)
          // its words are the ones about what went wrong; where the person is now is said all the same
          tellOf(settles, null)
          setSettling((now) => (now === settles ? null : now))
          if (settledAt.current < at) {
            isAtWork.current = false
            setBusy(null)
          }
          setProblem({ key, ids, retry: RETRYABLE_ERRORS.has(key) ? () => decideThese(ids, decision, from, what, send) : null })
          void records.refresh()
        },
      )
      .finally(() => canRead.current && setUnanswered((n) => n - 1))
  }
  /** The change that is shown because the one before it went without the person. */
  const jumped = useRef<{ id: string; at: number } | null>(null)
  const decideOne = (decision: Decision, from: From, id = shownId, isAsked = false) => {
    if (id === null || !canDecide || isAtWork.current) return
    if (jumped.current?.id === id && Date.now() - jumped.current.at < JUMPED_MS) return
    if (decision === 'accept' && lockedFile && !isAsked) return setAsking({ kind: 'one', id, from })
    decideThese([id], decision, from, decision, async () => {
      await decideSuggestion(client, { orgId, id, me }, decision)
      return { decided: [id] }
    })
  }
  const decideAll = (decision: Decision, isAsked = false) => {
    if (decision === 'accept' && lockedFile && !isAsked) return setAsking({ kind: 'all' })
    const body = idsBulkBody(list.map((r) => r.id), decision)
    decideThese(body.ids ?? [], decision, 'bar', decision === 'accept' ? 'acceptAll' : 'rejectAll', async () => {
      const result = await client.call('specs.suggestions.decide', { params: { orgId, documentId }, body })
      const [did, ...left] = bulkOutcome(result, decision).map((o) => t(o.key, o.values))
      if (left.length > 0 && canRead.current) setNote({ words: [did!, ...left] })
      return { decided: result.decided.map((r) => r.id), said: [did, ...left].join(' ') }
    })
  }

  // decided: the next change is shown once those are out of the text
  const gone = settling?.gone ?? (settling?.one ? [settling.one] : null)
  const isSettled = gone !== null && !gone.some((id) => marks.has(id) && !stuck.has(id))
  const decidedIds = settling?.gone ?? null
  useEffect(() => {
    if (decidedIds === null || isSettled) return
    const timer = setTimeout(() => setStuck((ids) => new Set([...ids, ...decidedIds])), MARKS_GO_MS)
    return () => clearTimeout(timer)
  }, [decidedIds, isSettled])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- it ends itself: what it waited for is forgotten first
  useEffect(() => {
    if (settling === null || gone === null || !isSettled) return
    isAtWork.current = false
    settledAt.current = Date.now()
    setSettling(null)
    setBusy(null)
    void records.refresh()
    if (goesOn) lookAhead()
    const tell = (words: (said: string | null) => void) => {
      if (settling.gone === null) untold.current = { of: settling, tell: words }
      else words(settling.said)
    }
    const nextId = changeAfter(settling.order, new Set(gone), new Set(list.map((r) => r.id)))
    if (nextId === null) {
      if (settling.from !== 'text') focusNext.current = { until: Date.now() }
      tell(tellEnd)
      return
    }
    show(nextId, { ...(settling.from === 'card' ? { focus: settling.decision } : {}), select: settling.from === 'text' && !wentOn.current })
    const next = describe(nextId)
    tell((said) => announce(said === null ? next : `${said} ${next}`))
  })

  // ── undo ───────────────────────────────────────────────────────────────────
  const last: DecidedEntry | null = decidedHere.find((e) => e.projectId === projectId) ?? null
  const undo = (entry: DecidedEntry | null, from: From = 'bar') => {
    if (entry === null || isAtWork.current) return
    isAtWork.current = true
    decidedFrom.current = document.activeElement
    wentOn.current = false
    setBusy('undo')
    setProblem(null)
    setNote(null)
    void undoDecision(client, stack, entry, t).then(({ words, back, problem: key, left }) => {
      isAtWork.current = false
      if (!canRead.current) return
      setBusy(null)
      if (key !== null) setProblem({ key, ids: [], retry: left && (() => undo(left, from)) })
      const elsewhere = back.has(documentId) ? undefined : entry.parts.find((part) => back.has(part.documentId) && part.href !== null)
      setNote({ words, link: elsewhere?.href ? { href: elsewhere.href, documentId: elsewhere.documentId, words: t('specs.suggestions.dock.openDocument', { name: elsewhere.name }) } : undefined })
      announce(words.join(' '))
      const here = back.get(documentId) ?? []
      if (here.length > 0) {
        waitsAgain(here)
        setStuck((ids) => new Set([...ids].filter((id) => !here.includes(id))))
        setReturning({ ids: here, from })
      } else if (from === 'bar' && !isElsewhere()) dock()?.focus({ preventScroll: true })
      void records.refresh()
      if (goesOn) lookAhead()
    })
  }
  const isBack = returning !== null && list.some((r) => returning.ids.includes(r.id))
  // eslint-disable-next-line react-hooks/exhaustive-deps -- it ends itself: what it waited for is forgotten first
  useEffect(() => {
    if (returning === null || !isBack) return
    setReturning(null)
    const first = list.find((r) => returning.ids.includes(r.id))!
    show(first.id, returning.from === 'text' ? { select: !wentOn.current } : { focus: 'accept' })
  })

  // ── what went without the person ───────────────────────────────────────────
  const before = useRef<{ key: string; list: readonly Suggestion[]; shownId: string | null }>({ key: filtersKey, list: [], shownId: null })
  useEffect(() => {
    const was = before.current
    before.current = { key: filtersKey, list, shownId }
    const went = was.key === filtersKey && was.list.length > 0 ? was.list.filter((r) => !marks.has(r.id) && !isMine(r.id) && !isTakenBackHere(r, me)) : []
    if (went.length === 0) return
    if (shownId !== null && went.some((r) => r.id === was.shownId)) {
      // the person was about to decide on the one that went: the next one is theirs to read first
      jumped.current = { id: shownId, at: Date.now() }
      if (host?.contains(document.activeElement)) host.querySelector<HTMLElement>('[data-change-card]')?.focus({ preventScroll: true })
    }
    void records.refresh()
    void (async () => {
      for (const ms of WENT_MS) {
        await new Promise((done) => setTimeout(done, ms))
        if (!canRead.current) return
        const now = await Promise.all(went.slice(0, ASKED_ONE_BY_ONE).map((r) => client.call('specs.suggestions.get', { params: { orgId, suggestionId: r.id } }))).catch(() => [])
        if (now.some((r) => r.status === 'pending')) continue
        const words = went.length > ASKED_ONE_BY_ONE ? [t('specs.suggestions.dock.wentMany.any', { count: went.length })] : wentWords(now, me, t)
        if (words.length === 0 || !canRead.current) return
        setNote({ words })
        announce(words.join(' '))
        return
      }
    })()
  })

  // ── going on ───────────────────────────────────────────────────────────────
  const oldSystem = place && backToOldSystemPath(place.orgSlug, place.projectKey, search)
  const back = !place ? null : filters.job !== null ? { name: t('specs.differences.title'), href: differencesPath(place.orgSlug, place.projectKey) } : oldSystem ? { name: t('specs.oldSystem.title'), href: oldSystem } : null
  const goNext = () => {
    if (isLeaving || place === null) return
    setLeaving(true)
    setProblem(null)
    const failed = () => setProblem({ key: 'specs.suggestions.review.nextDocumentFailed', ids: [], retry: goNext })
    void readWay()
      .then((answer) => {
        const doc = answer.documents[0]
        if (!canRead.current) return
        // somebody decided the rest meanwhile
        if (!doc) return announce(t('specs.suggestions.dock.allDecided'))
        const href = nextDocumentHref(doc, place, filters, keepOldSystem(search))
        if (href === null) return failed()
        goThrough(doc.documentId)
        navigate(href)
      }, () => canRead.current && failed())
      .finally(() => canRead.current && setLeaving(false))
  }
  const first = list[0] ?? null
  const isGoing = useGoingTo(documentId)
  useEffect(() => {
    if (!isGoing || !isCounted) return
    wentThrough()
    if (first === null) {
      focusNext.current = { until: Date.now() }
      return announce(t('specs.suggestions.dock.allDecidedHere'))
    }
    show(first.id, { focus: 'accept' })
    announce(describe(first.id))
  })
  // an address with a filter opens at the first of its changes, unless it names a place itself
  const isPlaced = useRef(false)
  useEffect(() => {
    if (isPlaced.current || !isCounted) return
    isPlaced.current = true
    if (isGoing || !isFiltered(filters) || first === null || suggestionOf(window.location.search) || new URLSearchParams(window.location.search).has('thread')) return
    show(first.id)
  })

  const step = (delta: 1 | -1, from: From) => {
    if (list.length === 0) return
    const to = stepIndex(list.length, index, delta)
    if (to === null) {
      // whoever has scrolled away from the last one is led back to it
      show(list[index]!.id, from === 'card' ? { focus: 'accept' } : {})
      return announce(t(delta > 0 ? 'specs.suggestions.dock.atLast' : 'specs.suggestions.dock.atFirst'))
    }
    const { id } = list[to]!
    setProblem(null)
    show(id, { ...(from === 'card' ? { focus: 'accept' } : {}), select: from === 'text' })
    announce(describe(id))
  }

  // ── keys ───────────────────────────────────────────────────────────────────
  /** Decisions of before, such as before a reload, are brought back with the button only: nobody presses Ctrl+Z for them. */
  const openedAt = useRef(Date.now())
  useEffect(() => (editor && !editor.isDestroyed ? timeSteps(editor) : undefined), [editor])
  const undoWanted = useRef<From | null>(null)
  /** Ctrl+Z; false where it is the editor's, or a field's own. */
  const undoByKey = (from: From): boolean => {
    // pressed before the decision is through, or the Undo before it: it waits for that, and takes nothing older back
    if (unanswered > 0 || isAtWork.current) {
      undoWanted.current = from
      return true
    }
    if (last === null) return false
    if (from === 'text' && (last.at < openedAt.current || !last.parts.some((part) => part.documentId === documentId) || (editor && lastStepAt(editor) > last.at))) return false
    undo(last, from)
    return true
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- it ends itself: what waited is forgotten first
  useEffect(() => {
    const from = undoWanted.current
    if (from === null || unanswered > 0 || isAtWork.current) return
    undoWanted.current = null
    // a decision that was refused left nothing to take back
    if (problem === null && !undoByKey(from) && from === 'text') editor?.commands.undo()
  })
  const onKey = useRef<(event: KeyboardEvent, target: Element) => boolean>(() => false)
  const undoInText = useRef<(target: Element) => boolean>(() => false)
  undoInText.current = (target) => isWanted && editor?.isDestroyed === false && host?.contains(target) !== true && editor.view.dom.contains(target) && undoByKey('text')
  onKey.current = (event, target) => {
    // the bar that was closed after the last decision comes back with what Ctrl+Z brings back
    if (!(isVisible || (isWanted && isUndoKey(event, mac))) || editor?.isDestroyed) return false
    const isInCard = host?.contains(target) === true
    const isInBar = area.current?.contains(target) === true
    const isInText = !isInCard && editor?.view.dom.contains(target) === true
    if (!isInCard && !isInBar && !isInText && (target.closest('dialog[open], [role="dialog"], [role="menu"], [role="listbox"]') || (mac && isTypedIn(target)))) return false
    const m = shownId === null ? undefined : marks.get(shownId)
    // a field in the text, such as the source of a drawing, has an Undo of its own
    if (isUndoKey(event, mac)) return (isInText || isInCard || isInBar) && !target.matches('input, textarea, select') && undoByKey(isInText ? 'text' : isInCard ? 'card' : 'bar')
    const selection = isInText && editor ? editor.state.selection : null
    const isInShown = !!(m && selection && selection.from >= m.from && selection.to <= m.to)
    // ⌥[, ⌥] and ⌥\ type a character on a Mac: in a text that can be typed in they lead on only from the change that is shown
    if (isInText && mac && ctx.mode !== 'viewing' && !isInShown && reviewKeyOf(event) !== 'accept' && reviewKeyOf(event) !== 'reject') return false
    if (isBarKey(event)) {
      if (isInBar && shownId !== null) show(shownId, { focus: 'accept' })
      else dock()?.focus({ preventScroll: true })
      return true
    }
    const key = reviewKeyOf(event)
    if (key === null) return false
    if (key === 'accept' || key === 'reject') {
      if (!canDecide || shownId === null || !(isInCard || isInBar || isInShown)) return false
      if (!event.repeat) decideOne(key, isInText ? 'text' : isInCard ? 'card' : 'bar')
      return true
    }
    step(key === 'next' ? 1 : -1, isInText ? 'text' : isInBar ? 'bar' : 'card')
    return true
  }
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.altKey || isUndoKey(event, mac)) || !(event.target instanceof Element) || !onKey.current(event, event.target)) return
      event.preventDefault()
      event.stopPropagation()
    }
    // Undo of the browser's own menu, of a phone's gesture and of the document's menu
    const asked = (event: InputEvent) => {
      if (event.defaultPrevented || historyAsked(event) !== 'undo' || !(event.target instanceof Element) || !undoInText.current(event.target)) return
      event.preventDefault()
      event.stopPropagation()
    }
    document.addEventListener('keydown', listen, true)
    document.addEventListener('beforeinput', asked, true)
    return () => {
      document.removeEventListener('keydown', listen, true)
      document.removeEventListener('beforeinput', asked, true)
    }
  }, [mac])

  // ── every document of the chat ─────────────────────────────────────────────
  const chatId = goesOn && canDecide ? filters.chat : null
  const chat = useChatChanges(client, orgId, projectId, chatId)
  const onEverywhere = (words: string[]) => {
    setNote({ words })
    announce(words.join(' '))
    focusNext.current = { until: Date.now() + MARKS_GO_MS }
    void records.refresh()
    lookAhead()
  }
  const everywhere = useEverywhere({ orgId, projectId, chatId, ...chat, place, stack, onDone: () => {
    const outcome = chat.store?.snapshot().outcome
    onEverywhere(outcome ? outcomeWords(outcome, t, i18n.language) : [])
  } })
  // … or of the run that wrote them from the code (OLD-1)
  const ofRun = useRunDecision({ client, orgId, projectId, runId: goesOn && canDecide ? filters.recovery : null, place, stack, onDone: onEverywhere })

  // ── a button of the bar or the card that had the focus is gone ─────────────
  const wasInside = useRef(false)
  useEffect(() => {
    const look = ({ target }: Event) => {
      wasInside.current = target instanceof Node && (area.current?.contains(target) === true || host?.contains(target) === true)
    }
    document.addEventListener('focusin', look)
    // a press on the empty page takes the focus from everything, and tells nobody
    document.addEventListener('pointerdown', look)
    return () => {
      document.removeEventListener('focusin', look)
      document.removeEventListener('pointerdown', look)
    }
  }, [host])
  useEffect(() => {
    if (!wasInside.current || busy !== null || settling !== null || returning !== null || focusNext.current !== null || !isFocusLost()) return
    // the bar takes it, and the text once the bar is closed
    const next = dock() ?? (editor && !editor.isDestroyed ? editor.view.dom.closest<HTMLElement>('[data-frame-scroll]') : null)
    if (!next) return
    // only for as long as what the press opens is not there: that takes the focus from it
    standInFor(next)
    next.focus({ preventScroll: true })
  })

  // ── on what a change rests ─────────────────────────────────────────────────
  const sourcesStore = useMemo(() => sourcesStoreFor(client, orgId, documentId), [client, documentId, orgId])
  const eventsProject = eventsProjectOf(ctx)
  const readsSources = mayReadSources(ctx)
  useEffect(() => (readsSources ? sourcesStore.watch(eventsProject) : undefined), [eventsProject, readsSources, sourcesStore])
  const { proposed } = useSourcesSnapshot(sourcesStore)

  // read again after the last decision: the workflow bar's read then says whether the person may approve
  const { state: approvals } = useSpecApprovals(client, orgId, ctx.shared || ctx.part ? null : ctx.specId)
  const phase = approvals?.status === 'ready' ? approvals.value.phases.find((p) => p.documentId === documentId) : undefined
  const approvePhase = phase?.state === 'current' && phase.mayApprove && !phase.starter && waiting.length === 0 ? phase.phase : null

  // the bar goes with this page; what it offers waits for the person who comes back (`left-to-approve.ts`)
  useApproveInBar(documentId, isVisible && isCounted && approvePhase !== null)

  if (!isVisible) return null
  const menu: PageBarGroup[] = [
    { id: 'here', entries: [waiting.length > list.length && list.length > 0 && { id: 'show-all', label: t('specs.suggestions.dock.showAll', { count: waiting.length }), icon: Check, onSelect: () => filterStore.set(NO_REVIEW_FILTERS) }] },
    everywhere.menu,
    ofRun.menuOf(ahead?.waiting ?? null),
  ]
  const reopening = lockedFile ? asking : null
  const readAgain = () => {
    setTrying(true)
    void records.refresh().then(() => {
      setTrying(false)
      if (records.isRead() && !isElsewhere()) requestAnimationFrame(() => dock()?.focus({ preventScroll: true }))
    })
  }
  return (
    <div ref={area} className="review-dock-area">
      <ReviewDockView
        index={index}
        total={list.length}
        hidden={waiting.length - list.length}
        isReading={!isCounted}
        notRead={isUnreadable ? { isTrying, onTryAgain: readAgain } : null}
        canDecide={canDecide}
        whoDecides={right === 'yes' ? null : right === 'needs_reopen' && lockedFile ? t('specs.suggestions.panel.needsReopen', { file: lockedFile }) : onlyRead ?? t('specs.suggestions.dock.whoDecides')}
        busy={busy}
        nextBusy={isLeaving}
        place={ahead?.place ?? null}
        next={nextDocument ? { name: changedDocumentName(nextDocument, t) } : null}
        back={back?.name ?? null}
        decided={decidedCounts(decidedHere, { chatId: nextDocument === null ? countedAsOne(filters) : null, documentId })}
        undo={last && undoWords(last, t)}
        undoWaits={unanswered > 0}
        approveFile={approvePhase ? documentName(approvePhase) : null}
        flags={flags}
        isAskedAboutFlags={isWalking}
        onFlags={() => {
          const flag = inOrder(threads.filter(isOpenFinding), places, 'text')[0]
          if (flag) void go(flag.id)
        }}
        note={note}
        problem={problem?.key ?? null}
        problemAction={problem && problem.ids.length > 0 ? <WriteRequestLink errorKey={problem.key} suggestionIds={problem.ids} documentId={documentId} /> : null}
        canRetry={problem?.retry != null}
        announcement={announcement}
        menu={menu}
        mac={mac}
        onStep={(delta) => step(delta, 'bar')}
        onDecideAll={decideAll}
        onNext={goNext}
        onBack={() => back && navigate(back.href)}
        onUndo={() => undo(last)}
        onApprove={() => approvePhase && ctx.specId && requestApprove(ctx.specId, approvePhase)}
        onShowAll={() => filterStore.set(NO_REVIEW_FILTERS)}
        onRetry={() => problem?.retry?.()}
        onCloseNote={() => setNote(null)}
        onFollowNote={(link) => {
          goThrough(link.documentId)
          navigate(link.href)
        }}
        onClose={() => setClosed(true)}
      />
      {host && shown && createPortal(
        <ChangeCard record={shown} label={describeChange(shown, index, list.length, t)} sources={sourcesOfChange(shown.id, proposed, pathname, t)} canDecide={canDecide} deciding={busy === 'accept' || busy === 'reject' ? busy : null} busy={busy !== null} mac={mac} onDecide={(decision) => decideOne(decision, 'card')} />,
        host,
      )}
      {reopening && (
        <ConfirmDialog
          name="review-reopen"
          title={t('specs.suggestions.dock.reopenTitle', { file: lockedFile })}
          description={<p>{t('specs.suggestions.panel.reopenOnAccept', { file: lockedFile })}</p>}
          confirmLabel={t('specs.suggestions.panel.reopenAndAccept')}
          busyLabel={t('specs.agent.chat.changes.accepting')}
          onClose={() => setAsking(null)}
          onConfirm={async () => {
            setAsking(null)
            if (reopening.kind === 'all') decideAll('accept', true)
            else decideOne('accept', reopening.from, reopening.id, true)
          }}
        />
      )}
      {everywhere.dialog}
      {ofRun.dialog}
    </div>
  )
}
