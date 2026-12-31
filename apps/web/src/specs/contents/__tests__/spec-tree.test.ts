/** PGE-4: the nodes of the tree beside a document, what a search and a filter leave of them, its rows and its keys, with no page. */
import { describe, expect, test } from 'bun:test'
import type { DocumentPart, OpenFlags, SpecFolder, SpecTree, TreeDocument, TreeFeature, TreeSpec, TreeSpecDocument } from '@nexgile/platform-client'
import {
  anchorOfHash, countsBelow, eachNode, filterNodes, foundIn, halfAt, isMovable, isOpenIn, isTreeFiltered, NO_TREE_FILTER, openAt, partHash, placesIn, treeItems, treeKey, treeNodes, treeRows,
  type ItemNode, type TreeFilter, type TreeHalf, type TreeOpen, type TreeRow,
} from '../spec-tree'

const place = { orgSlug: 'acme', projectKey: 'SHOP' }
const NAMES = { features: 'Features', changes: 'Changes' }
const flags = (open = 0, mine = 0): OpenFlags => ({ open, mine })
const part = (id: string, title: string, openFlags?: OpenFlags): DocumentPart => ({ id, number: id.startsWith('#') ? null : (id.split('-').at(-1) ?? id), title, ...(openFlags ? { openFlags } : {}) })
const folder = (id: string, parentId: string | null, position: string, name = id, description: string | null = null): SpecFolder => ({ id, parentId, position, name, description, updatedAt: '2026-12-28T10:00:00.000Z' })
const written = (id: string, kind: TreeSpecDocument['kind'], over: Partial<TreeSpecDocument> = {}): TreeSpecDocument => ({ id, kind, agreed: true, openFlags: flags(), parts: [], more: 0, ...over })
const spec = (id: string, title: string, documents: TreeSpecDocument[], openFlags = flags(), type: TreeSpec['type'] = 'feature'): TreeSpec => ({ id, slug: `${id}-slug`, title, type, openFlags, documents })
const document = (id: string, kind: TreeDocument['kind'], title: string, over: Partial<TreeDocument> = {}): TreeDocument => ({ id, kind, name: id, title, openFlags: flags(), parts: [], more: 0, ...over })
const feature = (id: string, title: string, parentId: string | null, over: Partial<TreeFeature> = {}): TreeFeature => ({ id, name: id, title, parentId, position: 'i', openFlags: flags(), parts: [], more: 0, ...over })

/** The picture of the plan: the overview; Basket (Saved basket, Basket merge); Checkout (Payment (pay)); Empty; a loose bug fix. */
const tree: SpecTree = {
  enabled: true, mayEdit: true, partial: false, counted: true,
  tree: {
    folders: [folder('basket', null, 'i', 'Basket', 'What somebody wants to buy'), folder('checkout', null, 'r', 'Checkout'), folder('payment', 'checkout', 'i', 'Payment'), folder('empty', null, 't', 'Empty')],
    places: [
      { kind: 'spec', id: 'saved', folderId: 'basket', position: 'i' },
      { kind: 'spec', id: 'merge', folderId: 'basket', position: 'r' },
      { kind: 'spec', id: 'pay', folderId: 'payment', position: 'i' },
      { kind: 'document', id: 'system', folderId: 'payment', position: 'r' },
    ],
  },
  specs: [
    spec('fix', 'Façade broken', [written('fix-b', 'bugfix', { parts: [part('1', 'Shown twice')] })], flags(), 'bugfix'),
    spec('merge', 'Basket merge', [written('merge-r', 'requirements', { agreed: false, openFlags: flags(1), parts: [part('REQ-MER-001', 'Merge the baskets')] })], flags(1)),
    spec('pay', 'Card payment', [written('pay-r', 'requirements'), written('pay-d', 'design', { agreed: false, openFlags: flags(1, 1), parts: [part('#overview', 'Overview', flags(1, 1))] }), written('pay-t', 'tasks')]),
    spec('saved', 'Saved basket', [written('saved-r', 'requirements', { openFlags: flags(2, 2), parts: [part('REQ-SAV-001', 'Survives sign-in'), part('REQ-SAV-002', 'Old baskets', flags(2, 2))], more: 3 })], flags(2, 2)),
  ],
  documents: [document('rules', 'steering', 'Rules'), document('system', 'system_design', 'The system', { parts: [part('#layers', 'Layers')], openFlags: flags(4) }), document('vision', 'product', 'Product overview', { parts: [part('#goals', 'Goals')] })],
  features: [
    feature('sign-in', 'Sign in', null, { parts: [part('BR-SIG-001', 'One address, one person')], openFlags: flags(1) }),
    feature('by-code', 'By a code', 'sign-in', { openFlags: flags(2, 1), parts: [part('BR-COD-001', 'Six numbers', flags(2, 1))] }),
    feature('sign-out', 'Sign out', null),
  ],
}
const items = treeItems(tree)
const nodesOf = (half: TreeHalf = 'requirements', of: SpecTree = tree) => treeNodes(place, of, treeItems(of), half, NAMES)
const nodes = nodesOf()
const everything = () => true
const lines = (rows: readonly TreeRow[]) => rows.map((r) => `${'  '.repeat(r.level - 1)}${r.node.title}`)
const nodeAt = (key: string, among = nodes) => [...eachNode(among)].find(({ node }) => node.key === key)!.node
const all = treeRows(nodes, everything)
const rowAt = (key: string, rows = all) => rows.find((r) => r.key === key)!

