/**
 * SGN-8 in the web app: what the form starts with, what it refuses before it is sent, what it sends, the sentence of
 * each refusal, and the list as the person, the deputy and an Owner read it.
 */
import { describe, expect, test } from 'bun:test'
import { ChangeSpecDeputyBody, DEPUTY_LIMITS, PlatformApiError, SetSpecDeputyBody, SpecDeputy, type Member, type PlatformErrorCode } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import type { PeopleLoad } from '../../components/PersonPicker'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { DeputyList } from '../DeputiesBlock'
import { DeputyForm, MissingRoles, type DeputyFormProps } from '../DeputyDialog'
import { changeBodyOf, dayIn, daysAfter, deputyProblem, draftOf, faultsOf, listed, seenOf, setBodyOf, type DeputyDraft } from '../model'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const person = (n: number, name: string): Member => ({ userId: id(n), displayName: name, email: null, role: 'editor', joinedAt: '2026-12-01T00:00:00.000Z' }) as Member
const [KIM, DANA, OLIVIA] = [person(1, 'Kim Example'), person(2, 'Dana Example'), person(3, 'Olivia Owner')]
const CHECKOUT = { id: id(50), key: 'CHK', name: 'Checkout' }
const NOW = Date.parse('2027-01-05T12:00:00Z')
const brief = ({ userId, displayName }: Member) => ({ userId, displayName })
const entry = (extra: Partial<SpecDeputy> = {}): SpecDeputy => SpecDeputy.parse({ id: id(90), person: brief(KIM), deputy: brief(DANA), from: '2027-01-05', until: '2027-01-25', timeZone: 'UTC', state: 'now', projects: null, otherProjects: 0, missing: [], setBy: null, mayChange: true, mayEnd: true, ...extra })
const draft = (extra: Partial<DeputyDraft> = {}): DeputyDraft => ({ person: KIM, deputy: DANA, from: '2027-01-05', until: '2027-01-25', timeZone: 'UTC', where: 'all', projects: [], ...extra })
const faults = (extra: Partial<DeputyDraft>) => Object.fromEntries(Object.entries(faultsOf(draft(extra), NOW)).map(([field, fault]) => [field, fault.key.replace('specs.deputies.errors.', '')]))

