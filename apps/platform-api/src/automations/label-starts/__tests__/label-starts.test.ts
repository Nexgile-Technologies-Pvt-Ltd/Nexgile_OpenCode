/** CWK-6 without a database: which label starts, the hours, the money of a day, the words of a refusal, and who put a label on in a tracker. */
import { describe, expect, test } from 'bun:test'
import { LABEL_START_MISSING, LABEL_START_REFUSALS, type LabelStartRefusal } from '@nexgile/platform-client'
import { azureLabelsPut, labelsPutOn } from '../../../trackers/sync/labeled.ts'
import { hasRoomFor, hoursBeginAt, startingLabels } from '../checks.ts'
import { missingWords, refusalComment } from '../words.ts'

describe('the label', () => {
  test('is the same in capitals, with a dash, an underscore or more spaces, and is no part of another one', () => {
    const names = ['build it', 'Build It', 'BUILD-IT', 'build_it', '  build   it ']
    expect(startingLabels({ labels: ['build it'] }, names)).toEqual(names)
    expect(startingLabels({ labels: ['Build-It'] }, names)).toEqual(names)
    expect(startingLabels({ labels: ['build it'] }, ['build', 'it', 'build it later', 'rebuild it', 'buildit', 'agent works'])).toEqual([])
  })
})

describe('the hours of the day', () => {
  const at = (iso: string) => new Date(iso)
  const next = (hours: { from: string; to: string; timezone: string }, now: string) => hoursBeginAt(hours, at(now))?.toISOString() ?? null

  test('in the hours: now; before and after them: the next beginning, in the time zone of the hours', () => {
    const office = { from: '09:00', to: '17:30', timezone: 'Asia/Kolkata' }
    expect(next(office, '2026-12-28T03:30:00Z')).toBeNull() // 09:00
    expect(next(office, '2026-12-28T11:59:59Z')).toBeNull() // 17:29
    expect(next(office, '2026-12-28T12:00:00Z')).toBe('2026-12-29T03:30:00.000Z') // 17:30 is over
    expect(next(office, '2026-12-28T03:29:59Z')).toBe('2026-12-28T03:30:00.000Z')
  })

  test('over midnight', () => {
    const night = { from: '22:00', to: '06:00', timezone: 'UTC' }
    expect(next(night, '2026-12-28T23:00:00Z')).toBeNull()
    expect(next(night, '2026-12-28T05:59:00Z')).toBeNull()
    expect(next(night, '2026-12-28T06:00:00Z')).toBe('2026-12-28T22:00:00.000Z')
  })

  test('over the nights on which the clock is put forward and back', () => {
    const day = { from: '08:00', to: '18:00', timezone: 'Europe/Berlin' }
    expect(next(day, '2027-03-27T20:00:00Z')).toBe('2027-03-28T06:00:00.000Z')
    expect(next(day, '2026-10-24T20:00:00Z')).toBe('2026-10-25T07:00:00.000Z')
    // 02:30 is not there on that night: what comes is within the hour, and the look then finds it in the hours
    const early = hoursBeginAt({ from: '02:30', to: '05:00', timezone: 'Europe/Berlin' }, at('2027-03-28T00:30:00Z'))!
    expect(hoursBeginAt({ from: '02:30', to: '05:00', timezone: 'Europe/Berlin' }, early)).toBeNull()
    expect(early.getTime() - at('2027-03-28T00:30:00Z').getTime()).toBeLessThanOrEqual(2 * 3_600_000)
  })
})

test('an item starts only while what is left of the day holds all it may cost', () => {
  expect(hasRoomFor(5, 25, 20)).toBe(true)
  expect(hasRoomFor(5, 25, 20.01)).toBe(false)
  expect(hasRoomFor(0.1, 0.3, 0.2)).toBe(true) // 0.3 - 0.2 is a little less than 0.1 for a computer
  expect(hasRoomFor(5, 5, 0)).toBe(true)
})

describe('the comment of a refusal', () => {
  const base = { label: 'build it', missing: [], mayStart: { roles: ['owner', 'admin', 'editor'] as const, people: [] as string[] }, askedIn: null, stays: false }
  const said = (refusal: LabelStartRefusal, over: Partial<Parameters<typeof refusalComment>[0]> = {}) => refusalComment({ ...base, mayStart: { roles: [...base.mayStart.roles], people: [] }, refusal, ...over })

  test('each says why, and what to do; none is empty', () => {
    for (const refusal of LABEL_START_REFUSALS) expect([refusal, said(refusal, { askedIn: 'jira_cloud', missing: [{ what: 'criteria', names: [] }] }).startsWith('`build it` started nothing')]).toEqual([refusal, true])
    expect(new Set(LABEL_START_REFUSALS.map((r) => said(r))).size).toBe(LABEL_START_REFUSALS.length)
    const all = missingWords(LABEL_START_MISSING.map((what) => ({ what, names: ['SHOP-1', 'SHOP-2'] })))
    expect(new Set(all).size).toBe(LABEL_START_MISSING.length)
    expect(all.join(' ')).toContain('It waits for SHOP-1 and SHOP-2.')
  })

  test('who may: the roles and the people by name; nobody', () => {
    expect(said('not_allowed', { mayStart: { roles: ['owner'], people: ['Ann Lee', 'Bo Li'] } })).toBe('`build it` started nothing: only the owners, Ann Lee or Bo Li of this project may start the agent with it. The label is off again.')
    expect(said('not_allowed', { mayStart: { roles: [], people: [] } })).toContain('only nobody') // the form refuses such an automation
  })

  test('a label that its ticket sets stays, so it says where to take it off', () => {
    const jira = said('not_linked', { askedIn: 'jira_cloud', stays: true })
    expect(jira).toContain('the account in Jira')
    expect(jira).toContain('take the label off in Jira and put it on once more')
    expect(jira).not.toContain('off again')
  })

  test('a label with the signs of Markdown stays text', () => {
    expect(said('not_a_person', { label: '`x` @all ![](http://a.test/p.png)' })).toStartWith('`` `x` @all ![](http://a.test/p.png) ``')
  })
})

