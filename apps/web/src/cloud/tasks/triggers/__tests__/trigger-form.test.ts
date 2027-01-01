/** AUT-2: the form of each trigger against the catalogue and the schema: what it asks for, what it makes, and what it says when something is missing. */
import { describe, expect, test } from 'bun:test'
import { FIELDS_OF_EVENT, filtersOf, isRepositoryEventType, PlatformApiError, REPOSITORY_EVENT_TYPES, REPOSITORY_FILTERS_MAX, TASK_TRIGGER_LIMITS, TASK_TRIGGER_TYPES, TaskTrigger, TRIGGER_CATALOGUE, type TaskTriggerType } from '@nexgile/platform-client'
import texts from '../../../../../../../packages/shared/src/i18n/locales/en.json'
import { SOURCE } from '../../__tests__/fixtures'
import { changedRule, draftOf, fieldsOf, FORMS, newDraft, refusedFields, ruleName, rulesOf, settled, triggerOf, withOne, withRule, withSystem, withTyped, withValue, withWords, type Draft } from '../trigger-form'
import { FULL, REPOSITORY, SPEC, THEME } from './examples'

const filled = (type: TaskTriggerType, values: Record<string, unknown>): Draft => Object.entries(values).reduce((draft, [name, value]) => withValue(draft, name, value), newDraft(type))
const PLACES = ['projectId', 'repositoryId', 'trackerId', 'roomId', 'watchId']

describe('the fields', () => {
  test('every kind asks for its place and for every filter of the catalogue, and for nothing else', () => {
    for (const type of TASK_TRIGGER_TYPES) {
      const names = FORMS[type].map((field) => field.name)
      expect([type, names.filter((name) => !PLACES.includes(name)).sort()]).toEqual([type, [...TRIGGER_CATALOGUE[type].filters].sort()])
      expect([type, names.filter((name) => PLACES.includes(name)).length]).toEqual([type, type === 'code_push' ? 2 : 1])
      expect(PLACES).toContain(names[0]!)
    }
  })
  test('each has words of its own', () => {
    const keys = Object.values(FORMS).flat().flatMap((field) => [field.label, ...(field.kind === 'place' && field.none ? [field.none] : []), ...(field.hint ? [field.hint] : []), ...(field.kind === 'one' ? [field.any] : []), ...(field.kind === 'set' ? field.options.flatMap((o) => (o.key ? [o.key] : [])) : [])])
    expect(keys.filter((key) => !(texts as Record<string, string>)[key])).toEqual([])
  })
})

