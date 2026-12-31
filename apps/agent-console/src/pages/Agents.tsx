/** `areas/<area>/agents`: the agents of the area, and one of them with `agents/<package>/<agent>` (docs/agents/console.md). */
import { AgentList } from '../agents/pages/AgentList.tsx'
import { AgentPage } from '../agents/pages/AgentPage.tsx'
import { READY_CODE } from '../ready-code/page.ts'
import { CODE, codeOfAgent, mayUseCode } from '../ready-code/place.ts'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import { OpenPage } from '../shell/OpenPage.tsx'
import { areaPath } from '../state/address.ts'
import type { ConsolePageProps } from './index.ts'

export function Agents({ area, me, rest: [name, id, part] }: ConsolePageProps) {
  if (name !== undefined && id !== undefined && part === CODE) {
    if (!mayUseCode(area)) return <NoSuchPage />
    return <OpenPage page={READY_CODE} key={`${name}/${id}/${CODE}`} area={area} me={me} of={{ kind: 'agent' as const, package: name, name: id }} here={codeOfAgent(area.id, { package: name, id })} back={{ to: areaPath(area.id, 'agents', name, id) }} />
  }
  if (name !== undefined && id !== undefined) return <AgentPage key={`${name}/${id}`} area={area} me={me} package={name} id={id} />
  return <AgentList area={area} me={me} />
}
