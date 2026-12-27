/** The tickets of a plan, rendered with `react-dom/server` and the real English strings; the browser runs them in `e2e/specs/specs-plan-tickets.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PlanTicketTarget } from '@nexgile/platform-client'
import { render as html } from '../../__tests__/fixtures'
import type { TicketFieldsForm } from '../../trackers/use-ticket-fields'
import { NoTickets, TicketsOption, TicketsView, type TicketsViewProps } from '../TicketsCard'
import { askProblem, firstTarget, missingWith, nextLook, runProblem, ticketsAt, withType } from '../tickets-model'

const types = { epic: [{ id: '10', name: 'Epic' }], story: [{ id: '11', name: 'Story' }, { id: '12', name: 'Task' }], task: [{ id: '13', name: 'Sub-task' }, { id: '12', name: 'Task' }] }
const chosen = { epic: '10', story: '11', task: '13' }
const target = (over: Partial<PlanTicketTarget> = {}): PlanTicketTarget => ({
  trackerId: 't1', kind: 'jira', key: 'SHOP', name: 'Shop', sending: true, types, parts: ['13'], chosen, there: { epic: 0, story: 0, task: 0 }, missing: { epic: 1, story: 4, task: 6 },
  sample: { level: 'epic', title: 'Keep the basket', text: 'The basket **stays**.', partOf: null }, run: null, ...over,
})
const run = (over: Partial<NonNullable<PlanTicketTarget['run']>>): NonNullable<PlanTicketTarget['run']> => ({ state: 'making', askedBy: 'Eddie Editor', askedAt: '2026-12-27T08:00:00.000Z', made: 0, waitsUntil: null, problem: null, refused: [], ...over })
const nothing = () => {}
const fields: TicketFieldsForm = { state: 'none', fields: [], value: () => [], say: nothing, isMissing: () => false, refused: 0, check: () => ({}), again: nothing }
const view = (one: PlanTicketTarget, over: Partial<TicketsViewProps> = {}) =>
  html(<TicketsView place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} targets={[one]} target={one} types={one.chosen} fields={fields} mayMake busy={false} problem={null} onTarget={nothing} onTypes={nothing} onMake={nothing} {...over} />)

describe('what is chosen', () => {
  test('a level without a type makes no ticket', () => {
    expect(missingWith(target(), chosen)).toBe(11)
    expect(missingWith(target(), { ...chosen, epic: null })).toBe(10)
    expect(missingWith(target(), { epic: null, story: null, task: null })).toBe(0)
  })

  test('a part of a story goes with stories only', () => {
    expect(withType(target(), chosen, 'story', null)).toEqual({ epic: '10', story: null, task: '12' })
    expect(withType(target(), { epic: '10', story: null, task: '12' }, 'task', '13')).toEqual({ epic: '10', story: '11', task: '13' })
    expect(withType(target(), chosen, 'epic', null)).toEqual({ epic: null, story: '11', task: '13' })
    expect(withType(target({ types: { ...types, task: [types.task[0]!] } }), chosen, 'story', null).task).toBeNull()
  })

  test('the project that has something of this spec comes first', () => {
    const [idle, off, has, runs] = [target({ trackerId: 'idle' }), target({ trackerId: 'off', sending: false }), target({ trackerId: 'has', there: { epic: 1, story: 0, task: 0 } }), target({ trackerId: 'runs', run: run({}) })]
    expect(firstTarget([off, idle, has, runs])?.trackerId).toBe('runs')
    expect(firstTarget([off, idle, has])?.trackerId).toBe('has')
    expect(firstTarget([off, idle])?.trackerId).toBe('idle')
    expect(firstTarget([off])?.trackerId).toBe('off')
    expect(firstTarget([])).toBeNull()
  })

  test('it is read again only while something is on its way', () => {
    const look = (state: 'making' | 'waiting' | 'done' | 'stopped') => nextLook({ targets: [target(), target({ run: run({ state }) })] })
    expect([look('making'), look('waiting'), look('done'), look('stopped'), nextLook(null)]).toEqual([2_000, 15_000, null, null, null])
  })
})

test('the tickets stand beside their epic, story and task, also those of two trackers', () => {
  const at = ticketsAt({ targets: [], connect: false, tickets: [
    { level: 'epic', of: '', key: 'SHOP-1', url: 'https://j.test/1' }, { level: 'story', of: '1', key: 'SHOP-2', url: 'https://j.test/2' },
    { level: 'task', of: 'NEX-1', key: 'SHOP-3', url: 'https://j.test/3' }, { level: 'task', of: 'NEX-1', key: '#7', url: 'https://a.test/7' },
  ] })
  expect([at('epic'), at('story', '1'), at('story', '2'), at('task', 'NEX-1')].map(all => all.map(one => one.key))).toEqual([['SHOP-1'], ['SHOP-2'], [], ['SHOP-3', '#7']])
  expect(ticketsAt(null)('epic')).toEqual([])
})

describe('the card', () => {
  test('says what each level becomes, how the first ticket would look and how many would be made', () => {
    const card = view(target())
    expect(card).toContain('Make them in Jira, too')
    expect(card).toContain('Project Shop (SHOP). Both stay in step.')
    expect(card).toContain('The epic becomes')
    expect(card).toContain('<option value="13" selected="">Sub-task</option>')
    expect(card).toContain('<strong>stays</strong>')
    expect(card).toContain('Make 11 tickets in Jira')
    expect(card).not.toContain('Test: nothing is sent yet')
  })

  test('before anything is sent it is a test, with the way to where that starts', () => {
    const card = view(target({ sending: false }))
    expect(card).toContain('Test: nothing is sent yet')
    expect(card).toContain('11 tickets would be made.')
    expect(card).toContain('href="/o/acme-dev/specs/NEX/settings/tickets?sync=t1"')
    expect(card).not.toContain('data-plan-tickets-go')
  })

  test('what is there is not made again, and once all is there nothing is asked', () => {
    expect(view(target({ there: { epic: 1, story: 1, task: 0 }, missing: { epic: 0, story: 0, task: 1 } }))).toContain('2 are there already and are not made again.')
    const all = view(target({ there: { epic: 1, story: 4, task: 6 }, missing: { epic: 0, story: 0, task: 0 }, sample: null }))
    expect(all).toContain('Also in Jira')
    expect(all).toContain('11 tickets. They follow the spec and its work items.')
    expect(all).not.toContain('<select')
  })

  test('while the tickets are made it counts them and offers nothing', () => {
    const card = view(target({ run: run({ made: 3 }) }))
    expect(card).toContain('Making the tickets. 3 are made so far.')
    expect(card).not.toContain('data-plan-tickets-go')
  })

  test('with every level turned off the choice stays, and the button waits', () => {
    const card = view(target(), { types: { epic: null, story: null, task: null } })
    expect(card).toContain('data-plan-tickets-field="epic"')
    expect(card).toMatch(/<button[^>]*disabled=""[^>]*data-plan-tickets-go/)
  })

  test('what the tracker refused stands there with its own words, as text', () => {
    const card = view(target({ run: run({ state: 'stopped', problem: 'refused', refused: [{ level: 'story', title: 'Refunds', words: 'Team is <b>required</b>.' }, { level: 'task', title: 'Form', words: '' }] }) }))
    expect(card).toContain('Jira did not make 2 tickets')
    expect(card).toContain('Team is &lt;b&gt;required&lt;/b&gt;.')
    expect(card).toContain('It did not say why.')
    expect(card).toContain('data-plan-tickets-go')
  })

  test('who only reads sees what is there and is asked nothing', () => {
    const card = view(target({ there: { epic: 1, story: 0, task: 0 } }), { mayMake: false })
    expect(card).toContain('data-plan-tickets-there="1"')
    expect(card).not.toContain('<select')
    expect(card).not.toContain('<button')
  })

  test('two projects can be chosen between', () => {
    const [shop, boards] = [target(), target({ trackerId: 't2', kind: 'azure_devops', key: 'Shop', name: 'Shop' })]
    const card = view(shop, { targets: [shop, boards] })
    expect(card).toContain('<option value="t1" selected="">Shop (SHOP)</option>')
    expect(card).toContain('<option value="t2">Shop</option>')
  })
})

test('beside the approval it is one choice, and counts the work items that are made with it', () => {
  const option = (on: boolean) => html(<TicketsOption targets={[target()]} target={target({ missing: { epic: 1, story: 4, task: 0 } })} types={chosen} fields={fields} onTarget={nothing} onTypes={nothing} chosen={on} tasks={6} disabled={false} onChoose={nothing} />)
  expect(option(false)).toContain('Make them in Jira, too')
  expect(option(false)).not.toContain('<select')
  expect(option(true)).toContain('11 tickets would be made.')
  expect(html(<NoTickets place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} />)).toContain('href="/o/acme-dev/specs/NEX/settings/tickets"')
})

describe('why it does not go on', () => {
  test('a tracker that asked to wait, and one that is away', () => {
    expect(runProblem(run({ state: 'waiting', problem: 'too_many_requests', waitsUntil: '2026-12-27T09:00:00.000Z' }))).toEqual({ key: 'specs.trackers.sync.sending.asksToWait', waits: true })
    expect(runProblem(run({ state: 'waiting', waitsUntil: '2026-12-27T09:00:00.000Z' }))).toEqual({ key: 'specs.plan.tickets.waits', waits: true })
    expect(runProblem(run({ state: 'done' }))).toBeNull()
  })

  test('what a person has to do, and a reason nobody knows yet', () => {
    const stopped = (problem: string) => runProblem(run({ state: 'stopped', problem }))?.key
    expect([stopped('sending_off'), stopped('person_gone'), stopped('credential_expired')]).toEqual(['specs.plan.tickets.stopped.sendingOff', 'specs.plan.tickets.stopped.personGone', 'specs.trackers.sync.sending.newToken'])
    expect(stopped('something_new')).toBe('web.settings.connections.problem.other')
  })

  test('a request that is refused', () => {
    const refused = (reason: string) => askProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason } }), 'en', 'jira').key
    expect(refused('being_made')).toBe('specs.plan.tickets.errors.beingMade')
    expect(refused('not_sending')).toBe('specs.workItems.ticket.make.errors.notSending')
  })
})
