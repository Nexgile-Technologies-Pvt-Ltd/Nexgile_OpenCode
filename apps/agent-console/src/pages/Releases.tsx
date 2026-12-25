/** `areas/<area>/releases`: the releases of the area, and one of them with `releases/<release>` (docs/agents/console.md). */
import { ReleaseList } from '../agents/pages/ReleaseList.tsx'
import { ReleasePage } from '../agents/pages/ReleasePage.tsx'
import type { ConsolePageProps } from './index.ts'

export function Releases({ area, me, rest: [id] }: ConsolePageProps) {
  return id === undefined ? <ReleaseList area={area} me={me} /> : <ReleasePage key={id} area={area} me={me} id={id} />
}
