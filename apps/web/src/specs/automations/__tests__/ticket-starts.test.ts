/**
 * DOR-7: the rules of "Starts from a ticket" with the real English strings: who may start (also when the label has others), what is missing
 * before a ticket can start the agent, why it does not work now, which switches can be pressed, what a refused change says, and what the
 * dialog sends.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, TICKET_START_MISSING, TICKET_START_PROBLEMS, type TicketStartsProject } from '@nexgile/platform-client'
import { formatList } from '../../../format'
import { en } from '../../__tests__/fixtures'
import { canSwitch, changeOf, draftOf, labelProblem, namesNobody, startersText, stateOf, ticketStartsProblem, whoMayStart } from '../ticket-starts-model'

const [T1, P1, U1, U2, U3, R1] = ['a001', 'b001', 'c001', 'c002', 'c003', 'd001'].map((x) => `00000000-0000-4000-8000-00000000${x}`) as [string, string, string, string, string, string]
const say = (key: string, values?: Record<string, string | number>) => en(key, values)
const list = (items: string[]) => formatList(items, { locale: 'en' })
const err = (code: string, details?: unknown, status = 409) => new PlatformApiError({ status, code: code as PlatformApiError['code'], message: 'x', ...(details === undefined ? {} : { details }) })
const EDITORS = { roles: ['owner', 'admin', 'editor'] as ('owner' | 'admin' | 'editor')[], people: [] }
const person = (userId: string, displayName: string | null) => ({ userId, displayName })
const row = (over: Partial<TicketStartsProject> = {}): TicketStartsProject => ({
  trackerId: T1, kind: 'jira_cloud', key: 'SHOP', name: 'SHOP', project: { id: P1, key: 'SHO', name: 'Shop' }, label: { name: 'nexgile', on: false, startedBy: null },
  assigned: false, mentioned: false, startedBy: EDITORS, repository: null, account: null, missing: null, problem: null, version: 3, ...over,
})
const words = (problem: { key: string; values?: Record<string, string | number> } | null) => (problem ? en(problem.key, problem.values) : null)

describe('who may start', () => {
  test('editors and above are said in one word, others by their role and name, many people as a number', () => {
    expect(startersText(EDITORS, say, list)).toBe('Editors of the project')
    expect(startersText({ roles: ['editor', 'admin', 'owner'], people: [person(U1, 'Vera')] }, say, list)).toBe('Editors of the project and Vera')
    expect(startersText({ roles: ['admin', 'owner'], people: [] }, say, list)).toBe('Owner and Admin')
    expect(startersText({ roles: [], people: [person(U1, 'Vera'), person(U2, null)] }, say, list)).toBe('Vera and a former member')
    expect(startersText({ roles: ['owner'], people: [person(U1, 'A'), person(U2, 'B'), person(U3, 'C')] }, say, list)).toBe('Owner and 3 people')
  })

  test('nobody while everything is off; the label has its own people, said a second time only when they are others', () => {
    const admins = { roles: ['owner', 'admin'] as ('owner' | 'admin')[], people: [] }
    expect(whoMayStart(row())).toEqual({ who: null, label: null })
    expect(whoMayStart(row({ label: { name: 'x', on: true, startedBy: admins } }))).toEqual({ who: admins, label: null })
    expect(whoMayStart(row({ label: { name: 'x', on: false, startedBy: admins }, mentioned: true }))).toEqual({ who: EDITORS, label: null })
    expect(whoMayStart(row({ label: { name: 'x', on: true, startedBy: admins }, assigned: true }))).toEqual({ who: EDITORS, label: admins })
    expect(whoMayStart(row({ label: { name: 'x', on: true, startedBy: { roles: ['editor', 'owner', 'admin'], people: [] } }, assigned: true })).label).toBeNull()
    expect(whoMayStart(row({ label: { name: 'x', on: true, startedBy: { ...EDITORS, people: [person(U1, 'Vera')] } }, assigned: true })).label?.people).toHaveLength(1)
  })
})

describe('what is missing, and what does not work', () => {
  test('each has a sentence of its own; it is bad news only where the agent should start', () => {
    const seen = new Set<string>()
    for (const missing of TICKET_START_MISSING) {
      const off = stateOf(row({ missing }))!
      const on = stateOf(row({ missing, assigned: true }))!
      expect([off.tone, on.tone, off.setUp]).toEqual(['note', 'bad', missing !== 'not_supported'])
      expect(words(off)).toMatch(/^[A-Z].+\.$/)
      seen.add(words(off)!)
    }
    expect(seen.size).toBe(TICKET_START_MISSING.length)
  })

  test('a problem is said only while something is on, in words for every reason that the server knows', () => {
    expect(stateOf(row({ problem: 'unreachable' }))).toBeNull()
    for (const problem of TICKET_START_PROBLEMS) expect([problem, words(stateOf(row({ problem, mentioned: true })))]).toEqual([problem, expect.stringMatching(/^[A-Z].+\.$/)])
    expect(words(stateOf(row({ problem: 'comment_refused', assigned: true })))).toContain('right to add comments')
  })

  test('off can always be pressed, on only when nothing is missing; the label asks for nothing; who may not change presses nothing', () => {
    expect(canSwitch(row(), 'assigned', true)).toBe(true)
    expect(canSwitch(row(), 'assigned', false)).toBe(false)
    expect(canSwitch(row({ missing: 'no_webhook' }), 'assigned', true)).toBe(false)
    expect(canSwitch(row({ missing: 'no_webhook', mentioned: true }), 'mentioned', true)).toBe(true)
    expect(canSwitch(row({ missing: 'not_supported' }), 'label', true)).toBe(true)
    expect(canSwitch(row({ missing: 'not_supported' }), 'label', false)).toBe(false)
  })
})

describe('a change that was refused', () => {
  test('says why, and reads again what somebody else changed', () => {
    expect(ticketStartsProblem(err('version_conflict'))).toMatchObject({ stale: true })
    expect(words(ticketStartsProblem(err('version_conflict')))).toBe('Somebody else changed this meanwhile. You see how it is now.')
    for (const reason of TICKET_START_MISSING) expect(ticketStartsProblem(err('conflict', { reason }))).toEqual({ key: stateOf(row({ missing: reason }))!.key, stale: true })
    const refused = words(ticketStartsProblem(err('conflict', { reason: 'tracker_refused', problem: 'credential_refused' })))
    expect(refused).toMatch(/^[A-Z].+\.$/)
    expect(words(ticketStartsProblem(err('conflict', { reason: 'tracker_refused' })))).toMatch(/^[A-Z].+\.$/)
    expect(words(ticketStartsProblem(err('conflict', { reason: 'constructor' })))).toMatch(/^[A-Z].+\.$/)
    expect(words(ticketStartsProblem(err('forbidden', undefined, 403)))).toMatch(/^[A-Z].+\.$/)
    expect(words(labelProblem(err('conflict', { reason: 'needs_repository' })))).toMatch(/^[A-Z].+/)
  })
})

describe('the dialog', () => {
  test('sends only what is another one, with the version that was read; another order is no change', () => {
    const r = row({ startedBy: { roles: ['owner', 'admin'], people: [person(U1, 'Vera')] }, repository: { id: R1, fullName: 'acme/shop' } })
    const draft = draftOf(r)
    expect(changeOf(r, draft)).toBeNull()
    expect(changeOf(r, { ...draft, roles: ['admin', 'owner'] })).toBeNull()
    expect(changeOf(r, { ...draft, repositoryId: null })).toEqual({ repositoryId: null, version: 3 })
    expect(changeOf(r, { ...draft, people: [] })).toEqual({ startedBy: { roles: ['owner', 'admin'], people: [] }, version: 3 })
    expect(changeOf(r, { roles: ['editor'], people: [U2], repositoryId: null })).toEqual({ startedBy: { roles: ['editor'], people: [U2] }, repositoryId: null, version: 3 })
    expect([namesNobody(draft), namesNobody({ roles: [], people: [] }), namesNobody({ roles: [], people: [U1] })]).toEqual([false, true, false])
  })
})
