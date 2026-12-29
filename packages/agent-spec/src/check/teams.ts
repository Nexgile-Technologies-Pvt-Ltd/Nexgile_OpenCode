/** Agents that ask other agents: what the Runtime keeps for every team, said before the release (docs/agents/teams.md). */
import { levelsOf } from '../others/index.ts'
import { filePath, nameOfHelper, ownHelpersOf, PACKAGE_LIMITS, toolOf, type Agent, type Team } from '../schema/index.ts'
import { HERE, listed, type Add } from './finding.ts'
import type { Known } from './known.ts'
import { circles, wayRound } from './order.ts'

const PARTS = { read: 'reads', action: 'actions', rule: 'rules' } as const

export function checkTeams(known: Known, add: Add): void {
  checkLevels(known, add)
  for (const agent of Object.values(known.pkg.agents)) if (agent.team) checkTeam(known, agent, agent.team, add)
}

/** Agents that ask each other in a circle, and teams that go too deep. */
function checkLevels(known: Known, add: Add): void {
  const { agents } = known.pkg
  const placeOf = (from: string, to: string) => ['team', 'helpers', agents[from]!.team!.helpers.findIndex((helper) => helper.package === undefined && helper.agent === to), 'agent']
  const next = new Map(Object.values(agents).map((agent) => [agent.id, [...new Set(ownHelpersOf(agent))].filter((id) => Object.hasOwn(agents, id))]))
  const inCircles = new Set<string>()
  for (const group of circles(next)) {
    for (const id of group) inCircles.add(id)
    const start = [...group].sort()[0]!
    const way = wayRound(start, group, next)
    add({
      code: 'HELPER_HAS_HELPERS', file: filePath('agents', start), path: placeOf(start, way[1]!),
      message: way.length === 2 ? `The agent "${start}" stands among its own helpers, and would ask itself in a circle.` : `These agents ask each other in a circle: ${way.map((id) => `"${id}"`).join(' → ')}.`,
      fix: `Name another agent ${HERE}, or take this helper out.`,
    })
  }
  const asked = new Set([...next.values()].flat())
  for (const id of next.keys()) {
    // a team is said once, at the agent that asks first
    if (asked.has(id) || agents[id]!.team === undefined) continue
    const levels = levelsOf(agents, id)
    if (levels <= PACKAGE_LIMITS.teamLevels || levels === Number.POSITIVE_INFINITY) continue
    const deepest = next.get(id)!.find((helper) => levelsOf(agents, helper) === levels - 1)!
    add({
      code: 'HELPER_HAS_HELPERS', file: filePath('agents', id), path: placeOf(id, deepest),
      message: `The team of "${id}" has ${levels} levels, and at most ${PACKAGE_LIMITS.teamLevels} are possible: an agent, its helpers, and theirs.`,
      fix: `Take "team" out of an agent below "${deepest}", or let "${id}" ask its helpers itself.`,
    })
  }
}

function checkTeam(known: Known, agent: Agent, team: Team, add: Add): void {
  const file = filePath('agents', agent.id)
  const own = new Set<string>([...agent.tools, ...(team.tools ?? [])])
  /** What some helper uses. With a helper that nobody can read, this is not known. */
  const used = new Set<string>()
  let isWhole = true

  team.helpers.forEach((one, index) => {
    const { agent: id, hands_over } = one
    const path = ['team', 'helpers', index]
    if (one.package !== undefined) {
      if (!one.expects.changes || agent.mode === 'act') return
      add({
        code: 'HELPER_WITHOUT_RIGHT', file, path: [...path, 'expects', 'changes'],
        message: `The helper "${nameOfHelper(one)}" may change something, and "${agent.id}" only reads ("mode: read"). An agent that only reads has no helper that changes something.`,
        fix: `Write "mode: act" into ${file}, or take "changes" out ${HERE}: then only a release that reads is taken.`,
      })
      return
    }
    const helper = known.agent(id)
    if (id === agent.id) return
    if (!helper) {
      isWhole = false
      return
    }
    if (!helper.input) {
      add({
        code: 'HELPER_WITHOUT_INPUT', file: filePath('agents', id), path: [],
        message: `The agent "${agent.id}" asks "${id}" as a helper, and "${id}" does not say what it needs to know.`,
        fix: `Add "input" to ${filePath('agents', id)}: { type: object, properties: { orderId: { type: string } }, required: [orderId] }, with the fields that the helper needs.`,
      })
    }
    // what the helpers of this helper use has to be in its hands too
    const needs = [...new Set([...helper.tools, ...(helper.team?.tools ?? [])])]
    const actions = new Set(known.teamOf(helper).filter((member) => member.id !== agent.id).flatMap((member) => known.actionsOf(member)))
    const missing = needs.filter((ref) => !own.has(ref) && (toolOf(ref).kind !== 'action' || actions.has(toolOf(ref).id)))
    for (const ref of needs) used.add(ref)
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