describe('who put a label on, in the message of each tracker', () => {
  test('Jira: the account and the labels that are new; a Data Center has a key', () => {
    const body = (from: string | null, to: string | null, user: Record<string, unknown> = { accountId: 'a-1' }) => ({ user, changelog: { items: [{ field: 'status', fromString: 'x', toString: 'y' }, { field: 'labels', fromString: from, toString: to }] } })
    expect(labelsPutOn.jira(body('law', 'law build-it'))).toEqual({ account: 'a-1', labels: ['build-it'] })
    expect(labelsPutOn.jira(body('', 'Build-It law'))).toEqual({ account: 'a-1', labels: ['Build-It', 'law'] })
    expect(labelsPutOn.jira(body(null, 'build-it', { key: 'JIRAUSER1' }))).toEqual({ account: 'JIRAUSER1', labels: ['build-it'] })
    // taken off, the same in other letters, no account, no labels, another message
    for (const none of [body('build-it law', 'law'), body('build-it', 'BUILD-IT'), body('', 'build-it', {}), { user: { accountId: 'a-1' }, changelog: { items: [] } }, { user: { accountId: 'a-1' } }, null, 'x', []]) expect(labelsPutOn.jira(none)).toBeNull()
  })

  test('GitHub: one message for each label, only when it is put on', () => {
    const body = { action: 'labeled', label: { name: 'build it' }, sender: { id: 77, login: 'ann' } }
    expect(labelsPutOn.github_issues(body)).toEqual({ account: '77', labels: ['build it'] })
    for (const none of [{ ...body, action: 'unlabeled' }, { ...body, sender: null }, { ...body, label: {} }]) expect(labelsPutOn.github_issues(none)).toBeNull()
  })

  test('GitLab: the labels before and after', () => {
    const labels = (previous: string[], current: string[]) => ({ user: { id: 5 }, changes: { labels: { previous: previous.map((title) => ({ title })), current: current.map((title) => ({ title })) } } })
    expect(labelsPutOn.gitlab_issues(labels(['a'], ['a', 'build it']))).toEqual({ account: '5', labels: ['build it'] })
    expect(labelsPutOn.gitlab_issues(labels(['a', 'build it'], ['a']))).toBeNull()
    expect(labelsPutOn.gitlab_issues({ user: { id: 5 }, changes: { title: {} } })).toBeNull()
  })
  test('Linear: the ids of those that it had, and the names of those that it has', () => {
    const [bug, build] = [{ id: 'l1', name: 'Bug' }, { id: 'l2', name: 'build it' }]
    const message = { type: 'Issue', action: 'update', actor: { id: 'u5' }, data: { labels: [bug, build] }, updatedFrom: { labelIds: ['l1'] } }
    expect(labelsPutOn.linear(message)).toEqual({ account: 'u5', labels: ['build it'] })
    for (const none of [{ ...message, data: { labels: [bug] } }, { ...message, updatedFrom: { title: 'x' } }, { ...message, actor: null }, { ...message, type: 'Comment' }, { ...message, updatedFrom: null }, null]) expect(labelsPutOn.linear(none)).toBeNull()
  })

  test('Azure Boards: the tags of the message, when its webhook sends them, and never whose account it names', () => {
    const body = { eventType: 'workitem.updated', resource: { revisedBy: { id: 'guid-1' }, fields: { 'System.Tags': { oldValue: 'law', newValue: 'build it; law' } } } }
    expect(labelsPutOn.azure_devops(body)).toEqual({ account: null, labels: ['build it'] })
    expect(labelsPutOn.azure_devops({ ...body, resource: { ...body.resource, fields: { 'System.Tags': { newValue: 'build it' } } } })).toEqual({ account: null, labels: ['build it'] })
    expect(azureLabelsPut(body.resource)).toEqual({ account: 'guid-1', labels: ['build it'] })
    // a webhook of before sends which work item it is and no more
    expect(labelsPutOn.azure_devops({ eventType: 'workitem.updated', resource: { workItemId: 3 } })).toBeNull()
  })
})
