/**
 * SGN-7 in the web app: the features to choose from (one is given with everything under it), who gains and who loses a
 * feature that moves and a spec whose features change, "What can this person see?", the list of who has a part, what
 * somebody with a part can open, and the sentence of each refusal.
 */
import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import { PlatformApiError, SPECS_AREA_ROLES, SpecAreaMember, SpecPersonSees, type FeatureTreeNode, type PlatformErrorCode, type SpecAreaReader, type SpecAreaReaders } from '@nexgile/platform-client'
import { en, project, render, textOf } from '../../__tests__/fixtures'
import { chipText, mentionPath } from '../../design-docs/mentions-model'
import { isShown, type SpecDocumentContext } from '../../editor/registries'
import { matchSpecsRoute } from '../../paths'
import { mayChangeFeatures, onPartsOnly, visibleSettingsTabs, type InOrg } from '../../permissions'
import { specsProblem } from '../../specs-errors'
import { PointsNav } from '../../open-points/oddity-parts'
import { TestsNav } from '../../tests/parts'
import { AREA_ROLE_HELP_KEYS } from '../AccessDialog'
import { AreaPicker } from '../AreaPicker'
import { PartsList } from '../AreasSettings'
import { areaRows, areasProblem, moveChange, peopleOf, readerLabel, specChange, toggled } from '../model'
import { SpecReaders } from '../PartReaders'
import { GUEST_PAGES, GUEST_TABS, OpenPagesContext, PART_PAGES, PART_PAGES_IN_DEPTH } from '../places'
import { PersonSees, SEES_KEYS } from '../SeesDialog'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-23T10:00:00.000Z'
const node = (n: number, title: string, parent: number | null = null): FeatureTreeNode =>
  ({ id: id(n), name: title.toLowerCase(), title, parentId: parent === null ? null : id(parent), updatedAt: AT, unread: 0, specs: [], specCount: 0 }) as unknown as FeatureTreeNode
const nodes = [node(1, 'Shipping'), node(2, 'Parcels', 1), node(3, 'Labels', 2), node(4, 'Pricing'), node(5, 'Discounts', 4)]

const reader = (n: number, name: string | null, area: number, guestDomain: string | null = null): SpecAreaReader =>
  ({ userId: id(n), displayName: name, guestDomain, area: { documentId: id(area), title: nodes[area - 1]!.title } })
const answer = (of: Record<number, SpecAreaReader[]>): SpecAreaReaders => ({ items: Object.entries(of).map(([n, readers]) => ({ documentId: id(Number(n)), readers })) })
const names = (people: ReadonlyArray<{ displayName: string | null }>) => people.map((p) => p.displayName)

describe('the features to choose from', () => {
  test('in the order of the tree, those under a chosen one given with it', () => {
    expect(areaRows(nodes, [id(2)], '').map((r) => [r.title, r.level, r.chosen, r.covered])).toEqual([
      ['Shipping', 1, false, false], ['Parcels', 2, true, false], ['Labels', 3, false, true], ['Pricing', 1, false, false], ['Discounts', 2, false, false],
    ])
    // a filter keeps what is chosen
    expect(areaRows(nodes, [id(2)], ' DISC ').map((r) => r.title)).toEqual(['Parcels', 'Discounts'])
  })

  test('choosing one takes out what is under it, and leaving it out takes only itself', () => {
    expect(toggled(nodes, [id(3), id(5)], id(1), true)).toEqual([id(5), id(1)])
    expect(toggled(nodes, [id(5), id(1)], id(1), false)).toEqual([id(5)])
    expect(toggled(nodes, [id(1)], id(1), true)).toEqual([id(1)])
  })

  test('the picker: a covered feature is ticked and cannot be taken out; at the most, only the chosen can', () => {
    const html = render(<AreaPicker nodes={nodes} selected={[id(2)]} onChange={() => undefined} busy={false} />)
    const box = (n: number) => new RegExp(`<input[^>]*data-area-choice="${id(n)}"[^>]*>`).exec(html)![0]
    expect([box(3).includes('checked=""'), box(3).includes('disabled=""')]).toEqual([true, true])
    expect([box(2).includes('checked=""'), box(2).includes('disabled=""')]).toEqual([true, false])
    expect([box(1).includes('checked=""'), box(1).includes('disabled=""')]).toEqual([false, false])
    const many = Array.from({ length: 21 }, (_, i) => node(i + 1, `Feature ${i + 1}`))
    const full = render(<AreaPicker nodes={many} selected={many.slice(0, 20).map((n) => n.id)} onChange={() => undefined} busy={false} />)
    expect(textOf(full)).toContain(en('specs.areas.dialog.full', { max: 20 }))
    expect(full.match(/<input type="checkbox"[^>]*disabled=""/g)).toHaveLength(1)
  })
})

