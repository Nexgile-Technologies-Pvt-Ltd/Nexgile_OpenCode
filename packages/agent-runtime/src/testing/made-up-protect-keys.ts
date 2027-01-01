/** The keys of an area for steps that encrypt and sign, made up: each name has the one that everybody can make again, of the kind that the steps of the package use it for. */
import type { ProtectWay } from '@nexgile/agent-spec/protect'
import { type AgentPackage, walkSteps } from '@nexgile/agent-spec/schema'
import type { KeyRing } from '@nexgile/protect'
import { StepProblem } from '../interpreter/index.ts'
import { madeUpRing, type ProtectKeys } from '../protect/index.ts'

export class MadeUpProtectKeys implements ProtectKeys {
  private readonly ways = new Map<string, ProtectWay>()

  constructor({ workflows }: Pick<AgentPackage, 'workflows'>) {
    for (const workflow of Object.values(workflows)) walkSteps(workflow, (step) => {
      if (step.kind === 'protect') for (const name of [step.key, ...(step.more_keys ?? []), step.sign_with, step.signed_by]) if (name !== undefined) this.ways.set(name, step.way)
    })
  }

  async read(_areaId: string, name: string): Promise<KeyRing> {
    const way = this.ways.get(name)
    if (!way) throw new StepProblem('no_key', `This area has no key "${name}".`)
    return madeUpRing(name, way)
  }
}