describe('the nodes', () => {
  test('the overview, the folders with the specs in them, what is in no folder, and the features', () => {
    expect(lines(treeRows(nodes, (node) => node.kind !== 'item' && node.kind !== 'feature'))).toEqual([
      'Product overview', 'Basket', '  Saved basket', '  Basket merge', 'Checkout', '  Payment', '    Card payment', '    The system', 'Empty', 'Rules', 'Façade broken', 'Features', '  Sign in', '  Sign out',
    ])
  })

  test('each document that a person may see stands there once', () => {
    const ids = [...eachNode(nodes)].flatMap(({ node }) => (node.kind === 'item' ? [node.item.id] : node.kind === 'feature' ? [node.feature.id] : []))
    expect(ids.toSorted()).toEqual([...tree.specs, ...tree.documents, ...tree.features].map((d) => d.id).toSorted())
    const keys = [...eachNode(nodes)].map(({ node }) => node.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('DPH-6: the cases without an answer stand at their page, and as a sum at its folders and at the features', () => {
    const depth = (open: number, state: 'open' | 'complete' = open > 0 ? 'open' : 'complete') => ({ requirements: 2, criteria: 5, open, unchecked: 0, state })
    const counted: SpecTree = {
      ...tree,
      specs: tree.specs.map((s) => ({ ...s, documents: s.documents.map((d) => (d.kind === 'requirements' ? { ...d, depth: depth(s.id === 'pay' ? 3 : s.id === 'saved' ? 2 : 0) } : d)) })),
      features: tree.features.map((f) => ({ ...f, depth: depth(f.id === 'by-code' ? 4 : f.id === 'sign-out' ? 1 : 0) })),
    }
    const said = Object.fromEntries([...eachNode(nodesOf('requirements', counted))].flatMap(({ node }) => (node.kind === 'part' || node.kind === 'more' ? [] : [[node.key, [node.openCases, node.depth?.state]]])))
    expect(said).toMatchObject({
      'spec:saved': [2, 'open'], 'spec:merge': [0, 'complete'], 'folder:basket': [2, undefined], 'spec:pay': [3, 'open'], 'folder:payment': [3, undefined], 'folder:checkout': [3, undefined], 'folder:empty': [0, undefined],
      // a feature says its own, like the page behind it; the group has all of them
      'feature:sign-in': [0, 'complete'], 'feature:by-code': [4, 'open'], 'feature:sign-out': [1, 'open'], features: [5, undefined], 'document:rules': [undefined, undefined],
    })
    // the designs have no cases
    expect([...eachNode(nodesOf('designs', counted))].every(({ node }) => !node.openCases && node.depth === undefined)).toBe(true)
  })

  test('a document opens to its requirements, and says how many it leaves out', () => {
    const saved = nodeAt('spec:saved')
    expect(saved.children.map((c) => [c.kind, c.title, c.href])).toEqual([
      ['part', 'Survives sign-in', '/o/acme/specs/SHOP/s/saved-slug/requirements#REQ-SAV-001'],
      ['part', 'Old baskets', '/o/acme/specs/SHOP/s/saved-slug/requirements#REQ-SAV-002'],
      ['more', '', '/o/acme/specs/SHOP/s/saved-slug/requirements'],
    ])
    expect(saved.children.at(-1)).toMatchObject({ count: 3 })
    // a bug fix has no requirements document
    expect(nodeAt('spec:fix').href).toBe('/o/acme/specs/SHOP/s/fix-slug/bugfix')
    expect(nodeAt('feature:sign-in').children.map((c) => c.key)).toEqual(['part:sign-in:BR-SIG-001', 'feature:by-code'])
  })

  test('the addresses of every other kind', () => {
    expect(['document:vision', 'document:rules', 'document:system', 'feature:by-code'].map((key) => nodeAt(key).href)).toEqual([
      '/o/acme/specs/SHOP/product/vision', '/o/acme/specs/SHOP/product/rules', '/o/acme/specs/SHOP/design/system', '/o/acme/specs/SHOP/features/by-code',
    ])
  })

  test('how each feature works inside: a group of its own beside a design, in the order of the features, wherever the folders have it', () => {
    const inside = (id: string, title: string, featureId: string, open = 0) => document(id, 'system_design', title, { featureId, openFlags: flags(open) })
    const own: SpecTree = {
      ...tree,
      tree: { ...tree.tree, places: [...tree.tree.places, { kind: 'document', id: 'd-out', folderId: 'basket', position: 'z' }] },
      documents: [inside('d-gone', 'A feature that is gone', 'gone'), inside('d-out', 'Sign out inside', 'sign-out', 2), inside('d-code', 'By a code inside', 'by-code', 1), ...tree.documents],
    }
    const designs = nodesOf('designs', own)
    expect(lines(treeRows(designs, everything))).toEqual(['Checkout', '  Payment', '    Card payment', '      Overview', '    The system', '      Layers', 'Features', '  By a code inside', '  Sign out inside', '  A feature that is gone'])
    const group = designs.at(-1)!
    expect([group.key, group.flags]).toEqual(['feature-designs', flags(3)])
    expect(group.children.map((node) => node.href)).toEqual(['d-code', 'd-out', 'd-gone'].map((name) => `/o/acme/specs/SHOP/design/${name}`))
    // they stand with their feature: nobody moves them here
    const rows = treeRows(designs, everything)
    expect(rows.filter((row) => row.node.kind === 'item' && !isMovable(row)).map((row) => row.key)).toEqual(['document:d-code', 'document:d-out', 'document:d-gone'])
    expect(treeKey(rows, 'document:d-out', { key: 'ArrowUp', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false })).toBeNull()
    expect(openAt(place, designs, '/o/acme/specs/SHOP/design/d-out')).toEqual({ key: 'document:d-out', documentId: 'd-out', above: ['feature-designs'] })
    // beside the requirements they are documents like every other one
    expect(lines(treeRows(nodesOf('requirements', own), everything)).filter((line) => line.includes('inside'))).toEqual(['  Sign out inside', 'By a code inside'])
  })

  describe('DGN-5: where the server names the places of the designs', () => {
    const inside = (id: string, title: string, featureId: string, over: Partial<TreeDocument> = {}) => document(id, 'system_design', title, { featureId, ...over })
    const own: SpecTree = {
      ...tree,
      features: [...tree.features, feature('group', 'Money', null, { position: 'z' }), feature('refund', 'Refund', 'group')],
      documents: [inside('d-gone', 'A feature that is gone', 'gone'), inside('d-code', 'By a code', 'by-code', { openFlags: flags(1), parts: [part('#text', 'A heading')] }), ...tree.documents],
      designPlaces: [{ featureId: 'sign-in', name: 'sign-in' }, { featureId: 'sign-out', name: 'sign-out-2' }, { featureId: 'refund', name: 'refund' }],
    }
    const designs = nodesOf('designs', own)
    const group = designs.at(-1)!
    const only = (over: Partial<TreeFilter>) => filterNodes(designs, { ...NO_TREE_FILTER, ...over })

    test('each feature stands where it stands among the features: with its design, or with the place of one', () => {
      expect(lines(treeRows([group], everything))).toEqual(['Features', '  Sign in', '    By a code', '      A heading', '  Sign out', '  Money', '    Refund', '  A feature that is gone'])
      const at = (key: string) => nodeAt(key, designs)
      expect(['place:sign-in', 'place:sign-out', 'place:refund', 'document:d-code'].map((key) => at(key).href)).toEqual(['sign-in', 'sign-out-2', 'refund', 'd-code'].map((name) => `/o/acme/specs/SHOP/design/${name}`))
      // a feature that only holds others together has none
      expect(at('place:group')).toMatchObject({ kind: 'place', href: null, name: null })
    })
    test('a place counts nowhere, and what is open below one is said once', () => {
      expect([group.flags, foundIn([group]), placesIn([group])]).toEqual([flags(1), 2, 3])
      expect(nodeAt('place:sign-in', designs).flags).toEqual(flags())
    })
    test('the address of a place is found, with everything above it', () => {
      expect(openAt(place, designs, '/o/acme/specs/SHOP/design/sign-out-2')).toEqual({ key: 'place:sign-out', documentId: null, above: ['feature-designs'] })
      expect(openAt(place, designs, '/o/acme/specs/SHOP/design/refund')).toEqual({ key: 'place:refund', documentId: null, above: ['feature-designs', 'place:group'] })
      expect(openAt(place, designs, '/o/acme/specs/SHOP/design/d-code')).toMatchObject({ documentId: 'd-code', above: ['feature-designs', 'place:sign-in'] })
    })
    test('a search finds a place by its words; a filter for what is open finds none', () => {
      expect(lines(treeRows(only({ text: 'refund' }), everything))).toEqual(['Features', '  Money', '    Refund'])
      expect(lines(treeRows(only({ text: 'a code' }), everything))).toEqual(['Features', '  Sign in', '    By a code', '      A heading'])
      const open = only({ only: 'flags' })
      expect([foundIn(open), placesIn(open)]).toEqual([3, 0])
    })
    test('nobody moves a place', () => {
      expect(treeRows(designs, everything).filter((row) => row.node.kind === 'place' && isMovable(row))).toEqual([])
    })
    test('without the places the designs stand in one list, as before', () => {
      const { designPlaces: _, ...before } = own
      expect(lines(treeRows([nodesOf('designs', before).at(-1)!], everything))).toEqual(['Features', '  By a code', '    A heading', '  A feature that is gone'])
    })
  })

  test('a folder has the sum of what is in it; a feature has its own', () => {
    expect(['folder:basket', 'folder:checkout', 'folder:payment', 'folder:empty', 'features', 'feature:sign-in'].map((key) => nodeAt(key).flags)).toEqual([flags(3, 2), flags(4), flags(4), flags(), flags(3, 1), flags(1)])
  })

  test('suggestions that wait stand at their document, and a folder has the sum; the design of a spec has its own', () => {
    const suggested: SpecTree = {
      ...tree,
      specs: tree.specs.map((s) => ({ ...s, documents: s.documents.map((d) => ({ ...d, ...(d.id === 'pay-r' ? { suggestions: 2 } : d.id === 'pay-d' ? { suggestions: 5 } : d.id === 'pay-t' ? { suggestions: 1 } : {}) })) })),
      documents: tree.documents.map((d) => (d.id === 'system' ? { ...d, suggestions: 4 } : d)),
      features: tree.features.map((f) => (f.id === 'sign-out' ? f : { ...f, suggestions: f.id === 'by-code' ? 6 : 1 })),
    }
    const has = (half: TreeHalf) => Object.fromEntries([...eachNode(nodesOf(half, suggested))].flatMap(({ node }) => (node.suggestions ? [[node.title, node.suggestions]] : [])))
    expect(has('requirements')).toEqual({ Checkout: 7, Payment: 7, 'Card payment': 3, 'The system': 4, Features: 7, 'Sign in': 1, 'By a code': 6 })
    expect(has('designs')).toEqual({ Checkout: 9, Payment: 9, 'Card payment': 5, 'The system': 4 })
    // the tree of nothing that waits says nothing
    expect([...eachNode(nodes)].filter(({ node }) => (node.suggestions ?? 0) > 0)).toEqual([])
  })

  test('beside a design: the designs only, with their own numbers, and no folder without one', () => {
    const designs = nodesOf('designs')
    expect(lines(treeRows(designs, everything))).toEqual(['Checkout', '  Payment', '    Card payment', '      Overview', '    The system', '      Layers'])
    const { href, flags: own, agreed } = nodeAt('spec:pay', designs) as ItemNode
    expect([href, own, agreed]).toEqual(['/o/acme/specs/SHOP/s/pay-slug/design', flags(1, 1), false])
    expect(nodeAt('folder:checkout', designs).flags).toEqual(flags(5, 1))
  })

  test('a person with one document only; a project with nothing', () => {
    const one: SpecTree = { ...tree, partial: true, mayEdit: false, tree: { folders: [], places: [] }, specs: [tree.specs[3]!], documents: [], features: [] }
    expect(lines(treeRows(nodesOf('requirements', one), () => false))).toEqual(['Saved basket'])
    const none: SpecTree = { ...one, specs: [] }
    expect([nodesOf('requirements', none), nodesOf('designs', none)]).toEqual([[], []])
  })

  test('a spec with no document at all, and one that only has a design', () => {
    const odd: SpecTree = { ...tree, specs: [spec('bare', 'Bare', []), spec('drawn', 'Drawn', [written('drawn-d', 'design')])] }
    expect(['spec:bare', 'spec:drawn'].map((key) => nodeAt(key, nodesOf('requirements', odd)).href)).toEqual(['/o/acme/specs/SHOP/s/bare-slug', '/o/acme/specs/SHOP/s/drawn-slug/design'])
    expect([...eachNode(nodesOf('designs', odd))].map(({ node }) => node.key)).toContain('spec:drawn')
    expect([...eachNode(nodesOf('designs', odd))].map(({ node }) => node.key)).not.toContain('spec:bare')
  })

  test('the overview keeps the place that somebody gave it', () => {
    const moved: SpecTree = { ...tree, tree: { ...tree.tree, places: [...tree.tree.places, { kind: 'document', id: 'vision', folderId: 'basket', position: 'z' }] } }
    expect(lines(treeRows(nodesOf('requirements', moved), (n) => n.key === 'folder:basket')).slice(0, 4)).toEqual(['Basket', '  Saved basket', '  Basket merge', '  Product overview'])
  })
})

describe('the open page', () => {
  test('which half stands beside it', () => {
    const at = (path: string) => halfAt(place, `/o/acme/specs/SHOP${path}`)
    expect(['/s/pay-slug/design', '/design/system'].map(at)).toEqual(['designs', 'designs'])
    expect(['/s/pay-slug/requirements', '/s/pay-slug', '/s/design/requirements', '/product/design', '/features/sign-in', ''].map(at)).toEqual(Array(6).fill('requirements'))
    // another project whose key begins the same
    expect(halfAt(place, '/o/acme/specs/SHOPS/design/system')).toBe('requirements')
  })

  test('its row, with what is above it; a spec is found from each of its documents', () => {
    const at = (path: string, among = nodes) => openAt(place, among, `/o/acme/specs/SHOP${path}`)
    expect(at('/s/saved-slug/requirements')).toEqual({ key: 'spec:saved', documentId: 'saved-r', above: ['folder:basket'] })
    for (const path of ['/s/pay-slug', '/s/pay-slug/tasks', '/s/pay-slug/requirements/history']) expect(at(path)?.key).toBe('spec:pay')
    expect(at('/s/pay-slug/design', nodesOf('designs'))).toEqual({ key: 'spec:pay', documentId: 'pay-d', above: ['folder:checkout', 'folder:payment'] })
    expect(at('/features/by-code')).toEqual({ key: 'feature:by-code', documentId: 'by-code', above: ['features', 'feature:sign-in'] })
    expect(at('/product/vision')?.above).toEqual([])
    for (const path of ['/s/saved-slu', '/s/saved-slug2', '/s/gone', '/features', '']) expect(at(path)).toBeNull()
  })

  test('the requirement in its address', () => {
    const parts = [part('REQ-SAV-001', 'a'), part('3', 'b'), part('3~2', 'c'), part('#words-we-use', 'd'), part('#größe-ä', 'e')]
    for (const { id } of parts) expect(anchorOfHash(parts, partHash(id))).toBe(id)
    expect(anchorOfHash(parts, '#größe-ä')).toBe('#größe-ä')
    for (const hash of ['', '#', '#REQ-SAV-009', '#%E0%A4%A', 'REQ-SAV-001']) expect(anchorOfHash(parts, hash)).toBeNull()
  })
})

describe('the search and the filter', () => {
  const left = (filter: Partial<TreeFilter>, hits: ReadonlyMap<string, ReadonlySet<string>> | null = null, half: TreeHalf = 'requirements') => {
    const shown = filterNodes(nodesOf(half), { ...NO_TREE_FILTER, ...filter }, hits)
    return { lines: lines(treeRows(shown, (node) => node.startsOpen === true)), found: foundIn(shown) }
  }

  test('a requirement by its name: it stands there alone, on the way to it', () => {
    expect(left({ text: 'old baskets' })).toEqual({ lines: ['Basket', '  Saved basket', '    Old baskets'], found: 1 })
    expect(left({ text: 'sav-002' }).lines).toEqual(['Basket', '  Saved basket', '    Old baskets'])
    expect(left({ text: 'six' })).toEqual({ lines: ['Features', '  Sign in', '    By a code', '      Six numbers'], found: 1 })
  })

  test('a requirement by its text, as the server answers it', () => {
    const hits = new Map([['saved-r', new Set(['REQ-SAV-001'])], ['gone', new Set(['1'])]])
    expect(left({ text: 'password' }, hits)).toEqual({ lines: ['Basket', '  Saved basket', '    Survives sign-in'], found: 1 })
    expect(left({ text: 'password' })).toEqual({ lines: [], found: 0 })
  })

  test('a document by its name keeps its requirements, closed; a folder by its name or its line keeps all that is in it', () => {
    const shown = filterNodes(nodes, { text: 'saved', only: 'all' })
    expect([lines(treeRows(shown, (n) => n.startsOpen === true)), nodeAt('spec:saved', shown).children.length]).toEqual([['Basket', '  Saved basket'], 3])
    expect(left({ text: 'wants buy' })).toEqual({ lines: ['Basket', '  Saved basket', '  Basket merge'], found: 2 })
    expect(left({ text: 'EMPTY' })).toEqual({ lines: ['Empty'], found: 0 })
    expect(left({ text: 'facade' }).lines).toEqual(['Façade broken'])
    // the words are looked for in the names, not in the word that groups the features
    expect(left({ text: 'sign' }).lines).toEqual(['Basket', '  Saved basket', '    Survives sign-in', 'Features', '  Sign in', '    One address, one person', '    By a code', '  Sign out'])
  })

  test('with open flags: exactly the documents whose number is not 0, each with the requirements they are on', () => {
    expect(left({ only: 'flags' })).toEqual({
      lines: ['Basket', '  Saved basket', '    Old baskets', '  Basket merge', 'Checkout', '  Payment', '    The system', 'Features', '  Sign in', '    One address, one person', '    By a code', '      Six numbers'],
      found: 5,
    })
    const counted = [...eachNode(nodes)].filter(({ node }) => (node.kind === 'item' || node.kind === 'feature') && node.flags.open > 0).length
    expect(left({ only: 'flags' }).found).toBe(counted)
  })

  test('only mine; only not agreed; a word on top of them', () => {
    expect(left({ only: 'mine' })).toEqual({ lines: ['Basket', '  Saved basket', '    Old baskets', 'Features', '  Sign in', '    By a code', '      Six numbers'], found: 2 })
    expect(left({ only: 'notAgreed' })).toEqual({ lines: ['Basket', '  Basket merge'], found: 1 })
    expect(left({ only: 'notAgreed' }, null, 'designs')).toEqual({ lines: ['Checkout', '  Payment', '    Card payment'], found: 1 })
    expect(left({ only: 'mine', text: 'survives' })).toEqual({ lines: [], found: 0 })
    // nothing is open in a folder without a document
    expect(left({ only: 'flags', text: 'empty' })).toEqual({ lines: [], found: 0 })
    expect(left({ only: 'mine', text: 'basket' }).lines).toEqual(['Basket', '  Saved basket', '    Old baskets'])
  })

  test('nothing to filter by leaves the tree as it is', () => {
    expect([isTreeFiltered(NO_TREE_FILTER), isTreeFiltered({ text: ' - ', only: 'all' }), isTreeFiltered({ text: '', only: 'mine' }), isTreeFiltered({ text: 'a', only: 'all' })]).toEqual([false, false, true, true])
    expect(filterNodes(nodes, { text: ' - ', only: 'all' })).toEqual(nodes)
  })
})

describe('the rows', () => {
  test('each says its level, its place among those beside it, and how many there are', () => {
    expect(['document:vision', 'folder:basket', 'spec:merge', 'part:saved-r:REQ-SAV-002', 'feature:sign-out'].map((key) => [rowAt(key).level, rowAt(key).posinset, rowAt(key).setsize])).toEqual([[1, 1, 7], [1, 2, 7], [2, 2, 2], [3, 2, 3], [2, 2, 2]])
    expect([rowAt('spec:merge').parentKey, rowAt('spec:merge').parentId, rowAt('spec:fix').parentId, rowAt('part:saved-r:REQ-SAV-002').parentId]).toEqual(['folder:basket', 'basket', null, null])
    // what is in no folder has no number, as on the Contents view (`PartRow`)
    expect(['folder:basket', 'spec:saved', 'spec:fix'].map((key) => rowAt(key).number)).toEqual(['2', '1', ''])
  })

  const closedNone: TreeOpen = { closed: new Set(), toggled: new Map(), closedHere: new Set() }
  const openKeys = (open: Partial<TreeOpen>, path: string | null, areFeaturesOpen = false) =>
    treeRows(nodes, isOpenIn({ ...closedNone, ...open }, path === null ? null : openAt(place, nodes, `/o/acme/specs/SHOP${path}`), areFeaturesOpen)).flatMap((r) => (r.expanded ? [r.key] : []))

  test('folders are open and documents closed; the open document shows its requirements', () => {
    expect(openKeys({}, null)).toEqual(['folder:basket', 'folder:checkout', 'folder:payment'])
    expect(openKeys({}, '/s/saved-slug/requirements')).toEqual(['folder:basket', 'spec:saved', 'folder:checkout', 'folder:payment'])
    expect(openKeys({}, null, true)).toContain('features')
  })

  test('the open document is always in sight, also in a folder that was closed before', () => {
    const closed = new Set(['basket', 'checkout', 'payment'])
    expect(openKeys({ closed }, null)).toEqual([])
    expect(openKeys({ closed }, '/s/pay-slug/requirements')).toEqual(['folder:checkout', 'folder:payment'])
    expect(openKeys({ closed }, '/features/by-code')).toEqual(['features', 'feature:sign-in', 'feature:by-code'])
  })

  test('what the person closed while it was open stays closed, and so does what they opened elsewhere', () => {
    expect(openKeys({ closedHere: new Set(['folder:basket']) }, '/s/saved-slug/requirements')).toEqual(['folder:checkout', 'folder:payment'])
    expect(openKeys({ toggled: new Map([['spec:merge', true], ['features', true]]) }, null)).toEqual(['folder:basket', 'spec:merge', 'folder:checkout', 'folder:payment', 'features'])
    expect(openKeys({ toggled: new Map([['features', false]]) }, null, true)).not.toContain('features')
  })
})

describe('the keys', () => {
  const plain = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }
  const rows = treeRows(nodes, (n) => n.kind === 'folder' || n.key === 'spec:saved')
  const does = (key: string, input: string, more: Partial<typeof plain> = {}) => {
    const done = treeKey(rows, key, { key: input, ...plain, ...more })
    return done && (done.type === 'focus' ? done.key : [done.type, done.row.key, ...(done.type === 'toggle' ? [done.open] : []), ...(done.type === 'move' ? [done.arrow] : [])])
  }

  test('up, down, first and last', () => {
    expect([does('document:vision', 'ArrowDown'), does('folder:basket', 'ArrowUp'), does('spec:fix', 'Home'), does('spec:fix', 'End')]).toEqual(['folder:basket', 'document:vision', 'document:vision', 'features'])
    expect([does('document:vision', 'ArrowUp'), does('features', 'ArrowDown'), does('document:vision', 'Home')]).toEqual([null, null, null])
  })

  test('right opens and goes in, left closes and goes out', () => {
    expect([does('spec:merge', 'ArrowRight'), does('spec:saved', 'ArrowRight'), does('part:saved-r:REQ-SAV-001', 'ArrowRight')]).toEqual([['toggle', 'spec:merge', true], 'part:saved-r:REQ-SAV-001', null])
    expect([does('part:saved-r:REQ-SAV-002', 'ArrowLeft'), does('spec:saved', 'ArrowLeft'), does('document:vision', 'ArrowLeft')]).toEqual(['spec:saved', ['toggle', 'spec:saved', false], null])
  })

  test('Enter and the space bar open a document, a requirement or a folder', () => {
    expect([does('spec:saved', 'Enter'), does('part:saved-r:REQ-SAV-001', ' '), does('folder:basket', 'Enter'), does('folder:empty', 'Enter')]).toEqual([['open', 'spec:saved'], ['open', 'part:saved-r:REQ-SAV-001'], ['toggle', 'folder:basket', false], null])
  })

  test('a letter goes to the next row that begins with it, from the start again after the last', () => {
    expect([does('folder:basket', 'c'), does('folder:checkout', 'C'), does('spec:pay', 'c'), does('document:vision', 'z')]).toEqual(['folder:checkout', 'spec:pay', 'folder:checkout', null])
    expect(does('document:vision', '-')).toBeNull()
  })

  test('Alt and an arrow move what can stand somewhere else', () => {
    expect([does('spec:saved', 'ArrowDown', { altKey: true }), does('folder:basket', 'ArrowRight', { altKey: true })]).toEqual([['move', 'spec:saved', 'ArrowDown'], ['move', 'folder:basket', 'ArrowRight']])
    expect([does('part:saved-r:REQ-SAV-001', 'ArrowDown', { altKey: true }), does('features', 'ArrowUp', { altKey: true }), does('spec:saved', 'x', { altKey: true })]).toEqual([null, null, null])
  })

  test('the keys of the browser stay its own, and a row that is gone does nothing', () => {
    expect([does('spec:saved', 'ArrowDown', { ctrlKey: true }), does('spec:saved', 'f', { metaKey: true }), does('spec:saved', 'Home', { shiftKey: true }), does('spec:saved', 'Tab'), does('spec:gone', 'ArrowDown')]).toEqual([null, null, null, null, null])
  })
})

test('BIG-1: how many features, specs and documents stand below each row; the requirements in a text are none of them', () => {
  const counts = countsBelow(nodes)
  const at = (title: string) => counts.get([...eachNode(nodes)].find(({ node }) => node.title === title)!.node.key)
  expect(at('Basket')).toBe(2)
  // a folder counts what is in the folders inside it
  expect(at('Checkout')).toBe(at('Payment'))
  expect(at('Features')).toBe(3)
  expect(at('Sign in')).toBe(1)
  for (const title of ['Empty', 'Sign out', 'Saved basket']) expect(at(title), title).toBeUndefined()
  expect(countsBelow([]).size).toBe(0)
})

test('a large tree is drawn from its nodes in less than a tenth of a second', () => {
  const many = 1_000
  const big: SpecTree = {
    ...tree,
    tree: { folders: Array.from({ length: 300 }, (_, i) => folder(`f${i}`, i < 60 ? null : `f${i - 60}`, `i${String(i).padStart(4, '0')}`)), places: Array.from({ length: many }, (_, i) => ({ kind: 'spec' as const, id: `s${i}`, folderId: `f${i % 300}`, position: `i${String(i).padStart(4, '0')}` })) },
    specs: Array.from({ length: many }, (_, i) => spec(`s${i}`, `Spec ${i}`, [written(`r${i}`, 'requirements', { parts: Array.from({ length: 8 }, (_, n) => part(`REQ-S-${n + 1}`, `Requirement ${n + 1}`)) })])),
    documents: [], features: [],
  }
  const bigItems = treeItems(big)
  const took = (fn: () => unknown) => {
    const from = performance.now()
    fn()
    return performance.now() - from
  }
  const times = Array.from({ length: 5 }, () => took(() => treeRows(filterNodes(treeNodes(place, big, bigItems, 'requirements', NAMES), { text: 'requirement 8', only: 'all' }), everything))).toSorted((a, b) => a - b)
  expect(times[2]!).toBeLessThan(100)
  expect(items.length).toBe(tree.specs.length + tree.documents.length)
})

describe('two documents of one title', () => {
  const twins: SpecTree = {
    ...tree,
    documents: [...tree.documents, document('system-2', 'system_design', 'The System')],
    features: [...tree.features, feature('sign-in-2', 'Sign in', null), feature('basket-merge', 'Basket merge', null), feature('rules-2', 'Rules', null)],
  }
  const titles = (half: TreeHalf) => [...eachNode(nodesOf(half, twins))].flatMap(({ node }) => (node.kind === 'part' || node.kind === 'folder' ? [] : [node.title]))

  test('each says its short name too, also when one is a feature and the other is none', () => {
    expect(titles('requirements').filter((title) => title.includes('('))).toEqual(['The system (system)', 'Rules (rules)', 'The System (system-2)', 'Sign in (sign-in)', 'Sign in (sign-in-2)', 'Rules (rules-2)'])
    expect(titles('designs').filter((title) => title.startsWith('The'))).toEqual(['The system (system)', 'The System (system-2)'])
  })

  test('a row shows of the short name only what the title does not say', () => {
    const shown = [...eachNode(nodesOf('requirements', twins))].flatMap(({ node }) => (node.inShort ? [`${node.inShort.title}|${node.inShort.end}`] : []))
    expect(shown).toEqual(['The system| (system)', 'Rules|', 'The System| (system-2)', 'Sign in|', 'Sign in| (…-2)', 'Rules| (…-2)'])
    expect([...eachNode(nodes)].some(({ node }) => node.inShort !== undefined)).toBe(false)
  })

  test('among the designs a feature of the same title does not stand: a design alone there keeps its title', () => {
    const alone: SpecTree = { ...tree, features: [feature('system-f', 'The system', null)] }
    const shown = (half: TreeHalf) => [...eachNode(nodesOf(half, alone))].flatMap(({ node }) => (node.title.startsWith('The system') ? [node.title] : []))
    expect([shown('requirements'), shown('designs')]).toEqual([['The system (system)', 'The system (system-f)'], ['The system']])
  })

  test('a feature has the title of the spec that it came from: that is no twin', () => {
    expect(titles('requirements').filter((title) => title === 'Basket merge')).toHaveLength(2)
  })

  test('the search finds one by its short name', () => {
    expect(foundIn(filterNodes(nodesOf('requirements', twins), { text: 'sign-in-2', only: 'all' }))).toBe(1)
    expect(foundIn(filterNodes(nodesOf('requirements', twins), { text: 'sign in', only: 'all' }))).toBeGreaterThan(1)
  })
})

describe('a feature is the one page of its name (DPH-7)', () => {
  /** The picture of the plan: the overview; Basket and Checkout hold others together; a change of two features; one feature with the spec that has its name. */
  const of = (over: Partial<SpecTree> = {}): SpecTree => ({
    ...tree,
    onePage: true,
    tree: {
      folders: [folder('basket-f', null, 'i', 'Basket specs'), folder('inner', 'basket-f', 'i', 'Older'), folder('later', null, 'r', 'Later'), folder('empty', null, 't', 'Empty')],
      places: [
        { kind: 'spec', id: 'first', folderId: 'inner', position: 'i' },
        { kind: 'spec', id: 'both', folderId: 'later', position: 'i' },
        { kind: 'document', id: 'rules', folderId: 'later', position: 'r' },
      ],
    },
    specs: [
      { ...spec('first', 'Saved basket', [written('first-r', 'requirements', { openFlags: flags(2, 1), parts: [part('1', 'Survives sign-in', flags(2, 1))] })], flags(2, 1)), featureIds: ['saved'] },
      { ...spec('both', 'Pay in one step', [written('both-r', 'requirements', { agreed: false })], flags(1)), featureIds: ['pay', 'merge'] },
      spec('loose', 'Move to the new server', [written('loose-r', 'requirements')]),
    ],
    documents: [document('rules', 'steering', 'Rules'), document('vision', 'product', 'Product overview')],
    features: [
      feature('basket', 'Basket', null, { parts: [part('#what-it-does', 'What it does')] }),
      feature('saved', 'Saved basket', 'basket', { openFlags: flags(2), parts: [part('REQ-SAV-001', 'Keep the basket', flags(2))] }),
      feature('merge', 'Basket merge', 'basket', { parts: [part('REQ-MER-001', 'Merge the baskets')] }),
      feature('checkout', 'Checkout', null, { parts: [part('REQ-CHE-001', 'One page')] }),
      feature('pay', 'Payment', 'checkout'),
      feature('confirm', 'Order confirmation', null, { parts: [part('#what-it-does', 'What it does')] }),
    ],
    ...over,
  })
  const one = nodesOf('requirements', of())
  const isShut = (kinds: readonly string[]) => (node: { kind: string }) => !kinds.includes(node.kind)

  test('the overview, the features where they belong, then the folders; nothing is called Features, and a name stands there once', () => {
    expect(lines(treeRows(one, isShut(['item', 'changes'])))).toEqual([
      'Product overview',
      'Basket', '  Saved basket', '    Keep the basket', '    Changes', '  Basket merge', '    Merge the baskets', '    Changes',
      'Checkout', '  One page', '  Payment',
      'Order confirmation', '  What it does',
      'Later', '  Rules', 'Empty', 'Move to the new server',
    ])
    const ids = [...eachNode(one)].flatMap(({ node }) => (node.kind === 'item' ? [node.item.id] : node.kind === 'feature' ? [node.feature.id] : []))
    expect(ids.toSorted()).toEqual([...of().specs, ...of().documents, ...of().features].map((d) => d.id).toSorted())
  })

  test('a change stands below its feature, below the first of the tree where it has several; it cannot be moved there', () => {
    const below = (key: string) => nodeAt(key, one).children.map((c) => [c.kind, c.title, c.href, c.flags.open])
    expect(below('changes:saved')).toEqual([['item', 'Saved basket', '/o/acme/specs/SHOP/s/first-slug/requirements', 2]])
    expect(below('changes:merge')).toEqual([['item', 'Pay in one step', '/o/acme/specs/SHOP/s/both-slug/requirements', 1]])
    expect(nodeAt('changes:merge', one)).toMatchObject({ kind: 'changes', title: 'Changes', href: null, flags: flags(1) })
    // what is open on a change is counted at the change, not at the feature
    expect(nodeAt('feature:saved', one).flags).toEqual(flags(2))
    const rows = treeRows(one, everything)
    expect(isMovable(rowAt('spec:both', rows))).toBe(false)
    expect(isMovable(rowAt('spec:loose', rows))).toBe(true)
    expect(rows.some((r) => r.key === 'changes:pay')).toBe(false)
  })

  test('a folder that only held changes of features is left out; an empty one, and one with something else, stay', () => {
    const folders = [...eachNode(one)].flatMap(({ node }) => (node.kind === 'folder' ? [node.title] : []))
    expect(folders).toEqual(['Later', 'Empty'])
  })

  test('a feature that holds others together looks like a folder and is open in a short tree; one with others below it and requirements shows both', () => {
    expect([...eachNode(one)].flatMap(({ node }) => (node.kind === 'feature' && node.isGroup ? [node.title] : []))).toEqual(['Basket', 'Checkout'])
    const isOpen = (small: boolean) => isOpenIn({ closed: new Set(), toggled: new Map(), closedHere: new Set() }, null, small)
    expect(lines(treeRows(one, isOpen(true))).slice(0, 7)).toEqual(['Product overview', 'Basket', '  Saved basket', '  Basket merge', 'Checkout', '  One page', '  Payment'])
    expect(lines(treeRows(one, isOpen(false))).slice(0, 4)).toEqual(['Product overview', 'Basket', 'Checkout', 'Order confirmation'])
  })

  test('the open page of a change: its feature and what is above are open', () => {
    const open = openAt(place, one, '/o/acme/specs/SHOP/s/both-slug/design')
    expect(open).toMatchObject({ key: 'spec:both', documentId: 'both-r', above: ['feature:basket', 'feature:merge', 'changes:merge'] })
    const shown = lines(treeRows(one, isOpenIn({ closed: new Set(), toggled: new Map(), closedHere: new Set() }, open, false)))
    expect(shown.slice(0, 7)).toEqual(['Product overview', 'Basket', '  Saved basket', '  Basket merge', '    Merge the baskets', '    Changes', '      Pay in one step'])
  })

  test('the search and the filters find a change below its feature, and the feature on the way to it', () => {
    const found = (filter: Partial<TreeFilter>) => {
      const kept = filterNodes(one, { ...NO_TREE_FILTER, ...filter })
      return { lines: lines(treeRows(kept, (node) => node.startsOpen === true)), count: foundIn(kept) }
    }
    expect(found({ text: 'one step' })).toEqual({ lines: ['Basket', '  Basket merge', '    Changes', '      Pay in one step'], count: 1 })
    expect(found({ only: 'mine' })).toEqual({ lines: ['Basket', '  Saved basket', '    Changes', '      Saved basket', '        Survives sign-in'], count: 1 })
    expect(found({ only: 'notAgreed' })).toEqual({ lines: ['Basket', '  Basket merge', '    Changes', '      Pay in one step'], count: 1 })
    expect(found({ text: 'saved' }).count).toBe(2)
  })

  test('among the designs nothing is different', () => {
    const both: SpecTree = { ...tree, onePage: true }
    expect(lines(treeRows(nodesOf('designs', both), everything))).toEqual(lines(treeRows(nodesOf('designs'), everything)))
  })

  test('a spec whose feature is not in the tree stays where its folder is', () => {
    const gone = nodesOf('requirements', of({ features: [] }))
    expect(lines(treeRows(gone, (node) => node.kind === 'folder'))).toEqual(['Product overview', 'Basket specs', '  Older', '    Saved basket', 'Later', '  Pay in one step', '  Rules', 'Empty', 'Move to the new server'])
  })
})
