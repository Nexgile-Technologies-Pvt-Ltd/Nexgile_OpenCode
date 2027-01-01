/**
 * The left side of the Feedback screen (FDB-2): the themes that people write about, those that grew most this week first, and the
 * messages that nobody sorted yet. A message is dragged onto a theme, or moved with its menu or together with others. Below it
 * stands whether the agent sorts what comes in.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDraggable, useDroppable } from '@dnd-kit/core'
import { AppWindow, ArrowRightLeft, ClipboardList, Headset, ListChecks, Mail, Plug, Siren, UserRound, X, Zap, type LucideIcon } from 'lucide-react'
import type { FeedbackSource, FeedbackSummary, Theme } from '@nexgile/platform-client'
import { relativeTime } from '../../../cloud/agents/relative-time'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import type { PagedListSnapshot } from '../../../settings/components/paged-list'
import { useKeptOpen } from '../../../shell/kept-place'
import type { RowAction } from '../../components/ListRow'
import { useKeptRoom } from '../../components/kept-room'
import { ShellLink, SkeletonRows } from '../../components/parts'
import { SPECS_LINK_ACTION } from '../../components/specs-styles'
import { automationRunsPath, automationsPath, feedbackItemPath, themePath } from '../../paths'
import { alarmLine } from '../alarm-model'
import { HourLine } from '../FromProduction'
import { feedbackProblem, SOURCE_KEYS } from '../model'
import { FeedbackProblemNotice } from '../parts'
import { growingThemes, peopleWords, themeChip, THEMES_SHOWN } from './model'
import { movableItem, type Movable } from './moves'
import { DeskChip, DotsMenu } from './parts'

/** By which way a message came. Support desks and other systems send through the API. */
const WAY_ICONS: Readonly<Record<FeedbackSource, LucideIcon>> = { web_form: ClipboardList, application: AppWindow, api: Headset, mcp: Plug, member: UserRound, alarm: Siren, email: Mail }

export interface DeskPlace {
  orgSlug: string
  projectKey: string
}

export interface DeskListProps {
  place: DeskPlace
  /** Null while they are on their way. */
  themes: readonly Theme[] | null
  themesProblem: ReturnType<typeof feedbackProblem> | null
  news: PagedListSnapshot<FeedbackSummary>
  /** The theme or the message that is open beside the list. */
  openKey: string | null
  canTriage: boolean
  now: number
  chosen: ReadonlyMap<string, Movable>
  saving: ReadonlySet<string>
  /** Whether the agent sorts what comes in; null: not known, and nothing is said. */
  sorts: 'on' | 'paused' | 'off' | null
  /** How many of its proposals wait for a person's yes. */
  sortsWaiting?: number
  onChoose(item: Movable, isChosen: boolean): void
  onMove(items: readonly Movable[]): void
  onDecline(item: Movable): void
  onMoreNews(): void
  onRetry(): void
}

const ROW = 'group/row relative flex min-w-0 rounded-lg'
const OPEN = 'bg-accent-tint'
const HEADING = 'px-3 text-caption font-medium text-secondary'

function ThemeRow({ theme, place, isOpen, canTriage, now }: { theme: Theme; place: DeskPlace; isOpen: boolean; canTriage: boolean; now: number }) {
  const { t } = useTranslation()
  const drop = useDroppable({ id: `theme:${theme.id}`, data: { theme }, disabled: !canTriage })
  return (
    <li ref={drop.setNodeRef} className={`${ROW} ${drop.isOver ? 'bg-accent-tint ring-2 ring-accent' : isOpen ? OPEN : 'hover:bg-fill-hover'}`} data-desk-theme={theme.key} data-desk-over={drop.isOver ? '' : undefined}>
      <ShellLink href={themePath(place.orgSlug, place.projectKey, theme.key)} aria-current={isOpen ? 'page' : undefined} className="flex min-w-0 flex-1 flex-col gap-1 rounded-lg px-3 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent">
        <span className="line-clamp-2 text-label font-medium wrap-anywhere" dir="auto" title={theme.title}>{theme.title}</span>
        <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 text-label-sm text-secondary">
          <span className="shrink-0" data-desk-people="">{peopleWords(theme, t)}</span>
          <DeskChip chip={themeChip(theme, now)} data-desk-cover="" />
        </span>
      </ShellLink>
    </li>
  )
}

