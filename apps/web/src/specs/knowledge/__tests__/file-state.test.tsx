/**
 * REG-3 on the web: what a file's row says of its state and why, the one click that confirms what was found or takes it
 * away, who gets the buttons, the form, the badge in the search, and the words of a requirement's mark and of the
 * Approve dialog for a source that is a draft or replaced.
 */
import { describe, expect, test } from 'bun:test'
import type { KnowledgeDocumentState, KnowledgeFile, KnowledgeHit, KnowledgeStateMark } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { restsOnLines } from '../../approvals/model'
import { doubtOf } from '../../sources/model'
import { FileState, StateBadge, StateForm, type FileStateProps, type FindFiles } from '../FileState'
import { SearchHits } from '../SearchHits'
import { useFindFiles } from '../useFileActions'
import { badgeOf, DONE_KEYS, markOf, namedFile, PLACE_KEYS, reasonOf, STATE_CHOICES } from '../state-model'

type File = Pick<KnowledgeFile, 'id' | 'name' | 'documentState' | 'replacedBy'>
const NOTHING: KnowledgeDocumentState = { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null }
const FOUND: KnowledgeDocumentState = { ...NOTHING, found: { state: 'draft', words: 'DRAFT', place: 'header' } }
const BY_MIA: KnowledgeDocumentState = { ...NOTHING, state: 'draft', by: 'person', version: 2, personName: 'Mia Member', at: '2026-12-03T11:00:00.000Z' }
const PENDING: KnowledgeDocumentState = { ...NOTHING, state: 'draft', by: 'source', word: 'Pending' }
const file = (documentState: KnowledgeDocumentState, over: Partial<File> = {}): File => ({ id: 'f1', name: 'pricing.docx', documentState, replacedBy: null, ...over })
const none = () => undefined
const row = (f: File, over: Partial<FileStateProps> = {}) => render(<FileState file={f} busy={false} onSet={async () => null} {...over} />)
const reader = (f: File) => render(<FileState file={f} busy={false} />)
const buttons = (html: string) => [...html.matchAll(/data-knowledge-state-(yes|no|undo|change)=""/g)].map((m) => m[1])

describe("a file's state on its row", () => {
  test('found in its page header: "Looks like a draft" with the words, one click to confirm it and one to take it away', () => {
    const html = row(file(FOUND))
    expect(textOf(html)).toContain('Looks like a draft')
    expect(textOf(html)).toContain('Its page header, footer or watermark says “DRAFT”.')
    expect(textOf(html)).toContain('It is a draft')
    expect(textOf(html)).toContain('Not a draft')
    expect(buttons(html)).toEqual(['yes', 'no', 'change'])
    const replaced = row(file({ ...NOTHING, found: { state: 'replaced', words: 'Superseded by version 4', place: 'first_page' } }))
    for (const words of ['Looks replaced', 'Its first page says “Superseded by version 4”.', 'It is replaced', 'Not replaced']) expect(textOf(replaced)).toContain(words)
  })

  test('set by hand: who and for which version, and a way back; the same for "it is none"', () => {
    const html = row(file(BY_MIA))
    expect(textOf(html)).toContain('Draft')
    expect(textOf(html)).toContain('Set by Mia Member for version 2.')
    expect(buttons(html)).toEqual(['undo', 'change'])
    expect(html).toMatch(/<button[^>]*aria-label="Undo what was said of pricing\.docx"/)
    const dismissed = row(file({ ...BY_MIA, state: 'unknown' }))
    expect(textOf(dismissed)).toContain('No draft and not replaced, said Mia Member for version 2.')
    expect(dismissed).not.toContain('data-knowledge-state="')
    // someone who left the organisation
    expect(textOf(row(file({ ...BY_MIA, personName: null })))).toContain('Set by Someone for version 2.')
  })

  test("the source's word counts without a click", () => {
    const html = row(file(PENDING))
    expect(textOf(html)).toContain('Draft')
    expect(textOf(html)).toContain('Its source says “Pending”.')
    expect(buttons(html)).toEqual(['change'])
  })

  test('a line that says something is as wide as the row, one that is only a button stands beside the others', () => {
    expect(row(file(BY_MIA))).toMatch(/^<div class="[^"]*\bw-full\b/)
    expect(row(file(NOTHING))).not.toMatch(/^<div class="[^"]*\bw-full\b/)
  })

  test('nothing said: people who may change files get one button, others see nothing at all', () => {
    expect(textOf(row(file(NOTHING)))).toBe('Mark as draft, valid or replaced')
    expect(reader(file(NOTHING))).toBe('')
    const read = reader(file(FOUND))
    expect(textOf(read)).toContain('Looks like a draft')
    expect(read).not.toContain('<button')
    expect(row(file(FOUND), { busy: true }).match(/<button[^>]*disabled=""/g)).toHaveLength(3)
  })

  test('replaced by another file: that line says it, not this one', () => {
    const f = file({ ...BY_MIA, state: 'replaced' }, { replacedBy: { id: 'f2', name: 'pricing 2027.docx' } })
    expect(reader(f)).toBe('')
    expect(textOf(row(f))).toBe('Change state')
  })

  test('names and words of files are text, never markup', () => {
    const html = row(file({ ...NOTHING, found: { state: 'draft', words: '<b>DRAFT</b>', place: 'first_page' } }, { name: '<i>x</i>.md' }))
    expect(html).not.toContain('<b>')
    expect(html).not.toContain('<i>')
  })
})

