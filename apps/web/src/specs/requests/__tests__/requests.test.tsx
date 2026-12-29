/**
 * SGN-5 in the web app: the words and rules of the pages of requests between projects (the list an address asks for,
 * what the forms send, failed calls), and the screens rendered with `react-dom/server` and the real English strings:
 * both sides of a request, the lists, the forms, the settings, and the requests on a work item's page. The dialogs
 * themselves run in the browser (`e2e/specs/specs-project-requests.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, ProjectRequest, type ProjectRequestAct, type ProjectRequestSummary, type WorkItemRequest } from '@nexgile/platform-client'
import { en, ORG_ID, project, render, textOf } from '../../__tests__/fixtures'
import type { PagedListSnapshot } from '../../../settings/components/paged-list'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { workItemProblem } from '../../items/errors'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { dayWords, ownerChoices } from '../../urgent/model'
import { DateField } from '../AnswerDialogs'
import { AskForm, type AskFormProps } from '../AskProject'
import { ItemRequestsSection } from '../ItemRequests'
import { askBodyOf, editBodyOf, LIST_FILTERS, missingOf, promiseOf, requestProblem, todayOf, viewOf, viewSearch, withdrawKeyOf, type AskValues } from '../model'
import { RequestSettingsForm } from '../RequestSettings'
import { RequestView } from '../RequestPage'
import { RequestsView, type RequestsViewProps } from '../RequestsPage'

const noop = () => {}
const done = async () => {}
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const NOW = Date.parse('2027-05-03T10:00:00.000Z')
const AT = { orgSlug: 'acme', projectKey: 'ORD' }
const day = (value: string) => dayWords(value, 'en')

/** A request the project Orders sent to Customers, as Orders sees it; checked by the wire's own schema. */
function request(o: Partial<ProjectRequest> = {}): ProjectRequest {
  return ProjectRequest.parse({
    id: id(1),
    key: 'ORD-R1',
    side: 'asked',
    title: 'Look up <b>customers</b>',
    need: 'By their number.\nWith the address.',
    neededBy: '2027-05-15',
    state: 'sent',
    acceptedFor: null,
    sentAt: '2027-05-03T09:00:00.000Z',
    answeredAt: null,
    project: { name: 'Customers', key: null, gone: false },
    item: { id: id(3), key: 'ORD-7', title: 'Show the address', status: 'ready' },
    spec: null,
    otherItemKey: null,
    warnings: [],
    version: 1,
    reason: null,
    by: { userId: id(10), displayName: 'Olivia Owner' },
    allowed: ['edit', 'withdraw'],
    ...o,
  })
}
const summary = (o: Partial<ProjectRequest> = {}): ProjectRequestSummary => {
  const { need: _, reason: _1, by: _2, allowed: _3, ...rest } = request(o)
  return rest
}
const refused = (code: string, details: Record<string, unknown> = {}, status = 409) => new PlatformApiError({ status, code: code as never, message: 'no', details } as never)

test('withdrawing one that was sent for a spec says nothing of a work item that waits', () => {
  expect(en(withdrawKeyOf(request()))).toStartWith('Your work item no longer waits')
  expect(en(withdrawKeyOf(request({ item: null, spec: { id: id(5), slug: 'orders', title: 'Orders' } })))).toStartWith('The spec no longer lists it')
})

describe('the list an address asks for', () => {
  test('Needed from others and the open ones are the start; an unknown word is the start too', () => {
    expect(viewOf('')).toEqual({ side: 'asked', show: 'open' })
    expect(viewOf('?side=received&show=refused')).toEqual({ side: 'received', show: 'refused' })
    expect(viewOf('?side=both&show=soon')).toEqual({ side: 'asked', show: 'open' })
    // where a programme's number of late dependencies leads (SGN-4.2)
    expect(viewOf('?show=late')).toEqual({ side: 'asked', show: 'late' })
    expect(viewSearch({ side: 'asked', show: 'open' })).toBe('')
    for (const side of ['asked', 'received'] as const) for (const show of LIST_FILTERS) expect(viewOf(viewSearch({ side, show }))).toEqual({ side, show })
  })
})

