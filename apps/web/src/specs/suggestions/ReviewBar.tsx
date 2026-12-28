/**
 * EDT-2: the review bar above a document with pending suggestions. It steps through them one at a time ("2 / 9"; the
 * one shown is marked in the document and scrolled to, and selected there when the keys were pressed in the document), accepts or rejects it and moves to the next,
 * filters by author and source (the Suggestions panel's filters, shared with it and kept in the address), and opens
 * **Next document**: the next document of the project with pending suggestions under the same filter, or of the agent
 * chat when the page was opened from EDT-1's Agent changes box (`?chat=`).
 *
 * - Keys while the focus is in the bar or the document: Alt+] and Alt+[ move, Alt+Enter accepts, Alt+Backspace rejects
 *   (⌥ on a Mac). In the document, Accept and Reject act only while the selection is in the suggestion shown, so the
 *   keys keep their own meaning elsewhere (⌥⌫ deletes a word on a Mac); on a Mac, where ⌥[ and ⌥] type “ and ‘, they
 *   also move only from a suggestion while the document can be typed in.
 * - Each move and decision is said aloud: "Suggestion 2 of 9, by Spec agent, replaces “15 minutes” with “30 minutes”."
 * - Decisions go through SPC-04's routes, one at a time (a second press while one runs does nothing); a failure shows
 *   its sentence with Retry. On an approved document (SPC-07) Accept asks first, as the panel's does.
 * - With nothing left to review in a document that waits for approval, the bar offers **Approve** to those who may: the
 *   workflow bar that has it is out of sight at the top of the page by then. On an approved document it goes away.
 * - People who may not decide (`suggestion.decide`) step, filter and move between documents only. On a document shared
 *   with the person (EDT-7) there is no Next document: the project's routes answer 404 to them.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { ChevronLeft, ChevronRight, CircleCheck } from 'lucide-react'
import type { PendingSuggestionsDocument, PlatformClient, Suggestion, SuggestionSource } from '@nexgile/platform-client'
import { suggestionsIn } from '@nexgile/spec-editor'
import { isMac } from '@/lib/platform'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { navigateShell } from '../../shell/router'
import type { ChatPlace } from '../agent/chat/answer'
import { requestApprove, useSpecApprovals } from '../approvals/store'
import type { SpecDocumentContext } from '../editor/registries'
import { projectOfPath } from '../paths'
import { WriteRequestLink } from '../change-requests/WriteRequestLink'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { lockedFileOf, useDecideRight } from './decide'
import { decisionErrorKey, RETRYABLE_ERRORS } from './errors'
import { filterOptions, inDocumentOrder, SOURCE_BADGE_KEYS, type FilterOptions, type PanelFilter } from './panel-model'
import { suggestionRecordsFor, type SuggestionRecords } from './records'
import { installReviewCurrent, type ReviewCurrentView } from './review-current'
import {
  afterDecision,
  currentIndex,
  describeForReview,
  documentName,
  filtersKeyOf,
  isFiltered,
  nextDocumentHref,
  optionsWithChosen,
  pendingDocumentsQuery,
  REVIEW_ARIA_KEYS,
  reviewKeyLabel,
  reviewKeyOf,
  reviewList,
  stepIndex,
  type ReviewCurrent,
  type ReviewFilters,
  type ReviewKey,
} from './review-model'
import { useReviewStore, type ReviewStore } from './review-state'
import { useMarksInDocument, withMarks, type MarksOf } from './marks-in-document'
import type { Decision } from './SuggestionsPanel'

/** What Next document knows before it is pressed: the next document under the filter, and how many there are. */
export interface NextDocumentState {
  /** `unknown` until the first answer (or after one failed: the button still tries). */
  status: 'unknown' | 'none' | 'some'
  name: string | null
  total: number
}

