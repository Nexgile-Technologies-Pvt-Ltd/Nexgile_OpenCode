/** DOC-7: a new spec is on one card of an answer: `eachSpecOnce` with the cards in either order. */
import { describe, expect, test } from 'bun:test'
import type { AgentChatProposal } from '@nexgile/platform-client'
import { eachSpecOnce, inFolders } from '../planned-specs.ts'

type Structure = Extract<AgentChatProposal, { kind: 'structure' }>
type Folder = Structure['folders'][number]
const plan = (title: string): Folder['specs'][number] => ({ title, type: 'feature', flow: null, about: null })
const folder = (name: string, parent: number | null, titles: string[], over: Partial<Folder> = {}): Folder => ({ name, parent, description: null, there: false, entries: [], specs: titles.map(plan), ...over })
const structure = (folders: Folder[], over: Partial<Structure> = {}): AgentChatProposal => ({ id: 'p1', kind: 'structure', summary: 'How it is divided', folders, applied: null, ...over }) as AgentChatProposal
const spec = (id: string, title: string, over: Record<string, unknown> = {}): AgentChatProposal =>
  ({ id, kind: 'document', summary: 'Why', documentType: 'spec', title, name: null, specType: 'feature', flow: null, scope: null, markdown: '# Text\n', applied: null, ...over }) as AgentChatProposal
const seen = (proposals: readonly AgentChatProposal[]) =>
  proposals.map((p) => (p.kind === 'structure' ? p.folders.map((f) => [f.name, f.specs.map((s) => s.title)]) : p.kind === 'document' ? [p.title, p.folder ?? null] : p.kind))

describe('each new spec on one card', () => {
  const folders = [folder('Shop', null, ['Search']), folder('Money', 0, ['Payments', 'Refunds'])]

  test('the card with the text keeps the spec and takes the folder that was planned for it, whichever came first', () => {
    const expected = [[['Shop', ['Search']], ['Money', ['Refunds']]], ['Payments', ['Shop', 'Money']]]
    expect(seen(eachSpecOnce([structure(folders), spec('p2', 'payments ')]))).toEqual([expected[0]!, ['payments ', ['Shop', 'Money']]])
    expect(seen(eachSpecOnce([spec('p2', 'Payments'), structure(folders)]))).toEqual([expected[1]!, expected[0]!])
  })

  test('a folder that the card names itself is kept', () => {
    expect(seen(eachSpecOnce([structure(folders), spec('p2', 'Payments', { folder: ['Checkout'] })]))[1]).toEqual(['Payments', ['Checkout']])
  })

  test('titles without Latin letters are compared as words', () => {
    expect(seen(eachSpecOnce([structure([folder('账户', null, ['登录', '注册'])]), spec('p2', '登录')]))).toEqual([[['账户', ['注册']]], ['登录', ['账户']]])
  })

  test('a structure with nothing left to do goes; one that still makes or fills a folder stays', () => {
    expect(eachSpecOnce([structure([folder('Money', null, ['Payments'], { there: true })]), spec('p2', 'Payments')]).map((p) => p.id)).toEqual(['p2'])
    expect(eachSpecOnce([structure([folder('Money', null, ['Payments'])]), spec('p2', 'Payments')]).map((p) => p.id)).toEqual(['p1', 'p2'])
  })

  test('cards get the folder that a structure names them in, but a note, a feature and what was created', () => {
    const cards = [spec('p1', 'Payments'), spec('p2', 'Vision', { documentType: 'product', name: 'vision', folder: ['Old'] }), spec('p3', 'Wishes', { documentType: 'feature' }), spec('p4', 'Notes', { documentType: 'note' }), spec('p5', 'Done', { applied: { at: '2026-12-27T00:00:00.000Z' } })]
    const named = new Map(cards.map((c) => [c.id, ['Money']]))
    expect(seen(inFolders(cards, named))).toEqual([['Payments', ['Money']], ['Vision', ['Money']], ['Wishes', null], ['Notes', null], ['Done', null]])
  })

  test('the cards of a structure stand in its order, and what it does not name stays where it is', () => {
    const cards = ['p1', 'p2', 'p3', 'p4'].map((id) => spec(id, `Spec ${id}`))
    expect(inFolders(cards, new Map([['p4', ['A']], ['p1', ['B']], ['p3', ['B']]])).map((p) => p.id)).toEqual(['p4', 'p2', 'p1', 'p3'])
  })

  test('what was created, and documents that are no specs, change nothing', () => {
    const all = [
      [structure(folders, { applied: { at: '2026-12-27T00:00:00.000Z' } as never }), spec('p2', 'Payments')],
      [structure(folders), spec('p2', 'Payments', { applied: { at: '2026-12-27T00:00:00.000Z' } })],
      [structure(folders), spec('p2', 'Payments', { documentType: 'product', name: 'payments' })],
      [structure(folders)],
    ]
    for (const proposals of all) expect(eachSpecOnce(proposals)).toEqual(proposals)
  })
})
