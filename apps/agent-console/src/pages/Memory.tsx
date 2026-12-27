/** `areas/<area>/memory`: what agents remember from one case for the next one. `memory/<id>`: what one of them remembers about one subject (docs/agents/memory.md). */
import { MemoryList } from '../memory/pages/MemoryList.tsx'
import { MemoryPage } from '../memory/pages/MemoryPage.tsx'
import type { ConsolePageProps } from './index.ts'

export function Memory({ area, me, rest: [id] }: ConsolePageProps) {
  return id === undefined ? <MemoryList area={area.id} /> : <MemoryPage key={id} area={area} me={me} id={id} />
}
