/**
 * FB-2's theme fields in the web app, with the real English strings: the themes list's filters and sort in the address
 * (read back the same, junk left out), what a row shows of type, priority, feature, assignee and labels (escaped), the
 * theme page's Details for a triager (selects, label × and Add, the brief's editor) and for a Viewer (text only), and
 * the sentence of a refused feature or assignee.
 */
import { describe, expect, test } from 'bun:test'
import { checkThemeFields, FEEDBACK_LIMITS, type FeatureTreeNode, type SpecProjectMember, type ThemeDetail } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { feedbackProblem, NO_THEME_FILTERS, searchOfThemeFilters, themeFiltersOfSearch, themesQueryOf } from '../model'
import { BriefOfOthers, featureOptionLabel, featureOptions, ThemeDetails, ThemeFieldsLine, triagersOf } from '../theme-fields'
import { withOrgAdmins } from '../../project-people'
import { ThemesView } from '../ThemesPage'
import { NO_ANSWER, NO_LOOK, NOT_LIVE, theme, uuid } from './fixtures'

const SCRIPT = '<script>alert(1)</script>'
const noop = () => {}
const FEATURE = { id: uuid('fea0', 1), name: 'checkout', title: 'Checkout' }
const PERSON = uuid('0e00', 1)

function feature(n: number, o: Partial<FeatureTreeNode> = {}): FeatureTreeNode {
  return { id: uuid('fea0', n), name: `f${n}`, title: `Feature ${n}`, parentId: null, position: 'a0', level: 1, updatedAt: '2026-12-01T00:00:00.000Z', unreadThreads: 0, specs: [], specCount: 0, ...o } as FeatureTreeNode
}

function detail(o: Partial<ThemeDetail> = {}): ThemeDetail {
  return { ...theme(1), brief: null, links: [], case: null, casesOn: true, look: NO_LOOK, live: NOT_LIVE, next: NO_ANSWER, ...o }
}

describe('the themes list filters in the address', () => {
  test('every filter and the sort go into the address and come back the same; none: no query string', () => {
    const filters = { status: 'open', type: 'bug', priority: 'high', feature: FEATURE.id, assignee: 'me', label: 'Check out 🛒', sort: 'priority' } as const
    const search = searchOfThemeFilters(filters)
    expect(search).toBe(`?status=open&type=bug&priority=high&feature=${FEATURE.id}&assignee=me&label=Check+out+%F0%9F%9B%92&sort=priority`)
    expect(themeFiltersOfSearch(search)).toEqual(filters)
    expect(searchOfThemeFilters(NO_THEME_FILTERS)).toBe('')
    expect(themeFiltersOfSearch('')).toEqual(NO_THEME_FILTERS)
    expect(themesQueryOf(filters)).toEqual({ status: 'open', type: 'bug', priority: 'high', feature: FEATURE.id, assignee: 'me', label: 'Check out 🛒', sort: 'priority' })
    expect(themesQueryOf(NO_THEME_FILTERS)).toEqual({})
  })

  test('none for type, feature and assignee; junk is left out (an unknown value, a feature that is not an id, an over-long label, a control character)', () => {
    expect(themeFiltersOfSearch('?type=none&feature=none&assignee=none')).toMatchObject({ type: 'none', feature: 'none', assignee: 'none' })
    expect(themeFiltersOfSearch(`?status=gone&type=wish&priority=top&feature=checkout&assignee=bob&label=${'x'.repeat(51)}&sort=random`)).toEqual(NO_THEME_FILTERS)
    expect(themeFiltersOfSearch('?label=a%07b').label).toBeNull()
    expect(themeFiltersOfSearch('?label=%20%20').label).toBeNull()
    expect(themeFiltersOfSearch(`?label=${'x'.repeat(50)}`).label).toBe('x'.repeat(50))
  })
})

