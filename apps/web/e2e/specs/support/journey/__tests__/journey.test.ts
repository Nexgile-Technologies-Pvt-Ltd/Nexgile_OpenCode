/** The idea-to-code journey's own helpers: what it reads of an answer, how it marks a run and what it reports. */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSkillRubric } from '@nexgile/spec-model/skills/rubric'
import { parseBunTest, testCommand, testFiles } from '../acceptance.ts'
import { askJson, jsonIn } from '../ask.ts'
import { readJudgement } from '../judge.ts'
import { baselineOf, compare, readBaseline, reportMarkdown, scoreJourney, writeReport } from '../report.ts'
import { JOURNEYS_DIR, loadJourney, type JourneyScenario } from '../scenario.ts'
import { journeyMarks, type JourneyItem, type JourneyJudgement, type JourneyRecord } from '../score.ts'
import { namesControl, onPage, readReview, type Screen, type ScreenChecks, type ScreenReview } from '../screens.ts'

const rubric = parseSkillRubric(readFileSync(fileURLToPath(new URL('../idea-to-code.rubric.md', import.meta.url)), 'utf8'))
const made: string[] = []
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-test-'))
  made.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const scenario: JourneyScenario = {
  name: 'greeting', title: 'Greeting', project: { name: 'Shop', key: 'SHOP', description: '' }, spec: 'Greeting', repository: 'hello-world', idea: 'Greet people.',
  facts: [{ id: 'F1', text: 'It greets by name' }, { id: 'F2', text: 'An empty name is refused' }], open: ['What about a name of spaces?', 'Which language?'],
  interface: ['src/greet.ts', 'greet'], unchanged: ['src/other.ts'], maxItems: 5, budgetUsd: 1,
  files: { 'src/greet.ts': 'old', 'src/other.ts': 'same' }, acceptance: {},
}

const REQUIREMENTS = `# Requirements

## Requirement 1: Greet

**User story:** As a visitor, I want a greeting, so that I feel welcome.

### Acceptance criteria

1. WHEN a visitor gives a name, THE SYSTEM SHALL greet them by that name.
2. IF the name is empty, THEN THE SYSTEM SHALL refuse it.
`
const TASKS = `# Tasks

- [ ] 1. Greet by name
  - _Requirements: 1.1_
- [ ] 2. Refuse an empty name
  - _Requirements: 1.2_
`

const clean: ScreenChecks = { axe: [], sideways: 0, cut: [], small: [] }
const screen = (id: string, checks: Partial<ScreenChecks> = {}): Omit<Screen, 'text'> => ({ id, goal: 'Go on.', next: ['Save'], path: '/', files: { desktop: 'd.png', phone: 'p.png' }, checks: { desktop: { ...clean, ...checks }, phone: clean } })
const review = (id: string, foundNext: boolean | null, problems: ScreenReview['problems'] = []): ScreenReview => ({ id, wouldPress: 'Save', foundNext, problems, unverified: [] })
const item = (key: string, over: Partial<JourneyItem> = {}): JourneyItem => ({ key, title: `Do ${key}`, status: 'done', purpose: 'Why', acceptance: [], requirements: ['1.1'], runs: [{ status: 'finished', reason: null, pullRequest: 1, minutes: 2 }], merged: true, ...over })
const tests = (...list: Array<[string, boolean]>) => ({ ran: list.length > 0, tests: list.map(([name, passed]) => ({ name, passed })), output: '' })

const record = (over: Partial<JourneyRecord> = {}): JourneyRecord => ({
  scenario: 'greeting', model: 'a-model', startedAt: '2026-01-01T00:00:00.000Z', minutes: 12, costUsd: 0.5,
  stages: [{ name: 'requirements', minutes: 1, error: null }], detours: [],
  documents: { requirements: REQUIREMENTS, design: 'Change `greet` in src/greet.ts.', tasks: TASKS }, comments: [],
  items: [item('SHOP-1'), item('SHOP-2')], files: { 'src/greet.ts': 'new', 'src/other.ts': 'same' },
  before: tests(['greets', true]), own: tests(['greets', true], ['refuses', true]), acceptance: tests(['F1 greets', true], ['F2 refuses', true]),
  screens: [screen('one')], reviews: [review('one', true)], ...over,
})
const judgement = (over: Partial<JourneyJudgement> = {}): JourneyJudgement => ({
  facts: { F1: { criteria: ['1.1'], reason: 'It says so.' }, F2: { criteria: ['1.2'], reason: 'It says so.' } },
  open: scenario.open.map((point) => ({ point, raised: true, reason: 'Asked.' })), ...over,
})
const pointsOf = (run: JourneyRecord, judge: JourneyJudgement | null = judgement()) => Object.fromEntries(Object.entries(journeyMarks(scenario, run, judge)).map(([n, m]) => [n, m.points]))

