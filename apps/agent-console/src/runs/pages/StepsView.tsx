/** The second depth: every step with its state, its time and what its models cost. What stands inside of another step is set in. */
import { useMemo } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { indentOf, lasted, moneyIn } from '../step-words.ts'
import { type StepLine, stepLines } from '../steps.ts'
import type { Tone } from '../sentence.ts'
import type { Times } from '../times.ts'
import { Dot } from './StateMark.tsx'
import { LongRows } from './LongRows.tsx'

const TONES: Record<StepLine['state'], Tone> = { open: 'waiting', done: 'good', failed: 'bad', skipped: 'plain', canceled: 'plain', back: 'plain', taken: 'good' }
const CELL = 'px-3 py-2 align-top'

/** `repeat`: the address from which the run is repeated from a step. Null: nobody can from there. Without it, this person repeats none. */
export function StepsView({ events, words, times, now, repeat }: { events: Parameters<typeof stepLines>[0]; words: Parameters<typeof stepLines>[1]; times: Times; now: number; repeat?: ((step: StepLine) => string | null) | undefined }) {
  const { t, language } = useTexts()
  const cost = moneyIn(language)
  const steps = useMemo(() => stepLines(events, words), [events, words])
  const to = (step: StepLine) => {
    const path = repeat?.(step)
    return path && (
      <Link to={path} aria-label={`${t('runs.steps.repeat')}: ${step.title}${step.place ? ` ${t('runs.steps.place', { place: step.place })}` : ''}`} className="font-medium underline underline-offset-2">
        {t('runs.steps.repeat')}
      </Link>
    )
  }
  return (
    // a table of numbers may be wider than a phone: it moves by itself, and the page does not
    <div className="max-w-5xl overflow-x-auto rounded-lg border bg-paper" tabIndex={0} role="region" aria-label={t('runs.depth.steps')}>
      <table className="w-full min-w-xl text-left text-label">
        <thead className="border-b text-secondary">
          <tr>
            {(['step', 'state', 'began', 'took', 'models', 'cost'] as const).map((name) => (
              <th key={name} scope="col" className={`${CELL} font-medium whitespace-nowrap`}>
                {t(`runs.steps.${name}` as TextKey)}
              </th>
            ))}
            {repeat && (
              <th scope="col" className={CELL}>
                <span className="sr-only">{t('runs.steps.repeat')}</span>
              </th>
            )}
          </tr>
        </thead>
        <LongRows items={steps} columns={repeat ? 7 : 6}>
          {(step) => (
            <tr key={step.key} className="border-b border-subtle last:border-0">
              <th scope="row" className={`${CELL} min-w-48 font-normal`}>
                <div className={indentOf(step.depth)}>
                  {step.depth > 0 && <span className="sr-only">{t('runs.steps.inside', { depth: step.depth })} </span>}
                  <span className="font-medium wrap-anywhere">{step.title}</span>
                  {step.place && <span className="text-secondary"> · {t('runs.steps.place', { place: step.place })}</span>}
                  {step.again > 0 && <span className="text-secondary"> · {t('runs.steps.again', { time: step.again + 1 })}</span>}
                  {step.retries > 0 && <span className="text-secondary"> · {t('runs.steps.retries', { count: step.retries })}</span>}
                </div>
              </th>
              <td className={`${CELL} whitespace-nowrap`}>
                <span className="inline-flex items-center gap-2">
                  <Dot tone={TONES[step.state]} />
                  {t(`runs.steps.state.${step.state}` as TextKey)}
                </span>
              </td>
              <td className={`${CELL} whitespace-nowrap tabular-nums`}>{times.moment(step.startedAt)}</td>
              <td className={`${CELL} whitespace-nowrap tabular-nums`}>{step.endedAt === null && step.state !== 'open' ? '' : lasted(language, (step.endedAt === null ? now : Date.parse(step.endedAt)) - Date.parse(step.startedAt))}</td>
              <td className={`${CELL} tabular-nums`}>{step.modelCalls || ''}</td>
              <td className={`${CELL} tabular-nums`}>{step.modelCalls > 0 ? cost.format(Number(step.costUsd)) : ''}</td>
              {repeat && <td className={`${CELL} whitespace-nowrap`}>{to(step)}</td>}
            </tr>
          )}
        </LongRows>
      </table>
    </div>
  )
}
