/**
 * GRN-6.2's "Use these sources" (sources.ts, SourcesPicker.tsx): picking and taking away, never more than 20, what the
 * request names, the lists read for a search (knowledge files Ready only, each once, the job's own document left out,
 * a list that fails leaving the others), and the fieldset as a keyboard and a screen reader meet it.
 */
import { describe, expect, test } from 'bun:test'
import type { KnowledgeFile, PlatformClient, SpecsSearchResult } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { SourcesPickerView, type SourcesPickerViewProps } from '../SourcesPicker'
import { loadPickableSources, sourceKey, sourcesBody, SOURCES_MAX, toggleSource, type PickableSource } from '../sources'

const ORG = '01a2273d-97a2-7000-9e62-0000000000f1'
const PROJECT = '01a2273d-97a2-7000-9e62-0000000000a1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`

const src = (n: number, o: Partial<PickableSource> = {}): PickableSource => ({ kind: 'knowledgeFile', id: id(n), label: `File ${n}`, originKey: 'specs.agent.sources.origin.projectKnowledge', ...o })

const file = (n: number, o: Partial<KnowledgeFile> = {}): KnowledgeFile => ({
  id: id(n),
  projectId: PROJECT,
  name: `file-${n}.md`,
  kind: 'file',
  status: 'ready',
  currentVersion: 1,
  contentType: 'text/markdown',
  sizeBytes: 10,
  description: null,
  refused: null,
  failedReason: null,
  createdBy: null,
  createdAt: '2026-12-19T10:00:00.000Z',
  updatedAt: '2026-12-19T10:00:00.000Z',
  documentId: null,
  folderId: null,
  source: null,
  readingReport: [], pictures: 0,
  languages: [],
  language: null,
  documentState: { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null },
  withdrawn: null,
  personalData: null, replacedBy: null, reading: null, attachedTo: null, attachedFiles: 0,
  ...o,
})

const hit = (o: Partial<SpecsSearchResult>): SpecsSearchResult =>
  ({
    objectType: 'document',
    objectId: id(900),
    projectId: PROJECT,
    projectKey: 'ACME',
    title: 'A title',
    snippet: { text: '', marks: [] },
    anchor: {},
    url: '/o/acme/specs',
    updatedAt: '2026-12-19T10:00:00.000Z',
    ...o,
  }) as SpecsSearchResult

/** A client that answers each route from `answers` (an Error is thrown) and keeps what was asked. */
function fakeClient(answers: Record<string, unknown>) {
  const calls: Array<{ route: string; input: unknown }> = []
  const client = {
    call: async (route: string, input: unknown) => {
      calls.push({ route, input })
      const answer = answers[route]
      if (answer instanceof Error) throw answer
      return answer ?? { items: [], nextCursor: null }
    },
  } as unknown as Pick<PlatformClient, 'call'>
  return { client, calls }
}

describe('picking sources', () => {
  test('a second press takes a source away; never more than 20; the same file twice is one', () => {
    let picked: PickableSource[] = []
    picked = toggleSource(picked, src(1))
    picked = toggleSource(picked, src(2))
    expect(picked.map(sourceKey)).toEqual([`knowledgeFile:${id(1)}`, `knowledgeFile:${id(2)}`])
    picked = toggleSource(picked, src(1))
    expect(picked.map((p) => p.id)).toEqual([id(2)])
    // a document and a file with the same id are two sources
    picked = toggleSource(picked, src(2, { kind: 'document' }))
    expect(picked).toHaveLength(2)
    for (let n = 10; n < 40; n++) picked = toggleSource(picked, src(n))
    expect(picked).toHaveLength(SOURCES_MAX)
    expect(SOURCES_MAX).toBe(20)
    // once full, one more is not added, and taking one away still works
    expect(toggleSource(picked, src(99))).toHaveLength(20)
    expect(toggleSource(picked, src(10))).toHaveLength(19)
  })

  test('the request names the picked sources by kind and id, and nothing when there is none', () => {
    expect(sourcesBody([])).toEqual({})
    expect(sourcesBody([src(1), src(2, { kind: 'workItem' })])).toEqual({
      sources: [
        { kind: 'knowledgeFile', id: id(1) },
        { kind: 'workItem', id: id(2) },
      ],
    })
  })
})