describe('what the forms send', () => {
  const values: AskValues = { toProjectId: id(2), title: ' Look up customers ', need: ' By their number. ', neededBy: '2027-05-15', item: ' ord-7 ' }

  test('a new request, for the item or spec the page knows, else for the item the person names; nothing while a field is empty', () => {
    const sent = { toProjectId: id(2), title: 'Look up customers', need: 'By their number.', neededBy: '2027-05-15' }
    expect(askBodyOf(values, null)).toEqual({ ...sent, item: 'ORD-7' })
    expect(askBodyOf({ ...values, item: '' }, { item: id(3) })).toEqual({ ...sent, item: id(3) })
    expect(askBodyOf({ ...values, item: '' }, { specId: id(4) })).toEqual({ ...sent, specId: id(4) })
    for (const field of ['toProjectId', 'title', 'need', 'neededBy', 'item'] as const) expect([field, askBodyOf({ ...values, [field]: '' }, null)]).toEqual([field, null])
    expect(askBodyOf({ ...values, need: ' \n ' }, null)).toBeNull()
  })

  test('what is missing is named by the words of its field, in the order of the form', () => {
    expect(missingOf({ toProjectId: id(2), title: 'x', need: ' ', neededBy: '', item: '' }, null)).toEqual(['need', 'neededBy', 'item'])
    expect(missingOf({ toProjectId: '', title: ' ', need: 'x', neededBy: '2027-05-15', item: '' }, { item: id(3) })).toEqual(['toProject', 'title'])
    expect(missingOf(values, null)).toEqual([])
    const form = (missing: AskFormProps['missing']) => textOf(render(<AskForm values={values} subject={null} targets={null} search="" searchable={false} projectKey="ORD" today="2027-05-03" busy={false} problem={null} missing={missing} onChange={noop} onSearch={noop} />))
    expect(form(['need', 'neededBy'])).toContain('Fill in “What it must do, and why” and “Needed by” first.')
    expect(form([])).not.toContain('Fill in')
  })

  test('a change sends only what changed', () => {
    const r = request()
    const same = { title: r.title, need: r.need, neededBy: r.neededBy }
    expect(editBodyOf(r, same)).toBeNull()
    expect(editBodyOf(r, { ...same, title: ` ${r.title} ` })).toBeNull()
    expect(editBodyOf(r, { ...same, neededBy: '2027-05-20' })).toEqual({ neededBy: '2027-05-20' })
    expect(editBodyOf(r, { title: 'Other', need: 'Else', neededBy: r.neededBy })).toEqual({ title: 'Other', need: 'Else' })
    expect(editBodyOf(r, { ...same, need: '' })).toBeNull()
  })

  test("today is the server's day", () => {
    expect(todayOf(Date.parse('2027-05-03T23:59:59.000Z'))).toBe('2027-05-03')
  })
})

describe('failed calls', () => {
  test('a change of somebody else and an act the state does not take read the request again', () => {
    expect(requestProblem(refused('version_conflict'))).toEqual({ key: 'specs.projectRequests.errors.changed', changed: true })
    for (const [reason, key] of [['accepted', 'accepted'], ['refused', 'refused'], ['done', 'done'], ['withdrawn', 'withdrawn'], ['item_canceled', 'itemCanceled'], ['project_gone', 'projectGone']] as const)
      expect(requestProblem(refused('conflict', { reason }))).toEqual({ key: `specs.projectRequests.errors.${key}`, changed: true })
  })

  test('a circle names the projects, here and on the page of a work item; a circle inside one project keeps its own words', () => {
    const circle = refused('dependency_cycle', { projects: ['Orders', 'Customers'] })
    const words = { key: 'specs.projectRequests.errors.circle', values: { projects: 'Orders, Customers' } }
    expect(requestProblem(circle)).toEqual(words)
    expect(workItemProblem(circle)).toEqual(words)
    expect(en(words.key, words.values)).toContain('Orders, Customers')
    expect(workItemProblem(refused('dependency_cycle', { path: ['ORD-1', 'ORD-2', 'ORD-1'] }))).toEqual({ key: 'specs.workItems.errors.dependencyCycle' })
  })

  test('the two limits and the fields say what to change', () => {
    expect(requestProblem(refused('limit_reached', { limit: 'open_requests_per_item', max: 20 }, 422))).toEqual({ key: 'specs.projectRequests.errors.tooManyOfItem', values: { count: 20 } })
    expect(requestProblem(refused('limit_reached', { limit: 'open_requests_per_project', max: 500 }, 422))).toEqual({ key: 'specs.projectRequests.errors.tooManyOfProject', values: { count: 500 } })
    const field = (path: string) => requestProblem(refused('validation_failed', [{ path }] as never, 422)).key
    expect(field('neededBy')).toBe('specs.projectRequests.errors.neededBy')
    expect(field('toProjectId')).toBe('specs.projectRequests.errors.project')
    expect(field('reason')).toBe('specs.projectRequests.errors.reason')
  })
})

