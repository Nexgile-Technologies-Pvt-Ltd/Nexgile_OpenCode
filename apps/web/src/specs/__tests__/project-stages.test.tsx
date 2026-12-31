/**
 * SHL-2: the five numbers of a project's home without a browser: the words, the bar and the address of each cell in each state
 * (not used, not counted, nothing done, some, all, more than 9,999), what a person without a right to a part gets, and the lines
 * and choices of the list behind a number.
 */
import { describe, expect, test } from 'bun:test'
import type { ProjectStageRow, ProjectStages } from '@nexgile/platform-client'
import { PART_PAGES, OpenPagesContext } from '../areas/places'
import { StageList, type StageListProps } from '../home/StageListPage'
import { barOf, FAILED_STAGES, showOf, STAGE_FILTERS, stageCells, stageRowWords, STAGES } from '../home/stages'
import { StagesRow } from '../home/StagesRow'
import { matchSpecsRoute, stageListPath } from '../paths'
import { en, render, textOf } from './fixtures'

const PLACE = { orgSlug: 'acme', projectKey: 'SHOP' }
const noop = () => {}

const counted = (total: number, done: number, waiting: number) => ({ state: 'counted' as const, total, done, waiting })
const TARGET: ProjectStages = {
  requirements: counted(11, 9, 2),
  designs: counted(9, 6, 1),
  work: { ...counted(22, 14, 1), inProgress: 3 },
  tests: counted(38, 31, 7),
  feedback: { ...counted(5, 2, 3), growing: 2 },
}
const UNUSED: ProjectStages = { requirements: { state: 'unused' }, designs: { state: 'unused' }, work: { state: 'unused' }, tests: { state: 'unused' }, feedback: { state: 'unused' } }

/** What each cell says, as a person reads it: the number, its words, the line in grey. */
const said = (stages: ProjectStages) =>
  Object.fromEntries(stageCells(stages, PLACE).map((c) => [c.stage, [c.number, c.words && en(c.words.key, c.words.values), c.note && en(c.note.key, c.note.values)].filter((s) => s !== null).join(' | ')]))
const hrefs = (stages: ProjectStages, pages: Parameters<typeof stageCells>[2] = null) => Object.fromEntries(stageCells(stages, PLACE, pages).map((c) => [c.stage, c.href]))
const row = (stages: ProjectStages | null, props: Partial<Parameters<typeof StagesRow>[0]> = {}) => render(<StagesRow stages={stages} place={PLACE} retrying={false} onRetry={noop} {...props} />)

describe('DPH-6: how complete the features are, below the numbers', () => {
  const depth = (over: Partial<NonNullable<Parameters<typeof StagesRow>[0]['depth']>>) => ({ features: 9, requirements: 163, criteria: 1_204, open: 0, unchecked: 0, ...over })
  const line = (of: Parameters<typeof StagesRow>[0]['depth']) => {
    const html = row(TARGET, { depth: of })
    const link = /<a [^>]*data-depth-link[^>]*>.*?<\/a>/.exec(html)?.[0] ?? null
    return link && [textOf(link).replace(' :', ':').trim(), /href="([^"]+)"/.exec(link)?.[1]]
  }
  test('the numbers of the Features page in one line, which leads there', () => {
    expect(line(depth({ open: 42, unchecked: 7 }))).toEqual(['How complete the features are: 163 requirements, 1,204 criteria, 42 cases without an answer', '/o/acme/specs/SHOP/features?only=open'])
    expect(line(depth({ requirements: 1, criteria: 1, open: 1 }))![0]).toBe('How complete the features are: 1 requirement, 1 criterion, 1 case without an answer')
    expect(line(depth({ unchecked: 9 }))).toEqual(['How complete the features are: 163 requirements, 1,204 criteria, cases not checked yet', '/o/acme/specs/SHOP/features'])
    expect(line(depth({}))![0]).toBe('How complete the features are: 163 requirements, 1,204 criteria, every case has an answer')
    expect(line(depth({ requirements: 0, criteria: 0 }))![0]).toBe('How complete the features are: no requirement is written yet')
    // beside "1 of 1 page written": the requirements of a change are there, and only no feature is
    expect(line(depth({ features: 0, requirements: 0, criteria: 0 }))![0]).toBe('How complete the features are: no feature is described yet')
  })
  test('its place is kept while it is counted; it is not there with the switch off, or for who cannot open the features', () => {
    expect(line(null)![0]).toBe('How complete the features are:')
    expect(line(undefined)).toBeNull()
    expect(render(<OpenPagesContext.Provider value={PART_PAGES}><StagesRow stages={TARGET} place={PLACE} retrying={false} onRetry={noop} depth={depth({ open: 2 })} /></OpenPagesContext.Provider>).includes('data-depth-link')).toBe(PART_PAGES.has('features'))
  })
})

