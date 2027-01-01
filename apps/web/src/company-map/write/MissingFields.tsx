/** From which share of rows without a partner in another source on an answer says so beside its number, and from which on there is none (ACR-6). */
import { bordersOf, MISSING, type Missing } from '@nexgile/agent-spec/schema'
import { missingWords } from '../../studio/ontology/entry-words'
import { useMapText } from '../../studio/ontology/map-text'
import { fieldsOf, INPUT, Labelled, withField, type Fields } from '../../studio/ontology/questions/form-parts'

export interface MissingFieldsProps {
  /** What the entry says. Where it says nothing, what is usual holds. */
  value: unknown
  disabled: boolean
  onChange(value: Fields | undefined): void
}

const BORDERS = [
  { name: 'beside', label: 'companyMap.write.missing.beside', hint: 'companyMap.write.missing.besideHint' },
  { name: 'no_number', label: 'companyMap.write.missing.no_number', hint: 'companyMap.write.missing.no_numberHint' },
] as const

export function MissingFields({ value, disabled, onChange }: MissingFieldsProps) {
  const t = useMapText()
  const said = fieldsOf(value)
  const set = (name: (typeof BORDERS)[number]['name'], typed: string) => {
    const next = withField(said, name, typed === '' ? undefined : Math.min(100, Math.max(0, Math.trunc(Number(typed)))))
    onChange(Object.keys(next).length > 0 ? next : undefined)
  }
  const usual = bordersOf(said as Missing)
  return (
    <details className="min-w-0" data-missing-fields={Object.keys(said).length}>
      <summary className="w-fit max-w-full cursor-pointer rounded-sm text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <span className="font-medium text-accent">{t('companyMap.write.missing.title')}</span>: <span dir="auto" className="text-secondary wrap-anywhere">{missingWords(said, t)}</span>
      </summary>
      <div className="mt-3 grid min-w-0 items-start gap-3 border-s-2 border-border ps-3 sm:grid-cols-2">
        {BORDERS.map(({ name, label, hint }) => (
          <Labelled key={name} label={t(label)} hint={t(hint)}>
            {(ids) => (
              <input
                {...ids} type="number" inputMode="numeric" min={0} max={100} step={1} value={typeof said[name] === 'number' ? said[name] : ''} placeholder={String(Object.keys(said).length > 0 ? usual[name] : MISSING[name])} disabled={disabled}
                onChange={({ target }) => set(name, target.value)} className={INPUT} data-missing={name}
              />
            )}
          </Labelled>
        ))}
      </div>
    </details>
  )
}