describe('what it makes', () => {
  test('a trigger with every filter comes out of its form as it went in', () => {
    for (const type of TASK_TRIGGER_TYPES) {
      expect(filtersOf(FULL[type]).sort()).toEqual([...TRIGGER_CATALOGUE[type].filters].sort())
      expect(triggerOf(draftOf(FULL[type]))).toEqual({ trigger: FULL[type], problems: null })
    }
  })
  test('a new one with only what is needed: what is left empty is left out', () => {
    const needed: Partial<Record<TaskTriggerType, Record<string, unknown>>> = {
      chat_message: { roomId: SOURCE, words: ['error'] }, chat_marked: { roomId: SOURCE, marks: ['bug'] }, number_watched: { watchId: SOURCE },
      ticket_labeled: { trackerId: SOURCE, labels: ['error'] }, ticket_assigned: { trackerId: SOURCE }, ticket_status: { trackerId: SOURCE, to: ['Done'] },
      code_push: { repositoryId: REPOSITORY }, work_item_labeled: { projectId: SOURCE, labels: ['error'] }, work_item_status: { projectId: SOURCE, to: ['ready'] },
    }
    for (const type of TASK_TRIGGER_TYPES) {
      const ofRepository = isRepositoryEventType(type)
      const values = needed[type] ?? (ofRepository ? { repositoryId: REPOSITORY } : { projectId: SOURCE })
      const { trigger, problems } = triggerOf(filled(type, { words: [], onlyNew: undefined, ...values }))
      expect([type, problems]).toEqual([type, null])
      expect(TaskTrigger.parse(trigger)).toEqual(trigger!)
      const standard = type === 'document_edited' || type === 'test_case_edited' ? { quietMinutes: 10 } : type === 'code_push' ? { branches: [] } : ofRepository ? { filters: type === 'ci_finished' ? [{ field: 'result', op: 'one_of', value: 'failed' }] : [], requireWriteAccess: true } : {}
      expect([type, trigger as unknown]).toEqual([type, { type, ...values, ...standard }])
    }
  })
  test('without what is needed the problem stands at its field', () => {
    for (const type of TASK_TRIGGER_TYPES) {
      const { problems } = triggerOf(newDraft(type))
      const place = FORMS[type][0]!.name
      expect(Object.keys(problems ?? {})).toContain(place)
      expect(Object.values(problems ?? {}).filter((key) => !(texts as Record<string, string>)[key])).toEqual([])
      const isNeeded = FORMS[type].filter((field) => 'isNeeded' in field && field.isNeeded).map((field) => field.name)
      expect([type, Object.keys(problems ?? {}).sort()]).toEqual([type, [place, ...isNeeded].sort()])
    }
    expect(triggerOf(filled('ticket_labeled', { trackerId: SOURCE })).problems).toEqual({ labels: 'cloud.taskStarts.triggers.fieldProblem.word' })
    expect(triggerOf(filled('work_item_status', { projectId: SOURCE })).problems).toEqual({ to: 'cloud.taskStarts.triggers.fieldProblem.oneOf' })
  })
  test('what cannot be used is said at its field too', () => {
    for (const quietMinutes of ['', 'soon', '1.5', '-3', '0', '100000']) {
      expect([quietMinutes, triggerOf(filled('document_edited', { projectId: SOURCE, quietMinutes })).problems]).toEqual([quietMinutes, { quietMinutes: 'cloud.taskStarts.triggers.fieldProblem.minutes' }])
    }
    expect(triggerOf(filled('document_edited', { projectId: SOURCE, quietMinutes: ' 15 ' })).trigger).toMatchObject({ quietMinutes: 15 })
    const tooMany = Array.from({ length: TASK_TRIGGER_LIMITS.values + 1 }, (_, i) => `s${i}`)
    expect(triggerOf(filled('alarm', { projectId: SOURCE, services: tooMany, severities: ['High', 'high'] })).problems).toEqual({ services: 'cloud.taskStarts.triggers.fieldProblem.words', severities: 'cloud.taskStarts.triggers.fieldProblem.words' })
    expect(triggerOf(filled('code_push', { repositoryId: REPOSITORY, branches: ['a b..c'] })).problems).toEqual({ branches: 'cloud.taskStarts.triggers.fieldProblem.branch' })
  })
})

test('an emoji is taken as people write it, with its colons or without, whatever its skin', () => {
  const marked = (...marks: string[]) => triggerOf(settled(withTyped(filled('chat_marked', { roomId: SOURCE }), 'marks', marks.join(','))))
  expect(marked(':bug:', ' eyes', 'Wave::skin-tone-3', ':+1:').trigger).toEqual({ type: 'chat_marked', roomId: SOURCE, marks: ['bug', 'eyes', 'wave', '+1'] })
  for (const wrong of ['two words', '<b>', '::', ':bug: :eyes:']) expect([wrong, marked(wrong).problems]).toEqual([wrong, { marks: 'cloud.taskStarts.triggers.fieldProblem.marks' }])
  // the same one twice
  expect(marked('bug', ':bug:').problems).toEqual({ marks: 'cloud.taskStarts.triggers.fieldProblem.marks' })
  expect(triggerOf(filled('chat_message', { words: ['error'] })).problems).toEqual({ roomId: 'cloud.taskStarts.triggers.fieldProblem.room' })
})

describe('a push', () => {
  const names = (draft: Draft) => fieldsOf(draft).map((field) => field.name)
  test('asks for a project only where one counts, and lets it go again', () => {
    const plain = filled('code_push', { repositoryId: REPOSITORY })
    expect(names(plain)).not.toContain('projectId')
    const linked = withValue(plain, 'linkedFilesOnly', true)
    expect(names(linked)).toContain('projectId')
    expect(triggerOf(linked).problems).toEqual({ projectId: 'cloud.taskStarts.triggers.fieldProblem.project' })
    const whole = withValue(linked, 'projectId', SOURCE)
    expect(triggerOf(whole).trigger).toMatchObject({ projectId: SOURCE, linkedFilesOnly: true })
    expect(triggerOf(withValue(whole, 'linkedFilesOnly', undefined)).trigger).toEqual({ type: 'code_push', repositoryId: REPOSITORY, branches: [] })
    expect(names(withValue(plain, 'releaseBranches', { ofReleases: true, patterns: [] }))).toContain('projectId')
    expect(names(withValue(plain, 'releaseBranches', { ofReleases: false, patterns: ['release/*'] }))).not.toContain('projectId')
  })
})