describe('the form', () => {
  const form = (f: File, over: { error?: string | null; findFiles?: FindFiles } = {}) => render(<StateForm file={f} busy={false} error={over.error ?? null} {...(over.findFiles ? { findFiles: over.findFiles } : {})} onSave={none} onCancel={none} />)

  test('the four choices with the one of now, or of what was found, chosen', () => {
    const html = form(file(NOTHING))
    for (const { key } of STATE_CHOICES) expect(textOf(html)).toContain(en(key))
    expect(html.match(/<input[^>]*checked=""[^>]*>/g)?.map((i) => /value="(\w+)"/.exec(i)?.[1])).toEqual(['unknown'])
    expect(form(file(FOUND))).toMatch(/checked=""[^>]*value="draft"|value="draft"[^>]*checked=""/)
  })

  test('a replaced file can name the one that counts, where files can be looked up', () => {
    const replaced = file({ ...BY_MIA, state: 'replaced' }, { replacedBy: { id: 'f2', name: 'pricing 2027.docx' } })
    const html = form(replaced, { findFiles: async () => ({ files: [], isMore: false }) })
    expect(textOf(html)).toContain('Replaced by pricing 2027.docx')
    expect(html).toContain('data-knowledge-state-by-query=""')
    expect(form(replaced)).not.toContain('data-knowledge-state-by-query')
    expect(form(file(FOUND), { findFiles: async () => ({ files: [], isMore: false }) })).not.toContain('data-knowledge-state-by-query')
  })

  test('the reason of a failed save is announced and tied to the choices', () => {
    const html = form(file(NOTHING), { error: 'The file was deleted.' })
    expect(html).toMatch(/role="alert"[^>]*>The file was deleted\./)
    const [, id] = html.match(/<p id="([^"]+)" role="alert"/) ?? []
    expect(html).toMatch(new RegExp(`aria-describedby="[^"]*${id!.replace(/[^\w-]/g, '.')}"`))
  })
})

describe('the files that can be named as the one that counts', () => {
  type Listed = { id: string; name: string; status: 'ready' | 'processing' | 'failed' }
  /** What is found, where each list holds these files. */
  const finding = async (held: { org: readonly Listed[]; project?: readonly Listed[] }, inPlaceOf?: string) => {
    let find: FindFiles | null = null
    const call = async (route: string, { query }: { query: { limit: number } }) => {
      const all = (route.includes('.org.') ? held.org : held.project) ?? []
      return { items: all.slice(0, query.limit), nextCursor: all.length > query.limit ? 'next' : null }
    }
    const Reader = () => {
      find = useFindFiles({ call } as never, { orgId: 'o1', projectId: held.project ? 'p1' : null })
      return null
    }
    render(<Reader />)
    const { files, isMore } = await find!('page', inPlaceOf)
    return { ids: files.map((f) => f.id), isMore }
  }
  const pages = (count: number, prefix = 'f'): Listed[] => Array.from({ length: count }, (_, n) => ({ id: `${prefix}${n + 1}`, name: `Page ${n + 1}`, status: 'ready' }))
  const first = (count: number, prefix = 'f') => pages(count, prefix).map((f) => f.id)

  test('the file itself is none of them, and there are eight without it', async () => {
    expect(await finding({ org: pages(54) }, 'f3')).toEqual({ ids: first(9).filter((id) => id !== 'f3'), isMore: true })
    expect(await finding({ org: pages(54) }, 'f54')).toEqual({ ids: first(8), isMore: true })
    // nine with the file itself: no other is left out, wherever it stands
    for (const itself of ['f1', 'f8', 'f9']) expect(await finding({ org: pages(9) }, itself)).toEqual({ ids: first(9).filter((id) => id !== itself), isMore: false })
    expect(await finding({ org: pages(10) }, 'f10')).toEqual({ ids: first(8), isMore: true })
    expect(await finding({ org: pages(1) }, 'f1')).toEqual({ ids: [], isMore: false })
  })

  test('the search names the first eight of each place, those of the project first', async () => {
    expect(await finding({ org: pages(8) })).toEqual({ ids: first(8), isMore: false })
    expect(await finding({ org: pages(9) })).toEqual({ ids: first(8), isMore: true })
    expect(await finding({ org: pages(9, 'o'), project: pages(3) }, 'f2')).toEqual({ ids: ['f1', 'f3', ...first(8, 'o')], isMore: true })
  })

  test('a file that is still read or could not be is found by its name, but takes the place of no other', async () => {
    const org: Listed[] = [{ id: 'new', name: 'Page 0', status: 'processing' }, { id: 'broken', name: 'Page 0b', status: 'failed' }, ...pages(3)]
    expect(await finding({ org })).toEqual({ ids: ['new', 'broken', ...first(3)], isMore: false })
    expect(await finding({ org }, 'f1')).toEqual({ ids: ['f2', 'f3'], isMore: false })
    expect(await finding({ org: [org[0]!, ...pages(8)] }, 'other')).toEqual({ ids: first(8), isMore: false })
  })
})

