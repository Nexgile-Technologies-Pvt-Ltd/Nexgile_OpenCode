/** CWK-2: the steps of a run in words: how far, how long, how much, why not, and what a person has to do. */
import { describe, expect, test } from 'bun:test'
import { CLOUD_RUN_STEP_REASONS, CLOUD_RUN_STEP_STATES, CLOUD_RUN_STEPS, type CloudRun } from '@nexgile/platform-client'
import { en, i18n } from '../../../__tests__/fixtures'
import { workItem } from '../../__tests__/fixtures'
import {
  barOf, barWords, dollars, effortWords, factWords, hasSteps, isNearLimit, nowWords, pullRequestNumber, pullRequestStateOf, reasonWords, secondsOf, secondsOfRun,
  STAGE_CHIPS, STAGE_TITLES, stageOf, startedWords, STEP_NAMES, STEP_STATES, stepNow, stepsOf, stateWords, stepTime, stepTitle, timeWords,
  withoutPrice,
} from '../run-model'
import { AT_TESTS, before, cloudRun, FINISHED, finishedRun, notSetUp, NOW, PR_URL, step } from './fixtures'

const t = en
const at = (name: string) => AT_TESTS.find((s) => s.step === name)!

describe('which steps are shown', () => {
  test('a step that does not exist here yet is not, and does not count', () => {
    expect(stepsOf(cloudRun(), 1).map((s) => s.step)).toEqual(['plan', 'build', 'tests', 'pull_request'])
    expect(barWords(stepsOf(cloudRun(), 1), 2, t)).toBe('Step 3 of 4, Tests, running')
  })
  test('with all six, the words of the task', () => {
    const six = CLOUD_RUN_STEPS.map((name) => step(name, name === 'check' ? 'running' : 'waits'))
    expect(barWords(six, 2, t)).toBe('Step 3 of 6, Second agent checks, running')
    expect(six.map((s) => en(STEP_NAMES[s.step]))).toEqual(['Plan', 'Build', 'Second agent checks', 'Tests', 'Tries it out', 'Pull request'])
  })
  test('an old run has none, and neither has one whose steps do not exist here', () => {
    expect(hasSteps(cloudRun({ steps: [] }))).toBe(false)
    expect(hasSteps(cloudRun({ steps: [notSetUp('check')] }))).toBe(false)
    expect(hasSteps(cloudRun())).toBe(true)
  })
  test('each round has its own', () => {
    const run = cloudRun({ round: 2, steps: [...FINISHED, step('build', 'running', { round: 2 }), notSetUp('check', 2)] })
    expect(stepsOf(run, 2).map((s) => s.step)).toEqual(['build'])
    expect(stepNow(run)?.round).toBe(2)
    expect(stepNow(finishedRun())).toBeNull()
  })
  test('every state and reason has words of its own', () => {
    const words = CLOUD_RUN_STEP_STATES.map((state) => en(STEP_STATES[state]))
    expect(new Set(words).size).toBe(words.length)
    for (const reason of CLOUD_RUN_STEP_REASONS) {
      const said = reasonWords(step('tests', 'failed', { reason }), t, 'en')
      if (reason === 'not_set_up') expect(said).toBeNull()
      else expect(said).toMatch(/^[A-Z].*\.$/)
      expect(said ?? '').not.toContain('specs.')
    }
  })
})

