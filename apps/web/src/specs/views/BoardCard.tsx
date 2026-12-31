/**
 * A card of the board (SPC-11 step 4): the item's key (a link to its page), title, priority, assignee, labels, its pull
 * requests' state, a "waits for 2" badge and, when Blocked, the reason. Every colour comes with its words. A pointer
 * drags the card (`@dnd-kit/core`); the keyboard moves it with **Move to…**, so no change needs a drag.
 * WRK-1: a press anywhere on the card opens the item beside the board.
 */
import { useDraggable, useDroppable } from '@dnd-kit/core'
import { useTranslation } from 'react-i18next'
import type { WorkItemListItem } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { SheetLink } from '../components/SideSheet'
import { itemSheet } from '../items/ItemLink'
import { assigneeWords, PR_STATE_KEYS, PRIORITY_KEYS } from '../items/model'
import { workItemPath } from '../paths'
import { projectKeyOf } from './cells'
import { prStateOf, waitingOn } from './model/board-model'
import { statusLabel } from '../items/statuses'
import { FromPastMark } from './FromPastMark'
import { RewordedMark } from './RewordedMark'

export interface BoardCardProps {
  item: WorkItemListItem
  orgSlug: string
  /** The person may move cards. */
  movable: boolean
  saving: boolean
  /** The card being dragged (drawn faded; its copy follows the pointer). */
  dragging: boolean
  onMoveTo(item: WorkItemListItem): void
  /** It is the one that is open. */
  isShown: boolean
}

const CARD_KEY = 'shrink-0 font-mono text-label-sm text-foreground/70 underline-offset-2 hover:underline'
const PRIORITY_MARK: Record<string, string> = { urgent: '!!', high: '!', medium: '–', low: '·', none: '' }

/** The card's face. `isCopy`: the one under the pointer while the card is dragged, which lies in the page beside the card. */
export function CardFace({ item, orgSlug, isCopy = false }: { item: WorkItemListItem; orgSlug: string; isCopy?: boolean }) {
  const { t } = useTranslation()
  const waits = waitingOn(item)
  const pr = prStateOf(item)
  const assignee = assigneeWords(item, t)
  const link = { href: workItemPath(orgSlug, projectKeyOf(item.key), item.key), 'data-card-link': '', children: item.key }
  return (
    <>
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        {isCopy ? (
          // A second link to the item beside the board would take the focus back
          <ShellLink {...link} className={CARD_KEY} />
        ) : (
          // The link reaches over the whole card. The browser's own dragging of links would take the card's place
          <SheetLink {...link} sheet={itemSheet(item.key)} draggable={false} className={`${CARD_KEY} after:absolute after:inset-0 after:rounded-md focus-visible:!ring-0 focus-visible:after:ring-2 focus-visible:after:ring-accent`} />
        )}
        {item.priority && item.priority !== 'none' && (
          <span className="shrink-0 rounded-sm border border-border px-1.5 text-caption" data-card-priority={item.priority}>
            <span aria-hidden="true">{PRIORITY_MARK[item.priority]} </span>
            {t(PRIORITY_KEYS[item.priority])}
          </span>
        )}
      </div>
      <p className="line-clamp-3 break-words text-label-sm font-medium" {...nameProps(item.title ?? '')} />
      {item.status === 'blocked' && item.blockedReason && (
        <p className="break-words rounded-sm bg-destructive-tint px-1.5 py-0.5 text-caption text-destructive" data-card-blocked-reason="">
          {t('specs.views.board.blockedBecause', { reason: item.blockedReason })}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5 text-caption text-foreground/70">
        {assignee ? <span data-card-assignee="" {...nameProps(assignee)} /> : <span>{t('specs.workItems.unassigned')}</span>}
        {(item.labels ?? []).map((l) => (
          <span key={l.name} className="rounded-sm bg-foreground/5 px-1.5" data-card-label="">
            {l.name}
          </span>
        ))}
        {pr && (
          <span className="rounded-sm border border-border px-1.5" data-card-pr={pr}>
            {t('specs.views.board.pullRequest', { state: t(PR_STATE_KEYS[pr]) })}
          </span>
        )}
        {item.fromPast && <FromPastMark className="rounded-sm bg-foreground/5 px-1.5" />}
        {(item.rewordedCriteria?.length ?? 0) > 0 && item.status !== 'canceled' && <RewordedMark criteria={item.rewordedCriteria!} className="rounded-sm bg-info-tint px-1.5 text-info" />}
        {waits > 0 && (
          <span className="rounded-sm border border-info px-1.5 text-info" data-card-waits={waits}>
            {t('specs.views.board.waitsFor', { count: waits })}
          </span>
        )}
      </div>
    </>
  )
}

export function BoardCard({ item, orgSlug, movable, saving, dragging, onMoveTo, isShown }: BoardCardProps) {
  const { t } = useTranslation()
  const drag = useDraggable({ id: `card:${item.id}`, data: { itemId: item.id }, disabled: !movable || saving })
  const drop = useDroppable({ id: `over:${item.id}`, data: { itemId: item.id }, disabled: !movable })
  return (
    <article
      ref={(el) => {
        drag.setNodeRef(el)
        drop.setNodeRef(el)
      }}
      // the pointer's drag only: the keyboard uses Move to…, so the card itself is not a control (it holds a link and a button)
      {...(movable ? drag.listeners : {})}
      // WI-4: the name of a project's own status comes with `status` (`statusName`)
      aria-label={t('specs.views.board.cardLabel', { key: item.key, status: item.status ? statusLabel(t, { ...item, status: item.status }) : '' })}
      aria-busy={saving || undefined}
      className={`relative flex flex-col gap-1.5 rounded-md border p-2.5 shadow-elev-1 ${isShown ? 'border-accent bg-accent-tint' : `border-border bg-background hover:border-foreground/30`} ${movable ? 'cursor-grab touch-manipulation [-webkit-touch-callout:none]' : ''} ${dragging ? 'opacity-40' : ''}`}
      data-board-card={item.key}
      data-status={item.status}
      data-version={item.version}
    >
      <CardFace item={item} orgSlug={orgSlug} />
      {movable && (
        <button
          type="button"
          // kept focusable while the card is saved, so the focus can follow a card moved with the keyboard
          onClick={() => {
            if (!saving) onMoveTo(item)
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          aria-disabled={saving || undefined}
          aria-label={t('specs.views.board.moveToLabel', { key: item.key })}
          className={`relative self-start rounded-sm px-1 text-caption text-foreground/70 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${saving ? 'opacity-50' : ''}`}
          data-move-to={item.key}
          data-print-hide=""
        >
          {t('specs.views.board.moveTo')}
        </button>
      )}
    </article>
  )
}
