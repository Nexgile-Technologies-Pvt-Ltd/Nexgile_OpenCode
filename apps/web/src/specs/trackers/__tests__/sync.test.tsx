/**
 * JSY-2.1 (#1090), JSY-2.2 (#1091) and JSY-4 (#1093): **Work items and tickets in step**. The words and rules (`../sync-model.ts`): what is
 * sent, when there is something to save, who is nobody here yet, how a webhook is doing. The form (`../SyncForm.tsx`), what
 * goes to Jira (`../SyncSending.tsx`) and the webhook (`../SyncWebhook.tsx`) as a person who manages them sees them and as a
 * reader does. Saving, turning it on, the question for the token and the changes that arrive need a page:
 * `e2e/specs/specs-jira-sync.e2e.ts` walks through them in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_PROBLEMS, PlatformApiError, TRACKER_WEBHOOK_PROBLEMS, TrackerSync, TrackerSyncBody, WORK_ITEM_STATUSES, WORK_ITEM_TICKET_FIELDS, type TrackerWebhook } from '@nexgile/platform-client'
import { en, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import { FIELD_KEYS } from '../../items/model'
import { PEOPLE_STEP, SyncForm, SyncOwners, type SyncFormProps } from '../SyncForm'
import { asksForSecret, bodyOf, differs, draftOf, isSigningSecret, labelsProblem, nobodyYet, sameNames, savedKey, sendingProblem, syncAsked, syncPath, syncProblem, USUAL_OWNERS, WEBHOOK_PROBLEM_KEYS } from '../sync-model'
import { changeWords, ROWS, SyncSending, type SyncSendingProps } from '../SyncSending'
import { SyncWebhook, type SyncWebhookProps } from '../SyncWebhook'

const NOW = Date.parse('2026-12-23T12:00:00.000Z')
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const nothing = () => {}
const s = (key: string, values?: Record<string, unknown>) => en(`specs.trackers.sync.${key}`, { tracker: 'Jira', ...values })
const [ANA, BEN] = [id(0xa1), id(0xa2)]
const MEMBERS = [{ userId: ANA, displayName: 'Ana Ito' }, { userId: BEN, displayName: 'Ben Okoro' }]

const hook = (over: Partial<TrackerWebhook> = {}): TrackerWebhook => ({ url: `https://app.example.test/api/v1/webhooks/jira/${id(7)}`, madeBy: 'person', madeAt: '2026-12-22T10:00:00.000Z', heardAt: null, problem: null, ...over })
const there = (status: string) => (status === 'backlog' || status === 'ready' ? { id: '1', name: 'To Do' } : status === 'canceled' ? null : { id: '2', name: 'In Progress' })
const SENDING: TrackerSync['sending'] = { on: false, sentAt: null, waiting: 0, waitsUntil: null, problem: null, writer: null, statuses: WORK_ITEM_STATUSES.map((from) => ({ from, to: there(from), decided: false })), enabled: true }
const view = (over: Partial<TrackerSync> = {}): TrackerSync =>
  TrackerSync.parse({
    tracker: { id: id(1), projectId: PROJECT_ID, kind: 'jira_cloud', key: 'SHOP', name: 'Shop', state: 'active' },
    on: true,
    owners: { title: 'jira', purpose: 'jira', status: 'jira', assignee: 'jira', priority: 'jira', labels: 'jira', dueDate: 'jira', phase: 'none' },
    priorities: [{ name: 'High', tickets: 1200, to: 'high', decided: false }, { name: 'Dringend <b>', tickets: 1, to: null, decided: false }, { name: 'Low', tickets: 4, to: 'low', decided: true }],
    people: [{ accountId: 'acc-1', name: 'Ana Ito', tickets: 12, user: { userId: ANA, displayName: 'Ana Ito' } }, { accountId: 'acc-2', name: ' BEN okoro ', tickets: 3, user: null }, { accountId: 'acc-3', name: '山田 太郎 🧪', tickets: 1, user: null }],
    pairs: { all: 5, gone: 0, problems: 0 }, changedAt: null, webhook: null,
    sending: SENDING, newTickets: { on: false, types: [], labels: [], since: null }, statuses: [{ id: '1', name: 'To Do' }, { id: '2', name: 'In Progress' }, { id: '3', name: 'Done <i>' }],
    types: [{ id: '10', name: 'Epic', level: 'epic' }, { id: '11', name: 'Story', level: 'item' }, { id: '12', name: 'Bug <b>', level: 'item' }, { id: '13', name: 'Sub-task', level: 'part' }],
    canMakeWebhook: true, canManage: true, enabled: true, ...over,
  })
const AZURE = { ...view().tracker, kind: 'azure_devops' as const }
const GITHUB = { ...view().tracker, kind: 'github_issues' as const, key: 'shop' }
const GITLAB = { ...view().tracker, kind: 'gitlab_issues' as const, key: 'contoso/shop' }
const LINEAR = { ...view().tracker, kind: 'linear' as const, key: 'ENG' }
const form = (over: Partial<TrackerSync> = {}, props: Partial<SyncFormProps> = {}) => {
  const shown = view(over)
  const all: SyncFormProps = { view: shown, draft: draftOf(shown), members: MEMBERS, busy: false, locale: 'en', onChange: nothing, ...props }
  return render(<><SyncOwners {...all} /><SyncForm {...all} /></>)
}
const webhook = (over: Partial<TrackerSync> = {}, props: Partial<SyncWebhookProps> = {}) => render(<SyncWebhook view={view(over)} secret={null} busy={false} locale="en" now={NOW} onMake={nothing} onSecret={nothing} onRemove={nothing} {...props} />)
const section = (html: string, name: string) => new RegExp(`<section[^>]*data-mapping-section="${name}"[^>]*>([\\s\\S]*?)</section>`).exec(html)?.[1] ?? ''
const row = (html: string, name: string) => new RegExp(`<li[^>]*data-mapping-row="${name}"[^>]*>([\\s\\S]*?)</li>`).exec(html)?.[1] ?? ''
const chosen = (html: string) => /<option[^>]*selected=""[^>]*>([^<]*)</.exec(html)?.[1] ?? null
/** The side that decides about a field: the word beside the radio button that is chosen. */
const side = (html: string) => /<input[^>]*checked=""[^>]*\/>\s*<span[^>]*>([^<]*)</.exec(html)?.[1] ?? null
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
    const draft = { ...before, owners: { ...before.owners, labels: 'none' as const }, priorities: { ...before.priorities, 'Dringend <b>': 'urgent' as const, Low: 'medium' as const, 'not there': 'low' as const }, people: { ...before.people, 'acc-1': null, 'acc-2': BEN, 'acc-9': ANA } }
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
    ['a status there', { statuses: { ...draftOf(view()).statuses, blocked: '2' } }],
    ['the rule for new tickets', { newTickets: { ...draftOf(view()).newTickets, on: true } }],
    ['a person', { people: { ...draftOf(view()).people, 'acc-3': ANA } }],
  ])('there is something to save when %s changed', (_, change) => {
    expect(differs({ ...draftOf(view()), ...change }, view())).toBe(true)
  })

  test('statuses and the rule for new tickets: what a person chose is sent, what Nexgile proposes is not', () => {
    const shown = view({ sending: { ...SENDING, statuses: SENDING.statuses.map((x) => (x.from === 'done' ? { from: 'done', to: { id: '3', name: 'Done <i>' }, decided: true } : x)) }, newTickets: { on: true, types: ['11'], labels: ['shop', 'law'], since: '2026-12-20T00:00:00.000Z' } })
    const before = draftOf(shown)
    expect([before.statuses.done, before.statuses.ready, before.newTickets]).toEqual(['3', null, { on: true, types: ['11'], labels: 'shop, law' }])
    // the same written in another way is no change
    expect(differs({ ...before, newTickets: { ...before.newTickets, labels: ' shop,law, SHOP\n' } }, shown)).toBe(true)
    expect(differs({ ...before, newTickets: { ...before.newTickets, labels: 'shop ,law,' } }, shown)).toBe(false)
    const body = bodyOf({ ...before, priorities: {}, statuses: { ...before.statuses, done: null, blocked: '2' }, newTickets: { on: true, types: ['11', '12'], labels: 'needs care, Shop\nshop' } }, shown)
    expect(body).toEqual({ statuses: [{ from: 'blocked', to: '2' }, { from: 'done', to: null }], newTickets: { on: true, types: ['11', '12'], labels: ['needs care', 'shop'] } })
    expect(TrackerSyncBody.parse(body)).toEqual(body)
    expect(labelsProblem(Array.from({ length: 20 }, (_, i) => `l${i}`).join())).toBeNull()
    expect(labelsProblem(Array.from({ length: 21 }, (_, i) => `l${i}`).join())?.key).toBe('specs.trackers.sync.new.labelsTooMany')
    expect(labelsProblem('x'.repeat(256))?.key).toBe('specs.trackers.sync.new.labelLong')
  })

  test('who is nobody yet is counted with their tickets; a member is offered for the same name, never when two have it', () => {
    const shown = view()
    const draft = draftOf(shown)
    expect(nobodyYet(shown, draft)).toEqual({ accounts: 2, tickets: 4 })
    expect(sameNames(shown, draft, MEMBERS)).toEqual({ 'acc-2': BEN })
    expect(sameNames(shown, draft, [...MEMBERS, { userId: id(0xa3), displayName: 'Ben Okoro' }])).toEqual({})
    expect(sameNames(shown, draft, [{ userId: BEN, displayName: null }])).toEqual({})
    expect(sameNames(shown, { people: { ...draft.people, 'acc-2': ANA } }, MEMBERS)).toEqual({})
    // an apostrophe as Word writes it, and one as the keyboard does
    const fay = { people: [{ accountId: 'acc-2', name: 'Fay  O’Neill', tickets: 1, user: null }] }
    expect(sameNames(fay, draft, [{ userId: BEN, displayName: "Fay O'Neill" }])).toEqual({ 'acc-2': BEN })
  })

  // Found in #1123: two colleagues have one name in Jira, and the rows were the same
  test('two accounts with one name: each says one of its tickets, and no member is offered for them', () => {
    const people = [
      { accountId: 'acc-1', name: 'Ben Okoro', tickets: 2, ticket: 'SHOP-7', user: null },
      { accountId: 'acc-2', name: 'ben  Okoro', tickets: 1, ticket: 'SHOP-9', user: null },
      { accountId: 'acc-3', name: 'Ana Ito', tickets: 1, ticket: 'SHOP-3', user: null },
    ]
    const shown = view({ people })
    expect(sameNames(shown, draftOf(shown), MEMBERS)).toEqual({ 'acc-3': ANA })
    const html = section(form({ people }), 'people')
    expect(textOf(row(html, 'acc-1'))).toContain(', such as SHOP-7')
    expect(textOf(row(html, 'acc-2'))).toContain(', such as SHOP-9')
    expect(textOf(row(html, 'acc-3'))).not.toContain('such as')
  })

  test('each refusal has a sentence; the switch, a wrong person and what Jira does not allow have their own', () => {
    const failed = (code: string, details?: unknown) => syncProblem(new PlatformApiError({ status: code === 'validation_failed' ? 400 : 409, code: code as never, message: 'no', details } as never))
    expect(failed('conflict', { reason: 'not_allowed' }).key).toBe('specs.trackers.sync.errors.notAllowed')
    expect(failed('conflict', { reason: 'by_hand_only' }).key).toBe('specs.trackers.sync.errors.byHandOnly')
    expect(failed('feature_disabled').key).toBe('specs.trackers.sync.off')
    expect(failed('validation_failed', [{ path: 'people', message: 'x' }]).key).toBe('specs.trackers.sync.errors.person')
    expect(failed('conflict', { reason: 'sync_off' }).key).toBe('specs.trackers.sync.sending.errors.syncOff')
    expect(failed('validation_failed', [{ path: 'credential', message: 'x', reason: 'token_needed' }]).key).toBe('specs.trackers.sync.sending.errors.tokenNeeded')
    for (const error of [failed('conflict', { reason: 'disconnected' }), failed('internal_error'), new Error('no network')]) expect(en(syncProblem(error).key, syncProblem(error).values)).not.toStartWith('specs.')
  })
})