describe('a row of the themes list', () => {
  test('type, priority, feature (a link to its page), assignee and labels; nothing for a theme with none set', () => {
    const html = render(
      <ThemeFieldsLine
        orgSlug="acme"
        projectKey="NEX"
        theme={theme(1, { type: 'feature_request', priority: 'urgent', feature: FEATURE, assignee: { userId: PERSON, name: 'Ana', former: false }, labels: [{ id: uuid('1abe', 1), name: 'mobile', colour: '#aa0000' }] })}
      />,
    )
    expect(textOf(html)).toContain('Feature request')
    expect(textOf(html)).toContain('Urgent priority')
    expect(html).toContain('href="/o/acme/specs/NEX/features/checkout"')
    expect(textOf(html)).toContain('Checkout')
    expect(textOf(html)).toContain('Ana')
    expect(html).toContain('data-theme-label="mobile"')
    expect(render(<ThemeFieldsLine orgSlug="acme" projectKey="NEX" theme={theme(1)} />)).toBe('')
  })

  test('names, titles and labels are text: markup is escaped; a former member and an unnamed one have their words', () => {
    const html = render(
      <ThemeFieldsLine orgSlug="acme" projectKey="NEX" theme={theme(1, { feature: { ...FEATURE, title: SCRIPT }, assignee: { userId: PERSON, name: SCRIPT, former: true }, labels: [{ id: uuid('1abe', 1), name: SCRIPT, colour: '#aa0000' }] })} />,
    )
    expect(html).not.toContain('<script>')
    expect(textOf(html)).toContain('Former member')
    expect(textOf(render(<ThemeFieldsLine orgSlug="acme" projectKey="NEX" theme={theme(1, { assignee: { userId: PERSON, name: null, former: false } })} />))).toContain('Unnamed member')
  })

  test('the filters: one select each, Me and Unassigned for the assignee, the labels the answer named, Clear filters only when one is set', () => {
    const props = {
      orgSlug: 'acme',
      projectKey: 'NEX',
      themes: [],
      status: null,
      problem: null,
      canTriage: false,
      choices: { people: [{ userId: PERSON, displayName: 'Ana' }], features: [feature(1), feature(2, { level: 2, parentId: feature(1).id })] },
      labels: [{ id: uuid('1abe', 1), name: 'mobile', colour: '#aa0000' }],
      onFilters: noop,
      onStatus: noop,
      onNewTheme: noop,
      onRetry: noop,
    }
    const html = render(<ThemesView {...props} filters={NO_THEME_FILTERS} />)
    for (const f of ['theme-status', 'theme-type', 'theme-priority', 'theme-feature', 'theme-assignee', 'theme-label', 'theme-sort']) expect(html).toContain(`data-filter="${f}"`)
    expect(textOf(html)).toContain('Me')
    expect(textOf(html)).toContain('Unassigned')
    expect(textOf(html)).toContain('mobile')
    expect(html).not.toContain('data-filters-clear')
    expect(textOf(html)).toContain(en('specs.feedback.themes.empty'))
    const filtered = render(<ThemesView {...props} filters={{ ...NO_THEME_FILTERS, label: 'gone' }} />)
    expect(filtered).toContain('data-filters-clear')
    // a label from the address that no theme has any more is still shown in its select
    expect(filtered).toMatch(/<option value="gone" selected="">gone<\/option>/)
    expect(textOf(filtered)).toContain(en('specs.feedback.themes.noMatch'))
  })

  test('a theme is offered to those who may triage: not to an editor who may only view in the organisation, whom the server refuses', () => {
    const m = (n: number, role: SpecProjectMember['role'], o: Partial<SpecProjectMember> = {}): SpecProjectMember => ({ userId: uuid('0e00', n), displayName: `P${n}`, role, addedBy: null, addedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...o })
    const people = [m(1, 'owner'), m(2, 'admin'), m(3, 'editor'), m(4, 'commenter'), m(5, 'viewer'), m(6, 'editor', { countsAs: 'viewer' })]
    expect(triagersOf(people).map((p) => p.displayName)).toEqual(['P1', 'P2', 'P3'])
  })

  test('an Owner or Admin of the organisation who is no member of the project is offered too, once, by name', () => {
    const person = (n: number, displayName: string, role: 'owner' | 'admin' | 'editor' | 'viewer') => ({ userId: uuid('0e00', n), displayName, role })
    const triagers = [{ userId: uuid('0e00', 1), displayName: 'Olivia' }, { userId: uuid('0e00', 3), displayName: 'Eddie' }]
    const people = [person(1, 'Olivia', 'owner'), person(2, 'Adam', 'admin'), person(3, 'Eddie', 'editor'), person(4, 'Mia', 'editor'), person(5, 'Victor', 'viewer')]
    expect(withOrgAdmins(triagers, people).map((p) => p.displayName)).toEqual(['Adam', 'Eddie', 'Olivia'])
    expect(withOrgAdmins(triagers, []).map((p) => p.displayName)).toEqual(['Eddie', 'Olivia'])
  })

  test('a feature under another is indented in the selects', () => {
    expect(featureOptionLabel(feature(2, { level: 3 }))).toBe('\u00a0\u00a0\u00a0\u00a0Feature 2')
    expect(featureOptionLabel(feature(1, { title: '' }))).toBe('f1')
  })

  test('two features of one title are told apart in the selects', () => {
    expect(featureOptions([feature(1, { title: 'Basket' }), feature(2, { title: 'Basket', level: 2 }), feature(3)]).map((f) => f.label)).toEqual(['Basket (f1)', '\u00a0\u00a0Basket (f2)', 'Feature 3'])
  })
})

