/**
 * JSY-2.1 (#1090): **Work items follow the tickets**. The words and rules (`../sync-model.ts`): what is sent, when there is
 * something to save, who is nobody here yet, how a webhook is doing. The form (`../SyncForm.tsx`) and the webhook
 * (`../SyncWebhook.tsx`) as a person who manages them sees them and as a reader does. Saving, turning it on and the changes
 * that arrive need a page: `e2e/specs/specs-jira-sync.e2e.ts` walks through them in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, TRACKER_WEBHOOK_PROBLEMS, TrackerSync, TrackerSyncBody, WORK_ITEM_TICKET_FIELDS, type TrackerWebhook } from '@nexgile/platform-client'
import { en, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import { FIELD_KEYS } from '../../items/model'
import { PEOPLE_STEP, SyncForm, type SyncFormProps } from '../SyncForm'
import { bodyOf, differs, draftOf, nobodyYet, sameNames, syncAsked, syncPath, syncProblem, WEBHOOK_PROBLEM_KEYS } from '../sync-model'
import { SyncWebhook, type SyncWebhookProps } from '../SyncWebhook'

const NOW = Date.parse('2026-12-23T12:00:00.000Z')
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const nothing = () => {}
const s = (key: string, values?: Record<string, unknown>) => en(`specs.trackers.sync.${key}`, values)
const [ANA, BEN] = [id(0xa1), id(0xa2)]
const MEMBERS = [{ userId: ANA, displayName: 'Ana Ito' }, { userId: BEN, displayName: 'Ben Okoro' }]

const hook = (over: Partial<TrackerWebhook> = {}): TrackerWebhook => ({ url: `https://app.example.test/api/v1/webhooks/jira/${id(7)}`, madeBy: 'person', madeAt: '2026-12-22T10:00:00.000Z', heardAt: null, problem: null, ...over })
const view = (over: Partial<TrackerSync> = {}): TrackerSync =>
  TrackerSync.parse({
    tracker: { id: id(1), projectId: PROJECT_ID, kind: 'jira_cloud', key: 'SHOP', name: 'Shop', state: 'active' },
    on: true,
    owners: { title: 'jira', purpose: 'jira', status: 'jira', assignee: 'jira', priority: 'jira', labels: 'jira', dueDate: 'jira', phase: 'none' },
    priorities: [{ name: 'High', tickets: 1200, to: 'high', decided: false }, { name: 'Dringend <b>', tickets: 1, to: null, decided: false }, { name: 'Low', tickets: 4, to: 'low', decided: true }],
    people: [{ accountId: 'acc-1', name: 'Ana Ito', tickets: 12, user: { userId: ANA, displayName: 'Ana Ito' } }, { accountId: 'acc-2', name: ' BEN okoro ', tickets: 3, user: null }, { accountId: 'acc-3', name: '山田 太郎 🧪', tickets: 1, user: null }],
    pairs: { all: 5, gone: 0, problems: 0 }, changedAt: null, webhook: null, canMakeWebhook: true, canManage: true, enabled: true, ...over,
  })
const form = (over: Partial<TrackerSync> = {}, props: Partial<SyncFormProps> = {}) => {
  const shown = view(over)
  return render(<SyncForm view={shown} draft={draftOf(shown)} members={MEMBERS} busy={false} locale="en" onChange={nothing} {...props} />)
}
const webhook = (over: Partial<TrackerSync> = {}, props: Partial<SyncWebhookProps> = {}) => render(<SyncWebhook view={view(over)} secret={null} busy={false} locale="en" now={NOW} onMake={nothing} onRemove={nothing} {...props} />)
const section = (html: string, name: string) => new RegExp(`<section[^>]*data-mapping-section="${name}"[^>]*>([\\s\\S]*?)</section>`).exec(html)?.[1] ?? ''
const row = (html: string, name: string) => new RegExp(`<li[^>]*data-mapping-row="${name}"[^>]*>([\\s\\S]*?)</li>`).exec(html)?.[1] ?? ''
const chosen = (html: string) => /<option[^>]*selected=""[^>]*>([^<]*)</.exec(html)?.[1] ?? null
const actions = (html: string) => [...html.matchAll(/data-sync-webhook-action="(\w+)"/g)].map((match) => match[1])

describe('the words and rules', () => {
  test('the page has an address of its own on the tab, which names one Jira project', () => {
    const path = syncPath('acme', 'SHOP', id(1))
    expect(path).toEndWith(`/settings/tickets?sync=${id(1)}`)
    expect([syncAsked(path.slice(path.indexOf('?'))), syncAsked('?mapping=1')]).toEqual([id(1), null])
  })

  test('only what changed is sent, and what Nexgile suggests for a priority as well, so that it stays decided', () => {
    const shown = view()
    const before = draftOf(shown)
    expect(differs(before, shown)).toBe(false)
    expect(bodyOf(before, shown)).toEqual({ priorities: [{ name: 'High', to: 'high' }] })
    const draft = { owners: { ...before.owners, labels: 'none' as const }, priorities: { ...before.priorities, 'Dringend <b>': 'urgent' as const, Low: 'medium' as const, 'not there': 'low' as const }, people: { ...before.people, 'acc-1': null, 'acc-2': BEN, 'acc-9': ANA } }
    const body = bodyOf(draft, shown)
    expect(body).toEqual({
      owners: { labels: 'none' },
      priorities: [{ name: 'High', to: 'high' }, { name: 'Dringend <b>', to: 'urgent' }, { name: 'Low', to: 'medium' }],
      people: [{ accountId: 'acc-1', userId: null }, { accountId: 'acc-2', userId: BEN }],
    })
    expect(TrackerSyncBody.parse(body)).toEqual(body)
    expect(differs(draft, shown)).toBe(true)
  })

  test.each([
    ['an owner', { owners: { ...draftOf(view()).owners, title: 'none' as const } }],
    ['a priority', { priorities: { ...draftOf(view()).priorities, High: 'urgent' as const } }],
    ['a person', { people: { ...draftOf(view()).people, 'acc-3': ANA } }],
  ])('there is something to save when %s changed', (_, change) => {
    expect(differs({ ...draftOf(view()), ...change }, view())).toBe(true)
  })

  test('who is nobody yet is counted with their tickets; a member is offered for the same name, never when two have it', () => {
    const shown = view()
    const draft = draftOf(shown)
    expect(nobodyYet(shown, draft)).toEqual({ accounts: 2, tickets: 4 })
    expect(sameNames(shown, draft, MEMBERS)).toEqual({ 'acc-2': BEN })
    expect(sameNames(shown, draft, [...MEMBERS, { userId: id(0xa3), displayName: 'Ben Okoro' }])).toEqual({})
    expect(sameNames(shown, draft, [{ userId: BEN, displayName: null }])).toEqual({})
    expect(sameNames(shown, { people: { ...draft.people, 'acc-2': ANA } }, MEMBERS)).toEqual({})
  })

  test('each refusal has a sentence; the switch, a wrong person and what Jira does not allow have their own', () => {
    const failed = (code: string, details?: unknown) => syncProblem(new PlatformApiError({ status: code === 'validation_failed' ? 400 : 409, code: code as never, message: 'no', details } as never))
    expect(failed('conflict', { reason: 'not_allowed' }).key).toBe('specs.trackers.sync.errors.notAllowed')
    expect(failed('conflict', { reason: 'by_hand_only' }).key).toBe('specs.trackers.sync.errors.byHandOnly')
    expect(failed('feature_disabled').key).toBe('specs.trackers.sync.off')
    expect(failed('validation_failed', [{ path: 'people', message: 'x' }]).key).toBe('specs.trackers.sync.errors.person')
    for (const error of [failed('conflict', { reason: 'disconnected' }), failed('internal_error'), new Error('no network')]) expect(en(syncProblem(error).key, syncProblem(error).values)).not.toStartWith('specs.')
  })
})

describe('the form', () => {
  test('one row for each field with who sets it; every choice has a name of its own; names from Jira are text', () => {
    const html = form()
    const owners = section(html, 'owners')
    for (const field of WORK_ITEM_TICKET_FIELDS) {
      expect([field, chosen(row(owners, field))]).toEqual([field, s(field === 'phase' ? 'owner.none' : 'owner.jira')])
      expect(row(owners, field)).toContain(`aria-label="${s('ownerOf', { field: en(FIELD_KEYS[field] as string) })}"`)
    }
    const labels = [...html.matchAll(/<select[^>]*aria-label="([^"]*)"/g)].map((match) => match[1])
    expect(labels).toHaveLength(WORK_ITEM_TICKET_FIELDS.length + 3 + 3)
    expect(new Set(labels).size).toBe(labels.length)
    expect(html).not.toContain('Dringend <b>')
  })

  test('a priority shows what it means: decided, suggested, or that nobody said it', () => {
    const rows = [...section(form(), 'priorities').matchAll(/<li[\s\S]*?<\/li>/g)].map(([li]) => [chosen(li), textOf(li).includes(s('suggested')), textOf(li).includes(s('priorityUnknown'))])
    expect(rows).toEqual([['High', true, false], [s('choose'), false, true], ['Low', false, false]])
    expect(textOf(form())).toContain('1,200 tickets')
  })

  test('people: who they are here, how many are nobody, and an offer for the same names; a former member stays readable', () => {
    const html = form()
    const people = section(html, 'people')
    expect(html).toContain('data-sync-nobody="2"')
    expect(html).toContain('data-sync-same-names="1"')
    expect([chosen(row(people, 'acc-1')), chosen(row(people, 'acc-2'))]).toEqual(['Ana Ito', s('nobodyYet')])
    const former = form({ people: [{ accountId: 'acc-1', name: 'Ana Ito', tickets: 12, user: { userId: id(0xff), displayName: null } }] })
    expect(chosen(row(former, 'acc-1'))).toBe(en('specs.workItems.formerMember'))
    expect(former).not.toContain('data-sync-nobody')
    expect(textOf(form({ people: [] }))).toContain(s('peopleNone'))
  })

  test('hundreds of people come in steps', () => {
    const many = Array.from({ length: PEOPLE_STEP + 2 }, (_, i) => ({ accountId: `a-${i}`, name: `Person ${i}`, tickets: 1, user: null }))
    const html = form({ people: many })
    expect([...section(html, 'people').matchAll(/data-mapping-row=/g)]).toHaveLength(PEOPLE_STEP)
    expect(html).toContain('data-sync-people-more')
    expect(form({ people: many.slice(0, PEOPLE_STEP) })).not.toContain('data-sync-people-more')
  })

  test('priorities and people are asked for only when Jira sets the field', () => {
    const html = form({ owners: { ...view().owners, priority: 'none', assignee: 'none' } })
    expect([section(html, 'priorities'), section(html, 'people')]).toEqual(['', ''])
  })

  test.each([['who may not change it', { canManage: false }], ['everybody while the switch is off', { enabled: false }], ['everybody without a connection', { tracker: { ...view().tracker, state: 'disconnected' as const } }]])('%s reads the same rows without a control', (_, over) => {
    const html = form(over)
    expect(html).not.toMatch(/<select|<button/)
    expect(textOf(row(html, 'title'))).toContain(s('owner.jira'))
    expect(textOf(row(html, 'acc-2'))).toContain(s('nobodyYet'))
  })
})

describe('the webhook', () => {
  test('without one it says that nothing is lost; Cloud offers to make it, Data Center only by hand', () => {
    expect(webhook()).toContain('data-sync-webhook="none"')
    expect(textOf(webhook())).toContain(s('webhook.none'))
    expect(actions(webhook())).toEqual(['nexgile', 'person'])
    expect(actions(webhook({ canMakeWebhook: false }))).toEqual(['person'])
  })

  test('the address, the secret, the filter and the events stand there once, and never without the secret', () => {
    const html = webhook({ webhook: hook() }, { secret: 'made-up-secret' })
    expect([...html.matchAll(/data-sync-told="(\w+)"/g)].map((match) => match[1])).toEqual(['url', 'secret', 'jql', 'events'])
    expect(textOf(html)).toContain('made-up-secret')
    expect(textOf(html)).toContain('project = "SHOP"')
    expect(actions(html)).toEqual(['nexgile', 'person', 'remove'])
    expect(webhook({ webhook: hook() })).not.toContain('data-sync-told')
  })

  test('how it is doing: heard, silent, and each problem with its own sentence', () => {
    expect(webhook({ webhook: hook() })).toContain('data-sync-webhook="silent"')
    expect(webhook({ webhook: hook({ heardAt: '2026-12-23T11:58:00.000Z' }) })).toContain('data-sync-webhook="heard"')
    const said = TRACKER_WEBHOOK_PROBLEMS.map((problem) => {
      const html = webhook({ webhook: hook({ problem, heardAt: '2026-12-23T11:58:00.000Z' }) })
      expect(html).toContain(`data-sync-webhook="${problem}"`)
      expect(textOf(html)).toContain(en(WEBHOOK_PROBLEM_KEYS[problem]))
      return en(WEBHOOK_PROBLEM_KEYS[problem])
    })
    expect(new Set(said).size).toBe(TRACKER_WEBHOOK_PROBLEMS.length)
  })

  test('a reader sees how it is doing, and no address, secret or button', () => {
    const html = webhook({ canManage: false, webhook: hook({ url: null, heardAt: '2026-12-23T11:58:00.000Z' }) })
    expect(html).toContain('data-sync-webhook="heard"')
    expect(html).not.toMatch(/<button|data-sync-told/)
  })
})
