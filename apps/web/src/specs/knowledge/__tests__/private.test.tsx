/** KNW-3: what the page says of something that only its person sees, what can be done with it, and why something is refused. Publishing is in `publish.browser.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { Lock } from 'lucide-react'
import { FEATURE_TREE_MAX_DEPTH, PlatformApiError, type AgentChatCitation, type FeatureTree, type KnowledgeFile, type KnowledgeHit } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { AnswerMarkdown } from '../../agent/chat/AnswerMarkdown'
import { fileFact, fileState } from '../file-facts'
import type { KnowledgeWhere } from '../KnowledgeMiddle'
import { MyNotesPage } from '../MyNotesPage'
import { canCopyPrivately, privateProblem, requirementOptions } from '../private-model'
import { NamedFiles, SearchHits } from '../SearchHits'
import type { TreeLevel } from '../tree-model'

const mine = { projectId: 'p' }
const aFile = (over: object = {}): KnowledgeFile =>
  ({ id: 'f', projectId: 'area', name: 'ideas.md', kind: 'note', status: 'ready', currentVersion: 1, contentType: 'text/markdown', sizeBytes: 100, documentId: 'd', folderId: null, source: null, refused: null, failedReason: null, updatedAt: '2026-12-03T11:00:00.000Z', readingReport: [], withdrawn: null, personalData: null, replacedBy: null, reading: null, documentState: { state: 'unknown' }, ...over }) as unknown as KnowledgeFile
const refusal = (code: string, details?: object, status = 409) => new PlatformApiError({ status, code, message: 'no', requestId: 'r', ...(details ? { details } : {}) } as never)

describe('the line above an open file', () => {
  test('says first that only you see it, and then what it is or what it waits for', () => {
    const own = aFile({ private: mine })
    expect(fileState(en, own, 'en')).toEqual({ label: 'Only you', tone: 'accent', icon: Lock })
    expect(fileFact(en, own, 'Pia', 'en')).toBe('Page')
    const failed = aFile({ private: mine, kind: 'file', documentId: null, name: 'a.pdf', contentType: 'application/pdf', status: 'failed', failedReason: 'convert' })
    expect(fileState(en, failed, 'en').label).toBe('Only you')
    expect(fileFact(en, failed, 'Pia', 'en')).toBe('Could not be read')
    expect(fileFact(en, aFile({ private: mine, status: 'processing' }), 'Pia', 'en')).toBe('Processing')
  })
  test('of what everybody sees nothing changes', () => {
    expect(fileState(en, aFile(), 'en')).toEqual({ label: 'Page', tone: 'neutral' })
    expect(fileFact(en, aFile(), 'Pia', 'en')).toStartWith('Added by Pia')
  })
})

describe('a private copy', () => {
  test('can be made of what is ready and belongs to the project, not of what a source keeps, a recording, or one that is private', () => {
    expect(canCopyPrivately(aFile())).toBe(true)
    expect(canCopyPrivately(aFile({ kind: 'file', contentType: 'application/pdf' }))).toBe(true)
    for (const over of [{ private: mine }, { source: { id: 's' } }, { atSource: { url: 'x' } }, { status: 'processing' }, { status: 'failed' }, { status: 'refused' }, { contentType: 'audio/mpeg' }]) expect([over, canCopyPrivately(aFile(over))]).toEqual([over, false])
  })
})

describe('why something is refused', () => {
  const said = (error: unknown) => {
    const { key, values } = privateProblem(error)
    return en(key, values)
  }
  test('each reason of the server has its own words', () => {
    const reasons = ['not_ready', 'open_suggestions', 'attached', 'too_large', 'changed', 'not_private', 'not_a_page', 'opened', 'in_use', 'already_private', 'limited']
    const words = reasons.map((reason) => said(refusal('conflict', { reason })))
    expect(new Set(words).size).toBe(reasons.length)
    for (const one of words) expect(one).not.toMatch(/^specs\./)
    expect(words[7]).toBe('Others could read this already, so it cannot become private. Make a private copy.')
  })
  test('a requirement that holds nothing more says how deep they go; the rest is said as everywhere in Knowledge', () => {
    expect(said(refusal('tree_invalid', {}, 422))).toContain(String(FEATURE_TREE_MAX_DEPTH))
    expect(said(refusal('conflict', { reason: 'something_new' }))).not.toMatch(/^specs\./)
    expect(said(refusal('conflict'))).not.toMatch(/^specs\./)
    expect(privateProblem(refusal('limit_reached', { limit: 'knowledge_files' }, 429)).key).not.toStartWith('specs.knowledge.mine')
  })
})

test('the requirements to choose from: each with those above it, and one at the last level with the reason', () => {
  const item = (id: string, parentId: string | null, level: number) => ({ id, title: id.toUpperCase(), parentId, level }) as FeatureTree['items'][number]
  const options = requirementOptions({ items: [item('a', null, 1), item('b', 'a', 2), item('c', 'b', FEATURE_TREE_MAX_DEPTH), item('lost', 'gone', 2)] }, 'Too deep')
  expect(options.map(({ value, path, note }) => [value, path, note])).toEqual([['a', [], null], ['b', ['A'], null], ['c', ['A', 'B'], 'Too deep'], ['lost', [], null]])
})

describe('the sign', () => {
  const hit = (over: Partial<KnowledgeHit>) => ({ fileId: 'f', name: 'ideas.md', version: 1, projectId: 'p', snippet: 'Pay later', folderPath: [], headingPath: [], readingReport: [], source: null, ...over }) as unknown as KnowledgeHit
  test('stands at each hit that nobody else finds, and at no other', () => {
    const html = render(<SearchHits hits={[hit({ fileId: 'own', private: true }), hit({ fileId: 'ours' })]} query="pay" />)
    expect(html.match(/data-only-you/g)).toHaveLength(1)
    expect(html.indexOf('data-only-you')).toBeLessThan(html.indexOf('data-knowledge-hit="ours"'))
    expect(textOf(html)).toContain('Only you')
  })
  test('and at a file that is called so', () => {
    const html = render(<NamedFiles files={[{ id: 'ours', name: 'Payment' }, { id: 'own', name: 'Payment ideas', private: true }]} />)
    expect(html.match(/data-only-you/g)).toHaveLength(1)
    expect(html.indexOf('data-only-you')).toBeGreaterThan(html.indexOf('data-knowledge-named-file="own"'))
  })
  test('in an answer of the agent it is at the source, in words for who does not see it', () => {
    const cited: AgentChatCitation = { kind: 'kb', marker: '[kb:01a2273d-97a2-7000-9e62-000000000001#ideas]', fileId: '01a2273d-97a2-7000-9e62-000000000001', section: 'Ideas', title: 'ideas.md' }
    const answer = (citation: AgentChatCitation) => render(<AnswerMarkdown text={`It is so ${cited.marker}.`} citations={[citation]} place={{ orgSlug: 'acme', projectKey: 'SHOP' }} />)
    const own = answer({ ...cited, private: true })
    expect(own).toContain('lucide-lock')
    expect(own).toMatch(/<span class="sr-only">Only you: <\/span>/)
    expect(answer(cited)).toContain('data-citation="kb"')
    expect(answer(cited)).not.toContain('lucide-lock')
  })
})

describe('My notes', () => {
  const none = () => undefined
  const where = { client: {}, orgId: 'o', orgSlug: 'acme', projectId: 'p', projectKey: 'SHOP', canManage: false, canDecide: false, canConnect: false, canApprove: false, canAsk: false, isGuest: false, headingRef: null } as unknown as KnowledgeWhere
  const level = (items: TreeLevel['items'], over: Partial<TreeLevel> = {}): TreeLevel => ({ items, nextCursor: null, state: 'ready', hidden: 0, noPages: null, ...over })
  const row = { kind: 'page', fileId: 'f', folderId: null, documentId: 'd', name: 'Ideas', contentType: 'text/markdown', status: 'ready', below: 0, needs: null, connected: false } as TreeLevel['items'][number]
  const page = (over: Partial<Parameters<typeof MyNotesPage>[0]> = {}) =>
    render(<MyNotesPage where={where} mayHave canPublish isMade level={level([row])} onMore={none} adds={{ onAddFiles: none, onNewPage: none, onNewFolder: none }} actionsOf={() => []} {...over} />)
  test('before anything is kept there it says what it is for, and offers a page and files', () => {
    for (const over of [{ isMade: false, level: undefined }, { level: level([]) }]) {
      const html = page(over)
      expect(html).toContain('data-knowledge-mine="empty"')
      expect(textOf(html)).toContain(en('specs.knowledge.mine.empty'))
      expect(textOf(html)).toContain(en('specs.knowledge.mine.intro'))
      expect(textOf(html)).toContain(en('specs.knowledge.tree.add.files'))
      // the one big button says it, and the bar does not say it again
      expect(textOf(html).split(en('specs.knowledge.tree.add.page'))).toHaveLength(2)
    }
  })
  test('who may only read here is told that they cannot publish', () => {
    expect(textOf(page({ canPublish: false }))).toContain(en('specs.knowledge.mine.introReader'))
    expect(textOf(page())).not.toContain(en('specs.knowledge.mine.introReader'))
  })
  test('what is kept stands there with the way to it', () => {
    const html = page()
    expect(html).toContain('data-knowledge-mine="some"')
    expect(textOf(html)).toContain('Ideas')
    expect(html).toContain('/SHOP/knowledge/f')
  })
  test('while the level is read, or could not be read, there is no word that nothing is there', () => {
    const html = page({ level: undefined })
    expect(html).toContain('data-specs-skeleton')
    expect(textOf(html)).not.toContain(en('specs.knowledge.mine.empty'))
    expect(textOf(page({ level: level([], { state: 'failed' }) }))).not.toContain(en('specs.knowledge.mine.empty'))
  })
  test('who can keep nothing here has no button for it, but the way back', () => {
    const html = page({ mayHave: false, isMade: false, level: undefined, canPublish: false })
    expect(textOf(html)).toContain(en('specs.knowledge.mine.cannot'))
    expect(textOf(html)).not.toContain(en('specs.knowledge.tree.add.page'))
    expect(html).toContain('/SHOP/knowledge"')
  })
})
