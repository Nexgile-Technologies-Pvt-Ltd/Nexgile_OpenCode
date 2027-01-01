/** AUT-2: the search for a start: what each word finds, and in which order it is offered. */
import { describe, expect, test } from 'bun:test'
import { isRepositoryEventType, REPOSITORY_EVENT_TYPES, TASK_TRIGGER_TYPES, type TaskTriggerOffer, type TriggerSystem, type TriggerType } from '@nexgile/platform-client'
import { en } from '../../../../specs/__tests__/fixtures'
import { offersFor, type Offer } from '../offers'

const ready = (type: TaskTriggerOffer['type'], connected: TriggerSystem[] = [], state: TaskTriggerOffer['state'] = 'ready') => ({ type, state, connected })
const all: Array<Omit<Offer, 'system'>> = [
  { type: 'schedule', state: 'own', connected: [] },
  { type: 'once', state: 'own', connected: [] },
  { type: 'address', state: 'there', connected: [] },
  { type: 'github_event', state: 'own', connected: [] },
  ...TASK_TRIGGER_TYPES.map((type) => (type === 'alarm' ? ready(type, [], 'connect') : type === 'chat_message' ? ready(type, ['slack', 'teams']) : type === 'chat_marked' ? ready(type, ['slack'], 'link') : type.startsWith('ticket_') ? ready(type, ['jira', 'linear']) : type === 'code_push' ? ready(type, [], 'ask') : isRepositoryEventType(type) ? ready(type, ['github', 'gitlab']) : ready(type))),
]
const found = (q: string) => offersFor(all, q, en).flatMap(({ offers }) => offers.map((offer) => offer.type))

describe('the list', () => {
  test('has every start once, in groups; a group in which nothing can be chosen comes last', () => {
    const groups = offersFor(all, '', en)
    expect(groups.flatMap(({ offers }) => offers.map((offer) => offer.type)).sort()).toEqual(all.map(({ type }) => type).sort())
    expect(groups.map(({ group }) => group)).toEqual(['time', 'messages', 'numbers', 'tickets', 'code', 'documents', 'work', 'tests', 'approvals', 'outside', 'alarms'].filter((g) => g !== 'outside').toSpliced(1, 0, 'outside') as never)
  })
  test('of a chat program without an own account stands behind what can be chosen', () => {
    expect(offersFor(all, '', en).find(({ group }) => group === 'messages')!.offers.map(({ type, state }) => [type, state])).toEqual([['chat_message', 'ready'], ['chat_marked', 'link']])
  })
  test('within a group what can be chosen comes before what has to be connected', () => {
    expect(offersFor(all, '', en).find(({ group }) => group === 'code')!.offers.map(({ type, state }) => [type, state])).toEqual([['github_event', 'own'], ...REPOSITORY_EVENT_TYPES.map((type): [string, string] => [type, 'ready']), ['code_push', 'ask']] as never)
  })
})

describe('the search', () => {
  test('finds by the name, by other words for it, and by the tool', () => {
    expect(found('alarm')).toEqual(['alarm'])
    expect(found('incident')).toEqual(['alarm'])
    expect(found('webhook')).toEqual(['address'])
    expect(found('ticket label')).toEqual(['ticket_labeled'])
    expect(found('Push')).toEqual(['github_event', 'code_push'])
    expect(found('requirements')).toEqual(['document_created', 'document_edited', 'knowledge_file_added', 'knowledge_file_changed'])
    expect(found('')).toHaveLength(all.length)
    expect(found('  ,  ')).toHaveLength(all.length)
    expect(found('unicorn')).toEqual([])
    expect(found('.*')).toEqual(found(''))
    expect(found('(ticket) [label]')).toEqual(['ticket_labeled'])
    expect(found('on-call')).toEqual(['alarm'])
    expect(found('message')).toEqual(['address', 'chat_message', 'chat_marked'])
    expect(found('emoji slack')).toEqual(['chat_message', 'chat_marked'])
    expect(found('teams')).toEqual(['chat_message'])
  })
  test('finds an event of a repository by the words of every host (AUT-3)', () => {
    expect(found('merge request')).toEqual(['github_event', 'pr_opened', 'pr_updated', 'pr_merged', 'pr_draft', 'review_given', 'comment_written', 'code_push'])
    expect(found('pipeline')).toEqual(['ci_finished'])
    expect(found('build')).toEqual(['address', 'ci_finished'])
    expect(found('comment')).toEqual(['comment_written'])
    expect(found('gitlab deployment')).toEqual(['deployment_finished'])
    expect(found('release gitlab')).toEqual(['release_published'])
    expect(found('release azure')).toEqual([])
    expect(found('work item')).toEqual(expect.arrayContaining(['issue_opened', 'issue_labeled', 'work_item_created']))
  })
  test('finds what is new by that word', () => {
    expect(found('new work item')).toEqual(['issue_opened', 'work_item_created', 'feedback_created'])
    expect(found('new comment')).toEqual(['comment_written'])
    expect(found('new pull request')).toEqual(['pr_opened', 'pr_updated', 'comment_written'])
    expect(found('new release')).toEqual(['release_published'])
  })
  test('the example words of the empty answer find something', () => {
    for (const word of ['alarm', 'ticket', 'push', 'message']) expect(found(word).length).toBeGreaterThan(0)
  })
  test('a tool that is named stands in what it finds', () => {
    const of = (q: string) => offersFor(all, q, en).flatMap(({ offers }) => offers.map(({ type, system }): [TriggerType, TriggerSystem | null] => [type, system]))
    expect(of('linear')).toEqual([['ticket_labeled', 'linear'], ['ticket_assigned', 'linear'], ['ticket_status', 'linear']])
    expect(of('graf')).toEqual([['alarm', 'grafana']])
    expect(of('a ticket')).toEqual([['ticket_labeled', null], ['ticket_assigned', null], ['ticket_status', null]])
  })
})
