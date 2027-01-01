/** Some of a list, each with a box: projects, repositories. A long list can be searched, and what was chosen stands above it. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Named } from '../../settings/components/picked'
import { PickedChips, PickRows } from '../../settings/components/PickRows'
import { FIELD, LABEL } from './parts'

/** From here on there is a search field. */
const LONG = 8

export function PickMany({ label, hint, empty, items, chosen, disabled, problem, name, onChange }: {
  label: string; hint: string; /** Said when there is nothing to choose. */ empty: string; items: readonly Named[]; chosen: readonly string[]; disabled: boolean; problem: string | null; name: string; onChange(ids: string[]): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const picked = items.filter((one) => chosen.includes(one.id))
  const found = words.trim() === '' ? items : items.filter((one) => one.name.toLowerCase().includes(words.trim().toLowerCase()))
  const toggle = ({ id: one }: Named) => onChange(chosen.includes(one) ? chosen.filter((other) => other !== one) : [...chosen, one])
  return (
    <div role="group" aria-labelledby={id} aria-describedby={`${id}-hint${problem ? ` ${id}-problem` : ''}`} className="flex min-w-0 flex-col gap-2" data-pick-many={name} {...(problem && { 'data-wrong': '' })}>
      <span id={id} className={LABEL}>{label}</span>
      {items.length === 0 ? <p className="text-label-sm text-secondary" data-pick-empty="">{empty}</p> : (
        <>
          {items.length > LONG && <PickedChips items={picked} disabled={disabled} onTakeOut={toggle} />}
          <div className="flex min-w-0 max-w-2xl flex-col rounded-md border border-border bg-background">
            {items.length > LONG && <input type="search" value={words} maxLength={200} dir="auto" aria-label={t('web.incidents.form.findIn', { what: label })} placeholder={t('web.incidents.form.find')} onChange={({ target }) => setWords(target.value)} className={`${FIELD} m-2 h-9 pointer-coarse:h-11`} data-pick-find="" />}
            <div className="max-h-64 min-w-0 overflow-y-auto py-1">
              <PickRows title={null} items={found} chosen={picked} disabled={disabled} onToggle={toggle} name={name} />
              {found.length === 0 && <p className="px-3 py-2 text-label-sm text-secondary">{t('web.incidents.form.noneFound')}</p>}
            </div>
          </div>
        </>
      )}
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive">{problem}</p>}
    </div>
  )
}