describe("a theme's Details", () => {
  const choices = { people: [{ userId: PERSON, displayName: 'Ana' }], features: [feature(1)] }

  test('a triager gets a select for type, priority, feature and assignee, × on each label, Add, and Write a brief', () => {
    const html = render(<ThemeDetails theme={detail({ labels: [{ id: uuid('1abe', 1), name: 'mobile', colour: '#aa0000' }] })} orgSlug="acme" projectKey="NEX" canTriage choices={choices} busy={false} onChange={noop} />)
    for (const f of ['type', 'priority', 'feature', 'assignee']) expect(html).toContain(`data-theme-set="${f}"`)
    expect(html).toContain('data-theme-label-remove="mobile"')
    expect(html).toContain('aria-label="Remove the label mobile"')
    expect(html).toContain('data-theme-label-input')
    expect(textOf(html)).toContain('Write a brief')
    expect(textOf(html)).toContain(en('specs.feedback.themes.field.noBrief'))
  })

  test('a Viewer of a theme without a brief is not asked to write one', () => {
    const html = render(<ThemeDetails theme={detail({ brief: null })} orgSlug="acme" projectKey="NEX" canTriage={false} choices={choices} busy={false} onChange={noop} />)
    expect(textOf(html)).toContain('No brief yet.')
    expect(textOf(html)).not.toContain('Write a few lines')
  })

  test("a Viewer reads the values: no select, no ×, no editor; the brief is drawn from Markdown as elements, never HTML", () => {
    const html = render(
      <ThemeDetails
        theme={detail({ type: 'bug', priority: 'high', feature: FEATURE, assignee: { userId: PERSON, name: 'Ana', former: false }, labels: [{ id: uuid('1abe', 1), name: 'mobile', colour: '#aa0000' }], brief: `**Slow checkout** for 12 people.\n\n- on mobile\n- ${SCRIPT}`, hasBrief: true })}
        orgSlug="acme"
        projectKey="NEX"
        canTriage={false}
        choices={choices}
        busy={false}
        onChange={noop}
      />,
    )
    expect(html).not.toContain('<select')
    expect(html).not.toContain('data-theme-label-remove')
    expect(html).not.toContain('data-theme-brief-edit')
    expect(textOf(html)).toContain('Bug')
    expect(textOf(html)).toContain('High')
    expect(html).toContain('href="/o/acme/specs/NEX/features/checkout"')
    expect(html).toContain('<strong>Slow checkout</strong>')
    expect(html).toContain('<li><span>on mobile</span></li>')
    // a Viewer's field names are not form labels
    expect(html).not.toContain('<label')
    expect(html).not.toContain('<script>')
  })

  test("the theme's own feature and assignee stay offered when the choices do not hold them (a former member)", () => {
    const html = render(<ThemeDetails theme={detail({ feature: { ...FEATURE, id: uuid('fea0', 9) }, assignee: { userId: uuid('0e00', 9), name: 'Bo', former: true } })} orgSlug="acme" projectKey="NEX" canTriage choices={choices} busy={false} onChange={noop} />)
    expect(html).toMatch(new RegExp(`<option value="${uuid('fea0', 9)}" selected="">Checkout</option>`))
    expect(html).toMatch(new RegExp(`<option value="${uuid('0e00', 9)}" selected="">Former member</option>`))
  })

  test('while a change is saved every control waits', () => {
    const html = render(<ThemeDetails theme={detail()} orgSlug="acme" projectKey="NEX" canTriage choices={choices} busy onChange={noop} />)
    expect(html.match(/<select[^>]*disabled=""/g)?.length).toBe(4)
  })
})