describe('who gains and who loses', () => {
  // Sue has Shipping, Pia has Pricing, Lou has Parcels itself, Two has both, Gina is a guest of Pricing
  const readers = answer({
    2: [reader(10, 'Sue', 1), reader(12, 'Lou', 2), reader(13, 'Two', 1)],
    1: [reader(10, 'Sue', 1), reader(13, 'Two', 1)],
    4: [reader(11, 'Pia', 4), reader(13, 'Two', 4), reader(14, 'Gina', 4, 'client.test')],
  })

  test('a feature that moves keeps who has it as their part', () => {
    const change = moveChange(readers, id(2), id(4))
    expect([names(change.gain), names(change.lose)]).toEqual([['Pia', 'Gina'], ['Sue']])
    const top = moveChange(readers, id(2), null)
    expect([names(top.gain), names(top.lose)]).toEqual([[], ['Sue', 'Two']])
    const same = moveChange(readers, id(2), id(1))
    expect([same.gain, same.lose]).toEqual([[], []])
  })

  test('a spec of two parts is seen by the people of both, and the dialog says so', () => {
    const change = specChange(readers, [id(1)], [id(1), id(4)])
    expect([names(change.after), names(change.gain), change.lose]).toEqual([['Sue', 'Two', 'Pia', 'Gina'], ['Pia', 'Gina'], []])
    expect(change.after[1]!.parts).toEqual(['Shipping', 'Pricing'])
    const html = render(<SpecReaders change={change} fresh={false} />)
    const block = (name: string) => textOf(new RegExp(`data-part-readers="${name}".*?</ul>`).exec(html)?.[0] ?? '')
    for (const said of ['Sue, through Shipping', 'Two, through Shipping, Pricing', 'Pia, through Pricing', 'Gina (guest, client.test), through Pricing']) expect(block('after')).toContain(said)
    expect([block('gain').includes('Pia'), block('gain').includes('Sue'), html.includes('data-part-readers="lose"')]).toEqual([true, false, false])
    // a new spec has nobody to lose
    expect(render(<SpecReaders change={specChange(readers, [], [id(4)])} fresh />)).not.toContain('data-part-readers="gain"')
    expect(render(<SpecReaders change={specChange(answer({ 1: [] }), [], [id(1)])} fresh />)).toBe('')
  })

  test('somebody without a name is still one of them', () => {
    expect(readerLabel(en, { userId: id(1), displayName: null, guestDomain: null, parts: ['Shipping'] })).toBe(`${en('specs.members.unnamed')}, through Shipping`)
  })
})