describe('the marks', () => {
  it('gives a whole journey every point of the rubric', () => {
    const score = scoreJourney(rubric, journeyMarks(scenario, record(), judgement()))
    expect(score.criteria.filter((c) => c.points !== c.max)).toEqual([])
    expect([score.total, score.points, score.passed]).toEqual([100, 100, true])
  })

  it('gives a run that never started nothing', () => {
    const empty = record({ stages: [{ name: 'project', minutes: 1, error: 'no button' }], documents: {}, items: [], files: null, before: null, own: null, acceptance: null, screens: [], reviews: [] })
    expect(scoreJourney(rubric, journeyMarks(scenario, empty, null)).total).toBe(0)
  })

  it('takes a fact only with criteria the document has', () => {
    expect(pointsOf(record(), judgement({ facts: { F1: { criteria: ['1.1'], reason: '' }, F2: { criteria: ['1.2', '9.9'], reason: '' } } }))[1]).toBe(5)
    expect(pointsOf(record(), judgement({ facts: { F1: { criteria: ['1.1'], reason: '' } } }))[1]).toBe(5)
  })

  it('marks the plan by the criteria it covers and the tasks that name one', () => {
    expect(pointsOf(record({ documents: { ...record().documents, tasks: TASKS.replace('  - _Requirements: 1.2_\n', '') } }))[5]).toBe(0)
    // a parent whose sub-tasks name the criteria needs none of its own
    const nested = '# Tasks\n\n- [ ] 1. Greeting\n  - [ ] 1.1 Greet by name\n    - _Requirements: 1.1_\n  - [ ] 1.2 Refuse an empty name\n    - _Requirements: 1.2_\n'
    expect(pointsOf(record({ documents: { ...record().documents, tasks: nested } }))[5]).toBe(4)
  })

  it('counts the items that are built, not the parents they stand under', () => {
    const items = [item('SHOP-1', { parent: true, status: 'todo', merged: false, runs: [], requirements: [] }), item('SHOP-2'), item('SHOP-3', { status: 'in_progress', merged: false })]
    const marks = journeyMarks(scenario, record({ items }), judgement())
    expect([marks[6]!.points, marks[11]!.points]).toEqual([4, 5])
    expect(marks[11]!.reason).toContain('SHOP-3 (in_progress)')
  })

  it('marks the code by the acceptance tests, the repository\'s own and what had to stay', () => {
    const run = record({ acceptance: tests(['F1 greets', true], ['F2 refuses', false]), own: tests(['greets', false]), files: { 'src/greet.ts': 'new', 'src/other.ts': 'changed' } })
    const points = pointsOf(run)
    expect([points[7], points[8], points[9], points[10]]).toEqual([15, 0, 0, 0])
    expect(pointsOf(record({ acceptance: { ran: false, tests: [], output: 'SyntaxError' } }))[7]).toBe(0)
  })

  it('takes a point for each detour, and all of them from a run that stopped', () => {
    expect(pointsOf(record({ detours: ['one', 'two'] }))[12]).toBe(3)
    const stopped = pointsOf(record({ stages: [{ name: 'build SHOP-1', minutes: 1, error: 'refused' }] }))
    // a run that stops early is not scored on the one screen it reached
    expect([stopped[12], stopped[13], stopped[14]]).toEqual([0, 0, 0])
  })

  it('marks the screens by the next step the reviewer found and by what a program found', () => {
    const run = record({ screens: [screen('one'), screen('two', { cut: ['A long ti…'] })], reviews: [review('one', true), review('two', false), review('three', null)] })
    const points = pointsOf(run)
    expect([points[13], points[14]]).toEqual([2, 2])
  })
})

