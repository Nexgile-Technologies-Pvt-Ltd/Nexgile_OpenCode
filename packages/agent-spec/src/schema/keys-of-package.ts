/** Which keys of the area the steps `protect` of a package name, and for what: for the page of a key, and before somebody deletes one. */
import { type KeyPurpose, type ProtectWay, purposeOf } from '../protect/index.ts'
import type { AgentPackage } from './package.ts'
import { walkSteps } from './workflows.ts'

export interface KeyInPackage {
  /** The name of the secret of the area. */
  key: string
  purpose: KeyPurpose
  way: ProtectWay
  workflow: string
  workflowTitle: string
  step: string
  stepTitle: string
}

export function keysOfPackage({ workflows }: Pick<AgentPackage, 'workflows'>): KeyInPackage[] {
  const found: KeyInPackage[] = []
  for (const workflow of Object.values(workflows)) walkSteps(workflow, (step) => {
    if (step.kind !== 'protect') return
    const add = (key: string | undefined, purpose: KeyPurpose): void => {
      if (key !== undefined) found.push({ key, purpose, way: step.way, workflow: workflow.id, workflowTitle: workflow.title, step: step.id, stepTitle: step.title })
    }
    for (const key of [step.key, ...(step.more_keys ?? [])]) add(key, purposeOf(step.do))
    for (const key of [step.sign_with, step.signed_by]) add(key, 'sign')
  })
  return found
}
