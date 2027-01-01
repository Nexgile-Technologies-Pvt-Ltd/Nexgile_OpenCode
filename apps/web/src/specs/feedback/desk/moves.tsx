/**
 * Moving messages into a theme, into another one, or out of it (FDB-2): with the menu, several at once, or by dragging them onto a
 * theme of the list. Each is changed with the version the person saw: one that somebody changed meanwhile stays where it is and
 * is counted. What was moved can be taken back while the page is open.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert, X } from 'lucide-react'
import { FEEDBACK_LIMITS, type FeedbackStatus, type FeedbackSummary, type Theme, type ThemeReport, type UpdateFeedbackBody } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { SPECS_FIELD, SPECS_LINK_ACTION } from '../../components/specs-styles'
import { useRequestKey } from '../../hooks/useRequestKey'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { feedbackProblem, type FeedbackProblem } from '../model'
import { FeedbackProblemNotice } from '../parts'
import { ThemeOptions } from '../ThemeOptions'
import { growingThemes } from './model'

/** A message as it can be moved: where it is, and the version that the person saw. */
export interface Movable {
  id: string
  key: string
  title: string
  updatedAt: string
  themeId: string | null
  status: FeedbackStatus
}

export const movableItem = (item: FeedbackSummary): Movable => ({ id: item.id, key: item.key, title: item.title, updatedAt: item.updatedAt, themeId: item.theme?.id ?? null, status: item.status })
export const movableReport = (report: ThemeReport, themeId: string): Movable => ({ id: report.id, key: report.key, title: report.title, updatedAt: report.updatedAt, themeId, status: report.status as FeedbackStatus })

export type MoveTarget = Pick<Theme, 'id' | 'key'> | null

export interface MoveResult {
  moved: number
  conflicts: number
  failed: number
  /** Where they are now; null: in no theme. */
  to: MoveTarget
  what: 'moved' | 'closed' | 'declined' | 'changed' | 'undone'
  problem: FeedbackProblem | null
  /** The moved ones as they are now, each with where it was. */
  undo: Movable[]
}

export interface Moves {
  saving: ReadonlySet<string>
  result: MoveResult | null
  /** Each answers what became of it; null: nothing was sent. */
  move(items: readonly Movable[], to: MoveTarget): Promise<MoveResult | null>
  /** Marks them as declined: nobody has to sort them any more. */
  decline(items: readonly Movable[]): Promise<MoveResult | null>
  /** Marks them as done. */
  close(items: readonly Movable[]): Promise<MoveResult | null>
  /** One was changed elsewhere on the page, and the page went on to another (EAS-3): it is said, and can be taken back, as if it was moved here. */
  tell(before: Movable, updatedAt: string): void
  undo(): Promise<MoveResult | null>
  dismiss(): void
}

const NOTHING: ReadonlySet<string> = new Set()

type Change = Pick<UpdateFeedbackBody, 'themeId' | 'status'>
/** What leaves its theme is to be sorted again, unless somebody planned or finished it already. */
export const changeOfMove = (item: Movable, to: MoveTarget): Change => (to ? { themeId: to.id } : { themeId: null, ...(item.status === 'triaged' ? { status: 'new' } : {}) })
/** Back to where it was, and as it was. A duplicate stays one: its status needs the message it repeats. */
export const changeOfUndo = (item: Movable): Change => ({ themeId: item.themeId, ...(item.status === 'duplicate' ? {} : { status: item.status }) })

/** Changes one after the other, each with the version the person saw; one that cannot be changed holds up no other. */
export async function changeEach(client: SpecsClient, orgId: string, items: readonly Movable[], change: (item: Movable) => Change): Promise<Pick<MoveResult, 'moved' | 'conflicts' | 'failed' | 'problem' | 'undo'>> {
  const outcome = { moved: 0, conflicts: 0, failed: 0, problem: null as FeedbackProblem | null, undo: [] as Movable[] }
  for (const item of items) {
    try {
      const { item: stored } = await client.call('specs.feedback.update', { params: { orgId, itemId: item.id }, body: { ...change(item), updatedAt: item.updatedAt } })
      outcome.moved++
      outcome.undo.push({ ...item, updatedAt: stored.updatedAt })
    } catch (error) {
      const problem = feedbackProblem(error)
      if (problem.conflict || problem.gone) outcome.conflicts++
      else {
        outcome.failed++
        outcome.problem ??= problem
      }
    }
  }
  return outcome
}

