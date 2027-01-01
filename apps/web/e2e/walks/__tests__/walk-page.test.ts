import { describe, expect, test } from 'bun:test'
import { walkPage } from '../page.ts'
import { wrongIn, type WalkRound } from '../steps.ts'

const CLEAN = { machines: [], volumes: [], snapshots: [], rows: [] }
const round = (ms: number, left: WalkRound['left'] = CLEAN): WalkRound => ({
  steps: [
    { what: 'Start from a ready environment', task: 'MCH-3', ms, goalMs: 15_000 },
    { what: 'An environment is built', task: 'MCH-3', ms: 300_000 },
    { what: 'A phone', task: 'MCH-8', ms: null, leftOut: 'No <phone> here' },
  ],
  facts: [{ what: 'Memory of the workspace', number: '412MiB' }],
  left,
})
const AT = new Date('2027-01-01T10:00:00Z')

describe('the page of a long walk', () => {
  test('holds each step with its time and its goal, and says that nothing is left', () => {
    const page = walkPage('A day with the machines', [round(9_400)], AT)
    expect(page).toContain('<td>Start from a ready environment</td><td class="number">MCH-3</td><td class="number">9.4 s</td>')
    expect(page).toContain('under 15 s')
    expect(page).toContain('5 min')
    expect(page).toContain('Nothing is left behind</span> 0 machines, 0 volumes, 0 snapshots, 0 rows')
    expect(page).toContain('412MiB')
    expect(page).not.toContain('What is not as it should be')
  })

  test('shows one column for each round, and why a step was left out', () => {
    const page = walkPage('A day', [round(9_400), round(14_000)], AT)
    expect(page).toContain('<th scope="col">Round 2</th>')
    expect(page).toContain('<td class="number">9.4 s</td><td class="number">14.0 s</td>')
    expect(page).toContain('left out')
    expect(page).toContain('No &lt;phone&gt; here')
  })

  test('marks what took longer than its goal, and names what was left behind', () => {
    const rounds = [round(9_400), round(15_300, { ...CLEAN, volumes: ['nexgile-data-1'] })]
    expect(wrongIn(rounds)).toEqual([
      'round 2: "Start from a ready environment" took 15.3 s, and its goal is 15 s',
      expect.stringContaining('left behind'),
    ])
    const page = walkPage('A day', rounds, AT)
    expect(page).toContain('<span class="mark bad">15.3 s</span>')
    expect(page).toContain('<span class="mark bad">Left behind</span>')
    expect(page).toContain('nexgile-data-1')
  })

  test('a round in which nobody counted what is left is not a good one', () => {
    expect(wrongIn([round(9_400, null)])).toHaveLength(1)
    expect(walkPage('A day', [round(9_400, null)], AT)).toContain('nobody counted')
  })

  test('says what each step cost at most, where the walk knows it', () => {
    const paid = (usd: number): WalkRound => ({ steps: [{ what: 'The review', task: 'PRQ-1', ms: 24_000, usd }], facts: [], left: CLEAN })
    const page = walkPage('Slack', [paid(0.012), paid(0.0154)], AT)
    expect(page).toContain('<th scope="col">Cost</th>')
    expect(page).toContain('<td class="number">US$0.015</td>')
    expect(walkPage('Slack', [round(9_400)], AT)).not.toContain('Cost')
  })

  test('shows what was tried beside the story, names a round that is different, and has the pictures', () => {
    const tried = [{ what: 'The Git host is away', task: 'DOR-1', ms: 74_000 }, { what: 'The budget ends', task: 'CTL-1', ms: 9_000, wrong: 'no <pull request>' }]
    const page = walkPage('Slack', [round(9_400), { ...round(14_000), name: 'With three that die' }], AT, { tried, pictures: [{ what: 'The preview', file: 'the-preview.jpg' }] })
    expect(page).toContain('Also with trouble: 1 of 2')
    expect(page).toContain('<td class="number">DOR-1</td><td class="number">74 s</td><td><span class="mark">ok</span></td>')
    expect(page).toContain('<th scope="col">With three that die</th>')
    expect(page).toContain('<img src="the-preview.jpg" alt="The preview"')
    expect(page).toContain('&quot;The budget ends&quot; did not end right: no &lt;pull request&gt;')
    expect(wrongIn([round(9_400)], tried)).toHaveLength(1)
  })
})