describe('the brief and refusals', () => {
  test('8 KB of UTF-8 is the limit, counted in bytes (an emoji is 4); control characters are refused; line breaks and tabs are not', () => {
    const max = FEEDBACK_LIMITS.themeBriefBytes
    expect(checkThemeFields({ brief: 'a'.repeat(max) })).toEqual([])
    expect(checkThemeFields({ brief: 'a'.repeat(max + 1) })).toEqual([{ field: 'body.brief', rule: 'max_bytes', max }])
    expect(checkThemeFields({ brief: '🛒'.repeat(max / 4) })).toEqual([])
    expect(checkThemeFields({ brief: `${'🛒'.repeat(max / 4)}a` })).toEqual([{ field: 'body.brief', rule: 'max_bytes', max }])
    expect(checkThemeFields({ brief: 'a\u0007b' })).toEqual([{ field: 'body.brief', rule: 'control_characters' }])
    expect(checkThemeFields({ brief: 'a\n\tb' })).toEqual([])
    expect(checkThemeFields({ brief: null })).toEqual([])
  })

  test('a refused brief, feature or assignee has its own sentence', () => {
    expect(feedbackProblem({ code: 'invalid_feedback', status: 422, details: { field: 'body.brief', rule: 'max_bytes', max: 8192 } })).toMatchObject({ key: 'specs.feedback.errors.maxBytes', field: 'brief', values: { max: 8192 } })
    expect(feedbackProblem({ code: 'validation_failed', status: 400, details: [{ path: 'body.featureId', message: 'must be a feature of the same project' }] }).key).toBe('specs.feedback.theme.errors.feature')
    expect(feedbackProblem({ code: 'validation_failed', status: 400, details: [{ path: 'body.assigneeId', message: 'x' }] }).key).toBe('specs.feedback.theme.errors.assignee')
  })

  test('a colleague who changed the theme meanwhile: the brief is read again and shown, the labels leave no room; a stale proposal keeps its own sentence', () => {
    expect(feedbackProblem({ code: 'stale', status: 409, details: { field: 'brief' } })).toMatchObject({ key: 'specs.feedback.themes.field.briefChanged', field: 'brief', conflict: true })
    expect(feedbackProblem({ code: 'validation_failed', status: 400, details: [{ path: 'body.labelsAdd', message: 'x' }] })).toMatchObject({ key: 'specs.feedback.themes.field.tooManyLabels', values: { max: 20 }, conflict: true })
    expect(feedbackProblem({ code: 'stale', status: 409 })).toMatchObject({ key: 'specs.feedback.proposals.errors.stale', stale: true })
    const now = render(<BriefOfOthers brief={`**Theirs** ${SCRIPT}`} />)
    expect(now).toContain('<strong')
    expect(now).not.toContain('<script>')
    expect(textOf(now)).toContain(en('specs.feedback.themes.field.briefNow'))
    expect(textOf(render(<BriefOfOthers brief={null} />))).toContain(en('specs.feedback.themes.field.briefNowEmpty'))
  })
})