describe('a request, as one side sees it', () => {
  const page = (o: Partial<ProjectRequest>, acts: ProjectRequestAct[] = []) => {
    const html = render(<RequestView {...AT} request={request(o)} now={NOW} onAct={act => acts.push(act)} />)
    return { html, text: textOf(html), buttons: [...html.matchAll(/data-request-act="(\w+)"/g)].map(m => m[1]) }
  }

  test('the asking side: what it needs as text, its own item linked, and of the other project its name alone', () => {
    const { html, text, buttons } = page({})
    expect(html).not.toContain('<b>customers')
    expect(text).toContain('By their number. With the address.')
    expect(html).toContain('href="/o/acme/specs/ORD/items/ORD-7"')
    expect(text).toContain('Customers')
    expect(html).not.toContain('data-request-their-item')
    expect(text).toContain(`${en('specs.projectRequests.field.toProject')} Customers`)
    expect(text).toContain(`${en('specs.projectRequests.field.sentBy')} Olivia Owner`)
    expect(text).toContain(en('specs.projectRequests.state.sent'))
    expect(html).toContain('data-request-needed="2027-05-15"')
    expect(buttons).toEqual(['edit', 'withdraw'])
  })

  test('accepted for later than needed: both dates, the warning, the key of the other item without a link', () => {
    const { html, text } = page({ state: 'accepted', acceptedFor: '2027-05-20', answeredAt: '2027-05-03T09:30:00.000Z', otherItemKey: 'CUS-4', warnings: ['late'], allowed: ['edit', 'withdraw'] })
    expect(text).toContain(`${en('specs.projectRequests.field.promised')} ${day('2027-05-20')}`)
    expect(text).toContain(en('specs.projectRequests.warning.late'))
    expect(text).toContain('CUS-4')
    expect(html).not.toContain('/specs/CUS')
  })

  test('the other project and its item are links for someone with a role there', () => {
    const { html } = page({ state: 'accepted', acceptedFor: '2027-05-12', project: { name: 'Customers', key: 'CUS', gone: false }, otherItemKey: 'CUS-4' })
    expect(html).toContain('href="/o/acme/specs/CUS"')
    expect(html).toContain('href="/o/acme/specs/CUS/items/CUS-4"')
  })

  test('the receiving side: who asks, no name of a person of the other project, and the answers', () => {
    const { html, text, buttons } = page({ side: 'received', project: { name: 'Orders', key: null, gone: false }, item: null, otherItemKey: 'ORD-7', by: null, allowed: ['accept', 'refuse'] })
    expect(text).toContain(`${en('specs.projectRequests.field.fromProject')} Orders`)
    expect(html).not.toContain('data-request-by')
    expect(html).not.toContain('data-request-our-item')
    expect(buttons).toEqual(['accept', 'refuse'])
  })

  test('refused: the reason, on both sides; nothing left to press when nothing is allowed', () => {
    const { html, text, buttons } = page({ state: 'refused', reason: 'Not this <i>quarter</i>.', answeredAt: '2027-05-03T09:30:00.000Z', allowed: [] })
    expect(text).toContain('Not this <i>quarter</i>.')
    expect(html).not.toContain('<i>quarter')
    expect(buttons).toEqual([])
    expect(html).not.toContain('role="group"')
  })

  test('sent for a spec: the spec instead of an item', () => {
    const { html } = page({ item: null, spec: { id: id(5), slug: 'address-book', title: 'Address book' } })
    expect(html).toContain('href="/o/acme/specs/ORD/s/address-book"')
  })
})