export function useMoves(client: SpecsClient, orgId: string, onMoved: () => void): Moves {
  const [saving, setSaving] = useState<ReadonlySet<string>>(NOTHING)
  const [result, setResult] = useState<MoveResult | null>(null)
  const isBusy = useRef(false)
  const changed = useRef(onMoved)
  changed.current = onMoved

  const send = useCallback(
    async (items: readonly Movable[], what: MoveResult['what'], to: MoveTarget, change: (item: Movable) => Change): Promise<MoveResult | null> => {
      if (isBusy.current || items.length === 0) return null
      isBusy.current = true
      setResult(null)
      setSaving(new Set(items.map((item) => item.id)))
      const outcome = await changeEach(client, orgId, items, change)
      isBusy.current = false
      setSaving(NOTHING)
      const result = { ...outcome, to, what }
      setResult(result)
      changed.current()
      return result
    },
    [client, orgId],
  )
  const move = useCallback((items: readonly Movable[], to: MoveTarget) => send(items.filter((item) => item.themeId !== (to?.id ?? null)), 'moved', to, (item) => changeOfMove(item, to)), [send])
  const decline = useCallback((items: readonly Movable[]) => send(items, 'declined', null, () => ({ status: 'declined' })), [send])
  const close = useCallback((items: readonly Movable[]) => send(items, 'closed', null, () => ({ status: 'done' })), [send])
  const tell = useCallback((before: Movable, updatedAt: string) => setResult({ moved: 1, conflicts: 0, failed: 0, problem: null, to: null, what: 'changed', undo: [{ ...before, updatedAt }] }), [])
  // a message goes back to where it was; the ones of one move may come from different themes
  const undo = useCallback(async () => (result ? send(result.undo, 'undone', null, changeOfUndo) : null), [result, send])
  const dismiss = useCallback(() => setResult(null), [])
  return { saving, result, move, decline, close, tell, undo, dismiss }
}

/** Time to read it and to press Undo. Whoever is at it, with the pointer or the keyboard, has as much again. */
const STANDS_FOR_MS = 10_000

