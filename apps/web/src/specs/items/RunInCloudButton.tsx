/**
 * **Run in cloud** on a work item (HND-02 step 8), on the item page's header. While the item has an active run it reads
 * **View run** and goes to the run panel; for a Done or Canceled item, or someone without `workItem.write`, it is disabled and says why next to it
 * (`aria-describedby`, so the reason is read with the button). Where it is the item's next step it says there what a run
 * does. The rules are `runButtonState` in `cloud-run-model.ts`.
 */
import { forwardRef, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useWhoCan } from '../components/only-read'
import type { RunButtonState } from './cloud-run-model'

export interface RunInCloudButtonProps {
  state: RunButtonState
  onRun(): void
  onView(): void
  /** Beside the run itself (WRK-2) nobody needs to be told what one does. */
  isBare?: boolean
}

export const RunInCloudButton = forwardRef<HTMLButtonElement, RunInCloudButtonProps>(function RunInCloudButton({ state, onRun, onView, isBare = false }, ref) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  if (state.kind === 'view') {
    return <SecondaryButton ref={ref} onClick={onView} data-run-in-cloud="view">{t('specs.cloudRun.button.view')}</SecondaryButton>
  }
  const Button = state.quiet ? SecondaryButton : PrimaryButton
  // beside "Ask the agent" and "Start agent chat", the button says what it does that they do not
  const about = state.reasonKey ?? (state.quiet || isBare ? null : 'specs.cloudRun.button.hint')
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        ref={ref}
        onClick={state.disabled ? undefined : onRun}
        disabled={state.disabled}
        aria-disabled={state.disabled}
        aria-describedby={about ? `${id}-reason` : undefined}
        data-run-in-cloud="run"
      >
        {t('specs.cloudRun.button.run')}
      </Button>
      {about && <span id={`${id}-reason`} className="text-label-sm text-foreground/70" data-run-in-cloud-reason={state.reasonKey ? 'refused' : 'hint'}>{who(about)}</span>}
    </span>
  )
})