describe('the lists', () => {
  const ready = (items: ProjectRequestSummary[]): PagedListSnapshot<ProjectRequestSummary> => ({ status: 'ready', items, error: null, hasMore: false, loadingMore: false })
  const view = (o: Partial<RequestsViewProps> = {}) => {
    const html = render(<RequestsView {...AT} view={{ side: 'asked', show: 'open' }} list={ready([])} head={{ counts: { asked: 2, received: 1 }, settings: { allowed: true, person: null } }} onView={noop} onMore={noop} onRetry={noop} {...o} />)
    return { html, text: textOf(html) }
  }

  test('each row: the request, the other project, both dates, the state with what to look at, and our item', () => {
    const rows = [summary({ state: 'accepted', acceptedFor: '2027-05-20', warnings: ['late'], otherItemKey: 'CUS-4' }), summary({ id: id(6), key: 'ORD-R2', item: null, spec: { id: id(5), slug: 'address-book', title: 'Address book' } })]
    const { html, text } = view({ list: ready(rows) })
    expect([...html.matchAll(/data-request-row="([^"]+)"/g)].map(m => m[1])).toEqual(['ORD-R1', 'ORD-R2'])
    expect(html).toContain(`href="/o/acme/specs/ORD/requests/${id(1)}"`)
    expect(html).toContain('href="/o/acme/specs/ORD/items/ORD-7"')
    expect(html).toContain('href="/o/acme/specs/ORD/s/address-book"')
    expect(text).toContain(day('2027-05-20'))
    expect(text).toContain(en('specs.projectRequests.warning.late'))
    expect(html).not.toContain('<b>customers')
  })

  test('the two lists with how many are open; the one shown is pressed', () => {
    const { html } = view({ view: { side: 'received', show: 'open' } })
    expect([...html.matchAll(/data-request-open="(\d+)"/g)].map(m => m[1])).toEqual(['2', '1'])
    expect(html.match(/aria-pressed="true"[^>]*data-request-side="(\w+)"/)?.[1]).toBe('received')
  })

  test('an empty list says why, and a project that takes no requests says so on its own list only', () => {
    expect(view().text).toContain(en('specs.projectRequests.list.noneAsked'))
    expect(view({ view: { side: 'received', show: 'all' } }).text).toContain(en('specs.projectRequests.list.noneReceived'))
    expect(view({ view: { side: 'asked', show: 'refused' } }).text).toContain(en('specs.projectRequests.list.noneInFilter'))
    const closed = { counts: { asked: 0, received: 0 }, settings: { allowed: false, person: null } }
    expect(view({ head: closed, view: { side: 'received', show: 'open' } }).html).toContain('data-request-closed')
    expect(view({ head: closed }).html).not.toContain('data-request-closed')
  })
})

describe('the forms', () => {
  const ask = (o: Partial<AskFormProps> = {}) => {
    const html = render(<AskForm values={{ toProjectId: '', title: '', need: '', neededBy: '', item: '' }} subject={null} targets={{ items: [{ id: id(2), name: 'Customers <x>' }], more: false }} search="" searchable={false} projectKey="ORD" today="2027-05-03" busy={false} problem={null} onChange={noop} onSearch={noop} {...o} />)
    return { html, text: textOf(html) }
  }

  test('asking: the projects by name, the item that waits only when the page does not know it, no date before today', () => {
    const { html, text } = ask()
    expect(text).toContain('Customers <x>')
    expect(html).toContain('data-request-item')
    expect(html).toContain('min="2027-05-03"')
    expect(html).not.toContain('data-request-project-search')
    const known = ask({ subject: { kind: 'item', id: id(3), key: 'ORD-7' } })
    expect(known.html).not.toContain('data-request-item=')
    expect(known.text).toContain(en('specs.projectRequests.ask.forItem', { key: 'ORD-7' }))
    expect(ask({ subject: { kind: 'spec', id: id(5), title: 'Address <book>' } }).text).toContain('Address <book>')
  })

  test('asking: no project takes requests, none matches, or more match than are listed', () => {
    const none = { items: [], more: false }
    expect(ask({ targets: none }).text).toContain(en('specs.projectRequests.ask.noProjects'))
    expect(ask({ targets: none, search: 'cus', searchable: true }).text).toContain(en('specs.projectRequests.ask.noMatch'))
    const many = ask({ targets: { items: [{ id: id(2), name: 'Customers' }], more: true }, searchable: true })
    expect(many.text).toContain(en('specs.projectRequests.ask.moreProjects'))
    expect(many.html).toContain('data-request-project-search')
  })

  test('accepting starts with the date it is needed by, or with none once that has passed', () => {
    expect(promiseOf(request(), '2027-05-15')).toBe('2027-05-15')
    expect(promiseOf(request(), '2027-05-16')).toBe('')
  })

  test('a promised date after the needed one says so before it is saved', () => {
    const field = (value: string) => render(<DateField value={value} today="2027-05-03" neededBy="2027-05-15" disabled={false} onChange={noop} />)
    const late = en('specs.projectRequests.accept.late', { date: day('2027-05-15') })
    expect(textOf(field('2027-05-16'))).toContain(late)
    for (const inTime of ['', '2027-05-12', '2027-05-15']) expect(textOf(field(inTime))).toContain(en('specs.projectRequests.accept.neededBy', { date: day('2027-05-15') }))
  })
})

describe('the settings', () => {
  const people = [{ userId: id(11), name: 'Eddie Editor' }]
  const form = (o: Partial<Parameters<typeof RequestSettingsForm>[0]> = {}) => render(<RequestSettingsForm settings={{ allowed: true, person: null }} people={people} mayChange onSave={() => Promise.resolve({ allowed: true, person: null })} {...o} />)

  test('the switch and the person; nothing to save until something changed', () => {
    const html = form()
    expect(html).toMatch(/checked=""[^>]*data-request-setting="allowed"|data-request-setting="allowed"[^>]*checked=""/)
    expect(textOf(html)).toContain('Eddie Editor')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-request-settings-save/)
  })

  test('in a personal space nobody else is there to hear of a request: only the switch', () => {
    const html = form({ alone: true, people: [] })
    expect(html).toContain('data-request-setting="allowed"')
    expect(html).not.toContain('data-request-setting="person"')
  })

  test('a person who may no longer edit is still named; a reader cannot change anything', () => {
    expect(textOf(form({ settings: { allowed: true, person: { userId: id(12), displayName: 'Vera Former' } } }))).toContain('Vera Former')
    const html = form({ mayChange: false })
    expect(html).not.toContain('data-request-settings-save')
    expect([...html.matchAll(/disabled=""/g)]).toHaveLength(2)
    expect(textOf(html)).toContain(en('specs.projectRequests.settings.readOnly'))
  })

  test('everyone who may answer is offered, the reader not first', () => {
    const all = [{ userId: id(2), displayName: 'Zoe' }, { userId: id(3), displayName: 'Ann' }]
    expect(ownerChoices(all, null, { me: 'You', unnamed: 'No name' }).map(p => p.name)).toEqual(['Ann', 'Zoe'])
  })
})

