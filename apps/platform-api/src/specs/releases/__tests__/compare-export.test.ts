/** SCP-4.2 without a database: what a comparison says about documents and approvals, and the zip's paths, sums and list of contents. */
import { describe, expect, test } from 'bun:test'
import type { StoredDecision } from '../../scope/decisions.ts'
import { compareApprovals, compareDecisions, compareDocuments, type SideDocument } from '../compare.ts'
import type { HeldApproval, HeldDocument } from '../contents.ts'
import { contentsFile, documentPaths, sumsFile } from '../export.ts'

const doc = (id: string, over: Partial<SideDocument> = {}): SideDocument => ({ documentId: id, kind: 'steering', name: id, title: id, parentId: null, specId: null, specTitle: null, sha256: 'same', ...over })

describe('compareDocuments', () => {
  test('nothing changed: no line; two empty projects neither', () => {
    expect(compareDocuments([doc('a'), doc('b')], [doc('b'), doc('a')])).toEqual({ changes: [], unchanged: 2 })
    expect(compareDocuments([], [])).toEqual({ changes: [], unchanged: 0 })
  })

  test('a renamed document is renamed, never removed and added; its words and its place are told apart', () => {
    const from = [doc('a'), doc('b'), doc('c'), doc('d'), doc('gone', { specId: 's1', specTitle: 'Old spec', kind: 'design', name: null })]
    const to = [doc('new'), doc('a', { name: 'a2', title: 'a2' }), doc('b', { sha256: 'other' }), doc('c', { parentId: 'a' }), doc('d')]
    const { changes, unchanged } = compareDocuments(from, to)
    expect(unchanged).toBe(1)
    expect(changes.map((c) => [c.documentId, c.change, c.text, c.renamed, c.fromTitle, c.moved])).toEqual([
      ['new', 'added', false, false, null, false],
      ['a', 'changed', false, true, 'a', false],
      ['b', 'changed', true, false, null, false],
      ['c', 'changed', false, false, null, true],
      ['gone', 'removed', false, false, null, false],
    ])
    expect(changes[4]!.spec).toEqual({ id: 's1', title: 'Old spec' })
  })

  test("a renamed spec renames each of its documents, whose own names are its kinds'", () => {
    const [c] = compareDocuments([doc('a', { specId: 's', specTitle: 'Checkout', title: 'Design', name: null })], [doc('a', { specId: 's', specTitle: 'Till 東京', title: 'Design', name: null })]).changes
    expect(c).toMatchObject({ change: 'changed', renamed: true, fromTitle: null, fromSpecTitle: 'Checkout', spec: { id: 's', title: 'Till 東京' }, text: false })
  })

  test('a changed file name with the same title is a rename too', () => {
    expect(compareDocuments([doc('a', { title: 'Tech', name: 'tech' })], [doc('a', { title: 'Tech', name: 'stack' })]).changes[0]).toMatchObject({ renamed: true, fromTitle: 'tech' })
  })
})

describe('compareApprovals', () => {
  const approval = (id: string, over: Partial<HeldApproval> = {}) => ({ approvalId: id, specId: 's', phase: 'design', step: null, userId: 'u1', name: 'Ann', guestDomain: null, approvedAt: new Date(0), ...over })
  test('one given again after a reopening is neither gained nor lost; another person, phase or step is', () => {
    expect(compareApprovals([approval('1')], [approval('2')])).toEqual({ gained: [], lost: [] })
    for (const over of [{ userId: 'u2' }, { phase: 'tasks' }, { step: 'Legal' }, { specId: 's2' }]) {
      const { gained, lost } = compareApprovals([approval('1')], [approval('2', over)])
      expect([gained.map((a) => a.approvalId), lost.map((a) => a.approvalId)]).toEqual([['2'], ['1']])
    }
  })
  test('without an account, only the same approval counts as the same', () => {
    expect(compareApprovals([approval('1', { userId: null })], [approval('1', { userId: null })])).toEqual({ gained: [], lost: [] })
    expect(compareApprovals([approval('1')], [approval('1', { userId: null })])).toEqual({ gained: [], lost: [] })
    expect(compareApprovals([approval('1', { userId: null })], [approval('2', { userId: null })]).gained).toHaveLength(1)
  })
})

