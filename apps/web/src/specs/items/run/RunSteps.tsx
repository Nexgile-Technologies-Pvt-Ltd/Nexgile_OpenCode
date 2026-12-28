/** The steps of a cloud run (CWK-2): as bars in the item, and as a list with what each step did on the run's page. */
import { useTranslation } from 'react-i18next'
import { Ban, Check, CircleDashed, Eye, FlaskConical, GitPullRequest, Hammer, LoaderCircle, MousePointerClick, Search, Square, X, type LucideIcon } from 'lucide-react'
import type { CloudRunStep, CloudRunStepName, CloudRunStepState } from '@nexgile/platform-client'
import { barOf, barWords, factWords, lacksAnswer, modelsOf, reasonWords, stateWords, STEP_NAMES, stepTime, stepTitle } from './run-model'

const STEP_ICONS: Readonly<Record<CloudRunStepName, LucideIcon>> = { plan: Search, build: Hammer, check: Eye, tests: FlaskConical, try: MousePointerClick, pull_request: GitPullRequest }
const STATE_ICONS: Readonly<Record<CloudRunStepState, LucideIcon>> = { waits: CircleDashed, running: LoaderCircle, done: Check, not_possible: Ban, failed: X, stopped: Square }

/** The state of a step as a symbol; the words stand beside it for a screen reader. */
function StateIcon({ state, className = 'size-4' }: { state: CloudRunStepState; className?: string }) {
  const Icon = STATE_ICONS[state]
  return <Icon aria-hidden="true" className={`run-state-icon ${className}`} data-state={state} />
}

/** One bar for each step that exists here. What it says stands in words too, so no bar speaks by its colour alone. */
export function RunBars({ steps }: { steps: readonly CloudRunStep[] }) {
  const { t } = useTranslation()
  const now = steps.findIndex((step) => step.state === 'running')
  return (
    <div className="run-bars" data-run-bars="">
      <ol style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((step, index) => {
          const { state, filled, isCounted } = barOf(step)
          return (
            <li key={step.step} data-run-bar={step.step} data-state={state} aria-current={state === 'running' ? 'step' : undefined}>
              <span className="sr-only">{barWords(steps, index, t)}</span>
              <span aria-hidden="true" className="run-bar"><span style={{ inlineSize: `${Math.round(filled * 100)}%` }} data-counted={isCounted ? '' : undefined} /></span>
              <span aria-hidden="true" className="run-bar-name">
                {state !== 'done' && state !== 'waits' && state !== 'running' && <StateIcon state={state} className="size-3" />}
                {t(STEP_NAMES[step.step])}
              </span>
            </li>
          )
        })}
      </ol>
      {/* Where the names do not fit under the bars, the one at work stands here */}
      {now >= 0 && <p aria-hidden="true" className="run-bars-now">{t('specs.cloudRun.steps.placeShort', { n: now + 1, count: steps.length, name: t(STEP_NAMES[steps[now]!.step]) })}</p>}
    </div>
  )
}

function StepRow({ step, now }: { step: CloudRunStep; now: number }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const Icon = STEP_ICONS[step.step]
  const time = stepTime(step, now, t, locale)
  const facts = factWords(step, t, locale)
  const reason = reasonWords(step, t, locale)
  const models = modelsOf(step, t, locale)
  return (
    <li className="run-step" data-run-step={step.step} data-state={step.state} data-reason={step.reason ?? undefined}>
      <span aria-hidden="true" className="run-step-icon"><Icon className="size-3.5" /></span>
      <div className="min-w-0 flex-1">
        <p>
          <span className="font-semibold">{stepTitle(step, t, locale)}</span>
          {time && <span className="text-foreground/70" data-run-step-time="">{' '}{time}</span>}
        </p>
        {facts && <p className="text-foreground/70" data-run-step-facts="">{facts}</p>}
        {reason && <p className="run-step-reason" data-run-step-reason="">{reason}</p>}
        {step.summary && <p dir="auto" className="text-foreground/70 [overflow-wrap:anywhere]" data-run-step-summary="">{step.summary}</p>}
        {models.length > 0 && (
          <p className="run-step-models" data-run-step-models="">
            {models.map(({ words, tip }, n) => <span key={n} title={tip}>{words}</span>)}
          </p>
        )}
        {lacksAnswer(step) && <p className="run-step-reason" data-run-step-replaced="">{t('specs.cloudRun.models.noAnswer')}</p>}
      </div>
      <span className="run-step-state">
        <StateIcon state={step.state} />
        <span className="sr-only">{stateWords(step, t)}</span>
      </span>
    </li>
  )
}

export function RunStepList({ steps, now, label }: { steps: readonly CloudRunStep[]; now: number; label: string }) {
  return <ol aria-label={label} className="run-steps">{steps.map((step) => <StepRow key={step.step} step={step} now={now} />)}</ol>
}
