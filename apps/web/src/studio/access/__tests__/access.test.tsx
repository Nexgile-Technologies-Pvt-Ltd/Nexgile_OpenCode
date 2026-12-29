/**
 * Who may see and change a project (ORG-1), without a browser: the words for each refusal, a row of the list for each kind of who, and which
 * answer counts when several are on their way. In the browser: apps/web/e2e/studio/members.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { PlatformApiError, StudioAccessEntry, STUDIO_PROJECT_RIGHTS, type MemberStanding, type PlatformErrorCode, type StudioProjectRight } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { AccessStore, readParts } from '../access-store'
import { aboutWho, accessProblem, MAY, mayInProject, MEANS, nameOfWho, RIGHT, ROLE, sinceWords } from '../access-words'
import { Row } from '../MembersView'

setupI18n()
const t = i18n.t.bind(i18n)
const words = en as Record<string, string>
const text = (html: string) => html.replaceAll(/<[^>]+>/g, ' ').replaceAll('&#x27;', "'").replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')

const AT = '2026-12-03T10:00:00.000Z'
const ID = '0198a000-0000-7000-8000-000000000001'
const person = { kind: 'person' as const, id: ID, name: 'Eddie Editor', email: 'editor@acme.test', role: 'editor' as const }
const entry = (more: object = {}): StudioAccessEntry => StudioAccessEntry.parse({ id: ID, who: person, may: 'change', roleForbids: [], how: 'added', reason: null, at: AT, by: { id: ID, name: 'Olivia Owner' }, ...more })
const row = (of: StudioAccessEntry, mayManage = true) =>
  renderToStaticMarkup(<I18nextProvider i18n={i18n}><table><tbody><Row entry={of} mayManage={mayManage} isBusy={false} onChange={() => {}} onTake={() => {}} /></tbody></table></I18nextProvider>)

describe('the words', () => {
  test('each right has its three texts, and each role its name', () => {
    for (const table of [RIGHT, MAY, MEANS]) {
      expect(Object.keys(table)).toEqual([...STUDIO_PROJECT_RIGHTS])
      expect(new Set(Object.values(table).map((key) => words[key])).size).toBe(4)
      for (const key of Object.values(table)) expect(words[key], key).toBeTruthy()
    }
    for (const key of Object.values(ROLE)) expect(words[key], key).toBeTruthy()
  })
  test('a person without a name is their address, once', () => {
    expect([nameOfWho(person), aboutWho(t, person)]).toEqual(['Eddie Editor', 'editor@acme.test'])
    const nameless = { ...person, name: '' }
    expect([nameOfWho(nameless), aboutWho(t, nameless)]).toEqual(['editor@acme.test', ''])
  })
  test('a group says how many people it has, and where it comes from', () => {
    const group = { kind: 'group' as const, id: ID, name: 'Support', people: 1 }
    expect([1, 1240].map((people) => aboutWho(t, { ...group, people }))).toEqual(['group, 1 person', 'group, 1,240 people'])
    expect([1, 0].map((people) => aboutWho(t, { ...group, kind: 'directory', people }))).toEqual(['group from the directory, 1 person', 'group from the directory, 0 people'])
  })
  test('since when, and by whom', () => {
    const at = (how: StudioAccessEntry['how'], by: StudioAccessEntry['by'] = { id: ID, name: 'Olivia Owner' }) => sinceWords(t, { how, at: AT, by })
    expect(at('made')).toBe('Dec 3, 2026, made it')
    expect(at('added')).toBe('Dec 3, 2026, Olivia Owner')
    expect(at('took')).toBe('Dec 3, 2026, gave themselves access')
    // whoever added them has left
    expect(at('added', null)).toBe('Dec 3, 2026')
  })
})

describe('why it was refused', () => {
  const said = (code: PlatformErrorCode, status: number, details: Record<string, unknown> = {}) => {
    const problem = accessProblem(t, new PlatformApiError({ status, code, message: 'The words of the service', details }))
    return { ...problem, text: t(problem.key, problem.values) as string }
  }
  test('each reason has a sentence of its own, never that of the service', () => {
    const reasons = ['changed_meanwhile', 'already_there', 'last_manager', 'name_taken', 'from_directory']
    const all = [...reasons.map((reason) => said('conflict', 409, { reason })), said('not_found', 404, { reason: 'who_not_found' })]
    for (const one of all) {
      expect(one.isRefusal).toBe(true)
      expect(one.text).not.toMatch(/The words of the service|studio\.|\{\{/)
    }
    expect(new Set(all.map((one) => one.text)).size).toBe(all.length)
    // a row that somebody else took away meanwhile is a change like any other
    expect(said('not_found', 404, { reason: 'entry_gone' }).key).toBe('studio.access.refused.meanwhile')
  })
  test('the last manager of several projects: named, and how many more there are', () => {
    const projects = [{ id: ID, title: 'Refunds' }, { id: ID, title: 'Invoices' }]
    expect(said('conflict', 409, { reason: 'last_manager', projects, total: 2 }).text).toBe('Nobody would manage “Refunds” and “Invoices” any more. Give another person the right to manage that first.')
    expect(said('conflict', 409, { reason: 'last_manager', projects, total: 1202 }).text).toContain('“Refunds”, “Invoices”, and 1,200 more')
  })
  test('a limit says its number, and anything else is said as everywhere in Studio', () => {
    expect(said('limit_reached', 422, { limit: 'studio_access_entries', max: 1000 }).text).toContain('1,000 people and groups')
    expect(said('limit_reached', 422, { limit: 'org_groups', max: 2000 }).text).toContain('2,000 groups')
    expect(said('limit_reached', 422, { limit: 'org_group_people', max: 5000 }).text).toContain('5,000 people')
    expect(said('internal', 500).isRefusal).toBeUndefined()
    expect(said('forbidden', 403, { reason: 'project_right' }).key).toBe('studio.errors.projectRight')
  })
})

describe('a row of the list', () => {
  test('who manages the project can change it and take it away; anybody else reads it', () => {
    const [manager, reader] = [row(entry()), row(entry(), false)]
    expect(text(manager)).toContain('Eddie Editor editor@acme.test')
    expect(manager).toContain('aria-label="What Eddie Editor may do"')
    expect(manager).toContain('aria-label="Take away the access of Eddie Editor"')
    expect(manager).toMatch(/<option value="change" selected="">/)
    expect(reader).not.toMatch(/<select|<button/)
    expect(text(reader)).toContain('Change it Dec 3, 2026, Olivia Owner')
  })
  test('a role that allows less than the right says so', () => {
    const viewer = row(entry({ who: { ...person, role: 'viewer' }, may: 'manage', roleForbids: ['change', 'release', 'manage'] }))
    expect(text(viewer)).toContain('Their role, Viewer, does not allow this: Change it, Approve releases, and Manage the project.')
    expect(row(entry())).not.toContain('data-role-forbids')
  })
  test('whoever let themselves in shows why, and what somebody typed stays text', () => {
    const took = row(entry({ who: { ...person, name: '<b>Ada</b> \u202Eevil' }, how: 'took', reason: 'The <i>auditor</i> asked' }))
    expect(took).not.toMatch(/<b>|<i>/)
    expect(text(took)).toContain('“The <i>auditor</i> asked”')
    expect(text(took)).toContain('gave themselves access')
  })
})

test('the role and the right on the project both have to allow something', () => {
  const as = (role: MemberStanding['role']): MemberStanding => ({ role, specialRoles: [], ownRole: null }) as unknown as MemberStanding
  const shut = (may: StudioProjectRight) => ({ access: 'people' as const, may })
  expect(mayInProject(as('editor'), shut('look'), 'studio.package.edit')).toBe(false)
  expect(mayInProject(as('editor'), shut('change'), 'studio.package.edit')).toBe(true)
  expect(mayInProject(as('viewer'), shut('manage'), 'studio.package.edit')).toBe(false)
  expect(mayInProject(as('owner'), shut('look'), 'studio.release.approve')).toBe(false)
  expect(mayInProject(as('editor'), shut('manage'), 'studio.release.approve')).toBe(false)
  expect(mayInProject(as('owner'), shut('release'), 'studio.release.approve')).toBe(true)
})

describe('which answer counts', () => {
  const later = () => {
    const answers: Array<{ give(value: string): void; fail(error: unknown): void }> = []
    const store = new AccessStore<string>(() => new Promise((give, fail) => { answers.push({ give, fail }) }))
    return { store, answers, shown: () => store.getSnapshot().value }
  }
  test('the one to the last question, also when an older one comes after it', async () => {
    const { store, answers, shown } = later()
    const reads = [store.read(), store.read()]
    answers[1]!.give('new')
    answers[0]!.give('old')
    await Promise.all(reads)
    expect([shown(), store.getSnapshot().reading]).toEqual(['new', false])
  })
  test('what a change gave is not overwritten by a read that began before it, or during it', async () => {
    const { store, answers, shown } = later()
    const before = store.read()
    let done = (_: string) => {}
    const change = store.act(() => new Promise<string>((give) => { done = give }))
    const during = store.read()
    done('changed')
    await change
    for (const answer of answers) answer.give('of before')
    await Promise.all([before, during])
    expect(shown()).toBe('changed')
  })
  test('a change without an answer reads again; a refused one is thrown and changes nothing', async () => {
    const { store, answers, shown } = later()
    const change = store.act(async () => undefined)
    await Promise.resolve()
    answers[0]!.give('read again')
    await change
    expect(shown()).toBe('read again')
    await expect(store.act(() => Promise.reject(new Error('no')))).rejects.toThrow('no')
    expect(shown()).toBe('read again')
  })
  test('a read that fails keeps what is there, with the error', async () => {
    const { store, answers } = later()
    const first = store.read()
    answers[0]!.give('there')
    await first
    const second = store.read()
    answers[1]!.fail('gone')
    await second
    expect(store.getSnapshot()).toEqual({ value: 'there', error: 'gone', reading: false })
  })
})

describe('a list of people in parts of two, while others change it', () => {
  const reader = (list: string[], then: Record<number, () => void> = {}) => {
    let asked = 0
    return async (count: number) => {
      const { items } = await readParts(async (part) => {
        then[++asked]?.()
        return { people: list.slice(part * 2, part * 2 + 2), total: list.length }
      }, ({ people }) => people, count)
      return `${items.join('')} ${asked}`
    }
  }

  test('reads as many parts as somebody asked for, and none behind the end', async () => {
    expect(await reader([...'abcde'])(2)).toBe('abcd 2')
    expect(await reader([...'abcde'])(9)).toBe('abcde 3')
    expect(await reader([])(3)).toBe(' 1')
  })

  test('somebody leaves the first part, or comes into it, while the second one is on its way: nobody is missing, and nobody stands there twice', async () => {
    const [less, more] = [[...'abcde'], [...'bcde']]
    expect(await reader(less, { 2: () => less.shift() })(2)).toBe('bcde 4')
    expect(await reader(more, { 2: () => more.unshift('a') })(2)).toBe('abcd 4')
  })

  test('a list that never stands still is shown all the same', async () => {
    const list = [...'abcdef']
    const read = await reader(list, Object.fromEntries(Array.from({ length: 50 }, (_, at) => [at + 2, () => list.push('x')])))(3)
    expect(read).toBe('abcdef 9')
  })
})
