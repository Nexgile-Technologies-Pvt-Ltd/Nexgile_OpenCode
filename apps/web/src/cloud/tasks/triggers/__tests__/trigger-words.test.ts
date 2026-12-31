/** AUT-2: the words of a trigger: its name, what narrows it, and why a run began. A person reads them, so they are looked at as whole sentences. */
import { describe, expect, test } from 'bun:test'
import { COWORK_ONLY_TRIGGER_TYPES, TASK_TRIGGER_PROBLEMS, TASK_TRIGGER_TYPES, TRIGGER_GROUPS, TRIGGER_TYPES, type TaskTrigger, type TriggerSystem } from '@nexgile/platform-client'
import texts from '../../../../../../../packages/shared/src/i18n/locales/en.json'
import { TRIGGER_GROUP_NAMES, TRIGGER_NAMES } from '../../../../shell/trigger-names'
import { en } from '../../../../specs/__tests__/fixtures'
import { shownTrigger, SOURCE } from '../../__tests__/fixtures'
import { checkWords, detailWords, filterWords, problemKey, PROBLEMS, systemOf, triggerName, whyWords } from '../trigger-words'
import { ABOUT, FULL } from './examples'

const source = (system: TriggerSystem | null = null, more = {}) => ({ name: 'Shop', project: null, system, about: ABOUT, ...more })
const told = (trigger: TaskTrigger, system: TriggerSystem | null = null) => [triggerName(trigger.type, en, systemOf(trigger, source(system))), ...detailWords({ trigger, source: source(system) }, en)!].join(' · ')

test('every trigger, group and problem has a name of its own', () => {
  const keys = [...TRIGGER_TYPES.map((type) => TRIGGER_NAMES[type]), ...TRIGGER_GROUPS.map((group) => TRIGGER_GROUP_NAMES[group]), ...TASK_TRIGGER_PROBLEMS.map((problem) => PROBLEMS[problem])]
  expect(keys.filter((key) => !(texts as Record<string, string>)[key])).toEqual([])
  expect(new Set(TRIGGER_TYPES.map((type) => en(TRIGGER_NAMES[type]))).size).toBe(TRIGGER_TYPES.length)
  expect(COWORK_ONLY_TRIGGER_TYPES.every((type) => TRIGGER_NAMES[type].startsWith('cloud.taskStarts.'))).toBe(true)
})

