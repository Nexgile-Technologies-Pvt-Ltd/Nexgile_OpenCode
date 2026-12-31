/** Judges (docs/agents/judges.md): what would leave a test without a result, or let a model judge its own work, said before the tests run. */
import { closest } from '../expr/problem.ts'
import { ableKinds, JUDGE_ROLE, type JudgeNeeds, judgeNeedsKnown, judgeOf, missingFor, patternProblem, READY, severityScale, uselessIn } from '../judges/index.ts'
import { checkPlace, judgedPlace } from '../places/index.ts'
import { filePath, type JudgeCheck, type PackageJudge, type ProblemPath, READY_JUDGES, saidInTest, SCRIPT_LANGUAGES, testedBy } from '../schema/index.ts'
import type { WorkKind } from '../work-kinds/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

/** What an agent can use, by a name alone. */
const TOOL_PARTS = ['reads', 'actions', 'rules'] as const
/** What a judge looks at, and what this test does not have. */
const NOT_THERE: Readonly<Record<JudgeNeeds, string>> = {
  tools: 'looks at the calls of tools, and no agent of this test has a tool',
  search: 'looks at what a search has found, and no agent of this test searches anywhere',
  talk: 'looks at what the agent still knows from earlier, and in this test there is nothing earlier: it has one message',
  person: 'looks at when a person was called, and no agent of this test can call one',
}

/** The kinds of real work, in words. */
const LOOKS: Readonly<Record<WorkKind, string>> = { run: 'a run', answer: 'one answer', talk: 'a whole conversation', call: 'one call of a tool' }

export function checkJudges(known: Known, add: Add): void {
  const { pkg } = known
  // a step that scores answers asks its judges in real work too
  const named = new Set(Object.values(pkg.workflows).flatMap((workflow) => known.stepsOf(workflow).flatMap(({ step }) => (step.kind === 'improve' && 'judges' in step.score ? step.score.judges : []))))
  for (const test of Object.values(pkg.tests)) {
    const file = filePath('tests', test.id)
    const tested = testedBy(test)
    const isKnown = known.is(`${tested.kind}s`, tested.id) === 'there'
    test.expect.judges?.forEach(({ judge, check, of, known: right }, index) => {
      const path: ProblemPath = ['expect', 'judges', index]
      if (check) checkProgram(known, file, [...path, 'check'], check, add)
      if (judge === undefined) return
      named.add(judge)
      const state = known.is('judges', judge)
      if (state === 'absent') {
        const ids = known.ids('judges')
        const near = closest(judge, ids)
        add({
          code: 'UNKNOWN_NAME', file, path: [...path, 'judge'],
          message: `There is no judge "${judge}" in this package.${near === null ? (ids.length === 0 ? '' : ` There ${ids.length === 1 ? 'is' : 'are'} ${listed(ids)}.`) : ` Did you mean "${near}"?`}`,
          fix: `Write ${near === null ? 'the name of a judge that is there' : `"${near}"`} ${HERE}, or add the file ${filePath('judges', judge)}.`,
        })
        return
      }
      const found = pkg.judges[judge]
      if (found && judgeNeedsKnown(found) && right === undefined) {
        add({ code: 'JUDGE_WITHOUT_KNOWN', file, path, message: `The judge "${judge}" compares with the answer that is known to be right, and this test gives none.`, fix: `Add "known" with this answer ${HERE}.` })
      }
      const missing = found && isKnown ? (missingFor(found, test, pkg) ?? (judgeOf(found)?.needs === 'talk' && saidInTest(test).length < 2 ? 'talk' : null)) : null
      if (missing !== null) {
        add({ code: 'JUDGE_SEES_NOTHING', file, path, message: `The judge "${judge}" ${NOT_THERE[missing]}.`, fix: `Take it out of this test${missing === 'talk' ? ', or write a second message into "talk"' : ''}. With "for: every_test" in ${filePath('judges', judge)} it judges the tests that have it.` })
        return
      }
      const place = isKnown && of === undefined && found?.of !== undefined ? judgedPlace(found.of, test, pkg) : null
      const problem = place && checkPlace(place).errors[0]
      if (problem) {
        add({ code: 'JUDGE_SEES_NOTHING', file, path, message: `The judge "${judge}" looks at ${found!.of}, and the output of the ${tested.kind} "${tested.id}" has no such place. ${problem.message}`, fix: `Add "of" ${HERE} with the place that it judges in this test.` })
      }
    })
  }
  for (const judge of Object.values(pkg.judges)) checkJudge(known, judge, named.has(judge.id), add)
}