describe('time and money', () => {
  test('a step at work counts on from when it began again; a pause does not count', () => {
    expect(secondsOf(at('tests'), NOW)).toBe(60 + 180)
    expect(secondsOf(at('build'), NOW)).toBe(600)
    // the clock of the server may be a little behind the page's
    expect(secondsOf(step('build', 'running', { activeSince: new Date(NOW + 5_000).toISOString() }), NOW)).toBe(0)
    expect(secondsOfRun(cloudRun(), NOW)).toBe(18 * 60)
  })
  test('minutes, hours, and under a minute', () => {
    expect(timeWords(0, t, 'en')).toBe('under a minute')
    expect(timeWords(59, t, 'en')).toBe('under a minute')
    expect(timeWords(60, t, 'en')).toBe('1 minute')
    expect(timeWords(18 * 60 + 59, t, 'en')).toBe('18 minutes')
    expect(timeWords(3 * 3600, t, 'en')).toBe('3 hours')
    expect(timeWords(3 * 3600 + 5 * 60, t, 'en')).toBe('3 hours, 5 minutes')
    expect(timeWords(240, t, 'en', 'short')).toBe('4 min')
    expect(timeWords(3 * 3600 + 300, t, 'de', 'long')).toContain('3 Stunden')
  })
  test('dollars as people write them', () => {
    expect(dollars(1.4, 'en')).toBe('$1.40')
    expect(dollars(5, 'en')).toBe('$5')
    expect(dollars(0, 'en')).toBe('$0')
    expect(dollars(0.0042, 'en')).toBe('$0.0042')
    expect(dollars(1234.5, 'en')).toBe('$1,234.50')
  })
  test('"18 minutes, $1.40 of $5", and no money for who may not see it', () => {
    expect(effortWords(cloudRun(), NOW, t, 'en')).toBe('18 minutes, $1.40 of $5')
    expect(effortWords(cloudRun({ seesCosts: false, spentUsd: null }), NOW, t, 'en')).toBe('18 minutes')
    expect(effortWords(cloudRun({ steps: [step('plan', 'running', { activeSince: before(0) })], spentUsd: null }), NOW, t, 'en')).toBe('Under a minute, $0 of $5')
    expect(effortWords(cloudRun({ steps: [step('plan', 'waits')] }), NOW, t, 'en')).toBe('')
    // built, and nothing was counted: "$0 of $5" would say that the limit holds
    const built = [step('plan', 'done', { seconds: 60 }), step('build', 'done', { seconds: 60 }), step('check', 'waits')]
    expect(effortWords(cloudRun({ steps: built, spentUsd: 0 }), NOW, t, 'en')).toBe('2 minutes, cost not known')
    expect(effortWords(cloudRun({ steps: built, spentUsd: 0.004 }), NOW, t, 'en')).toBe('2 minutes, $0.0040 of $5')
    expect(effortWords(cloudRun({ steps: built, spentUsd: null, seesCosts: false }), NOW, t, 'en')).toBe('2 minutes')
  })
  test('near the limit from four fifths on, and never said to who may not see costs', () => {
    expect(isNearLimit(cloudRun({ spentUsd: 3.99 }))).toBe(false)
    expect(isNearLimit(cloudRun({ spentUsd: 4 }))).toBe(true)
    expect(isNearLimit(cloudRun({ spentUsd: null, seesCosts: false }))).toBe(false)
  })
})

describe('the bars', () => {
  test('full only when done; how far is drawn only when it was counted', () => {
    expect(barOf(at('build'))).toMatchObject({ filled: 1 })
    expect(barOf(at('tests'))).toMatchObject({ filled: 14 / 22, isCounted: true })
    expect(barOf(step('build', 'running'))).toMatchObject({ filled: 0.5, isCounted: false })
    expect(barOf(step('tests', 'running', { numbers: { passed: 22, total: 22 } })).filled).toBeLessThan(1)
    expect(barOf(step('tests', 'running', { numbers: { passed: 0, total: 22 } })).filled).toBeGreaterThan(0)
    expect(barOf(step('tests', 'running', { numbers: { passed: 0, total: 0 } })).isCounted).toBe(false)
    for (const state of ['waits', 'failed', 'stopped', 'not_possible'] as const) expect(barOf(step('tests', state)).filled).toBe(0)
  })
})