describe('What can this person see?', () => {
  const none = { count: 0, items: [] }
  const base = { userId: id(10), displayName: 'Sue', role: null, areas: [], features: none, specs: none, documents: 0, shared: none, workItems: 0, testCases: 0, knowledgeFiles: none }
  const shown = (extra: Partial<SpecPersonSees>) => {
    const html = render(<PersonSees value={SpecPersonSees.parse({ ...base, sees: 'nothing', ...extra })} name="Sue" />)
    return { html, text: textOf(html) }
  }

  test('everything, a part, single documents or nothing, each in its own words', () => {
    for (const sees of ['project', 'documents', 'nothing'] as const) expect(shown({ sees }).text).toContain(en(SEES_KEYS[sees], { name: 'Sue' }))
    expect(shown({ sees: 'project', role: 'admin' }).text).toContain(en('specs.areas.sees.role', { role: 'Admin' }))
    expect(shown({ sees: 'areas', role: 'viewer' }).text).toContain(en('specs.areas.sees.areasGone', { name: 'Sue' }))
  })

  test('a part: its features, specs, single documents and files by name, the rest as numbers, and how many more there are', () => {
    const { html, text } = shown({
      sees: 'areas', role: 'editor', areas: [{ documentId: id(1), title: 'Shipping' }], documents: 1, workItems: 1204, testCases: 0,
      features: { count: 2, items: [{ id: id(1), title: 'Shipping' }, { id: id(2), title: '<b>Parcels</b>' }] },
      specs: { count: 203, items: [{ id: id(20), title: 'Ship faster', slug: 'ship-faster' }] },
      shared: { count: 1, items: [{ id: id(30), title: 'House rules', kind: 'steering' }] },
      knowledgeFiles: { count: 1, items: [{ id: id(40), title: 'Tariffs.pdf' }] },
    })
    for (const said of ['Shipping', 'Ship faster', 'House rules', 'Tariffs.pdf', '1 document', '1,204 work items', 'and 202 more', 'Specs (203)']) expect(text).toContain(said)
    expect(text).not.toContain('test case')
    expect(html).toContain('&lt;b&gt;Parcels')
  })
})

describe('the list of who has a part', () => {
  const member = (extra: Partial<SpecAreaMember> = {}) => SpecAreaMember.parse({ userId: id(10), displayName: 'Sue', role: 'editor', areas: [{ documentId: id(1), title: 'Shipping' }, { documentId: id(4), title: 'Pricing' }], addedBy: null, addedAt: AT, updatedAt: AT, ...extra })
  const list = (items: SpecAreaMember[], isOpen = false, orgRoles?: ReadonlyMap<string, InOrg>) => render(<PartsList list={{ items, isOpen }} orgRoles={orgRoles} onSees={() => undefined} onChange={() => undefined} onRemove={() => undefined} />)

  test('each with the role, the features and what can be done; the buttons say whose', () => {
    const html = list([member(), member({ userId: id(11), displayName: null, areas: [] })])
    const text = textOf(html)
    for (const said of ['Sue', 'Editor', 'Shipping and Pricing', en('specs.members.unnamed'), en('specs.areas.noFeatures')]) expect(text).toContain(said)
    for (const key of ['specs.areas.sees.of', 'specs.areas.changeOf', 'specs.areas.removeOf']) expect(html).toContain(`aria-label="${en(key, { name: 'Sue' })}"`)
  })

  test('in a project everybody reads, a part is only taken away', () => {
    const html = list([member()], true)
    expect([html.includes('data-part-change'), html.includes('data-part-remove'), html.includes('data-part-sees')]).toEqual([false, true, true])
    expect(textOf(list([]))).toBe(en('specs.areas.empty'))
  })

  test('an Editor whose role in the organisation only views is said to read only', () => {
    const only = en('specs.members.onlyViews')
    expect(textOf(list([member()], false, new Map([[id(10), { role: 'viewer' }]])))).toContain(only)
    expect(textOf(list([member()], false, new Map([[id(10), { role: 'editor' }]])))).not.toContain(only)
    expect(textOf(list([member({ role: 'viewer' })], false, new Map([[id(10), { role: 'viewer' }]])))).not.toContain(only)
  })

  // the platform unassigns open items only (`unassignRemovedMember`): area-people.integration.ts
  test('before a part is taken away, it says which work items are unassigned and which are not', () => {
    const said = en('specs.areas.removeDescription')
    expect(said).toContain('open work items are unassigned')
    expect(said).toContain('finished ones keep their name')
  })

  test('every role says what it may do', () => {
    expect(new Set(SPECS_AREA_ROLES.map((role) => en(AREA_ROLE_HELP_KEYS[role]))).size).toBe(SPECS_AREA_ROLES.length)
  })
})

