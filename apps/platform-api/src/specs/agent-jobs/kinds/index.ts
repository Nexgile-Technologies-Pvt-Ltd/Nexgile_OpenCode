/** SAG-08's check kinds of agent jobs: `analyze_requirements` and `check_against_code`. */
import { registerAgentJobKind } from '../service.ts'
import { analyzeKind } from './analyze.ts'
import { checkKind } from './check.ts'

export { analyzeKind, checkKind }

let registered = false
/** Registers both kinds (once per process). */
export function registerAgentCheckKinds(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(analyzeKind)
  registerAgentJobKind(checkKind)
}