describe('on the page of a work item', () => {
  const org = { orgId: ORG_ID, slug: 'acme' } as CurrentOrg
  const asked: WorkItemRequest = { id: id(1), key: 'ORD-R1', title: 'Look up <b>customers</b>', state: 'accepted', neededBy: '2027-05-15', acceptedFor: '2027-05-20', projectName: 'Customers', otherItemKey: 'CUS-4', warnings: ['late'] }
  const section = (item: Partial<Parameters<typeof ItemRequestsSection>[0]['item']>, on = true) => render(<ItemRequestsSection on={on} org={org} project={project({ key: 'ORD' })} item={{ id: id(3), key: 'ORD-7', status: 'ready', ...item }} client={{} as SpecsClient} onSent={noop} />)

  test('what it waits for and what it answers, with the date promised and what to look at', () => {
    const html = section({ requests: { asked: [asked], answers: [{ ...asked, id: id(2), key: 'SHP-R3', state: 'done', projectName: 'Shipping', otherItemKey: 'SHP-2', warnings: [] }] } })
    const text = textOf(html)
    expect([...html.matchAll(/data-item-request="([^"]+)"/g)].map(m => m[1])).toEqual(['ORD-R1', 'SHP-R3'])
    expect(text).toContain(en('specs.projectRequests.item.promised', { date: day('2027-05-20') }))
    expect(text).toContain(en('specs.projectRequests.warning.late'))
    expect(text).toContain('CUS-4')
    expect(html).not.toContain('<b>customers')
  })

  test('on the new screens it is folded with its number, and stands open while a date has to be looked at', () => {
    const folded = (item: Partial<Parameters<typeof ItemRequestsSection>[0]['item']>) => render(<ItemRequestsSection on fold org={org} project={project({ key: 'ORD' })} item={{ id: id(3), key: 'ORD-7', status: 'ready', ...item }} client={{} as SpecsClient} onSent={noop} />)
    expect(folded({})).toBe('')
    const calm = folded({ requests: { asked: [{ ...asked, warnings: [] }], answers: [] } })
    expect(calm).toContain('aria-expanded="false"')
    expect(calm).toContain('data-item-fold-count="1"')
    expect(folded({ requests: { asked: [asked], answers: [] } })).toContain('aria-expanded="true"')
    expect(folded({ requests: { asked: [], answers: [asked] } })).toContain('aria-expanded="true"')
  })

  test('an item that needs nothing says so and can ask; a done one cannot', () => {
    expect(textOf(section({}))).toContain(en('specs.projectRequests.item.none'))
    expect(section({})).toContain('data-request-ask')
    expect(section({ status: 'done' })).not.toContain('data-request-ask')
  })

  test('while the switch is off, what was agreed stays without a link, and an item without requests shows nothing', () => {
    expect(section({}, false)).toBe('')
    const html = section({ requests: { asked: [asked], answers: [] } }, false)
    expect(html).toContain('data-item-request="ORD-R1"')
    expect(html).not.toContain('/requests/')
  })
})
