/**
 * SGN-4 in the web app: the programmes on the home, the projects of one as each person reads them, which projects can
 * still be taken in, what a project's settings say, and the sentence of each refusal.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, PROGRAMME_LIMITS, type PlatformErrorCode, type Programme, type ProgrammeListItem, type ProgrammeProject, type ProjectProgramme } from '@nexgile/platform-client'
import { en, listItem, project, ready, render, textOf } from '../../__tests__/fixtures'
import { ProjectChoice } from '../AddProjectsDialog'
import { programmeProblem, projectsToAdd } from '../model'
import { ProgrammeProjects } from '../ProgrammePage'
import { ProgrammesView } from '../ProgrammesBlock'
import { ProgrammeSetting } from '../ProgrammesSettings'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-23T09:00:00.000Z'
const none = () => {}

const inside = (n: number, extra: Partial<ProgrammeProject> = {}): ProgrammeProject => ({ id: id(n), name: `Part ${n}`, key: null, myRole: null, archived: false, publishes: false, addedAt: AT, ...extra })
const programme = (projects: ProgrammeProject[], mayManage = false): Programme => ({ id: id(1), projects, mayManage })
const page = (value: Programme) => render(<ProgrammeProjects programme={value} orgSlug="acme" onAdd={none} onRemove={none} />)
const row = (html: string, n: number) => html.split('<li ').find(part => part.includes(id(n))) ?? ''

describe('the projects of a programme', () => {
  const all = [
    inside(11, { key: 'PAY', myRole: 'editor', publishes: true }),
    inside(12, { name: 'Payroll <b>', publishes: true }),
    inside(13),
    inside(14, { key: 'OLD', archived: true, publishes: true }),
  ]

  test('one the person has a role on is a link with its key; of another they read the name and a word for its state', () => {
    const html = page(programme(all))
    expect(row(html, 11)).toContain('href="/o/acme/specs/PAY"')
    expect(textOf(row(html, 11))).toContain(en('specs.programmes.state.publishes'))
    expect(row(html, 12)).not.toContain('href=')
    expect(textOf(row(html, 12))).toContain('Payroll <b>')
    expect(textOf(row(html, 12))).toContain(en('specs.programmes.page.noRole'))
    expect(textOf(row(html, 13))).toContain(en('specs.programmes.state.private'))
    // archived says so, whatever it published
    expect(textOf(row(html, 14))).toContain(en('specs.programmes.state.archived'))
    expect(textOf(row(html, 14))).not.toContain(en('specs.programmes.state.publishes'))
  })

  test('only who manages it takes projects in and out; each button names its project', () => {
    const reader = page(programme(all))
    expect(reader).not.toContain('data-programme-add')
    expect(reader).not.toContain('data-programme-remove')
    const manager = page(programme(all, true))
    expect(manager).toContain('data-programme-add')
    expect(manager.match(/data-programme-remove/g)).toHaveLength(4)
    expect(manager).toContain(`aria-label="${en('specs.programmes.remove.of', { name: 'Part 13' })}"`)
  })

  test('without a project it says what to do, to whoever can do it', () => {
    expect(textOf(page(programme([], true)))).toBe(`${en('specs.programmes.page.emptyManage')} ${en('specs.programmes.add.open')}`)
    expect(textOf(page(programme([])))).toBe(en('specs.programmes.page.empty'))
  })
})

describe('the programmes on the home', () => {
  const item = (n: number, extra: Partial<ProgrammeListItem> = {}): ProgrammeListItem => ({ ...project({ id: id(n), key: `PRG${n}`, name: `Programme ${n}`, kind: 'programme' }), projectsCount: n, ...extra })
  const home = (items: ProgrammeListItem[], mayCreate: boolean, over = {}) => render(<ProgrammesView orgSlug="acme" snapshot={ready(items, over)} mayCreate={mayCreate} onRetry={none} />)

  test('each opens on its projects and says how many it has', () => {
    const html = home([item(1), item(2)], false)
    expect(html).toContain('href="/o/acme/specs/PRG1/programme"')
    expect(textOf(html)).toContain(en('specs.programmes.projectsCount_one', { count: 1 }))
    expect(textOf(html)).toContain(en('specs.programmes.projectsCount_other', { count: 2 }))
    expect(html).not.toContain('data-new-programme')
  })

  test('without one, only somebody who may make one reads about them', () => {
    expect(home([], true)).toContain('data-new-programme')
    expect(home([], false)).toBe('')
    expect(home([item(1)], true)).toContain('data-new-programme')
  })

  test('a failed read says so', () => {
    expect(home([], false, { error: new TypeError('x') })).toContain('role="alert"')
  })
})

describe('taking projects in', () => {
  const mine = [listItem({ id: id(21), key: 'PAY', name: 'Payments' }), listItem({ id: id(22), key: 'BIL', name: 'Billing' }), listItem({ id: id(23), key: 'CHK', name: 'Checkout' })]

  test('those inside are left out, the rest by name, the filter reads name and key', () => {
    const names = (inside: { id: string }[], filter = '') => projectsToAdd(mine, inside, filter).map(p => p.name)
    expect(names([])).toEqual(['Billing', 'Checkout', 'Payments'])
    expect(names([{ id: id(22) }])).toEqual(['Checkout', 'Payments'])
    expect(names([], ' pay ')).toEqual(['Payments'])
    expect(names([], 'chk')).toEqual(['Checkout'])
    expect(names([], 'zzz')).toEqual([])
  })

  const choice = (projects: typeof mine, value: Programme, filter = '') => render(<ProjectChoice programme={value} projects={ready(projects)} chosen={new Set([id(21)])} filter={filter} busy={false} onFilter={none} onChoose={none} />)

  test('the list says when there is nothing left, and when nothing matches', () => {
    expect(textOf(choice(mine, programme(mine.map((_, i) => inside(21 + i)))))).toContain(en('specs.programmes.add.none'))
    expect(textOf(choice(mine, programme([]), 'zzz'))).toContain(en('specs.programmes.add.noMatch'))
    expect(choice(mine, programme([])).match(/ checked=""/g)).toHaveLength(1)
  })

  test('a filter comes with many projects only', () => {
    expect(choice(mine, programme([]))).not.toContain('type="search"')
    const many = Array.from({ length: 9 }, (_, i) => listItem({ id: id(30 + i), key: `P${i}`, name: `P ${i}` }))
    expect(choice(many, programme([]))).toContain('type="search"')
  })
})

describe('a project\'s settings', () => {
  const entry = (extra: Partial<ProjectProgramme> = {}): ProjectProgramme => ({ id: id(1), name: 'Tax 2027', key: null, publishes: false, addedByName: 'Kim', addedAt: AT, ...extra })
  const setting = (p: ProjectProgramme, busy = false) => render(<ul><ProgrammeSetting programme={p} orgSlug="acme" busy={busy} problem={null} onPublish={none} onLeave={none} /></ul>)

  test('nothing is published until somebody says so; the programme is a link only to those who can open it', () => {
    const html = setting(entry())
    expect(html).toContain('data-programme-publish="false"')
    expect(html).not.toContain(' checked=""')
    expect(html).not.toContain('href=')
    expect(textOf(html)).toContain('Added by Kim')
    const known = setting(entry({ key: 'TAX', publishes: true, addedByName: null }))
    expect(known).toContain('href="/o/acme/specs/TAX/programme"')
    expect(known).toContain(' checked=""')
    expect(textOf(known)).not.toContain('Added by')
  })

  test('while a change is on its way the project cannot leave, and the box keeps the keyboard', () => {
    const html = setting(entry(), true)
    expect(html.match(/ disabled=""/g)).toHaveLength(1)
    expect(html).toContain('aria-disabled="true"')
  })
})

describe('refusals', () => {
  const failed = (code: PlatformErrorCode, status: number, details?: unknown) => programmeProblem(new PlatformApiError({ code, message: 'x', requestId: 'r', status, ...(details ? { details } : {}) } as never))

  test('each limit has its number, a project that cannot be taken in its own sentence', () => {
    expect(failed('limit_reached', 422, { limit: 'programmes_per_org', max: 7 })).toEqual({ key: 'specs.programmes.errors.tooMany', values: { count: 7 } })
    expect(failed('limit_reached', 422, { limit: 'projects_per_programme' })).toEqual({ key: 'specs.programmes.errors.tooManyProjects', values: { count: PROGRAMME_LIMITS.projects } })
    expect(failed('validation_failed', 400, [{ path: 'body.projectId', message: 'x' }]).key).toBe('specs.programmes.errors.notYours')
    expect(failed('forbidden', 403).key).not.toContain('programmes')
  })
})
