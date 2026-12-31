import { describe, expect, it } from 'bun:test'
import type { JSONContent } from '@tiptap/core'
import {
  DEFAULT_REQUIREMENTS_STANDARD,
  buildBugfixDesignTemplate,
  buildBugfixTasksTemplate,
  buildBugfixTemplate,
  buildDesignTemplate,
  buildRequirementsTemplate,
} from '@nexgile/spec-model'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { isKnownSource, rememberSource } from '../blocks.ts'
import { parseSpecMarkdown, roundTrip, serializeSpecDoc, specDocMetaOf, splitSpecBlocks } from '../codec.ts'
import { MARKDOWN_DOCUMENT_KINDS, SPECS_MAX_DOCUMENT_BYTES, SpecDocTooLarge, utf8Length } from '../kinds.ts'
import { N } from '../nodes.ts'
import { specSchema } from '../schema.ts'
import { SpecSerializeError } from '../serialize.ts'
import { corpusPaths, readChecksums, sha256 } from '../../scripts/corpus-checksums.ts'
import { lineDiff } from '../../scripts/roundtrip.ts'
import { byteDiff, corpusFile, corpusFiles, sourcesThatReadDifferently, stripSources, structureOf } from './corpus.ts'

const files = corpusFiles()

function nodesOf(doc: JSONContent, type: string): JSONContent[] {
  const out: JSONContent[] = []
  const visit = (node: JSONContent) => {
    if (node.type === type) out.push(node)
    for (const child of node.content ?? []) visit(child)
  }
  visit(doc)
  return out
}

/** The canonical text of a document (every source taken off). */
function canonical(markdown: string, kind: Parameters<typeof parseSpecMarkdown>[1]): string {
  const { doc, meta } = parseSpecMarkdown(markdown, kind)
  return serializeSpecDoc(stripSources(doc), meta)
}

describe('corpus', () => {
  it('holds every sample (at least 130 files, every Markdown kind)', () => {
    expect(files.length).toBeGreaterThanOrEqual(130)
    for (const kind of MARKDOWN_DOCUMENT_KINDS) expect(files.some((file) => file.kind === kind)).toBe(true)
  })

  const checksums = readChecksums()

  it('SHA256SUMS lists every corpus file and no other', () => {
    expect([...checksums.keys()].sort()).toEqual(corpusPaths().sort())
  })

  for (const file of files) {
    describe(file.name, () => {
      it('holds the bytes SHA256SUMS records (run scripts/corpus-checksums.ts after changing a case on purpose)', () => {
        const actual = sha256(new TextEncoder().encode(file.markdown))
        expect(`${file.name} ${actual}`).toBe(`${file.name} ${checksums.get(file.name) ?? 'not recorded'}`)
      })

      it('round-trips byte for byte', () => {
        expect(byteDiff(file.markdown, roundTrip(file.markdown, file.kind))).toBe('')
      })

      it('fits the editor schema and round-trips through a ProseMirror node', () => {
        const { doc } = parseSpecMarkdown(file.markdown, file.kind)
        const node = specSchema(file.kind).nodeFromJSON(doc)
        node.check()
        expect(byteDiff(file.markdown, serializeSpecDoc(node))).toBe('')
      })

      it('reads back from its canonical text as the same blocks, and the canonical text is stable', () => {
        const { doc } = parseSpecMarkdown(file.markdown, file.kind)
        const text = canonical(file.markdown, file.kind)
        const again = parseSpecMarkdown(text, file.kind).doc
        expect(structureOf(again)).toEqual(structureOf(doc))
        expect(byteDiff(text, canonical(text, file.kind))).toBe('')
      })

      it('splits into top-level blocks that join back to the text', () => {
        expect(splitSpecBlocks(file.markdown, file.kind).join('')).toBe(file.markdown)
      })

      it('every top-level source reads, on its own, as its block (the check the serializer runs on a source from another person)', () => {
        expect(sourcesThatReadDifferently(file.markdown, file.kind)).toEqual([])
      })
    })
  }
})