describe('compareDecisions', () => {
  const decided = (anchor: string, title: string, over: Partial<StoredDecision> = {}): StoredDecision => ({ documentId: 'd', specId: 's', anchor, title, ...over })
  const specs = new Map([['s', 'Checkout']])
  const compare = (from: StoredDecision[], to: StoredDecision[], ids: Record<string, string | null> = {}) => compareDecisions(from, to, specs, (_d, id) => (id in ids ? ids[id]! : id)).map((c) => [c.id, c.from?.importance ?? null, c.to?.importance ?? null, c.from?.days ?? null, c.to?.days ?? null])

  test('another importance, value or effort is a change; who said it, another number and other words are not', () => {
    expect(compare([decided('1', 'Pay', { importance: 'must', saidBy: 'Sales' })], [decided('2', 'Pay', { importance: 'must', saidBy: 'Support' })], { '1': '2' })).toEqual([])
    expect(compare([decided('1', 'Pay', { importance: 'must' })], [decided('1', 'Pay by card', { importance: 'must' })])).toEqual([])
    expect(compare([decided('1', 'Pay', { importance: 'must', days: 2 })], [decided('3', 'Pay', { importance: 'not_now', days: 2 })], { '1': '3' })).toEqual([['3', 'must', 'not_now', 2, 2]])
    // the same size, which stands for more days now
    expect(compare([decided('1', 'Pay', { size: 'M', days: 3 })], [decided('1', 'Pay', { size: 'M', days: 5 })])).toEqual([['1', null, null, 3, 5]])
    expect(compareDecisions([decided('1', 'Pay', { value: 1 })], [decided('1', 'Pay', { value: 2 })], specs, (_d, id) => id)).toEqual([{ documentId: 'd', spec: { id: 's', title: 'Checkout' }, id: '1', title: 'Pay', from: { importance: null, value: 1, effort: null, days: null }, to: { importance: null, value: 2, effort: null, days: null } }])
  })

  test('two that changed places are the ones they were; one that is new or that nobody decides any more is listed; one that is gone from the text is not', () => {
    const [pay, points] = [{ importance: 'must' as const }, { importance: 'could' as const }]
    expect(compare([decided('1', 'Pay', pay), decided('2', 'Points', points)], [decided('1', 'Points', points), decided('2', 'Pay', pay)], { '1': '2', '2': '1' })).toEqual([])
    expect(compare([decided('1', 'Pay', pay)], [decided('1', 'Pay', pay), decided('2', 'Points', points)])).toEqual([['2', null, 'could', null, null]])
    expect(compare([decided('1', 'Pay', pay), decided('2', 'Points', points)], [decided('1', 'Pay', pay)])).toEqual([['2', 'could', null, null, null]])
    expect(compare([decided('1', 'Pay', pay), decided('2', 'Points', points)], [decided('1', 'Pay', pay)], { '2': null })).toEqual([])
    // and the next one, which has its number now, is new
    expect(compare([decided('2', 'Points', points)], [decided('2', 'Print', pay)], { '2': null })).toEqual([['2', null, 'must', null, null]])
    // the same ID in another document is another requirement
    expect(compare([decided('1', 'Pay', pay)], [{ ...decided('1', 'Pay', pay), documentId: 'e' }])).toHaveLength(2)
  })
})

const held = (id: string, over: Partial<HeldDocument> = {}): HeldDocument => ({
  documentId: id, versionId: `v-${id}`, kind: 'steering', name: id, title: id, parentId: null, position: null, approved: false, exportPath: null, specId: null, specSlug: null, specTitle: null, specType: null, revision: 1, sizeBytes: 1, sha256: '0', ...over,
})
const ROOTS = { specsRoot: 'docs/specs', steeringRoot: 'docs/steering' }

describe('the paths of the zip', () => {
  test('two documents that would share a file, on a disk that does not tell cases apart either, get one each', () => {
    const paths = documentPaths(ROOTS, [held('1', { name: 'tech' }), held('2', { name: 'tech' }), held('3', { name: 'Tech' }), held('4', { kind: 'design', name: null, specId: 's', specSlug: 'checkout', specTitle: 'Checkout', specType: 'feature' })])
    expect([...paths.values()]).toEqual(['docs/steering/tech.md', 'docs/steering/tech-2.md', 'docs/steering/Tech-3.md', 'docs/specs/checkout/design.md'])
  })
  test("a document cannot take the place of the zip's own files, and an unsafe path is never written", () => {
    const paths = documentPaths({ specsRoot: '.', steeringRoot: '..' }, [held('1', { name: 'x' })])
    expect([...paths.values()]).toEqual(['documents/1.md'])
  })
  test("DSI-1: an API contract keeps its file name in its spec's `api` folder, also beside one of the same name in another spec", () => {
    const contract = (id: string, specSlug: string) => held(id, { kind: 'contract', name: 'orders.yaml', title: 'orders.yaml', specId: specSlug, specSlug, specTitle: specSlug, specType: 'feature' })
    expect([...documentPaths(ROOTS, [contract('1', 'checkout'), contract('2', 'refunds')]).values()]).toEqual(['docs/specs/checkout/api/orders.yaml', 'docs/specs/refunds/api/orders.yaml'])
  })
})

