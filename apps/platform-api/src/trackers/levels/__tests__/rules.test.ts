import { describe, expect, test } from 'bun:test'
import { aboveOf, chosenTypes, commonParent, countsOf, epicText, levelOptions, refOf, rowsOfStories, statusOf, storyText, suggestedTypes, taskType, toMake, wrongChoice, type LevelsHere, type LevelType, type StoryHere, type TaskHere } from '../rules.ts'

const type = (id: string, name: string, level: LevelType['level'], to: LevelType['to']): LevelType => ({ id, name, level, to })
const JIRA = levelOptions([type('1', 'Epic', 'epic', 'feature'), type('2', 'Story', 'item', 'story'), type('3', 'Bug', 'item', 'bug'), type('4', 'Task', 'item', 'task'), type('5', 'Sub-task', 'part', 'task'), type('6', 'Test', 'item', 'left_out')])
const AGILE = levelOptions([type('Epic', 'Epic', 'epic', 'feature'), type('Feature', 'Feature', 'epic', 'feature'), type('User Story', 'User Story', 'item', 'story'), type('Bug', 'Bug', 'item', 'bug'), type('Task', 'Task', 'item', 'task')])
const JIRA_WORDS = { epics: ['Epic'], nests: false }

const task = (itemId: string, o: Partial<TaskHere> = {}): TaskHere => ({ itemId, key: `NEX-${itemId}`, title: `Task ${itemId}`, type: 'feature', status: 'backlog', ticket: null, lost: false, ...o })
const story = (id: string, tasks: TaskHere[], o: Partial<StoryHere> = {}): StoryHere => ({ id, title: `Story ${id}`, notNow: false, ticket: null, lost: false, tasks, ...o })
const here = (stories: StoryHere[], o: Partial<LevelsHere> = {}): LevelsHere => ({ epic: null, lost: false, stories, others: [], ...o })
const ALL = { epic: '1', story: '2', task: '5' }
const refs = (levels: LevelsHere, types = ALL, without: string[] = []) => toMake(levels, types, new Set(without)).next.map(refOf)
const THERE = { key: 'SHOP-9', url: 'https://x.test/browse/SHOP-9' }

describe('the types of the levels', () => {
  test('are suggested by the names of each tracker, else by what they mean', () => {
    expect(suggestedTypes(JIRA, JIRA_WORDS)).toEqual(ALL)
    expect(suggestedTypes(AGILE, { epics: ['Feature', 'Epic'], nests: true })).toEqual({ epic: 'Feature', story: 'User Story', task: 'Task' })
    const german = levelOptions([type('1', 'Vorhaben', 'epic', 'feature'), type('2', 'Fehler', 'item', 'bug'), type('3', 'Anforderung', 'item', 'story'), type('4', 'Unteraufgabe', 'part', 'task')])
    expect(suggestedTypes(german, JIRA_WORDS)).toEqual({ epic: '1', story: '3', task: '4' })
    expect(suggestedTypes(levelOptions([]), JIRA_WORDS)).toEqual({ epic: null, story: null, task: null })
    expect(JIRA.story.map((t) => t.name)).toEqual(['Story', 'Bug', 'Task'])
  })

  test('what was chosen last counts while the project has it, also that a level is left out', () => {
    expect(chosenTypes(JIRA, { epic: null, story: '4', task: '99' }, ALL)).toEqual({ epic: null, story: '4', task: '5' })
    expect(chosenTypes(JIRA, null, ALL)).toEqual(ALL)
  })

  test('a choice that cannot be', () => {
    expect(wrongChoice(JIRA, ALL)).toBeNull()
    expect(wrongChoice(JIRA, { epic: null, story: null, task: '4' })).toBeNull()
    expect(wrongChoice(JIRA, { ...ALL, epic: '2' })?.path).toBe('types.epic')
    expect(wrongChoice(JIRA, { ...ALL, story: null })?.path).toBe('types.task')
    expect(wrongChoice(JIRA, { epic: null, story: null, task: null })?.path).toBe('types')
  })

  test('a part without a story becomes an ordinary ticket, a bug a bug', () => {
    expect(taskType(JIRA, '5', 'feature', true)?.name).toBe('Sub-task')
    expect(taskType(JIRA, '5', 'feature', false)?.name).toBe('Task')
    expect(taskType(JIRA, '5', 'bug', false)?.name).toBe('Bug')
    expect(taskType(JIRA, '4', 'bug', false)?.name).toBe('Task')
    expect(taskType(JIRA, '99', 'bug', true)).toBeNull()
  })
})

