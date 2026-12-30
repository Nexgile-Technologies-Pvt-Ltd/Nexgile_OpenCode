/** PAS-2: one phase of the past work: its heading with how many items it has and when that was, a menu to correct it, and its items once it is open. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Combine, Pencil } from 'lucide-react'
import type { PastWorkPhase } from '@nexgile/platform-client'
import { nameProps } from '../../../shell/display'
import { RowMenu, useRowMenu, type RowAction } from '../../components/ListRow'
import { monthsOf } from './model'
import { PastItems, type ItemsPlace } from './PastItems'

export type PhaseSectionProps = { isOpen: boolean; onToggle(): void; place: ItemsPlace } & (
  | { phase: PastWorkPhase; index: number; canJoin: boolean; onRename(): void; onJoin(): void }
  /** The items that are in no phase. */
  | { phase: null; count: number }
)

export function PhaseSection(props: PhaseSectionProps) {
  const { phase, isOpen, onToggle, place } = props
  const { t, i18n } = useTranslation()
  const id = useId()
  // what is a phase of the project already is changed there
  const actions: RowAction[] = props.phase !== null && place.canCorrect && props.phase.phaseId === null
    ? [{ id: 'rename', label: t('specs.pastWork.phase.rename'), icon: Pencil, run: props.onRename }, ...(props.canJoin ? [{ id: 'join', label: t('specs.pastWork.phase.join'), icon: Combine, run: props.onJoin }] : [])]
    : []
  const name = phase?.name ?? t('specs.views.groups.noPhase')
  const count = props.phase === null ? props.count : props.phase.items
  const { menu, beside, onContextMenu } = useRowMenu(actions.length === 0)
  return (
    <li className="past-phase" data-past-phase={phase?.id ?? 'none'} data-open={isOpen || undefined}>
      <div className="past-phase-line group/row" onContextMenu={onContextMenu}>
        <h3 id={`${id}-name`} className="min-w-0 flex-1">
          <button type="button" className="past-fold" aria-expanded={isOpen} aria-controls={`${id}-items`} onClick={onToggle} data-past-fold={phase?.id ?? 'none'}>
            <ChevronRight aria-hidden="true" className="past-chevron" />
            <span className="min-w-0 truncate font-semibold">{props.phase !== null && `${props.index} `}<span {...nameProps(name, 200)} /></span>
            <span className="shrink-0 text-muted-foreground" data-past-phase-items={count}>{t('specs.pastWork.phase.items', { count })}</span>
          </button>
        </h3>
        {phase && <span className="past-months" data-past-months="">{monthsOf(phase, i18n.language || 'en')}</span>}
        {actions.length > 0 && <RowMenu row={{ id: phase!.id, name, actions }} isBusy={false} tabIndex={0} menu={menu} beside={beside} onRun={(action) => void action.run?.()} />}
      </div>
      <div id={`${id}-items`} role="group" aria-labelledby={`${id}-name`} hidden={!isOpen} className="pb-3">
        {isOpen && <PastItems place={place} which={{ phase: phase?.id ?? 'none' }} labelledBy={`${id}-name`} />}
      </div>
    </li>
  )
}
