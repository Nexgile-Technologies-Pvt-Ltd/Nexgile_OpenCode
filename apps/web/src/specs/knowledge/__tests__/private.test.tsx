/**
 * KNW-3: what the browser says of a page that nobody else sees: why it cannot be published now, what the server refused, the pages a
 * published one goes under, the sign beside a hit of the search, and the lock on what an answer of the agent quotes.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { FEATURE_TREE_MAX_DEPTH, PlatformApiError, type AgentChatCitation, type AgentChatMessage, type KnowledgeFile, type KnowledgeFolder, type KnowledgeHit } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { citationHref } from '../../agent/chat/answer'
import { AnswerMarkdown } from '../../agent/chat/AnswerMarkdown'
import { AskAgentView } from '../../agent/chat/AskAgentPanel'
import { FileSaid, type FileRowProps } from '../FileRow'
import { foldersOfProject, notPublishable, onlyYou, pagesFor, privateProblem } from '../private/model'
import { SearchHits } from '../SearchHits'

const FILE = '01a2273d-97a2-7000-9e62-000000000001'
const DOC = '01a2273d-97a2-7000-9e62-000000000002'
const AT = '2026-12-28T10:00:00.000Z'
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

describe('why it cannot be published now', () => {
  type Asked = Parameters<typeof notPublishable>[0]
  const file = (over: Partial<Asked> = {}): Asked => ({ status: 'ready', personalData: null, attachedTo: null, documentId: null, ...over })
  const held = (state: 'held' | 'listed' | 'accepted') => ({ personalData: { state } as KnowledgeFile['personalData'] })
  const why = (over: Partial<Asked>) => notPublishable(file(over))?.split('.').at(-1) ?? null

  test('a file that is read can be published; one that is not says what to wait for or to do', () => {
    expect(why({})).toBeNull()
    expect(why({ status: 'uploading' })).toBe('reading')
    expect(why({ status: 'failed' })).toBe('failed')
    expect(why({ status: 'refused' })).toBe('refused')
    expect(why(held('held'))).toBe('personalData')
    expect(why(held('listed'))).toBe('personalData')
    expect(why(held('accepted'))).toBeNull()
  })

  test('a page goes as it is written, read or not; what was blocked and what came with another file do not', () => {
    for (const status of ['ready', 'uploading', 'failed'] as const) expect(why({ documentId: DOC, status })).toBeNull()
    expect(why({ documentId: DOC, status: 'refused' })).toBe('refused')
    expect(why({ attachedTo: { id: FILE, name: 'Offer.eml' } })).toBe('attached')
  })

  test('each reason is a sentence of its own', () => {
    const said = [{ status: 'uploading' }, { status: 'failed' }, { status: 'refused' }, held('held')].map((over) => en(notPublishable(file(over as Partial<Asked>))!))
    expect(new Set(said).size).toBe(4)
    for (const sentence of said) expect(sentence).toEndWith('.')
  })
})

describe('what the server refused', () => {
  const conflict = (details: Record<string, unknown>) => new PlatformApiError({ status: 409, code: 'conflict', message: 'no', details })
  const said = (error: unknown) => {
    const { key, values } = privateProblem(error)
    return en(key, values)
  }

  test('every reason has words that say what to do; open suggestions are counted', () => {
    const reasons = ['not_ready', 'attached', 'too_large', 'changed', 'not_private', 'opened', 'in_use', 'already_private', 'limited']
    for (const reason of reasons) expect(privateProblem(conflict({ reason })).key).toStartWith('specs.knowledge.private.errors.')
    expect(new Set(reasons.map((reason) => said(conflict({ reason })))).size).toBe(reasons.length)
    expect(said(conflict({ reason: 'opened' }))).toBe("Somebody else already opened it, so it can't become private. Make a private copy instead.")
    expect(said(conflict({ reason: 'open_suggestions', open: 1 }))).toBe('It has 1 open suggestion. Accept or reject it first.')
    expect(said(conflict({ reason: 'open_suggestions', open: 3 }))).toBe('It has 3 open suggestions. Accept or reject them first.')
  })

  test('another problem keeps the words it has everywhere; a reason nobody knows is no key of an object', () => {
    for (const error of [conflict({ reason: 'constructor' }), conflict({ reason: 7 }), conflict({}), new Error('x'), null, undefined]) expect(privateProblem(error).key).not.toContain('.private.')
    expect(privateProblem(new PlatformApiError({ status: 404, code: 'not_found', message: 'no' })).key).toStartWith('specs.')
  })
})

test('the folders of the project it can go into, with the pages that hold others; what is too deep says so', () => {
  const folder = (id: string, parentId: string | null, pageId?: string) => ({ id, name: `F ${id}`, parentId, fileCount: pageId ? 1 : 0, folderCount: 0, ...(pageId ? { pageId } : {}) }) as KnowledgeFolder
  const rows = foldersOfProject(t, [folder('a', null), folder('b', 'a', 'page'), folder('c', 'b'), folder('d', 'c'), folder('e', 'd', 'last')], FILE)
  expect(rows.map(({ id, path, level, isPage, note }) => [id, path, level, isPage, note !== null])).toEqual([
    ['a', 'F a', 1, false, false], ['b', 'F a / F b', 2, true, false], ['c', 'F a / F b / F c', 3, false, false], ['d', 'F a / F b / F c / F d', 4, false, false], ['e', 'F a / F b / F c / F d / F e', 5, true, true],
  ])
  expect(foldersOfProject(t, [], FILE)).toEqual([])
})

describe('the pages a published one goes under', () => {
  test('each with the way to it; under the deepest nothing goes, and it says why', () => {
    const rows = pagesFor(t, [
      { id: 'a', title: 'Shop', parentId: null, level: 1 },
      { id: 'b', title: 'Paying', parentId: 'a', level: 2 },
      { id: 'c', title: 'Paying', parentId: null, level: FEATURE_TREE_MAX_DEPTH },
    ])
    expect(rows.map(({ id, path, level }) => ({ id, path, level }))).toEqual([
      { id: 'a', path: 'Shop', level: 1 },
      { id: 'b', path: 'Shop / Paying', level: 2 },
      { id: 'c', path: 'Paying', level: FEATURE_TREE_MAX_DEPTH },
    ])
    expect(rows.map((row) => row.note !== null)).toEqual([false, false, true])
    expect(pagesFor(t, [])).toEqual([])
  })

  test('a page under one that is not there, or under itself, ends the way and does not run on', () => {
    expect(pagesFor(t, [{ id: 'a', title: 'A', parentId: 'gone', level: 2 }])[0]!.path).toBe('A')
    expect(pagesFor(t, [{ id: 'a', title: 'A', parentId: 'b', level: 1 }, { id: 'b', title: 'B', parentId: 'a', level: 1 }]).map((r) => r.path)).toEqual(['B / A', 'A / B'])
  })
})

test('the sign says who sees it, in words and not only with a lock', () => {
  expect(onlyYou(t)).toMatchObject({ label: 'Only you', tone: 'accent' })
  const hit: KnowledgeHit = { fileId: FILE, name: 'Ideas.md', version: 1, projectId: 'p', folderPath: [], headingPath: [], snippet: 'Pay in 30 days.', score: 1 }
  const mine = render(createElement(SearchHits, { hits: [{ ...hit, private: true }], query: 'pay' }))
  expect(mine).toContain('data-only-you=""')
  expect(textOf(mine)).toContain('Only you')
  expect(render(createElement(SearchHits, { hits: [hit], query: 'pay' }))).not.toContain('data-only-you')
})

test('nobody is asked to name an owner of a page that only its person sees; one who was named before can be taken away', () => {
  const nobody = { userId: null, name: null, by: null, personName: null, at: null, sourceName: null }
  const said = (over: Partial<KnowledgeFile>) => {
    const file = { id: FILE, name: 'Ideas.md', status: 'reading', withdrawn: null, documentState: { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null }, owner: nobody, ...over } as unknown as KnowledgeFile
    const owners = { client: {}, orgId: 'o', onSet: async () => null } as unknown as FileRowProps['owners']
    return render(createElement(FileSaid, { file, owners, canManage: true, busy: false, locale: 'en' } as unknown as FileRowProps))
  }
  const own = { projectId: 'p' } as KnowledgeFile['private']
  expect(said({})).toContain('data-knowledge-owner-change')
  expect(said({ private: own })).not.toContain('data-knowledge-file-owner')
  const named = said({ private: own, owner: { ...nobody, name: 'Finance', by: 'person' } as KnowledgeFile['owner'] })
  expect(named).toContain('Finance')
  expect(named).toContain('data-knowledge-owner-undo')
})

describe('an answer of the agent that uses a private page', () => {
  const place = { orgSlug: 'acme', projectKey: 'SHOP' } as Parameters<typeof citationHref>[1]
  const note = (over: Partial<Extract<AgentChatCitation, { kind: 'doc' }>> = {}): AgentChatCitation => ({
    kind: 'doc', marker: `[doc:${DOC}#prices]`, documentId: DOC, heading: 'Prices', blockId: null, specId: null, specName: null, specSlug: null, documentName: null, documentKind: 'knowledge', title: 'Ideas.md', ...over,
  } as AgentChatCitation)
  const file: AgentChatCitation = { kind: 'kb', marker: `[kb:${FILE}#prices]`, fileId: FILE, section: 'Prices', title: 'Prices.csv' }
  const shown = (citation: AgentChatCitation, at: typeof place | null = place) => render(createElement(AnswerMarkdown, { text: `It is 30 days ${citation.marker}.`, citations: [citation], place: at }))

  test('its chip has the lock and says "only you", as a link and without one; the chip of a page of the project does not', () => {
    for (const at of [place, null]) {
      for (const citation of [note({ private: true }), { ...file, private: true } as AgentChatCitation]) {
        const html = shown(citation, at)
        expect(textOf(html)).toContain('(only you)')
        expect(html).toContain('<svg')
      }
      for (const citation of [note(), file]) {
        const html = shown(citation, at)
        expect(textOf(html)).not.toContain('only you')
        expect(html).not.toContain('<svg')
      }
    }
  })

  test('the chip of a note opens the note', () => {
    expect(citationHref(note({ private: true }), place)).toBe(`/o/acme/specs/knowledge/${DOC}`)
    expect(citationHref(note(), place)).toBe(`/o/acme/specs/knowledge/${DOC}`)
    expect(citationHref(note(), null)).toBeNull()
  })

  test('the name of the page is text, never markup', () => {
    expect(shown(note({ private: true, title: '<img src=x>' }))).not.toContain('<img')
  })

  test('the answer says how many such pages it used, and nothing when it used none', () => {
    const none = () => undefined
    const view = (over: Partial<AgentChatMessage>) =>
      render(
        createElement(AskAgentView, {
          state: { chats: [], chatId: FILE, messages: [{ id: FILE, chatId: FILE, role: 'agent', text: 'It is 30 days.', status: 'done', errorCode: null, seq: 2, citations: [], proposals: [], toolsUnreachable: false, costUsd: 0.01, model: 'm', createdAt: AT, finishedAt: AT, ...over }], opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [] },
          place: null, locale: 'en', confirmingDelete: null, onOpen: none, onDraft: none, onSend: none, onCancel: none, onAskDelete: none, onDelete: none, onApply: none,
        }),
      )
    expect(textOf(view({ privateFiles: 1 }))).toContain('The answer uses 1 page that only you see.')
    expect(textOf(view({ privateFiles: 2 }))).toContain('The answer uses 2 pages that only you see.')
    for (const over of [{}, { privateFiles: 0 }]) expect(view(over)).not.toContain('data-answer-private-files')
  })
})
