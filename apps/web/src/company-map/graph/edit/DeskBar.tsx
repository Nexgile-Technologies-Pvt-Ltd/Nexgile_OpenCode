/** Beside the name of the map: how much somebody has changed, one step back or forward, and Save (GRF-2). */
import { useTranslation } from 'react-i18next'
import { Plus, Redo2, Undo2 } from 'lucide-react'
import { COMPANY_MAP_LIMITS, type CompanyMapKind } from '@nexgile/platform-client'
import { canRedo, canUndo, inForce } from '@nexgile/agent-ontology/edit'
import { formatNumber } from '../../../format'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS } from '../../../pages/page-parts'
import { InHead } from '../../in-head'
import { NewButton } from './BoxMenu'
import type { DeskState } from './desk'

const SMALL = `${SECONDARY_BUTTON_CLASS} gap-1.5 max-sm:px-2.5`
export interface DeskBarProps {
  state: DeskState
  /** The number of the version that Save makes, when it makes one and somebody knows it. */
  version: number | null
  /** They may write entries. */
  mayNew: boolean
  onShow(): void
  onSave(): void
  onUndo(): void
  onRedo(): void
  onNew(kind: CompanyMapKind): void
}
export function DeskBar({ state: { work, nets, saving, clashes }, version, mayNew, onShow, onSave, onUndo, onRedo, onNew }: DeskBarProps) {
  const { t } = useTranslation()
  const count = inForce(work).length
  const hasWork = work.steps.length > 0
  return (
    <InHead>
      {count > 0 && (
        <button type="button" onClick={onShow} className="rounded-full bg-info-tint px-2.5 py-0.5 text-label-sm font-medium text-info tabular-nums outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11" data-desk-count={count}>
          <span className="max-sm:sr-only">{t('companyMap.graph.edit.count', { count, number: formatNumber(count) })}</span>
          <span aria-hidden="true" className="sm:hidden">{t('companyMap.graph.edit.countShort', { count, number: formatNumber(count) })}</span>
        </button>
      )}
      {hasWork && (
        <>
          <button type="button" className={SMALL} disabled={!canUndo(work) || saving !== null} onClick={onUndo} title={t('companyMap.graph.edit.undo')} data-desk-undo=""><Undo2 aria-hidden="true" className="size-4" /><span className="max-sm:sr-only">{t('companyMap.graph.edit.undo')}</span></button>
          <button type="button" className={SMALL} disabled={!canRedo(work) || saving !== null} onClick={onRedo} title={t('companyMap.graph.edit.redo')} data-desk-redo=""><Redo2 aria-hidden="true" className="size-4" /><span className="max-lg:sr-only">{t('companyMap.graph.edit.redo')}</span></button>
        </>
      )}
      {mayNew && <NewButton className={`${hasWork ? SMALL : `${PRIMARY_BUTTON_CLASS} gap-1.5`}`} onNew={onNew}><Plus aria-hidden="true" className="size-4" /><span className={hasWork ? 'max-lg:sr-only' : 'max-sm:sr-only'}>{t('companyMap.facts.new')}</span></NewButton>}
      {hasWork && (
        <PrimaryButton disabled={nets.length === 0 || nets.length > COMPANY_MAP_LIMITS.saved || clashes.size > 0 || saving !== null} aria-busy={saving !== null || undefined} onClick={onSave} data-desk-save="">
          {saving !== null ? t('companyMap.graph.edit.saving') : version === null ? t('companyMap.graph.edit.save') : t('companyMap.graph.edit.saveAs', { number: formatNumber(version) })}
        </PrimaryButton>
      )}
    </InHead>
  )
}
