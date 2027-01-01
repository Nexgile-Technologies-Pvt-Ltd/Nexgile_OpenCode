/** On the start page: the projects of one unit and of what is below it, or of all (ORG-3). */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioProject, StudioUnit } from '@nexgile/platform-client'
import { FILTER_FIELD } from '../layout'
import { inARow, treeOf, wayTo, wayWords, type UnitId } from './unit-words'

/** What belongs to this unit or to one below it. */
export const inUnit = <T extends Pick<StudioProject, 'unit'>>(units: readonly StudioUnit[], unitId: string, things: readonly T[]): T[] =>
  things.filter(({ unit }) => unit !== undefined && wayTo(units, unit.id).some(({ id }) => id === unitId))

export function UnitFilter({ units, chosen, onChoose }: { units: readonly StudioUnit[]; chosen: UnitId; onChoose(unitId: UnitId): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 max-w-full items-center gap-2">
      <label htmlFor={id} className="shrink-0 text-label-sm font-medium">{t('studio.unit.filter.label')}</label>
      <select id={id} value={chosen ?? ''} onChange={(event) => onChoose(event.target.value || null)} className={`${FILTER_FIELD} h-9 max-w-64 min-w-0 truncate text-label-sm`} data-filter-unit="">
        <option value="">{t('studio.unit.filter.all')}</option>
        {inARow(treeOf(units)).map(({ unit }) => <option key={unit.id} value={unit.id}>{wayWords(units, unit.id)}</option>)}
      </select>
    </div>
  )
}