describe('what a step did', () => {
  const facts = (s: Parameters<typeof factWords>[0]) => factWords(s, t, 'en')
  test('the words of the picture', () => {
    expect(facts(FINISHED[0]!)).toBe('The requirement, the design, 1 meeting, 38 files of code')
    expect(facts(FINISHED[1]!)).toBe('6 files changed, 212 lines, on a branch of its own')
    expect(facts(FINISHED[3]!)).toBe('22 of 22 pass, 5 of them new')
    expect(stepTitle(FINISHED[0]!, t, 'en')).toBe('2 agents read first')
    expect(stepTime(FINISHED[1]!, NOW, t, 'en')).toBe('21 min')
    expect(stepTime(step('check', 'done', { seconds: 300, numbers: { rounds: 2 } }), NOW, t, 'en')).toBe('5 min, 2 rounds')
    expect(stepTime(step('tests', 'waits'), NOW, t, 'en')).toBe('')
  })
  test('nothing is said about what was not counted', () => {
    expect(facts(step('plan', 'done'))).toBe('')
    expect(facts(step('build', 'not_possible', { numbers: { files: 0 } }))).toBe('')
    expect(facts(step('build', 'done', { numbers: { files: 1 } }))).toBe('1 file changed, on a branch of its own')
    expect(facts(step('tests', 'done', { numbers: { total: 0 } }))).toBe('')
    expect(facts(step('pull_request', 'done'))).toBe('')
    expect(facts(step('tests', 'done', { numbers: { passed: 1200, total: 1203, skipped: 3 } }))).toBe('1,200 of 1,203 pass, 3 left out')
  })
  test('several requirements and designs are counted', () => {
    expect(facts(step('plan', 'done', { numbers: { requirements: 3, designs: 2, meetings: 2, documents: 1 } }))).toBe('3 requirements, 2 designs, 2 meetings, 1 other document')
  })
  test('why not: failed tests with their number, a run of tests that broke off without one', () => {
    expect(reasonWords(step('tests', 'failed', { reason: 'tests_failed', numbers: { failed: 2, total: 22 } }), t, 'en')).toBe('2 of 22 tests failed.')
    expect(reasonWords(step('tests', 'failed', { reason: 'tests_failed', numbers: { failed: 1, total: 22 } }), t, 'en')).toBe('1 of 22 tests failed.')
    expect(reasonWords(step('tests', 'failed', { reason: 'tests_failed' }), t, 'en')).toBe('The tests did not run to the end.')
    expect(reasonWords(step('tests', 'done'), t, 'en')).toBeNull()
  })
  test('tried out: how many lines hold; what the step says itself is not said twice', () => {
    expect(facts(step('try', 'done', { numbers: { lines: 3, held: 3, findings: 0 } }))).toBe('All 3 "Done when" lines hold')
    expect(facts(step('try', 'done', { numbers: { lines: 1, held: 1 } }))).toBe('The "Done when" line holds')
    expect(facts(step('try', 'failed', { reason: 'does_not_hold', numbers: { lines: 3, held: 0, findings: 3 } }))).toBe('0 of 3 "Done when" lines hold')
    expect(facts(step('try', 'not_possible', { reason: 'not_started' }))).toBe('')
    const why = 'The application could not be started: `npm run dev` ended with exit code 1.'
    expect(reasonWords(step('try', 'not_possible', { reason: 'not_started', summary: why }), t, 'en')).toBeNull()
    expect(reasonWords(step('try', 'not_possible', { reason: 'not_started' }), t, 'en')).toBe('The application could not be started, so only the tests ran.')
    expect(reasonWords(step('try', 'not_possible', { reason: 'try_outdated', summary: 'Signed in.' }), t, 'en')).toBe('The code was changed after it was tried out.')
  })
  test('checked: what goes back while it is put right, and how much was read; what the step says itself is not said twice', () => {
    const summary = 'Found that a failed merge emptied the basket. The builder fixed it, then nothing was found.'
    const again = step('check', 'waits', { seconds: 90, numbers: { rounds: 1, findings: 1, left: 1, files: 6, filesRead: 6 } })
    expect([facts(again), stepTime(again, NOW, t, 'en'), stateWords(again, t)]).toEqual(['1 thing found, it goes back to the builder', '1 min', 'to be done again'])
    expect(facts(step('check', 'waits', { numbers: { rounds: 2, findings: 3, left: 2, files: 6, filesRead: 6 } }))).toBe('2 things found, they go back to the builder')
    expect(facts(step('check', 'done', { summary, numbers: { rounds: 2, findings: 1, left: 0, files: 6, filesRead: 6 } }))).toBe('')
    expect(facts(step('check', 'done', { summary, numbers: { rounds: 1, findings: 0, left: 0, files: 52, filesRead: 40 } }))).toBe('40 of 52 files read')
    expect(facts(step('check', 'running', { numbers: { rounds: 1, findings: 2, left: 2 } }))).toBe('2 things found')
    expect(facts(step('check', 'done', { numbers: { rounds: 1, findings: 0, left: 0 } }))).toBe('')
    expect(reasonWords(step('check', 'failed', { reason: 'findings_left', summary }), t, 'en')).toBeNull()
    expect(reasonWords(step('check', 'failed', { reason: 'findings_left' }), t, 'en')).toBe('Something that the second agent found is left for you.')
    expect(reasonWords(step('check', 'not_possible', { reason: 'check_budget' }), t, 'en')).toBe('No second agent checked it: the budget was used up.')
    expect(reasonWords(step('check', 'not_possible', { reason: 'check_outdated', summary }), t, 'en')).toBe('The code was changed after the second agent read it.')
  })
  test('a step that waits and was never done has not begun', () => {
    for (const name of CLOUD_RUN_STEPS) expect([stateWords(step(name, 'waits'), t), stepTime(step(name, 'waits'), NOW, t, 'en')]).toEqual(['not begun', ''])
    expect(barWords([step('try', 'waits', { seconds: 60 })], 0, t)).toBe('Step 1 of 1, Tries it out, to be done again')
  })
  test('a plan that was not made is not called two agents that read', () => {
    expect(stepTitle(step('plan', 'not_possible', { reason: 'no_plan' }), t, 'en')).toBe('Plan')
    expect(stepTitle(step('plan', 'running'), t, 'en')).toBe('2 agents read first')
    expect(stepTitle(step('plan', 'done', { numbers: { readers: 3 } }), t, 'en')).toBe('3 agents read first')
  })
  test('now', () => {
    expect(nowWords(at('tests'), t, 'en')).toBe('14 of 22 tests pass')
    expect(nowWords(step('build', 'running', { numbers: { files: 3 } }), t, 'en')).toBe('3 files changed so far')
    for (const name of CLOUD_RUN_STEPS) expect(nowWords(step(name, 'running'), t, 'en')).not.toContain('specs.')
    expect(nowWords(step('pull_request', 'running', { reason: 'awaits_pull_request' }), t, 'en')).toBe('The pull request is being looked up.')
    expect(nowWords(null, t, 'en')).toBe('it is at work')
    // what a build puts right, the last that found something first
    const build = step('build', 'running', { numbers: { files: 3 } })
    const found = step('check', 'waits', { numbers: { rounds: 1, findings: 1, left: 1 } })
    expect(nowWords(build, t, 'en', [build, found, step('try', 'waits')])).toBe('the builder puts right what the second agent found')
    expect(nowWords(build, t, 'en', [build, found, step('try', 'waits', { numbers: { lines: 3, held: 1, findings: 2 } })])).toBe('the builder puts right what does not hold in the running application')
    expect(nowWords(build, t, 'en', [build, step('check', 'waits', { numbers: { rounds: 1, findings: 1, left: 0 } }), step('try', 'waits')])).toBe('3 files changed so far')
  })
})

