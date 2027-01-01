/**
 * What people said in a theme (FDB-2): the words quoted from each message, or how the message begins, with where it came from. An
 * alarm from production (BTN-4) nobody said: it stands with its title, and how often it came. A message can be dragged onto another theme, moved with its menu, or chosen together with others.
 *
 * All of it was written outside the organisation: it is shown as text.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDraggable } from '@dnd-kit/core'
import { ArrowRightLeft, ExternalLink, GripVertical, ListChecks, Quote, Siren, Undo2 } from 'lucide-react'
import type { ThemeReport } from '@nexgile/platform-client'
import { relativeTime } from '../../../cloud/agents/relative-time'
import { formatDateTime, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import type { PagedListSnapshot } from '../../../settings/components/paged-list'
import type { RowAction } from '../../components/ListRow'
import { ShellLink, SkeletonRows } from '../../components/parts'
import { SPECS_LINK_ACTION } from '../../components/specs-styles'
import { useStandAtLastRead } from '../../components/walk/last-read'
import { feedbackItemPath, themePath } from '../../paths'
import { comesWords } from '../alarm-model'
import { feedbackProblem } from '../model'
import { FeedbackProblemNotice } from '../parts'
import { searchOfList } from '../walk'
import { fromWords, isLong } from './model'
import { movableReport, type Movable } from './moves'
import { DeskCard, DotsMenu } from './parts'

function SaidWords({ words, isCut }: { words: string; isCut: boolean }) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const folds = isLong(words)
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      <blockquote className={`max-w-full whitespace-pre-line wrap-anywhere text-label ${folds && !isOpen ? 'line-clamp-4' : ''}`} dir="auto" data-desk-words="">{t(isCut ? 'specs.feedback.desk.said.cut' : 'specs.feedback.desk.said.quote', { words })}</blockquote>
      {folds && <button type="button" className={`${SPECS_LINK_ACTION} text-label-sm`} aria-expanded={isOpen} onClick={() => setIsOpen((is) => !is)} data-desk-unfold="">{t(isOpen ? 'specs.feedback.desk.said.less' : 'specs.feedback.desk.said.more')}</button>}
    </div>
  )
}

export interface SaidProps {
  orgSlug: string
  projectKey: string
  themeId: string
  /** The theme in the address of a message (`THM-3`): the steps to the next one go through this list (EAS-3). */
  themeKey: string
  now: number
  canTriage: boolean
  chosen: ReadonlyMap<string, Movable>
  saving: ReadonlySet<string>
  onChoose(item: Movable, isChosen: boolean): void
  onMove(items: readonly Movable[]): void
  onTakeOut(item: Movable): void
  onRemoveQuotes(report: ThemeReport): void
}