describe('the measured cases (SPC-15 "What exists today")', () => {
  const plan = corpusFile('measured-tasks-md-plan-depends/tasks.md')

  it('keeps the optional task 2.2 and its _Depends: line', () => {
    const { doc } = parseSpecMarkdown(plan.markdown, 'tasks')
    const task = nodesOf(doc, N.specTaskItem).find((node) => node.attrs?.id === '2.2')
    expect(task?.attrs).toMatchObject({ state: ' ', optional: true, id: '2.2' })
    const meta = nodesOf(doc, N.specMetaLine).map((node) => [node.attrs?.key, node.attrs?.value])
    expect(meta).toContainEqual(['Depends', '2.1'])
    expect(meta).toContainEqual(['Requirements', '1.1, 2.3'])
  })

  it('a line like metadata makes a task list only where it is indented, as under a task', () => {
    const types = (markdown: string) => (parseSpecMarkdown(markdown, 'feature').doc.content ?? []).map((block) => block.type)
    // a rule that is gone from the code (RUL-7) leaves such a line in the list of the rules
    expect(types('- One.\n\n* Two.\n\n* _Removed: The class is gone._\n')).toEqual([N.bulletList, N.bulletList])
    expect(types('- _Note: only in May._\n')).toEqual([N.bulletList])
    expect(types('- One\n  - _Requirements: 1.1_\n')).toEqual([N.specTaskList])
  })

  it('keeps [-] and [~] as task states', () => {
    const { doc } = parseSpecMarkdown(plan.markdown, 'tasks')
    const states = Object.fromEntries(nodesOf(doc, N.specTaskItem).map((node) => [node.attrs?.id, node.attrs?.state]))
    expect(states).toMatchObject({ '1': ' ', '2': ' ', '2.1': 'x', '2.2': ' ', '3': '-', '4': '~' })
  })

  it('writes the same text in the canonical style: underscores, the optional star, the states and the final newline', () => {
    const text = canonical(plan.markdown, 'tasks')
    expect(byteDiff(plan.markdown, text)).toBe('')
    expect(text).toContain('  - _Requirements: 1.1, 2.3_\n')
    expect(text).toContain('  - [ ]* 2.2 Write unit tests for the User model\n    - _Depends: 2.1_\n')
    expect(text).toContain('- [-] 3. Wire the API\n- [~] 4. Queued task\n')
    expect(text.endsWith('\n')).toBe(true)
  })

  it('keeps the final newline of requirements and of a Mermaid design', () => {
    for (const name of ['measured-requirements-ears/requirements.md', 'measured-design-mermaid/design.md']) {
      const file = corpusFile(name)
      expect(file.markdown.endsWith('\n')).toBe(true)
      expect(roundTrip(file.markdown, file.kind)).toBe(file.markdown)
      expect(canonical(file.markdown, file.kind).endsWith('\n')).toBe(true)
    }
    const { doc } = parseSpecMarkdown(corpusFile('measured-design-mermaid/design.md').markdown, 'design')
    expect(nodesOf(doc, N.specCodeBlock).map((node) => node.attrs?.info)).toEqual(['mermaid'])
  })
})

describe('images', () => {
  const file = corpusFile('edge-images/design.md')
  const { doc } = parseSpecMarkdown(file.markdown, 'design')
  const images = nodesOf(doc, N.image)

  it('holds an absolute image with a title and a relative one, each as one image node', () => {
    expect(images.map((node) => node.attrs)).toEqual([
      { src: 'https://example.com/flow.png', alt: 'Login flow', title: 'Flow' },
      { src: './images/diagram.png', alt: 'diagram', title: null },
    ])
    const node = specSchema('design').nodeFromJSON(doc)
    node.check()
    let count = 0
    node.descendants((child) => {
      if (child.type.name === N.image) count++
    })
    expect(count).toBe(2)
  })

  it('round-trips byte for byte, and writes a new image in Markdown image syntax', () => {
    expect(roundTrip(file.markdown, 'design')).toBe(file.markdown)
    expect(canonical(file.markdown, 'design')).toBe(file.markdown)
  })
})

