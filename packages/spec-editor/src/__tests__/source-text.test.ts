import { describe, expect, it } from 'bun:test'
import * as Y from 'yjs'
import { parseSpecMarkdown, roundTrip, serializeSpecDoc, serializeSpecDocWithLines, splitSpecBlocks } from '../codec.ts'
import { SPEC_COLLAB_FIELD, yjsAdapter } from '../collab/adapter.ts'
import { documentByteLimit, SPEC_DOCUMENT_KINDS, SpecDocTooLarge } from '../kinds.ts'
import { N } from '../nodes.ts'
import { specSchema } from '../schema.ts'
import { lineChanges, sourceLines } from '../source-text.ts'
import { decideSuggestion, proposeSuggestion, suggestionsIn } from '../suggestions.ts'

const YAML = 'openapi: 3.1.0\ninfo:\n  title: "Orders"   # as in the shop\n  version: "1"\n\npaths: {}\n'
const FILES: Record<string, string> = {
  plain: YAML,
  empty: '',
  'one blank line': '\n',
  'no final newline': YAML.trimEnd(),
  'many final newlines': `${YAML}\n\n\n`,
  crlf: YAML.replaceAll('\n', '\r\n'),
  'mixed endings': 'a: 1\r\nb: 2\nc: 3\r\n',
  'old Mac endings': 'a: 1\rb: 2\r',
  'byte order mark': `\uFEFF${YAML}`,
  'byte order mark and CRLF': `\uFEFF${YAML.replaceAll('\n', '\r\n')}`,
  'trailing spaces and tabs': '{\n\t"openapi": "3.1.0",  \n\t"x": "\\t"\t\n}',
  'Markdown in a value': 'description: |\n  # Not a heading\n  - [ ] 1. not a task\n  ```\n  code\n  **bold** <script>alert(1)</script> &amp; ==x==\n',
  'other scripts and emoji': 'title: 注文 طلبات 👩‍👩‍👧 é\u2028x\n',
}

const block = (doc: ReturnType<typeof parseSpecMarkdown>['doc']) => specSchema('contract').nodeFromJSON(doc)

describe('a contract is kept byte for byte', () => {
  for (const [name, text] of Object.entries(FILES)) {
    it(name, () => {
      expect(roundTrip(text, 'contract')).toBe(text)
      const { doc } = parseSpecMarkdown(text, 'contract')
      block(doc).check()
      // through the shared document, encoded and read again
      const shared = yjsAdapter.fromMarkdown(text, 'contract')
      const again = yjsAdapter.createDoc()
      yjsAdapter.applyUpdate(again, yjsAdapter.encodeState(shared))
      expect(yjsAdapter.toMarkdown(again, 'contract')).toBe(text)
      expect(yjsAdapter.validateUpdate(yjsAdapter.encodeState(shared), 'contract')).toEqual({ ok: true })
      expect(splitSpecBlocks(text, 'contract').join('')).toBe(text)
      expect(serializeSpecDocWithLines(doc)).toEqual({ markdown: text, blockLines: [0] })
    })
  }

  it('at 2 MB, and a larger one is refused with the size only', () => {
    const large = `${YAML}${'x: "1234567890"\n'.repeat(140_000)}`.slice(0, documentByteLimit('contract'))
    expect(roundTrip(large, 'contract')).toBe(large)
    expect(() => parseSpecMarkdown(`${large}é`, 'contract')).toThrow(SpecDocTooLarge)
    expect(documentByteLimit('contract')).toBe(2 * 1024 * 1024)
    expect(documentByteLimit('design')).toBe(512 * 1024)
    expect(SPEC_DOCUMENT_KINDS).toContain('contract')
  })

  it('and after an edit with the line ending most of its lines had', () => {
    const edit = (text: string) => {
      const { doc } = parseSpecMarkdown(text, 'contract')
      doc.content![0]!.content![0]!.text += 'd: 4\n'
      return serializeSpecDoc(doc)
    }
    expect(edit('a: 1\r\nb: 2\r\n')).toBe('a: 1\r\nb: 2\r\nd: 4\r\n')
    expect(edit('a: 1\r\nb: 2\nc: 3\r\n')).toBe('a: 1\r\nb: 2\r\nc: 3\r\nd: 4\r\n')
    expect(edit('a: 1\r\nb: 2\nc: 3\n')).toBe('a: 1\nb: 2\nc: 3\nd: 4\n')
    expect(edit('\uFEFFa: 1\n')).toBe('\uFEFFa: 1\nd: 4\n')
  })
})

