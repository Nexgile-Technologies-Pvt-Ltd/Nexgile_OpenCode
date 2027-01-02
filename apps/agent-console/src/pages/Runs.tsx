/**
 * `areas/<area>/runs`: the list. `runs/<run>`, with the depth behind it: one run. `runs/<run>/actions/<receipt>`: one action of it, and
 * the way to take it back. `runs/<run>/repeat?step=<key>`: what would happen when it is repeated from a step, and the button (docs/agents/repeat.md). `runs/<run>/files/<file>/<page>`: a file of its case. `runs/compare/<run>/<run>`: two of them side by side (docs/agents/console.md).
 * `runs/stopped/<stop>`: the cases that wait at a stop (docs/agents/stops.md#cases-that-wait).
 * `runs/recheck?…`, `runs/rechecks` and `runs/rechecks/<recheck>`: people look again at runs that are done already (docs/agents/rechecks.md).
 */
import { withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { mayRepeat } from '../runs/may-repeat.ts'
import { isHere, type ConsolePageProps } from './index.ts'

/** Whoever opens a run by a link needs neither a list nor an action, and whoever compares two needs the page of neither. */
const RUN = { path: 'runs/run', load: async () => (await withLateTexts(import('../runs/pages/RunPage.tsx'), 'agents.stop.covers', 'files', 'inside', 'otherwise.how', 'outside.why', 'runs.asker', 'runs.code', 'runs.content', 'runs.depth', 'runs.fact', 'runs.fit', 'runs.head', 'runs.job', 'runs.leaves', 'runs.leftOut', 'runs.memory', 'runs.problem', 'runs.proposed', 'runs.protect', 'runs.reads', 'runs.scored', 'runs.sentences', 'runs.sentences.source', 'runs.show', 'runs.source', 'runs.story', 'runs.used', 'runs.value', 'runs.waits', 'severity')).RunPage }
const LIST = { path: 'runs/list', load: async () => (await import('../runs/pages/RunList.tsx')).RunList }
const ACTION = { path: 'runs/action', load: async () => (await withLateTexts(import('../runs/pages/ActionPage.tsx'), 'content.kind', 'files', 'inbox.files', 'inbox.values', 'runs.asker', 'runs.fact', 'runs.head', 'runs.problem', 'runs.values', 'undo')).ActionPage }
/** Only for areas that have the part `runs`, so the others need not load it. */
const FIND = { path: 'runs/find', load: async () => (await withLateTexts(import('../runs/pages/FindRuns.tsx'), 'agents.cost', 'content.harm', 'content.kind', 'content.mark', 'problems', 'runs.asker', 'runs.cards', 'runs.column', 'runs.fact', 'runs.find', 'runs.list', 'runs.problem', 'runs.rows', 'runs.views', 'runs.waits', 'severity', 'unsure')).FindRuns }
const COMPARE = { path: 'runs/compare', load: async () => (await withLateTexts(import('../runs/pages/ComparePage.tsx'), 'picture', 'runs.asker', 'runs.compare', 'runs.fact', 'runs.find', 'runs.head', 'runs.problem', 'runs.show', 'runs.steps', 'runs.values')).ComparePage }
/** What the lot has fallen on, for an audit. */
const DRAWN = { path: 'runs/drawn', load: async () => (await withLateTexts(import('../runs/pages/DrawnRuns.tsx'), 'content.harm', 'content.kind', 'content.mark', 'runs.asker', 'runs.fact', 'runs.files', 'runs.find', 'runs.head', 'runs.list', 'runs.lot', 'runs.problem', 'runs.proof', 'runs.rows', 'severity')).DrawnRuns }

const RECHECKS = { path: 'runs/rechecks', load: async () => (await withLateTexts(import('../rechecks/Rechecks.tsx'), 'rechecks', 'runs.list')).Rechecks }
const RECHECK = { path: 'runs/recheck', load: async () => (await withLateTexts(import('../rechecks/RecheckPage.tsx'), 'content.harm', 'content.kind', 'content.mark', 'rechecks', 'runs.asker', 'runs.fact', 'runs.find', 'runs.head', 'runs.list', 'runs.problem', 'severity')).RecheckPage }
/** Whoever reads a message about a stop comes to it, also where the area has no search for its runs. */
const STOPPED = { path: 'runs/stopped', load: async () => (await withLateTexts(import('../stopped/StoppedCases.tsx'), 'agents.stop', 'agents.stop.covers', 'repeat', 'stopped', 'stopped.version')).StoppedCases }
/** Only an operator begins one. */
const BEGIN = { path: 'runs/recheck/begin', load: async () => (await withLateTexts(import('../rechecks/Begin.tsx'), 'content.harm', 'content.kind', 'content.mark', 'rechecks', 'runs.asker', 'runs.fact', 'runs.find', 'runs.list', 'runs.problem', 'severity')).Begin }

/** Only an operator repeats a run. */
const REPEAT = { path: 'runs/repeat', load: async () => (await withLateTexts(import('../runs/repeat/RepeatPage.tsx'), 'inbox.field', 'picture', 'repeat', 'runs.asker', 'runs.budget', 'runs.fact', 'runs.problem', 'runs.steps', 'starts.form', 'unsure')).RepeatPage }

export function Runs(props: ConsolePageProps) {
  const { area, me, rest } = props
  const [run, depth = '', receipt] = rest
  if (depth === 'actions' && receipt !== undefined) return <OpenPage key={receipt} page={ACTION} area={area} receipt={receipt} />
  if (depth === 'repeat' && run !== undefined && mayRepeat(area)) return <OpenPage key={rest.join('/')} page={REPEAT} area={area} run={run} />
  if (run === 'stopped' && depth !== '') return <OpenPage key={depth} page={STOPPED} {...props} />
  const findsByAll = isHere({ feature: 'runs' }, area)
  if (findsByAll && run === 'compare' && receipt !== undefined) return <OpenPage key={rest.join('/')} page={COMPARE} {...props} />
  if (findsByAll && run === 'recheck') return <OpenPage key={BEGIN.path} page={BEGIN} {...props} />
  if (findsByAll && run === 'rechecks') return depth === '' ? <OpenPage key={RECHECKS.path} page={RECHECKS} {...props} /> : <OpenPage key={depth} page={RECHECK} {...props} />
  if (findsByAll && run === 'drawn' && depth !== '') return <OpenPage key={rest.join('/')} page={DRAWN} area={area} me={me} file={depth} paper={receipt === 'print' ? Math.max(1, Number(rest[3]) || 1) : null} />
  if (run === undefined) return findsByAll ? <OpenPage key={FIND.path} page={FIND} {...props} /> : <OpenPage key={LIST.path} page={LIST} area={area} />
  return <OpenPage key={run} page={RUN} area={area} me={me} run={run} depth={depth} rest={rest.slice(2)} />
}
