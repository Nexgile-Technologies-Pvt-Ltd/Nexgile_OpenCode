/** The own values of a judge that is a program (EVA-5), to change for one agent here: `tolerance`. What nobody writes is as in the file of the package. */
import { numberKeys } from '@nexgile/ui/number-keys'
import { useId, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { wholeNumberOf } from '../../ui/whole-number.ts'
import { type OwnValues, valueProblem } from '../form.ts'
import { sayValue } from '../words.ts'

export interface OwnValuesFieldsProps {
  /** Of the judge. */
  title: string
  /** What its file has: these names, and values of these kinds. */
  file: OwnValues
  value: OwnValues | undefined
  onChange(value: OwnValues | undefined): void
}

export function OwnValuesFields({ title, file, value = {}, onChange }: OwnValuesFieldsProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const names = Object.keys(file)
  if (names.length === 0) return null
  const problem = valueProblem(value, file)
  const now = names.map((name) => `${name} ${sayValue(texts, value[name] ?? file[name]!)}`).join(', ')
  const change = (name: string, one: OwnValues[string] | null): void => {
    const { [name]: _, ...rest } = value
    const next = one === null ? rest : { ...rest, [name]: one }
    onChange(Object.keys(next).length === 0 ? undefined : next)
  }
  return (
    <details data-values-of={title} open={isOpen} onToggle={(event) => setOpen(event.currentTarget.open)} className="text-label">
      <summary aria-describedby={`${id}-judge`} className="inline-flex min-h-8 max-w-full cursor-pointer items-center text-start text-secondary underline underline-offset-2 wrap-anywhere pointer-coarse:min-h-11">
        {t('quality.values', { what: problem ? '…' : visible(now) })}
      </summary>
      <fieldset className="space-y-3 pt-1 pb-2">
        <legend id={`${id}-judge`} className="sr-only">{t('quality.values.of', { judge: visible(title) })}</legend>
        <p className="text-secondary">{t('quality.values.why')}</p>
        {names.map((name) => {
          const [own, given] = [file[name]!, value[name]]
          const isWrong = problem?.name === name
          const shared = { id: `${id}-${name}-field`, 'aria-invalid': isWrong ? (true as const) : undefined, 'aria-describedby': `${id}-${name}`, className: FIELD }
          return (
            <div key={name} className="min-w-0">
              <label htmlFor={`${id}-${name}-field`} className="mb-1 block font-medium wrap-anywhere">
                {visible(name)}
              </label>
              {typeof own === 'boolean' ? (
                <select {...shared} value={given === undefined ? '' : String(given)} onChange={(event) => change(name, event.target.value === '' ? null : event.target.value === 'true')}>
                  <option value="">{t('quality.values.asPackage')}</option>
                  <option value="true">{t('quality.values.yes')}</option>
                  <option value="false">{t('quality.values.no')}</option>
                </select>
              ) : Array.isArray(own) ? (
                <textarea {...shared} rows={Math.min(8, Math.max(2, (Array.isArray(given) ? given : own).length))} value={Array.isArray(given) ? given.join('\n') : ''} onChange={(event) => change(name, event.target.value === '' ? null : event.target.value.split('\n'))} />
              ) : (
                <input
                  {...shared} {...(typeof own === 'number' && numberKeys({ isWhole: true, least: own < 0 ? null : 0 }))} autoComplete="off" value={given === undefined ? '' : String(given)}
                  onChange={(event) => change(name, event.target.value === '' ? null : typeof own === 'number' && /^-?\d{1,15}$/.test(event.target.value) ? Number(event.target.value) : event.target.value)}
                  // not while it is typed: `1,234` is the begin of `1,234,567`
                  onBlur={() => { const number = typeof own === 'number' && typeof given === 'string' ? wholeNumberOf(given) : null; if (number !== null) change(name, number) }}
                />
              )}
              <span id={`${id}-${name}`} className="mt-1 block text-secondary wrap-anywhere">
                {isWrong && <span className="block font-medium text-destructive">{t('quality.values.wrong')}</span>}
                {t('quality.values.ofPackage', { value: visible(sayValue(texts, own)) })}
                {Array.isArray(own) && ` ${t('quality.values.lines')}`}
              </span>
            </div>
          )
        })}
      </fieldset>
    </details>
  )
}