export interface ReviewBarViewProps {
  /** The index of the suggestion shown (-1: none listed). */
  index: number
  /** Whether one was shown yet: before, the first is outlined but not scrolled to, and Previous shows it. */
  started: boolean
  total: number
  /** Pending suggestions here that the filters leave out or whose marks have not arrived (0: none). */
  hidden: number
  filters: ReviewFilters
  options: FilterOptions
  canDecide: boolean
  busy: boolean
  mac: boolean
  /** The document's file name when it is approved (SPC-07): Accept asks first. */
  lockedFile: string | null
  /** Whether accepting the suggestion shown waits for its confirmation (an approved document). */
  confirming: boolean
  /** The sentence of the last failure (an i18n key), with Retry. */
  error: string | null
  /** The way on after the failure, when there is one (SCP-3's form of a change request). */
  errorAction?: ReactNode
  /** Whether Retry can help (a failed or refused-for-now request), not an answer that stays the same. */
  retryable: boolean
  /** The live region's words. */
  announcement: string
  /** Null: no Next document here (a document shared with the person, or a page outside a project). */
  next: NextDocumentState | null
  nextBusy: boolean
  /** The file the person may approve now, once nothing is left to review in it; else null. */
  approveFile: string | null
  onApprove(): void
  onStep(delta: 1 | -1): void
  onDecide(decision: Decision): void
  /** The confirmation's Reopen and accept (or reject). */
  onConfirmed(): void
  /** Cancel of the confirmation. */
  onCancel(): void
  onFilter(filter: PanelFilter): void
  onClearChat(): void
  onClearDrift(): void
  onClearJob(): void
  onNextDocument(): void
  onRetry(): void
}

/** Off buttons stay focusable (`aria-disabled`): a button the keyboard is on must not drop the focus when it turns off. */
const OFF = 'cursor-not-allowed opacity-50'