describe('the shared document of a contract', () => {
  it('refuses anything but its one text and the marks of suggestions', () => {
    const doc = yjsAdapter.fromMarkdown(YAML, 'contract')
    const before = Y.encodeStateVector(doc)
    const wrong = (change: (copy: Y.Doc) => void) => {
      const copy = new Y.Doc()
      Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
      change(copy)
      return yjsAdapter.validateUpdate(Y.encodeStateAsUpdate(copy, before), 'contract', doc)
    }
    const text = (copy: Y.Doc) => (copy.getXmlFragment(SPEC_COLLAB_FIELD).get(0) as Y.XmlElement).get(0) as Y.XmlText
    expect(wrong((copy) => text(copy).insert(3, 'x'))).toEqual({ ok: true })
    expect(wrong((copy) => text(copy).format(0, 3, { suggestionDelete: { suggestionId: 'a' } }))).toEqual({ ok: true })
    expect(wrong((copy) => text(copy).format(0, 3, { bold: {} }))).toMatchObject({ ok: false, reason: 'unknown_mark' })
    expect(wrong((copy) => copy.getXmlFragment(SPEC_COLLAB_FIELD).insert(1, [new Y.XmlElement('paragraph')]))).toMatchObject({ ok: false, reason: 'unknown_node' })
    expect(wrong((copy) => (copy.getXmlFragment(SPEC_COLLAB_FIELD).get(0) as Y.XmlElement).setAttribute('onclick', 'x'))).toMatchObject({ ok: false, reason: 'unknown_attribute' })
  })

  it('takes a new text by its changed lines: a comment on another line keeps its place, and two people keep their edits', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `line${i}: ${i % 7}`)
    const doc = yjsAdapter.fromMarkdown(`${lines.join('\n')}\n`, 'contract')
    const text = yjsAdapter.toMarkdown(doc, 'contract')
    const at = text.indexOf('line100') + 1
    const anchor = yjsAdapter.anchorAt(doc, 'contract', at, at + 7)
    const other = yjsAdapter.createDoc()
    yjsAdapter.applyUpdate(other, yjsAdapter.encodeState(doc))
    // the other person types in line 100 while a restore changes lines 3 and 190 and drops line 50
    yjsAdapter.edit(other, 'contract', (tr) => tr.insertText('!', at + 7), 'them')
    const next = lines.filter((_, i) => i !== 50).map((line) => (line.startsWith('line3:') || line.startsWith('line190:') ? `${line} # new` : line))
    yjsAdapter.applyMarkdown(doc, `${next.join('\n')}\n`, 'contract', 'restore')
    expect(yjsAdapter.toMarkdown(doc, 'contract')).toBe(`${next.join('\n')}\n`)
    const found = yjsAdapter.resolveAnchor(doc, 'contract', { ...anchor, quote: { exact: 'gone', prefix: '', suffix: '' } })
    expect(yjsAdapter.read(doc, 'contract').textBetween(found!.from, found!.to)).toBe('line100')
    yjsAdapter.applyUpdate(doc, yjsAdapter.encodeState(other))
    expect(yjsAdapter.toMarkdown(doc, 'contract')).toContain('line100!: 2\n')
    expect(yjsAdapter.toMarkdown(doc, 'contract')).toContain('line190: 1 # new\n')
  })

  it('takes a text over from and to an empty one, and one with other line endings', () => {
    const doc = yjsAdapter.fromMarkdown('', 'contract')
    for (const text of [YAML, '', 'a: 1\r\n', 'a: 1\n', '\uFEFFa: 1\nb: 2\r\n', 'a: 👩\n', 'a: 👨\n', 'a: 👨']) {
      yjsAdapter.applyMarkdown(doc, text, 'contract', 'import')
      expect(yjsAdapter.toMarkdown(doc, 'contract')).toBe(text)
    }
  })

  it('has suggestions in its text: pending ones are not in the file, and a new text puts them aside', () => {
    const doc = yjsAdapter.fromMarkdown('a: 1\nb: 2\nc: 3\n', 'contract')
    yjsAdapter.edit(doc, 'contract', (tr) => proposeSuggestion(tr, { id: 's1', kind: 'replace', from: 6, to: 10, text: 'b: 3\nbb: 4' }), 'agent')
    yjsAdapter.edit(doc, 'contract', (tr) => proposeSuggestion(tr, { id: 's2', kind: 'insert', from: 1, to: 1, text: '# new\n' }), 'agent')
    expect(yjsAdapter.toMarkdown(doc, 'contract')).toBe('a: 1\nb: 2\nc: 3\n')
    const found = suggestionsIn(yjsAdapter.read(doc, 'contract'))
    expect([found.get('s1')!.deleted, found.get('s1')!.inserted, found.get('s1')!.kind]).toEqual(['b: 2', 'b: 3\nbb: 4', 'replace'])
    yjsAdapter.edit(doc, 'contract', (tr) => void decideSuggestion(tr, 's1', 'accept'), 'person')
    expect(yjsAdapter.toMarkdown(doc, 'contract')).toBe('a: 1\nb: 3\nbb: 4\nc: 3\n')
    yjsAdapter.applyMarkdown(doc, 'a: 1\nz: 1\n', 'contract', 'restore')
    expect(yjsAdapter.toMarkdown(doc, 'contract')).toBe('a: 1\nz: 1\n')
    expect(suggestionsIn(yjsAdapter.read(doc, 'contract')).size).toBe(0)
  })
})

