/** How bad a finding of one judge is (EVA-2), to change: a word where there is one bad result alone, and else up to which result it is critical, high or medium. All others that are not good are low. */
import { type ComponentProps, useId, useState } from 'react'
import { isSingle, NAMED, SEVERITIES, severityFrom, type Severity, severityWith } from '@nexgile/agent-spec/severity'
import { type NumberInputOptions, useNumberInput } from '@nexgile/ui/typed-number'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { severityProblem } from '../form.ts'
import { markOf, type ScaleOfJudge, severityWords, type UpTo } from '../words.ts'

export interface SeverityFieldsProps {
  /** Of the judge. */
  title: string
  scale: ScaleOfJudge
  /** Undefined: nobody says it here. */
  value: UpTo | undefined
  /** What the file of the package says. */
  ofPackage: UpTo | null
  /** What a ready judge begins with. */
  proposed: UpTo | null
  onChange(value: UpTo | undefined): void
}

/** On a scale of a hundred nobody looks for a number in a list. */
const MOST_IN_A_LIST = 20

/** What is no whole number is none that the judge can give, and the sentence below says which it can. */
function ResultField({ value, onChange, ...shared }: Pick<NumberInputOptions, 'value' | 'onChange'> & Omit<ComponentProps<'input'>, 'value' | 'onChange'>) {
  const { input } = useNumberInput({ value, onChange, isWhole: true })
  return <input {...shared} {...input} aria-invalid={shared['aria-invalid'] ?? input['aria-invalid']} />
}

export function SeverityFields({ title, scale, value, ofPackage, proposed, onChange }: SeverityFieldsProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const problem = value && severityProblem(value, scale)
  const { least, goodFrom } = scale
  const isTyped = goodFrom - least > MOST_IN_A_LIST
  const shared = { 'aria-invalid': problem ? (true as const) : undefined, 'aria-describedby': problem ? `${id}-problem` : undefined, className: FIELD }
  const change = (word: Severity, upTo: number | undefined): void => onChange(severityWith(value, word, upTo, scale, { isTyped }))
  return (
    <details data-severity-of={title} open={isOpen} onToggle={(event) => setOpen(event.currentTarget.open)} className="text-label">
      <summary aria-describedby={`${id}-judge`} className="inline-flex min-h-8 max-w-full cursor-pointer items-center text-secondary underline underline-offset-2 wrap-anywhere pointer-coarse:min-h-11">
        {t('quality.severity', { what: problem ? '…' : value || ofPackage ? severityWords(texts, (value ?? ofPackage)!, scale) : t('quality.severity.unsaid') })}
      </summary>
      <fieldset className="space-y-2 pt-1 pb-2">
        <legend id={`${id}-judge`} className="sr-only">{t('quality.severity.of', { judge: visible(title) })}</legend>
        <label className="flex min-h-8 items-start gap-2 pointer-coarse:min-h-11">
          <input type="checkbox" className="mt-1 size-4 shrink-0" checked={value !== undefined} onChange={(event) => onChange(event.target.checked ? (proposed ?? ofPackage ?? severityFrom({}, scale)) : undefined)} />
          <span className="min-w-0">
            <span className="block">{t('quality.severity.say')}</span>
            <span className="block text-secondary">{t('quality.severity.why')}</span>
          </span>
        </label>
        {value && isSingle(scale) && (
          <label className="flex flex-wrap items-center gap-2">
            {t('quality.severity.oneIs', { result: markOf(texts, scale, least) })}
            <select {...shared} className={`${FIELD} w-auto`} value={SEVERITIES.find((word) => value[word] !== undefined) ?? 'low'} onChange={(event) => onChange({ [event.target.value]: least })}>
              {SEVERITIES.map((word) => (
                <option key={word} value={word}>
                  {t(`severity.${word}`)}
                </option>
              ))}
            </select>
          </label>
        )}
        {value && !isSingle(scale) && (
          <div className="grid gap-2 sm:grid-cols-3">
            {NAMED.map((word) => (
              <label key={word} className="min-w-0">
                <span className="mb-1 block">{t('quality.severity.upTo', { severity: t(`severity.${word}`) })}</span>
                {isTyped ? (
                  <ResultField {...shared} value={value[word]} onChange={(upTo) => change(word, upTo)} />
                ) : (
                  <select {...shared} value={value[word] ?? ''} onChange={(event) => change(word, event.target.value === '' ? undefined : Number(event.target.value))}>
                    <option value="">{t('quality.severity.noResult')}</option>
                    {Array.from({ length: goodFrom - least }, (_, index) => least + index).map((result) => (
                      <option key={result} value={result}>
                        {markOf(texts, scale, result)}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            ))}
          </div>
        )}
        {problem && (
          <p id={`${id}-problem`} className="font-medium text-destructive">
            {problem.why === 'outside' ? t('quality.severity.outside', { from: markOf(texts, scale, least), to: markOf(texts, scale, goodFrom - 1) }) : t('quality.severity.further', { severity: t(`severity.${problem.severity}`) })}
          </p>
        )}
        {ofPackage && value && <p className="text-secondary">{t('quality.severity.ofPackage', { what: severityWords(texts, ofPackage, scale) })}</p>}
      </fieldset>
    </details>
  )
}