describe('the words of the five numbers', () => {
  test('as the target picture has them', () => {
    expect(said(TARGET)).toEqual({
      requirements: '9 | of 11 pages written | 2 have open flags',
      designs: '6 | of 9 agreed | 1 no longer matches',
      work: '14 | of 22 done | 3 in progress, 1 blocked',
      tests: '31 | of 38 criteria | 7 criteria have no test',
      feedback: '5 | new this week | 2 themes grow',
    })
    expect(stageCells(TARGET, PLACE).map((c) => c.bar)).toEqual([81, 66, 63, 81, 40])
  })

  test('one of a kind, and nothing that waits: no line in grey', () => {
    const one: ProjectStages = { requirements: counted(1, 0, 1), designs: counted(3, 1, 2), work: { ...counted(1, 0, 0), inProgress: 1 }, tests: counted(1, 0, 1), feedback: { ...counted(1, 0, 1), growing: 1 } }
    expect(said(one)).toEqual({
      requirements: '0 | of 1 page written | 1 has open flags',
      designs: '1 | of 3 agreed | 2 no longer match',
      work: '0 | of 1 done | 1 in progress',
      tests: '0 | of 1 criterion | 1 criterion has no test',
      feedback: '1 | new this week | 1 theme grows',
    })
    const all: ProjectStages = { requirements: counted(4, 4, 0), designs: counted(2, 2, 0), work: { ...counted(3, 3, 0), inProgress: 0 }, tests: counted(9, 9, 0), feedback: { ...counted(0, 0, 0), growing: 0 } }
    expect(said(all)).toEqual({ requirements: '4 | of 4 pages written', designs: '2 | of 2 agreed', work: '3 | of 3 done', tests: '9 | of 9 criteria', feedback: '0 | new this week' })
    // nothing came this week: no bar of nothing
    expect(stageCells(all, PLACE).map((c) => c.bar)).toEqual([100, 100, 100, 100, null])
    expect(said({ ...all, work: { ...counted(3, 2, 1), inProgress: 0 } }).work).toBe('2 | of 3 done | 1 blocked')
  })

  test('designs of which somebody decided what is right: said once none is left that nobody decided', () => {
    const designs = (waiting: number, decided?: number) => said({ ...TARGET, designs: { ...counted(5, 3, waiting), ...(decided === undefined ? {} : { decided }) } }).designs
    expect([designs(0, 1), designs(0, 2), designs(1, 2), designs(0, 0), designs(0)]).toEqual([
      '3 | of 5 agreed | 1 decided, the change is still to come',
      '3 | of 5 agreed | 2 decided, the change is still to come',
      '3 | of 5 agreed | 1 no longer matches',
      '3 | of 5 agreed',
      '3 | of 5 agreed',
    ])
  })

  test('a number over 9,999 is written with its commas', () => {
    expect(said({ ...TARGET, work: { ...counted(12_345, 10_000, 1_200), inProgress: 1_100 } }).work).toBe('10,000 | of 12,345 done | 1,100 in progress, 1,200 blocked')
    expect(said({ ...TARGET, tests: counted(1_000_000, 0, 1_000_000) }).tests).toBe('0 | of 1,000,000 criteria | 1,000,000 criteria have no test')
  })

  test('the bar is full only when everything is done, and never empty once something is', () => {
    expect([barOf(0, 0), barOf(0, 5), barOf(1, 5000), barOf(4999, 5000), barOf(5000, 5000), barOf(1, 2), barOf(7, 5)]).toEqual([null, 0, 2, 99, 100, 50, 100])
  })
})

