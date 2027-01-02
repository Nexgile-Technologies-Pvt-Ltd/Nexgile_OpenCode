/** Small pieces of the pages about tests (EVL-4). */
import { useId, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { CARD, SECTION_TITLE } from '../layout'
import type { StudioTestResults } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { Problem } from '../changes/parts'
import { isRefused } from '../once'
import { testsProblem } from './problems'
import { placesIn, understood, valueWords, whyNotTyped, type Field, type Fields } from './values'

export const FIELD = 'min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent aria-[invalid]:border-destructive'
export const LABEL = 'text-label-sm font-medium text-secondary'
export { SUMMARY } from '../layout'

/** A refusal as a notice in the page, and a lost connection as everywhere else. */
export function Refused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = testsProblem(t, error)
  if ('text' in problem) return <Notice>{problem.text}</Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}

/** A chosen file that the service has not looked at. When no answer came, the file is still there and can go out again: nobody has to choose it once more. */
export const NotLooked = ({ error, onRetry }: { error: unknown; onRetry(): void }) =>
  (error === null || isRefused(error) ? <Refused error={error} /> : <Problem error={error} onRetry={onRetry} />)

/** With a `heading` the focus can go there, when the section is the answer to what a person did. */
export function Section({ title, name, heading, children }: { title: string; name: string; heading?: RefObject<HTMLHeadingElement>; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-tests-part={name}>
      <h3 id={id} ref={heading} tabIndex={heading && -1} className={SECTION_TITLE}>{title}</h3>
      {children}
    </section>
  )
}

/** A text with some of its words marked, the longest first: "Ann Lee" and not only "Ann". */
export function Marked({ text, words }: { text: string; words: readonly string[] }) {
  const some = words.filter((word) => word !== '' && text.includes(word)).sort((a, b) => b.length - a.length)
  if (some.length === 0) return text
  const parts = text.split(new RegExp(`(${some.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'u'))
  return parts.map((part, index) => (index % 2 === 1 ? <mark key={index} className="rounded-sm bg-accent/20 px-0.5 font-semibold text-foreground" data-perhaps-name="">{part}</mark> : part))
}

/** The values of a case, each with the title of its field. `marks`: words to mark in them. */
export function Values({ values, fields, marks = [] }: { values: Fields; fields: readonly Field[]; marks?: readonly string[] }) {
  const { t } = useTranslation()
  const places = placesIn(values)
  if (places.length === 0) return <p className="text-secondary">{t('studio.tests.value.nothing')}</p>
  return (
    <dl className="grid min-w-0 grid-cols-[minmax(min(7rem,45%),1fr)_minmax(0,2fr)] gap-x-3 gap-y-1">
      {places.map(([place, value]) => {
        const field = fields.find(({ id }) => id === place)
        return (
          <div key={place} className="contents" data-case-value={place}>
            <dt dir="auto" className="text-secondary wrap-anywhere">{field?.title ?? place}</dt>
            <dd dir="auto" className="whitespace-pre-wrap wrap-anywhere"><Marked text={valueWords(t, value, field?.type)} words={marks} /></dd>
          </div>
        )
      })}
    </dl>
  )
}

/** "12 pass, 2 fail" */
export function resultWords(t: ReturnType<typeof useTranslation>['t'], { passed, failed, couldNotRun }: StudioTestResults): string {
  return [
    t('studio.tests.results.passed', { count: passed, number: formatNumber(passed) }),
    t('studio.tests.results.failed', { count: failed, number: formatNumber(failed) }),
    ...(couldNotRun > 0 ? [t('studio.tests.results.couldNotRun', { count: couldNotRun, number: formatNumber(couldNotRun) })] : []),
  ].join(', ')
}

/** A field for one value: yes or no, one of a few, a day, or a text. */
export function ValueField({ id, field, value, onChange, disabled, isWrong = false, label }: { id: string; field: Field; value: string; onChange(value: string): void; disabled?: boolean; isWrong?: boolean; label: string }) {
  const { t } = useTranslation()
  const choices = field.type === 'boolean' ? [['true', t('studio.tests.value.yes')], ['false', t('studio.tests.value.no')]] : field.values.map((one) => [one, one])
  const common = { id, disabled, 'aria-invalid': isWrong || undefined, 'aria-describedby': isWrong ? `${id}-wrong` : undefined, 'data-value-field': field.id }
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={`${LABEL} wrap-anywhere`}>{label}</label>
      {choices.length > 0 ? (
        <select {...common} value={value} onChange={(event) => onChange(event.target.value)} className={`${FIELD} h-9 w-full`}>
          <option value="">{t('studio.tests.value.choose')}</option>
          {choices.map(([one, words]) => <option key={one} value={one}>{words}</option>)}
        </select>
      ) : (
        <input
          {...common} type={field.type === 'date' ? 'date' : 'text'} dir="auto" value={value} onChange={(event) => onChange(event.target.value)}
          onBlur={() => { if (understood(field, value) !== value) onChange(understood(field, value)) }} className={`${FIELD} h-9 w-full`}
        />
      )}
      {isWrong && <p id={`${id}-wrong`} className="text-label-sm text-destructive wrap-anywhere">{whyNotTyped(field, value) ?? t(`studio.tests.wrong.${field.type === 'number' ? 'decimal' : ['integer', 'decimal', 'date'].includes(field.type) ? field.type : 'value'}`)}</p>}
    </div>
  )
}