function NewRow({ item, props, hasBoxes }: { item: FeedbackSummary; props: DeskListProps; hasBoxes: boolean }) {
  const { t, i18n } = useTranslation()
  const { place, canTriage, chosen, now } = props
  const movable = movableItem(item)
  const isSaving = props.saving.has(item.id)
  const isChosen = chosen.has(item.id)
  const drag = useDraggable({ id: item.id, data: { item: movable }, disabled: !canTriage || isSaving })
  const Icon = WAY_ICONS[item.source]
  const actions: RowAction[] = [
    { id: 'move', label: t('specs.feedback.desk.move.into'), icon: ArrowRightLeft, run: () => props.onMove([movable]) },
    { id: 'select', label: t('specs.feedback.desk.move.select'), icon: ListChecks, run: () => props.onChoose(movable, true) },
    { id: 'decline', label: t('specs.feedback.desk.move.decline'), icon: X, apart: true, run: () => props.onDecline(movable) },
  ]
  return (
    <li
      ref={drag.setNodeRef}
      {...(canTriage ? drag.listeners : {})}
      className={`${ROW} items-start gap-1 pr-1 ${props.openKey === item.key ? OPEN : 'hover:bg-fill-hover'} ${drag.isDragging ? 'opacity-40' : isSaving ? 'opacity-60' : ''} ${canTriage ? 'touch-manipulation [-webkit-touch-callout:none]' : ''}`}
      aria-busy={isSaving || undefined}
      data-desk-new={item.key}
    >
      <span className="relative mt-3 ml-3 flex size-4 shrink-0 items-center justify-center">
        {/* the box takes the place of the symbol while somebody is at the row, and in all rows with "Choose several" and once something is chosen. On a phone it is always there, and the symbol stands in the line below; on a computer with a mouse the first touch of a finger brings it and ticks nothing (finger.ts) */}
        <Icon aria-hidden="true" className={`size-4 text-secondary ${canTriage ? (hasBoxes ? 'opacity-0' : 'group-focus-within/row:opacity-0 group-hover/row:opacity-0 pointer-coarse:opacity-0 finger:opacity-0') : ''}`} />
        {canTriage && (
          <input
            type="checkbox"
            className={`absolute inset-0 size-4 ${hasBoxes ? '' : 'opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100 finger:opacity-100'}`}
            checked={isChosen}
            disabled={isSaving}
            aria-label={t('specs.feedback.bulk.tick', { key: item.key })}
            onChange={(event) => props.onChoose(movable, event.target.checked)}
            data-desk-choose={item.key}
          />
        )}
      </span>
      <ShellLink href={feedbackItemPath(place.orgSlug, place.projectKey, item.key)} aria-current={props.openKey === item.key ? 'page' : undefined} className="flex min-w-0 flex-1 flex-col rounded-lg px-2 py-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent">
        <span className="line-clamp-2 text-label wrap-anywhere" dir="auto" title={item.title}>{item.title}</span>
        <span className="text-label-sm text-secondary" data-desk-way={item.source}>
          {canTriage && <Icon aria-hidden="true" className="me-1 hidden size-3.5 align-[-0.125em] pointer-coarse:inline" />}
          {item.source === 'alarm' ? <>{alarmLine(item, now, i18n.language, t)} {item.alarm && <HourLine lastHour={item.alarm.lastHour} />}</> : (
            <>
              {t(SOURCE_KEYS[item.source])}, {relativeTime(item.lastAt, now, i18n.language)}
              {item.times > 1 && <>, {t('specs.feedback.desk.said.times', { count: item.times, n: formatNumber(item.times) })}</>}
            </>
          )}
        </span>
      </ShellLink>
      {canTriage && <span className="pt-1.5"><DotsMenu label={t('specs.rows.menuOf', { name: item.title })} actions={actions} isBusy={isSaving} isQuiet data-desk-new-menu={item.key} /></span>}
    </li>
  )
}

const SORTS_KEYS: Readonly<Record<'on' | 'paused' | 'off', string>> = {
  on: 'specs.feedback.desk.sorts.on',
  paused: 'specs.feedback.desk.sorts.paused',
  off: 'specs.feedback.desk.sorts.off',
}

