/**
 * OLD-1: the seven steps in a line, on a narrow page under each other: a list of buttons, each with the state of its step in words, its
 * number and one line. Pressing one shows its work below. The state is never told by colour alone.
 */
import { Check, CircleAlert, LoaderCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { OLD_SYSTEM_STEPS, type OldSystemStep, type OldSystemStepName } from '@nexgile/platform-client'
import { cardOf, STEP_KEYS, stateKey, whoseTurn } from './model'
import './old-system.css'

function Mark({ step }: { step: OldSystemStep }) {
  if (step.state === 'done') return <Check aria-hidden="true" />
  if (step.state === 'going') return <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />
  if (step.state === 'unavailable') return <CircleAlert aria-hidden="true" />
  return <>{OLD_SYSTEM_STEPS.indexOf(step.step) + 1}</>
}

export function StepCards({ steps, open, panelId, mayAct, userId, onOpen }: { steps: readonly OldSystemStep[]; open: OldSystemStepName; /** What a card shows. */ panelId: string; mayAct: boolean; /** Who looks. */ userId?: string; onOpen(step: OldSystemStepName): void }) {
  const { t } = useTranslation()
  return (
    <div className="old-steps">
      <ol role="list" aria-label={t('specs.oldSystem.steps')} data-old-steps={steps.length}>
        {steps.map((step) => {
          const { main, line } = cardOf(step, t)
          return (
            <li key={step.step}>
              <button type="button" aria-expanded={step.step === open} aria-controls={panelId} onClick={() => onOpen(step.step)} data-old-step={step.step} data-state={step.state}>
                <span className="old-step-mark" aria-hidden="true"><Mark step={step} /></span>
                <span className="old-step-name">{t(STEP_KEYS[step.step])}</span>
                <span className="old-step-state"><span className="sr-only">: </span>{t(stateKey(step.state, mayAct && !whoseTurn(step, userId)))}<span className="sr-only">. </span></span>
                <span className="old-step-main" data-old-step-main="">{main}</span>
                <span className="old-step-line"><span className="sr-only"> </span>{line}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
