/**
 * `areas/<area>/quality`: scores of real work, for each agent, day by day, and what has a low score (docs/agents/quality.md). `?kind=` says of which work: runs, single answers,
 * whole conversations or calls of tools (EVA-3).
 * `areas/<area>/quality/<package>/<agent>` shows one agent below the cards, `areas/<area>/quality/judged` what is judged, and `areas/<area>/quality/tests` the tests that
 * were made out of real cases (docs/agents/case-tests.md). `areas/<area>/quality/judge-runs` has chosen runs judged now, and `areas/<area>/quality/rounds` is what came out of it (EVA-4).
 */
import { withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import type { ConsolePageProps } from './index.ts'

/** Whoever looks at the scores needs neither the tests nor the rounds, and the other way round. */
const SCORES = { path: 'quality/scores', load: async () => (await withLateTexts(import('../quality/pages/Scores.tsx'), 'agents.stop', 'caseTests', 'content.harm', 'inbox.problem', 'problems.to', 'quality', 'rounds', 'runs.content', 'severity')).Scores }
const JUDGED = { path: 'quality/judged', load: async () => (await withLateTexts(import('../quality/pages/WhatIsJudged.tsx'), 'agents.stop', 'changes', 'inbox.problem', 'quality', 'setting', 'severity')).WhatIsJudged }
const TESTS = { path: 'quality/tests', load: async () => (await withLateTexts(import('../case-tests/pages/CaseTests.tsx'), 'caseTests', 'content.harm', 'quality', 'runs.content', 'runs.head', 'severity')).CaseTests }
const JUDGE_RUNS = { path: 'quality/judge-runs', load: async () => (await withLateTexts(import('../quality/rounds/JudgeRuns.tsx'), 'agents.stop', 'inbox.problem', 'quality', 'rounds', 'runs.fact', 'runs.find', 'runs.problem', 'severity', 'usage')).JudgeRuns }
const ROUND = { path: 'quality/round', load: async () => (await withLateTexts(import('../quality/rounds/RoundPage.tsx'), 'agents.stop', 'caseTests', 'inbox.problem', 'quality', 'rounds', 'runs.fact', 'runs.find', 'runs.problem', 'severity', 'usage')).RoundPage }
const ROUNDS = { path: 'quality/rounds', load: async () => (await withLateTexts(import('../quality/rounds/Rounds.tsx'), 'quality', 'rounds', 'severity')).Rounds }

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export function Quality(props: ConsolePageProps) {
  const [first, second] = props.rest
  // two parts name an agent, so these addresses are those of no package. A package can be called `tests`, but the id of an agent is no number like that of a test
  if (first === 'judged' && second === undefined) return <OpenPage page={JUDGED} {...props} />
  if (first === 'tests' && (second === undefined || UUID.test(second))) return <OpenPage page={TESTS} {...props} />
  if (first === 'judge-runs' && second === undefined) return <OpenPage page={JUDGE_RUNS} {...props} />
  if (first === 'rounds' && second === undefined) return <OpenPage page={ROUNDS} {...props} />
  if (first === 'rounds' && UUID.test(second!)) return <OpenPage key={second} page={ROUND} {...props} />
  return <OpenPage page={SCORES} {...props} />
}