describe('the changed lines', () => {
  const apply = (before: string, after: string) => {
    let text = before
    for (const change of lineChanges(before, after)) text = text.slice(0, change.at) + change.insert + text.slice(change.at + change.remove)
    return text
  }

  it('make the new text of the old one, whatever the two are', () => {
    let seed = 7
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
    for (let round = 0; round < 400; round++) {
      const make = () => Array.from({ length: random(30) }, () => `${'ab👩é'[random(5)] ?? ''}${random(6)}`).join(random(5) === 0 ? '\r\n' : '\n') + (random(2) ? '\n' : '')
      const before = make()
      const after = random(3) === 0 ? make() : before.split('\n').filter(() => random(6) !== 0).join('\n')
      expect(apply(before, after)).toBe(after)
    }
  })

  it('are few, and are found quickly in a long text', () => {
    const lines = Array.from({ length: 60_000 }, (_, i) => `    "field${i % 900}": {"type": "string"},`)
    const before = lines.join('\n')
    lines[30_000] = '    new line'
    lines.splice(45_000, 3)
    const started = performance.now()
    const changes = lineChanges(before, lines.join('\n'))
    expect(performance.now() - started).toBeLessThan(3000)
    expect(apply(before, lines.join('\n'))).toBe(lines.join('\n'))
    expect(changes.length).toBeGreaterThan(0)
    expect(sourceLines('a\r\nb\rc\nd')).toEqual(['a\r\n', 'b\r', 'c\n', 'd'])
  })
})

it('a contract has no node of a Markdown document, and a Markdown document none of a contract', () => {
  expect(Object.keys(specSchema('contract').nodes).sort()).toEqual([N.doc, N.specSource, N.text].sort())
  expect(specSchema('design').nodes[N.specSource]).toBeUndefined()
})
