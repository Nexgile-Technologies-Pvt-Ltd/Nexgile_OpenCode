/**
 * DOC-1.3 and DOC-2.2 in the web app, rendered with `react-dom/server` and the real English strings: the Features page
 * per right (empty, the tree with each feature's file, specs and unread marks, the views and the filter, the toolbar
 * that acts on the selected feature, the project's limit), the Changes tab
 * (open and finished specs, an update queued, running, done, and "Not updated automatically" with its reason), the
 * spec header's Features, the feature picker of New spec (its count and limit, the filter), and the pure helpers.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError, SPEC_FEATURE_LIMITS, type PlatformErrorCode, type FeatureChange, type FeatureTreeNode, type ProjectDocumentSummary, type SpecFeature } from '@nexgile/platform-client'
import { formatDate } from '../../../format'
import { en, i18n, render, rowNames, textOf } from '../../__tests__/fixtures'
import { minutesAgo, REFUSED_PROJECT, refusals, renderRefused } from '../../agent/__tests__/refused'
import { NEW_SPEC_DEFAULTS, newSpecBody } from '../../new-spec-form'
import { NewSpecFields } from '../../components/NewSpecDialog'
import { ChangesList } from '../ChangesPanel'
import { FeatureFields, FeaturePicker } from '../FeatureDialogs'
import { FeatureList, readTreeQuery, treeQuerySearch, type FeatureListProps } from '../FeaturesPage'
import { featuresInBar } from '../in-bar'
import { changeStateLine, checkFeature, featureFile, featureNameOf, featureProblem, moveProblem, NEW_FEATURE_DEFAULTS, newFeatureBody, updateLine, updatePending, updateReasonKey, withTitle } from '../model'
import { SpecFeaturesValue } from '../SpecFeaturesField'
import { LONG_TREE } from '../tree-model'

const noop = () => {}
const T0 = '2026-12-01T10:00:00.000Z'
const NOW = Date.parse('2026-12-02T10:00:00.000Z')

const feature = (name: string, title: string, o: Partial<ProjectDocumentSummary> = {}): ProjectDocumentSummary => ({
  id: `00000000-0000-4000-8000-${String(name.length).padStart(4, '0')}${name.charCodeAt(0).toString(16).padStart(8, '0')}`,
  projectId: '00000000-0000-4000-8000-000000000501',
  kind: 'feature',
  name,
  title,
  revision: 1,
  sizeBytes: 100,
  promptChars: 100,
  frontMatter: { inclusion: 'manual', fileMatchPattern: [], description: null, name: null, problem: null } as never,
  lock: 'none',
  design: null,
  createdAt: T0,
  updatedAt: T0,
  ...o,
})

const ID = (n: number) => `0190000${n}-0000-7000-8000-000000000000`
const node = (n: number, name: string, title: string, parent: number | null, level: number, o: Partial<FeatureTreeNode> = {}): FeatureTreeNode => ({
  id: ID(n),
  name,
  title,
  parentId: parent === null ? null : ID(parent),
  position: 'i',
  level,
  updatedAt: T0,
  unreadThreads: 0,
  suggestions: 0,
  specs: [],
  specCount: 0,
  ...o,
})
const treeSpec = (slug: string, title: string, state: 'open' | 'finished', unread = 0) => ({ id: `00000000-0000-4000-8000-0000000009${slug.length}${slug.charCodeAt(0)}`.slice(0, 36), slug, title, type: 'feature' as const, state, finishedAt: state === 'finished' ? T0 : null, updatedAt: T0, unreadThreads: unread })
const NODES: FeatureTreeNode[] = [
  node(1, 'checkout', 'Checkout 💳 チェックアウト', null, 1, { unreadThreads: 2, specs: [treeSpec('pay-by-link', 'Pay by link', 'open', 1), treeSpec('apple-pay', 'Apple Pay', 'finished')], specCount: 2 }),
  node(2, 'saved-cards', 'Saved cards', 1, 2),
  node(3, 'search', 'Search', null, 1),
]

function list(o: Partial<FeatureListProps> = {}): string {
  return render(
    createElement(FeatureList, {
      orgSlug: 'acme-dev',
      projectKey: 'NEX',
      state: { status: 'ready', nodes: NODES, error: null },
      now: NOW,
      view: 'tree',
      filter: '',
      selected: null,
      mayCreate: true,
      mayEdit: true,
      mayDelete: true,
      onSelect: noop,
      onNew: noop,
      onRename: noop,
      onDelete: noop,
      onMoveButton: noop,
      onMove: async () => ({ ok: true as const }),
      onRetry: noop,
      ...o,
    }),
  )
}

describe('the Features page', () => {
  test('MAP-4: how the features work inside is one press away, for readers too, and not there while there is no feature', () => {
    expect(list()).not.toContain('data-feature-designs-open')
    const designs = (count: number, mayCreate: boolean) => featuresInBar(i18n.t, { count, mayCreate, onNew: noop, onDesigns: noop }).entries?.filter(Boolean)
    for (const mayCreate of [true, false]) expect(designs(1, mayCreate)).toMatchObject([{ id: 'designs', label: 'How features work inside', data: { 'data-feature-designs-open': '' } }])
    // nothing to work inside yet
    expect(designs(0, true)).toEqual([])
  })
  test('WLK-1: the whole specification can be taken along as a file, by whoever sees all of it, as soon as there is a feature', () => {
    const ids = (count: number, downloads: { files: boolean } | null) => (featuresInBar(i18n.t, { count, mayCreate: false, usesAi: false, downloads: downloads && { ...downloads, one: noop, file: noop }, onNew: noop, onDesigns: noop }).entries ?? []).flatMap((e) => (e ? [e.label] : []))
    expect(ids(3, { files: true })).toEqual(['Download as Word or PDF', 'Download as one file'])
    expect(ids(3, { files: false })).toEqual(['Download as one file'])
    for (const none of [ids(0, { files: true }), ids(3, null)]) expect(none).toEqual([])
  })
  test('the bar has New feature for who may make one, until the project is full; without a feature the empty place has it', () => {
    const button = (count: number, mayCreate = true) => featuresInBar(i18n.t, { count, mayCreate, onNew: noop, onDesigns: noop }).action
    expect(button(1)).toMatchObject({ id: 'new', label: 'New feature' })
    expect(button(SPEC_FEATURE_LIMITS.perProject - 1)).toBeTruthy()
    for (const none of [button(SPEC_FEATURE_LIMITS.perProject), button(0), button(1, false)]) expect(none).toBeFalsy()
  })
  test('a feature with suggestions that wait has a mark, and says so', () => {
    const html = list({ state: { status: 'ready', nodes: [node(1, 'checkout', 'Checkout', null, 1, { suggestions: 3, unreadThreads: 1 }), node(2, 'search', 'Search', null, 1)], error: null } })
    expect(rowNames(html, 'treeitem')).toEqual(['Checkout (3 suggestions to accept or reject, 1 unread comment thread)', 'Search'])
    expect([...html.matchAll(/data-suggestions-mark="(\d+)"/g)].map((m) => m[1])).toEqual(['3'])
  })
  test('BIG-1: a long tree says how many stand below each row and opens with its first level; of a long level only some rows are drawn', () => {
    const id = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`
    const many = (count: number, parentOf: (n: number) => number | null) =>
      Array.from({ length: count }, (_, i): FeatureTreeNode => {
        const parent = parentOf(i)
        return { ...node(1, `f-${i}`, `Feature ${i}`, null, parent === null ? 1 : 2), id: id(i), parentId: parent === null ? null : id(parent) }
      })
    const below = list({ state: { status: 'ready', nodes: many(LONG_TREE + 1, (n) => (n === 0 ? null : 0)), error: null } })
    expect([...below.matchAll(/data-features-below[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual([String(LONG_TREE)])
    expect(rowNames(below, 'treeitem')).toHaveLength(1)
    const flat = list({ state: { status: 'ready', nodes: many(1_000, () => null), error: null } })
    expect(flat).toContain('data-feature-tree-rows="1000"')
    expect(rowNames(flat, 'treeitem').length).toBeLessThan(100)
  })
  test('DOC-2.2: a tree of the features with their sub-features, then their specs (open first), their files and unread marks', () => {
    const html = list()
    const text = textOf(html)
    expect(html).toContain('role="tree"')
    expect(html).toContain('aria-label="Features"')
    // the server's order, depth first
    expect(text.indexOf('Checkout 💳 チェックアウト')).toBeLessThan(text.indexOf('Saved cards'))
    expect(text.indexOf('Saved cards')).toBeLessThan(text.indexOf('Pay by link'))
    expect(text.indexOf('Apple Pay')).toBeLessThan(text.indexOf('Search'))
    expect(text).toContain('.nexgile/features/checkout.md')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/features/checkout"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/s/pay-by-link"')
    // levels, positions and what a screen reader hears
    expect(html).toMatch(/role="treeitem" aria-level="1" aria-posinset="1" aria-setsize="2" aria-expanded="true"/)
    expect(html).toMatch(/role="treeitem" aria-level="2" aria-posinset="1" aria-setsize="3"/)
    expect(html).toMatch(/role="treeitem" aria-level="2" aria-posinset="2" aria-setsize="3"/)
    // the name of a row is its content, so what it shows is never missing from what is said (WCAG 2.5.3)
    expect(html).not.toMatch(/role="treeitem"[^>]*aria-label/)
    expect(rowNames(html, 'treeitem').slice(0, 4)).toEqual(['Checkout 💳 チェックアウト (2 unread comment threads)', 'Saved cards', 'Pay by link (spec, open, 1 unread comment thread)', 'Apple Pay (spec, finished)'])
    expect(html).toContain('data-unread-mark="2"')
    expect(html).not.toContain('data-suggestions-mark')
    // one row in the tab order
    expect(html.match(/tabindex="0"/g)?.length).toBe(1)
    expect(text).toContain(en('specs.features.tree.helpMove'))
  })

  test('the toolbar acts on the selected feature: Rename, Delete and the moves name it; without one they are off', () => {
    const none = list()
    expect(none).toMatch(/disabled=""[^>]*data-feature-rename|data-feature-rename=""[^>]*disabled/)
    expect(textOf(none)).toContain(en('specs.features.page.noneSelected'))
    const chosen = list({ selected: NODES[1] })
    expect(chosen).toContain('aria-label="Rename Saved cards"')
    expect(chosen).toContain('aria-label="Delete Saved cards"')
    expect(chosen).toContain('aria-label="Move Saved cards up"')
    expect(chosen).toContain('aria-label="In: move Saved cards under the feature before it"')
    expect(chosen).toContain('aria-label="Out: move Saved cards one level up"')
    expect(chosen).toMatch(/aria-selected="true"[^>]*data-feature-row="saved-cards"/)
    // the moves are the Tree view's
    expect(list({ selected: NODES[1], view: 'az' })).not.toContain('data-feature-move')
  })

  test('a Viewer reads the tree without buttons or moves; an Editor renames and moves but does not delete', () => {
    const viewer = list({ mayCreate: false, mayEdit: false, mayDelete: false })
    expect(viewer).not.toContain('data-new-feature')
    expect(viewer).not.toContain('data-feature-rename')
    expect(viewer).not.toContain('data-feature-delete')
    expect(viewer).not.toContain('data-feature-move')
    expect(viewer).not.toContain('draggable="true"')
    expect(textOf(viewer)).toContain(en('specs.features.tree.help'))
    const editor = list({ mayDelete: false })
    expect(editor).toContain('data-feature-rename')
    expect(editor).toContain('data-feature-move="ArrowUp"')
    expect(editor).not.toContain('data-feature-delete')
    expect(editor).toContain('draggable="true"')
  })

  test('A-Z and Recently edited list every feature at the first level; the filter narrows them and says when nothing matches', () => {
    const az = list({ view: 'az' })
    expect(az).not.toMatch(/data-feature-row="saved-cards"[^>]*data-level="2"/)
    expect(az).toMatch(/aria-level="1"[^>]*data-feature-row="saved-cards"/)
    expect(az).toContain('data-feature-tree="az"')
    const filtered = textOf(list({ filter: 'saved' }))
    expect(filtered).toContain('Saved cards')
    expect(filtered).not.toContain('Search')
    expect(textOf(list({ filter: 'zzz' }))).toContain('No feature title holds “zzz”.')
  })

  test('empty: what a feature is and New feature for who may create; read only otherwise', () => {
    const empty = { status: 'ready' as const, nodes: [], error: null }
    expect(textOf(list({ state: empty }))).toContain(en('specs.features.page.emptyCreate'))
    expect(list({ state: empty })).toContain('data-new-feature')
    expect(textOf(list({ state: empty, mayCreate: false }))).toContain('This project has no feature documents yet.')
    expect(list({ state: empty, mayCreate: false })).not.toContain('data-new-feature')
  })

  test('at the project limit the page says why there is no New feature; a failed quiet read is said under the tree', () => {
    const nodes = Array.from({ length: SPEC_FEATURE_LIMITS.perProject }, (_, i) => node(1, `f${i}`, `Feature ${i}`, null, 1, { id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` }))
    const full = list({ state: { status: 'ready', nodes, error: null } })
    expect(full).not.toContain('data-new-feature')
    expect(textOf(full)).toContain('This project has 1,000 features, the most it can hold.')
    const quiet = list({ state: { status: 'ready', nodes: [node(3, 'search', 'Search', null, 1)], error: new Error('offline') } })
    expect(textOf(quiet)).toContain('Search')
    expect(quiet).toContain('role="alert"')
  })

  test('the view and the filter live in the address', () => {
    expect(readTreeQuery('?view=az&q=card')).toEqual({ view: 'az', filter: 'card' })
    expect(readTreeQuery('?view=nonsense')).toEqual({ view: 'tree', filter: '' })
    expect(readTreeQuery(`?q=${'x'.repeat(300)}`).filter).toHaveLength(200)
    expect(treeQuerySearch({ view: 'tree', filter: '' }, '')).toBe('')
    expect(treeQuerySearch({ view: 'recent', filter: 'saved cards' }, '?view=az')).toBe('?view=recent&q=saved+cards')
  })

  test('a refused move says why', () => {
    const err = (status: number, code: PlatformErrorCode, details?: Record<string, unknown>) => new PlatformApiError({ status, code, message: 'x', ...(details ? { details } : {}) })
    expect(moveProblem(err(409, 'tree_invalid', { reason: 'cycle' })).key).toBe('specs.features.tree.refused.cycle')
    expect(moveProblem(err(409, 'tree_invalid', { reason: 'too_deep', max: 5 }))).toEqual({ key: 'specs.features.tree.refused.tooDeep', values: { max: 5 } })
    expect(moveProblem(err(409, 'tree_invalid', { reason: 'not_sibling' })).key).toBe('specs.features.tree.refused.changed')
    expect(moveProblem(err(403, 'forbidden')).key).toBe('specs.features.tree.refused.forbidden')
    expect(moveProblem(err(404, 'not_found')).key).toBe('specs.features.tree.refused.gone')
    expect(en('specs.features.tree.refused.tooDeep', { max: 5 })).toBe('Features go at most 5 levels deep.')
  })
})

const change = (o: Partial<FeatureChange> = {}): FeatureChange => ({
  specId: '00000000-0000-4000-8000-000000000c01',
  slug: 'saved-cards',
  title: 'Saved cards',
  type: 'feature',
  workflow: { flow: 'quick', approvals: {} } as never,
  workItems: { total: 3, done: 1, canceled: 0 },
  state: 'open',
  finishedAt: null,
  update: { state: 'none', reason: null, jobId: null, suggestionCount: null, at: null },
  linkedAt: T0,
  linkedBy: null,
  ...o,
})

const changes = (items: FeatureChange[]) => render(createElement(ChangesList, { projectId: 'p', state: { status: 'ready', items }, locale: 'en', hrefOf: (c: FeatureChange) => `/o/acme-dev/specs/NEX/s/${c.slug}`, onRetry: noop }))

describe('the Changes tab of a feature (AC3, AC5)', () => {
  test('no spec yet: how to link one', () => {
    expect(textOf(changes([]))).toContain("No spec changes this feature yet. Open a spec and choose this feature there, under Features.")
  })

  test('an open spec with its items; a finished one with its date and the agent\'s suggestions', () => {
    const html = changes([
      change(),
      change({ specId: '00000000-0000-4000-8000-000000000c02', slug: 'fix-totals', title: 'Fix totals', type: 'bugfix', state: 'finished', finishedAt: '2026-12-01T09:30:00.000Z', workItems: { total: 2, done: 2, canceled: 0 }, update: { state: 'updated', reason: null, jobId: '00000000-0000-4000-8000-000000000e01', suggestionCount: 3, at: T0 } }),
    ])
    const text = textOf(html)
    expect(text).toContain('Saved cards Feature Open: 2 work items of 3 to do (1 done).')
    expect(text).toContain(`Fix totals Bug Finished on ${formatDate('2026-12-01T09:30:00.000Z', { locale: 'en' })}. The agent suggested 3 changes: see the suggestions beside the text.`)
    expect(html).toContain('href="/o/acme-dev/specs/NEX/s/saved-cards"')
    expect(html).toContain('data-update-state="updated"')
  })

  test('not updated automatically, with the reason: the agent turned off (AC5), no AI connection, reopened, another job', () => {
    const notUpdated = (reason: string) => textOf(changes([change({ state: 'finished', finishedAt: T0, update: { state: 'not_updated', reason, jobId: null, suggestionCount: null, at: T0 } })]))
    expect(notUpdated('feature_disabled')).toContain('Not updated automatically. Agent suggestions are turned off for this organisation.')
    expect(notUpdated('turned_off')).toContain('Not updated automatically. Automatic feature updates are turned off.')
    expect(notUpdated('no_ai_connection')).toContain(`Not updated automatically. ${en('specs.agent.errors.noAiConnection')}`)
    expect(notUpdated('spec_reopened')).toContain('finishing it again runs a new update')
    expect(notUpdated('job_running')).toContain('still running after ten minutes')
    // a code the page does not know is the job failing
    expect(notUpdated('something_new')).toContain(`Not updated automatically. ${en('specs.agent.errors.turnFailed')}`)
  })

  test('DPH-1: how many of its requirements wait here, and that they come by themselves where that is so', () => {
    const one = change({ state: 'finished', finishedAt: T0, requirementsWaiting: 1 })
    expect(textOf(changes([one]))).toContain('1 of its requirements waits as a suggestion beside the text.')
    expect(textOf(changes([{ ...one, requirementsWaiting: 3 }]))).toContain('3 of its requirements wait as suggestions beside the text.')
    expect(changes([change()])).not.toContain('data-requirements-waiting')
    const intro = (bringsRequirements: boolean) => textOf(render(createElement(ChangesList, { projectId: 'p', state: { status: 'ready', items: [] }, locale: 'en', hrefOf: () => null, onRetry: noop, bringsRequirements })))
    expect(intro(true)).toContain('its requirements are suggested here word for word')
    expect(intro(false)).not.toContain('word for word')
  })

  test('queued and running are a polite status; nothing found to change is said; none says nothing', () => {
    const queued = changes([change({ state: 'finished', finishedAt: T0, update: { state: 'queued', reason: null, jobId: null, suggestionCount: null, at: T0 } })])
    expect(queued).toContain('role="status"')
    expect(textOf(queued)).toContain('The agent will suggest updates to this feature shortly.')
    expect(textOf(changes([change({ update: { state: 'running', reason: null, jobId: null, suggestionCount: null, at: T0 } })]))).toContain('The agent is suggesting updates to this feature.')
    expect(textOf(changes([change({ update: { state: 'updated', reason: null, jobId: null, suggestionCount: 0, at: T0 } })]))).toContain('The agent found nothing in this feature to change.')
    expect(changes([change()])).not.toContain('data-update-line')
  })

  test('a failed read says so with Retry; a spec title is text, never markup', () => {
    const failed = render(createElement(ChangesList, { projectId: 'p', state: { status: 'error', error: new Error('offline') }, locale: 'en', hrefOf: () => null, onRetry: noop }))
    expect(failed).toContain('role="alert"')
    expect(textOf(failed)).toContain('Retry')
    const html = changes([change({ title: '<img src=x onerror=alert(1)>' })])
    expect(html).not.toContain('<img')
  })
})

describe('the spec header\'s Features', () => {
  const linked: SpecFeature[] = [
    { id: '00000000-0000-4000-8000-000000000f01', name: 'checkout', title: 'Checkout', linkedAt: T0, linkedBy: null },
    { id: '00000000-0000-4000-8000-000000000f02', name: 'search', title: 'Search', linkedAt: T0, linkedBy: null },
  ]
  const value = (o: Partial<Parameters<typeof SpecFeaturesValue>[0]> = {}) => render(createElement(SpecFeaturesValue, { state: { status: 'ready', items: linked }, orgSlug: 'acme-dev', projectKey: 'NEX', mayEdit: true, onEdit: noop, onRetry: noop, ...o }))
  test('each feature linked to its page; Edit only for who may edit', () => {
    const html = value()
    expect(html).toContain('href="/o/acme-dev/specs/NEX/features/checkout"')
    expect(textOf(html)).toMatch(/^Checkout\s*,\s*Search Edit$/)
    expect(value({ mayEdit: false })).not.toContain('data-spec-features-edit')
    expect(textOf(value({ state: { status: 'ready', items: [] } }))).toBe('None Edit')
  })
})

describe('the feature picker (New spec, Edit features)', () => {
  const many = Array.from({ length: 21 }, (_, i) => feature(`f${i}`, `Feature ${i}`, { id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` }))
  const picker = (selected: string[], features = many) => render(createElement(FeaturePicker, { features, selected, onChange: noop, busy: false, legend: 'Features' }))

  test('one checkbox a feature with its count; past 8 features a filter; at 20 the others are disabled and the count says why', () => {
    const two = picker([many[0]!.id, many[1]!.id])
    expect(textOf(two)).toContain('2 of 20 chosen.')
    expect(two).toContain('data-feature-picker-filter')
    expect(picker([], many.slice(0, 8))).not.toContain('data-feature-picker-filter')
    const full = picker(many.slice(0, 20).map((f) => f.id))
    expect(textOf(full)).toContain('20 chosen, the most a spec can change.')
    // the 21st is disabled, the chosen ones are not
    expect(full).toMatch(/disabled=""[^>]*data-feature-choice="f20"|data-feature-choice="f20"[^>]*disabled=""/)
    expect(full).not.toMatch(/disabled=""[^>]*data-feature-choice="f0"/)
  })

  test('New spec shows the choice only when the project has features, and sends the chosen ones once', () => {
    const fields = (features: ProjectDocumentSummary[] | null) => render(createElement(NewSpecFields, { values: { ...NEW_SPEC_DEFAULTS, features: [many[0]!.id] }, onChange: noop, repositories: null, features, nameError: null, descriptionError: null, busy: false }))
    expect(fields(null)).not.toContain('data-feature-picker')
    expect(fields([])).not.toContain('data-feature-picker')
    expect(textOf(fields(many.slice(0, 3)))).toContain(en('specs.project.newSpec.featuresHint'))
    expect(newSpecBody({ ...NEW_SPEC_DEFAULTS, name: 'Saved cards' })).not.toHaveProperty('features')
    expect(newSpecBody({ ...NEW_SPEC_DEFAULTS, name: 'Saved cards', features: ['a', 'b', 'a'] }).features).toEqual(['a', 'b'])
  })
})

describe('a new feature\'s fields', () => {
  test('the name follows the title until the person types one; titles without Latin letters suggest nothing', () => {
    let v = withTitle(NEW_FEATURE_DEFAULTS, 'Saved cards!')
    expect(v.name).toBe('saved-cards')
    v = withTitle({ ...v, name: 'cards', nameEdited: true }, 'Saved cards and wallets')
    expect(v.name).toBe('cards')
    expect(featureNameOf('Crème brûlée')).toBe('creme-brulee')
    expect(featureNameOf('チェックアウト 💳')).toBe('')
    expect(featureNameOf('a'.repeat(80))).toHaveLength(64)
  })

  test('checks: a title of 1 to 200 characters on one line and a name of the document name rule', () => {
    expect(checkFeature({ title: '', name: '' }).map((f) => f.key)).toEqual(['specs.productDocs.new.titleRequired', 'specs.productDocs.new.nameRequired'])
    expect(checkFeature({ title: 'x'.repeat(201), name: 'Bad Name' }).map((f) => f.key)).toEqual(['specs.productDocs.new.titleTooLong', 'specs.productDocs.new.nameRule'])
    expect(checkFeature({ title: 'a\u0007b', name: '-x' }).map((f) => f.key)).toEqual(['specs.productDocs.new.titleRule', 'specs.productDocs.new.nameRule'])
    expect(checkFeature({ title: ' 💳 カード ', name: 'cards' })).toEqual([])
    // a repository with `.nexgile/features/con.md` cannot be checked out on Windows
    expect(checkFeature({ title: 'Con', name: 'con' }).map((f) => f.key)).toEqual(['specs.productDocs.new.nameDevice'])
    expect(featureNameOf('Con')).toBe('con-1')
    expect(newFeatureBody({ title: '  Saved cards ', name: 'saved-cards' })).toEqual({ kind: 'feature', name: 'saved-cards', title: 'Saved cards' })
    expect(featureFile('')).toBe('.nexgile/features/name.md')
    const html = render(createElement(FeatureFields, { values: { title: 'Saved cards', name: 'saved-cards', nameEdited: false }, onChange: noop, titleError: null, nameError: 'Taken', busy: false, prefix: 'new' }))
    expect(textOf(html)).toContain('Its file in a repository: .nexgile/features/saved-cards.md.')
    expect(html).toContain('aria-invalid="true"')
  })

  test('the server\'s words: a taken or locked name under the name, the limits with their numbers', () => {
    expect(featureProblem(new PlatformApiError({ status: 409, code: 'name_taken', message: 'x' }))).toMatchObject({ key: 'specs.features.errors.nameTaken', field: 'name' })
    expect(featureProblem(new PlatformApiError({ status: 409, code: 'name_locked', message: 'x' }))).toMatchObject({ key: 'specs.features.errors.nameLocked', field: 'name' })
    expect(featureProblem(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x', details: { limit: 'features_per_spec' } }))).toEqual({ key: 'specs.features.errors.tooManyForSpec', values: { max: 20 } })
    expect(featureProblem(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x', details: { limit: 'features_per_project' } }))).toEqual({ key: 'specs.features.errors.tooManyFeatures', values: { max: '1,000' } })
  })
})

describe('the update words', () => {
  test('state lines, update lines, reasons and whether to read again', () => {
    expect(changeStateLine(change({ workItems: { total: 0, done: 0, canceled: 0 } }), String)).toEqual({ key: 'specs.features.changes.openNoItems' })
    expect(changeStateLine(change({ state: 'finished', finishedAt: null }), String)).toEqual({ key: 'specs.features.changes.finished' })
    expect(changeStateLine(change({ workItems: { total: 4, done: 1, canceled: 2 } }), String)).toEqual({ key: 'specs.features.changes.open', values: { count: 1, done: 1, total: 4 } })
    expect(updateLine({ state: 'none', reason: null, jobId: null, suggestionCount: null, at: null })).toBeNull()
    expect(updateReasonKey(null)).toBe('specs.agent.errors.turnFailed')
    expect(updateReasonKey('toString')).toBe('specs.agent.errors.turnFailed')
    expect(updateReasonKey('canceled')).toBe('specs.agent.errors.canceled')
    expect(updatePending([change(), change({ update: { state: 'queued', reason: null, jobId: null, suggestionCount: null, at: T0 } })])).toBe(true)
    expect(updatePending([change()])).toBe(false)
  })
})

test('the question before a feature is deleted says who can bring it back, for how long, and where its sub-features go', () => {
  const effect = en('specs.features.delete.effect')
  expect(effect).toContain('An admin or owner of the project can restore it for 30 days')
  expect(effect).toContain('its sub-features move up')
})

describe('the AI provider refuses', () => {
  test('of several updates that failed the last one says why to an owner, once', async () => {
    const failed = (n: number, reason: string, at: string) => change({ specId: `00000000-0000-4000-8000-000000000d0${n}`, slug: `s-${n}`, state: 'finished', finishedAt: T0, update: { state: 'not_updated', reason, jobId: null, suggestionCount: null, at } })
    const shown = (items: FeatureChange[]) => renderRefused(createElement(ChangesList, { projectId: REFUSED_PROJECT, state: { status: 'ready', items }, locale: 'en', hrefOf: () => null, onRetry: noop }))
    const html = await shown([failed(1, 'turn_failed', T0), failed(2, 'turn_failed', minutesAgo(2)), failed(3, 'turned_off', minutesAgo(1))])
    expect(refusals(html)).toBe(1)
    expect(html.indexOf('data-connection-trouble')).toBeGreaterThan(html.indexOf('data-feature-change="s-2"'))
    expect(html.indexOf('data-connection-trouble')).toBeLessThan(html.indexOf('data-feature-change="s-3"'))
    expect(refusals(await shown([failed(3, 'turned_off', minutesAgo(1))]))).toBe(0)
  })
})
