/**
 * `areas/<area>/memory`: what agents remember from one case for the next one. `memory/<id>`: what one of them remembers about one subject (docs/agents/memory.md).
 * `memory/waiting`: what was found worth keeping in cases and waits for a yes. `memory/me`: what is kept about whoever looks at it. `memory/unused`: what
 * nobody has used for a year. `memory/where`: the services of other companies that could keep it, and the one that does. `memory/service`: what
 * somebody has changed in such a service, and not here.
 * `memory/values` and `memory/values/<id>`: what workflows keep from one run for the next one (docs/agents/kept-values.md).
 */
import { KeptList } from '../kept/pages/KeptList.tsx'
import { KeptPage } from '../kept/pages/KeptPage.tsx'
import { MemoryTabs } from '../kept/pages/MemoryTabs.tsx'
import { MemoryList } from '../memory/pages/MemoryList.tsx'
import { MemoryPage } from '../memory/pages/MemoryPage.tsx'
import { MyMemory } from '../memory/pages/MyMemory.tsx'
import { ProgramCards } from '../memory/pages/ProgramCards.tsx'
import { ServiceDifferences } from '../memory/pages/ServiceDifferences.tsx'
import { UnusedPage } from '../memory/pages/UnusedPage.tsx'
import { WaitingPage } from '../memory/pages/WaitingPage.tsx'
import { WhereKept } from '../memory/pages/WhereKept.tsx'
import { WherePage } from '../memory/pages/WherePage.tsx'
import { areaPath } from '../state/address.ts'
import { type AreaOfMe, type ConsolePageProps, isHere, maySee } from './index.ts'

export function Memory({ area, me, rest: [id, kept] }: ConsolePageProps) {
  const hasParts = isHere({ feature: 'memory' }, area)
  const isLooking = maySee({ needs: 'memory.list' }, area.roles)
  // an administrator connects the service, and needs no right to read what agents remember
  const isConnecting = hasParts && maySee({ needs: 'memory.service' }, area.roles)
  if (id === 'where' && isConnecting) return <WherePage area={area} />
  // whoever does not look after the area has here what is about themselves
  if (hasParts && (id === 'me' || !isLooking)) return <MyMemory area={area} me={me} path={areaPath(area.id, 'memory', 'me')}>{isLooking ? <MemoryTabs area={area} shown="me" /> : isConnecting && <ForSettingUp area={area} />}</MyMemory>
  if (id === undefined) return <MemoryList area={area} me={me} />
  if (hasParts && id === 'waiting') return <WaitingPage area={area} />
  if (hasParts && id === 'unused') return <UnusedPage area={area} />
  if (hasParts && id === 'service') return <ServiceDifferences area={area} />
  if (id !== 'values' || !hasParts) return <MemoryPage key={id} area={area} id={id} />
  return kept === undefined ? <KeptList area={area} /> : <KeptPage key={kept} area={area} id={kept} />
}

/** What an administrator has to do with the memory: where it is kept, and which programs write into it. */
const ForSettingUp = ({ area }: { area: AreaOfMe }) => (
  <div className="mb-6 grid items-start gap-4 md:grid-cols-2">
    <WhereKept area={area} />
    <div className="min-w-0 space-y-4">
      <ProgramCards area={area} />
    </div>
  </div>
)
