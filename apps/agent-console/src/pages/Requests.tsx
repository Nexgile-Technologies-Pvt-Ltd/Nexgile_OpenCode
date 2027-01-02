/**
 * `areas/<area>/requests`: what people asked about their own data (GRD-2, docs/agents/requests-of-people.md). `requests/new`: somebody notes one.
 * `requests/12`: one of them, from the proof who asks to the answer. `requests/said-no`: who has said no to what agents do with them, and `requests/said-no/new`.
 */
import { NewNo } from '../requests/pages/NewNo.tsx'
import { NewRequest } from '../requests/pages/NewRequest.tsx'
import { NoList } from '../requests/pages/NoList.tsx'
import { RequestList } from '../requests/pages/RequestList.tsx'
import { RequestPage } from '../requests/pages/RequestPage.tsx'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import type { ConsolePageProps } from './index.ts'

export function Requests({ area, rest: [which, ...more] }: ConsolePageProps) {
  if (which === undefined) return <RequestList area={area} />
  if (which === 'said-no' && more.length === 0) return <NoList area={area} />
  if (which === 'said-no' && more.length === 1 && more[0] === 'new') return <NewNo area={area} />
  if (more.length > 0) return <NoSuchPage />
  if (which === 'new') return <NewRequest area={area} />
  return /^[1-9]\d{0,8}$/.test(which) ? <RequestPage key={which} area={area} number={Number(which)} /> : <NoSuchPage />
}