describe('where a number leads', () => {
  test('to the list with as many lines; the whole list while nothing is done', () => {
    expect(hrefs(TARGET)).toEqual({
      requirements: '/o/acme/specs/SHOP/progress/requirements?show=done',
      designs: '/o/acme/specs/SHOP/progress/designs?show=done',
      work: '/o/acme/specs/SHOP/items?status=done',
      tests: '/o/acme/specs/SHOP/progress/tests?show=done',
      feedback: '/o/acme/specs/SHOP/feedback?days=7',
    })
    const none: ProjectStages = { requirements: counted(2, 0, 0), designs: counted(2, 0, 0), work: { ...counted(2, 0, 0), inProgress: 0 }, tests: counted(2, 0, 2), feedback: { ...counted(0, 0, 0), growing: 0 } }
    expect(hrefs(none)).toEqual({
      requirements: '/o/acme/specs/SHOP/progress/requirements',
      designs: '/o/acme/specs/SHOP/progress/designs',
      work: '/o/acme/specs/SHOP/items?status=backlog,ready,blocked,in_progress,in_review,done',
      tests: '/o/acme/specs/SHOP/progress/tests',
      feedback: '/o/acme/specs/SHOP/feedback',
    })
  })

  test('a part that is not used leads to its page, unless that page does not open for the person', () => {
    expect(hrefs(UNUSED)).toEqual({ requirements: '/o/acme/specs/SHOP/features', designs: '/o/acme/specs/SHOP/design', work: '/o/acme/specs/SHOP/items', tests: '/o/acme/specs/SHOP/tests', feedback: '/o/acme/specs/SHOP/feedback' })
    expect(hrefs({ ...UNUSED, feedback: null }, PART_PAGES)).toEqual({ requirements: '/o/acme/specs/SHOP/features', designs: null, work: '/o/acme/specs/SHOP/items', tests: '/o/acme/specs/SHOP/tests' })
  })

  test('every address of a list is a page of the area, and nothing else is', () => {
    for (const stage of ['requirements', 'designs', 'tests'] as const) expect(matchSpecsRoute(stageListPath('acme', 'SHOP', stage, 'open').replace('/o/acme/specs/', '').replace(/\?.*/, ''))).toEqual({ page: 'stageList', key: 'SHOP', stage })
    for (const rest of ['progress', 'progress/work', 'progress/feedback', 'progress/tests/1', 'progress/Tests']) expect(matchSpecsRoute(`SHOP/${rest}`)).toEqual({ page: 'notFound' })
  })
})

describe('the row', () => {
  test('a new project says "Not used yet" five times, with no number and no bar', () => {
    const html = row(UNUSED)
    expect(html.match(new RegExp(en('specs.project.stages.unused'), 'g'))).toHaveLength(5)
    expect(html).not.toContain('data-stage-bar')
    expect(html).not.toContain('data-stage-number')
    expect(html).not.toContain('NaN')
    expect(html.match(/data-stage-link/g)).toHaveLength(5)
  })

  test('no right to feedback: four cells, and no word that there is a fifth', () => {
    const html = row({ ...TARGET, feedback: null })
    expect(html.match(/data-stage-state/g)).toHaveLength(4)
    expect(textOf(html)).not.toContain(en('specs.project.stages.feedback.title'))
  })

  test('while they are counted for the first time: the five names and a waiting state, no number and no link', () => {
    const html = row(null)
    expect(html).toContain('aria-busy="true"')
    expect(textOf(html)).toContain(en('specs.project.stages.counting'))
    expect(html.match(/data-stage-state="loading"/g)).toHaveLength(STAGES.length)
    expect(html).not.toContain('data-stage-link')
  })

  test('one that failed offers to try again and names itself; the other four are there; it cannot be pressed twice', () => {
    const html = row({ ...TARGET, tests: { state: 'failed' } })
    expect(html.match(/data-stage-link/g)).toHaveLength(4)
    expect(html).toContain('data-stage-retry="tests"')
    expect(textOf(html)).toContain(`${en('specs.project.stages.failed')}`)
    expect(html).toContain(`<span class="sr-only"> ${en('specs.project.stages.tests.title')}</span>`)
    expect(row({ ...TARGET, tests: { state: 'failed' } }, { retrying: true })).toContain('disabled=""')
    expect(row(FAILED_STAGES).match(/data-stage-retry/g)).toHaveLength(5)
  })

  test('somebody with a part of the project: a design that is not used is no link to a page that is not theirs', () => {
    const html = render(<OpenPagesContext.Provider value={PART_PAGES}><StagesRow stages={{ ...UNUSED, feedback: null }} place={PLACE} retrying={false} onRetry={noop} /></OpenPagesContext.Provider>)
    expect(html).not.toContain('data-stage-link="designs"')
    expect(html).toContain('data-stage-link="tests"')
  })
})