describe('what is made next', () => {
  test('the epic, then each story with its tasks, then the tasks of no story', () => {
    const levels = here([story('1', [task('a'), task('b')]), story('2', [])], { others: [task('c')] })
    expect(refs(levels)).toEqual(['epic', 'story:1', 'task:a', 'task:b', 'story:2', 'task:c'])
    expect(countsOf(toMake(levels, ALL).next)).toEqual({ epic: 1, story: 2, task: 3 })
    expect(refs(levels, { epic: '1', story: '2', task: null } as never)).toEqual(['epic', 'story:1', 'story:2'])
    expect(refs(levels, { epic: null, story: null, task: '4' } as never)).toEqual(['task:a', 'task:b', 'task:c'])
  })

  test('not what is there, over, or not now', () => {
    const levels = here([story('1', [task('a', { ticket: THERE }), task('b', { status: 'done' }), task('c', { status: 'canceled' })]), story('2', [task('d')], { notNow: true }), story('3', [task('e')], { ticket: { id: '7', key: 'SHOP-7' } })], { epic: { id: '1', key: 'SHOP-1' } })
    expect(refs(levels)).toEqual(['task:e'])
  })

  test('nothing below what was refused, and nothing below what waits for its answer', () => {
    const levels = here([story('1', [task('a')]), story('2', [task('b'), task('c')])])
    expect(refs(levels, ALL, ['epic'])).toEqual([])
    expect(refs(levels, ALL, ['story:1', 'task:c'])).toEqual(['epic', 'story:2', 'task:b'])
    expect(toMake({ ...levels, lost: true }, ALL)).toEqual({ next: [], waits: true })
    const waiting = here([story('1', [task('a')], { lost: true }), story('2', [task('b', { lost: true })], { ticket: { id: '2', key: 'SHOP-2' } })], { epic: { id: '1', key: 'SHOP-1' } })
    expect(toMake(waiting, ALL)).toEqual({ next: [], waits: true })
  })

  test('what a ticket is put under', () => {
    const levels = here([story('1', [task('a')], { ticket: { id: '7', key: 'SHOP-7' } })], { epic: { id: '1', key: 'SHOP-1' }, others: [task('b')] })
    const [inStory, other] = toMake(levels, ALL).next
    expect(aboveOf(inStory!, levels, { level: 'part' }, false)).toEqual({ id: '7', key: 'SHOP-7', epic: false })
    // an ordinary ticket of Jira stands beside the story, one of Azure DevOps under it
    expect(aboveOf(inStory!, levels, { level: 'item' }, false)).toEqual({ id: '1', key: 'SHOP-1', epic: true })
    expect(aboveOf(inStory!, levels, { level: 'item' }, true)).toEqual({ id: '7', key: 'SHOP-7', epic: false })
    expect(aboveOf(other!, levels, { level: 'item' }, true)).toEqual({ id: '1', key: 'SHOP-1', epic: true })
    expect(aboveOf({ level: 'epic' }, levels, { level: 'epic' }, true)).toBeNull()
  })
})

test('one ticket above all of them, or none', () => {
  expect(commonParent(['A-1', null, 'A-1'])).toBe('A-1')
  expect(commonParent(['A-1', 'A-2'])).toBeNull()
  expect(commonParent([null])).toBeNull()
})

test('a requirement keeps its ticket when the numbers move, and when only its title changes', () => {
  const rows = [{ storyId: '1', title: 'Pay' }, { storyId: '2', title: 'Receipt' }, { storyId: '3', title: 'Refund' }]
  const by = (stories: Array<[string, string]>) => Object.fromEntries([...rowsOfStories(rows, stories.map(([id, title]) => ({ id, title })))].map(([id, row]) => [id, row.title]))
  expect(by([['1', 'New one'], ['2', 'Pay'], ['3', 'Receipt'], ['4', 'Refund']])).toEqual({ 2: 'Pay', 3: 'Receipt', 4: 'Refund' })
  expect(by([['1', 'Pay by card'], ['2', 'Receipt']])).toEqual({ 1: 'Pay', 2: 'Receipt' })
  expect(by([['1', 'Receipt'], ['2', 'Pay']])).toEqual({ 1: 'Receipt', 2: 'Pay' })
})

describe('what the tickets say', () => {
  test('the epic its introduction, and where the spec is', () => {
    expect(epicText({ title: 'Checkout [v2]', introduction: 'One page.' }, 'https://x.test/plan')).toBe('One page.\n\n[The spec “Checkout \\[v2\\]” in Nexgile](https://x.test/plan)')
    // a blank of the starter text is no introduction
    expect(epicText({ title: 'Checkout', introduction: '<what the feature is>' }, 'https://x.test/plan')).toBe('[The spec “Checkout” in Nexgile](https://x.test/plan)')
  })

  test('a story what its document says, in every form of document', () => {
    const criteria = [{ id: '1.1', text: 'WHEN a THE SYSTEM SHALL b' }, { id: '1.2', text: 'WHEN c THE SYSTEM SHALL d' }]
    expect(storyText({ id: '1', text: 'x', criteria }, { id: '1', title: 'Pay', line: 1, criteria: [], notes: ['A note.'], userStory: 'As a shopper, I pay.' }, { title: 'Checkout' }, 'https://x.test/plan')).toBe(
      'As a shopper, I pay.\n\nA note.\n\n**Acceptance criteria**\n\n1. WHEN a THE SYSTEM SHALL b\n2. WHEN c THE SYSTEM SHALL d\n\n[Requirement 1 of the spec “Checkout” in Nexgile](https://x.test/plan)',
    )
    expect(storyText({ id: 'E1', text: 'The total is right.', criteria: [] }, undefined, { title: 'Wrong total' }, 'https://x.test/plan')).toBe('The total is right.\n\n[Requirement E1 of the spec “Wrong total” in Nexgile](https://x.test/plan)')
  })

  test('a status by those of the tasks, and the one that a person chose for the same stage stays', () => {
    expect(statusOf([], 'backlog')).toBeNull()
    expect(statusOf(['canceled'], 'backlog')).toBeNull()
    expect(statusOf(['backlog', 'ready'], 'ready')).toBe('ready')
    expect(statusOf(['backlog', 'done'], 'ready')).toBe('in_progress')
    expect(statusOf(['in_progress'], 'in_review')).toBe('in_review')
    expect(statusOf(['done', 'canceled'], 'in_progress')).toBe('done')
    // a requirement without a task is not built
    expect(statusOf(['done'], 'in_progress', false)).toBe('in_progress')
    expect(statusOf(['backlog'], 'done')).toBe('backlog')
  })
})
