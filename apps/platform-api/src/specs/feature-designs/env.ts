/** MAP-4, how features work inside: what the process starts, for main.ts. */
import { registerAgentJobKind } from '../agent-jobs/service.ts'
import { designUpdateKind } from './kind.ts'

/** The agent job's kind (API and worker roles). Returns the function that removes it. */
export const startFeatureDesigns = (): (() => void) => registerAgentJobKind(designUpdateKind)