describe('another place', () => {
  test('takes the spec, the phase and the theme of the one before with it, and nothing that was typed', () => {
    const draft = draftOf(FULL.work_item_labeled)
    expect(withValue(draft, 'projectId', SOURCE).values.specId).toBe(SPEC)
    expect(withValue(draft, 'projectId', THEME).values).toEqual({ projectId: THEME, labels: ['error'], itemTypes: ['bug'] })
    expect(withValue(draftOf(FULL.feedback_created), 'projectId', SPEC).values).toEqual({ projectId: SPEC })
  })
})

test('what the platform refuses stands at the field that it names', () => {
  const refused = (...paths: string[]) => new PlatformApiError({ status: 400, code: 'validation_failed', message: 'no', requestId: 'req_1', details: paths.map((path) => ({ path, message: 'x' })) })
  expect(refusedFields(refused('body.trigger.trackerId'), newDraft('ticket_labeled'))).toEqual({ trackerId: 'cloud.taskStarts.triggers.fieldProblem.notOpen' })
  expect(refusedFields(refused('body.trigger.specId'), newDraft('work_item_created'))).toEqual({ specId: 'cloud.taskStarts.triggers.fieldProblem.notOpen' })
  expect(refusedFields(refused('body.trigger.labels.0'), newDraft('ticket_labeled'))).toEqual({ labels: 'cloud.taskStarts.triggers.fieldProblem.words' })
  expect(refusedFields(refused('body.version'), newDraft('ticket_labeled'))).toBeNull()
  expect(refusedFields(new Error('away'), newDraft('ticket_labeled'))).toBeNull()
})

describe('words', () => {
  test('one for each comma, each once; the rest waits in its field', () => {
    const start = filled('ticket_labeled', { trackerId: SOURCE })
    const pasted = withTyped(start, 'labels', ' error,  checkout ,Error, late')
    expect([pasted.values.labels, pasted.typed]).toEqual([['error', 'checkout'], { labels: 'late' }])
    expect(settled(pasted).values.labels).toEqual(['error', 'checkout', 'late'])
    expect(settled(pasted).typed).toEqual({ labels: '' })
    // a name of a person may hold one
    const named = withTyped(newDraft('ticket_assigned'), 'people', 'Member, Mia')
    expect([named.values.people, settled(named).values.people]).toEqual([undefined, ['Member, Mia']])
  })
  test('what still stands in a field is saved with the others', () => {
    const typed = withTyped(withTyped(filled('ticket_labeled', { trackerId: SOURCE }), 'labels', 'error'), 'types', 'Bug')
    expect(triggerOf(typed).problems).toEqual({ labels: 'cloud.taskStarts.triggers.fieldProblem.word' })
    expect(triggerOf(settled(typed)).trigger).toEqual({ type: 'ticket_labeled', trackerId: SOURCE, labels: ['error'], types: ['Bug'] })
    expect(settled(typed, 'types').values).toEqual({ trackerId: SOURCE, types: ['Bug'] })
    // nothing to do: the same draft, so that nothing is drawn again
    expect(settled(settled(typed)).values).toEqual(settled(typed).values)
    const empty = withTyped(newDraft('alarm'), 'words', '   ')
    expect(settled(empty)).toBe(empty)
  })
  test('no more than a filter holds', () => {
    const many = Array.from({ length: TASK_TRIGGER_LIMITS.values + 5 }, (_, i) => `w${i}`)
    expect(withWords([], many)).toEqual(many.slice(0, TASK_TRIGGER_LIMITS.values))
    expect(withWords(many.slice(0, 3), ['W1', ' new   one '])).toEqual(['w0', 'w1', 'w2', 'new one'])
  })
})