describe('the form', () => {
  test('starts today for two weeks, for oneself, in all projects; in a project with nobody chosen, there alone', () => {
    const mine = draftOf(null, { kind: 'mine' }, KIM, NOW)
    expect(mine).toMatchObject({ person: { userId: KIM.userId }, deputy: null, where: 'all', projects: [] })
    expect(mine.from).toBe(dayIn(mine.timeZone, NOW))
    expect(mine.until).toBe(daysAfter(mine.from, 13))
    expect(draftOf(null, { kind: 'project', project: CHECKOUT }, KIM, NOW)).toMatchObject({ person: null, deputy: null, where: 'chosen', projects: [CHECKOUT.id] })
    expect(draftOf(null, { kind: 'org' }, KIM, NOW)).toMatchObject({ person: null, where: 'all' })
    expect(draftOf(entry({ projects: [CHECKOUT], timeZone: 'Asia/Kolkata' }), { kind: 'org' }, OLIVIA, NOW)).toMatchObject({ person: { userId: KIM.userId }, deputy: { userId: DANA.userId }, from: '2027-01-05', until: '2027-01-25', timeZone: 'Asia/Kolkata', where: 'chosen', projects: [CHECKOUT.id] })
  })

  test('which day it is depends on the time zone', () => {
    const late = Date.parse('2027-01-05T23:30:00Z')
    expect(['UTC', 'Asia/Kolkata', 'Pacific/Kiritimati', 'America/New_York'].map((zone) => dayIn(zone, late))).toEqual(['2027-01-05', '2027-01-06', '2027-01-06', '2027-01-05'])
    expect(dayIn('Asia/Kolkata', Date.parse('2026-12-31T18:30:00Z'))).toBe('2027-01-01')
    expect([daysAfter('2028-02-28', 1), daysAfter('2026-12-31', 1), daysAfter('2027-03-28', 1)]).toEqual(['2028-02-29', '2027-01-01', '2027-03-29'])
  })

  test('says what has to be put right first', () => {
    expect(faults({})).toEqual({})
    expect(faults({ person: null, deputy: null })).toEqual({ person: 'person', deputy: 'deputy' })
    expect(faults({ deputy: KIM })).toEqual({ deputy: 'same' })
    expect(faults({ from: '', until: '' })).toEqual({ from: 'day', until: 'day' })
    expect(faults({ from: '2027-01-26' })).toEqual({ until: 'beforeFirst' })
    expect(faults({ from: '2027-01-01', until: '2027-01-04' })).toEqual({ until: 'over' })
    // one day alone, today, and a time that has begun
    expect(faults({ until: '2027-01-05' })).toEqual({})
    expect(faults({ from: '2026-12-20', until: '2027-01-05' })).toEqual({})
    // still the 5th in New York while it is the 6th in India
    expect(Object.keys(faultsOf(draft({ from: '2027-01-05', until: '2027-01-05', timeZone: 'Asia/Kolkata' }), Date.parse('2027-01-05T19:00:00Z')))).toEqual(['until'])
    expect(faultsOf(draft({ from: '2027-01-05', until: '2027-01-05', timeZone: 'America/New_York' }), Date.parse('2027-01-05T19:00:00Z'))).toEqual({})
    expect(faults({ from: '2027-01-05', until: daysAfter('2027-01-05', DEPUTY_LIMITS.days - 1) })).toEqual({})
    expect(faults({ from: '2027-01-05', until: daysAfter('2027-01-05', DEPUTY_LIMITS.days) })).toEqual({ until: 'tooLong' })
    expect(faults({ from: daysAfter('2027-01-05', DEPUTY_LIMITS.aheadDays + 1), until: '2028-06-01' })).toEqual({ from: 'tooFar' })
    expect(faults({ where: 'chosen' })).toEqual({ projects: 'pickProject' })
    expect(faults({ where: 'chosen', projects: Array.from({ length: DEPUTY_LIMITS.projects + 1 }, (_, n) => id(n)) })).toEqual({ projects: 'tooManyProjects' })
  })

  test('sends what the server takes: the person only when it is somebody else', () => {
    const own = setBodyOf(draft(), KIM.userId)
    expect(own).toEqual({ deputyUserId: DANA.userId, from: '2027-01-05', until: '2027-01-25', timeZone: 'UTC', projectIds: null })
    expect(setBodyOf(draft({ where: 'chosen', projects: [CHECKOUT.id] }), OLIVIA.userId)).toMatchObject({ userId: KIM.userId, projectIds: [CHECKOUT.id] })
    for (const body of [own, setBodyOf(draft(), OLIVIA.userId)]) expect(SetSpecDeputyBody.safeParse(body).success).toBe(true)
  })

  test('a change sends only what changed, and nothing when nothing did', () => {
    expect(changeBodyOf(draft(), entry())).toBeNull()
    expect(changeBodyOf(draft({ until: '2027-02-01' }), entry())).toEqual({ until: '2027-02-01' })
    expect(changeBodyOf(draft({ deputy: OLIVIA, timeZone: 'Asia/Kolkata' }), entry())).toEqual({ deputyUserId: OLIVIA.userId, timeZone: 'Asia/Kolkata' })
    expect(changeBodyOf(draft({ where: 'chosen', projects: [CHECKOUT.id] }), entry())).toEqual({ projectIds: [CHECKOUT.id] })
    expect(changeBodyOf(draft({ where: 'chosen', projects: [CHECKOUT.id] }), entry({ projects: [CHECKOUT] }))).toBeNull()
    const all = changeBodyOf(draft(), entry({ projects: [CHECKOUT] }))!
    expect(all).toEqual({ projectIds: null })
    expect(ChangeSpecDeputyBody.safeParse(all).success).toBe(true)
  })

  test('a change says what the form showed of the entry; of projects that the reader does not see, nothing is said (#2523)', () => {
    expect(seenOf(entry())).toEqual({ deputyUserId: entry().deputy.userId, from: entry().from, until: entry().until, timeZone: entry().timeZone, projectIds: null })
    expect(seenOf(entry({ projects: [CHECKOUT] })).projectIds).toEqual([CHECKOUT.id])
    expect(seenOf(entry({ projects: [CHECKOUT], otherProjects: 2 }))).not.toHaveProperty('projectIds')
    expect(ChangeSpecDeputyBody.safeParse({ until: '2027-02-01', was: seenOf(entry()) }).success).toBe(true)
  })

  const people: PeopleLoad = { status: 'ready', value: { people: [KIM, DANA, OLIVIA], truncated: false } }
  const form = (extra: Partial<DeputyFormProps> = {}) => render(<DeputyForm client={{ call: () => new Promise(() => {}) } as unknown as SpecsClient} orgId={id(7)} scope={{ kind: 'mine' }} isNew people={people} draft={draft()} faults={{}} problem={null} busy={false} onChange={() => undefined} {...extra} />)

  test('who stands in can be typed at once, also while the people are read, so that the dialog opens on this field', () => {
    const field = (status: PeopleLoad) => /<input[^>]*data-person-input[^>]*>/.exec(form({ people: status }))![0]
    expect(field({ status: 'loading' })).not.toContain('disabled')
    expect(form({ people: { status: 'loading' } })).not.toContain(en('specs.members.noMatch'))
    expect(field({ status: 'error' } as PeopleLoad)).toContain('disabled')
  })


  test('asks who is away only for somebody else, and in a project not where', () => {
    expect(textOf(form())).not.toContain('Who is away')
    const org = form({ scope: { kind: 'org' } })
    expect(textOf(org)).toContain('Who is away')
    expect(textOf(org)).toContain('In all projects, also in new ones')
    const project = form({ scope: { kind: 'project', project: CHECKOUT } })
    expect(textOf(project)).toContain('Only in Checkout.')
    expect(project).not.toContain('data-deputy-where=')
    // changing one: the person stays, and where can change also from a project's page
    const change = form({ scope: { kind: 'project', project: CHECKOUT }, isNew: false })
    expect(textOf(change)).not.toContain('Who is away')
    expect(change).toContain('data-deputy-where="all"')
  })

  test('each fault is under its field, also one the server found', () => {
    const html = form({ faults: faultsOf(draft({ deputy: null, until: '2027-01-01' }), NOW), problem: { key: 'specs.deputies.errors.projects', at: 'projects' } })
    for (const words of ['Choose who stands in.', 'The last day cannot be before the first.', 'The person who is away has no role in one of these projects. Choose others.']) expect(textOf(html)).toContain(words)
    expect((html.match(/role="alert"/g) ?? []).length).toBe(3)
    expect((html.match(/aria-invalid="true"/g) ?? []).length).toBe(2)
  })
})