describe('somebody with a role on a part', () => {
  const theirs = project({ myRole: 'editor', areas: [{ documentId: id(1), title: 'Shipping' }] })

  test('changes no features, also as an Editor', () => {
    expect([onPartsOnly(theirs), mayChangeFeatures(theirs)]).toEqual([true, false])
    expect([onPartsOnly(project({ myRole: 'editor' })), mayChangeFeatures(project({ myRole: 'editor' })), mayChangeFeatures(project({ myRole: 'viewer' }))]).toEqual([false, true, false])
  })

  test('opens the pages whose content is of their part, and no page about the whole project', () => {
    const page = (path: string) => PART_PAGES.has(matchSpecsRoute(path).page)
    const open = ['NEX', 'NEX/s/ship-faster', 'NEX/features', 'NEX/features/shipping', 'NEX/items', 'NEX/items/board', 'NEX/items/NEX-1', 'NEX/tests', 'NEX/tests/cases/1', 'NEX/knowledge', 'NEX/ask', 'NEX/differences/1']
    expect(open.filter((path) => !page(path))).toEqual([])
    const closed = ['NEX/settings', 'NEX/settings/members', 'NEX/product', 'NEX/design', 'NEX/skills', 'NEX/feedback', 'NEX/automations', 'NEX/history', 'NEX/open-points', 'NEX/releases', 'NEX/demands', 'NEX/changes', 'NEX/parity', 'NEX/tests/runs', 'NEX/tests/bugs']
    expect(closed.filter(page)).toEqual([])
    expect(closed.filter((path) => matchSpecsRoute(path).page === 'notFound')).toEqual([])
    // DGN-4: the map, and by its address the design of a feature of theirs, which the server answers; any other one is not found there
    const inDepth = (path: string) => PART_PAGES_IN_DEPTH.has(matchSpecsRoute(path).page)
    expect([open.filter((path) => !inDepth(path)), closed.filter(inDepth), page('NEX/design/shipping'), inDepth('NEX/design/shipping'), inDepth('NEX/design/components/shop')]).toEqual([[], ['NEX/design'], false, true, false])
  })

  // #1777: the search and the project's home name every document to a guest, whose pages were not found
  test('a guest of the whole project opens each of its documents, with a tab for those that have one', () => {
    const page = (path: string) => GUEST_PAGES.has(matchSpecsRoute(path).page)
    const open = ['NEX', 'NEX/new', 'NEX/product', 'NEX/product/tech', 'NEX/design', 'NEX/design/overview', 'NEX/skills/plan', 'NEX/tests/runs', 'NEX/tests/bugs/1', 'NEX/open-points/OP-1', 'NEX/oddities', 'NEX/differences/1']
    expect(open.filter((path) => !page(path))).toEqual([])
    expect(['NEX/settings', 'NEX/skills', 'NEX/history', 'NEX/automations', 'NEX/tests/ai', 'NEX/tests/links', 'NEX/requests', 'NEX/urgent-fixes'].filter(page)).toEqual([])
    expect([...GUEST_TABS].filter((tab) => tab !== 'openPoints' && tab !== 'specs' && !page(`NEX/${tab}`))).toEqual([])
  })

  test('the links between the pages of a tab lead a guest only to those that open', () => {
    const nav = (pages: typeof GUEST_PAGES | null, of: ReactElement) => [...render(<OpenPagesContext.Provider value={pages}>{of}</OpenPagesContext.Provider>).matchAll(/data-(?:tests|points)-nav-link="(\w+)"/g)].map((m) => m[1])
    const tests = <TestsNav orgSlug="acme" projectKey="NEX" current="cases" />
    const points = <PointsNav at={{ orgId: id(1), orgSlug: 'acme', projectKey: 'NEX' }} current="points" />
    expect([nav(null, tests), nav(GUEST_PAGES, tests)]).toEqual([['cases', 'runs', 'bugs', 'rules', 'ai', 'data'], ['cases', 'runs', 'bugs']])
    expect([nav(null, points), nav(GUEST_PAGES, points)]).toEqual([['points', 'oddities'], ['points', 'oddities']])
    // one page alone needs no links
    expect(nav(PART_PAGES, tests)).toEqual([])
  })

  test('sees the panels and buttons that are made for a part, and no other', () => {
    const ctx = { orgId: id(1), projectId: id(2), documentId: id(3), specId: null, kind: 'requirements', editor: null, selection: null, allowed: [], mode: 'viewing' } as unknown as SpecDocumentContext
    const item = (part?: boolean) => ({ id: 'x', part, visible: () => true })
    const shows = (c: SpecDocumentContext, part?: boolean) => isShown(item(part), c, () => undefined)
    expect([shows(ctx), shows({ ...ctx, part: true }), shows({ ...ctx, part: true }, true)]).toEqual([true, false, true])
  })

  test('reads of what is outside only that it cannot be opened', () => {
    const mention = { href: '../pricing/requirements.md', target: 'document', ref: null, documentId: null, documentKind: null, documentName: null, specSlug: null, heading: null, title: null, status: null, found: false, closed: true } as const
    expect([chipText(mention, en), mentionPath(mention, 'acme', 'NEX')]).toEqual([en('specs.areas.closed.document'), null])
    const item = { ...mention, href: '/o/acme/specs/NEX/items/NEX-9', target: 'work_item', ref: 'NEX-9' } as const
    expect([chipText(item, en), mentionPath(item, 'acme', 'NEX')]).toEqual([en('specs.areas.closed.item'), null])
  })

  test('is among the people to mention and to give an item to', () => {
    expect(peopleOf({ items: [{ userId: id(1), displayName: 'Lena', role: 'owner' }], parts: [{ userId: id(2), displayName: 'Sue', role: 'editor' }] })).toEqual([{ userId: id(1), displayName: 'Lena' }, { userId: id(2), displayName: 'Sue' }])
    expect(peopleOf({ items: [{ userId: id(1), displayName: null }] })).toEqual([{ userId: id(1), displayName: null }])
    // somebody from outside is named with where they come from, once also when they have a role and the document
    const mara = { userId: id(3), displayName: 'Mara', domain: 'client.example' }
    expect(peopleOf({ items: [], guests: [{ ...mara, role: 'viewer' }], documentGuests: [mara, { userId: id(4), displayName: null, domain: 'partner.example' }] })).toEqual([
      { userId: id(3), displayName: 'Mara (client.example)' },
      { userId: id(4), displayName: 'partner.example' },
    ])
  })
})

