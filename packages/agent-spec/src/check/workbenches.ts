/** Agents with a workbench (docs/agents/workbench.md), in a step of its own or as a tool: what would make every run of them fail, or do more than their file says. */
import { type Action, type Agent, agentOfStep, filePath, type GitActionCall, isGitCall, isOfSites, type ProblemPath, type Step, toolOf, type Workbench } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

/** Steps in which an agent works beside others or several times. One workbench holds only one work. */
const NOT_THERE = { improve: 'lets the agent answer several times, and all answers would work in one folder', plan: 'lets several workers work side by side, and all of them would work in one folder', computer: 'gives the agent a browser and a folder of its own' } as const
const cannotHave = (kind: Step['kind']): kind is keyof typeof NOT_THERE => Object.hasOwn(NOT_THERE, kind)

export function checkWorkbenches(known: Known, add: Add): void {
  for (const agent of Object.values(known.pkg.agents)) {
    checkRequests(known, agent, add)
    if (!agent.workbench) continue
    const file = filePath('agents', agent.id)
    checkNetwork(known, `The agent "${agent.id}"`, agent.workbench, file, ['workbench'], add)
    checkMode(agent, agent.workbench, file, ['workbench', 'network', 'sites'], add)
    if (agent.chat) {
      add({
        code: 'WORKBENCH_NOT_THERE', file, path: ['workbench'],
        message: `People talk with the agent "${agent.id}", and an answer in a conversation has no workbench: its folder would belong to no case.`,
        fix: `Take "workbench" out ${HERE}. Or let the conversation start a workflow, in which another agent has it.`,
      })
    }
  }
  for (const workflow of Object.values(known.pkg.workflows)) {
    const file = filePath('workflows', workflow.id)
    for (const { step, path } of known.stepsOf(workflow)) {
      const id = agentOfStep(step)
      const agent = id === null ? undefined : known.agent(id)
      checkPushes(known, step, agent, file, path, add)
      if (agent?.workbench && cannotHave(step.kind)) {
        add({
          code: 'WORKBENCH_NOT_THERE', file, path: [...path, 'agent'],
          message: `The agent "${agent.id}" has a workbench, and the step "${step.id}" of the kind "${step.kind}" ${NOT_THERE[step.kind]}.`,
          fix: `Take "workbench" out of ${filePath('agents', agent.id)}, or let the agent work in a step of the kind "agent" or "workbench".`,
        })
      }
      if (step.kind !== 'workbench') continue
      checkNetwork(known, `The step "${step.id}"`, step.workbench, file, [...path, 'workbench'], add)
      if (!agent) continue
      checkMode(agent, step.workbench, file, [...path, 'workbench', 'network', 'sites'], add)
      if (agent.team) {
        add({
          code: 'WORKBENCH_WITH_HELPERS', file, path: [...path, 'agent'],
          message: `The agent "${agent.id}" works on the workbench of the step "${step.id}", and it has helpers in "team". A workbench has one agent, and nobody would ask the helpers.`,
          fix: `Take "team" out of ${filePath('agents', agent.id)}. Or give the agent a "workbench" there, and let it work in a step of the kind "agent": there it can ask its helpers.`,
        })
      }
      if (agent.workbench) {
        add({
          code: 'WORKBENCH_TWICE', file, path: [...path, 'workbench'],
          message: `The step "${step.id}" says what its workbench is like, and so does the agent "${agent.id}". One of them would not hold.`,
          fix: `Take "workbench" out of ${filePath('agents', agent.id)}. Or make this a step of the kind "agent", which takes the one of the agent.`,
        })
      }
    }
  }
}

type GitAction = Action & { call: GitActionCall }
/** The actions of an agent that take something out of a repository on its workbench. An answer in a pull request needs none. */
const pushesOf = (known: Known, agent: Agent): GitAction[] => known.actionsOf(agent).flatMap((id) => pushIn(known.action(id)) ?? [])
const pushIn = (action: Action | undefined): GitAction | null => (action && isGitCall(action.call) && action.call.git !== 'answer_review' ? (action as GitAction) : null)

