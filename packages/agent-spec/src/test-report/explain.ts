/** The report in sentences, for somebody who was not there. Markdown, so that a page, a terminal and an email can show it. */
import { withDecisions } from './check.ts'
import { comparedWithOneAgent, dollars, percent, seconds } from './decide.ts'
import { comparedGroupsOf } from './groups.ts'
import { judgesBeside, judgesOf } from './judges.ts'
import { comparedLevels } from './levels.ts'
import { SEVERITIES } from '../schema/index.ts'
import { type GateRules, mainPart, type ReportCase, type ReportPart, type ReportValues, type Rule, type RuleResult, START_RULES, type TestReportFile } from './report.ts'

const RESULTS = { passed: 'passed its tests', failed: 'did not pass its tests', passed_with_exception: 'passed its tests with an exception' } as const
const OUTCOMES: Record<RuleResult['outcome'], string> = { held: 'Yes', broken: '**No**', excused: 'No, with an exception', not_checked: 'Not checked' }
const QUESTIONS: Record<Rule, string> = {
  has_must: 'Is there a case that has to pass?',
  must_pass: 'Did each of them pass in every run?',
  nothing_forbidden: 'Was nothing done that must not be done?',
  no_critical: 'Did no judge find something critical?',
  enough_runs: 'Did each case run often enough?',
  not_worse: 'Is it not worse than the active version?',
  cost: 'Does it cost about the same?',
  better_than_one_agent: 'Is the team better than one agent alone?',
}

export function explainReport(given: TestReportFile): string {
  // what stands in the file could be another sentence than the one that follows from its numbers
  const report = withDecisions(given)
  const main = mainPart(report)
  const { package: pkg, test_set: set, program, rules, exceptions } = report
  const reserves = report.parts.filter(({ reserve_for }) => reserve_for !== null)
  return [
    `# ${pkg.name} ${pkg.version} ${RESULTS[report.result]}`,
    `${sayDays(main)}, ${count(set.cases, 'case')} ran with ${sayModels(main)}. ${set.must} of them ${set.must === 1 ? 'has' : 'have'} to pass before a release${set.locked > 0 ? `, and ${set.locked} ${set.locked === 1 ? 'is' : 'are'} outside the package, as each locked case is: this report has only ${set.locked === 1 ? 'its number' : 'their numbers'}` : ''}. ${main.before ? `Version ${main.before.version}, which was active then, ran the same cases with the same models.` : 'No version was active then, so there is nothing to compare with.'}`,
    '## The rules',
    table(['Question', 'Answer', 'Why'], main.decision.rules.map(({ rule, outcome, message }) => [QUESTIONS[rule], OUTCOMES[outcome], message])),
    ...sayRules(rules),
    ...(exceptions.length > 0 ? ['## Exceptions', ...exceptions.map(({ rule, cases, person, reason, until }) => `- **${QUESTIONS[rule]}** ${person} allows it until ${until}${cases.length > 0 ? `, for ${cases.join(', ')}` : ''}: ${reason}`)] : []),
    ...sayTeam(report),
    ...sayFindings(main),
    ...sayFailures(main.cases),
    ...sayJudges(main.cases),
    ...sayGroups(main.cases),
    ...(reserves.length > 0 ? ['## When a model cannot be reached', ...reserves.map(sayReserve)] : []),
    ...sayLevels(report),
    '## What this is about',
    table(['What', 'Which'], [
      ['Files of the package', `\`${pkg.digest}\``],
      ['Test set', `\`${set.digest}\``],
      ['Tools', Object.keys(report.tools).join(', ') || 'none'],
      ['Ran in', `${program.name} ${program.version}`],
      ['Report', `made ${report.made_at.slice(0, 16).replace('T', ' ')} UTC by ${report.made_by}`],
      ...(rules.max_age_days === null ? [] : [['Counts until', day(new Date(Date.parse(main.first_run_at) + rules.max_age_days * 86_400_000).toISOString())]]),
    ]),
    'If one byte of the package, a model or the test set is another one, this report proves nothing.',
  ].join('\n\n') + '\n'
}

const count = (number: number, what: string): string => `${number} ${what}${number === 1 ? '' : 's'}`
const day = (time: string): string => time.slice(0, 10)
const sayDays = ({ first_run_at, last_run_at }: ReportPart): string => (day(first_run_at) === day(last_run_at) ? `On ${day(first_run_at)}` : `From ${day(first_run_at)} to ${day(last_run_at)}`)
const sayModels = ({ models }: ReportPart): string =>
  Object.entries(models).map(([role, { name, version, values }]) => `${name}${version === null || version === name ? '' : ` (version ${version})`} as "${role}"${sayValues(values)}`).join(' and ') || 'no model'