describe('what the run is for the reader', () => {
  test('its stages', () => {
    expect(stageOf(cloudRun(), NOW)).toBe('works')
    expect(stageOf(cloudRun({ status: 'queued', threadState: null }), NOW)).toBe('starting')
    expect(stageOf(cloudRun({ status: 'queued', threadState: null, waitsFor: ['SHOP-1'] }), NOW)).toBe('waits')
    expect(stageOf(cloudRun({ status: 'queued', threadState: null, heldBy: 'daily_budget' }), NOW)).toBe('waits')
    expect(stageOf(cloudRun({ threadState: 'queued' }), NOW)).toBe('waits')
    // its folder is being made: nothing says yet that it waits for other threads
    for (const [seconds, stage] of [[0, 'starting'], [9, 'starting'], [10, 'waits']] as const) {
      const at = new Date(NOW - seconds * 1000).toISOString()
      expect(stageOf(cloudRun({ threadState: 'queued', startedAt: at }), NOW)).toBe(stage)
      expect(stageOf(cloudRun({ threadState: 'queued', changes: [{ round: 2, text: 'More.', askedBy: null, askedByName: null, at }] }), NOW)).toBe(stage)
    }
    expect(stageOf(cloudRun({ threadState: 'queued', startedAt: null }), NOW)).toBe('waits')
    // its AI model does not answer: it does not build, and a run that ended is over whatever its code says
    for (const errorCode of ['ai_limit', 'ai_failed']) {
      expect(stageOf(cloudRun({ errorCode }), NOW)).toBe('aiWaits')
      expect(stageOf(cloudRun({ errorCode, status: 'failed' }), NOW)).toBe('failed')
      expect(stageOf(cloudRun({ errorCode, status: 'needs_you' }), NOW)).toBe('asks')
    }
    expect(stageOf(cloudRun({ errorCode: 'a_code_of_next_year' }), NOW)).toBe('works')
    expect(stageOf(cloudRun({ status: 'needs_you' }), NOW)).toBe('asks')
    expect(stageOf(finishedRun(), NOW)).toBe('ready')
    expect(stageOf(finishedRun({ prUrl: null }), NOW)).toBe('finished')
    expect(stageOf(finishedRun({ threadState: 'needs_you' }), NOW)).toBe('asks')
    expect(stageOf(finishedRun({ threadState: 'working' }), NOW)).toBe('works')
    expect(stageOf(cloudRun({ status: 'stopped' }), NOW)).toBe('stopped')
    expect(stageOf(cloudRun({ status: 'failed' }), NOW)).toBe('failed')
    expect(stageOf(cloudRun({ status: 'refused' }), NOW)).toBe('failed')
  })
  test('a pull request that is merged or closed is not ready for anybody', () => {
    const link = (state: 'open' | 'merged' | 'closed', url = PR_URL) => ({ links: [{ kind: 'pull_request', ref: { url, state } }] }) as unknown as Parameters<typeof pullRequestStateOf>[0]
    const run = finishedRun()
    expect(pullRequestStateOf(link('merged'), run)).toBe('merged')
    expect(stageOf(run, NOW, pullRequestStateOf(link('merged'), run))).toBe('merged')
    expect(stageOf(run, NOW, pullRequestStateOf(link('closed'), run))).toBe('closed')
    expect(stageOf(run, NOW, pullRequestStateOf(link('open'), run))).toBe('ready')
    // the same one, as the Git host writes its address
    const { pathname } = new URL(PR_URL)
    for (const url of [`https://git.shop.test${pathname}`, PR_URL.toUpperCase().replace('HTTPS://', 'https://'), `${PR_URL}/`]) expect([url, pullRequestStateOf(link('merged', url), run)]).toEqual([url, 'merged'])
    // no pull request yet, and an address that is none
    for (const prUrl of [null, 'none']) expect(pullRequestStateOf(link('merged', 'none'), { prUrl })).toBeNull()
    // another pull request of the item says nothing about this run
    expect(pullRequestStateOf(link('merged', `${PR_URL}0`), run)).toBeNull()
    expect(pullRequestStateOf(null, run)).toBeNull()
    expect(pullRequestStateOf(workItem(), run)).toBeNull()
  })
  test('every stage has a title and a chip', () => {
    for (const key of [...Object.values(STAGE_TITLES), ...Object.values(STAGE_CHIPS).map((c) => c.key)]) expect(i18n.exists(key)).toBe(true)
  })
  test('the number of a pull request, for the Git hosts there are', () => {
    expect(pullRequestNumber(PR_URL)).toBe('219')
    expect(pullRequestNumber('https://gitlab.example.test/a/b/-/merge_requests/7')).toBe('7')
    expect(pullRequestNumber('https://bitbucket.org/a/b/pull-requests/12')).toBe('12')
    expect(pullRequestNumber('https://dev.azure.com/a/b/_git/c/pullrequest/9')).toBe('9')
    expect(pullRequestNumber('https://git.example.test/a/b/changes/9')).toBeNull()
  })
  test('who started it', () => {
    expect(startedWords(cloudRun(), t)).toBe('started by Olivia Owner')
    expect(startedWords(cloudRun({ requestedBy: null, requestedByName: null }), t)).toBe('started by Deleted user')
    expect(startedWords(cloudRun({ source: 'automation' }), t)).toBe('started by an automation')
    // CWK-6: the words of the picture
    expect(startedWords(cloudRun({ source: 'automation', startedByLabel: { label: 'build it', byName: 'Olivia Owner' } }), t)).toBe('started when the label “build it” was added')
  })
})