/** A push takes what lies on a workbench, so the agent needs one with a repository of the same connection in each step in which it works. */
function checkPushes(known: Known, step: Step, agent: Agent | undefined, file: string, path: ProblemPath, add: Add): void {
  const alone = step.kind === 'action' ? pushIn(known.action(step.action)) : null
  if (alone) {
    add({
      code: 'PUSH_WITHOUT_REPOSITORY', file, path: [...path, 'action'],
      message: `The step "${step.id}" does the action "${alone.id}", which pushes to a repository, and this step has no workbench on which something was changed.`,
      fix: `Give the action to an agent, as "action:${alone.id}" in its "tools", and let it work in a step of the kind "workbench" with "repositories".`,
    })
  }
  if (!agent) return
  const { repositories = [] } = (step.kind === 'workbench' ? step.workbench : step.kind === 'agent' ? agent.workbench : undefined) ?? {}
  for (const member of step.kind === 'agent' ? known.teamOf(agent) : [agent]) {
    for (const { id, connection } of pushesOf(known, member)) {
      if (member === agent && repositories.some((one) => one.connection === connection)) continue
      add({
        code: 'PUSH_WITHOUT_REPOSITORY', file, path: [...path, 'agent'],
        message: `The agent "${member.id}" has the action "${id}", which pushes over the connection "${connection}", and in the step "${step.id}" ${member === agent ? `it has no workbench with a repository of this connection` : 'it helps another agent, which has the workbench'}.`,
        fix: member === agent
          ? `${step.kind === 'workbench' ? `Name the repository in "repositories" of the workbench of the step "${step.id}"` : `Let it work in a step of the kind "workbench" with "repositories"`}, or take "action:${id}" out of "tools" in ${filePath('agents', member.id)}.`
          : `Take "action:${id}" out of "tools" in ${filePath('agents', member.id)}, and give it to "${agent.id}".`,
      })
    }
  }
}

function checkRequests(known: Known, agent: Agent, add: Add): void {
  const all = pushesOf(known, agent)
  for (const { id, connection, call } of all) {
    if (call.git !== 'push' || call.new_branch || all.some((one) => one.connection === connection && one.call.git === 'open_pull_request')) continue
    add({
      code: 'PUSH_WITHOUT_REQUEST', file: filePath('agents', agent.id), path: ['tools', agent.tools.findIndex((ref) => toolOf(ref).kind === 'action' && toolOf(ref).id === id)],
      message: `The agent "${agent.id}" has the action "${id}", which sends more commits to a pull request, and no action that opens one.`,
      fix: `Give it an action with "git: open_pull_request" over the connection "${connection}", too. For a server without pull requests, write "new_branch: true" into "call" in ${filePath('actions', id)}.`,
    })
  }
}

function checkNetwork(known: Known, who: string, { network }: Workbench, file: string, path: ProblemPath, add: Add): void {
  if (!network) return
  const connection = known.connection(network.connection)
  if (connection?.kind !== 'web' || !connection.sites) return
  const all = connection.sites
  network.sites?.forEach((site, index) => {
    if (all.includes(site) || isOfSites(site.replace(/^\*\./, ''), all.filter((one) => one.startsWith('*.'))) || (!site.startsWith('*.') && isOfSites(site, all))) return
    add({
      code: 'WORKBENCH_SITE_UNKNOWN', file, path: [...path, 'network', 'sites', index],
      message: `${who} would reach "${site}" from its workbench, and the connection "${network.connection}" allows only ${listed(all)}.`,
      fix: `Add "${site}" to "sites" in ${filePath('connections')}, or take it out ${HERE}.`,
    })
  })
}

function checkMode(agent: Agent, { network }: Workbench, file: string, path: ProblemPath, add: Add): void {
  if (!network?.sites || agent.mode === 'act') return
  add({
    code: 'WORKBENCH_CAN_SEND', file, path,
    message: `The agent "${agent.id}" may only read, and from its workbench a command can send something to ${listed(network.sites)}. Nobody can see from outside whether it loads or sends.`,
    fix: `Write "mode: act" into ${filePath('agents', agent.id)}, when it may do that. Or take "sites" out, and let a read of the business map load what it needs.`,
  })
}
