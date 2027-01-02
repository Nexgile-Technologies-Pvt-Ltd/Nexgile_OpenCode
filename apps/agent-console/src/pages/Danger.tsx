/** `areas/<area>/danger`: letters that may say that somebody was hurt, or can be (docs/agents/danger-in-a-letter.md). `danger/<id>`: one of them. */
import { DangerList } from '../danger/pages/DangerList.tsx'
import { DangerPage } from '../danger/pages/DangerPage.tsx'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import type { ConsolePageProps } from './index.ts'

export function Danger({ area, me, rest: [which, ...more] }: ConsolePageProps) {
  if (which === undefined) return <DangerList area={area} />
  return more.length === 0 && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(which) ? <DangerPage key={which} area={area} me={me} id={which} /> : <NoSuchPage />
}
