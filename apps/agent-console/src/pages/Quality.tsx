/**
 * `areas/<area>/quality`: scores of real work, for each agent, day by day, and what has a low score (docs/agents/quality.md). `?kind=` says of which work: runs, single answers,
 * whole conversations or calls of tools (EVA-3).
 * `areas/<area>/quality/<package>/<agent>` shows one agent below the cards, `areas/<area>/quality/judged` what is judged, and `areas/<area>/quality/tests` the tests that
 * were made out of real cases (docs/agents/case-tests.md). `areas/<area>/quality/make-tests` makes many of them in one go, and `areas/<area>/quality/test-sets` is what came of it (EVA-6). `areas/<area>/quality/judge-runs` has chosen runs judged now, and `areas/<area>/quality/rounds` is what came out of it (EVA-4).
 */
import { withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import type { ConsolePageProps } from './index.ts'

/** Whoever looks at the scores needs neither the tests nor the rounds, and the other way round. */
const SCORES = { path: 'quality/scores', load: async () => (await withLateTexts(import('../quality/pages/Scores.tsx'), 'agents.stop', 'agents.stop.covers', 'caseTests', 'content.harm', 'problems.to', 'quality', 'quality.problem', 'quality.result', 'quality.tools', 'rounds', 'runs.content', 'severity', 'shell.nobodyElse', 'unsure')).Scores }
const JUDGED = { path: 'quality/judged', load: async () => (await withLateTexts(import('../quality/pages/WhatIsJudged.tsx'), 'agents.stop', 'agents.stop.covers', 'changes', 'inbox.field', 'quality', 'quality.form', 'quality.problem', 'quality.result', 'setting', 'settingsOff', 'severity', 'unsure')).WhatIsJudged }
const TESTS = { path: 'quality/tests', load: async () => (await withLateTexts(import('../case-tests/pages/CaseTests.tsx'), 'caseSets', 'caseTests', 'content.harm', 'quality', 'quality.problem', 'quality.result', 'runs.content', 'runs.head', 'runs.list', 'severity', 'shell.nobodyElse', 'unsure')).CaseTests }
const MAKE_TESTS = { path: 'quality/make-tests', load: async () => (await withLateTexts(import('../case-tests/sets/MakeTests.tsx'), 'caseSets', 'caseTests', 'content.harm', 'content.kind', 'content.mark', 'runs.asker', 'runs.fact', 'runs.find', 'runs.list', 'runs.problem', 'severity')).MakeTests }
const SETS = { path: 'quality/test-sets', load: async () => (await withLateTexts(import('../case-tests/sets/Sets.tsx'), 'caseSets', 'caseTests', 'runs.list')).Sets }
const SET = { path: 'quality/test-set', load: async () => (await withLateTexts(import('../case-tests/sets/SetPage.tsx'), 'caseSets', 'caseTests', 'content.harm', 'content.kind', 'quality', 'quality.problem', 'quality.result', 'runs.content', 'runs.head', 'runs.list', 'severity', 'shell.nobodyElse')).SetPage }
const JUDGE_RUNS = { path: 'quality/judge-runs', load: async () => (await withLateTexts(import('../quality/rounds/JudgeRuns.tsx'), 'agents.stop', 'agents.stop.covers', 'content.harm', 'content.kind', 'content.mark', 'quality', 'quality.form', 'quality.problem', 'quality.result', 'rounds', 'runs.asker', 'runs.fact', 'runs.find', 'runs.list', 'runs.problem', 'severity', 'unsure')).JudgeRuns }
const ROUND = { path: 'quality/round', load: async () => (await withLateTexts(import('../quality/rounds/RoundPage.tsx'), 'agents.stop', 'agents.stop.covers', 'caseSets', 'caseTests', 'content.harm', 'content.kind', 'content.mark', 'quality', 'quality.problem', 'quality.result', 'rounds', 'runs.asker', 'runs.fact', 'runs.find', 'runs.list', 'runs.problem', 'severity')).RoundPage }
const ROUNDS = { path: 'quality/rounds', load: async () => (await withLateTexts(import('../quality/rounds/Rounds.tsx'), 'quality', 'quality.problem', 'quality.result', 'rounds', 'runs.list')).Rounds }

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export function Quality(props: ConsolePageProps) {
  const [first, second] = props.rest
  // two parts name an agent, so these addresses are those of no package. A package can be called `tests`, but the id of an agent is no number like that of a test
  if (first === 'judged' && second === undefined) return <OpenPage page={JUDGED} {...props} />
  if (first === 'tests' && (second === undefined || UUID.test(second))) return <OpenPage page={TESTS} {...props} />
  if (first === 'make-tests' && second === undefined) return <OpenPage page={MAKE_TESTS} {...props} />
  if (first === 'test-sets' && second === undefined) return <OpenPage page={SETS} {...props} />
  if (first === 'test-sets' && UUID.test(second!)) return <OpenPage key={second} page={SET} {...props} />
  if (first === 'judge-runs' && second === undefined) return <OpenPage page={JUDGE_RUNS} {...props} />
  if (first === 'rounds' && second === undefined) return <OpenPage page={ROUNDS} {...props} />
  if (first === 'rounds' && UUID.test(second!)) return <OpenPage key={second} page={ROUND} {...props} />
  return <OpenPage page={SCORES} {...props} />
}
