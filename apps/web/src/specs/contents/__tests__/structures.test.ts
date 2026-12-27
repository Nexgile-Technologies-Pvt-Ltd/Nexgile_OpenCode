/**
 * DOC-7: the starting structures of **Set up folders**: which folders each has, what goes into them, what stays, and what is sent.
 */
import { describe, expect, test } from 'bun:test'
import type { SpecFolder } from '@nexgile/platform-client'
import { ArrangeContentsBody } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import type { PartItem } from '../model'
import { arrangeBodies, linesLeftOut, linesOf, planStructure, STRUCTURES, thereAlready, withoutFolders, type PlannedFolder, type StructureInput } from '../structures'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const spec = (n: number, title: string, over: { folderId?: string | null; repositoryId?: string | null } = {}): PartItem =>
  ({ kind: 'spec', id: id(n), title, folderId: over.folderId ?? null, position: null, spec: { id: id(n), title, repositoryId: over.repositoryId ?? null, documents: [] } }) as unknown as PartItem
const document = (n: number, title: string, kind: 'product' | 'steering' | 'system_design'): PartItem => ({ kind: 'document', id: id(n), title, folderId: null, position: null, document: { id: id(n), title, kind, name: title.toLowerCase() } }) as unknown as PartItem
const folder = (n: number, name: string, parentId: string | null = null): SpecFolder => ({ id: id(n), name, parentId, position: String(n), description: null, updatedAt: '2026-12-27T10:00:00.000Z' })

const DOCS = [document(1, 'Vision', 'product'), document(2, 'Tone', 'steering'), document(3, 'Services', 'system_design')]
const input = (over: Partial<StructureInput>): StructureInput => ({ structure: 'parts', names: '', items: DOCS, features: [], repositories: [], ...over })
const plan = (over: Partial<StructureInput>) => planStructure(input(over), en)
const pathOf = (folders: readonly PlannedFolder[], i: number): string => (folders[i]!.parent === null ? '' : `${pathOf(folders, folders[i]!.parent!)}/`) + folders[i]!.name
const shape = (folders: readonly PlannedFolder[]) => folders.map((f, i) => `${pathOf(folders, i)}${f.items.length ? `: ${f.items.map((x) => x.title).join(', ')}` : ''}`)

describe('the names that people type', () => {
  test('one on each line, without list marks, each once', () => {
    expect(linesOf('- Catalogue\n\n 2. Checkout \n* catalogue\n3) Accounts\n•  Orders\n2026 plan')).toEqual(['Catalogue', 'Checkout', 'Accounts', 'Orders', '2026 plan'])
    expect(linesOf(' \n ')).toEqual([])
    expect(linesOf('x'.repeat(500))[0]!.length).toBe(120)
  })
})

describe('a product that begins', () => {
  test('by part: what holds everywhere first, then the parts in their order', () => {
    expect(shape(plan({ names: 'Catalogue\nCheckout' }))).toEqual(['Foundations: Vision, Tone, Services', 'Foundations/Roles and rights', 'Foundations/Data', 'Foundations/Quality', 'Catalogue', 'Checkout', 'Interfaces to other systems', 'Operation'])
  })

  test('a part named like one of the folders is that folder, and not a second one', () => {
    expect(shape(plan({ names: 'operation\nCheckout' })).filter((x) => x.toLowerCase().startsWith('operation'))).toEqual(['operation'])
  })

  test('typed lines past what one step makes are named, so that nobody believes they were made', () => {
    const typed = Array.from({ length: 120 }, (_, i) => `Part ${i}`).join('\n')
    const p = plan({ names: typed })
    expect(p.length).toBe(100)
    const left = linesLeftOut(typed, p)
    expect(left.length + p.filter((f) => f.name.startsWith('Part ')).length).toBe(120)
    expect(left.at(-1)).toBe('Part 119')
    // a line under the name of a folder of the structure is that folder, in any case
    expect(linesLeftOut('foundations\nSearch\nsearch', plan({ names: 'foundations\nSearch' }))).toEqual([])
  })

  test('as a requirements document: the parts under Functions, each document where such a document has it', () => {
    const p = shape(plan({ structure: 'requirements', names: 'Catalogue' }))
    expect(p.slice(0, 4)).toEqual(['Introduction and scope: Vision', 'Constraints and rules: Tone', 'Functions', 'Functions/Catalogue'])
    expect(p).toContain('Quality/Security and privacy')
    expect(p).toContain('Architecture: Services')
    expect(p.at(-1)).toBe('Verification')
  })

  test('by release, and a system that is replaced step by step', () => {
    expect(shape(plan({ structure: 'releases', names: 'Release 1\nLater' }))).toEqual(['Foundations: Vision, Tone, Services', 'Release 1', 'Later'])
    expect(shape(plan({ structure: 'replacement', names: 'Orders\nStock' })).slice(1)).toEqual(['The system of today', 'The new system', 'Steps', 'Steps/Orders', 'Steps/Stock', 'Switch-over and clean-up'])
  })
})