describe('the lists of the picker', () => {
  test('without a search: Ready knowledge files of the project, then of the organisation, each once; no search asked', async () => {
    const { client, calls } = fakeClient({
      'specs.knowledge.project.list': { items: [file(1), file(2, { status: 'processing' }), file(3, { status: 'refused' }), file(4, { projectId: null })], nextCursor: null },
      'specs.knowledge.org.list': { items: [file(4, { projectId: null }), file(5, { projectId: null, status: 'failed' })], nextCursor: null },
    })
    const found = (await loadPickableSources(client, { orgId: ORG, projectId: PROJECT, documentId: DOC }, ' a ')).items
    expect(found.map((f) => [f.label, f.originKey])).toEqual([
      ['file-1.md', 'specs.agent.sources.origin.projectKnowledge'],
      ['file-4.md', 'specs.agent.sources.origin.orgKnowledge'],
    ])
    expect(calls.map((c) => c.route).sort()).toEqual(['specs.knowledge.org.list', 'specs.knowledge.project.list'])
    // one character is no search: the names are not filtered
    const asked = Object.fromEntries(calls.map((c) => [c.route, (c.input as { query: Record<string, unknown> }).query]))
    // SRC-8: of the organisation's files only those that count in this project
    expect(asked).toEqual({ 'specs.knowledge.project.list': { limit: 20 }, 'specs.knowledge.org.list': { limit: 20, inProject: PROJECT } })
  })

  test("with a search: files by name, the project's documents (not the job's own, and no skills) and work items, each once", async () => {
    const { client, calls } = fakeClient({
      'specs.knowledge.project.list': { items: [file(1, { name: 'Interview notes.md' })], nextCursor: null },
      'specs.search.query': {
        items: [
          hit({ objectType: 'document', documentId: id(50), title: 'Requirements of Login' }),
          hit({ objectType: 'document', documentId: id(50), title: 'Requirements of Login' }),
          hit({ objectType: 'document', documentId: DOC, title: 'This very document' }),
          hit({ objectType: 'document', documentId: id(52), specSlug: 'night-load-cap', title: 'Requirements' }),
          hit({ objectType: 'document', documentId: id(53), documentKind: 'skill', title: 'Questions for each role' }),
          hit({ objectType: 'comment', documentId: id(51), title: 'A comment' }),
          hit({ objectType: 'work_item', objectId: id(60), title: 'Lock the account', anchor: { key: 'ACME-12' } as SpecsSearchResult['anchor'] }),
        ],
        nextCursor: null,
      },
    })
    const { items: found, incomplete } = await loadPickableSources(client, { orgId: ORG, projectId: PROJECT, documentId: DOC }, '  Ünïcødé 名前 🚀 ')
    expect(incomplete).toBe(false)
    expect(found.map((f) => `${f.kind} ${f.label}`)).toEqual(['knowledgeFile Interview notes.md', 'document Requirements of Login', 'document night-load-cap: Requirements', 'workItem ACME-12 Lock the account'])
    const search = calls.find((c) => c.route === 'specs.search.query')!.input as { query: Record<string, unknown> }
    expect(search.query).toEqual({ q: 'Ünïcødé 名前 🚀', projectId: PROJECT, limit: 20 })
    const names = calls.find((c) => c.route === 'specs.knowledge.project.list')!.input as { query: Record<string, unknown> }
    expect(names.query).toEqual({ limit: 20, query: 'Ünïcødé 名前 🚀' })
  })

  test('says that more fit than were read, whichever of the lists goes on', async () => {
    const LISTS = ['specs.knowledge.project.list', 'specs.knowledge.org.list', 'specs.search.query']
    const isMore = async (goesOn: string | null, query: string) => (await loadPickableSources(fakeClient(Object.fromEntries(LISTS.map((route) => [route, { items: [], nextCursor: route === goesOn ? 'next' : null }]))).client, { orgId: ORG, projectId: PROJECT }, query)).isMore
    for (const route of LISTS) expect(await isMore(route, 'rule')).toBe(true)
    expect(await isMore(null, 'rule')).toBe(false)
  })

  test('a list that fails leaves the others; when every one fails the picker says so', async () => {
    const refused = new Error('forbidden')
    const some = fakeClient({ 'specs.knowledge.org.list': refused, 'specs.knowledge.project.list': { items: [file(1)], nextCursor: null } })
    expect(await loadPickableSources(some.client, { orgId: ORG, projectId: PROJECT }, '')).toEqual({ items: [expect.objectContaining({ id: id(1) })], incomplete: true, isMore: false })
    const searchOnly = fakeClient({ 'specs.knowledge.org.list': refused, 'specs.knowledge.project.list': refused, 'specs.search.query': { items: [hit({ documentId: id(50) })], nextCursor: null } })
    expect(await loadPickableSources(searchOnly.client, { orgId: ORG, projectId: PROJECT }, 'login')).toMatchObject({ items: [{ kind: 'document', id: id(50) }], incomplete: true })
    const none = fakeClient({ 'specs.knowledge.org.list': refused, 'specs.knowledge.project.list': refused, 'specs.search.query': refused })
    await expect(loadPickableSources(none.client, { orgId: ORG, projectId: PROJECT }, 'login')).rejects.toThrow()
    await expect(loadPickableSources(none.client, { orgId: ORG, projectId: PROJECT }, '')).rejects.toThrow()
  })
})

