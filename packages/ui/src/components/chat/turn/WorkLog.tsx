import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronRight } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { SPRING, TWEEN } from '../../../motion/presets'
import type { ActivityItem, TodoItem } from '../TurnCard'
import { isActivityGroup, type ActivityGroup } from '../turn-utils'
import { ActivityGroupRow } from './ActivityGroupRow'
import { ActivityRow } from './ActivityRow'
import { TodoList } from './TodoList'
import { CHIP_DESTRUCTIVE, CHIP_NEUTRAL, HOVER_REVEAL, SIZE_CONFIG, WORK_LOG_CARD } from './turn-classes'
import { useRowReveal } from './use-row-reveal'
import type { WorkLogSummary } from './work-log-summary'

export interface WorkLogHeaderProps {
  /** What the steps did ("Read 2 files, edited math.js, ran a command") and the lines they changed */
  summary: WorkLogSummary
  /** Activities that failed: shown as a destructive "N failed" chip */
  failedCount: number
  isExpanded: boolean
  onToggle: () => void
  /** Turn actions menu (⋯), revealed on hover/focus */
  actionsMenu?: React.ReactNode
}

/**
 * The collapsed work log (spec §7.4 "Work log"): a quiet 28px row — chevron that rotates on
 * the snap spring, what the steps did with the lines they changed ("Read 2 files, edited
 * math.js +27 −2", as in Claude Code), failure chip — with the ⋯ menu beside it (a sibling,
 * not nested in the toggle). The row is as wide as its words (a long summary truncates), so its
 * hover fill hugs the text and the ⋯ sits right after it, not at the far edge of the turn.
 */
export function WorkLogHeader({
  summary,
  failedCount,
  isExpanded,
  onToggle,
  actionsMenu,
}: WorkLogHeaderProps) {
  const { t } = useTranslation()

  return (
    <div className="group/wl flex min-w-0 items-center gap-1">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isExpanded}
        className="flex min-h-7 in-data-compact:min-h-9 min-w-0 flex-initial -ml-1.5 items-center gap-2 rounded-md py-0.5 pl-1.5 pr-2 text-left text-label text-secondary transition-colors duration-micro ease-out-subtle hover:bg-fill-hover hover:duration-instant active:bg-fill-pressed"
      >
        <span className="min-w-0 truncate">{summary.text}</span>
        {(summary.additions > 0 || summary.deletions > 0) && (
          <span className="shrink-0 whitespace-nowrap text-label-sm tabular-nums">
            {summary.additions > 0 && <span className="text-success">+{summary.additions}</span>}
            {summary.additions > 0 && summary.deletions > 0 && ' '}
            {summary.deletions > 0 && <span className="text-destructive">−{summary.deletions}</span>}
          </span>
        )}
        {/* After the words, as in Claude Code: › closed, ⌄ open */}
        <motion.span
          initial={false}
          animate={{ rotate: isExpanded ? 90 : 0 }}
          transition={SPRING.snap}
          className="flex size-3.5 shrink-0 items-center justify-center text-tertiary"
        >
          <ChevronRight aria-hidden className="size-3.5" />
        </motion.span>
        {failedCount > 0 && (
          <span className={CHIP_DESTRUCTIVE}>{t('turnCard.failedCount', { count: failedCount })}</span>
        )}
        {summary.stopped !== undefined && <span className={CHIP_NEUTRAL}>{t('turnCard.stoppedCount', { count: summary.stopped })}</span>}
      </button>
      {actionsMenu && (
        <div
          data-touch-reveal="true"
          className={cn(HOVER_REVEAL, 'flex shrink-0 group-hover/wl:opacity-100 group-hover/wl:duration-instant group-focus-within/wl:opacity-100')}
        >
          {actionsMenu}
        </div>
      )}
    </div>
  )
}

/** A commentary with no words yet (the model is about to speak): not a step of the box */
function isEmptyCommentary(activity: ActivityItem): boolean {
  return activity.type === 'intermediate' && !activity.parentId && !activity.content?.trim()
}