describe('the settings tab', () => {
  test('for who manages the members of a project, and not of a programme', () => {
    expect((['owner', 'admin', 'editor', 'viewer'] as const).map((myRole) => visibleSettingsTabs(project({ myRole })).includes('parts'))).toEqual([true, true, false, false])
    expect(visibleSettingsTabs(project({ kind: 'programme' })).includes('parts')).toBe(false)
  })
})

describe('a refusal', () => {
  const error = (code: PlatformErrorCode, status: number, details?: unknown) => new PlatformApiError({ status, code, message: code, details })
  test('says what to do', () => {
    expect(areasProblem(error('project_member', 409)).key).toBe('specs.areas.errors.projectMember')
    expect(areasProblem(error('project_open', 409)).key).toBe('specs.areas.errors.projectOpen')
    expect(areasProblem(error('validation_failed', 400))).toEqual({ key: 'specs.areas.errors.featureGone', features: true })
    expect(areasProblem(error('limit_reached', 422)).key).toBe('specs.areas.errors.tooMany')
    expect(areasProblem(error('not_org_member', 422)).key).toBe('specs.project.errors.notOrgMember')
    expect(specsProblem(error('forbidden', 403, { reason: 'outside_area' }))).toEqual({ key: 'specs.areas.errors.outside' })
    expect(specsProblem(error('forbidden', 403)).notAllowed).toBe(true)
  })
})
