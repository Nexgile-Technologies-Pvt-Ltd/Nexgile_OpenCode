/** `areas/<area>/runs`: the list. `runs/<run>`, with the depth behind it: one run (docs/agents/console.md). */
import { RunList } from '../runs/pages/RunList.tsx'
import { RunPage } from '../runs/pages/RunPage.tsx'
import type { ConsolePageProps } from './index.ts'

export function Runs({ area, me, rest }: ConsolePageProps) {
  const [run, depth = ''] = rest
  return run === undefined ? <RunList area={area} /> : <RunPage key={run} area={area} me={me} run={run} depth={depth} />
}
