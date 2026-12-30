/** Agents with a workbench (docs/agents/workbench.md), in a step of its own or as a tool: what would make every run of them fail, or do more than their file says. */
import { type Agent, agentOfStep, type Step, filePath, isOfSites, type ProblemPath, type Workbench } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

/** Steps in which an agent works beside others or several times. One workbench holds only one work. */
const NOT_THERE = { improve: 'lets the agent answer several times, and all answers would work in one folder', plan: 'lets several workers work side by side, and all of them would work in one folder', computer: 'gives the agent a browser and a folder of its own' } as const
const cannotHave = (kind: Step['kind']): kind is keyof typeof NOT_THERE => Object.hasOwn(NOT_THERE, kind)

export function checkWorkbenches(known: Known, add: Add): void {
  for (const agent of Object.values(known.pkg.agents)) {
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
