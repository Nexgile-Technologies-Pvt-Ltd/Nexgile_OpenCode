/** What a press on one of the models would write into the draft, as the service does it (`@nexgile/agent-spec/pick-model`, `withModel`). */
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { StudioModelChoice, StudioPickedModel } from '@nexgile/platform-client'

export interface Take {
  role: string
  /** The role that steps in for it. Null: there is no second model. */
  reserve: string | null
  /** The project says already which one steps in, and that stays. */
  isKept: boolean
}

/** Its role, and another one that steps in for it. For a model beside the proposal, that can be the proposal. */
export function takeOf({ picked, reserve }: Pick<StudioModelChoice, 'picked' | 'reserve'>, { role }: Pick<StudioPickedModel, 'role'>, { models }: Pick<PackageModel, 'models'>): Take {
  const all = models?.models ?? {}
  const said = Object.hasOwn(all, role) ? all[role]!.reserve : undefined
  if (said !== undefined) return { role, reserve: said, isKept: true }
  const other = reserve && reserve.role !== role ? reserve.role : picked.find((one) => one.role !== role)?.role
  return { role, reserve: other ?? null, isKept: false }
}

/** The draft says all of it, so there is nothing to write. */
export const isInDraft = ({ role, reserve, isKept }: Take, agent: string, { agents }: Pick<PackageModel, 'agents'>): boolean =>
  Object.hasOwn(agents, agent) && agents[agent]!.model === role && (isKept || reserve === null)

export const yamlOf = (agent: string, { role, reserve }: Take): string =>
  [`# agents/${agent}.yaml`, `model: ${role}`, ...(reserve === null ? [] : ['', '# models.yaml', 'models:', `  ${role}:`, `    reserve: ${reserve}`])].join('\n')
