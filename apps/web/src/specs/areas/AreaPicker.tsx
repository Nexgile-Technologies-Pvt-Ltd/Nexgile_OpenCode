/**
 * The features somebody is given (SGN-7): the project's feature tree as checkboxes. A feature is given with everything
 * under it, so what is under a chosen one is ticked with it and cannot be taken out on its own.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SPECS_AREA_LIMITS, type FeatureTreeNode } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { FEATURE_FILTER_FROM } from '../features/FeatureDialogs'
import { areaRows, toggled } from './model'

const FIELD = 'h-9 w-full min-w-0 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function AreaPicker({ nodes, selected, onChange, busy, error }: { nodes: readonly FeatureTreeNode[]; selected: readonly string[]; onChange(next: string[]): void; busy: boolean; error?: string | null }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [filter, setFilter] = useState('')
  const rows = areaRows(nodes, selected, filter, i18n.language || 'en')
  const full = selected.length >= SPECS_AREA_LIMITS.areasPerMember
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={[`${id}-hint`, error ? `${id}-error` : null].filter(Boolean).join(' ')} data-area-picker={nodes.length}>
      <legend className="mb-1.5 text-label-sm font-medium">{t('specs.areas.dialog.features')}</legend>
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.areas.dialog.featuresHint')}</p>
      {nodes.length > FEATURE_FILTER_FROM && (
        <input type="search" aria-label={t('specs.features.picker.filter')} placeholder={t('specs.features.picker.filter')} value={filter} disabled={busy} onChange={event => setFilter(event.target.value)} className={FIELD} data-area-filter="" />
      )}
      <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-md border border-border p-2">
        {rows.map(row => (
          <li key={row.id} style={{ paddingInlineStart: `${(Math.min(row.level, 8) - 1) * 1.25}rem` }}>
            <label className="flex min-w-0 items-start gap-2 text-label-sm">
              <input
                type="checkbox"
                className="mt-0.5 shrink-0"
                checked={row.chosen || row.covered}
                disabled={busy || row.covered || (full && !row.chosen)}
                onChange={event => onChange(toggled(nodes, selected, row.id, event.target.checked))}
                data-area-choice={row.id}
              />
              <span className="min-w-0 break-words">
                <span {...nameProps(row.title, 120)} />
                {row.covered && <span className="text-foreground/70"> {t('specs.areas.dialog.covered')}</span>}
              </span>
            </label>
          </li>
        ))}
        {rows.length === 0 && <li className="text-label-sm text-foreground/70">{t('specs.features.picker.noMatch')}</li>}
      </ul>
      {full && <p className="text-label-sm text-foreground/70" data-area-full="">{t('specs.areas.dialog.full', { max: SPECS_AREA_LIMITS.areasPerMember })}</p>}
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive">{error}</p>}
    </fieldset>
  )
}