describe('template outputs, as the templates write them today', () => {
  const outputs: [string, Parameters<typeof parseSpecMarkdown>[1], string][] = [
    ['requirements', 'requirements', buildRequirementsTemplate({ featureName: 'Share notes', introduction: 'People share a note by link.' })],
    ['requirements without introduction', 'requirements', buildRequirementsTemplate({ featureName: 'Share notes' })],
    ['bugfix', 'bugfix', buildBugfixTemplate({ title: 'Login loops', report: 'After a reset the login page reloads.' })],
    ['bugfix without report', 'bugfix', buildBugfixTemplate({ title: 'Login loops' })],
    ['high-level design', 'design', buildDesignTemplate('Share notes', 'high-level')],
    ['low-level design', 'design', buildDesignTemplate('Share notes', 'low-level')],
    ['bugfix design', 'design', buildBugfixDesignTemplate('Login loops')],
    ['bugfix tasks', 'tasks', buildBugfixTasksTemplate()],
    ['starter design', 'design', buildStarterDocument('design', 'Share notes', undefined)],
    ['starter tasks (with its HTML comment)', 'tasks', buildStarterDocument('tasks', 'Share notes', undefined)],
    ['starter requirements', 'requirements', buildStarterDocument('requirements', 'Share notes', 'Intro.')],
  ]
  for (const [name, kind, markdown] of outputs) {
    it(`${name} round-trips byte for byte`, () => {
      expect(byteDiff(markdown, roundTrip(markdown, kind))).toBe('')
    })
  }

  it('the starter tasks.md keeps its HTML comment as a raw block', () => {
    const markdown = buildStarterDocument('tasks', 'Share notes', undefined)
    expect(markdown).toContain('<!--')
    const raw = nodesOf(parseSpecMarkdown(markdown, 'tasks').doc, N.rawBlock)
    expect(raw.some((node) => JSON.stringify(node).includes('<!--'))).toBe(true)
  })
})

// CommonMark reads `<What it is …>` as a tag with attributes: in the editor it was a grey box "Markdown kept as written"
describe('the hint of a template that has a line of its own', () => {
  const templates = SPEC_LANGUAGES.flatMap((language): Array<[string, Parameters<typeof parseSpecMarkdown>[1], string]> => [
    [`requirements (${language})`, 'requirements', buildRequirementsTemplate({ featureName: 'Share notes', standard: { ...DEFAULT_REQUIREMENTS_STANDARD, language } })],
    [`design (${language})`, 'design', buildDesignTemplate('Share notes', 'high-level', language)],
    [`bugfix (${language})`, 'bugfix', buildBugfixTemplate({ title: 'Login loops' }, language)],
    [`bugfix design (${language})`, 'design', buildBugfixDesignTemplate('Login loops', language)],
  ])
  for (const [name, kind, markdown] of templates) {
    it(`${name}: each one is a paragraph a person can write over`, () => {
      const hints = markdown.split('\n').filter((line) => /^<[A-Z][^<>]*>$/.test(line))
      expect(hints.length).toBeGreaterThan(0)
      const { doc } = parseSpecMarkdown(markdown, kind)
      const texts = nodesOf(doc, 'paragraph').map((node) => (node.content ?? []).map((part) => part.text ?? '').join(''))
      expect(hints.filter((hint) => !texts.includes(hint))).toEqual([])
      expect(nodesOf(doc, N.rawBlock).map((node) => JSON.stringify(node)).filter((raw) => /<[A-Z]/.test(raw))).toEqual([])
      expect(byteDiff(markdown, roundTrip(markdown, kind))).toBe('')
      // and written anew, after somebody changed a word of it, it has no backslash before it
      expect(hints.filter((hint) => !canonical(markdown, kind).split('\n').includes(hint))).toEqual([])
    })
  }

  it('HTML stays Markdown that is kept as written', () => {
    for (const html of ['<video controls autoplay>', '<div class="note">', '<TABLE BORDER CELLPADDING>', '<My-Tag a b c>', '<Panel open wide tall/>', '<Panel title="a b c">', '<Panel>', '<Panel open>']) {
      const { doc } = parseSpecMarkdown(`# Design\n\n${html}\n`, 'design')
      expect([html, nodesOf(doc, N.rawBlock).length]).toEqual([html, 1])
    }
  })
})

