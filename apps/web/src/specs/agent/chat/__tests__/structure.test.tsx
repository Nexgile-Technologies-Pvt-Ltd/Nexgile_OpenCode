/**
 * DOC-7: a structure of the specification that the agent proposes. Its card as a tree with what goes into each folder, how many of
 * everything Create makes, the links and **Write the new specs** once it was created, **Create all** over several cards, the folder on a
 * new document's card; and the ready starts of a new chat, which fill the question box and send nothing.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChatMessage, AgentChatProposal } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AskAgentView } from '../AskAgentPanel'
import { appliedLine, applyLabel, createdHref, needsConfirm, proposalLine } from '../proposals'
import { offersStarters, ONE_PAGE_STARTERS, SPEC_STARTERS, starterDraft } from '../SpecStarters'
import { contentsPath, specPath } from '../../../paths'
import { createdTogether, structureRows, type StructureProposal } from '../structure'

const ID = '01a2273d-97a2-7000-9e62-0000000000b1'
const SPEC = '01a2273d-97a2-7000-9e62-0000000000b2'
const AT = '2026-12-27T10:00:00.000Z'
const place = { orgSlug: 'acme', projectKey: 'SHOP' }

const folder = (name: string, over: Partial<StructureProposal['folders'][number]> = {}): StructureProposal['folders'][number] => ({ parent: null, name, description: null, there: false, entries: [], specs: [], ...over })
const structure = (over: Partial<StructureProposal> = {}): StructureProposal => ({
  id: 'p1',
  kind: 'structure',
  summary: 'How the shop is divided',
  folders: [
    folder('Foundations', { there: true, entries: [{ kind: 'document', id: ID, title: 'Goals' }] }),
    folder('Shop', { description: 'What a buyer does <b>here</b>' }),
    folder('Accounts'),
    folder('Payments', { parent: 1, entries: [{ kind: 'spec', id: SPEC, title: 'Refunds' }], specs: [{ title: 'Gift cards', type: 'feature', flow: null, about: 'A buyer pays with a card' }, { title: 'Rounding', type: 'bugfix', flow: null, about: null }] }),
  ],
  applied: null,
  ...over,
})
const created = { at: AT, structure: { folders: 3, placed: 2, specs: [{ id: SPEC, slug: 'gift-cards', title: 'Gift cards', documentId: ID }] } }
const document = (id: string, over: Record<string, unknown> = {}): AgentChatProposal =>
  ({ id, kind: 'document', summary: 's', documentType: 'spec', title: 'Instalments', name: 'instalments', specType: 'feature', flow: 'design-first', scope: null, markdown: '## A\n\nB', applied: null, ...over }) as AgentChatProposal
const message = (proposals: AgentChatProposal[], status: AgentChatMessage['status'] = 'done') =>
  ({ id: ID, chatId: ID, role: 'agent', text: 'Here is a structure.', status, errorCode: null, seq: 2, citations: [], proposals, toolsUnreachable: false, costUsd: 0.01, model: 'scripted', context: null, createdAt: AT, finishedAt: AT }) as unknown as AgentChatMessage

const view = (messages: AgentChatMessage[], over: Record<string, unknown> = {}) =>
  render(
    createElement(AskAgentView, {
      state: { chats: [], chatId: messages.length ? ID : null, messages, opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [] },
      place,
      locale: 'en',
      confirmingDelete: null,
      onOpen: () => {},
      onDraft: () => {},
      onSend: () => {},
      onCancel: () => {},
      onAskDelete: () => {},
      onDelete: () => {},
      onApply: () => {},
      onApplyAll: async () => true,
      onAsk: () => {},
      ...over,
    } as unknown as Parameters<typeof AskAgentView>[0]),
  )

describe('the card of a structure', () => {
  test('reads as a tree: each folder before what is in it, in the order of the proposal', () => {
    expect(structureRows(structure().folders).map((r) => [r.folder.name, r.level])).toEqual([['Foundations', 0], ['Shop', 0], ['Payments', 1], ['Accounts', 0]])
    const html = view([message([structure()])])
    expect([...html.matchAll(/data-structure-folder="([^"]+)" data-structure-level="(\d)"/g)].map((m) => [m[1], m[2]])).toEqual([['Foundations', '0'], ['Shop', '0'], ['Payments', '1'], ['Accounts', '0']])
    expect(html).toContain(`data-structure-entry="${SPEC}"`)
    expect(html).toContain('data-structure-spec="Gift cards"')
    expect(textOf(html)).toContain('A buyer pays with a card')
    // what the agent wrote is text
    expect(html).not.toContain('<b>here</b>')
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.structureNote'))
    expect(html).not.toContain('{{')
  })

  test("the answer's new documents show in the folders they go into, also after they were created", () => {
    const card = (id: string, title: string, folder: string[] | undefined, applied: unknown = null) =>
      ({ id, kind: 'document', summary: 'Why', documentType: 'spec', title, name: null, specType: 'feature', flow: null, scope: null, markdown: '# Text', applied, ...(folder ? { folder } : {}) }) as AgentChatProposal
    const cards = [card('p7', 'Instalments', ['shop', 'Payments']), card('p8', 'Vision', ['Foundations'], { at: '2026-12-27T00:00:00.000Z' }), card('p9', 'Loose', undefined), card('p10', 'Elsewhere', ['Payments'])]
    const html = view([message([structure(), ...cards])])
    const placed = [...html.matchAll(/data-structure-(folder|card)="([^"]+)"/g)].map((m) => m[2])
    expect(placed).toEqual(['Foundations', 'p8', 'Shop', 'Payments', 'p7', 'Accounts'])
    expect(textOf(html)).toContain(`Instalments ${en('specs.agent.chat.proposal.structureCard')}`)
    expect(textOf(html)).toContain(`Vision ${en('specs.agent.chat.proposal.structureCardCreated')}`)
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.structureCardsNote'))
    expect(textOf(view([message([structure()])]))).not.toContain(en('specs.agent.chat.proposal.structureCardsNote'))
  })

  test('the structure is read first, wherever the agent proposed it, and a long answer has Create all beside it too', () => {
    const doc = (id: string) => ({ id, kind: 'document', summary: 'Why', documentType: 'product', title: `Text ${id}`, name: id, specType: null, flow: null, scope: null, markdown: '# Text', applied: null }) as AgentChatProposal
    const buttons = (html: string) => (html.match(/data-proposals-create-all=""/g) ?? []).length
    const long = view([message([doc('p1'), doc('p2'), doc('p3'), structure({ id: 'p4' })])], { onApplyAll: async () => true })
    expect(long.indexOf('data-proposal-structure')).toBeLessThan(long.indexOf('Text p1'))
    expect(buttons(long)).toBe(2)
    expect(buttons(view([message([doc('p1'), structure({ id: 'p4' })])], { onApplyAll: async () => true }))).toBe(1)
    expect(buttons(view([message([doc('p1'), doc('p2'), doc('p3'), doc('p5')])], { onApplyAll: async () => true }))).toBe(1)
  })

  test('says what Create makes and, once created, what was made; its link is the complete index; it asks nothing first', () => {
    expect(proposalLine(structure(), en)).toBe('3 new folders, 2 new specs, 2 specs and documents put in folders')
    expect(applyLabel(structure(), en)).toBe(en('specs.agent.chat.proposal.structureCreate'))
    expect(needsConfirm(structure())).toBe(false)
    expect(createdHref(structure(), place)).toBeNull()
    const done = structure({ applied: created as StructureProposal['applied'] })
    expect(appliedLine(done, done.applied!, en)).toContain('3 new folders, 1 new spec, 2 specs and documents put in folders')
    expect(createdHref(done, place)).toBe(contentsPath('acme', 'SHOP'))
  })

  test('once created, its new specs are links, and the agent can be asked to write them; not again after the chat went on', () => {
    const done = structure({ applied: created as StructureProposal['applied'] })
    const html = view([message([done])])
    expect(html).toContain(`href="${specPath('acme', 'SHOP', 'gift-cards')}"`)
    expect(html).toContain('data-structure-write=""')
    expect(html).not.toContain('data-proposal-note')
    const later = { ...message([]), id: SPEC, seq: 4, text: 'Written.' } as AgentChatMessage
    expect(view([message([done]), later])).not.toContain('data-structure-write=""')
  })
})

describe('several cards at once', () => {
  test('the structure is created first, then the documents; one alone, others and an answer still being written have no such button', () => {
    const two = message([document('p1'), structure({ id: 'p2' }), document('p3')])
    expect(createdTogether(two)).toEqual(['p2', 'p1', 'p3'])
    expect(createdTogether({ ...two, status: 'streaming' })).toEqual([])
    expect(createdTogether(message([structure()]))).toEqual([])
    expect(createdTogether(message([document('p1', { applied: { at: AT } }), structure({ id: 'p2' })]))).toEqual([])
    const html = view([two])
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.createAll', { count: 3 }))
    expect(textOf(view([message([structure()])]))).not.toContain('Create all')
  })

  test('a document says which folder it goes into', () => {
    expect(textOf(view([message([document('p1', { folder: ['Shop', 'Payments'] })])]))).toContain('Shop / Payments')
  })
})

describe('the ready starts', () => {
  test('are offered where the person looks at the specification', () => {
    expect((['specs', 'product', 'design'] as const).map((page) => offersStarters({ kind: 'page', page }))).toEqual([true, true, true])
    expect(offersStarters({ kind: 'page', page: 'items' })).toBe(false)
    expect(offersStarters({ kind: 'workItem', itemId: ID })).toBe(false)
    expect(offersStarters(null)).toBe(false)
  })

  test('fill the question box and keep what was typed; each names what to add', () => {
    for (const starter of SPEC_STARTERS) {
      const request = en(starter.request)
      expect(request.length).toBeGreaterThan(40)
      expect(starterDraft(request, '')).toBe(request)
      expect(starterDraft(request, ' A shop for bikes ')).toBe(`${request.trimEnd()} A shop for bikes`)
      expect(starterDraft(request, `${request} A shop`)).toBe(`${request} A shop`)
    }
  })

  test('a new product is asked for one page for each feature where a feature has one (DPH-7); the others stay', () => {
    expect(ONE_PAGE_STARTERS.map((one) => one.id)).toEqual(SPEC_STARTERS.map((one) => one.id))
    expect(ONE_PAGE_STARTERS.slice(1)).toEqual(SPEC_STARTERS.slice(1))
    expect(en(ONE_PAGE_STARTERS[0]!.request)).toContain('one page for each feature')
    expect(en(ONE_PAGE_STARTERS[0]!.request)).not.toMatch(/\bspecs\b/)
    expect(en(ONE_PAGE_STARTERS[0]!.detail)).not.toMatch(/\bspecs\b/)
  })

  test('a new chat shows the four of them on the specification, none on other pages', () => {
    const starts = (starters: boolean) => (view([], { starters }).match(/data-spec-starter="/g) ?? []).length
    expect([starts(true), starts(false)]).toEqual([4, 0])
  })
})
