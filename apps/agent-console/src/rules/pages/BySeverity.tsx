/** Above a list of what was found: only what is at least so bad, and whether the worst stands first (GRD-4). */
import { useId } from 'react'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { LEAST, leastOf } from '../words.ts'

export interface Asked {
  /** Null: everything, also what nobody has a severity for. */
  least: (typeof LEAST)[number] | null
  isWorstFirst: boolean
}

export function BySeverity({ least, isWorstFirst, go }: Asked & { go(asked: Asked): void }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <div className="mb-3 flex flex-wrap items-end gap-x-4 gap-y-2 text-label">
      <div>
        <label htmlFor={`${id}-least`} className="mb-1 block font-medium">
          {t('rules.severity')}
        </label>
        <select id={`${id}-least`} name="least" value={least ?? ''} onChange={(event) => go({ least: leastOf(event.target.value), isWorstFirst })} className={FIELD}>
          <option value="">{t('rules.severity.any')}</option>
          {LEAST.map((one) => (
            <option key={one} value={one}>
              {t(`rules.severity.${one}`)}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-order`} className="mb-1 block font-medium">
          {t('rules.order')}
        </label>
        <select id={`${id}-order`} name="order" value={isWorstFirst ? 'worst' : 'newest'} onChange={(event) => go({ least, isWorstFirst: event.target.value === 'worst' })} className={FIELD}>
          <option value="newest">{t('rules.order.newest')}</option>
          <option value="worst">{t('rules.order.worst')}</option>
        </select>
      </div>
    </div>
  )
}