describe('a trigger in words', () => {
  test('each kind with every filter', () => {
    expect(TASK_TRIGGER_TYPES.map((type) => told(FULL[type], type.startsWith('ticket_') ? 'jira' : type.startsWith('chat_') ? 'slack' : null))).toEqual([
      'A message in Slack has a certain word · Shop · says “error” or “broken” · also of other programs · also answers in a thread',
      'Somebody marks a message in Slack with an emoji · Shop · marked with :bug: or :eyes: · says “checkout”',
      'An alarm goes off · Shop · from Grafana or Sentry · severity is critical · service is checkout · environment is production · says “500” · only new ones',
      'A ticket of Jira gets a label · Shop · label “error” or “urgent” · type is Bug · says “checkout” or “pay”',
      'A ticket of Jira is assigned · Shop · assigned to Mia Member · type is Bug · says “checkout” or “pay”',
      'A ticket of Jira changes its status · Shop · now In Progress · before To Do · type is Bug · says “checkout” or “pay”',
      'Code is pushed · Shop · branch main or hotfix/* · also the branches of releases or release/* · only files that a document links',
      'A document is created · Shop · kind is Requirements or Design',
      'A document is edited · Shop · kind is Requirements · after 20 quiet minutes',
      'A knowledge file is added · Shop',
      'A knowledge file has a new version · Shop',
      'A work item is created · Shop · of “Refunds without a form” · label “error”',
      'A label is added to a work item · Shop · label “error” · of “Refunds without a form” · in the phase “Before the summer” · type is Bug',
      'A work item changes status · Shop · before Backlog · now Ready or Done',
      'Feedback arrives · Shop · theme “Receipts”',
      'A test case is created · Shop',
      'A test case is edited · Shop · after 20 quiet minutes',
      'A test run ends · Shop · only when something failed',
      'A bug is reported · Shop',
      'A review is asked for · Shop · kind is Requirements',
      'A document is approved · Shop · kind is Design',
      'An approved document is reopened · Shop · kind is Tasks',
      'A release is frozen · Shop',
    ])
  })
  test('the tool of an alarm stands in its name when it is the only one', () => {
    const one: TaskTrigger = { type: 'alarm', projectId: SOURCE, tools: ['grafana'], severities: ['critical'] }
    expect(told(one)).toBe('An alarm of Grafana · Shop · severity is critical')
    expect(told({ ...one, tools: ['own'] })).toBe('An alarm goes off · Shop · from a tool of your own · severity is critical')
  })
  test('a push without branches is one to the default branch; the project of a tracker stands beside it', () => {
    expect(filterWords({ type: 'code_push', repositoryId: SOURCE, branches: [] }, {}, en)).toEqual(['the default branch'])
    expect(detailWords({ trigger: { type: 'ticket_assigned', trackerId: SOURCE }, source: source('linear', { project: 'Web' }) }, en)).toEqual(['Shop', 'Web'])
    expect(filterWords({ type: 'document_edited', projectId: SOURCE, quietMinutes: 1 }, {}, en)).toEqual(['after 1 quiet minute'])
  })
  test('what a person may not open is not said, and an id never stands on the page', () => {
    expect(detailWords(shownTrigger({ trigger: null, source: null }), en)).toBeNull()
    expect(filterWords(FULL.work_item_labeled, {}, en)).toEqual(['label “error”', 'of another document', 'in another phase', 'type is Bug'])
    for (const type of TASK_TRIGGER_TYPES) expect(filterWords(FULL[type], {}, en).join(' ')).not.toMatch(/0000|cloud\.|specs\.|\{\{/)
  })
  test('words of others stay what they are, also a status that is a word of ours', () => {
    expect(filterWords({ type: 'ticket_status', trackerId: SOURCE, to: ['done', '<b>In arbeit</b>'] }, {}, en)).toEqual(['now done or <b>In arbeit</b>'])
    expect(filterWords({ type: 'alarm', projectId: SOURCE, words: ['constructor'], services: ['__proto__'] }, {}, en)).toEqual(['says “constructor”', 'service is __proto__'])
  })
  test('one of a later version is a start, not a riddle', () => {
    expect(triggerName('message_in_channel', en)).toBe('Another start')
    expect(triggerName('constructor', en)).toBe('Another start')
  })
})

describe('why a run began', () => {
  test('the trigger and what of it matched', () => {
    expect(whyWords({ type: 'alarm', why: [{ filter: 'tools', found: ['grafana'] }, { filter: 'severities', found: ['critical'] }, { filter: 'words', found: ['500'] }] }, en)).toEqual(['An alarm of Grafana', 'severity is critical', 'says “500”'])
    expect(whyWords({ type: 'ticket_labeled', why: [{ filter: 'labels', found: ['error'] }] }, en)).toEqual(['A ticket gets a label', 'label “error”'])
    expect(whyWords({ type: 'document_created', why: [] }, en)).toEqual(['A document is created'])
    expect(whyWords({ type: 'later', why: [{ filter: 'planet', found: ['Mars', 'Venus'] }] }, en)).toEqual(['Another start', 'Mars, Venus'])
  })
  test('what the event had instead, where it did not match', () => {
    const missed = (type: string, filter: string, ...found: string[]) => checkWords(type, { filter, found }, false, en)
    expect(missed('alarm', 'severities', 'warning')).toBe('severity is warning')
    expect(missed('alarm', 'severities')).toBe('no severity')
    expect(missed('alarm', 'words')).toBe('none of the words is in it')
    expect(missed('alarm', 'onlyNew')).toBe('it came back after it was over')
    expect(missed('alarm', 'tools', 'own')).toBe('from a tool of your own')
    expect(missed('ticket_assigned', 'people')).toBe('assigned to nobody')
    expect(missed('ticket_labeled', 'labels', 'later', 'ui')).toBe('label “later” and “ui”')
    expect(missed('code_push', 'linkedFilesOnly')).toBe('no document links a changed file')
    expect(missed('work_item_status', 'to', 'in_progress')).toBe('now In progress')
    expect(missed('test_run_completed', 'failedOnly', '0')).toBe('nothing failed')
    // ids are never said
    expect(missed('work_item_labeled', 'phaseId', SOURCE)).toBe('in another phase')
    expect(missed('chat_marked', 'marks')).toBe('no emoji is on it')
    expect(missed('chat_marked', 'marks', 'tada')).toBe('marked with :tada:')
    expect(missed('chat_message', 'programs', 'Errors of the shop')).toBe('another program wrote it: Errors of the shop')
    expect(missed('chat_message', 'programs')).toBe('another program wrote it')
    expect(missed('chat_message', 'replies', 'reply')).toBe('it is an answer in a thread')
    expect(whyWords({ type: 'chat_message', why: [{ filter: 'words', found: ['error'] }] }, en)).toEqual(['A message in a channel has a certain word', 'says “error”'])
    expect(checkWords('work_item_created', { filter: 'specId', found: [SOURCE] }, true, en)).toBe('of the chosen document')
  })
})

test('why it starts nothing: of a channel some have words of their own', () => {
  for (const type of TASK_TRIGGER_TYPES) for (const problem of TASK_TRIGGER_PROBLEMS) expect(en(problemKey(type, problem), { name: 'Mia Member' })).not.toMatch(/cloud\.|\{\{/)
  expect(en(problemKey('chat_marked', 'paused'))).toBe('It hears nothing: the chat program is paused.')
  expect(en(problemKey('ticket_status', 'paused'))).toBe('It hears nothing: the tracker is paused.')
})
