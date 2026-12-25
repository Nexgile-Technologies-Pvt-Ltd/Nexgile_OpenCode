/**
 * `areas/<area>/runs`: the list. `runs/<run>`, with the depth behind it: one run. `runs/<run>/actions/<receipt>`: one action of it, and
 * the way to take it back (docs/agents/console.md).
 */
import { ActionPage } from '../runs/pages/ActionPage.tsx'
import { RunList } from '../runs/pages/RunList.tsx'
import { RunPage } from '../runs/pages/RunPage.tsx'
import type { ConsolePageProps } from './index.ts'

export function Runs({ area, me, rest }: ConsolePageProps) {
  const [run, depth = '', receipt] = rest
  if (depth === 'actions' && receipt !== undefined) return <ActionPage key={receipt} area={area} receipt={receipt} />
  return run === undefined ? <RunList area={area} /> : <RunPage key={run} area={area} me={me} run={run} depth={depth} />
}