const noop = () => {}
/** The checkbox of the option `key`. */
const checkbox = (html: string, key: string) => html.match(new RegExp(`<input type="checkbox"[^>]*data-agent-source-option="${key}"[^>]*/>`))?.[0] ?? ''
const pickerView = (o: Partial<SourcesPickerViewProps> = {}) => render(<SourcesPickerView picked={[]} query="" options={[]} status="ready" onQuery={noop} onToggle={noop} {...o} />)

describe('the picker', () => {
  test('a fieldset with its legend and hint; a labelled search; each option a checkbox with its name and origin', () => {
    const html = pickerView({ options: [src(1), src(2, { kind: 'workItem', label: 'ACME-2 Lock', originKey: 'specs.agent.sources.origin.workItem' })], picked: [src(1)] })
    expect(html).toContain('<fieldset')
    expect(textOf(html)).toContain('Use these sources')
    expect(textOf(html)).toContain('Optional. Pick up to 20 knowledge files, documents or work items for the agent to read first.')
    expect(html).toMatch(/<label for="([^"]+)-search"[^>]*>Search knowledge files, documents and work items<\/label><input id="\1-search" type="search"/)
    expect(checkbox(html, `knowledgeFile:${id(1)}`)).toContain('checked=""')
    expect(checkbox(html, `workItem:${id(2)}`)).not.toContain('checked')
    expect(textOf(html)).toContain('ACME-2 Lock · Work item')
    // the picked one is a chip with a named button that takes it away
    expect(html).toContain(`aria-label="Remove File 1"`)
    expect(html).toContain('aria-label="1 source picked"')
  })

  test('20 picked: the others are disabled and the hint says why; the picked ones can still be taken away', () => {
    const picked = Array.from({ length: 20 }, (_, n) => src(n + 1))
    const html = pickerView({ picked, options: [src(1), src(30)] })
    expect(textOf(html)).toContain('20 sources picked, the most one job takes. Remove one to pick another.')
    expect(checkbox(html, `knowledgeFile:${id(30)}`)).toContain('disabled=""')
    expect(checkbox(html, `knowledgeFile:${id(1)}`)).not.toContain('disabled')
    expect(html).not.toMatch(/data-agent-source-remove="[^"]*"[^>]*disabled/)
  })

  test('loading, failed, incomplete, nothing found and nothing yet are said in a polite live line', () => {
    expect(textOf(pickerView({ status: 'loading' }))).toContain('Looking for sources…')
    expect(pickerView({ status: 'loading' })).toMatch(/role="status" aria-live="polite"/)
    expect(textOf(pickerView({ status: 'failed' }))).toContain('The sources could not be loaded. You can still start without them.')
    expect(textOf(pickerView({ query: 'zzz' }))).toContain('Nothing matches this search.')
    expect(textOf(pickerView())).toContain('No knowledge file is ready yet.')
    // the lists are cut: said while there is something in them, and after what could not be loaded
    expect(textOf(pickerView({ isMore: true, options: [src(1), src(2)] }))).toContain('The first 2 are shown. Type more words to find others.')
    expect(textOf(pickerView({ isMore: true, incomplete: true, options: [src(1)] }))).toContain('so this list may be incomplete. The first 1 is shown.')
    expect(textOf(pickerView({ options: [src(1)] }))).not.toContain('Type more words')
    // a list failed and the others answered: said with what was found, or with nothing found
    expect(textOf(pickerView({ incomplete: true, options: [src(1)] }))).toContain('Some sources could not be loaded, so this list may be incomplete.')
    expect(textOf(pickerView({ incomplete: true, query: 'zz' }))).toContain('Some sources could not be loaded, so this list may be incomplete. Nothing matches this search.')
  })

  test('names are text, never markup (C17)', () => {
    const html = pickerView({ options: [src(1, { label: '<img src=x onerror=alert(1)>' })], picked: [src(1, { label: '<b>x</b>' })] })
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>x</b>')
  })
})
