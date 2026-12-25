/** `areas/<area>/agents`: the agents of the area, and one of them with `agents/<package>/<agent>` (docs/agents/console.md). */
import { AgentList } from '../agents/pages/AgentList.tsx'
import { AgentPage } from '../agents/pages/AgentPage.tsx'
import type { ConsolePageProps } from './index.ts'

export function Agents({ area, me, rest: [name, id] }: ConsolePageProps) {
  if (name !== undefined && id !== undefined) return <AgentPage key={`${name}/${id}`} area={area} me={me} package={name} id={id} />
  return <AgentList area={area} me={me} />
}
