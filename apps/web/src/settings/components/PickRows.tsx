/** Several things chosen from long lists: the chosen ones, each with a button that takes it out, and a list with a box for each. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { formatNumber } from '../../format'
import type { Named } from './picked'

/** So many are listed at once; the search finds the others. */
const LISTED = 100

export function PickedChips<T extends Named>({ items, disabled, onTakeOut }: { items: readonly T[]; disabled: boolean; onTakeOut(one: T): void }) {
  const { t } = useTranslation()
  if (items.length === 0) return null
  return (
    <ul aria-label={t('web.settings.pick.chosen')} className="flex max-h-40 min-w-0 flex-wrap gap-2 overflow-y-auto">
      {items.map((one) => (
        <li key={one.id} className="flex min-w-0 items-center gap-1 rounded-md border border-border bg-sunken ps-2.5 text-label-sm">
          <bdi className="min-w-0 wrap-anywhere">{one.name}</bdi>
          <button type="button" disabled={disabled} className="grid size-8 shrink-0 place-items-center rounded-md text-secondary hover:text-foreground max-sm:size-11 pointer-coarse:size-11" aria-label={t('web.settings.pick.remove', { name: one.name })} onClick={() => onTakeOut(one)} data-unpick={one.id}>
            <X aria-hidden="true" className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  )
}

/** `title`: null where the field around it has a name already: then there is no heading, and no group without a name. */
export function PickRows({ title, items, chosen, disabled, onToggle, name }: { title: string | null; items: readonly Named[]; chosen: readonly Named[]; disabled: boolean; onToggle(one: Named): void; name: string }) {
  const { t } = useTranslation()
  const id = useId()
  if (items.length === 0) return null
  const Rows = title === null ? 'div' : 'fieldset'
  return (
    <Rows {...(title !== null && { 'aria-labelledby': id })} className="flex min-w-0 flex-col" data-pick-rows={name}>
      {title !== null && <span id={id} className="px-3 pb-1 pt-2 text-caption font-medium text-secondary">{title}</span>}
      {items.slice(0, LISTED).map((one) => (
        <label key={one.id} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2.5 px-3 py-1 text-label-sm hover:bg-fill-hover has-[:focus-visible]:bg-fill-hover">
          <input type="checkbox" className="size-4 shrink-0 accent-accent-solid" checked={chosen.some((other) => other.id === one.id)} disabled={disabled} onChange={() => onToggle(one)} data-pick={one.id} />
          <bdi className="min-w-0 wrap-anywhere">{one.name}</bdi>
        </label>
      ))}
      {items.length > LISTED && <span className="px-3 py-1 text-label-sm text-secondary">{t('web.settings.pick.more', { number: formatNumber(items.length - LISTED) })}</span>}
    </Rows>
  )
}