describe('the list behind a number', () => {
  const of = (o: Partial<ProjectStageRow>): ProjectStageRow => ({ documentId: '00000000-0000-4000-8000-000000000001', specId: null, specSlug: null, specName: null, kind: 'feature', name: null, title: 'Basket', criterion: null, done: false, waiting: false, ...o })
  const spec = { specId: '00000000-0000-4000-8000-000000000009', specSlug: 'saved-basket', specName: 'Saved basket' }

  test('each kind of line: its name, what it is, and its place', () => {
    const words = (r: ProjectStageRow) => {
      const { href, name, second } = stageRowWords(r, PLACE)
      return [name, 'key' in second ? en(second.key) : second.text, href.replace('/o/acme/specs/SHOP', '')]
    }
    expect(words(of({ ...spec, kind: 'requirements', title: 'Requirements' }))).toEqual(['Saved basket', 'Requirements', '/s/saved-basket/requirements'])
    expect(words(of({ ...spec, kind: 'bugfix', title: 'Bugfix' }))).toEqual(['Saved basket', 'Bug report', '/s/saved-basket/bugfix'])
    expect(words(of({ ...spec, kind: 'design', title: 'Design' }))).toEqual(['Saved basket', 'Design', '/s/saved-basket/design'])
    expect(words(of({ name: 'basket' }))).toEqual(['Basket', 'Feature', '/features/basket'])
    expect(words(of({ kind: 'system_design', name: 'checkout', title: 'Checkout service' }))).toEqual(['Checkout service', 'Design of the system', '/design/checkout'])
    expect(words(of({ ...spec, kind: 'requirements', criterion: { id: '1.2', text: 'WHEN a buyer signs in THEN THE shop SHALL keep the basket' } }))).toEqual(['1.2 WHEN a buyer signs in THEN THE shop SHALL keep the basket', 'Saved basket', '/s/saved-basket/requirements?place=1.2'])
    // the text changed this moment: the number alone
    expect(words(of({ ...spec, kind: 'requirements', criterion: { id: '1.3', text: null } }))[0]).toBe('1.3')
  })

  test('the choice is in the address; anything it does not know is the whole list; a criterion that waits is one without a test', () => {
    expect([showOf('requirements', '?show=waiting'), showOf('requirements', ''), showOf('designs', '?show=../x'), showOf('tests', '?show=waiting'), showOf('tests', '?show=done')]).toEqual(['waiting', 'all', 'all', 'open', 'done'])
    expect(STAGE_FILTERS.tests.map((f) => f.show)).toEqual(['all', 'done', 'open'])
  })

  const list = (props: Partial<StageListProps> = {}) =>
    render(
      <StageList
        stage="requirements"
        show="done"
        place={PLACE}
        snapshot={{ items: [of({ done: true, waiting: true })], status: 'ready', error: null, hasMore: false, loadingMore: false }}
        counts={{ all: 11, done: 9, open: 2, waiting: 2 }}
        onMore={noop}
        onRetry={noop}
        {...props}
      />,
    )

  test('the choices with their numbers, the one that shows marked; the state of a line and that something is open', () => {
    const html = list()
    const text = textOf(html)
    for (const [key, n] of [['all', 11], ['written', 9], ['notWritten', 2], ['flagged', 2]] as const) expect(text).toContain(en('specs.openPoints.filter.count', { state: en(`specs.project.stages.list.${key}`), n }))
    expect(text).toContain(en('specs.project.stages.list.flag'))
    expect(html).toMatch(/href="[^"]*\?show=done"[^>]* aria-current="page"/)
    expect(html.match(/aria-current/g)).toHaveLength(1)
  })

  test('a design with a decision says that the change is still to come, not that it no longer matches', () => {
    const [noMatch, decided] = [en('specs.project.stages.list.noMatch'), en('specs.project.stages.list.decided')]
    const chips = (row: Partial<ProjectStageRow>) => {
      const html = list({ stage: 'designs', show: 'all', counts: null, snapshot: { items: [of({ kind: 'design', ...row })], status: 'ready', error: null, hasMore: false, loadingMore: false } })
      const rows = textOf(html.slice(html.indexOf('data-stage-rows')))
      return [rows.includes(noMatch), rows.includes(decided)]
    }
    expect([chips({ waiting: true }), chips({ done: true, decided: true }), chips({ decided: true }), chips({ done: true })]).toEqual([[true, false], [false, true], [false, true], [false, false]])
  })

  test('nothing to show, a failure and a next page say so', () => {
    const snapshot = { items: [], status: 'ready' as const, error: null, hasMore: false, loadingMore: false }
    expect(textOf(list({ snapshot }))).toContain(en('specs.project.stages.list.none'))
    expect(textOf(list({ snapshot, counts: { all: 0, done: 0, open: 0, waiting: 0 } }))).toContain(en('specs.project.stages.unused'))
    expect(list({ snapshot: { ...snapshot, status: 'error', error: new Error('down') } })).toContain('data-specs-problem')
    expect(list({ snapshot: { ...snapshot, items: [of({})], hasMore: true } })).toContain('data-stage-more')
  })

  test('a name that is HTML is text', () => {
    const html = list({ snapshot: { items: [of({ title: '<img src=x onerror=alert(1)>' })], status: 'ready', error: null, hasMore: false, loadingMore: false } })
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })
})