describe('an event of a repository (AUT-3)', () => {
  const start = (type: TaskTriggerType) => withValue(newDraft(type), 'repositoryId', REPOSITORY)
  test('begins with the rows that are asked for most, and a row without a value narrows nothing', () => {
    for (const type of REPOSITORY_EVENT_TYPES) {
      const rules = rulesOf(newDraft(type))
      expect(rules.length).toBeGreaterThan(0)
      for (const rule of rules) expect(FIELDS_OF_EVENT[type]).toContain(rule.field)
      expect(triggerOf(start(type)).problems).toBeNull()
    }
    expect(triggerOf(withValue(start('comment_written'), 'filters', [{ field: 'text', op: 'contains', value: ' agent ' }, { field: 'author', op: 'equals', value: '  ' }])).trigger).toMatchObject({ filters: [{ field: 'text', op: 'contains', value: 'agent' }] })
  })
  test('only people who may write, until somebody says otherwise', () => {
    expect(triggerOf(start('pr_opened')).trigger).toMatchObject({ requireWriteAccess: true })
    expect(triggerOf(withValue(start('pr_opened'), 'requireWriteAccess', false)).trigger).toMatchObject({ requireWriteAccess: false })
  })
  test('another host takes the repository with it, the same one nothing; the host is no part of the trigger', () => {
    const chosen = withValue(withSystem(newDraft('ci_finished'), 'gitlab'), 'repositoryId', REPOSITORY)
    expect(withSystem(chosen, 'gitlab')).toBe(chosen)
    expect(triggerOf(withSystem(chosen, 'github')).problems).toEqual({ repositoryId: 'cloud.taskStarts.triggers.fieldProblem.repository' })
    expect(rulesOf(withSystem(chosen, 'github'))).toEqual(rulesOf(chosen))
    expect(Object.keys(triggerOf(chosen).trigger!).sort()).toEqual(['filters', 'repositoryId', 'requireWriteAccess', 'type'])
  })
  test('one more row asks for something else, and there are ten at most', () => {
    let draft = start('ci_finished')
    draft = withRule(draft)
    expect(rulesOf(draft).at(-1)).toEqual({ field: 'name', op: 'equals', value: '' })
    for (let i = 0; i < 20; i++) draft = withRule(draft)
    expect(rulesOf(draft)).toHaveLength(REPOSITORY_FILTERS_MAX)
    expect(withRule(newDraft('alarm'))).toEqual(newDraft('alarm'))
  })
  test('another field keeps what still fits: a comparison and a text, but none of the few values', () => {
    const rule = { field: 'base', op: 'starts_with', value: 'release/' } as const
    expect(changedRule('pr_opened', rule, { field: 'head' })).toEqual({ field: 'head', op: 'starts_with', value: 'release/' })
    expect(changedRule('pr_opened', rule, { field: 'draft' })).toEqual({ field: 'draft', op: 'one_of', value: '' })
    expect(changedRule('pr_opened', { field: 'draft', op: 'not_one_of', value: 'yes' }, { field: 'title' })).toEqual({ field: 'title', op: 'contains', value: '' })
    expect(changedRule('pr_opened', rule, { value: 'x' })).toEqual({ ...rule, value: 'x' })
  })
  test('the few values are ticked in the order of the page', () => {
    const all = ['passed', 'failed', 'stopped']
    const rule = { field: 'result', op: 'one_of', value: '' } as const
    expect(withOne(withOne(rule, all, 'stopped', true), all, 'passed', true).value).toBe('passed,stopped')
    expect(withOne({ ...rule, value: 'Failed, stopped' }, all, 'stopped', false).value).toBe('failed')
    expect(withOne({ ...rule, value: 'failed' }, all, 'failed', false).value).toBe('')
  })
  test('what is wrong stands at its row, also when rows without a value stand before it', () => {
    const rows = [{ field: 'author', op: 'equals', value: '' }, { field: 'title', op: 'contains', value: 'a\u202eb' }, { field: 'head', op: 'pattern', value: '(' }]
    const draft = withValue(start('pr_opened'), 'filters', rows)
    expect(triggerOf(draft).problems).toEqual({ [ruleName(1)]: 'cloud.taskStarts.triggers.fieldProblem.rule' })
    const refused = new PlatformApiError({ status: 400, code: 'validation_failed', message: 'no', requestId: 'req_1', details: [{ path: 'body.trigger.filters.1.value', message: 'x' }] })
    expect(refusedFields(refused, draft)).toEqual({ [ruleName(2)]: 'cloud.taskStarts.triggers.fieldProblem.pattern' })
  })
})