describe('edge cases', () => {
  for (const [name, markdown] of [
    ['empty', ''],
    ['one newline', '\n'],
    ['one CRLF', '\r\n'],
    ['blank lines only', '\n\n\n'],
    ['spaces only', '   '],
    ['spaces and tabs over lines', ' \t\n\t \r\n  '],
    ['a byte-order mark only', '﻿'],
    ['a byte-order mark and a newline', '﻿\n'],
    ['text without a final newline', 'x'],
    ['a lone carriage return', 'a\rb\n'],
  ] as const) {
    it(`${name} round-trips, and parses into a document the schema accepts`, () => {
      for (const kind of MARKDOWN_DOCUMENT_KINDS) {
        expect(roundTrip(markdown, kind)).toBe(markdown)
        specSchema(kind).nodeFromJSON(parseSpecMarkdown(markdown, kind).doc).check()
      }
    })
  }

  it('accepts a document of exactly 512 KB (UTF-8 bytes) and refuses one byte more with SpecDocTooLarge', () => {
    const line = '- [ ] 1. देवनागरी task 🙂\n'
    const head = '# Plan\n\n'
    const count = Math.floor((SPECS_MAX_DOCUMENT_BYTES - utf8Length(head)) / utf8Length(line))
    let markdown = head + line.repeat(count)
    markdown += 'x'.repeat(SPECS_MAX_DOCUMENT_BYTES - utf8Length(markdown))
    expect(utf8Length(markdown)).toBe(SPECS_MAX_DOCUMENT_BYTES)
    expect(new TextEncoder().encode(markdown).length).toBe(SPECS_MAX_DOCUMENT_BYTES)
    expect(roundTrip(markdown, 'tasks')).toBe(markdown)

    let error: unknown
    try {
      parseSpecMarkdown(markdown + 'y', 'tasks')
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(SpecDocTooLarge)
    expect((error as SpecDocTooLarge).bytes).toBe(SPECS_MAX_DOCUMENT_BYTES + 1)
    // The message gives sizes only, never document text.
    expect((error as Error).message).not.toContain('task')
  })

  it('counts UTF-8 bytes, not UTF-16 units: 200,000 Devanagari letters (600,000 bytes) are refused', () => {
    const markdown = 'क'.repeat(200_000)
    expect(markdown.length).toBeLessThan(SPECS_MAX_DOCUMENT_BYTES)
    expect(() => parseSpecMarkdown(markdown, 'requirements')).toThrow(SpecDocTooLarge)
  })

  it('reads the line ending and the final newline of the text', () => {
    expect(parseSpecMarkdown('# A\r\n\r\nB\r\n', 'design').meta).toEqual({ kind: 'design', eol: '\r\n', finalNewline: true })
    expect(parseSpecMarkdown('# A\nB', 'design').meta).toEqual({ kind: 'design', eol: '\n', finalNewline: false })
    expect(parseSpecMarkdown('', 'design').meta).toEqual({ kind: 'design', eol: '\n', finalNewline: false })
    // A document that went through the CRDT has no meta: it is read from the blocks.
    expect(specDocMetaOf(parseSpecMarkdown('# A\r\n\r\nB', 'design').doc)).toEqual({ eol: '\r\n', finalNewline: false })
  })
})

/** Parse, change the doc with `edit`, serialize with the parsed meta. */
function edited(markdown: string, kind: Parameters<typeof parseSpecMarkdown>[1], edit: (doc: JSONContent) => void): string {
  const { doc, meta } = parseSpecMarkdown(markdown, kind)
  edit(doc)
  return serializeSpecDoc(doc, meta)
}

function textNode(node: JSONContent): JSONContent {
  const text = (node.content ?? []).find((child) => child.type === N.text)
  if (!text) throw new Error('no text')
  return text
}

describe('edits keep what they did not touch', () => {
  const doc = [
    '# Requirements Document',
    '',
    '*Star italic* stays as written.',
    '',
    '## Requirement 1',
    '',
    '1) WHEN a THEN the system SHALL b',
    '2) WHEN c THEN the system SHALL d',
    '',
    '* Star bullet',
    '',
  ].join('\n')

  it('changing one block rewrites only that block, in the canonical style', () => {
    const out = edited(doc, 'requirements', (d) => {
      textNode(d.content![2]!).text = 'Requirement One'
    })
    expect(out).toBe(doc.replace('## Requirement 1\n', '## Requirement One\n'))
  })

  it('an edit undone writes the original text again (no dirty flag)', () => {
    const out = edited(doc, 'requirements', (d) => {
      const paragraph = d.content![1]!
      const text = textNode(paragraph)
      text.text = 'Changed'
      text.text = 'Star italic'
    })
    expect(out).toBe(doc)
  })

  it('an edited block keeps the delimiters its marks were written with, and new marks are written `_` and `**`', () => {
    const out = edited(doc, 'requirements', (d) => {
      const paragraph = d.content![1]!
      paragraph.content!.push({ type: N.text, text: ' More ' }, { type: N.text, text: 'new', marks: [{ type: N.italic }] }, { type: N.text, text: '.' })
    })
    expect(out).toBe(doc.replace('*Star italic* stays as written.', '*Star italic* stays as written. More _new_.'))
  })

  it('changing one list item rewrites only that item and keeps the list marker style', () => {
    const out = edited(doc, 'requirements', (d) => {
      const list = d.content![3]!
      textNode(list.content![1]!.content![0]!).text = 'WHEN e THEN the system SHALL f'
    })
    expect(out).toBe(doc.replace('2) WHEN c THEN the system SHALL d', '2) WHEN e THEN the system SHALL f'))
  })

  it('removing a block keeps the blank line between its neighbours', () => {
    const out = edited(doc, 'requirements', (d) => {
      d.content!.splice(1, 1)
    })
    expect(out).toBe(doc.replace('*Star italic* stays as written.\n\n', ''))
  })

  it('a new block gets one blank line before and after it', () => {
    const out = edited(doc, 'requirements', (d) => {
      d.content!.splice(2, 0, {
        type: N.paragraph,
        content: [
          { type: N.text, text: 'New text with ' },
          { type: N.text, text: 'bold', marks: [{ type: N.bold }] },
          { type: N.text, text: ' and literal **stars**.' },
        ],
      })
    })
    expect(out).toBe(doc.replace('stays as written.\n\n', 'stays as written.\n\nNew text with **bold** and literal \\*\\*stars\\*\\*.\n\n'))
  })

  it('new text in a CRLF document uses CRLF, and a document without a final newline keeps none', () => {
    const crlf = '# A\r\n\r\nB\r\n'
    expect(
      edited(crlf, 'design', (d) => {
        d.content!.push({ type: N.paragraph, content: [{ type: N.text, text: 'C' }] })
      }),
    ).toBe('# A\r\n\r\nB\r\n\r\nC\r\n')
    expect(
      edited('# A\n\nB', 'design', (d) => {
        textNode(d.content![1]!).text = 'C'
      }),
    ).toBe('# A\n\nC')
  })

  it('a block right under another (no blank line) stays there when either is edited, while the two still read as two blocks', () => {
    const markdown = '# Plan\n- [ ] 1. First\n- [ ] 2. Second\n</quickspec>\n'
    const ticked = edited(markdown, 'tasks', (d) => {
      d.content![1]!.content![1]!.attrs!.state = 'x'
    })
    expect(ticked).toBe(markdown.replace('[ ] 2.', '[x] 2.'))
    const retitled = edited(markdown, 'tasks', (d) => {
      textNode(d.content![0]!).text = 'Implementation Plan'
    })
    expect(retitled).toBe(markdown.replace('# Plan', '# Implementation Plan'))
  })

  it('a block right under another gets a blank line when, joined, they would read as one block', () => {
    // `2. b` cannot interrupt a paragraph: written right under it, it would become paragraph text.
    const markdown = 'Intro\n- a\n'
    const out = edited(markdown, 'design', (d) => {
      const list = d.content![1]!
      list.type = N.orderedList
      list.attrs = { start: 2, delimiter: '.', tight: true }
      delete list.content![0]!.attrs
    })
    expect(out).toBe('Intro\n\n2. a\n')
  })

  it('a new block under one that had no blank line after it gets one', () => {
    const out = edited('# Plan\n- [ ] 1. First\n', 'tasks', (d) => {
      d.content!.splice(1, 0, { type: N.paragraph, content: [{ type: N.text, text: 'New' }] })
    })
    expect(out).toBe('# Plan\n\nNew\n\n- [ ] 1. First\n')
  })

  it('ticking one task of a live agent document changes only that line', () => {
    for (const name of ['live-deepseek-quick-spec-tasks/tasks.md', 'live-deepseek-bugfix-tasks/tasks.md']) {
      const { markdown } = corpusFile(name)
      let ticked = false
      const out = edited(markdown, 'tasks', (d) => {
        for (const block of d.content ?? []) {
          for (const line of block.content ?? []) {
            if (!ticked && line.type === N.specTaskItem && line.attrs?.state === ' ') {
              line.attrs.state = 'x'
              ticked = true
            }
          }
        }
      })
      expect(ticked).toBe(true)
      const before = markdown.split('\n')
      const after = out.split('\n')
      expect(after.length).toBe(before.length)
      const changed = before.flatMap((line, i) => (line === after[i] ? [] : [i]))
      expect(changed.length).toBe(1)
      expect(after[changed[0]!]).toBe(before[changed[0]!]!.replace('[ ]', '[x]'))
    }
  })

  it('an emptied block is not written', () => {
    const out = edited('A\n\nB\n\nC\n', 'design', (d) => {
      d.content![1]!.content = []
    })
    expect(out).toBe('A\n\nC\n')
  })

  it('an unclosed fence followed by a new block is closed, so it does not swallow the block', () => {
    const out = edited('```ts\nconst a = 1\n', 'design', (d) => {
      d.content!.push({ type: N.paragraph, content: [{ type: N.text, text: 'After' }] })
    })
    expect(out).toBe('```ts\nconst a = 1\n```\n\nAfter\n')
    expect(nodesOf(parseSpecMarkdown(out, 'design').doc, N.paragraph).length).toBe(1)
  })
})

describe('the sources the serializer need not check again', () => {
  it('holds what the parser read, and drops the oldest past 2,000,000 characters', () => {
    const { doc } = parseSpecMarkdown('# Known heading\n', 'design')
    expect(isKnownSource(String(doc.content![0]!.attrs!.srcHash), '# Known heading')).toBe(true)
    expect(isKnownSource(String(doc.content![0]!.attrs!.srcHash), '# Another text')).toBe(false)
    rememberSource('first', 'x')
    for (let i = 0; i < 25; i++) rememberSource(`filler${i}`, String(i).padEnd(100_000, '.'))
    expect(isKnownSource('first', 'x')).toBe(false)
    expect(isKnownSource('filler24', '24'.padEnd(100_000, '.'))).toBe(true)
    rememberSource('huge', 'y'.repeat(2_000_001))
    expect(isKnownSource('huge', 'y'.repeat(2_000_001))).toBe(false)
  })
})

describe('the canonical style of new documents', () => {
  const write = (content: JSONContent[]) => serializeSpecDoc({ type: N.doc, content }, { eol: '\n', finalNewline: true })
  const text = (value: string): JSONContent => ({ type: N.text, text: value })

  it('task lines as TASKS_PROMPT_GUIDE writes them, meta lines with underscores, two-space indentation', () => {
    const out = write([
      { type: N.heading, attrs: { level: 1 }, content: [text('Implementation Plan')] },
      {
        type: N.specTaskList,
        content: [
          { type: N.specTaskItem, attrs: { id: '1' }, content: [text('Set up')] },
          { type: N.specMetaLine, attrs: { key: 'Requirements', value: '1.1', indent: '  ' } },
          { type: N.specTaskItem, attrs: { id: '1.1', indent: '  ', state: 'x' }, content: [text('Child')] },
          { type: N.specTaskItem, attrs: { id: '2', optional: true }, content: [text('Optional')] },
          { type: N.specListLine, attrs: { indent: '  ' }, content: [text('A detail')] },
        ],
      },
    ])
    expect(out).toBe('# Implementation Plan\n\n- [ ] 1. Set up\n  - _Requirements: 1.1_\n  - [x] 1.1 Child\n- [ ]* 2. Optional\n  - A detail\n')
  })

  it('numbered criteria as `N. `, `-` bullets, `_` italics and `**` bold, one blank line between blocks', () => {
    const out = write([
      {
        type: N.orderedList,
        content: [1, 2].map((n) => ({ type: N.listItem, content: [{ type: N.paragraph, content: [text(`WHEN ${n} THEN the system SHALL act`)] }] })),
      },
      {
        type: N.bulletList,
        content: [
          {
            type: N.listItem,
            content: [{ type: N.paragraph, content: [{ ...text('it'), marks: [{ type: N.italic }] }, text(' and '), { ...text('bold'), marks: [{ type: N.bold }] }] }],
          },
        ],
      },
    ])
    expect(out).toBe('1. WHEN 1 THEN the system SHALL act\n2. WHEN 2 THEN the system SHALL act\n\n- _it_ and **bold**\n')
  })

  it('a new document with only an empty paragraph is empty', () => {
    expect(write([{ type: N.paragraph }])).toBe('')
  })

  it('refuses a node the schema does not have, naming its type and no document text', () => {
    let error: unknown
    try {
      write([{ type: 'secretWidget', content: [text('private words')] }])
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(SpecSerializeError)
    expect((error as SpecSerializeError).nodeType).toBe('secretWidget')
    expect((error as Error).message).not.toContain('private words')
  })
})

describe('scripts/roundtrip.ts', () => {
  it('shows the lines that differ, escaped, with two lines of context', () => {
    expect(lineDiff('a\nb\nc\nd\n', 'a\nb\nC \nd\n')).toBe(['@@ line 3 @@', '  "a\\n"', '  "b\\n"', '- "c\\n"', '+ "C \\n"', '  "d\\n"'].join('\n'))
    expect(lineDiff('x\r\n', 'x\n')).toBe(['@@ line 1 @@', '- "x\\r\\n"', '+ "x\\n"'].join('\n'))
  })
})

describe('LNG-3: the front matter that says the language of a requirements document or a bug report', () => {
  const text = '# Anforderungsdokument: Kasse\n\n### Anforderung 1: Zahlen\n\n1. WENN der Kunde zahlt, MUSS die Kasse die Bestellnummer anzeigen\n'

  it('is read as front matter and written back byte for byte', () => {
    for (const kind of ['requirements', 'bugfix'] as const) {
      for (const front of ['---\nlanguage: de\n---\n\n', '---\nlanguage: de\n---\n', '---\nowner: team\nlanguage: "fr"\n---\n\n']) {
        expect(nodesOf(parseSpecMarkdown(front + text, kind).doc, N.frontMatter)).toHaveLength(1)
        expect(roundTrip(front + text, kind)).toBe(front + text)
        expect(canonical(front + text, kind)).toContain('language: ')
        const crlf = (front + text).replaceAll('\n', '\r\n')
        expect(roundTrip(crlf, kind)).toBe(crlf)
        expect(nodesOf(parseSpecMarkdown(crlf, kind).doc, N.frontMatter)).toHaveLength(1)
      }
    }
  })

  it('anything else between two rules stays what it was: rules and text', () => {
    for (const start of ['---\n\n', '---\ntitle: Checkout\n---\n\n', '---\nThe language: de of the shop\n---\n\n']) {
      expect({ start, found: nodesOf(parseSpecMarkdown(start + text, 'requirements').doc, N.frontMatter).length }).toEqual({ start, found: 0 })
      expect(roundTrip(start + text, 'requirements')).toBe(start + text)
    }
    // a language nothing is known of is front matter too: the checks say what is wrong with it
    expect(nodesOf(parseSpecMarkdown('---\nlanguage: es\n---\n\n' + text, 'requirements').doc, N.frontMatter)).toHaveLength(1)
    // a design document has no such line
    expect(nodesOf(parseSpecMarkdown('---\nlanguage: de\n---\n\n# Designdokument\n', 'design').doc, N.frontMatter)).toHaveLength(0)
  })
})
