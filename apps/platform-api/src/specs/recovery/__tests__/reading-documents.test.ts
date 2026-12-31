/** WHL-1: which texts of a repository are guides, and what the tree says of the files of Knowledge that were read or not. */
import { describe, expect, test } from 'bun:test'
import { guidesOf, knowledgeRead, knowledgeRows, type KnowledgeFileToRead } from '../reading-documents.ts'
import { documentItems } from '../reading-kind.ts'
import { sourceKey, type KeyMeaning } from '../tree-findings.ts'

describe('the guides of a repository', () => {
  const guides = (paths: Record<string, number | { type?: string; link?: boolean; size?: number }>, isOut: (path: string) => boolean = () => false): string[] => {
    const files = new Map(Object.entries(paths).map(([path, f]) => [path, { type: 'blob', size: 100, ...(typeof f === 'number' ? { size: f } : f) }]))
    return guidesOf('shop', files as never, isOut).map((d) => d.title)
  }

  test('what stands at the top, then the folders of documents, then the first page of a part', () => {
    expect(guides({ 'src/orders/README.md': 10, 'docs/returns.md': 10, 'notes.txt': 10, 'README.md': 10, 'src/orders/notes.md': 10, 'app/help/paying.rst': 10 })).toEqual(['README.md', 'notes.txt', 'app/help/paying.rst', 'docs/returns.md', 'src/orders/README.md'])
  })
  test('the first page of a part only three folders deep, a folder of documents anywhere', () => {
    expect(guides({ 'a/b/README.md': 10, 'a/b/c/README.md': 10, 'a/b/c/docs/x.md': 10 })).toEqual(['a/b/c/docs/x.md', 'a/b/README.md'])
  })
  test('nothing about the work on the code, no code, no link, no folder, nothing empty or very long', () => {
    expect(guides({ 'CHANGELOG.md': 10, 'docs/contributing.md': 10, 'LICENSE.txt': 10, 'docs/a.ts': 10, 'docs/link.md': { link: true }, 'docs/folder.md': { type: 'tree' }, 'docs/empty.md': 0, 'docs/long.md': 400_001, 'docs/just.md': 400_000 })).toEqual(['docs/just.md'])
  })
  test('nothing that a person or the project keeps out', () => {
    expect(guides({ 'README.md': 10, 'docs/old/a.md': 10 }, (path) => path.startsWith('docs/old/'))).toEqual(['README.md'])
  })
  test('at most sixty, those at the top first', () => {
    const many = guides({ ...Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`docs/${String(i).padStart(2, '0')}.md`, 10])), 'zzz.md': 10 })
    expect(many).toHaveLength(60)
    expect(many.slice(0, 2)).toEqual(['zzz.md', 'docs/00.md'])
  })
})

describe('the pieces of a prompt', () => {
  const brief = { kind: 'knowledge' as const, id: 'k1', title: 'Brief.md', from: 0, to: 20, isLast: true as const }
  const page = { kind: 'page' as const, id: 'p1', title: 'Users', from: 0, to: 20, isLast: true as const }
  const texts = new Map([[sourceKey(brief), { text: 'One approval is enough.', counts: '', date: '2026-11-24' }], [sourceKey(page), { text: 'A clerk.', counts: 'a draft', date: null }]])
  test('with its day only where the newer one counts, and what is known of its state', () => {
    const meaning = new Map<string, KeyMeaning>()
    expect(documentItems([brief, page], texts, meaning, { withDays: true })).toEqual([
      { key: 'D1', name: 'Brief.md (2026-11-24)', text: 'One approval is enough.' },
      { key: 'D2', name: 'Users (a draft)', text: 'A clerk.' },
    ])
    expect([...meaning.values()]).toEqual([{ kind: 'knowledge', id: 'k1', title: 'Brief.md', date: '2026-11-24' }, { kind: 'page', id: 'p1', title: 'Users' }])
    expect(documentItems([brief], texts, new Map()).map((i) => i.name)).toEqual(['Brief.md'])
  })
})

describe('what the tree says of Knowledge', () => {
  let n = 0
  const file = (over: Partial<KnowledgeFileToRead>): KnowledgeFileToRead => ({ id: `k${++n}`, title: `File ${n}`, chars: 500, source: null, pages: null, seconds: null, date: null, ...over }) as KnowledgeFileToRead

  test('each file of a person with its pages or minutes; why one was not read', () => {
    const [guide, call, short, scan, long] = [file({ title: 'Handbook', pages: 20 }), file({ title: 'Call', seconds: 754 }), file({ title: 'Note', seconds: 5 }), file({ title: 'Scan', chars: 0 }), file({ title: 'Long' })]
    const rows = knowledgeRead({ files: [guide!, call!, short!, scan!, long!], closed: 0 }, new Set([guide!.id, call!.id, short!.id]))
    expect(rows.map((r) => [r.name, r.read, r.why, r.amount?.unit ?? null, r.amount?.count ?? null])).toEqual([
      ['Handbook', 1, null, 'pages', 20],
      ['Call', 1, null, 'minutes', 13],
      ['Note', 1, null, 'minutes', 1],
      ['Scan', 0, 'no_text', null, null],
      ['Long', 0, 'too_many', null, null],
    ])
  })
  test('copies of one source are one row, and so are the files after the sixtieth and those that not everybody may open', () => {
    const desk = { id: 's1', name: 'Help desk', isTracker: true }
    const wiki = { id: 's2', name: 'Wiki', isTracker: false }
    const files = [...Array.from({ length: 62 }, () => file({})), file({ source: desk } as never), file({ source: desk, chars: 0 } as never), file({ source: wiki } as never)]
    const rows = knowledgeRead({ files, closed: 3 }, new Set([files[62]!.id]))
    expect(rows).toHaveLength(64)
    expect(rows.slice(60).map((r) => [r.kind, r.name, r.files, r.read, r.why])).toEqual([
      ['knowledge', 'Knowledge', 2, 0, 'too_many'],
      ['tickets', 'Help desk', 2, 1, 'no_text'],
      ['documents', 'Wiki', 1, 0, 'too_many'],
      ['knowledge', 'Knowledge', 3, 0, 'no_access'],
    ])
  })
  test('one without a text to read has its reason, and no tick at the start; a whole folder that is still being read is one row', () => {
    const waiting = (why: 'held' | 'in_work' | 'failed', count: number) => Array.from({ length: count }, (_, i) => ({ id: `${why}${i}`, title: `${why} ${i}.md`, why }))
    const said = (notReady: ReturnType<typeof waiting>) => knowledgeRows({ files: [file({ title: 'Handbook' })], closed: 1, notReady }, new Set(), 60).slice(1).map((r) => [r.id, r.name, r.files, r.read, r.why, r.leave])
    expect(said([...waiting('held', 1), ...waiting('failed', 1)])).toEqual([
      ['held0', 'held 0.md', 1, 0, 'held', null],
      ['failed0', 'failed 0.md', 1, 0, 'failed', null],
      [null, 'Knowledge', 1, 0, 'no_access', null],
    ])
    expect(said([...waiting('in_work', 11), ...waiting('held', 10)]).map((r) => r[2])).toEqual([11, ...Array.from({ length: 10 }, () => 1), 1])
  })
})
