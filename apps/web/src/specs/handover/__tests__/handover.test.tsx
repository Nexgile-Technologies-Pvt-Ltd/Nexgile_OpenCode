/**
 * SGN-9 in the web app: what the choices of **Pass on** send, for somebody who stays, who is removed and who left; the
 * list with its groups and counts, never naming a private chat; what stayed and why; and the sentence of each refusal.
 */
import { describe, expect, test } from 'bun:test'
import { HANDOVER_KINDS, HANDOVER_REFUSALS, HandoverGroup, PassOnBody, PassOnResult, PlatformApiError, type HandoverKind, type HandoverThing, type Member, type PlatformErrorCode } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import type { PeopleLoad } from '../../components/PersonPicker'
import { HandoverRequestsList } from '../HandoverRequests'
import { LeftBehindList } from '../LeftBehind'
import { connectionKey, fromOf, goesTo, groupTargetsOf, handoverProblem, KIND_KEYS, personMissing, REFUSAL_KEYS, resultLines, targetsOf, thingsCount, toSend, whoKey, type Choice, type GroupChoices, type HandoverMode } from '../model'
import { PassOnForm, ResultView, type PassOnFormProps } from '../PassOnDialog'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-23T10:00:00.000Z'
const BILLING = { id: id(1), key: 'BIL', name: 'Billing' }
const person = (n: number, name: string): Member => ({ userId: id(n), displayName: name, email: `${name.split(' ')[0]!.toLowerCase()}@acme.test`, role: 'editor', joinedAt: AT }) as Member
const SAM = person(11, 'Sam Rivera')
const ALEX = person(12, 'Alex Stone')
const PEOPLE: PeopleLoad = { status: 'ready', value: { people: [SAM, ALEX], truncated: false } }

const thing = (n: number, extra: Partial<HandoverThing> = {}): HandoverThing => ({ id: id(100 + n), title: `Thing ${n}`, ref: `BIL-${n}`, project: BILLING, asked: null, ...extra })
const group = (kind: HandoverKind, count: number, extra: Partial<HandoverGroup> = {}): HandoverGroup => HandoverGroup.parse({ kind, count, nobody: true, items: Array.from({ length: Math.min(count, 20) }, (_, i) => thing(i + 1)), ...extra })
const GROUPS = [group('project', 1, { nobody: false }), group('work_item', 200), group('automation', 2), group('workspace', 1, { nobody: false })]

const all = (target: Choice['target'], who: Member | null = null): Choice => ({ target, person: who })
const send = (mode: HandoverMode, choice: Choice, choices: GroupChoices = {}) => toSend(GROUPS, mode, choice, choices)

describe('what the choices send', () => {
  test('one person for everything: every group, and the workspace only once its owner goes', () => {
    expect(send('pass', all('person', SAM))).toEqual({ groups: [{ kind: 'project', to: SAM.userId }, { kind: 'work_item', to: SAM.userId }, { kind: 'automation', to: SAM.userId }], count: 203 })
    expect(send('remove', all('person', SAM)).groups.map(g => g.kind)).toEqual(['project', 'work_item', 'automation', 'workspace'])
    expect(send('left', all('person', SAM)).count).toBe(204)
  })

  test('nobody: null for what may have nobody; what always needs a person stays while they are a member', () => {
    expect(send('pass', all('nobody')).groups).toEqual([{ kind: 'work_item', to: null }, { kind: 'automation', to: null }])
    expect(send('remove', all('nobody')).groups).toEqual([{ kind: 'project', to: null }, { kind: 'work_item', to: null }, { kind: 'automation', to: null }, { kind: 'workspace', to: null }])
  })

  test('a group decides for itself, and what is left for later is not named', () => {
    const choices: GroupChoices = { work_item: { target: 'person', person: ALEX }, automation: { target: 'later', person: null }, project: { target: 'same', person: ALEX } }
    expect(send('pass', all('person', SAM), choices)).toEqual({ groups: [{ kind: 'project', to: SAM.userId }, { kind: 'work_item', to: ALEX.userId }], count: 201 })
    expect(send('remove', all('later'))).toEqual({ groups: [], count: 0 })
  })

  test('a person who is not chosen yet: the field is named, and nothing would be sent for it', () => {
    expect(personMissing(GROUPS, 'pass', all('person'), {})).toBe('all')
    expect(personMissing(GROUPS, 'pass', all('person', SAM), { automation: { target: 'person', person: null } })).toBe('automation')
    expect(personMissing(GROUPS, 'pass', all('later'), {})).toBeNull()
    // every group that can go has its own person: the one for everything is not needed
    const own: GroupChoices = Object.fromEntries((['project', 'work_item', 'automation'] as const).map(kind => [kind, { target: 'person', person: SAM }]))
    expect(personMissing(GROUPS, 'pass', all('person'), own)).toBeNull()
    expect(goesTo(GROUPS[1]!, 'pass', all('person'), undefined)).toBeUndefined()
  })

  test('the request is one the server takes, for every kind at once', () => {
    const groups = HANDOVER_KINDS.map(kind => group(kind, 1))
    for (const mode of ['pass', 'remove', 'left'] as const) {
      const body = { groups: toSend(groups, mode, all('person', SAM), {}).groups, left: mode === 'left' }
      expect(PassOnBody.parse(body).remove).toBe(false)
      expect(PassOnBody.parse({ ...body, remove: mode === 'remove' }).remove).toBe(mode === 'remove')
    }
  })

  test('what each dialog offers: what nobody looks after is not given to nobody again', () => {
    expect(targetsOf('pass')).toEqual(['person', 'nobody', 'later'])
    expect(targetsOf('remove')[0]).toBe('later')
    expect(targetsOf('left')).toEqual(['person', 'later'])
    expect(groupTargetsOf(GROUPS[0]!, 'pass')).toEqual(['person', 'later'])
    expect(groupTargetsOf(GROUPS[0]!, 'remove')).toEqual(['later', 'person', 'nobody'])
    expect(groupTargetsOf(GROUPS[3]!, 'pass')).toEqual([])
  })
})

