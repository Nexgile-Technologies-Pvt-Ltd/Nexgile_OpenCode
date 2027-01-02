/** Which source: out of the list of those that this person may ask, by their names (CMP-4). Where there is no such list, its key is typed, and the keys that the map has already are proposed. */
import { SecondaryButton } from '../../pages/page-parts'
import { useMapText } from '../../studio/ontology/map-text'
import { INPUT } from '../../studio/ontology/questions/form-parts'
import { sourceOf, useSources } from '../sources'

export interface SourceFieldProps {
  id: string
  name: string
  label?: string | undefined
  describedBy?: string | undefined
  isWrong?: boolean | undefined
  /** Its key. */
  value: string
  /** The keys that stand in the map. */
  keys: readonly string[]
  disabled?: boolean | undefined
  onChange(key: string): void
}

export function SourceField({ id, name, label, describedBy, isWrong, value, keys, disabled, onChange }: SourceFieldProps) {
  const t = useMapText()
  const { all, hasFailed, again } = useSources()
  const common = { id, 'aria-label': label, 'aria-describedby': describedBy, 'aria-invalid': isWrong || undefined, disabled, className: INPUT, 'data-write': name }
  if (all === null || all.length === 0) {
    return (
      <>
        <input {...common} type="text" dir="ltr" autoComplete="off" spellCheck={false} maxLength={64} list={`${id}-sources`} value={value} onChange={({ target }) => onChange(target.value.trim())} />
        <datalist id={`${id}-sources`}>{keys.map((key) => <option key={key} value={key} />)}</datalist>
        {hasFailed && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm" data-sources-failed="">
            <p role="status" className="text-secondary">{t('companyMap.write.sourcesNotRead')}</p>
            <SecondaryButton onClick={again} disabled={disabled}>{t('common.retry')}</SecondaryButton>
          </div>
        )}
      </>
    )
  }
  return (
    <select {...common} value={sourceOf(all, value)?.key ?? value} onChange={({ target }) => onChange(target.value)}>
      {(value === '' || sourceOf(all, value) === null) && <option value={value}>{value || t('studio.map.questions.form.choose')}</option>}
      {all.toSorted((one, other) => one.name.localeCompare(other.name, undefined, { numeric: true })).map((one) => <option key={one.key} value={one.key}>{one.name}</option>)}
    </select>
  )
}