function checkJudge(known: Known, judge: PackageJudge, isNamed: boolean, add: Add): void {
  const file = filePath('judges', judge.id)
  if (judge.check) checkProgram(known, file, ['check'], judge.check, add)
  if (judge.code && known.is(judge.code.language, judge.code.script) === 'absent') {
    const { language, script } = judge.code
    const near = closest(script, known.ids(language))
    const other = SCRIPT_LANGUAGES.find((one) => one !== language && known.is(one, script) === 'there')
    add({
      code: 'UNKNOWN_NAME', file, path: ['code', 'script'], message: `There is no file ${filePath(language, script)} in this package.${other ? ` There is ${filePath(other, script)}.` : near === null ? '' : ` Did you mean "${near}"?`}`,
      fix: other ? `Write "language: ${other}" ${HERE}.` : near === null ? `Add the file ${filePath(language, script)} with a function "judge", or write the name of one that is there ${HERE}.` : `Write "${near}" ${HERE}.`,
    })
  }
  const resolved = judgeOf(judge)
  if (!resolved) {
    add({ code: 'UNKNOWN_NAME', file, path: ['version'], message: `This program does not know version ${judge.version} of the ready judge "${judge.ready}".`, fix: `Write "version: ${READY.find(({ id }) => id === judge.ready)!.version}" ${HERE}, or use a newer version of the program. The ready judges are ${listed([...READY_JUDGES])}.` })
  }
  if (resolved && judge.severity) {
    const { least, goodFrom } = severityScale(resolved)
    const useless = uselessIn(judge.severity, { least, goodFrom })
    if (useless.length > 0) {
      const bad = goodFrom - 1
      add({
        code: 'JUDGE_SEVERITY', file, path: ['severity', useless[0]!],
        message: `No result of this judge is "${useless[0]}": up to ${judge.severity[useless[0]!]} is written, and ${judge.severity[useless[0]!]! < least ? `the least that it gives is ${least}` : `from ${goodFrom} on an answer is good`}.`,
        fix: `Write ${bad === least ? `${least}, the only result that is not good,` : `a number from ${least} to ${bad}`} ${HERE}, or take the line out.`,
      })
    }
  }
  const able = resolved ? ableKinds(judge) : null
  const cannot = judge.real_work?.findIndex((kind) => able !== null && !able.includes(kind)) ?? -1
  if (cannot >= 0) {
    const kind = judge.real_work![cannot]!
    add({
      code: 'JUDGE_REAL_WORK', file, path: ['real_work', cannot], message: `This judge cannot look at ${LOOKS[kind]}.`,
      fix: able!.length === 0 ? 'Take "real_work" out: it compares with an answer that is known to be right, and of real work nobody knows one.' : `Take "${kind}" out ${HERE}. It can look at ${listed(able!)}.`,
    })
  }
  // one that says which real work it judges is there for that: the settings of an area name it
  if (!isNamed && (judgeNeedsKnown(judge) || (judge.for !== 'every_test' && !judge.real_work))) {
    add({
      code: 'JUDGE_NOT_USED', file, path: [], message: `No test and no step names the judge "${judge.id}", so it judges nothing.`,
      fix: judgeNeedsKnown(judge) ? `Name it in "expect.judges" of a test, with the answer that is "known" to be right.` : `Write "for: every_test" into ${file}, or name it in "expect.judges" of a test.`,
    })
  }
  if (resolved?.kind !== 'model') return
  const models = known.pkg.models?.models
  if (resolved.role !== JUDGE_ROLE && !known.isBroken('models') && !(models && Object.hasOwn(models, resolved.role))) {
    const near = closest(resolved.role, Object.keys(models ?? {}))
    add({ code: 'UNKNOWN_NAME', file, path: ['model'], message: `There is no model "${resolved.role}" in models.yaml.${near === null ? '' : ` Did you mean "${near}"?`}`, fix: `Write ${near === null ? 'the name of a model that is there' : `"${near}"`} ${HERE}, or add "${resolved.role}" to models.yaml.` })
    return
  }
  const writers = resolved.mayBeWriter ? [] : Object.values(known.pkg.agents).filter(({ model }) => model === resolved.role).map(({ id }) => id)
  if (writers.length > 0) {
    add({
      code: 'JUDGE_IS_THE_WRITER', file, path: judge.model === undefined ? [] : ['model'],
      message: `The model "${resolved.role}" would judge what it wrote itself: ${listed(writers)} ${writers.length === 1 ? 'uses' : 'use'} it too.`,
      fix: `Write another role into "model" ${HERE}, such as "${JUDGE_ROLE}", or "own_model: allowed" when that is what you want.`,
    })
  }
}

function checkProgram(known: Known, file: string, path: ProblemPath, check: JudgeCheck, add: Add): void {
  if (check.kind === 'pattern') {
    const problem = patternProblem(check.pattern)
    if (problem) add({ code: 'JUDGE_PATTERN', file, path: [...path, 'pattern'], message: `This pattern cannot be read. ${problem}`, fix: `Write a pattern as in "matches" of an expression ${HERE}, such as "^INV-[0-9]{4}$".` })
  }
  const tool = (id: string, at: ProblemPath) => {
    if (TOOL_PARTS.some((part) => known.is(part, id) !== 'absent')) return
    const near = closest(id, TOOL_PARTS.flatMap((part) => known.ids(part)))
    add({ code: 'UNKNOWN_NAME', file, path: at, message: `There is no read, no action and no rule "${id}" in this package.${near === null ? '' : ` Did you mean "${near}"?`}`, fix: `Write ${near === null ? 'the name of one that is there' : `"${near}"`} ${HERE}.` })
  }
  if (check.kind === 'tool') tool(check.tool, [...path, 'tool'])
  if (check.kind === 'order') check.tools.forEach((id, index) => tool(id, [...path, 'tools', index]))
}
