/** What the key of a program can be for: the functions of the action workers, and the agents with their workflows. For the form of a new key. */
import { type ConnectionRow, listConnections } from '@nexgile/agent-runtime/store'
import { toolsForPerson } from '@nexgile/agent-runtime/open-door'
import type { WorkerSettings } from '@nexgile/agent-runtime/workers'
import { type AgentPackage, walkSteps } from '@nexgile/agent-spec/schema'
import type { Runtime } from '../runtime.ts'
import { agentsInUse, type Named } from './in-use.ts'

export interface OfferedByWorker {
  name: string
  /** The reads, the actions and the steps of the active packages that call it. Empty: only the settings name it. */
  usedBy: Array<{ package: string; title: string }>
  /** The names of the secrets that the settings give it. Never a value. */
  secrets: string[]
}

export interface KeyChoices {
  workers: Array<{ connection: string; functions: OfferedByWorker[] }>
  /** `forPerson`: the tools of the agent that need a person for whom they are used. An agent of another kit works for nobody and does not get them. */
  agents: Array<{ package: string; packageTitle: string; agent: string; title: string; workflows: Named[]; forPerson: ReturnType<typeof toolsForPerson> }>
}

/** What a package calls through its connections: the function, by the name that the package has for the connection. */
function functionsOf(pkg: AgentPackage): Array<{ connection: string; name: string; title: string }> {
  const tools = [...Object.values(pkg.reads), ...Object.values(pkg.actions)].flatMap(({ connection, call, title }) => ('function' in call ? [{ connection, name: call.function, title }] : []))
  const steps: typeof tools = []
  for (const workflow of Object.values(pkg.workflows)) {
    walkSteps(workflow, (step) => {
      if (step.kind === 'code') steps.push({ connection: step.connection, name: step.function, title: step.title })
    })
  }
  return [...tools, ...steps]
}

/** The connections of the area that stand behind one of a package: an administrator says it with each identity. Without one, that of the same name. */
function behind(connection: string, given: ReadonlyArray<Record<string, string>>): Set<string> {
  const named = given.flatMap((connections) => (Object.hasOwn(connections, connection) ? [connections[connection]!] : []))
  return new Set(named.length > 0 ? named : [connection])
}

export async function choicesForKeys(runtime: Pick<Runtime, 'store' | 'releases' | 'identities'>, area: string): Promise<KeyChoices> {
  const [all, packages, { identities }, agents] = await Promise.all([
    runtime.store.inArea(area, (tx) => listConnections(tx), 'keys.connections'), runtime.releases.inUse(area, { active: true }), runtime.identities.list(area), agentsInUse(runtime, area),
  ])
  const workers = new Map(all.filter(({ kind }) => kind === 'worker').map((one) => [one.name, new Map(fromSettings(one).map((offered) => [offered.name, offered]))]))
  for (const pkg of packages) {
    const { name: of } = pkg.manifest
    const given = identities.filter((identity) => identity.package === of).map(({ connections }) => connections)
    for (const { connection, name, title } of functionsOf(pkg)) {
      for (const where of behind(connection, given)) {
        const functions = workers.get(where)
        if (!functions) continue
        const offered = functions.get(name) ?? { name, usedBy: [], secrets: [] }
        functions.set(name, offered)
        if (!offered.usedBy.some((one) => one.package === of && one.title === title)) offered.usedBy.push({ package: of, title })
      }
    }
  }
  return {
    workers: [...workers].map(([connection, functions]) => ({ connection, functions: [...functions.values()].sort((a, b) => a.name.localeCompare(b.name, 'en')) })),
    // the door works with the active release alone, and with the cases of a workflow
    agents: agents.filter(({ release, workflows }) => release.isActive && workflows.length > 0)
      .map(({ release, pkg, agent, workflows }) => ({ package: release.package, packageTitle: pkg.manifest.title, agent: agent.id, title: agent.title, workflows, forPerson: toolsForPerson(pkg, agent.id) })),
  }
}

const fromSettings = ({ settings }: ConnectionRow): OfferedByWorker[] =>
  Object.entries((settings as Partial<WorkerSettings>).functions ?? {}).map(([name, { secrets }]) => ({ name, usedBy: [], secrets }))
