/** "Your area": what the person mostly does, one of four or nothing. It decides what their home page shows first. */
import { useId } from 'react'
import { Code2, Layers, Settings2, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { WorkArea } from '@nexgile/platform-client'

/** Each area with its name and one line about it. Written out, so that the i18n lints see every key. */
export const WORK_AREA_LABELS = {
  product: { name: 'web.workArea.product.name', does: 'web.workArea.product.does' },
  engineering: { name: 'web.workArea.engineering.name', does: 'web.workArea.engineering.does' },
  operations: { name: 'web.workArea.operations.name', does: 'web.workArea.operations.does' },
  it: { name: 'web.workArea.it.name', does: 'web.workArea.it.does' },
} as const satisfies Record<WorkArea, { name: string; does: string }>

const AREAS = Object.keys(WORK_AREA_LABELS) as WorkArea[]
const AREA_ICONS = { product: Layers, engineering: Code2, operations: Settings2, it: ShieldCheck }

export function WorkAreaField({ value, onChange, disabled = false }: { value: WorkArea | null; onChange: (area: WorkArea) => void; disabled?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={`${id}-hint`} disabled={disabled} data-work-area={value ?? ''}>
      <legend className="work-area-legend float-left text-label-sm font-medium">{t('web.workArea.label')}</legend>
      <div className="work-areas clear-both grid grid-cols-1 gap-2.5 min-[24rem]:grid-cols-2">
        {AREAS.map(area => {
          const Icon = AREA_ICONS[area]
          return (
            <label
              key={area}
              className="work-area flex min-w-0 cursor-pointer items-start gap-2.5 rounded-xl border border-control p-3 transition-colors hover:bg-fill-hover has-[:checked]:border-accent-solid has-[:checked]:bg-accent-tint has-[:checked]:outline has-[:checked]:-outline-offset-2 has-[:checked]:outline-accent-solid has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus"
            >
              <input type="radio" name={`${id}-area`} value={area} checked={value === area} onChange={() => onChange(area)} className="work-area-radio mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] outline-none" />
              <Icon aria-hidden="true" className="work-area-icon hidden shrink-0" size={18} />
              <span className="work-area-copy min-w-0">
                <span className="block text-label font-semibold leading-5">{t(WORK_AREA_LABELS[area].name)}</span>
                <span className="block text-label-sm leading-5 text-secondary">{t(WORK_AREA_LABELS[area].does)}</span>
              </span>
            </label>
          )
        })}
      </div>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('web.workArea.hint')}</p>
    </fieldset>
  )
}