function Report({ report, ...props }: SaidProps & { report: ThemeReport }) {
  const { t, i18n } = useTranslation()
  const { orgSlug, projectKey, canTriage, now } = props
  const item = movableReport(report, props.themeId)
  const isSaving = props.saving.has(report.id)
  // one that stands in another theme and is only quoted here belongs there
  const isMovable = canTriage && report.inTheme
  const drag = useDraggable({ id: report.id, data: { item }, disabled: !isMovable || isSaving })
  const href = feedbackItemPath(orgSlug, projectKey, report.key, searchOfList({ of: 'theme', themeKey: props.themeKey }))
  const actions: RowAction[] = [
    { id: 'open', label: t('specs.feedback.desk.said.open', { key: report.key }), icon: ExternalLink, href },
    ...(isMovable ? [{ id: 'move', label: t('specs.feedback.desk.move.other'), icon: ArrowRightLeft, run: () => props.onMove([item]) }, { id: 'select', label: t('specs.feedback.desk.move.select'), icon: ListChecks, run: () => props.onChoose(item, true) }, { id: 'take-out', label: t('specs.feedback.desk.move.takeOut'), icon: Undo2, run: () => props.onTakeOut(item) }] : []),
    ...(canTriage && report.quoteIds.length > 0 ? [{ id: 'remove-quotes', label: t('specs.feedback.desk.said.removeQuotes', { count: report.quoteIds.length }), icon: Quote, danger: true, apart: true, run: () => props.onRemoveQuotes(report) }] : []),
  ]
  const isChosen = props.chosen.has(report.id)
  const isAlarm = report.source === 'alarm'
  return (
    <li
      ref={drag.setNodeRef}
      className={`group/row relative flex min-w-0 items-start gap-2 py-3 ${drag.isDragging ? 'opacity-40' : isSaving ? 'opacity-60' : ''}`}
      aria-busy={isSaving || undefined}
      data-desk-report={report.key}
    >
      {/* the words themselves are for reading and copying, so only this drags; the keyboard has the menu */}
      {isMovable && (
        <span {...drag.listeners} aria-hidden="true" className="absolute top-3.5 -left-3.5 cursor-grab touch-none text-secondary opacity-0 group-hover/row:opacity-100 pointer-coarse:hidden" title={t('specs.feedback.desk.move.drag')} data-desk-grip={report.key}>
          <GripVertical className="size-3.5" />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {isAlarm && <p className="flex min-w-0 items-start gap-1.5 text-label" data-desk-alarm=""><Siren aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" /><span className="min-w-0 wrap-anywhere" dir="auto">{report.title}</span></p>}
        {(!isAlarm || report.quoted) && report.words.map((words, n) => <SaidWords key={report.quoteIds[n] ?? n} words={words} isCut={!report.quoted && report.cut} />)}
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-label-sm text-secondary">
          <span className="min-w-0 wrap-anywhere" dir="auto" data-desk-from="">{fromWords(report, t)}<span aria-hidden="true">&nbsp;·</span></span>
          <span className="whitespace-nowrap"><ShellLink href={href} className="rounded-sm font-mono underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent">{report.key}</ShellLink><span aria-hidden="true">&nbsp;·</span></span>
          {isAlarm ? <time dateTime={report.lastAt} title={formatDateTime(report.lastAt)}>{comesWords(report, now, i18n.language, t)}</time> : <time dateTime={report.createdAt} title={formatDateTime(report.createdAt)}>{relativeTime(report.createdAt, now, i18n.language)}{report.times > 1 && <span aria-hidden="true">&nbsp;·</span>}</time>}
          {!isAlarm && report.times > 1 && <span>{t('specs.feedback.desk.said.times', { count: report.times, n: formatNumber(report.times) })}</span>}
        </p>
        {report.fixedIn !== null && <p className="text-label-sm text-success" dir="auto" data-desk-fixed-in="">{t('specs.feedback.desk.said.fixedIn', { version: report.fixedIn })}</p>}
      </div>
      {isMovable && (
        <input
          type="checkbox"
          className={`mt-2 size-4 shrink-0 pointer-coarse:me-2.5 ${isChosen || props.chosen.size > 0 ? '' : 'opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100 finger:opacity-100'}`}
          checked={isChosen}
          disabled={isSaving}
          aria-label={t('specs.feedback.bulk.tick', { key: report.key })}
          onChange={(event) => props.onChoose(item, event.target.checked)}
          data-desk-choose={report.key}
        />
      )}
      <DotsMenu label={t('specs.rows.menuOf', { name: report.key })} actions={actions} isBusy={isSaving} isQuiet data-desk-report-menu={report.key} />
    </li>
  )
}

export function WhatPeopleSaid({ list, total, onMore, onRetry, ...props }: SaidProps & { list: PagedListSnapshot<ThemeReport>; total: number; onMore(): void; onRetry(): void }) {
  const { t } = useTranslation()
  const problem = list.error ? feedbackProblem(list.error) : null
  useStandAtLastRead({
    list: themePath(props.orgSlug, props.projectKey, props.themeKey),
    rows: list.status === 'ready' && !list.loadingMore ? list.items.map((report) => report.key) : null,
    hasMore: list.hasMore,
    onMore,
    linkOf: (key) => document.querySelector<HTMLElement>(`[data-desk-report="${CSS.escape(key)}"] a[href]`),
  })
  return (
    <DeskCard id="desk-said" title={t('specs.feedback.desk.said.title')} data-desk-said={String(total)}>
      {list.status === 'loading' ? (
        <SkeletonRows rows={3} label={t('specs.feedback.desk.said.loading')} />
      ) : list.items.length === 0 && !problem ? (
        <p className="text-label-sm text-secondary" data-desk-said-none="">{t(props.canTriage ? 'specs.feedback.desk.said.none' : 'specs.feedback.desk.said.noneRead')}</p>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
          {list.items.map((report) => <Report key={report.id} report={report} {...props} />)}
        </ul>
      )}
      <FeedbackProblemNotice problem={problem} onRetry={onRetry} />
      {list.hasMore && <SecondaryButton className="self-start text-label-sm" onClick={onMore} disabled={list.loadingMore} data-desk-said-more="">{t(list.loadingMore ? 'specs.feedback.inbox.loadingMore' : 'specs.feedback.desk.said.rest', { count: Math.max(1, total - list.items.length), n: formatNumber(Math.max(1, total - list.items.length)) })}</SecondaryButton>}
    </DeskCard>
  )
}
