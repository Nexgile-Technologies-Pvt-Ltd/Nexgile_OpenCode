/**
 * SGN-4.2 in the web app, the releases of a programme: what a reader is told of each project, where each number leads,
 * the words beside every sign, what stops a freeze, and what a project says in its settings.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, PROGRAMME_RELEASE_LIMITS, PROGRAMME_STOPS, RELEASE_LIMITS, type PlatformErrorCode, type ProgrammeNumbers, type ProgrammeRelease, type ProgrammeReleaseProject, type ProgrammeReleaseView, type ProjectProgrammeRelease } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { numberLinks, programmeProblem, statesWithItems, stoppedBy, stopping } from '../model'
import { csvName, ProgrammeReleaseTable } from '../ProgrammeReleasePage'
import { ProgrammeReleaseList } from '../ProgrammeReleasesPage'
import { ReleaseChoice, saidKey } from '../ReleaseChoices'
import { releaseWordFaults, StoppingList } from '../ReleaseDialogs'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-23T09:00:00.000Z'
const none = () => {}

const numbers = (over: Partial<ProgrammeNumbers> = {}): ProgrammeNumbers => ({
  phases: { approved: 2, total: 5 },
  openPoints: 3,
  items: { backlog: 1, ready: 0, blocked: 2, in_progress: 0, in_review: 0, done: 4, canceled: 0 },
  tests: { failed: 1, total: 9 },
  lateRequests: 6,
  ...over,
})
const release = (over: Partial<ProgrammeRelease> = {}): ProgrammeRelease => ({ id: id(1), programmeId: id(2), name: 'June 2027', date: '2027-06-30', note: '', state: 'planned', version: 1, createdAt: AT, createdByName: 'Kim', frozenAt: null, frozenByName: null, projects: 3, ready: 1, ...over })
const part = (n: number, over: Partial<ProgrammeReleaseProject> = {}): ProgrammeReleaseProject => ({ id: id(n), name: `Part ${n}`, key: null, myRole: null, archived: false, leftOut: false, readiness: 'none', release: null, numbers: null, mayName: false, ...over })
const view = (projects: ProgrammeReleaseProject[], over: Partial<ProgrammeReleaseView> = {}): ProgrammeReleaseView => {
  const counted = projects.filter(p => p.numbers).length
  return { release: release(), at: AT, projects, totals: numbers({ openPoints: 33 }), counted, mayManage: false, ...over }
}
const table = (v: ProgrammeReleaseView) => render(<ProgrammeReleaseTable view={v} orgSlug="acme" busy={false} onLeaveOut={none} />)
const row = (html: string, n: number) => html.split('<tr ').find(r => r.includes(`data-programme-release-project="${id(n)}"`)) ?? ''
const links = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]!.replaceAll('&amp;', '&'))

describe('where a project stands', () => {
  const open = part(11, { key: 'PAY', myRole: 'viewer', readiness: 'ready', release: { id: id(91), name: 'June', date: null, frozenAt: null }, numbers: numbers() })
  const published = part(12, { name: 'Secret <b>', readiness: 'named', release: { id: null, name: 'R2', date: null, frozenAt: null }, numbers: numbers({ openPoints: 7 }) })

  test('every number of a project the reader may open leads to the list it was counted from', () => {
    const html = row(table(view([open])), 11)
    expect(links(html)).toEqual([
      '/o/acme/specs/PAY',
      '/o/acme/specs/PAY',
      '/o/acme/specs/PAY/open-points',
      '/o/acme/specs/PAY/items?status=backlog',
      '/o/acme/specs/PAY/items?status=blocked',
      '/o/acme/specs/PAY/items?status=done',
      '/o/acme/specs/PAY/tests?result=fail',
      '/o/acme/specs/PAY/requests?show=late',
    ])
    // out loud each says what it counts, and of which project
    expect(textOf(html)).toContain('Open points, Part 11')
    expect(textOf(html)).toContain('Blocked, Part 11')
  })

  test('of a project that publishes, the numbers without a link; of one that does not, only its name and its state', () => {
    const html = table(view([open, published, part(13)]))
    expect(links(row(html, 12))).toEqual([])
    expect(textOf(row(html, 12))).toContain('Secret <b>')
    expect(textOf(row(html, 12))).toContain('2 of 5')
    expect(textOf(row(html, 12))).toContain(en('specs.programmes.readiness.named'))
    expect(row(html, 13)).toContain('data-programme-no-numbers')
    expect(textOf(row(html, 13))).toContain(en('specs.programmes.state.private'))
    expect(row(html, 13)).not.toContain('data-programme-number=')
  })

  test('of a project that keeps its numbers to itself, that a release is named, and not which: never that none is', () => {
    const cell = (readiness: ProgrammeReleaseProject['readiness']) => textOf(row(table(view([part(13, { readiness })])), 13))
    for (const readiness of ['named', 'ready', 'frozen'] as const) {
      expect(cell(readiness)).toContain('Not published')
      expect(cell(readiness)).not.toContain('None named')
    }
    expect(cell('none')).toContain('None named')
  })

  test('the last line adds up those with numbers, says how many they are, and leads nowhere', () => {
    const total = table(view([open, published, part(13)])).split('<tfoot')[1]!
    expect(total).toContain('data-programme-release-total="2"')
    expect(textOf(total)).toContain('2 projects together')
    expect(textOf(total)).toContain('33')
    expect(links(total)).toEqual([])
    expect(table(view([part(13)]))).not.toContain('<tfoot')
  })

  test('each state is told by a word, not only by its sign', () => {
    const states = [part(1), part(2, { readiness: 'named' }), part(3, { readiness: 'ready' }), part(4, { readiness: 'frozen' }), part(5, { leftOut: true, readiness: 'ready' }), part(6, { archived: true, readiness: 'ready' })]
    const html = table(view(states))
    const words = ['readiness.none', 'readiness.named', 'readiness.ready', 'readiness.frozen', 'release.leftOut', 'state.archived']
    states.forEach((p, i) => expect(textOf(row(html, i + 1))).toContain(en(`specs.programmes.${words[i]}`)))
    // archived says so, and has no numbers whoever asks
    expect(textOf(row(html, 6))).toContain(en('specs.programmes.release.archivedNumbers'))
  })

  test('of a frozen release the numbers lead to the release of the project, and points and requests are named one by one', () => {
    const frozen = part(11, { key: 'PAY', myRole: 'viewer', readiness: 'frozen', release: { id: id(91), name: 'June', date: null, frozenAt: AT }, numbers: numbers(), listed: { openPoints: ['OP-4', 'OP-9'], lateRequests: [{ id: id(77), key: 'ORD-R3' }] } })
    const html = row(table(view([frozen], { release: release({ state: 'frozen', frozenAt: AT }), mayManage: true })), 11)
    const own = `/o/acme/specs/PAY/releases/${id(91)}`
    expect(links(html)).toEqual(['/o/acme/specs/PAY', `${own}?view=approvals`, '/o/acme/specs/PAY/open-points/OP-4', '/o/acme/specs/PAY/open-points/OP-9', `${own}?view=items`, `${own}?view=items`, `${own}?view=items`, `${own}?view=tests`, `/o/acme/specs/PAY/requests/${id(77)}`])
    // in a narrow column the numbers stand below each other: each is 24 pixels high, so that a finger hits the right one
    expect(html.match(/<a [^>]*class="[^"]*min-h-6[^"]*"[^>]*>(OP-4|OP-9|ORD-R3)</g)).toHaveLength(3)
    expect(html).not.toContain('data-programme-leave-out')
    // its release was deleted since: the numbers stay, and lead nowhere
    expect(numberLinks('acme', { key: 'PAY', release: null }, true)).toMatchObject({ phases: null, tests: null })
  })

  test('only who runs the programme leaves a project out; only who runs the project is led to where its release is named', () => {
    const mine = { ...open, mayName: true }
    const reader = table(view([mine, published]))
    expect(reader).not.toContain('data-programme-leave-out')
    expect(row(reader, 11)).toContain('href="/o/acme/specs/PAY/settings/programmes"')
    expect(row(reader, 12)).not.toContain('data-programme-name-it')
    const manager = table(view([open, { ...published, leftOut: true }], { mayManage: true }))
    expect(manager).toContain(`aria-label="${en('specs.programmes.release.leaveOutOf', { name: 'Part 11' })}"`)
    expect(manager).toContain('data-programme-leave-out="in"')
  })

  test('the states of work items in their order, without those that have none', () => {
    expect(statesWithItems(numbers().items)).toEqual(['backlog', 'blocked', 'done'])
    const html = table(view([part(11, { numbers: numbers({ items: { backlog: 0, ready: 0, blocked: 0, in_progress: 0, in_review: 0, done: 0, canceled: 0 } }) })]))
    expect(textOf(html)).toContain('0 Work items, Part 11')
  })
})

describe('the releases of a programme', () => {
  const list = (items: ProgrammeRelease[], mayManage = false) => render(<ProgrammeReleaseList list={{ items, mayManage }} orgSlug="acme" projectKey="TAX" onNew={none} />)

  test('a planned one says when and how many projects are ready, a frozen one who froze it', () => {
    const html = list([release(), release({ id: id(3), name: 'March', state: 'frozen', date: null, frozenAt: AT, frozenByName: 'Kim', projects: 2, ready: 2 }), release({ id: id(4), date: null })])
    expect(links(html)[0]).toBe(`/o/acme/specs/TAX/programme/releases/${id(1)}`)
    expect(textOf(html)).toContain('1 of 3 projects are ready.')
    expect(textOf(html)).toMatch(/Frozen .* by Kim/)
    expect(textOf(html)).toContain(en('specs.programmes.releases.plannedNoDay'))
    expect(html).not.toContain('data-programme-release-new')
  })

  test('without one it says what to do, to whoever can do it', () => {
    expect(textOf(list([]))).toBe(en('specs.programmes.releases.empty'))
    expect(textOf(list([], true))).toBe(`${en('specs.programmes.releases.emptyManage')} ${en('specs.programmes.releases.new')}`)
  })
})

describe('freezing', () => {
  test('what the page knows stops it: each project by name with its own reason; one left out stops nothing', () => {
    const stops = stopping([part(1), part(2, { readiness: 'named' }), part(3, { readiness: 'ready' }), part(4, { readiness: 'frozen' }), part(5, { leftOut: true }), part(6, { archived: true, readiness: 'ready' })])
    expect(stops.map(s => [s.name, s.key])).toEqual([
      ['Part 1', 'specs.programmes.stop.noRelease'],
      ['Part 2', 'specs.programmes.stop.notReady'],
      ['Part 6', 'specs.programmes.stop.archived'],
    ])
    expect(textOf(render(<StoppingList projects={stops} />))).toContain(`Part 1 : ${en('specs.programmes.stop.noRelease')}`)
    expect(render(<StoppingList projects={[]} />)).toBe('')
  })

  test('a refusal names its projects, each reason with words of its own', () => {
    const refused = (details: unknown, code: PlatformErrorCode = 'programme_not_ready') => stoppedBy(new PlatformApiError({ code, message: 'x', requestId: 'r', status: 409, details } as never))
    const all = refused({ projects: PROGRAMME_STOPS.map((reason, i) => ({ id: id(i), name: `P${i}`, reason })) })
    expect(new Set(all.map(p => en(p.key))).size).toBe(PROGRAMME_STOPS.length)
    expect(refused({ projects: [{ id: id(1), name: 'P', reason: 'moon' }, null, 4] })).toEqual([])
    expect(refused({ projects: 'x' })).toEqual([])
    expect(refused({ projects: [{ id: id(1), name: 'P', reason: 'empty' }] }, 'conflict')).toEqual([])
  })
})

describe('the words of a release', () => {
  test('a name is needed, and neither it nor the note may be too long', () => {
    expect(releaseWordFaults({ name: '  ', date: '', note: '' })).toEqual({ name: { key: 'specs.releases.form.nameMissing' } })
    expect(Object.keys(releaseWordFaults({ name: 'x'.repeat(RELEASE_LIMITS.nameChars + 1), date: '', note: 'x'.repeat(RELEASE_LIMITS.noteChars + 1) }))).toEqual(['name', 'note'])
    expect(releaseWordFaults({ name: ' June ', date: '2027-06-30', note: ' ' })).toEqual({})
  })

  test('refusals have their own sentences', () => {
    const failed = (code: PlatformErrorCode, details?: unknown) => programmeProblem(new PlatformApiError({ code, message: 'x', requestId: 'r', status: 409, ...(details ? { details } : {}) } as never))
    expect(failed('release_name_taken')).toEqual({ key: 'specs.programmes.errors.nameTaken', field: 'name' })
    expect(failed('programme_not_ready').key).toBe('specs.programmes.errors.notReady')
    expect(failed('version_conflict').key).toBe('specs.programmes.errors.changed')
    expect(failed('limit_reached', { limit: 'programme_releases_per_programme' })).toEqual({ key: 'specs.programmes.errors.tooManyReleases', values: { count: PROGRAMME_RELEASE_LIMITS.perProgramme } })
  })

  test('the file is called what the server calls it, and nothing a header could smuggle in', () => {
    expect(csvName("attachment; filename*=UTF-8''TAX-release-June-2027.csv")).toBe('TAX-release-June-2027.csv')
    expect(csvName(`attachment; filename*=UTF-8''${encodeURIComponent('D11-release-第11次发布.csv')}`)).toBe('D11-release-第11次发布.csv')
    for (const bad of [null, '', "attachment; filename*=UTF-8''..%2F..%2Fx.csv", "attachment; filename*=UTF-8''a%0Ab.csv", "attachment; filename*=UTF-8''%E7%AC.csv", "attachment; filename*=UTF-8''x.exe"]) expect(csvName(bad)).toBe('release.csv')
  })
})

describe('what a project says in its settings', () => {
  const own = [
    { id: id(91), name: 'June', state: 'planned' as const, version: 4 },
    { id: id(92), name: 'March', state: 'frozen' as const, version: 2 },
  ]
  const asked = (over: Partial<ProjectProgrammeRelease> = {}): ProjectProgrammeRelease => ({ id: id(1), programmeId: id(2), name: 'June 2027', date: '2027-06-30', leftOut: false, readiness: 'none', projectRelease: null, ...over })
  const choice = (r: ProjectProgrammeRelease, busy = false) => render(<ul><ReleaseChoice release={r} own={own} busy={busy} problem={null} onSay={none} /></ul>)

  test('ready can only be said of a release that is named', () => {
    const html = choice(asked())
    expect(html).not.toContain('data-programme-choice-ready')
    expect(textOf(html)).toContain(en('specs.programmes.choice.noneHint'))
    const named = choice(asked({ readiness: 'named', projectRelease: { id: id(91), name: 'June', version: 4 } }))
    expect(named).toContain('data-programme-choice-ready')
    expect(named).not.toContain(' checked=""')
    expect(choice(asked({ readiness: 'ready', projectRelease: { id: id(91), name: 'June', version: 4 } }))).toContain(' checked=""')
  })

  test('what is said after a choice is what the choice then shows: a frozen release is not called not ready', () => {
    const said = (projectReleaseId: string | null, readyVersion: number | null = null) => en(saidKey(own, { projectReleaseId, readyVersion }), { name: 'June 2027' })
    expect(said(id(91))).toBe('The release for June 2027 is named, and not ready yet.')
    expect(said(id(91), 4)).toBe('The release for June 2027 is ready.')
    expect(said(id(92))).toBe('The release for June 2027 is named. It is frozen already.')
    expect(said(null)).toBe('No release is named for June 2027 any more.')
  })

  test('a release that is frozen already needs no word, and is named as such in the choice', () => {
    const html = choice(asked({ readiness: 'frozen', projectRelease: { id: id(92), name: 'March', version: 2 } }))
    expect(html).not.toContain('data-programme-choice-ready')
    expect(textOf(html)).toContain('March (frozen)')
    expect(textOf(html)).toContain(en('specs.programmes.choice.frozenHint'))
  })
})
