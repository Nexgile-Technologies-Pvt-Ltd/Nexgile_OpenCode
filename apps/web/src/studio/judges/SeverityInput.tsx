/** How bad a finding of one judge is (EVA-2), to change: a word where there is one bad result alone, and else up to which result it is critical, high or medium. */
import { useTranslation } from 'react-i18next'
import { SEVERITIES, type JudgeSeverity, type Severity } from '@nexgile/agent-spec/schema'
import type { StudioJudgeCounts } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { FIELD, LABEL } from './parts'
import { isSingle, NAMED, severityFrom, severityWords } from './severity-fields'
import { severityWord } from './Severity'
import { resultWords } from './words'

export interface SeverityInputProps {
  id: string
  /** Of the judge, for whoever hears the page. */
  title: string
  scale: Pick<StudioJudgeCounts, 'kind' | 'least' | 'goodFrom'>
  /** Undefined: nobody says how bad a finding is. */
  value: JudgeSeverity | undefined
  onChange(value: JudgeSeverity | undefined): void
  /** What it begins with once somebody says it. */
  start?: JudgeSeverity | undefined
  /** It may stay unsaid. */
  mayBeUnsaid: boolean
  problem?: string | null | undefined
  disabled: boolean
}

export function SeverityInput({ id, title, scale, value, onChange, start, mayBeUnsaid, problem, disabled }: SeverityInputProps) {
  const { t } = useTranslation()
  const { kind, least, goodFrom } = scale
  const single = isSingle(scale)
  const described = [problem && `${id}-problem`, value && !single && `${id}-says`].filter(Boolean).join(' ') || undefined
  const wrong = { 'aria-invalid': problem ? (true as const) : undefined, 'aria-describedby': described, disabled }
  const change = (word: Severity, upTo: number | undefined) => {
    const next = { ...value, [word]: upTo }
    // a word after it that would say nothing any more goes. While somebody types a number, nothing goes: the problem stands there instead
    if (upTo !== undefined && kind !== 'percent') for (const later of NAMED.slice(NAMED.indexOf(word as (typeof NAMED)[number]) + 1)) if (next[later] !== undefined && next[later] <= upTo) next[later] = undefined
    onChange(severityFrom(next, scale))
  }
  const results = Array.from({ length: Math.min(100, goodFrom - least) }, (_, index) => least + index)
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" data-severity-of={id}>
      <legend className="sr-only">{t('studio.judges.severity.of', { title })}</legend>
      {mayBeUnsaid && (
        <label className="flex min-h-8 min-w-0 items-center gap-2 text-label-sm">
          <input type="checkbox" checked={value !== undefined} disabled={disabled} onChange={(event) => onChange(event.target.checked ? start ?? severityFrom({}, scale) : undefined)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-severity-said="" />
          <span className="min-w-0 wrap-anywhere">{t('studio.judges.severity.say')}</span>
        </label>
      )}
      {value && single && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <label htmlFor={`${id}-one`} className={LABEL}>{t('studio.judges.severity.oneIs', { result: resultWords(t, scale, least) })}</label>
          <select
            id={`${id}-one`} value={SEVERITIES.find((word) => value[word] !== undefined) ?? 'low'} {...wrong} className={`${FIELD} h-9`} data-severity-one=""
            onChange={(event) => onChange({ [event.target.value]: least } as JudgeSeverity)}
          >
            {SEVERITIES.map((word) => <option key={word} value={word}>{severityWord(t, word)}</option>)}
          </select>
        </div>
      )}
      {value && !single && (
        <>
          <div className="grid min-w-0 grid-cols-3 gap-2">
            {NAMED.map((word) => (
              <div key={word} className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-${word}`} className={`${LABEL} wrap-anywhere`}>{t('studio.judges.severity.goesTo', { severity: severityWord(t, word) })}</label>
                {kind === 'percent' ? (
                  <input
                    id={`${id}-${word}`} type="number" inputMode="numeric" min={least} max={goodFrom - 1} step={1} value={value[word] ?? ''} {...wrong} className={`${FIELD} h-9 w-full`} data-severity-to={word}
                    onChange={(event) => change(word, event.target.value === '' ? undefined : Math.trunc(event.target.valueAsNumber))}
                  />
                ) : (
                  <select id={`${id}-${word}`} value={value[word] ?? ''} {...wrong} onChange={(event) => change(word, event.target.value === '' ? undefined : Number(event.target.value))} className={`${FIELD} h-9 w-full`} data-severity-to={word}>
                    <option value="">{t('studio.judges.severity.none')}</option>
                    {results.map((one) => <option key={one} value={one}>{resultWords(t, scale, one)}</option>)}
                  </select>
                )}
              </div>
            ))}
          </div>
          {!problem && <p id={`${id}-says`} className="text-label-sm text-secondary" data-severity-says="">{t('studio.judges.severity.says', { all: formatList(severityWords(t, value, scale)) })}</p>}
        </>
      )}
      {problem && <p id={`${id}-problem`} className="text-label-sm text-destructive wrap-anywhere" data-severity-problem="">{problem}</p>}
    </fieldset>
  )
}