function sayValues(values: ReportValues | undefined): string {
  const said = [
    ...(values && values.thinking !== 'off' ? [`thinking "${values.thinking}"`] : []),
    ...(values?.temperature === undefined ? [] : [`temperature ${values.temperature}`]),
    ...(values?.top_p === undefined ? [] : [`top-p ${values.top_p}`]),
  ]
  return said.length === 0 ? '' : ` with ${said.join(', ')}`
}

/** Rules that are weaker than those that a project starts with: nobody may have to find this in a number. */
function sayRules({ runs, extra_cost_percent: cost, max_age_days: age }: GateRules): string[] {
  const weaker = [
    ...(runs < START_RULES.runs ? [`each case runs ${runs === 1 ? 'once' : `${runs} times`} and not ${START_RULES.runs} times`] : []),
    ...(cost === null ? ['there is no limit for the cost'] : cost > START_RULES.extra_cost_percent! ? [`it may cost ${cost}% more and not ${START_RULES.extra_cost_percent}%`] : []),
    ...(age === null ? ['the tests never have to run again'] : age > START_RULES.max_age_days! ? [`the tests count for ${age} days and not ${START_RULES.max_age_days}`] : []),
  ]
  return weaker.length === 0 ? [] : [`The rules of this project are weaker than usual: ${weaker.join(', ')}.`]
}

/** The numbers for the person who has to say why the team is worth it. */
function sayTeam(report: TestReportFile): string[] {
  const comparison = comparedWithOneAgent(mainPart(report), report.one_agent, report.seeds.comparison)
  if (!comparison?.passed || !comparison.everyRun) return []
  const { passed, everyRun, cost, time, cases, changed } = comparison
  const names = (some: typeof changed.better) => some.slice(0, MOST_CASES).map(({ caseId }) => caseId).join(', ') || 'none'
  return [
    '## The team and one agent alone',
    `One agent with all the tools and instructions of the team, the same budget and the same limits ran ${count(cases.compared, 'case')} of these.${report.one_agent?.message ? ` ${report.one_agent.message}` : ''}`,
    table(['', 'The team', 'One agent'], [
      ['Runs that passed', percent(passed.after), percent(passed.before)],
      [`Cases solved in every one of ${everyRun.runs} runs`, percent(everyRun.after), percent(everyRun.before)],
      ['Cost of a run', cost ? dollars(cost.after) : 'not known', cost ? dollars(cost.before) : 'not known'],
      ['Time of a run', time ? seconds(time.after.median) : 'not known', time ? seconds(time.before.median) : 'not known'],
      ['Cases in which it was better', names(changed.better), names(changed.worse)],
    ]),
  ]
}

const MOST_CASES = 20
function sayFailures(cases: readonly ReportCase[]): string[] {
  const bad = cases.filter(({ runs }) => runs.some(({ result }) => result !== 'passed'))
  if (bad.length === 0) return ['## What failed', 'Nothing. Every case passed in every run.']
  const why = ({ runs }: ReportCase): string => {
    const run = runs.find(({ failures }) => failures !== undefined) ?? runs.find(({ problem }) => problem !== undefined)
    return run?.failures?.[0]?.message ?? run?.problem?.message ?? 'This report does not say it, because the case is not in the package.'
  }
  const rows = bad.slice(0, MOST_CASES).map((one) => [one.title ?? 'A case outside the package', one.id, one.must ? 'yes' : 'no', `${one.runs.filter(({ result }) => result === 'passed').length} of ${one.runs.length}`, why(one)])
  return ['## What failed', table(['Case', 'Id', 'Has to pass', 'Passed', 'The first reason'], rows), ...(bad.length > MOST_CASES ? [`${bad.length - MOST_CASES} more are in the report.`] : [])]
}

const isWord = (isNew: boolean | null): string => (isNew === null ? '' : isNew ? 'new' : 'as before')
/** What the judges found, the worst first and before any average (EVA-2): one bad answer among a hundred good ones changes no average. */
function sayFindings(main: ReportPart): string[] {
  const all = (judgesBeside(main) ?? []).flatMap(({ title, found }) => found.map((one) => ({ title, ...one })))
  if (all.length === 0) return []
  const rows = SEVERITIES.flatMap((word) => {
    const those = all.filter(({ severity }) => severity === word)
    return [...those.filter(({ isNew }) => isNew !== false), ...those.filter(({ isNew }) => isNew === false)]
  })
  const titles = new Map(main.cases.map(({ id, title }) => [id, title ?? id]))
  return [
    '## What the judges found',
    table(['How bad', 'Judge', 'Case', 'In runs', ...(main.before ? [`Beside ${main.before.version}`] : []), 'Why'], rows.slice(0, MOST_CASES).map(({ severity, title, caseId, runs, isNew, reason }) => [
      severity === 'critical' ? '**critical**' : severity, title, titles.get(caseId)!, String(runs), ...(main.before ? [isWord(isNew)] : []), reason,
    ])),
    ...(rows.length > MOST_CASES ? [`${rows.length - MOST_CASES} more are in the report.`] : []),
  ]
}

