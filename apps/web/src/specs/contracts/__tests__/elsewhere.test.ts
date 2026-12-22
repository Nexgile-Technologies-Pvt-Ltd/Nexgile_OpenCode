/**
 * An API contract (DSI-1) on the other pages: its address and every link to it (a notification, the agent's answers and
 * changes, a mention, a work item's Context, the project's history), its file name in the Checks tab, a share and the
 * agent's proposal, the size of a paste, the words of the activity, an import and a drift check.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChatCitation, AgentChatProposal, AgentChatTurnChange, DocumentMention, SpecActivityEntry, SpecImportFile, WorkItemContextLink } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { changeHref } from '../../agent/chat/answer-changes'
import { citationHref } from '../../agent/chat/answer'
import { appliedLine, applyLabel, createdHref, proposalLine } from '../../agent/chat/proposals'
import { ChecksPanel } from '../../checks/ChecksPanel'
import { checksStore, EMPTY_CHECKS_VIEW } from '../../checks/store'
import { activityWords } from '../../components/ActivityList'
import { mentionPath } from '../../design-docs/mentions-model'
import { countsWords } from '../../drift/model'
import { CONTRACT_PASTE_MAX_BYTES, PASTE_MAX_BYTES, pasteByteLimit, pasteRefusal, pasteRefusalKey, statusLine } from '../../editor/status'
import { contextHref } from '../../items/context-model'
import { specsNotificationLink } from '../../notification-links'
import { matchSpecsRoute, specContractPath, specPartPath } from '../../paths'
import { refusalKey } from '../../repo/model'
import { sharedFileName } from '../../shares/model'
import { timelineDocuments } from '../../versions/timeline-model'

const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
const SPEC = '01a2273d-97a2-7000-9e62-0000000000c1'
const THREAD = '01a2273d-97a2-7000-9e62-0000000000e1'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const PAGE = `/o/acme/specs/NEX/s/orders/contract/${DOC}`
const place = { orgSlug: 'acme', projectKey: 'NEX' }

describe('the address', () => {
  test('one page for each contract, by its id; the id in capitals is the same page', () => {
    expect(matchSpecsRoute(`NEX/s/orders/contract/${DOC}`)).toEqual({ page: 'contract', key: 'NEX', specSlug: 'orders', documentId: DOC })
    expect(matchSpecsRoute(`NEX/s/orders/contract/${DOC.toUpperCase()}`)).toEqual({ page: 'contract', key: 'NEX', specSlug: 'orders', documentId: DOC })
    for (const rest of ['NEX/s/orders/contract', 'NEX/s/orders/contract/orders.yaml', `NEX/s/orders/contract/${DOC}/more`, `NEX/s/orders/requirements/${DOC}`, `NEX/s/../contract/${DOC}`]) expect([rest, matchSpecsRoute(rest).page]).toEqual([rest, 'notFound'])
  })

  test('built with a comment open or on a view; other kinds keep their own page, an unknown one has none', () => {
    expect(specContractPath('acme', 'NEX', 'orders', DOC)).toBe(PAGE)
    expect(specContractPath('acme', 'NEX', 'orders', DOC, { threadId: THREAD, view: 'read' })).toBe(`${PAGE}?thread=${THREAD}`)
    expect(specContractPath('acme', 'NEX', 'orders', DOC, { view: 'changes' })).toBe(`${PAGE}?view=changes`)
    expect(specContractPath('acme', 'NEX', '../x', '../../evil')).toBe('/o/acme/specs/NEX/s/..%2Fx/contract/..%2F..%2Fevil')
    expect(specPartPath('acme', 'NEX', 'orders', { kind: 'contract', documentId: DOC })).toBe(PAGE)
    expect(specPartPath('acme', 'NEX', 'orders', { kind: 'design', documentId: DOC })).toBe('/o/acme/specs/NEX/s/orders/design')
    expect(specPartPath('acme', 'NEX', 'orders', { kind: 'steering', documentId: DOC })).toBeNull()
  })
})

describe('links to it', () => {
  test('a notification opens it at the comment; without a usable id it opens the spec', () => {
    const link = (payload: Record<string, unknown>, type = 'specs.comment.mentioned') => specsNotificationLink({ type, payload: { projectKey: 'NEX', specSlug: 'orders', documentKind: 'contract', threadId: THREAD, ...payload } }, { slug: 'acme' })
    expect(link({ documentId: DOC })).toBe(`${PAGE}?thread=${THREAD}`)
    expect(link({ documentId: DOC }, 'specs.suggestion.created')).toBe(PAGE)
    expect(link({})).toBe('/o/acme/specs/NEX/s/orders')
    expect(link({ documentId: 'orders.yaml' })).toBe('/o/acme/specs/NEX/s/orders')
  })

  test("the agent's sources and changes, a mention, a work item's Context and the project's history", () => {
    const citation: AgentChatCitation = { kind: 'doc', marker: `[doc:${DOC}#x]`, documentId: DOC, blockId: '', specId: SPEC, specName: 'Orders', specSlug: 'orders', documentKind: 'contract', title: 'orders.yaml' }
    expect(citationHref(citation, place)?.split('#')[0]).toBe(PAGE)
    const change: AgentChatTurnChange = { documentId: DOC, specSlug: 'orders', specName: 'Orders', kind: 'contract', name: null, title: 'orders.yaml', suggestions: 1, comments: 0, threadId: null }
    expect(changeHref(change, CHAT, place)).toBe(`${PAGE}?chat=${CHAT}`)
    expect(mentionPath({ target: 'document', documentId: DOC, documentKind: 'contract', documentName: null, specSlug: 'orders', heading: null } as unknown as DocumentMention, 'acme', 'NEX')).toBe(PAGE)
    expect(contextHref('acme', 'NEX', { kind: 'document', targetId: DOC, key: null, document: { kind: 'contract', specId: SPEC, specSlug: 'orders', specTitle: 'Orders', name: null } } as WorkItemContextLink)).toBe(PAGE)
    const docs = timelineDocuments('acme', 'NEX', [{ id: SPEC, slug: 'orders', title: 'Orders', documents: [] }], [], [{ id: DOC, specId: SPEC, specSlug: 'orders', specTitle: 'Orders', name: 'orders.yaml' }])
    expect(docs.get(DOC)).toEqual({ id: DOC, label: 'Orders — orders.yaml', href: PAGE, specId: SPEC })
  })
})

describe('its name and its limits', () => {
  test('a contract is called by its file, a share of one too', () => {
    expect(sharedFileName({ kind: 'contract', name: 'orders.openapi.yaml' })).toBe('orders.openapi.yaml')
    checksStore.update('contract-elsewhere', { ...EMPTY_CHECKS_VIEW, status: 'ready', kind: 'design', findings: [{ code: 'CONTRACT_SYNTAX', source: 'contract', severity: 'error', file: 'contract', document: 'orders.yaml', line: 14, message: 'x', id: 'o-0', text: 'Not YAML', underlined: false }] })
    const text = textOf(render(createElement(ChecksPanel, { ctx: { documentId: 'contract-elsewhere' } })))
    expect(text).toContain(en('specs.productDocs.checks.lineIn', { file: 'orders.yaml', line: 14 }))
    expect(text).toContain(en('specs.contracts.checks.source'))
  })

  test('one paste adds up to 900 KB to a contract, 256 KB to every other document', () => {
    expect(pasteByteLimit('contract')).toBe(CONTRACT_PASTE_MAX_BYTES)
    expect(pasteByteLimit('design')).toBe(PASTE_MAX_BYTES)
    const max = 2 * 1024 * 1024
    expect(pasteRefusal('a'.repeat(CONTRACT_PASTE_MAX_BYTES), 0, max, CONTRACT_PASTE_MAX_BYTES)).toBeNull()
    expect(pasteRefusal('a'.repeat(CONTRACT_PASTE_MAX_BYTES + 1), 0, max, CONTRACT_PASTE_MAX_BYTES)).toBe('pasteTooLarge')
    expect(pasteRefusal('a'.repeat(1001), max - 1000, max, CONTRACT_PASTE_MAX_BYTES)).toBe('pasteTooLarge')
    // the way for a larger file
    expect(en(pasteRefusalKey('contract'))).toContain('2 MB')
    expect(en(statusLine('too-large', null, 0, 'contract').key)).toContain('2 MB')
  })
})

describe('the words about it', () => {
  test("the agent's draft and a file it takes over are told apart; pressing Create makes the contract, which then opens", () => {
    const drafted = { id: 'p1', kind: 'contract', summary: 's', spec: { id: SPEC, slug: 'orders', title: 'Orders' }, name: 'orders.yaml', format: 'openapi', text: 'openapi: 3.1.0', repository: null, routes: [], routeCount: 0, applied: null } as AgentChatProposal
    const taken = { ...drafted, text: null, repository: { repositoryId: SPEC, fullName: 'acme/shop', path: 'api/openapi.yaml' } } as AgentChatProposal
    expect(proposalLine(drafted, en)).toContain('orders.yaml')
    expect(proposalLine(taken, en)).toContain('acme/shop/api/openapi.yaml')
    expect(applyLabel(drafted, en)).not.toContain('specs.')
    const applied = { at: '2026-12-22T10:00:00.000Z', contract: { id: DOC, specSlug: 'orders', name: 'orders.yaml' } }
    expect(appliedLine(drafted, applied, en)).toContain('orders.yaml')
    expect(createdHref(drafted, place)).toBeNull()
    expect(createdHref({ ...drafted, applied } as AgentChatProposal, place)).toBe(PAGE)
  })

  test('the activity names the spec and never the file', () => {
    const say = (verb: string) => {
      const entry = { id: '1', verb, objectType: 'spec', objectId: SPEC, source: 'person', sourceRef: null, chainDepth: 0, actorUserId: 'a', data: { specId: SPEC }, at: '2026-12-01T10:00:00.000Z' } as unknown as SpecActivityEntry
      const words = activityWords(entry, { person: () => 'Alice', spec: () => 'Orders' }, (key) => en(key))
      return en(words.key, words.values)
    }
    for (const verb of ['created', 'updated', 'deleted']) {
      expect(say(`specs.contract.${verb}`)).toMatch(/^Alice .*API contract.*Orders/)
    }
  })

  test('why an import left one out, and the changes a drift check found in the API file', () => {
    const why = (reason: SpecImportFile['reason'], kind: SpecImportFile['kind'] = 'contract') => en(refusalKey({ reason, kind, path: '.nexgile/specs/login/api/orders.yaml' })!)
    expect(why('too_large')).toContain('2 MB')
    for (const reason of ['contract_limit_reached', 'name_taken', 'feature_off'] as const) expect(why(reason)).not.toContain('specs.')
    const counts = { items: 1, matches: 1, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0 }
    expect(countsWords({ ...counts, contractChanges: 2 })).toHaveLength(countsWords(counts)!.length + 1)
    expect(countsWords({ ...counts, contractChanges: 0 })).toEqual(countsWords(counts))
  })
})