describe('elsewhere', () => {
  test('the badge beside a search hit, unless the hit says which file counts instead', () => {
    const hit = (over: Partial<KnowledgeHit>): KnowledgeHit => ({ fileId: 'f1', name: 'pricing.docx', projectId: null, version: 1, folderPath: [], headingPath: [], snippet: 'Ten.', score: 1, ...over }) as KnowledgeHit
    const hits = (h: KnowledgeHit) => textOf(render(<SearchHits hits={[h]} query="ten" />))
    expect(hits(hit({ documentState: { state: 'draft', likely: true } }))).toContain('Looks like a draft')
    expect(hits(hit({}))).not.toContain('raft')
    expect(hits(hit({ documentState: { state: 'replaced', likely: false }, replacedBy: { id: 'f2', name: 'new.docx' } })).match(/Replaced/g)).toHaveLength(1)
  })

  test('of the files a requirement rests on, the state that warns most is said at its mark', () => {
    const at = (state: KnowledgeStateMark['state'], likely: boolean): { documentState: KnowledgeStateMark } => ({ documentState: { state, likely } })
    expect(doubtOf([{ documentState: null }, at('valid', false)])).toBeNull()
    expect(doubtOf([at('draft', true), at('replaced', false), at('draft', false)])).toEqual({ state: 'draft', likely: false })
    expect(doubtOf([at('replaced', true), at('draft', true)])).toEqual({ state: 'draft', likely: true })
  })

  test('the Approve dialog counts requirements, and parts of a design', () => {
    expect(restsOnLines({ phase: 'requirements' })).toEqual([])
    expect(restsOnLines({ phase: 'requirements', restsOn: { draft: 1, replaced: 0, likely: 2 } }).map((l) => [l.state, l.key, l.count])).toEqual([
      ['draft', 'specs.approvals.approve.restsOn.draft', 1],
      ['likely', 'specs.approvals.approve.restsOn.likely', 2],
    ])
    expect(restsOnLines({ phase: 'design', restsOn: { draft: 0, replaced: 3, likely: 0 } })[0]!.key).toBe('specs.approvals.approve.restsOn.replacedPart')
  })

  test('every state, place and answer has its words', () => {
    const keys = [
      ...(['draft', 'valid', 'replaced'] as const).flatMap((state) => [badgeOf({ state, likely: false }).key, badgeOf({ state, likely: true }).key]),
      ...Object.values(PLACE_KEYS),
      ...Object.values(DONE_KEYS),
      reasonOf(file(PENDING), 'x')!.key,
    ]
    for (const key of keys) expect(en(key)).not.toBe(key)
    expect(markOf(NOTHING)).toBeNull()
    expect(textOf(render(<StateBadge mark={{ state: 'valid', likely: false }} />))).toBe('Valid')
  })
})

describe('the file that counts instead', () => {
  const [a, b] = [{ id: 'a', name: 'Rates 2026.pdf' }, { id: 'b', name: 'Rates 2026 draft.pdf' }]

  test('is the chosen one, or the only one of the typed name; another typed name has to be chosen', () => {
    expect(namedFile(null, ' ', null)).toBeNull()
    expect(namedFile(a, '', null)).toBe(a)
    expect(namedFile(null, 'rates 2026.PDF ', [a, b])).toBe(a)
    expect(namedFile(null, 'rates', [a, b])).toBe('choose')
    expect(namedFile(null, 'Rates 2026.pdf', [a, { id: 'c', name: 'Rates 2026.pdf' }])).toBe('choose')
    // also beside a chosen one: the person was about to name another
    expect(namedFile(a, 'tariffs', [])).toBe('choose')
    expect(namedFile(null, 'tariffs', null)).toBe('choose')
  })
})