describe('the form', () => {
  test('one row for each field with who sets it; every choice has a name of its own; names from Jira are text', () => {
    const html = form()
    const owners = section(html, 'owners')
    for (const field of WORK_ITEM_TICKET_FIELDS) {
      expect([field, side(row(owners, field))]).toEqual([field, s(field === 'phase' ? 'owner.none' : 'owner.jira')])
      expect(row(owners, field)).toContain(`role="radiogroup" aria-label="${s('ownerOf', { field: en(FIELD_KEYS[field] as string) })}"`)
      expect([field, [...row(owners, field).matchAll(/type="radio"[^>]*value="(\w+)"/g)].map((m) => m[1])]).toEqual([field, field === 'phase' ? ['jira', 'none'] : ['nexgile', 'jira', 'none']])
    }
    const labels = [...html.matchAll(/<select[^>]*aria-label="([^"]*)"/g)].map((match) => match[1])
    expect(labels).toHaveLength(3 + 3)
    expect(new Set(labels).size).toBe(labels.length)
    expect(html).not.toContain('Dringend <b>')
  })

  test('the usual choice is offered while nothing is on, until it is chosen', () => {
    expect(form({ on: false })).toContain('data-sync-usual-use')
    for (const over of [{ on: false, owners: USUAL_OWNERS }, { on: true }, { on: false, canManage: false }]) expect(form(over)).not.toContain('data-sync-usual')
    expect(TrackerSyncBody.parse({ owners: USUAL_OWNERS })).toEqual({ owners: USUAL_OWNERS })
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

  test('priorities and people are asked for when one side sets the field for the other, statuses when it is this side', () => {
    const none = form({ owners: { ...view().owners, priority: 'none', assignee: 'none' } })
    expect(['priorities', 'people', 'statuses'].map((name) => section(none, name))).toEqual(['', '', ''])
    const here = form({ owners: { ...view().owners, priority: 'nexgile', assignee: 'nexgile', status: 'nexgile' } })
    for (const name of ['priorities', 'people', 'statuses']) expect(section(here, name)).not.toBe('')
  })

  test('what a field that is sent needs to know stands beside it', () => {
    const html = form({ owners: { ...view().owners, title: 'nexgile', labels: 'nexgile', priority: 'nexgile' } })
    for (const [field, hint] of [['title', 'titleSent'], ['labels', 'labelsSent'], ['priority', 'prioritySent']] as const) expect(textOf(row(html, field))).toContain(s(`hint.${hint}`))
  })

  test('statuses: what Nexgile proposes by name, what a person chose, and that there is none', () => {
    const html = section(form({ owners: { ...view().owners, status: 'nexgile' }, sending: { ...SENDING, statuses: SENDING.statuses.map((x) => (x.from === 'done' ? { from: 'done', to: { id: '3', name: 'Done <i>' }, decided: true } : x)) } }), 'statuses')
    expect([chosen(row(html, 'ready')), chosen(row(html, 'done')), chosen(row(html, 'canceled'))]).toEqual([s('statusProposed', { name: 'To Do' }), 'Done &lt;i&gt;', s('statusByNexgile')])
    expect(textOf(row(html, 'canceled'))).toContain(s('statusNone'))
    expect(html).not.toContain('Done <i>')
  })

  test('new tickets: types and labels only once it is on; epics and sub-tasks are no choice; a reader gets sentences', () => {
    expect(form()).not.toContain('data-sync-new-type')
    const on = { newTickets: { on: true, types: ['12'], labels: ['shop'], since: '2026-12-20T00:00:00.000Z' } }
    const html = section(form(on), 'new')
    expect([...html.matchAll(/data-sync-new-type="([^"]*)"/g)].map((m) => m[1])).toEqual(['Story', 'Bug &lt;b&gt;'])
    expect(html).toContain('value="shop"')
    const shown = view(on)
    expect(form(on, { draft: { ...draftOf(shown), newTickets: { on: true, types: [], labels: 'x'.repeat(300) } } })).toContain('aria-invalid="true"')
    const read = section(form({ ...on, canManage: false }), 'new')
    expect(read).not.toContain('<input')
    for (const words of [s('new.isOn'), s('new.onlyTypes', { types: 'Bug <b>' }), s('new.onlyLabels', { labels: 'shop' })]) expect(textOf(read)).toContain(words)
    expect(textOf(form({ canManage: false }))).toContain(s('new.isOff'))
  })

  test.each([['who may not change it', { canManage: false }], ['everybody while the switch is off', { enabled: false }], ['everybody without a connection', { tracker: { ...view().tracker, state: 'disconnected' as const } }]])('%s reads the same rows without a control', (_, over) => {
    const html = form(over)
    expect(html).not.toMatch(/<select|<button|<input/)
    expect(textOf(row(html, 'title'))).toContain(s('owner.jira'))
    expect(textOf(row(html, 'acc-2'))).toContain(s('nobodyYet'))
  })
})

describe('what is sent to Jira', () => {
  const sending = (over: Partial<TrackerSync['sending']> = {}, more: Partial<TrackerSync> = {}, props: Partial<SyncSendingProps> = {}) => {
    const shown = view({ ...more, sending: { ...SENDING, ...over } })
    return render(<SyncSending orgId={id(9)} orgSlug="acme" projectKey="NEX" view={shown} owners={shown.owners} client={{ call: () => new Promise(() => {}) } as never} busy={false} locale="en" now={NOW} readAt={NOW} onAskStart={nothing} onAskFollow={nothing} onUnfollow={nothing} onStop={nothing} onRetry={nothing} {...props} />)
  }
  const buttons = (html: string) => [...html.matchAll(/data-sync-(?:sending-action|turn)="(\w+)"/g)].map((m) => m[1])
  const WRITER = { setAt: '2026-12-23T10:00:00.000Z', setBy: 'Ana <Ito>', expiresAt: '2027-03-01T00:00:00.000Z' }

  test('JSY-4: a project of Azure DevOps is told in its name', () => {
    for (const over of [{}, { on: true, writer: WRITER }, { on: true, writer: WRITER, problem: 'rights_missing' as const }, { enabled: false }]) {
      const text = textOf(sending(over, { tracker: AZURE }))
      expect(text).not.toMatch(/Jira|\{\{/)
      expect(text).toContain('Azure DevOps')
    }
  })

  test('before Start it is a test, and says which fields go; afterwards there is Stop', () => {
    const test = sending({}, { owners: { ...view().owners, status: 'nexgile', title: 'nexgile' } })
    expect(test).toContain('data-sync-sending="test"')
    expect(textOf(test)).toContain(en('specs.workItems.ticket.sends', { fields: `${en(FIELD_KEYS.status as string)} and ${en(FIELD_KEYS.title as string)}` }))
    expect(buttons(test)).toEqual(['start', 'off'])
    expect(textOf(sending())).toContain(s('sending.noField'))
    const on = sending({ on: true, waiting: 1200, writer: WRITER, sentAt: '2026-12-23T11:00:00.000Z' })
    expect(on).toContain('data-sync-sending="on"')
    expect(buttons(on)).toEqual(['stop', 'off', 'forget'])
    expect(textOf(on)).toContain(s('sending.waiting', { count: 1200, number: '1,200' }))
    expect(textOf(on)).toContain('Ana <Ito>')
    expect(on).not.toContain('Ana <Ito>')
    // a token that is kept, while nothing is sent
    expect(buttons(sending({ writer: WRITER }))).toEqual(['start', 'off', 'forget'])
  })

  test('before anything is on there is one Start, and the way to follow the tickets alone; what is chosen counts, saved or not', () => {
    const off = sending({}, { on: false }, { owners: { ...view().owners, title: 'nexgile' } })
    expect(off).toContain('data-sync-sending="test"')
    expect(buttons(off)).toEqual(['start', 'on'])
    expect(textOf(off)).toContain(s('offHelp'))
    expect(textOf(off)).toContain(en('specs.workItems.ticket.sends', { fields: en(FIELD_KEYS.title as string) }))
    expect(off).not.toContain('data-sync-pairs')
    // what cannot be saved cannot start
    expect(sending({}, { on: false }, { blocked: true }).match(/ disabled=""/g)).toHaveLength(2)
    // where sending is turned off for everybody, the tickets can still be followed
    expect(buttons(sending({ enabled: false }, { on: false }))).toEqual(['on'])
    // the choice counts for the test alone: what is sent already follows what is saved
    expect(textOf(sending({ on: true, writer: WRITER }, {}, { owners: { ...view().owners, title: 'nexgile' } }))).toContain(s('sending.noField'))
  })

  test('nothing to do for a reader and without a connection; Stop also while the switch is off', () => {
    expect(buttons(sending({}, { on: false, enabled: false }))).toEqual([])
    // a sign-in that may write is kept while the two are not kept in step: whose it is stands there, and it can be deleted
    const kept = sending({ writer: WRITER }, { on: false })
    expect(buttons(kept)).toEqual(['start', 'on', 'forget'])
    expect(textOf(kept)).toContain('Ana <Ito>')
    expect(buttons(sending({ writer: WRITER }, { on: false, canManage: false }))).toEqual([])
    expect(buttons(sending({ on: true, writer: WRITER }, { canManage: false }))).toEqual([])
    expect(buttons(sending({}, { tracker: { ...view().tracker, state: 'disconnected' } }))).toEqual(['off'])
    const off = sending({ on: true, writer: WRITER, enabled: false })
    expect(buttons(off)).toEqual(['stop', 'off', 'forget'])
    expect(textOf(off)).toContain(s('sending.off'))
    expect(buttons(sending({ enabled: false }))).toEqual(['off'])
  })

  test('why nothing gets through: what waits by itself, and what needs a new token', () => {
    const soon = '2026-12-23T12:10:00.000Z'
    for (const problem of KNOWLEDGE_CONNECTION_PROBLEMS) {
      const found = sendingProblem({ problem, waitsUntil: soon })!
      expect([problem, en(found.key, { when: 'x' })]).not.toEqual([problem, found.key])
      expect([problem, found.waits]).toEqual([problem, ['too_many_requests', 'unreachable', 'relay_away'].includes(problem)])
    }
    expect(sendingProblem({ problem: null, waitsUntil: soon })).toBeNull()
    expect(buttons(sending({ on: true, writer: WRITER, problem: 'credential_refused', waitsUntil: soon }))).toEqual(['stop', 'token', 'off', 'forget'])
    expect(buttons(sending({ on: true, writer: WRITER, problem: 'unreachable', waitsUntil: soon }))).toEqual(['stop', 'off', 'forget'])
  })

  test('through a relay there is no token here: the relay signs in, what is wrong is told in its words, and it can be tried again', () => {
    const relayed = { ...WRITER, relay: true as const }
    const soon = '2026-12-23T12:10:00.000Z'
    const on = sending({ on: true, writer: relayed })
    expect(textOf(on)).toContain(s('sending.writerRelay'))
    expect(buttons(on)).toEqual(['stop', 'off'])
    expect(buttons(sending({ writer: relayed }))).toEqual(['start', 'off'])
    const away = sending({ on: true, writer: relayed, problem: 'relay_away', waitsUntil: soon })
    expect(textOf(away)).toContain('The relay in your network does not answer. Nexgile tries again by itself')
    expect(buttons(away)).toEqual(['stop', 'off'])
    const refused = sending({ on: true, writer: relayed, problem: 'relay_credential_refused' })
    expect(textOf(refused)).toContain('relay')
    expect(textOf(refused)).not.toContain(s('sending.newToken'))
    expect(buttons(refused)).toEqual(['stop', 'again', 'off'])
  })

  test('a change in a sentence: values as a person reads them, a description without its text', () => {
    const say = (field: (typeof WORK_ITEM_TICKET_FIELDS)[number], from: string | null, to: string | null) => changeWords({ field, from, to }, 'en', en as never)
    expect(say('status', 'To Do', 'Done')).toBe('Status: “To Do” becomes “Done”')
    expect(say('priority', 'P7', 'urgent')).toBe('Priority: “P7” becomes “Urgent”')
    expect(say('dueDate', null, '2027-01-31')).toBe('Due date: “empty” becomes “Jan 31, 2027”')
    expect(say('purpose', 'long', 'longer')).toBe(s('sending.changeText', { field: en(FIELD_KEYS.purpose as string) }))
    expect(ROWS).toBe(10)
  })

})

describe('JSY-4: a project of Azure DevOps', () => {
  test('the form and the sending name Azure DevOps, and what happens to a label there', () => {
    const owners = { ...view().owners, labels: 'nexgile' as const, title: 'nexgile' as const, status: 'nexgile' as const }
    for (const over of [{}, { owners }, { canManage: false, owners }]) {
      const text = textOf(form({ ...over, tracker: AZURE }))
      expect(text).toContain('When somebody changes in Azure DevOps what Specs sets')
      expect(text).not.toMatch(/Jira|\{\{/)
    }
    expect(textOf(row(form({ owners, tracker: AZURE }), 'labels'))).toContain('have no comma and no semicolon')
    expect(textOf(row(form({ owners }), 'labels'))).toContain('they become dashes there')
  })

  test('why it may not make its service hooks: the permissions of Azure DevOps', () => {
    const failed = new PlatformApiError({ status: 409, code: 'conflict', message: 'no', details: { reason: 'not_allowed' } } as never)
    expect(en(syncProblem(failed, 'azure_devops').key)).toContain('View subscriptions and Edit subscriptions')
    expect(en(syncProblem(failed, 'jira_cloud').key)).toContain('manage:jira-configuration')
  })
})

test('saving while it is off does not say that the work items follow', () => {
  expect(savedKey({ on: true })).toBe('specs.trackers.sync.saved')
  expect(savedKey({ on: false })).toBe('specs.trackers.sync.savedOff')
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
    expect([...html.matchAll(/data-told="(\w+)"/g)].map((match) => match[1])).toEqual(['url', 'secret', 'jql', 'events', 'comments'])
    expect(textOf(html)).toContain('made-up-secret')
    expect(textOf(html)).toContain('project = "SHOP"')
    expect(actions(html)).toEqual(['nexgile', 'person', 'remove'])
    expect(webhook({ webhook: hook() })).not.toContain('data-told')
  })

  test('JSY-4: Azure DevOps: the header with the secret and the five events with the names of its form, and no filter', () => {
    const html = webhook({ tracker: AZURE, webhook: hook() }, { secret: 'made-up-secret' })
    expect([...html.matchAll(/data-told="(\w+)"/g)].map((match) => match[1])).toEqual(['url', 'secret', 'events', 'details'])
    for (const part of ['X-Nexgile-Secret:made-up-secret', 'Work item created, Work item updated, Work item deleted, Work item restored, Work item commented on', 'Minimal, None and None', 'Project settings, Service hooks']) expect(textOf(html)).toContain(part)
    for (const over of [{}, { webhook: hook() }, ...TRACKER_WEBHOOK_PROBLEMS.map((problem) => ({ webhook: hook({ problem }) }))]) expect(textOf(webhook({ ...over, tracker: AZURE }))).not.toMatch(/Jira|JQL|\{\{/)
    expect(textOf(webhook({ tracker: AZURE }))).toContain('Make it in Azure DevOps')
  })

  test('GitHub and GitLab: made by hand alone, with the names of their forms', () => {
    for (const [of, told, parts] of [[GITHUB, ['url', 'type', 'secret', 'events'], ['Payload URL', 'application/json', 'Issues, Issue comments, Sub issues', 'Settings, Webhooks, Add webhook']], [GITLAB, ['url', 'secret', 'events'], ['Secret token', 'Work item events, Confidential work items events, Comments, Confidential comments', 'Settings, Webhooks, Add new webhook']]] as const) {
      expect(actions(webhook({ tracker: of, canMakeWebhook: false }))).toEqual(['person'])
      const html = webhook({ tracker: of, canMakeWebhook: false, webhook: hook({ madeBy: 'person' }) }, { secret: 'made-up-secret' })
      expect([...html.matchAll(/data-told="(\w+)"/g)].map((match) => match[1]!)).toEqual([...told])
      for (const part of [...parts, 'made-up-secret']) expect(textOf(html)).toContain(part)
      for (const over of [{}, { webhook: hook() }, ...TRACKER_WEBHOOK_PROBLEMS.map((problem) => ({ webhook: hook({ problem }) }))]) expect(textOf(webhook({ ...over, tracker: of }))).not.toMatch(/Jira|JQL|Azure|\{\{/)
    }
  })

  test('DOR-8: Linear makes the secret itself: the page tells the address, the team and the events, and asks for the secret until it has the right one', () => {
    const waits = { tracker: LINEAR, webhook: hook({ madeBy: 'person', problem: 'secret_needed' }) } as const
    const html = webhook(waits)
    expect([...html.matchAll(/data-told="(\w+)"/g)].map((match) => match[1])).toEqual(['url', 'team', 'events'])
    for (const part of ['Settings, Administration, API, New webhook', 'Issues, Comments', 'ENG', 'Signing secret', 'Until it is entered here, Nexgile takes no message.', 'by hand, with the address from']) expect(textOf(html)).toContain(part)
    // the secret goes only one way: none is told
    expect(textOf(html)).not.toContain('The secret is shown only now')
    expect(html).toMatch(/<input[^>]*type="password"[^>]*autoComplete="new-password"/)
    expect(actions(html)).toEqual(['secret', 'nexgile', 'person', 'remove'])
    expect(textOf(html)).toContain('New address')
    // another one than the webhook's is asked for again; one that works, one that Nexgile made and one of another tracker are not
    expect(asksForSecret(view({ ...waits, webhook: hook({ madeBy: 'person', problem: 'signature_wrong' }) }))).toBe(true)
    for (const over of [{ ...waits, webhook: hook({ madeBy: 'person', heardAt: '2026-12-23T11:58:00.000Z' }) }, { ...waits, webhook: hook({ madeBy: 'nexgile', problem: 'signature_wrong' as const }) }, { ...waits, webhook: null }, { webhook: hook({ madeBy: 'person', problem: 'signature_wrong' as const }) }]) {
      expect(asksForSecret(view(over))).toBe(false)
      expect(webhook(over)).not.toContain('type="password"')
    }
    // nobody but who may use it
    for (const over of [{ ...waits, canManage: false, webhook: hook({ madeBy: 'person', problem: 'secret_needed', url: null }) }, { ...waits, enabled: false }]) expect(webhook(over)).not.toMatch(/type="password"|data-told/)
    for (const [text, fine] of [['lin_wh_made_up_secret_1', true], [' lin_wh_made_up_secret_1\n', true], ['too-short', false], ['two words in a secret', false], ['', false], ['x'.repeat(257), false]] as const) expect([text, isSigningSecret(text)]).toEqual([text, fine])
    // an app may make none: then there is the way by hand alone
    expect(actions(webhook({ tracker: LINEAR, canMakeWebhook: false }))).toEqual(['person'])
    for (const over of [{}, { webhook: hook() }, ...TRACKER_WEBHOOK_PROBLEMS.map((problem) => ({ webhook: hook({ problem }) }))]) expect(textOf(webhook({ ...over, tracker: LINEAR }))).not.toMatch(/Jira|JQL|Azure|GitHub|\{\{/)
    expect(en(syncProblem({ code: 'conflict', details: { reason: 'not_allowed' } }, 'linear').key)).toStartWith('Linear lets only an admin make webhooks.')
  })

  test('DOR-8: Linear has a priority for none, so nothing says that it is not sent', () => {
    const owners = { ...view().owners, priority: 'nexgile' as const, labels: 'nexgile' as const }
    expect(textOf(row(form({ owners }), 'priority'))).toContain(s('hint.prioritySent'))
    const linear = form({ owners, tracker: LINEAR })
    expect(textOf(row(linear, 'priority'))).not.toContain('None is not sent')
    expect(textOf(row(linear, 'labels'))).toContain('A label that is not in Linear yet is made in the team')
  })

  test('the form and the sending of GitHub, GitLab and Linear name no other tracker', () => {
    const owners = { ...view().owners, labels: 'nexgile' as const, title: 'nexgile' as const, status: 'nexgile' as const }
    for (const [of, name] of [[GITHUB, 'GitHub'], [GITLAB, 'GitLab'], [LINEAR, 'Linear']] as const) for (const over of [{}, { owners }, { canManage: false, owners }]) {
      const text = textOf(form({ ...over, tracker: of }))
      expect(text).toContain(`When somebody changes in ${name} what Specs sets`)
      expect(text).not.toMatch(/Jira|Azure|\{\{/)
    }
  })

  test('how it is doing: heard, silent, and each problem with its own sentence', () => {
    expect(webhook({ webhook: hook() })).toContain('data-sync-webhook="silent"')
    expect(webhook({ webhook: hook({ heardAt: '2026-12-23T11:58:00.000Z' }) })).toContain('data-sync-webhook="heard"')
    const said = TRACKER_WEBHOOK_PROBLEMS.map((problem) => {
      const html = webhook({ webhook: hook({ problem, heardAt: '2026-12-23T11:58:00.000Z' }) })
      expect(html).toContain(`data-sync-webhook="${problem}"`)
      expect(textOf(html)).toContain(en(WEBHOOK_PROBLEM_KEYS[problem], { tracker: 'Jira' }))
      return en(WEBHOOK_PROBLEM_KEYS[problem], { tracker: 'Jira' })
    })
    expect(new Set(said).size).toBe(TRACKER_WEBHOOK_PROBLEMS.length)
  })

  test('a reader sees how it is doing, and no address, secret or button', () => {
    const html = webhook({ canManage: false, webhook: hook({ url: null, heardAt: '2026-12-23T11:58:00.000Z' }) })
    expect(html).toContain('data-sync-webhook="heard"')
    expect(html).not.toMatch(/<button|data-told/)
  })
})