describe('the reviewer', () => {
  it('finds a control by its words, whatever stands around them', () => {
    expect(namesControl('The "Draft with agent" button', 'Draft with agent')).toBe(true)
    expect(namesControl('create project', 'Create project…')).toBe(true)
    expect(namesControl('New', 'New spec')).toBe(true)
    expect(namesControl('Add the codes module for matching, loading a...', 'Add the codes module for matching, loading and validating codes')).toBe(true)
    expect(namesControl('...', 'Save')).toBe(false)
    expect(namesControl('Ask the agent', 'Draft with agent')).toBe(false)
    expect(namesControl('', 'Save')).toBe(false)
    expect(namesControl('Unsaved', 'Save')).toBe(false)
  })

  it('counts only a problem that quotes the page', () => {
    const answer = {
      wouldPress: 'Save',
      problems: [
        { severity: 'major', what: 'It is not clear what happens.', quote: '“Not written yet”', fix: 'Say it.' },
        { severity: 'huge', what: 'Something else.', quote: 'not\nwritten', fix: '' },
        { severity: 'blocker', what: 'Made up.', quote: 'Error 500', fix: '' },
        { severity: 'minor', what: '', quote: 'Save', fix: '' },
        null,
      ],
    }
    const read = readReview({ id: 'one', next: ['Keep', 'Save'], text: 'Requirements\nNot written yet\nSave' }, answer)
    expect(read.foundNext).toBe(true)
    expect(read.problems.map((p) => p.severity)).toEqual(['major', 'minor'])
    expect(read.unverified.map((p) => p.quote)).toEqual(['Error 500'])
    expect(readReview({ id: 'one', next: null, text: '' }, {}).foundNext).toBeNull()
    expect(onPage('', 'anything')).toBe(false)
  })
})

describe('the judge', () => {
  it('reads what it left out as not held', () => {
    const read = readJudgement(scenario, { facts: { F1: { criteria: ['1.1 ', ''], reason: 'Yes.' } } }, { open: [{ raised: true, reason: 'Asked.' }] })
    expect(read.facts.F1).toEqual({ criteria: ['1.1'], reason: 'Yes.' })
    expect(read.facts.F2!.criteria).toEqual([])
    expect(read.open.map((o) => o.raised)).toEqual([true, false])
  })

  it('finds the JSON in an answer, and none where there is none', () => {
    expect(jsonIn('Here it is:\n```json\n{"a": 1}\n```')).toEqual({ a: 1 })
    expect(jsonIn('no')).toBeNull()
    expect(jsonIn('{"a": }')).toBeNull()
  })

  it('asks once more after an answer it cannot read, and then says so', async () => {
    const replies = ['no JSON here', '{"ok": true}', 'no', 'no']
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ choices: [{ message: { content: replies.shift() } }] }) })
    try {
      const judge = { baseUrl: `http://127.0.0.1:${server.port}` }
      expect(await askJson(judge, 'm', 's', 'u')).toEqual({ ok: true })
      await expect(askJson(judge, 'm', 's', 'u')).rejects.toThrow('did not answer with JSON')
    } finally {
      server.stop()
    }
  })
})

describe('the report', () => {
  it('names what changed since the baseline, the biggest loss first', () => {
    const before = baselineOf('a-model', scoreJourney(rubric, journeyMarks(scenario, record(), judgement())))
    const after = scoreJourney(rubric, journeyMarks(scenario, record({ detours: ['Pressed twice.'], acceptance: tests(['F1', true], ['F2', false]) }), judgement()))
    const changes = compare(after, before)
    expect(changes.map((c) => [c.criterion, c.before, c.after])).toEqual([[7, 30, 15], [12, 5, 4]])
    expect(compare(after, null)).toEqual([])
    const run = record({ detours: ['Pressed twice.'], reviews: [review('one', false, [{ severity: 'minor', what: 'Small.', quote: 'a|b', fix: '' }, { severity: 'blocker', what: 'Stuck.', quote: 'x', fix: 'y' }])] })
    const text = reportMarkdown(run, after, judgement(), changes, before)
    expect(text).toContain('Lost: 7.')
    expect(text).toContain('- Pressed twice.')
    expect(text.indexOf('**blocker**')).toBeLessThan(text.indexOf('**minor**'))
    expect(text).toContain('a\\|b')
  })

  it('writes the run\'s folder and one line of history', () => {
    const root = folder()
    const score = scoreJourney(rubric, journeyMarks(scenario, record(), judgement()))
    const report = writeReport(join(root, 'run-1'), record(), score, judgement(), null)
    expect(readFileSync(report, 'utf8')).toStartWith('# greeting: 100 of 100 (pass)')
    // not under its own name: this repository's `bun test` and type check must not read what a model wrote
    expect(readFileSync(join(root, 'run-1', 'repository', 'src', 'greet.ts.fixture'), 'utf8')).toBe('new')
    expect(JSON.parse(readFileSync(join(root, 'history.jsonl'), 'utf8').trim())).toMatchObject({ scenario: 'greeting', total: 100, model: 'a-model' })
    expect(readBaseline(root)).toBeNull()
    writeFileSync(join(root, 'baseline.json'), JSON.stringify(baselineOf('a-model', score)))
    expect(readBaseline(root)?.total).toBe(100)
  })
})