describe('a model without a price', () => {
  const run = (over: Partial<CloudRun>): boolean => withoutPrice(cloudRun({ status: 'running', spentUsd: 0, steps: [step('plan', 'done'), step('build', 'running')], ...over }))
  test('is told once something is built or the run is over, and only to who may see costs', () => {
    expect(run({})).toBe(false)
    // the server knows of one that is at work that nobody entered a price for its model
    expect(run({ hasNoPrice: true })).toBe(true)
    expect(run({ hasNoPrice: true, spentUsd: 0.01 })).toBe(false)
    expect(run({ steps: [step('plan', 'done'), step('build', 'done')] })).toBe(true)
    expect(run({ steps: [step('plan', 'done'), step('build', 'done')], spentUsd: null })).toBe(true)
    expect(run({ steps: [step('plan', 'done'), step('build', 'done')], spentUsd: 0.01 })).toBe(false)
    expect(run({ steps: [step('plan', 'done'), step('build', 'done')], seesCosts: false, spentUsd: null })).toBe(false)
    expect(run({ steps: [step('plan', 'done'), step('build', 'failed')] })).toBe(false)
    // a run without steps, of before they were followed
    expect(run({ steps: [], status: 'finished' })).toBe(true)
    expect(run({ steps: [], status: 'failed' })).toBe(false)
  })
})
