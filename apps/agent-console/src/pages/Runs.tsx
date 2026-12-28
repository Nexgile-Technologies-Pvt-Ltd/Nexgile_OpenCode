/**
 * `areas/<area>/runs`: the list. `runs/<run>`, with the depth behind it: one run. `runs/<run>/actions/<receipt>`: one action of it, and
 * the way to take it back. `runs/<run>/files/<file>/<page>`: a file of its case. `runs/compare/<run>/<run>`: two of them side by side (docs/agents/console.md).
 */
import { ActionPage } from '../runs/pages/ActionPage.tsx'
import { RunList } from '../runs/pages/RunList.tsx'
import { RunPage } from '../runs/pages/RunPage.tsx'
import { OpenPage } from '../shell/OpenPage.tsx'
import { isHere, type ConsolePageProps } from './index.ts'

/** Only for areas that have the part `runs`, so the others need not load it. */
const FIND = { path: 'runs/find', load: async () => (await import('../runs/pages/FindRuns.tsx')).FindRuns }
const COMPARE = { path: 'runs/compare', load: async () => (await import('../runs/pages/ComparePage.tsx')).ComparePage }

export function Runs(props: ConsolePageProps) {
  const { area, me, rest } = props
  const [run, depth = '', receipt] = rest
  if (depth === 'actions' && receipt !== undefined) return <ActionPage key={receipt} area={area} receipt={receipt} />
  const findsByAll = isHere({ feature: 'runs' }, area)
  if (findsByAll && run === 'compare' && receipt !== undefined) return <OpenPage key={rest.join('/')} page={COMPARE} {...props} />
  if (run === undefined) return findsByAll ? <OpenPage key={FIND.path} page={FIND} {...props} /> : <RunList area={area} />
  return <RunPage key={run} area={area} me={me} run={run} depth={depth} rest={rest.slice(2)} />
}