describe('the scenarios', () => {
  it('reads each one, and its acceptance tests name every fact', () => {
    const journey = loadJourney('discount-codes')
    expect(Object.keys(journey.files)).toEqual(expect.arrayContaining(journey.unchanged))
    const names = Object.values(journey.acceptance).join('\n')
    expect(journey.facts.filter((f) => !names.includes(f.id)).map((f) => f.id)).toEqual([])
    // the tests themselves are for the runner container, never for this repository's own `bun test`
    expect(Object.keys(journey.acceptance).every((path) => !path.endsWith('.fixture'))).toBe(true)
    expect(JOURNEYS_DIR.replaceAll('\\', '/')).toEndWith('/journeys/')
  })

  it('refuses a name that is a path and an "unchanged" file the repository does not have', () => {
    expect(() => loadJourney('../steering')).toThrow('not a journey')
    const root = folder()
    for (const dir of ['repository', 'acceptance']) mkdirSync(join(root, 'x', dir), { recursive: true })
    writeFileSync(join(root, 'x', 'idea.md'), 'An idea.')
    writeFileSync(join(root, 'x', 'journey.json'), JSON.stringify({ ...scenario, unchanged: ['gone.ts'] }))
    expect(() => loadJourney('x', root)).toThrow('gone.ts')
  })

  it('reads the tests of a bun run', () => {
    const output = 'bun test v1.4\n\ntest/a.test.ts:\n(pass) greets > by name [0.42ms]\n(fail) refuses an empty name [1.20ms]\n\n 1 pass\n 1 fail\n'
    expect(parseBunTest(output)).toEqual([{ name: 'greets > by name', passed: true }, { name: 'refuses an empty name', passed: false }])
    expect(parseBunTest('error: Cannot find module')).toEqual([])
    // a long run lists its failures once more: each counts once
    expect(parseBunTest(`${output}\n1 tests failed:\n(fail) refuses an empty name [0.40ms]\n`)).toHaveLength(2)
  })

  it('a repository\'s test files run in the order of their paths, whatever order the disk lists them in', () => {
    const dir = folder()
    for (const path of ['src/b.test.ts', 'src/a.spec.tsx', 'src/a.ts', 'lib/z_test.js', 'node_modules/x/x.test.js']) {
      mkdirSync(join(dir, path, '..'), { recursive: true })
      writeFileSync(join(dir, path), '')
    }
    expect(testFiles(dir)).toEqual(['./lib/z_test.js', './src/a.spec.tsx', './src/b.test.ts'])
  })

  it('a repository\'s tests may write to its files: they run in a copy, and the checkout itself stays read-only', () => {
    const command = testCommand('/tmp/made', ['./acceptance'], 'image:dev')
    expect(command).toContain('/tmp/made:/checkout:ro')
    expect(command.slice(command.indexOf('image:dev') + 1)).toEqual(['-c', 'cp -r /checkout /tmp/work && cd /tmp/work && exec bun test "$@"', 'sh', './acceptance'])
    for (const flag of ['--read-only', '--cap-drop']) expect(command).toContain(flag)
    expect(command[command.indexOf('--network') + 1]).toBe('none')
  })
})
