/** END-5: what an event of the audit log is about, in words: the name of then, what became of it, and the numbers of the details by name. */
import { describe, expect, test } from 'bun:test'
import type { AuditEventSummary } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { auditEntryInWords, AuditDetailNames, AuditMeans, AuditTarget, AuditTargetInFull, AuditThingOption, isAboutOneThing, namesInDetails } from '../pages/audit-names'

const ID = '01a2d2cb-0582-707b-884d-b1b623d57db4'
const MIA = '01a2d2cb-04eb-74a1-8cb3-30014bc5e6b2'
const event = (over: Partial<AuditEventSummary> = {}): AuditEventSummary => ({
  id: ID, occurredAt: '2027-01-01T10:00:00.000Z', actor: { type: 'user', id: MIA, displayName: 'Mia Member', isMember: true }, action: 'studio.text.deleted', target: { type: 'studio_text', id: ID },
  outcome: 'success', ip: null, userAgent: null, requestId: null, details: {}, sealed: true, chainSeq: 1, ...over,
})
const line = (one: AuditEventSummary) => textOf(render(<AuditTarget event={one} />)).replaceAll(/\s+/g, ' ').trim()

describe('what an event is about', () => {
  test('its name and what it is; deleted, renamed and both are said', () => {
    expect(line(event({ names: { [ID]: { name: 'Refund letters' } } }))).toBe('Refund letters Skill')
    expect(line(event({ names: { [ID]: { name: 'Refund letters', isGone: true } } }))).toBe('Refund letters Skill, deleted')
    expect(line(event({ names: { [ID]: { name: 'Refund crew', was: 'Refund team' } } }))).toBe('Refund team Skill, now called “Refund crew”')
    expect(line(event({ names: { [ID]: { name: 'Refund crew', was: 'Refund team', isGone: true } } }))).toBe('Refund team Skill, last called “Refund crew”, deleted')
  })
  test('without a name its number stands there, and a type without a word of its own reads as the log has it', () => {
    expect(line(event())).toBe(`Skill ${ID}`)
    expect(line(event({ target: { type: 'some_new_thing', id: 'x1' } }))).toBe('Some new thing x1')
    expect(line(event({ target: { type: 'organization', id: ID } }))).toBe('Organisation')
    expect(line(event({ target: null }))).toBe('—')
  })
  test('where it is: what has a name is in its project, and what has none, as a comment, in its document; who did it is no place', () => {
    const [DOC, SHOP] = ['01a2d2cb-0000-7000-8000-000000000001', '01a2d2cb-0000-7000-8000-000000000002']
    const names = { [DOC]: { name: 'Pay by card: Design' }, [SHOP]: { name: 'Shop' }, [MIA]: { name: 'Mia Member' } }
    const details = { author_id: MIA, to_user_id: MIA, project_id: SHOP, document_id: DOC }
    expect(line(event({ target: { type: 'comment_thread', id: ID }, names, details }))).toBe('Comment thread in “Pay by card: Design”')
    expect(line(event({ target: { type: 'comment_thread', id: ID }, names, details: { project_id: SHOP, testerId: MIA } }))).toBe('Comment thread in “Shop”')
    expect(line(event({ target: { type: 'comment_thread', id: ID }, names, details: { userId: MIA } }))).toBe(`Comment thread ${ID}`)
    expect(line(event({ target: { type: 'test_case', id: ID }, names: { ...names, [ID]: { name: 'TC-3 Pay by card', isGone: true } }, details }))).toBe('TC-3 Pay by card Test case, deleted, in “Shop”')
    // the project itself is in none, and it had another name then
    expect(line(event({ target: { type: 'spec_project', id: SHOP }, names, details: { project_id: SHOP } }))).toBe('Shop Specs project')
    expect(line(event({ target: { type: 'spec', id: ID }, names: { [ID]: { name: 'Pay by card' }, [SHOP]: { name: 'Shop', was: 'Kiosk' } }, details: { project_id: SHOP } }))).toBe('Pay by card Spec, in “Kiosk”')
    // there is one organisation: what was changed in it
    expect(line(event({ target: { type: 'organization', id: MIA }, names: { [DOC]: { name: 'Two people' } }, details: { template_id: DOC } }))).toBe('Organisation Two people')
  })
  test('the details keep the number beside the name, and "everything that happened to it" is there for one thing only', () => {
    expect(textOf(render(<AuditTargetInFull event={event({ names: { [ID]: { name: 'Refund letters' } } })} />))).toContain(`studio_text:${ID}`)
    expect([isAboutOneThing(event()), isAboutOneThing(event({ target: { type: 'organization', id: ID } })), isAboutOneThing(event({ target: null }))]).toEqual([true, false, false])
  })
  test('two of the same kind that came in one second are still told apart by ear', () => {
    const [one, other] = ['2027-01-01T10:00:13.107Z', '2027-01-01T10:00:13.149Z'].map(occurredAt => auditEntryInWords(event({ occurredAt, names: { [ID]: { name: 'acme' } } }), 'Mia Member', 'en'))
    expect(one).toMatch(/^Jan 1, 2027, .*00:13\.107.* · Mia Member · acme$/)
    expect(other).not.toBe(one)
  })
  test('one that the filter proposes says what it is, what became of it, and when something happened to it last', () => {
    const said = (named: { name: string; was?: string; isGone?: true }) => textOf(render(<AuditThingOption thing={{ id: ID, type: 'studio_text', named, lastAt: '2027-01-01T10:00:00.000Z' }} />)).replaceAll(/\s+/g, ' ').trim()
    expect(said({ name: 'Refund letters', isGone: true })).toMatch(/^Refund letters Skill, last on .*2027.*, deleted$/)
    expect(said({ name: 'Refund crew', was: 'Refund team' })).toMatch(/^Refund team Skill, last on .*, now called “Refund crew”$/)
  })
  test('a name is text, whatever stands in it', () => {
    expect(render(<AuditTarget event={event({ names: { [ID]: { name: '<img src=x onerror=alert(1)>' } } })} />)).not.toContain('<img')
  })
})

describe('the details', () => {
  test('each number with a name is listed once by the word before it, also in lists and deeper; the others are left out', () => {
    const names = { [ID]: { name: 'Refund letters' }, [MIA]: { name: 'Mia Member' } }
    const found = namesInDetails(event({ target: null, names, details: { whoId: MIA, was: null, projects: [ID, ID, '01a2d2cb-0000-7000-8000-000000000000'], more: { by: MIA }, count: 3 } }))
    expect(found.map(({ key, named }) => [key, named.name])).toEqual([['whoId', 'Mia Member'], ['projects', 'Refund letters'], ['by', 'Mia Member']])
    expect(textOf(render(<AuditDetailNames names={found} />))).toContain('Mia Member')
    expect(namesInDetails(event({ details: { whoId: MIA } }))).toEqual([])
  })
  test('what the record calls something stands as code in the sentence', () => {
    expect(render(<AuditMeans means="A person deleted a skill. `projects`: those that have it." />)).toMatch(/^A person deleted a skill\. <code[^>]*>projects<\/code>: those that have it\.$/)
  })
})
