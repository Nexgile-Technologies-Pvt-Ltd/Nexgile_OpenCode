/** Agents that ask other agents: what the Runtime keeps for every team, said before the release (docs/agents/teams.md). */
import { filePath, toolOf, type Agent, type Team } from '../schema/index.ts'
import { HERE, listed, type Add } from './finding.ts'
import type { Known } from './known.ts'

const PARTS = { read: 'reads', action: 'actions', rule: 'rules' } as const

export function checkTeams(known: Known, add: Add): void {
  for (const agent of Object.values(known.pkg.agents)) if (agent.team) checkTeam(known, agent, agent.team, add)
}

function checkTeam(known: Known, agent: Agent, team: Team, add: Add): void {
  const file = filePath('agents', agent.id)
  const own = new Set<string>([...agent.tools, ...(team.tools ?? [])])
  /** What some helper uses. With a helper that nobody can read, this is not known. */
  const used = new Set<string>()
  let isWhole = true

  team.helpers.forEach(({ agent: id, hands_over }, index) => {
    const path = ['team', 'helpers', index]
    if (id === agent.id) {
      add({ code: 'HELPER_HAS_HELPERS', file, path: [...path, 'agent'], message: `The agent "${agent.id}" stands among its own helpers, and would ask itself in a circle.`, fix: `Name another agent ${HERE}, or take this helper out.` })
      return
    }
    const helper = known.agent(id)
    if (!helper) {
      isWhole = false
      return
    }
    if (helper.team) {
      add({
        code: 'HELPER_HAS_HELPERS', file, path: [...path, 'agent'],
        message: `The helper "${id}" has helpers of its own (${listed(helper.team.helpers.map((other) => other.agent), 5)}). A team has one level.`,
        fix: `Take "team" out of ${filePath('agents', id)}, or let "${agent.id}" ask ${listed(helper.team.helpers.map((other) => other.agent), 5)} itself.`,
      })
    }
    if (!helper.input) {
      add({
        code: 'HELPER_WITHOUT_INPUT', file: filePath('agents', id), path: [],
        message: `The agent "${agent.id}" asks "${id}" as a helper, and "${id}" does not say what it needs to know.`,
        fix: `Add "input" to ${filePath('agents', id)}: { type: object, properties: { orderId: { type: string } }, required: [orderId] }, with the fields that the helper needs.`,
      })
    }
    const actions = new Set(known.actionsOf(helper))
    const missing = helper.tools.filter((ref) => !own.has(ref) && (toolOf(ref).kind !== 'action' || actions.has(toolOf(ref).id)))
    for (const ref of helper.tools) used.add(ref)
    if (missing.length > 0) {
      add({
        code: 'HELPER_WITHOUT_RIGHT', file, path: [...path, 'agent'],
        message: `The helper "${id}" uses ${listed(missing, 5)}, and "${agent.id}" has no right to ${missing.length === 1 ? 'it' : 'them'}. A helper may never do more than the agent that asks it.`,
        fix: `Add ${listed(missing, 5)} to "tools" under "team" in ${file}, or take ${missing.length === 1 ? 'it' : 'them'} out of ${filePath('agents', id)}.`,
      })
    }
    const changes = new Map<string, string>()
    for (const name of actions) {
      const object = known.action(name)?.object
      if (object !== undefined && !changes.has(object)) changes.set(object, name)
    }
    for (const [object, action] of changes) {
      if (hands_over?.includes(object)) continue
      add({
        code: 'WRITE_WITHOUT_HANDOVER', file, path,
        message: `The helper "${id}" can change the object "${object}" with "${action}", and "${agent.id}" does not hand the right to it over.`,
        fix: `Write hands_over: [${[...(hands_over ?? []), object].join(', ')}] for this helper ${HERE}, or take "action:${action}" out of ${filePath('agents', id)}.`,
      })
    }
    hands_over?.forEach((object, at) => {
      if (changes.has(object) || known.is('objects', object) === 'absent') return
      // an action that nobody can read may be about this object
      if ([...actions].some((name) => known.action(name) === undefined)) return
      add({
        code: 'TEAM_GIVES_TOO_MUCH', file, path: [...path, 'hands_over', at],
        message: `"${agent.id}" hands "${object}" over to the helper "${id}", which has no action that changes it.`,
        fix: `Take "${object}" out of "hands_over" ${HERE}.`,
      })
    })
  })

  if (!isWhole) return
  team.tools?.forEach((ref, index) => {
    const { kind, id } = toolOf(ref)
    // a wrong name is one mistake, and is said already
    if (used.has(ref) || known.is(PARTS[kind], id) === 'absent') return
    add({
      code: 'TEAM_GIVES_TOO_MUCH', file, path: ['team', 'tools', index],
      message: `No helper of "${agent.id}" uses "${ref}".`,
      fix: `Take "${ref}" out ${HERE}, or add it to the helper that needs it.`,
    })
  })
}