/** What became of a move, at the lower edge of the page: the list above it stays where it is, ready for the next one. */
export function MoveNotice({ moves }: { moves: Moves }) {
  const { t } = useTranslation()
  const { result, dismiss } = moves
  const place = useRef<HTMLDivElement>(null)
  // the row that was moved is gone, and the focus with it
  useEffect(() => {
    if (result && isFocusLost()) place.current?.focus({ preventScroll: true })
  }, [result])
  // what went well stands over the page for a while only; what did not go stays until somebody has read it
  const isFine = result !== null && result.conflicts + result.failed === 0
  useEffect(() => {
    if (!isFine) return
    const timer = setInterval(() => {
      if (!place.current?.matches(':hover, :focus-visible, :has(:focus-visible)')) dismiss()
    }, STANDS_FOR_MS)
    return () => clearInterval(timer)
  }, [isFine, result, dismiss])
  if (!result) return null
  const { moved, conflicts, failed, to, what } = result
  const parts = [
    moved > 0 && (what === 'undone' ? t('specs.feedback.desk.move.undone', { count: moved }) : what === 'declined' ? t('specs.feedback.desk.move.declined', { count: moved }) : what === 'closed' ? t('specs.feedback.desk.move.closed', { count: moved }) : what === 'changed' ? t('specs.feedback.desk.move.changed', { key: result.undo[0]?.key ?? '' }) : to ? t('specs.feedback.desk.move.moved', { count: moved, theme: to.key }) : t('specs.feedback.desk.move.takenOut', { count: moved })),
    conflicts > 0 && t('specs.feedback.desk.move.conflicts', { count: conflicts }),
    failed > 0 && t('specs.feedback.desk.move.failed', { count: failed }),
  ].filter(Boolean)
  return (
    <div ref={place} tabIndex={-1} className="pointer-events-auto flex max-w-2xl min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised px-4 py-2 text-label-sm shadow-elev-2 outline-none" data-desk-moved={moved}>
      <div className="flex min-w-0 items-center gap-3">
        {conflicts + failed > 0 && <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-info" />}
        <p className="min-w-0 flex-1 wrap-anywhere">{parts.join(' ')}</p>
        {moved > 0 && what !== 'undone' && <button type="button" className={`${SPECS_LINK_ACTION} shrink-0 pointer-coarse:min-h-11`} onClick={() => void moves.undo()} data-desk-undo="">{t('specs.feedback.desk.move.undo')}</button>}
        <button type="button" aria-label={t('specs.feedback.desk.move.dismiss')} className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11" onClick={moves.dismiss} data-desk-dismiss=""><X aria-hidden="true" className="size-4" /></button>
      </div>
      <FeedbackProblemNotice problem={result.problem} />
    </div>
  )
}

/** Where messages can go: any theme that is not archived, but not the one they all are in; out of their theme only when one is in one. */
export function moveChoices(items: readonly Movable[], themes: readonly Theme[]): { growing: Theme[]; others: Theme[]; canLeave: boolean } {
  const from = new Set(items.map((item) => item.themeId))
  const offered = themes.filter((theme) => theme.status !== 'archived' && !(from.size === 1 && from.has(theme.id)))
  const growing = growingThemes(offered, serverNow())
  return { growing, others: offered.filter((theme) => !growing.includes(theme)), canLeave: [...from].some((one) => one !== null) }
}

/** Which theme: one that is there, or a new one with a name. */
export function MoveDialog({ items, themes, client, orgId, projectId, onMove, onClose }: { items: readonly Movable[]; themes: readonly Theme[]; client: SpecsClient; orgId: string; projectId: string; onMove(to: MoveTarget): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { growing, others, canLeave } = moveChoices(items, themes)
  const [to, setTo] = useState(growing.length > 0 ? '' : 'new')
  const [title, setTitle] = useState(items.length === 1 ? items[0]!.title.slice(0, FEEDBACK_LIMITS.titleChars) : '')
  const [isBusy, setIsBusy] = useState(false)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const keyFor = useRequestKey()
  const isReady = to === 'new' ? title.trim() !== '' : to !== ''
  return (
    <SettingsDialog
      title={t('specs.feedback.desk.move.title', { count: items.length })}
      name="move-feedback"
      busy={isBusy}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault()
        if (isBusy || !isReady) return
        if (to === 'none') return onMove(null)
        const theme = themes.find((one) => one.id === to)
        if (theme) return onMove(theme)
        setIsBusy(true)
        setProblem(null)
        client.call('specs.themes.create', { params: { orgId, projectId }, body: { title: title.trim() } }, { idempotencyKey: keyFor(title.trim()) }).then(
          (answer) => onMove(answer.theme),
          (error: unknown) => {
            setIsBusy(false)
            setProblem(feedbackProblem(error))
          },
        )
      }}
      actions={
        <>
          <SecondaryButton type="button" onClick={onClose} disabled={isBusy}>{t('specs.feedback.new.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy || !isReady} aria-busy={isBusy || undefined} data-desk-move-give="">{t('specs.feedback.desk.move.give')}</PrimaryButton>
        </>
      }
    >
      {items.length === 1 && <p className="text-label-sm text-secondary wrap-anywhere" dir="auto">{items[0]!.title}</p>}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-to`} className="text-label-sm font-medium">{t('specs.feedback.field.theme')}</label>
        <select id={`${id}-to`} className={SPECS_FIELD} value={to} disabled={isBusy} onChange={(event) => setTo(event.target.value)} data-desk-move-to="">
          <option value="" disabled>{t('specs.feedback.desk.move.choose')}</option>
          {growing.length > 0 && <optgroup label={t('specs.feedback.desk.themes.title')}><ThemeOptions themes={growing} /></optgroup>}
          {others.length > 0 && <optgroup label={t('specs.feedback.desk.move.others')}><ThemeOptions themes={others} /></optgroup>}
          <option value="new">{t('specs.feedback.desk.move.new')}</option>
          {canLeave && <option value="none">{t('specs.feedback.desk.move.none')}</option>}
        </select>
      </div>
      {to === 'new' && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-title`} className="text-label-sm font-medium">{t('specs.feedback.desk.move.newTitle')}</label>
          <input id={`${id}-title`} className={SPECS_FIELD} value={title} maxLength={FEEDBACK_LIMITS.titleChars} disabled={isBusy} aria-describedby={`${id}-title-hint`} onChange={(event) => setTitle(event.target.value)} data-desk-move-title="" />
          <p id={`${id}-title-hint`} className="text-label-sm text-foreground/70">{t('specs.feedback.themes.titleHint')}</p>
        </div>
      )}
      <FeedbackProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
