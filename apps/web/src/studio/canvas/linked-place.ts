/** The workflow and the step that a link names, when this version does not have them any more. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PictureStep } from '@nexgile/agent-picture'
import type { WorkflowOfPackage } from '@nexgile/agent-picture/files'

/** The step that is meant, by its id, or by its place when the id does not say which one. */
export function stepNamed(steps: readonly PictureStep[], name: string | null): PictureStep | null {
  if (name === null) return null
  const same = steps.filter(({ id }) => id === name)
  return (same.length === 1 ? same[0] : steps.find(({ key }) => key === name)) ?? null
}

/**
 * What to say of the address with which the page was opened. Null: all of it is there. It is not said again when the person goes on, or when
 * something that was there goes away later: that has words of its own. `steps` is asked only while something may be missing.
 */
export function useNotThere(query: URLSearchParams, workflows: readonly WorkflowOfPackage[], shown: WorkflowOfPackage | undefined, steps: () => readonly PictureStep[]): string | null {
  const { t } = useTranslation()
  const [workflow, step] = [query.get('workflow'), query.get('step')]
  const [linked, setLinked] = useState<{ workflow: string | null; step: string | null } | null>({ workflow, step })
  if (linked === null || !shown) return null
  if (linked.workflow === workflow && linked.step === step) {
    if (workflow && !workflows.some(({ id }) => id === workflow)) return t('studio.canvas.link.noWorkflow', { workflow, title: shown.title })
    if (step && stepNamed(steps(), step) === null) return t('studio.canvas.link.noStep', { step, title: shown.title })
  }
  setLinked(null)
  return null
}
