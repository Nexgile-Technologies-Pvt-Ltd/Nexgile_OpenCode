import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { cn } from '../../lib/utils'

/**
 * PlanExitChoices — the three answers to a plan that Plan mode ended with `plan_exit`
 * (MSH-02, as in the Coding Agent): Implement here (the session switches to Code and
 * runs the plan), Keep refining (stay in Plan), Start fresh (a new Code session with the
 * plan). Once answered, the card shows the answer instead.
 */

export type PlanExitChoice = 'implement' | 'refine' | 'fresh'

interface PlanExitChoicesProps {
  /** The answer already given, if any */
  decision?: PlanExitChoice
  /** Whether the buttons are offered (only the last plan of the session) */
  active: boolean
  onChoose?: (choice: PlanExitChoice) => void | Promise<void>
  className?: string
}

const CHOICES: readonly PlanExitChoice[] = ['implement', 'refine', 'fresh']

export function PlanExitChoices({ decision, active, onChoose, className }: PlanExitChoicesProps) {
  const { t } = useTranslation()
  const [pending, setPending] = React.useState<PlanExitChoice | null>(null)
  const label = (choice: PlanExitChoice) =>
    choice === 'implement' ? t('plan.exit.implement') : choice === 'refine' ? t('plan.exit.refine') : t('plan.exit.fresh')

  if (decision) {
    return (
      <span data-plan-exit-decision={decision} className={cn('inline-flex items-center gap-1 text-label-sm text-tertiary', className)}>
        <Check aria-hidden className="size-3.5" />
        {decision === 'implement' ? t('plan.exit.decidedImplement') : decision === 'refine' ? t('plan.exit.decidedRefine') : t('plan.exit.decidedFresh')}
      </span>
    )
  }
  if (!active || !onChoose) return null

  return (
    <div role="group" aria-label={t('plan.exit.label')} className={cn('flex flex-wrap items-center justify-end gap-1.5', className)}>
      {CHOICES.map(choice => (
        <button
          key={choice}
          type="button"
          data-plan-exit-choice={choice}
          disabled={pending !== null}
          onClick={() => {
            setPending(choice)
            Promise.resolve(onChoose(choice)).finally(() => setPending(null))
          }}
          className={cn(
            'motion-press state-overlay inline-flex h-control shrink-0 items-center rounded-md px-2.5 text-label select-none disabled:opacity-60',
            choice === 'implement'
              ? 'bg-accent-solid font-medium text-on-accent'
              : 'bg-fill-hover text-secondary',
          )}
        >
          {label(choice)}
        </button>
      ))}
    </div>
  )
}
