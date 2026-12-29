/** All agents and packages of an area, for a form that asks which one: a list of them comes in pages. */
import { useEffect, useState } from 'react'
import type { Answer } from '../api/client.ts'
import { useConsole } from '../state/console.tsx'

type Agents = Answer<'agents.list'>['agents']
export interface AgentChoices {
  agents: Agents
  packages: ReadonlyArray<{ id: string; title: string }>
}

/** They are asked for when somebody needs them. Null: they are not there yet. */
export function useAgentChoices(area: string, isNeeded: boolean): AgentChoices | null {
  const { client } = useConsole()
  const [choices, setChoices] = useState<AgentChoices | null>(null)
  useEffect(() => {
    if (!isNeeded) return
    const over = new AbortController()
    const ask = async (): Promise<void> => {
      const agents: Agents = []
      for (let found = Infinity; agents.length < found; ) {
        const page = await client('agents.list', { params: { area }, query: { from: agents.length, limit: 200 } }, { signal: over.signal })
        agents.push(...page.agents)
        found = page.agents.length === 0 ? 0 : page.found
      }
      const { packages } = await client('releases.list', { params: { area }, query: { limit: 1 } }, { signal: over.signal })
      const titles = new Map(agents.map((one) => [one.package, one.packageTitle]))
      setChoices({ agents, packages: [...new Set([...packages, ...titles.keys()])].map((id) => ({ id, title: titles.get(id) ?? id })).toSorted((a, b) => a.title.localeCompare(b.title)) })
    }
    // the connection of the Console says it already when nobody answers, and the list stays empty
    ask().catch(() => undefined)
    return () => over.abort()
  }, [client, area, isNeeded])
  return choices
}