describe('a product that exists', () => {
  const s = (n: number) => ({ id: id(n) }) as StructureInput['features'][number]['specs'][number]
  const features: StructureInput['features'] = [
    { id: id(50), parentId: null, title: 'Shop', specs: [] },
    { id: id(51), parentId: id(50), title: 'Checkout', specs: [s(10), s(11)] },
    { id: id(52), parentId: null, title: 'Accounts', specs: [s(11), s(12)] },
    { id: id(53), parentId: null, title: 'Reports', specs: [] },
  ]
  const specs = [spec(10, 'Cart'), spec(11, 'Guest'), spec(12, 'Sign-in'), spec(13, 'Loose')]

  test('along the features: only those with specs, each spec once, at the first feature that it changes', () => {
    expect(shape(plan({ structure: 'features', items: specs, features }))).toEqual(['Foundations', 'Shop', 'Shop/Checkout: Cart, Guest', 'Accounts: Sign-in'])
    expect(plan({ structure: 'features', items: specs, features: [features[3]!] })).toEqual([])
  })

  test('deeper than five levels goes into the fifth, and a hundred folders at most', () => {
    const deep = Array.from({ length: 7 }, (_, i) => ({ id: id(60 + i), parentId: i === 0 ? null : id(59 + i), title: `L${i + 1}`, specs: i === 6 ? [s(10)] : [] }))
    expect(shape(plan({ structure: 'features', items: specs, features: deep })).at(-1)).toBe('L1/L2/L3/L4/L5: Cart')
    const wide = Array.from({ length: 30 }, (_, i) => [{ id: id(1000 + i), parentId: null, title: `F${i}`, specs: [] }, ...Array.from({ length: 5 }, (_, j) => ({ id: id(2000 + i * 10 + j), parentId: id(1000 + i), title: `F${i}.${j}`, specs: [s(3000 + i * 10 + j)] }))]).flat()
    const many = wide.flatMap((f) => f.specs.map((x) => ({ ...spec(1, f.title), id: x.id })))
    const p = plan({ structure: 'features', items: many, features: wide })
    expect(p.length).toBe(100)
    // nothing is lost: it is in the folder above
    expect(p.reduce((n, f) => n + f.items.length, 0)).toBe(150)
  })

  test('by repository: with the owner where two have the same name', () => {
    const repositories = [{ id: id(70), fullName: 'acme/shop' }, { id: id(71), fullName: 'acme/erp' }, { id: id(72), fullName: 'other/shop' }]
    const items = [spec(10, 'Cart', { repositoryId: id(70) }), spec(11, 'Export', { repositoryId: id(71) }), spec(12, 'Loose')]
    expect(shape(plan({ structure: 'repositories', items, repositories }))).toEqual(['Foundations', 'acme/shop: Cart', 'erp: Export'])
    expect(plan({ structure: 'repositories', items: [spec(12, 'Loose')], repositories })).toEqual([])
  })
})

describe('what is sent', () => {
  const there = [folder(80, 'foundations'), folder(81, 'Data', id(80)), folder(82, 'Data')]

  test('a folder that is there is used; one that was taken out goes with what is in it', () => {
    const full = plan({ names: 'Catalogue' })
    expect(thereAlready(full, there)).toEqual([id(80), null, id(81), null, null, null, null])
    const less = withoutFolders(full, new Set([0]))
    expect(shape(less)).toEqual(['Catalogue', 'Interfaces to other systems', 'Operation'])
    expect(withoutFolders(full, new Set([1, 2])).map((f) => f.parent)).toEqual([null, 0, null, null, null])
  })

  test('the request is one that the server takes; what is in its folder already is not sent again', () => {
    for (const structure of STRUCTURES.filter((x) => x !== 'features' && x !== 'repositories')) for (const body of arrangeBodies(plan({ structure, names: 'A\nB' }), [], [])) expect(ArrangeContentsBody.safeParse(body).success).toBe(true)
    const inPlace = { ...DOCS[0]!, folderId: id(80) }
    const [body] = arrangeBodies(plan({ items: [inPlace, DOCS[1]!] }), there, null)
    expect(body!.folders[0]!.entries).toEqual([{ kind: 'document', id: id(2) }])
  })

  test('a spec is started in each new folder that would be empty, never one there is, and fifty at most', () => {
    const p = plan({ names: 'Catalogue\nCheckout' })
    const started = (titles: string[] | null) => arrangeBodies(p, there, titles)[0]!.folders.flatMap((f) => f.specs.map((x) => x.name))
    // Foundations has folders in it, and Data is there
    expect(started([])).toEqual(['Roles and rights', 'Quality', 'Catalogue', 'Checkout', 'Interfaces to other systems', 'Operation'])
    expect(started(['checkout'])).not.toContain('Checkout')
    expect(started(null)).toEqual([])
    expect(arrangeBodies(plan({ structure: 'releases', names: Array.from({ length: 80 }, (_, i) => `R${i}`).join('\n') }), [], [])[0]!.folders.flatMap((f) => f.specs)).toHaveLength(50)
  })

  test('more than 500 parts take several requests, and each goes once', () => {
    const items = Array.from({ length: 1_203 }, (_, i) => spec(5000 + i, `S${i}`, { repositoryId: i % 2 ? id(70) : id(71) }))
    const bodies = arrangeBodies(plan({ structure: 'repositories', items, repositories: [{ id: id(70), fullName: 'a/x' }, { id: id(71), fullName: 'a/y' }] }), [], null)
    expect(bodies.map((b) => b.folders.reduce((n, f) => n + f.entries.length, 0))).toEqual([500, 500, 203])
    expect(new Set(bodies.flatMap((b) => b.folders.flatMap((f) => f.entries.map((e) => e.id)))).size).toBe(1_203)
    for (const body of bodies) expect(ArrangeContentsBody.safeParse(body).success).toBe(true)
  })
})