describe('SHA256SUMS', () => {
  test('one line for each file by path, two spaces between, as sha256sum reads it', () => {
    expect(sumsFile([{ path: 'b.md', content: 'hello\n' }, { path: 'a.bin', content: new Uint8Array() }])).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  a.bin\n5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03  b.md\n',
    )
    expect(sumsFile([])).toBe('')
  })
})

test('CONTENTS.md: names with the signs of Markdown and HTML stay words; nobody left is said', () => {
  const release = { id: 'r', projectId: 'p', name: 'June | *2026*', kind: 'baseline', date: '2027-06-30', note: 'One\n<script>alert(1)</script>', scope: { type: 'project' }, frozenAt: new Date(Date.UTC(2027, 5, 30, 10, 5)), frozenByName: null, repositories: [{ repositoryId: null, fullName: 'acme/shop', refType: 'tag', ref: 'v2' }], counts: { documents: 1, specs: 0, features: 0, approvals: 1, workItems: 2, testCases: 3, pendingSuggestions: 4, openPoints: 5, unapprovedPhases: 6 } }
  const text = contentsFile({
    project: { key: 'SHOP', name: 'Shop' },
    release: release as never,
    documents: [{ ...held('1', { title: 'Tech\n| x' }), path: 'docs/steering/tech.md', content: '', fileSha256: 'abc' }],
    assets: [],
    specs: [{ id: 's', slug: 's', title: 'Checkout', type: 'feature', phases: [{ phase: 'design', approved: true }] }],
    approvals: [
      { approvalId: 'a', specId: 's', phase: 'design', step: 'Legal', userId: null, name: null, guestDomain: null, approvedAt: new Date(0) },
      { approvalId: 'b', specId: 's', phase: 'design', step: 'Customer', userId: 'g', name: 'Mara | Klein', guestDomain: 'client.example', approvedAt: new Date(0) },
    ],
    decisions: [
      { specId: 's', documentId: '1', anchor: '2', title: 'Pay by | card', importance: 'must', value: 5, effort: { size: 'M' }, days: 3, saidBy: 'Sales | <b>May</b>' },
      { specId: 's', documentId: '1', anchor: '3', title: 'Points', importance: 'not_now', value: null, effort: { days: 1 }, days: 1 },
      { specId: 's', documentId: '1', anchor: 'REQ-CHK-004', title: '', importance: null, value: 2, effort: null, days: null },
    ],
    takenOver: [],
  })
  expect(text).toStartWith('# June \\| \\*2026\\*\n\nOne  \n\\<script>alert(1)\\</script>\n\n| What | Value |\n|---|---|\n')
  expect(text).toContain('| Frozen at | 2027-06-30 10:05 UTC |\n| Frozen by | An account that is not there any more |')
  expect(text).toContain('| Repository | acme/shop, tag v2 |')
  expect(text).toContain('| `docs/steering/tech.md` | Tech \\| x (Steering) |  |  | `abc` |')
  expect(text).toContain('| Checkout | Design | Legal | An account that is not there any more | 1970-01-01 00:00 UTC |')
  // SGN-2.2: a guest's approval says that it is one
  expect(text).toContain('| Checkout | Design | Customer | Mara \\| Klein (guest, client.example) | 1970-01-01 00:00 UTC |')
  // SCP-11: what was decided, in words
  expect(text).toContain('## What was decided about the requirements\n')
  expect(text).toContain('| Checkout | 2: Pay by \\| card | Must | 5 | M (3 days) | Sales \\| \\<b>May\\</b> |\n| Checkout | 3: Points | Not now |  | 1 day |  |\n| Checkout | REQ-CHK-004 |  | 2 |  |  |')
  // no element of HTML: each "<" has its backslash
  expect(text).not.toMatch(/(?<!\\)</)
})