describe('what was refused', () => {
  const refused = (code: PlatformErrorCode, status: number, details?: unknown) => deputyProblem(new PlatformApiError({ code, message: code, status, ...(details === undefined ? {} : { details }) }))

  test('a role that is too low: each project with the role there and the one it takes', () => {
    const missing = [{ project: CHECKOUT, needs: 'admin', has: 'viewer' }, { project: { id: id(51), key: 'PAY', name: 'Payments' }, needs: 'editor', has: null }]
    const problem = refused('deputy_role_missing', 422, { missing: [...missing, { project: 'nonsense' }] })
    expect(problem.key).toBe('specs.deputies.errors.roleMissing')
    expect(textOf(render(<MissingRoles missing={problem.missing!} />))).toBe('Checkout: has the role Viewer, needs Admin Payments: has no role, needs Editor')
    expect(refused('deputy_role_missing', 422).missing).toEqual([])
  })

  test('every refusal has its own sentence', () => {
    const cases: Array<[ReturnType<typeof refused>, string]> = [
      [refused('conflict', 409, { reason: 'deputy_overlaps' }), 'overlaps'],
      [refused('limit_reached', 422, { limit: 'deputies_per_person', max: 20 }), 'tooMany'],
      [refused('not_org_member', 422), 'left'],
      [refused('not_found', 404), 'gone'],
      [refused('forbidden', 403), 'notAllowed'],
      [refused('validation_failed', 400, [{ path: 'body.projectIds.0', message: 'x' }]), 'projects'],
      [refused('validation_failed', 400, [{ path: 'until', message: 'x' }]), 'day'],
    ]
    for (const [problem, key] of cases) {
      expect(problem.key).toBe(`specs.deputies.errors.${key}`)
      expect(en(problem.key, problem.values)).not.toBe(problem.key)
    }
    expect(cases[1]![0].values).toEqual({ count: 20 })
    expect(cases[5]![0].at).toBe('projects')
    expect(refused('feature_disabled', 403).key).toBe('specs.project.errors.disabled')
  })
})

describe('the list', () => {
  const list = (items: SpecDeputy[], me = KIM.userId) => render(<DeputyList items={items} me={me} empty="Nobody." onChange={() => undefined} onEnd={() => undefined} />)

  test('reads for the person, the deputy and an Owner', () => {
    expect(textOf(list([entry()]))).toContain('Dana Example stands in for you Since Jan 5, 2027, until Jan 25, 2027')
    expect(textOf(list([entry()], DANA.userId))).toContain('You stand in for Kim Example')
    const owner = list([entry({ state: 'later', projects: [CHECKOUT], otherProjects: 2, setBy: brief(OLIVIA), timeZone: 'Pacific/Kiritimati' })], OLIVIA.userId)
    expect(textOf(owner)).toContain('Dana Example stands in for Kim Example From Jan 5, 2027 until Jan 25, 2027 (Pacific/Kiritimati time) In Checkout and in 2 projects that you cannot open Set by Olivia Owner')
    expect(textOf(list([]))).toBe('Nobody.')
  })

  test('only what the reader may do is offered; the deputy may end it', () => {
    expect(list([entry({ mayChange: false, mayEnd: false })])).not.toContain('<button')
    const deputy = list([entry({ mayChange: false })], DANA.userId)
    expect(deputy).not.toContain('data-deputy-change')
    expect(deputy).toContain('aria-label="End now: Dana Example for Kim Example"')
  })

  test('where the role is too low the entry says so', () => {
    expect(textOf(list([entry({ missing: [{ project: CHECKOUT, needs: 'admin', has: 'editor' }] })]))).toContain('Dana Example cannot approve for Kim Example here, because the role is too low: Checkout: has the role Editor, needs Admin')
  })

  test("an owner's own list in the account leaves out everybody else's", () => {
    const other = entry({ id: id(91), person: brief(OLIVIA) })
    expect(listed([entry(), other], { kind: 'mine' }, KIM.userId).map((d) => d.id)).toEqual([id(90)])
    expect(listed([entry(), other], { kind: 'mine' }, DANA.userId)).toHaveLength(2)
    expect(listed([entry(), other], { kind: 'org' }, KIM.userId)).toHaveLength(2)
  })
})
