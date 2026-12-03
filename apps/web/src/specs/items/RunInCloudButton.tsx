/**
 * **Run in cloud** on a work item (HND-02 step 8), on the item page's header. While the item has an active run it reads
 * **View run** and goes to the run panel; for a Done or Canceled item, or someone without `workItem.write`, it is disabled and says why next to it
 * (`aria-describedby`, so the reason is read with the button). The rules are `runButtonState` in `cloud-run-model.ts`.
 */
import { forwardRef, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { RunButtonState } from './cloud-run-model'

export interface RunInCloudButtonProps {
  state: RunButtonState
  onRun(): void
  onView(): void
}

export const RunInCloudButton = forwardRef<HTMLButtonElement, RunInCloudButtonProps>(function RunInCloudButton({ state, onRun, onView }, ref) {
  const { t } = useTranslation()
  const id = useId()
  if (state.kind === 'view') {
    return <SecondaryButton ref={ref} onClick={onView} data-run-in-cloud="view">{t('specs.cloudRun.button.view')}</SecondaryButton>
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <PrimaryButton
        ref={ref}
        onClick={state.disabled ? undefined : onRun}
        disabled={state.disabled}
        aria-disabled={state.disabled}
        aria-describedby={state.reasonKey ? `${id}-reason` : undefined}
        data-run-in-cloud="run"
      >
        {t('specs.cloudRun.button.run')}
      </PrimaryButton>
      {state.reasonKey && <span id={`${id}-reason`} className="text-label-sm text-foreground/70" data-run-in-cloud-reason="">{t(state.reasonKey)}</span>}
    </span>
  )
})
