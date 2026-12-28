/**
 * `areas/<area>/memory`: what agents remember from one case for the next one. `memory/<id>`: what one of them remembers about one subject (docs/agents/memory.md).
 * `memory/values` and `memory/values/<id>`: what workflows keep from one run for the next one (docs/agents/kept-values.md).
 */
import { KeptList } from '../kept/pages/KeptList.tsx'
import { KeptPage } from '../kept/pages/KeptPage.tsx'
import { MemoryList } from '../memory/pages/MemoryList.tsx'
import { MemoryPage } from '../memory/pages/MemoryPage.tsx'
import { type ConsolePageProps, isHere } from './index.ts'

export function Memory({ area, rest: [id, kept] }: ConsolePageProps) {
  if (id === undefined) return <MemoryList area={area} />
  if (id !== 'values' || !isHere({ feature: 'memory' }, area)) return <MemoryPage key={id} area={area} id={id} />
  return kept === undefined ? <KeptList area={area} /> : <KeptPage key={kept} area={area} id={kept} />
}