function IconButton({ label, shortcut, ariaKeys, off, onClick, children, data }: { label: string; shortcut: string; ariaKeys: string; off: boolean; onClick(): void; children: ReactNode; data: Record<string, string> }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-background text-foreground outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-accent ${off ? OFF : ''}`}
      aria-label={label}
      title={t('specs.suggestions.review.withShortcut', { action: label, shortcut })}
      aria-keyshortcuts={ariaKeys}
      aria-disabled={off || undefined}
      onClick={onClick}
      {...data}
    >
      {children}
    </button>
  )
}

function InlineSelect({ id, label, value, onChange, children, data }: { id: string; label: string; value: string; onChange(value: string): void; children: ReactNode; data: Record<string, string> }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <label htmlFor={id} className="shrink-0 text-label-sm text-foreground/70">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="h-7 min-w-0 max-w-[11rem] rounded-md border border-border bg-background px-1 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent" {...data}>
        {children}
      </select>
    </span>
  )
}

export function ReviewBarView(props: ReviewBarViewProps) {
  const { t } = useTranslation()
  const empty = props.index < 0
  const position = empty ? 0 : props.index + 1
  const filtered = isFiltered(props.filters)
  const complete = empty && props.total === 0 && props.hidden === 0 && !filtered
  const noNext = props.next?.status === 'none' && (
    <span className="block text-label-sm text-foreground/70" data-review-no-next="">
      {t('specs.suggestions.review.noNextDocument')}
    </span>
  )
  const shortcut = (key: ReviewKey) => reviewKeyLabel(key, props.mac)
  return (
    <section
      aria-label={t('specs.suggestions.review.label')}
      aria-busy={props.busy || props.nextBusy}
      tabIndex={-1}
      className="sticky top-0 z-20 flex flex-col gap-1.5 rounded-md border border-border bg-background px-2 py-1.5 shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-accent"
      data-review-bar=""
      data-review-complete={complete || undefined}
    >
      <div className="flex flex-wrap items-center gap-1.5" data-review-row="">
        <IconButton label={t('specs.suggestions.review.previous')} shortcut={shortcut('previous')} ariaKeys={REVIEW_ARIA_KEYS.previous} off={empty || (props.index === 0 && props.started)} onClick={() => props.onStep(-1)} data={{ 'data-review-previous': '' }}>
          <ChevronLeft aria-hidden="true" className="h-4 w-4" />
        </IconButton>
        <span className="min-w-[3.25rem] text-center text-label-sm font-medium tabular-nums" aria-hidden="true" data-review-counter="">
          {t('specs.suggestions.review.counter', { index: position, total: props.total })}
        </span>
        <span className="sr-only" data-review-position="">
          {empty ? t('specs.suggestions.review.noneLabel') : t('specs.suggestions.review.counterLabel', { index: position, total: props.total })}
        </span>
        <IconButton label={t('specs.suggestions.review.next')} shortcut={shortcut('next')} ariaKeys={REVIEW_ARIA_KEYS.next} off={empty || props.index >= props.total - 1} onClick={() => props.onStep(1)} data={{ 'data-review-next': '' }}>
          <ChevronRight aria-hidden="true" className="h-4 w-4" />
        </IconButton>
        {props.canDecide && (
          <>
            <SecondaryButton
              className={`h-7 px-2 text-label-sm ${empty || props.busy ? OFF : ''}`}
              aria-disabled={empty || props.busy || undefined}
              aria-label={t('specs.suggestions.review.acceptLabel')}
              aria-keyshortcuts={REVIEW_ARIA_KEYS.accept}
              title={t('specs.suggestions.review.withShortcut', { action: t('specs.suggestions.review.acceptLabel'), shortcut: shortcut('accept') })}
              onClick={() => props.onDecide('accept')}
              data-review-accept=""
            >
              {t('specs.suggestions.panel.accept')}
            </SecondaryButton>
            <SecondaryButton
              className={`h-7 px-2 text-label-sm ${empty || props.busy ? OFF : ''}`}
              aria-disabled={empty || props.busy || undefined}
              aria-label={t('specs.suggestions.review.rejectLabel')}
              aria-keyshortcuts={REVIEW_ARIA_KEYS.reject}
              title={t('specs.suggestions.review.withShortcut', { action: t('specs.suggestions.review.rejectLabel'), shortcut: shortcut('reject') })}
              onClick={() => props.onDecide('reject')}
              data-review-reject=""
            >
              {t('specs.suggestions.panel.reject')}
            </SecondaryButton>
          </>
        )}
        {empty && (
          <span className="inline-flex min-w-0 items-center gap-2 text-label-sm text-foreground/70" data-review-empty="">
            {complete && <CircleCheck aria-hidden className="size-4 shrink-0 text-accent" />}
            <span>
              {props.hidden > 0 && filtered ? t('specs.suggestions.review.noneMatch') : t('specs.suggestions.review.noneHere')}
              {noNext}
            </span>
          </span>
        )}
        {props.next !== null && !(empty && noNext) && (
          <span className="ms-auto flex min-w-0 items-center gap-1.5">
            {noNext || (
              <SecondaryButton
                className={`h-7 max-w-[14rem] gap-1 px-2 text-label-sm ${props.nextBusy ? OFF : ''}`}
                aria-disabled={props.nextBusy || undefined}
                aria-label={props.next.name ? t('specs.suggestions.review.nextDocumentTo', { name: props.next.name }) : t('specs.suggestions.review.nextDocument')}
                title={props.next.name ? t('specs.suggestions.review.nextDocumentTo', { name: props.next.name }) : undefined}
                onClick={props.onNextDocument}
                data-review-next-document=""
              >
                <span className="truncate">{t('specs.suggestions.review.nextDocument')}</span>
                <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0" />
              </SecondaryButton>
            )}
          </span>
        )}
        {complete && props.approveFile !== null && (
          <PrimaryButton className="h-7 px-2 text-label-sm" onClick={props.onApprove} data-review-approve="">
            {t('specs.approvals.actions.approveFile', { file: props.approveFile })}
          </PrimaryButton>
        )}
      </div>
      {(props.total > 0 || props.hidden > 0 || filtered) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-review-filters="">
          <InlineSelect id="spec-review-author" label={t('specs.suggestions.panel.author')} value={props.filters.author ?? ''} onChange={(v) => props.onFilter({ author: v === '' ? null : v, source: props.filters.source })} data={{ 'data-review-author': '' }}>
            <option value="">{t('specs.suggestions.panel.everyone')}</option>
            {props.options.authors.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </InlineSelect>
          <InlineSelect id="spec-review-source" label={t('specs.suggestions.panel.source')} value={props.filters.source ?? ''} onChange={(v) => props.onFilter({ author: props.filters.author, source: v === '' ? null : (v as SuggestionSource) })} data={{ 'data-review-source': '' }}>
            <option value="">{t('specs.suggestions.panel.allSources')}</option>
            {props.options.sources.map((s) => (
              <option key={s} value={s}>
                {t(SOURCE_BADGE_KEYS[s])}
              </option>
            ))}
          </InlineSelect>
          {props.filters.chat !== null && (
            <span className="flex items-center gap-1 text-label-sm" data-review-chat={props.filters.chat}>
              <span>{t('specs.suggestions.review.chatOnly')}</span>
              <SecondaryButton className="h-6 px-1.5 text-label-sm" onClick={props.onClearChat} data-review-chat-clear="">
                {t('specs.suggestions.panel.showAll')}
              </SecondaryButton>
            </span>
          )}
          {props.filters.drift !== null && (
            <span className="flex items-center gap-1 text-label-sm" data-review-drift={props.filters.drift}>
              <span>{t('specs.suggestions.review.driftOnly')}</span>
              <SecondaryButton className="h-6 px-1.5 text-label-sm" onClick={props.onClearDrift} data-review-drift-clear="">
                {t('specs.suggestions.panel.showAll')}
              </SecondaryButton>
            </span>
          )}
          {props.filters.job !== null && (
            <span className="flex items-center gap-1 text-label-sm" data-review-job={props.filters.job}>
              <span>{t('specs.suggestions.review.jobOnly')}</span>
              <SecondaryButton className="h-6 px-1.5 text-label-sm" onClick={props.onClearJob} data-review-job-clear="">
                {t('specs.suggestions.panel.showAll')}
              </SecondaryButton>
            </span>
          )}
        </div>
      )}
      {props.lockedFile && props.confirming && (
        <div className="flex flex-col gap-1.5 rounded-md border border-border p-2" role="group" aria-labelledby="spec-review-reopen" data-review-reopen="accept">
          <p id="spec-review-reopen" className="text-label-sm">
            {t('specs.suggestions.panel.reopenOnAccept', { file: props.lockedFile })}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <SecondaryButton className={`h-7 px-2 text-label-sm ${props.busy ? OFF : ''}`} aria-disabled={props.busy || undefined} autoFocus onClick={props.onConfirmed} data-review-reopen-yes="">
              {t('specs.suggestions.panel.reopenAndAccept')}
            </SecondaryButton>
            <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onCancel} data-review-reopen-no="">
              {t('specs.suggestions.panel.cancel')}
            </SecondaryButton>
          </div>
        </div>
      )}
      {props.error !== null && (
        <div role="alert" className="flex flex-wrap items-center gap-1.5 text-label-sm text-destructive" data-review-error={props.error}>
          <span>{t(props.error)}</span>
          {props.errorAction}
          {props.retryable && (
            <SecondaryButton className={`h-6 px-1.5 text-label-sm ${props.busy || props.nextBusy ? OFF : ''}`} aria-disabled={props.busy || props.nextBusy || undefined} onClick={props.onRetry} data-review-retry="">
              {t('specs.suggestions.panel.retry')}
            </SecondaryButton>
          )}
        </div>
      )}
      <div className="sr-only" role="status" data-review-announcement="">
        {props.announcement}
      </div>
    </section>
  )
}

/**
 * Scrolls a suggestion into the middle of the view. From the document (`select`), its text is selected there too, and
 * the editor keeps the focus; from the bar the focus stays in the bar and the outline shows it (a selection would open
 * the selection menu over the text at each step).
 */
export function selectSuggestion(editor: Editor | null, marks: MarksOf | undefined, select: boolean): void {
  if (!editor || editor.isDestroyed || !marks) return
  if (select) editor.chain().setTextSelection({ from: marks.from, to: marks.to }).focus().scrollIntoView().run()
  try {
    const at = editor.view.domAtPos(marks.from)
    const node = at.node.nodeType === 1 ? (at.node as HTMLElement) : at.node.parentElement
    node?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  } catch {
    // a position the view has not drawn yet: the selection is still set
  }
}

/** What Next document knows from an answer. */
function nextStateOf(answer: { documents: PendingSuggestionsDocument[]; total: number }, under: string): NextDocumentState & { under: string } {
  const doc = answer.documents[0]
  return { status: doc ? 'some' : 'none', name: doc ? documentName(doc) : null, total: answer.total, under }
}

/** The document Next document opened (for a while), so its bar takes the focus and shows its first suggestion. */
let arrival: { documentId: string; at: number } | null = null
const ARRIVAL_MS = 15_000

export interface ReviewBarDeps {
  client: Pick<PlatformClient, 'call'>
  records?: SuggestionRecords
  review?: ReviewStore
  /** Opens a page of the app (the shell's navigation). */
  navigate?: (href: string) => void
  mac?: boolean
}

export function ReviewBar({ ctx, deps }: { ctx: SpecDocumentContext; deps: ReviewBarDeps }) {
  const { t } = useTranslation()
  const { client } = deps
  const mac = deps.mac ?? isMac
  const editor = ctx.editor
  const records = useMemo(() => deps.records ?? suggestionRecordsFor(client, ctx.orgId, ctx.documentId), [client, ctx.documentId, ctx.orgId, deps.records])
  useSyncExternalStore(records.subscribe, records.version, records.version)
  const review = useReviewStore(ctx.documentId, deps.review)
  const { filters } = review
  const marks = useMarksInDocument(editor)
  const positions = useMemo(() => new Map([...marks].map(([id, m]) => [id, m.from])), [marks])
  const inDocument = useMemo(() => new Set(marks.keys()), [marks])
  const [decidedHere, setDecidedHere] = useState<ReadonlySet<string>>(new Set())
  const pending = inDocumentOrder(records.list(), positions).map((r) => withMarks(r, marks.get(r.id)))
  const list = reviewList(pending, filters, inDocument, decidedHere)
  const hidden = pending.filter((r) => !decidedHere.has(r.id)).length - list.length
  const [current, setCurrent] = useState<ReviewCurrent | null>(null)
  const index = currentIndex(list, current, positions)
  const shown: Suggestion | null = index >= 0 ? (list[index] ?? null) : null
  const found = filterOptions(pending, t)
  const options = optionsWithChosen(found, filters, review.authorName, t)
  const canDecide = useDecideRight(client, ctx) === 'yes'
  const documentName = useDocumentNames()
  const lockedFile = lockedFileOf(ctx, documentName)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState<{ id: string } | null>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  // Retry only where trying again can work: someone else's decision, an outdated suggestion or a lost right stay so
  const [error, setError] = useState<{ key: string; retry: (() => void) | null; id?: string } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const announce = useCallback((text: string) => {
    // the same words twice in a row are still read: clear first
    setAnnouncement('')
    requestAnimationFrame(() => {
      if (alive.current) setAnnouncement(text)
    })
  }, [])

  // shown while the document has suggestions, or the address names a filter (Next document's page), and from then on until
  // the document is approved
  const filtered = isFiltered(filters)
  const [shownOnce, setShownOnce] = useState(false)
  const visible = marks.size > 0 || filtered || (shownOnce && !ctx.locked)
  if (visible && !shownOnce) setShownOnce(true)

  // the outline of the suggestion shown
  const outline = useRef<ReviewCurrentView | null>(null)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const view = installReviewCurrent(editor)
    outline.current = view
    return () => {
      outline.current = null
      view.remove()
    }
  }, [editor])
  const shownId = shown?.id ?? null
  useEffect(() => {
    outline.current?.show(visible ? shownId : null)
  }, [editor, shownId, visible])

  // a caret or selection placed in a listed suggestion makes it the one shown (the panel's Show does this too)
  const latest = useRef({ list, marks })
  useEffect(() => {
    latest.current = { list, marks }
  })
  // a suggestion the caret is in before it is listed (one just typed, whose record comes after its marks): it becomes
  // the one shown once it is listed, so Alt+Backspace there rejects it
  const [caretIn, setCaretIn] = useState<string | null>(null)
  if (caretIn !== null && list.some((r) => r.id === caretIn)) {
    setCaretIn(null)
    setCurrent({ id: caretIn, from: positions.get(caretIn) ?? 0 })
  }
  useEffect(() => {
    if (!editor) return
    const follow = () => {
      if (editor.isDestroyed) return
      const pos = editor.state.selection.from
      // the marks as they are now (typing moves the caret before the hook reads the document again)
      const here = [...suggestionsIn(editor.state.doc)].filter(([, m]) => pos >= m.from && pos <= m.to)
      const listed = here.find(([id]) => latest.current.list.some((r) => r.id === id))
      if (listed) {
        const [id, m] = listed
        setCaretIn(null)
        setCurrent((c) => (c?.id === id ? c : { id, from: m.from }))
        return
      }
      setCaretIn(here[0]?.[0] ?? null)
    }
    editor.on('selectionUpdate', follow)
    return () => {
      editor.off('selectionUpdate', follow)
    }
  }, [editor])

  const show = useCallback(
    (record: Suggestion, focus: boolean) => {
      const m = latest.current.marks.get(record.id)
      setCurrent({ id: record.id, from: m?.from ?? positions.get(record.id) ?? 0 })
      selectSuggestion(editor, m, focus)
    },
    [editor, positions],
  )

  const step = useCallback(
    (delta: 1 | -1, focus: boolean) => {
      if (list.length === 0) {
        announce(t('specs.suggestions.review.noneHere'))
        return
      }
      // before anything was shown, Previous shows the first (outlined, but maybe out of view)
      const to = current === null && delta < 0 ? index : stepIndex(list.length, index, delta)
      if (to === null) {
        announce(t(delta > 0 ? 'specs.suggestions.review.atLast' : 'specs.suggestions.review.atFirst'))
        return
      }
      const target = list[to]!
      // an error was about the suggestion shown before (its Retry would decide that one)
      setError(null)
      show(target, focus)
      announce(describeForReview(target, to, list.length, t))
    },
    [announce, current, index, list, show, t],
  )

  const decide = useCallback(
    (decision: Decision, focus: boolean, target: Suggestion | null = shown, confirmed = false) => {
      if (!canDecide || busy || target === null) return
      if (decision === 'accept' && lockedFile && !confirmed) {
        // the confirmation takes the focus; it goes back where it was when the confirmation closes
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        setConfirming({ id: target.id })
        return
      }
      setConfirming(null)
      const at = list.findIndex((r) => r.id === target.id)
      const following = at >= 0 ? afterDecision(list, at) : null
      const rest = list.filter((r) => r.id !== target.id)
      setBusy(true)
      setError(null)
      void (async () => {
        try {
          await client.call(decision === 'accept' ? 'specs.suggestions.accept' : 'specs.suggestions.reject', { params: { orgId: ctx.orgId, suggestionId: target.id } })
          if (!alive.current) return
          setDecidedHere((d) => new Set([...d, target.id]))
          const done = t(decision === 'accept' ? 'specs.suggestions.review.accepted' : 'specs.suggestions.review.rejected')
          if (following) {
            show(following, focus)
            announce(`${done} ${describeForReview(following, rest.findIndex((r) => r.id === following.id), rest.length, t)}`)
          } else {
            announce(`${done} ${t('specs.suggestions.review.noneLeft')}`)
          }
        } catch (err) {
          if (!alive.current) return
          const key = decisionErrorKey(err)
          setError({ key, id: target.id, retry: RETRYABLE_ERRORS.has(key) ? () => decide(decision, false, target, true) : null })
        } finally {
          if (alive.current) setBusy(false)
          void records.refresh()
        }
      })()
    },
    [announce, busy, canDecide, client, ctx.orgId, list, lockedFile, records, show, shown, t],
  )

  // Next document: the first one after this, under the filters, read again when they change
  const place: ChatPlace | null = useMemo(() => {
    if (typeof window === 'undefined') return null
    const p = projectOfPath(window.location.pathname)
    return p ? { orgSlug: p.orgSlug, projectKey: p.key } : null
  }, [])
  const nextAllowed = !ctx.shared && !ctx.part && place !== null
  const filtersKey = filtersKeyOf(filters)
  const [next, setNext] = useState<(NextDocumentState & { under: string }) | null>(null)
  const [nextBusy, setNextBusy] = useState(false)
  const readNext = useCallback(
    () => client.call('specs.suggestions.pendingDocuments', { params: { orgId: ctx.orgId, projectId: ctx.projectId }, query: pendingDocumentsQuery(filters, ctx.documentId) }),
    [client, ctx.documentId, ctx.orgId, ctx.projectId, filters],
  )
  useEffect(() => {
    if (!nextAllowed || !visible) return
    let current = true
    readNext().then(
      (answer) => {
        if (current) setNext(nextStateOf(answer, filtersKey))
      },
      () => {
        if (current) setNext({ status: 'unknown', name: null, total: 0, under: filtersKey })
      },
    )
    return () => {
      current = false
    }
  }, [filtersKey, nextAllowed, readNext, visible])
  const navigate = deps.navigate ?? navigateShell
  const goNext = useCallback(() => {
    if (nextBusy || place === null) return
    setNextBusy(true)
    setError(null)
    void (async () => {
      try {
        const answer = await readNext()
        if (!alive.current) return
        setNext(nextStateOf(answer, filtersKey))
        const doc = answer.documents[0]
        if (!doc) {
          announce(t('specs.suggestions.review.noNextDocument'))
          return
        }
        const href = nextDocumentHref(doc, place, filters)
        if (href === null) {
          setError({ key: 'specs.suggestions.review.nextDocumentFailed', retry: () => goNext() })
          return
        }
        arrival = { documentId: doc.documentId, at: Date.now() }
        navigate(href)
      } catch {
        if (alive.current) setError({ key: 'specs.suggestions.review.nextDocumentFailed', retry: () => goNext() })
      } finally {
        if (alive.current) setNextBusy(false)
      }
    })()
  }, [announce, filters, filtersKey, navigate, nextBusy, place, readNext, t])

  // arriving from Next document: the bar takes the focus and shows the first suggestion once it is listed
  const bar = useRef<HTMLDivElement>(null)
  const first = list[0] ?? null
  useEffect(() => {
    if (arrival === null || arrival.documentId !== ctx.documentId || first === null || !editor) return
    const fresh = Date.now() - arrival.at < ARRIVAL_MS
    arrival = null
    if (!fresh) return
    show(first, false)
    bar.current?.querySelector<HTMLElement>('[data-review-bar]')?.focus()
    announce(describeForReview(first, 0, list.length, t))
  }, [announce, ctx.documentId, editor, first, list.length, show, t])

  // the keys, while the focus is in the bar or the document
  const keys = useRef<(key: ReviewKey, inDocument: boolean, event: KeyboardEvent) => boolean>(() => false)
  useEffect(() => {
    keys.current = (key, inDoc) => {
      if (!visible) return false
      const m = shown ? marks.get(shown.id) : undefined
      const sel = editor && !editor.isDestroyed ? editor.state.selection : null
      const inShown = !!(m && sel && sel.from >= m.from && sel.to <= m.to)
      if (key === 'accept' || key === 'reject') {
        if (!canDecide || shown === null || (inDoc && !inShown)) return false
        decide(key, inDoc)
        return true
      }
      // on a Mac, ⌥[ and ⌥] type “ and ‘ in a document that can be typed in: there they move only from a suggestion
      if (inDoc && mac && ctx.mode !== 'viewing' && !inShown) return false
      step(key === 'next' ? 1 : -1, inDoc)
      return true
    }
  })
  useEffect(() => {
    if (!editor) return
    const onKey = (event: KeyboardEvent) => {
      const key = reviewKeyOf(event)
      if (key === null || event.defaultPrevented) return
      const target = event.target instanceof Node ? event.target : null
      if (target === null || editor.isDestroyed) return
      const inDoc = editor.view.dom.contains(target)
      if (!inDoc && !bar.current?.contains(target)) return
      if (keys.current(key, inDoc, event)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [editor])

  /** After the confirmation closes: the focus goes back where it was, else to the bar's button of the decision. */
  function focusBack(back: HTMLElement | null, decision: Decision) {
    returnFocus.current = null
    requestAnimationFrame(() => {
      const target = back?.isConnected ? back : bar.current?.querySelector<HTMLElement>(decision === 'accept' ? '[data-review-accept]' : '[data-review-reject]')
      target?.focus()
    })
  }

  // read again after the last decision: the workflow bar's read then says whether the person may approve
  const { state: approvals } = useSpecApprovals(client, ctx.orgId, ctx.shared || ctx.part ? null : ctx.specId)
  const phase = approvals?.status === 'ready' ? approvals.value.phases.find((p) => p.documentId === ctx.documentId) : undefined
  const approvePhase = phase?.state === 'current' && phase.mayApprove && !phase.starter ? phase.phase : null

  if (!visible) return null
  return (
    <div ref={bar} className="contents">
      <ReviewBarView
        index={index}
        total={list.length}
        hidden={hidden}
        filters={filters}
        options={options}
        canDecide={canDecide}
        busy={busy}
        mac={mac}
        lockedFile={lockedFile}
        confirming={confirming !== null && confirming.id === shownId}
        error={error?.key ?? null}
        errorAction={error?.id ? <WriteRequestLink errorKey={error.key} suggestionIds={[error.id]} documentId={ctx.documentId} /> : null}
        retryable={error?.retry != null}
        announcement={announcement}
        next={nextAllowed ? (next !== null && next.under === filtersKey ? next : { status: 'unknown', name: null, total: 0 }) : null}
        nextBusy={nextBusy}
        approveFile={approvePhase ? documentName(approvePhase) : null}
        onApprove={() => {
          if (approvePhase && ctx.specId) requestApprove(ctx.specId, approvePhase)
        }}
        onStep={(delta) => step(delta, false)}
        started={current !== null}
        onDecide={(decision) => decide(decision, false)}
        onConfirmed={() => {
          const back = returnFocus.current
          const fromDocument = !!(back && editor && !editor.isDestroyed && editor.view.dom.contains(back))
          decide('accept', fromDocument, shown, true)
          if (!fromDocument) focusBack(back, 'accept')
        }}
        onCancel={() => {
          setConfirming(null)
          focusBack(returnFocus.current, 'accept')
        }}
        onFilter={(f) => {
          review.store.set({ author: f.author, source: f.source }, f.author === null ? null : (options.authors.find((a) => a.id === f.author)?.name ?? null))
          setCurrent(null)
          setConfirming(null)
        }}
        onClearChat={() => review.store.set({ chat: null })}
        onClearDrift={() => review.store.set({ drift: null })}
        onClearJob={() => review.store.set({ job: null })}
        onNextDocument={goNext}
        onRetry={() => error?.retry?.()}
      />
    </div>
  )
}
