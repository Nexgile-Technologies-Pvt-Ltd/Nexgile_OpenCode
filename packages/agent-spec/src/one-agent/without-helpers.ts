/** A supervisor that does the work of its helpers itself. It had the right to all their tools before, so no policy changes. */
import type { Agent, AgentPackage } from '../schema/index.ts'
import { helpersOf } from './at-work.ts'
import { labelsOf, limitsOf, notesOnModel, partFor, toolsOf, words } from './join.ts'

export function withoutHelpers(pkg: Pick<AgentPackage, 'agents'>, supervisor: Agent): { agent: Agent; notes: string[] } {
  const helpers = helpersOf(pkg, supervisor)
  const { team: _, ...alone } = supervisor
  const all = [supervisor, ...helpers]
  const text = [
    supervisor.instructions.trimEnd(),
    'You have no helpers: you work alone. Where this text tells you to ask one of them, do that work yourself, with your own tools. This is how each of them would do it.',
    ...helpers.map(partFor),
  ].join('\n\n')
  return {
    // the budget of a supervisor held for its helpers too
    agent: { ...alone, ...words(supervisor.role, `${text}\n`), ...labelsOf(all), ...toolsOf(all, [], supervisor), ...limitsOf(all.map((agent) => ({ agent, times: 1 })), 0), timeout: supervisor.timeout ?? '10m' },
    notes: notesOnModel(supervisor.model, all),
  }
}