const form = (over: Partial<PassOnFormProps> = {}) =>
  render(<PassOnForm groups={GROUPS} mode="pass" name="Kim Lee" people={PEOPLE} exclude={new Set()} all={all('person')} choices={{}} missing={null} busy={false} onAll={() => undefined} onGroup={() => undefined} {...over} />)

describe('the list', () => {
  test('a group for each kind with its count, its first things, and how many more there are', () => {
    const html = form()
    expect([...html.matchAll(/data-handover-group="(\w+)" data-handover-count="(\d+)"/g)].map(m => [m[1], Number(m[2])])).toEqual([['project', 1], ['work_item', 200], ['automation', 2], ['workspace', 1]])
    const text = textOf(html)
    for (const words of ['200 work items', 'BIL-1 Thing 1', 'and 180 more', '2 automations', en('specs.handover.notes.automation'), en('specs.handover.notes.workspace', { name: 'Kim Lee' }), en('specs.handover.notes.needsSomebody')]) expect(text).toContain(words)
    // a workspace of a member has nothing to choose
    expect(html.match(/data-handover-to=""/g)).toHaveLength(3)
    expect(html).toContain(`aria-label="${en('specs.handover.groupTo', { what: '200 work items' })}"`)
  })

  test('every kind has words in one and in many, and the private chats are named only to say that they are not listed', () => {
    const one = HANDOVER_KINDS.map(kind => en(KIND_KEYS[kind], { count: 1 }))
    const many = HANDOVER_KINDS.map(kind => en(KIND_KEYS[kind], { count: 3 }))
    expect(new Set([...one, ...many]).size).toBe(HANDOVER_KINDS.length * 2)
    for (const words of one) expect(words).toStartWith('1 ')
    expect([...one, ...many].filter(words => /chat|\{\{/i.test(words))).toEqual([])
    expect(textOf(form()).match(/chat/gi)).toHaveLength(1)
  })

  test('a thing without a title or a project, one of another key, one that was asked for, and markup in a title is text', () => {
    const items = [thing(1, { title: null, ref: null, project: null }), thing(2, { ref: 'OP-3' }), thing(3, { title: '<img src=x>', ref: null, asked: { userId: ALEX.userId, name: 'Alex Stone' } })]
    const html = form({ groups: [group('open_point', 3, { items })] })
    const text = textOf(html)
    expect(html).not.toContain('<img')
    for (const words of [en('specs.handover.noTitle'), 'OP-3 Thing 2 · BIL', '<img src=x>', en('specs.handover.askedAlready', { name: 'Alex Stone' })]) expect(text).toContain(words)
  })

  test('whom somebody stands in for while they are away is named with the last day', () => {
    const text = textOf(form({ groups: [group('deputy', 1, { nobody: false, items: [thing(1, { title: 'Nia Example', ref: '2027-01-23', project: null })] })] }))
    expect(text).toContain('1 absence they stand in for')
    expect(text).toContain('Nia Example · until Jan 23, 2027')
    expect(text).not.toContain('2027-01-23')
  })

  test('a person that is missing is said at the field, and the fields rest while the request runs', () => {
    expect(form()).not.toContain('role="alert"')
    const html = form({ missing: 'all', busy: true })
    expect(html).toContain('role="alert"')
    expect(textOf(html)).toContain(en('specs.handover.choosePerson'))
    expect(html.match(/<select[^>]* disabled=""/g)).toHaveLength(4)
  })
})

describe('what happened', () => {
  const result = (over: Partial<PassOnResult> = {}) => PassOnResult.parse({ passed: 0, asked: 0, nobody: 0, stayed: [], more: false, removed: false, ...over })

  test('only what there is some of, and what stayed with its project and its reason', () => {
    expect(resultLines(result({ passed: 200, nobody: 1 }))).toEqual([{ key: 'specs.handover.result.passed', count: 200 }, { key: 'specs.handover.result.nobody', count: 1 }])
    const html = render(<ResultView result={result({ passed: 200, asked: 1, more: true, stayed: [{ kind: 'work_item', count: 3, reason: 'role_too_low', project: BILLING }, { kind: 'standard', count: 1, reason: 'not_org_admin', project: null }] })} />)
    const text = textOf(html)
    for (const words of ['200 things have a new person.', '1 thing waits until its new person says yes.', '3 work items in Billing', en('specs.handover.stayed.roleTooLow'), '1 company standard', en('specs.handover.result.more')]) expect(text).toContain(words)
    expect(text).not.toContain(en('specs.handover.result.nobody', { count: 0 }))
  })

  test('nothing at all is said, unless the person was removed with it', () => {
    expect(textOf(render(<ResultView result={result()} />))).toBe(en('specs.handover.result.none'))
    expect(textOf(render(<ResultView result={result({ removed: true })} />))).toBe('')
  })

  test('every reason has a sentence of its own', () => {
    const said = HANDOVER_REFUSALS.map(reason => en(REFUSAL_KEYS[reason]))
    expect(new Set(said).size).toBe(HANDOVER_REFUSALS.length)
    for (const words of said) expect(words).not.toMatch(/specs\.|\{\{/)
  })

  test('refusals: a person who left meanwhile, somebody else was faster, and no right any more', () => {
    const refused = (status: number, code: PlatformErrorCode) => handoverProblem(new PlatformApiError({ status, code, message: 'no', requestId: 'r-1' }))
    expect(refused(400, 'validation_failed').key).toBe('specs.handover.errors.person')
    expect(refused(404, 'not_found')).toMatchObject({ key: 'specs.handover.errors.gone', gone: true })
    expect(refused(403, 'forbidden').key).toBe('web.settings.notAllowed')
    expect(refused(403, 'feature_disabled').key).toBe('web.flags.disabled')
  })
})

describe('what nobody looks after', () => {
  const people = [{ userId: id(20), name: 'Kim Lee', count: 14, since: AT }, { userId: null, name: null, count: 1, since: AT }, { userId: id(21), name: null, count: 2, since: AT }]

  test('a line for each person, and Pass on for those who may', () => {
    const html = render(<LeftBehindList people={people} mayPassOn onPassOn={() => undefined} />)
    const text = textOf(html)
    for (const words of ['14 things that were with Kim Lee', '1 thing that was with people whose account was deleted', '2 things that were with somebody who left']) expect(text).toContain(words)
    expect(html.match(/<button/g)).toHaveLength(3)
    expect(html).toContain('aria-label="Pass on what was with Kim Lee"')
    expect(render(<LeftBehindList people={people} mayPassOn={false} onPassOn={() => undefined} />)).not.toContain('<button')
  })

  test('the address of what was with a deleted account', () => {
    expect(people.map(fromOf)).toEqual([id(20), 'deleted', id(21)])
    expect(people.map(whoKey)).toEqual(['specs.handover.somebody', 'specs.handover.deletedPeople', 'specs.handover.somebody'])
    expect(thingsCount(people)).toBe(17)
  })
})

describe('connections', () => {
  const connection = (n: number, title: string, ref: string) => thing(n, { title, ref, project: null })

  test('the list says what each leads to, for names repeat, and never the word the server keeps', () => {
    const groups = [group('connection', 3, { items: [connection(1, 'acme', 'git:github'), connection(2, 'acme', 'knowledge:jira_cloud'), connection(3, 'Models', 'ai')] })]
    const text = textOf(form({ groups }))
    expect(text).toContain('acme · GitHub acme · Jira Cloud Models · AI provider')
    expect(text).not.toContain('git:')
    expect(connectionKey('knowledge:something_new')).toBeNull()
  })

  test('so does the question, also for a screen reader', () => {
    const items = [{ id: id(1), kind: 'connection' as const, title: 'acme', ref: 'git:azure_devops', from: null, by: null, at: AT }, { id: id(2), kind: 'connection' as const, title: 'From before', from: null, by: null, at: AT }]
    const html = render(<HandoverRequestsList client={{} as never} orgId={id(9)} items={items} onAnswered={() => undefined} />)
    expect(textOf(html)).toContain('acme · Azure DevOps, repositories')
    expect(html).toContain('aria-label="Yes, look after it: acme, Azure DevOps, repositories"')
    expect(html).toContain('aria-label="No, do not look after From before"')
  })
})
