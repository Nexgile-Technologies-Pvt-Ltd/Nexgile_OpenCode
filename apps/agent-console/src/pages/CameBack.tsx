/** `areas/<area>/came-back`: mails of agents that could not be delivered, and nobody has seen to them (#2215, docs/agents/came-back.md). */
import { CameBackList } from '../came-back/pages/CameBackList.tsx'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import type { ConsolePageProps } from './index.ts'

export function CameBack({ area, rest }: ConsolePageProps) {
  return rest.length === 0 ? <CameBackList area={area} /> : <NoSuchPage />
}