export interface WorkLogProps extends WorkLogHeaderProps {
  /** Time-sorted, non-plan activities */
  activities: ActivityItem[]
  /** Task-subagent grouping (null = flat list) */
  groupedActivities: Array<ActivityItem | ActivityGroup> | null
  lastChildSet: Set<string>
  expandedActivityGroups: Set<string>
  onExpandedActivityGroupsChange: (groups: Set<string>) => void
  onOpenActivityDetails?: (activity: ActivityItem) => void
  sessionFolderPath?: string
  displayMode: 'informative' | 'detailed'
  todos?: TodoItem[]
  /** Rows created after the card mounted animate in (false on the card's first render) */
  animateInserts: boolean
  /** Scroll container of the rows (TurnCard scrolls it to the end when the user expands) */
  listRef?: React.Ref<HTMLDivElement>
}

function WorkLogRows({
  activities,
  groupedActivities,
  lastChildSet,
  expandedActivityGroups,
  onExpandedActivityGroupsChange,
  onOpenActivityDetails,
  sessionFolderPath,
  displayMode,
  animateInserts,
  listRef,
}: Omit<WorkLogProps, keyof WorkLogHeaderProps | 'todos'>) {
  // An empty commentary still streaming is no step: the live line under the turn says "Thinking…"
  const shown = activities.filter(activity => !isEmptyCommentary(activity))
  const items = groupedActivities?.filter(item => isActivityGroup(item) || !isEmptyCommentary(item)) ?? shown
  const rowReveal = useRowReveal(items.length, animateInserts)
  const isScrollable = shown.length > SIZE_CONFIG.maxVisibleActivities

  return (
    <div
      ref={listRef}
      className={cn(WORK_LOG_CARD, isScrollable ? 'overflow-y-auto scrollbar-hover' : 'overflow-hidden')}
      style={isScrollable ? { maxHeight: SIZE_CONFIG.maxVisibleActivities * SIZE_CONFIG.activityRowHeight } : undefined}
    >
      {groupedActivities
        ? items.map((item, index) =>
            isActivityGroup(item) ? (
              <ActivityGroupRow
                key={item.parent.id}
                group={item}
                expandedGroups={expandedActivityGroups}
                onExpandedGroupsChange={onExpandedActivityGroupsChange}
                onOpenActivityDetails={onOpenActivityDetails}
                sessionFolderPath={sessionFolderPath}
                displayMode={displayMode}
                animateInserts={animateInserts}
                {...rowReveal(index)}
              />
            ) : (
              <ActivityRow
                key={item.id}
                activity={item}
                onOpenDetails={onOpenActivityDetails ? () => onOpenActivityDetails(item) : undefined}
                sessionFolderPath={sessionFolderPath}
                displayMode={displayMode}
                {...rowReveal(index)}
              />
            )
          )
        : shown.map((activity, index) => (
            <ActivityRow
              key={activity.id}
              activity={activity}
              onOpenDetails={onOpenActivityDetails ? () => onOpenActivityDetails(activity) : undefined}
              isLastChild={lastChildSet.has(activity.id)}
              sessionFolderPath={sessionFolderPath}
              displayMode={displayMode}
              {...rowReveal(index)}
            />
          ))}
    </div>
  )
}

/**
 * The activity section of a turn: summary row plus, when open, the tool rows under an inset
 * hairline and the todo list. Opening swaps the rows in once (no height animation) and the
 * first rows fade in with a 25ms stagger; closing fades the rows out quickly.
 * Excluded from transcript search (matches ripgrep behavior).
 */
export function WorkLog({ todos, ...props }: WorkLogProps) {
  const { summary, failedCount, isExpanded, onToggle, actionsMenu, ...rowProps } = props
  return (
    <div className="group min-w-0 select-none" data-search-exclude="true">
      <WorkLogHeader
        summary={summary}
        failedCount={failedCount}
        isExpanded={isExpanded}
        onToggle={onToggle}
        actionsMenu={actionsMenu}
      />
      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div key="work-log-body" exit={{ opacity: 0, transition: TWEEN.exit }}>
            <WorkLogRows {...rowProps} />
            {todos && todos.length > 0 && <TodoList todos={todos} animateInserts={rowProps.animateInserts} />}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
