/** With which version the cases at a stop go on. Apart from the page with these cases, because "Let it go on" asks it too. */
import { useId } from 'react'
import type { Answer } from '../api/client.ts'
import { useTexts } from '../state/console.tsx'
import { visible } from '../ui/outside.ts'

/** `1.3.0`, or `1.3.0 (letters), 2.0.1 (returns)` where cases of several packages wait. */
export function todayWords({ today }: Pick<Answer<'stops.cases'>, 'today'>): string {
  return today.length === 1 ? visible(today[0]!.version) : today.map(({ package: name, version }) => `${visible(version)} (${visible(name)})`).join(', ')
}

interface ChoiceProps<T extends string> { legend: string; value: T; of: ReadonlyArray<{ value: T; text: string; more?: string }>; onChange(value: T): void }
/** Of a few ways, each with what it means. */
export function Ways<T extends string>({ legend, value, of, onChange }: ChoiceProps<T>) {
  const id = useId()
  return (
    <fieldset>
      <legend className="mb-1 text-label font-medium">{legend}</legend>
      {of.map((one) => (
        <label key={one.value} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
          <input type="radio" name={id} value={one.value} checked={value === one.value} onChange={() => onChange(one.value)} className="mt-0.5 size-4 shrink-0" />
          <span>{one.text}{one.more && <span className="block text-secondary">{one.more}</span>}</span>
        </label>
      ))}
    </fieldset>
  )
}

/** With which version they go on. Nobody has to choose where no other one is active. */
export function VersionWays({ value, version, onChange }: { value: 'today' | 'same'; version: string; onChange(value: 'today' | 'same'): void }) {
  const { t } = useTexts()
  return (
    <Ways<'today' | 'same'>
      legend={t('stopped.version.legend')} value={value} onChange={onChange}
      of={[{ value: 'today', text: t('stopped.version.today', { version }), more: t('stopped.version.today.more') }, { value: 'same', text: t('stopped.version.same'), more: t('stopped.version.same.more') }]}
    />
  )
}