export function DeskList(props: DeskListProps) {
  const { place, news, openKey, canTriage, sorts, sortsWaiting = 0 } = props
  const { t } = useTranslation()
  const [showsAll, setShowsAll] = useKeptOpen('desk-themes')
  // the boxes stand in every row before the first one is ticked; they go with the last one that is let go or moved
  const [isChoosing, setChoosing] = useState(false)
  const hadChosen = useRef(false)
  useEffect(() => {
    if (hadChosen.current && props.chosen.size === 0) setChoosing(false)
    hadChosen.current = props.chosen.size > 0
  }, [props.chosen.size])
  // EAS-3: the steps from one message to the next keep the row of the open one in sight
  const newsBox = useRef<HTMLElement>(null)
  useEffect(() => {
    if (openKey) newsBox.current?.querySelector(`[data-desk-new="${CSS.escape(openKey)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [openKey])
  const themes = props.themes && growingThemes(props.themes, props.now)
  const isOpenHidden = themes?.slice(THEMES_SHOWN).some((theme) => theme.key === openKey) ?? false
  const shown = themes && (showsAll || isOpenHidden ? themes : themes.slice(0, THEMES_SHOWN))
  const newsProblem = news.error ? feedbackProblem(news.error) : null
  const themesBox = useRef<HTMLElement>(null)
  useKeptRoom(themesBox, `deskThemes:${place.orgSlug}/${place.projectKey}`, !shown && !props.themesProblem)
  return (
    <div className="flex min-h-full min-w-0 flex-col gap-5" data-desk-list="">
      <section ref={themesBox} aria-labelledby="desk-themes" className="flex min-w-0 flex-col gap-1.5" data-desk-themes={themes?.length}>
        <h2 id="desk-themes" className={HEADING}>{t('specs.feedback.desk.themes.title')}</h2>
        {!shown ? props.themesProblem ? <FeedbackProblemNotice problem={props.themesProblem} onRetry={props.onRetry} /> : <SkeletonRows rows={3} label={t('specs.feedback.themes.loading')} /> : shown.length === 0 ? (
          <p className="px-3 text-label-sm text-secondary">{t(props.themes?.length ? 'specs.feedback.desk.themes.noneOpen' : 'specs.feedback.desk.themes.none')}</p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-0.5">
            {shown.map((theme) => <ThemeRow key={theme.id} theme={theme} place={place} isOpen={theme.key === openKey} canTriage={canTriage} now={props.now} />)}
          </ul>
        )}
        {themes && shown && themes.length > shown.length && <button type="button" className={`${SPECS_LINK_ACTION} mx-3 self-start text-label-sm`} onClick={() => setShowsAll(true)} data-desk-themes-all="">{t('specs.feedback.desk.themes.all', { count: themes.length, n: formatNumber(themes.length) })}</button>}
      </section>

      <section ref={newsBox} aria-labelledby="desk-news" className="flex min-w-0 flex-col gap-1.5" data-desk-news={news.items.length}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3">
          <h2 id="desk-news" className={HEADING}>{t('specs.feedback.desk.news.title')}</h2>
          {canTriage && props.chosen.size === 0 && news.items.length > 1 && (
            <button type="button" aria-pressed={isChoosing} className={`${SPECS_LINK_ACTION} mx-3 text-label-sm`} onClick={() => setChoosing(!isChoosing)} data-desk-choose-several="">{t('specs.feedback.desk.move.select')}</button>
          )}
        </div>
        {news.status === 'loading' ? (
          <SkeletonRows rows={3} label={t('specs.feedback.inbox.loading')} />
        ) : news.items.length === 0 && !newsProblem ? (
          <p className="px-3 text-label-sm text-secondary" data-desk-news-none="">{t('specs.feedback.desk.news.none')}</p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-0.5">{news.items.map((item) => <NewRow key={item.id} item={item} props={props} hasBoxes={isChoosing || props.chosen.size > 0} />)}</ul>
        )}
        <FeedbackProblemNotice problem={newsProblem} onRetry={props.onRetry} />
        {news.hasMore && <SecondaryButton className="mx-3 self-start text-label-sm" onClick={props.onMoreNews} disabled={news.loadingMore} data-desk-news-more="">{t(news.loadingMore ? 'specs.feedback.inbox.loadingMore' : 'specs.feedback.inbox.more')}</SecondaryButton>}
      </section>

      {sorts && (
        <ShellLink href={sortsWaiting > 0 ? automationRunsPath(place.orgSlug, place.projectKey, { of: 'waited' }) : automationsPath(place.orgSlug, place.projectKey)} className="mt-auto flex min-w-0 items-center gap-2 rounded-lg border border-border bg-raised px-3 py-2.5 text-label-sm outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent" data-desk-sorts={sorts}>
          <Zap aria-hidden="true" className="size-4 shrink-0 text-secondary" />
          <span className="min-w-0 flex-1">{t('specs.feedback.desk.sorts.title')}</span>
          {sortsWaiting > 0 ? <span className="shrink-0 font-medium text-accent" data-desk-sorts-waiting={sortsWaiting}>{t('specs.feedback.desk.sorts.waiting', { count: sortsWaiting })}</span> : <span className={`shrink-0 font-medium ${sorts === 'on' ? 'text-accent' : 'text-secondary'}`}>{t(SORTS_KEYS[sorts])}</span>}
        </ShellLink>
      )}
    </div>
  )
}