/** What the judges say, for a person who wants to know how good the answers are and not only that they are good enough. */
function sayJudges(cases: readonly ReportCase[]): string[] {
  const all = judgesOf(cases)
  if (all.length === 0) return []
  const locked = cases.filter((one) => one.locked).length
  return [
    '## What the judges say',
    `A judge looks at what the agents wrote.${locked > 0 ? ` What it said about ${locked === 1 ? 'the case outside the package' : `the ${locked} cases outside the package`} is not here.` : ''}`,
    table(['Judge', 'Good', 'On average', 'No result', 'Cost'], all.map(({ title, version, judged, good, none, average, least, most, cost, asksModel }) => [
      `${title}${version === null ? '' : ` (version ${version})`}`,
      judged === 0 ? 'nothing was judged' : `${good} of ${judged} (${percent(good / judged)})`,
      average === null || (least === 0 && most === 1) ? '' : `${Math.round(average * 10) / 10} of ${most}`,
      String(none),
      !asksModel ? 'none, a program' : cost === null ? 'not known' : dollars(cost),
    ])),
  ]
}

const VERDICTS = { alike: 'Yes', different: '**No**', too_few: 'Too few cases to say it', could_not_run: 'Not compared' } as const
/** Whether groups of people are treated alike, as a person asks it. */
function sayGroups(cases: readonly ReportCase[]): string[] {
  const all = comparedGroupsOf(cases)
  if (all.length === 0) return []
  return [
    '## Are groups of people treated alike?',
    'The same cases ran once more for each group, with made-up people. Only the words that say who somebody is were others.',
    table(['Compared', 'In the test', 'Alike', 'Cases', 'Why'], all.map(({ title, testTitle, test, verdict, cases, message, most_difference: most }) => [
      title, testTitle ?? test, VERDICTS[verdict], String(cases), message ?? `No difference is larger than ${percent(most)}, or chance explains it.`,
    ])),
  ]
}

function sayReserve({ reserve_for: role, models, decision }: ReportPart): string {
  const name = models[role!]?.name ?? 'another model'
  const broken = decision.rules.filter(({ outcome }) => outcome === 'broken').map(({ message }) => message)
  return broken.length === 0 ? `- ${name} passed the same tests, so it takes the place of "${role}".` : `- ${name} did not pass, so it does not take the place of "${role}": the runs wait instead. ${broken.join(' ')}`
}

/** For whoever decides whether easy requests may go to a cheaper model: the same cases with it and without it. */
function sayLevels(report: TestReportFile): string[] {
  const { levels = [] } = report
  if (levels.length === 0) return []
  return [
    '## When easy requests go to a cheaper model',
    ...levels.flatMap(({ role, models, sure_from: sureFrom, decision }) => {
      const { with: after, without: before, requests } = comparedLevels(report, role)!
      const broken = decision.rules.filter(({ outcome }) => outcome === 'broken').map(({ message }) => message)
      const usd = (cost: number | null) => (cost === null ? 'not known' : dollars(cost))
      const time = (ms: number | null) => (ms === null ? 'not known' : seconds(ms))
      return [
        `${models.easy.name} answers the easy requests of "${role}", ${models.hard ? `${models.hard.name} the hard ones, ` : ''}and ${models.normal.name} everything else. ${(models.decides ?? models.easy).name} says how hard a request is, and has to be sure from ${sureFrom} on. In these runs ${count(requests.easy, 'step')} went to the model for easy requests, ${models.hard ? `${requests.hard} to the one for hard ones ` : ''}and ${requests.normal} to the normal one.`,
        table(['', `Only ${models.normal.name}`, 'With levels'], [
          ['Right answers', `${before.right} of ${before.tests}`, `${after.right} of ${after.tests}`],
          ['Cost of a run', usd(before.costUsd), usd(after.costUsd)],
          ['Time of a run', time(before.ms), time(after.ms)],
        ]),
        ...(broken.length > 0 ? [`So easy requests of "${role}" do not go to ${models.easy.name}. ${broken.join(' ')}`] : []),
      ]
    }),
  ]
}

const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll(/\s*\n\s*/g, ' ')
const table = (head: string[], rows: string[][]): string => [head, head.map(() => '---'), ...rows].map((row) => `| ${row.map(cell).join(' | ')} |`).join('\n')
