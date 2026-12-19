/**
 * EDT-4: GitHub-flavoured Markdown tables as table nodes: read and written (regular and irregular tables, inline marks
 * in cells, pipes), the starter Measures of success table, the table commands and keys, the header rule, a paste into a
 * cell, suggestions and comments in cells, and two people editing different cells at once.
 *
 * "Valid GFM" is checked with another reader: marked (GFM tables), the reader the combined download's test uses.
 */
import { describe, expect, it } from 'bun:test'
import { Editor, type JSONContent } from '@tiptap/core'
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, TextSelection, type Command, type Plugin, type Transaction } from '@tiptap/pm/state'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { CellSelection } from '@tiptap/pm/tables'
import { marked, type Tokens } from 'marked'
import { STARTER_PROJECT_DOCS } from '@nexgile/spec-model/project-docs'
import * as Y from 'yjs'
import { SPEC_COLLAB_FIELD, yjsAdapter as A } from '../collab/adapter.ts'
import { parseSpecMarkdown, roundTrip, serializeSpecDoc } from '../codec.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { N, SOURCE_ATTRS } from '../nodes.ts'
import { specEditorExtensions, specSchema } from '../schema.ts'
import { decideSuggestion, proposeSuggestion, suggestionsIn } from '../suggestions.ts'
import {
  columnAlignAt,
  deleteAtCellEdge,
  enterInTable,
  inlineSliceOf,
  insertTable,
  leaveTable,
  lineBreakInCell,
  normaliseTables,
  specTableEditing,
  tabInTable,
  TABLE_COMMANDS,
} from '../table-editing.ts'
import { escapePipes, splitTableRow, unescapePipes } from '../tables.ts'
import { bindEditor, syncDocs } from './collab.ts'
import { stripSources } from './corpus.ts'

const KIND: SpecDocumentKind = 'design'

const blocks = (markdown: string, kind: SpecDocumentKind = KIND): JSONContent[] => parseSpecMarkdown(markdown, kind).doc.content ?? []
const types = (markdown: string, kind: SpecDocumentKind = KIND): string[] => blocks(markdown, kind).map((block) => block.type ?? '')
/** The Markdown of a document as an edited one is written (its sources taken off). */
const canonical = (markdown: string, kind: SpecDocumentKind = KIND): string => serializeSpecDoc(stripSources(parseSpecMarkdown(markdown, kind).doc))

/** The first table as GFM reads it (marked): header texts, rows' texts, alignments. */
function gfmTable(markdown: string): { header: string[]; rows: string[][]; align: (string | null)[] } | null {
  const token = marked.lexer(markdown).find((t) => t.type === 'table') as Tokens.Table | undefined
  if (!token) return null
  return { header: token.header.map((c) => c.text), rows: token.rows.map((row) => row.map((c) => c.text)), align: token.align }
}

/** The text of each cell of a table node, row by row. */
function cellTexts(table: JSONContent | ProseMirrorNode): string[][] {
  const json = 'toJSON' in table ? (table.toJSON() as JSONContent) : table
  return (json.content ?? []).map((row) => (row.content ?? []).map((cell) => (cell.content ?? []).map((n) => n.text ?? '').join('')))
}

const cellTypes = (table: JSONContent): string[][] => (table.content ?? []).map((row) => (row.content ?? []).map((cell) => cell.type ?? ''))
const cellAligns = (table: JSONContent): unknown[][] => (table.content ?? []).map((row) => (row.content ?? []).map((cell) => cell.attrs?.align ?? null))

describe('reading a GFM table', () => {
  it('the starter Measures of success table opens as a table: a header row of four, one row, its italics', () => {
    const measures = STARTER_PROJECT_DOCS.find((doc) => doc.name === 'measures')!
    const table = blocks(measures.markdown, measures.kind).find((block) => block.type === N.specTable)!
    expect(table).toBeDefined()
    expect(cellTypes(table)).toEqual([Array(4).fill(N.specTableHeader), Array(4).fill(N.specTableCell)])
    expect(cellTexts(table)).toEqual([
      ['Measure', 'Today', 'Target', 'How it is measured'],
      ['Name a measure.', 'Its value now.', 'The value to reach.', 'Where the number comes from.'],
    ])
    expect(table.content![1]!.content![0]!.content![0]!.marks).toEqual([{ type: N.italic, attrs: { delim: '_' } }])
    expect(roundTrip(measures.markdown, measures.kind)).toBe(measures.markdown)
  })

  it('reads each column alignment from the delimiter row onto every cell of the column', () => {
    const table = blocks('| a | b | c | d |\n|---|:--|--:|:-:|\n| 1 | 2 | 3 | 4 |\n')[0]!
    expect(cellAligns(table)).toEqual([
      [null, 'left', 'right', 'center'],
      [null, 'left', 'right', 'center'],
    ])
  })

  it('reads inline marks in cells: bold, italics, code, strike, highlight, links and images', () => {
    const table = blocks('| **b** | _i_ | `c` | ~~s~~ | ==h== | [l](https://x.test) | ![alt](https://x.test/i.png) |\n|---|---|---|---|---|---|---|\n')[0]!
    const marks = (table.content![0]!.content ?? []).map((cell) => cell.content?.[0]?.marks?.[0]?.type ?? cell.content?.[0]?.type)
    expect(marks).toEqual([N.bold, N.italic, N.code, N.strike, N.highlight, N.link, N.image])
  })

  it('splits cells on pipes no backslash escapes, in code spans too, and reads `\\|` as a pipe', () => {
    expect(splitTableRow('| a | b \\| c | `d|e` |')).toEqual([' a ', ' b \\| c ', ' `d', 'e` '])
    expect(splitTableRow('a | b')).toEqual(['a ', ' b'])
    expect(splitTableRow('| a |   ')).toEqual([' a '])
    expect(splitTableRow('|')).toEqual([''])
    expect(unescapePipes('x \\| y \\* z')).toBe('x | y \\* z')
    expect(escapePipes('a|b')).toBe('a\\|b')
    const table = blocks('| a \\| b | `c \\| d` |\n|---|---|\n')[0]!
    expect(cellTexts(table)).toEqual([['a | b', 'c | d']])
    expect(table.content![0]!.content![1]!.content![0]!.marks).toEqual([{ type: N.code }])
  })

  it('reads text in other scripts and emoji, and empty cells', () => {
    const md = '| 名前 | اسم | 🌍 |\n|---|---|---|\n| 値 |  | ✅ émoji 👩🏽‍💻 |\n'
    expect(cellTexts(blocks(md)[0]!)).toEqual([
      ['名前', 'اسم', '🌍'],
      ['値', '', '✅ émoji 👩🏽‍💻'],
    ])
    expect(roundTrip(md, KIND)).toBe(md)
  })

  it('reads a table of one column, one of only a header row, and one without edge pipes', () => {
    expect(cellTexts(blocks('| only |\n|---|\n| one |\n')[0]!)).toEqual([['only'], ['one']])
    expect(cellTexts(blocks('| a | b |\n|---|---|\n')[0]!)).toEqual([['a', 'b']])
    expect(cellTexts(blocks('a | b\n--|--\n1 | 2\n')[0]!)).toEqual([['a', 'b'], ['1', '2']])
  })

  it('runs to the next blank line: a following line without a pipe is a row, as GFM reads it', () => {
    const md = '| a | b |\n|---|---|\n| 1 | 2 |\nloose text\n\nAfter.\n'
    expect(types(md)).toEqual([N.specTable, N.paragraph])
    expect(cellTexts(blocks(md)[0]!)).toEqual([['a', 'b'], ['1', '2'], ['loose text', '']])
    expect(gfmTable(md)!.rows).toEqual([['1', '2'], ['loose text', '']])
  })

  it('a table right after a paragraph line ends the paragraph', () => {
    expect(types('Intro line\n| a | b |\n|---|---|\n| 1 | 2 |\n')).toEqual([N.paragraph, N.specTable])
  })

  it('pads a short body row with empty cells and drops the cells past the header, as GFM does', () => {
    const md = '| a | b | c |\n|---|---|---|\n| 1 |\n| 1 | 2 | 3 | 4 | 5 |\n'
    expect(cellTexts(blocks(md)[0]!)).toEqual([
      ['a', 'b', 'c'],
      ['1', '', ''],
      ['1', '2', '3'],
    ])
    expect(gfmTable(md)!.rows).toEqual([
      ['1', '', ''],
      ['1', '2', '3'],
    ])
  })

  it('reads CRLF tables, and writes them back byte for byte', () => {
    const md = 'Intro\r\n\r\n| a | b |\r\n|---|---|\r\n| x | y |\r\n'
    expect(types(md)).toEqual([N.paragraph, N.specTable])
    expect(roundTrip(md, KIND)).toBe(md)
  })
})

describe('what stays a raw block, as before', () => {
  const raw: [string, string][] = [
    ['a header and a delimiter row of different widths', '| a | b |\n|---|\n| 1 | 2 |\n'],
    ['a table in a list item', '- item\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |\n'],
    ['a table in a quote', '> | a | b |\n> |---|---|\n> | 1 | 2 |\n'],
    ['a body line that starts a heading', '| a | b |\n|---|---|\n# heading\n'],
    ['a body line that starts a fence', '| a | b |\n|---|---|\n```\ncode\n```\n'],
    ['a body line that is a list item', '| a | b |\n|---|---|\n- item\n'],
    ['a body line that is a quote', '| a | b |\n|---|---|\n> quoted\n'],
    ['a body line that is HTML', '| a | b |\n|---|---|\n<div>x</div>\n'],
    ['a body line that is a thematic break', '| a | b |\n|---|---|\n***\n'],
  ]
  for (const [name, md] of raw) {
    it(`${name}: kept as written`, () => {
      expect(JSON.stringify(parseSpecMarkdown(md, KIND).doc)).not.toContain(N.specTable)
      expect(roundTrip(md, KIND)).toBe(md)
      expect(canonical(md)).toBe(md)
    })
  }

  it('an indented table (4 spaces) is code, not a table', () => {
    const md = '    | a | b |\n    |---|---|\n'
    expect(JSON.stringify(parseSpecMarkdown(md, KIND).doc)).not.toContain(N.specTable)
    expect(roundTrip(md, KIND)).toBe(md)
  })
})

describe('writing a table', () => {
  const irregular = [
    '|a|b|\n|-|-|\n|1|2|\n',
    'Field | Type\n:-- | --:\nid | uuid\nname\nx | y | z\n',
    '|  Wide   |  Space  |\n|:-------:|--------:|\n|   a     |    b    |\n',
    '| a | b |\n|---|---|\n| 1 | 2\n| `x\\|y` | \\| |\n',
    '| emoji 🌍 | 名前 |\n|---|---|\n| ✅ | 値 |\n',
  ]

  it('an unedited irregular table is written back byte for byte', () => {
    for (const table of irregular) {
      const md = `# Design\n\nBefore.\n\n${table}\nAfter.\n`
      expect({ table, out: roundTrip(md, KIND) }).toEqual({ table, out: md })
      // through the editor's document (a ProseMirror node) and the shared document too
      const node = specSchema(KIND).nodeFromJSON(parseSpecMarkdown(md, KIND).doc)
      node.check()
      expect(serializeSpecDoc(node)).toBe(md)
      expect(A.toMarkdown(A.fromMarkdown(md, KIND), KIND)).toBe(md)
    }
  })

  it('an edited table is normalised GFM: one space of padding, the alignment row, every row as wide as the header', () => {
    expect(canonical('Field | Type\n:-- | --:\nid | uuid\nname\n')).toBe('| Field | Type |\n| :--- | ---: |\n| id | uuid |\n| name |  |\n')
    expect(canonical('|a|b|c|d|\n|-|:-|-:|:-:|\n')).toBe('| a | b | c | d |\n| --- | :--- | ---: | :---: |\n')
  })

  it('writes a pipe in a cell as `\\|`, inline marks as Markdown, and reads it all back as the same cells (valid GFM)', () => {
    const md = '| a \\| b | **bold** _it_ | `c \\| d` | [l](https://x.test) | ==h== ~~s~~ |\n|---|:-:|---|---|---|\n| x | y | z | w | v |\n'
    const out = canonical(md)
    expect(out).toBe(md.replace('|---|:-:|---|---|---|', '| --- | :---: | --- | --- | --- |'))
    expect(structureOf(out)).toEqual(structureOf(md))
    expect(gfmTable(out)).toEqual({ header: ['a | b', '**bold** _it_', '`c | d`', '[l](https://x.test)', '==h== ~~s~~'], rows: [['x', 'y', 'z', 'w', 'v']], align: [null, 'center', null, null, null] })
  })

  it('a cell never breaks its row: a line ending in its text is a space, a backslash stays one', () => {
    const doc = parseSpecMarkdown('| a | b |\n|---|---|\n| x | y |\n', KIND).doc
    const cell = doc.content![0]!.content![1]!.content![0]!
    cell.content = [{ type: N.text, text: '  lead and\nnew line \\ back\\|slash  ' }]
    const out = serializeSpecDoc(stripSources(doc))
    expect(out.split('\n')).toEqual(['| a | b |', '| --- | --- |', expect.stringMatching(/^\| lead and new line .* \| y \|$/), ''])
    expect(cellTexts(blocks(out)[0]!)[1]).toEqual(['lead and new line \\ back\\|slash', 'y'])
  })

  it('a row wider than the header is written with the widest row, so no cell is lost', () => {
    const doc = parseSpecMarkdown('| a | b |\n|---|---|\n| x | y |\n', KIND).doc
    const row = doc.content![0]!.content![1]!
    row.content!.push({ type: N.specTableCell, attrs: { align: null }, content: [{ type: N.text, text: 'extra' }] })
    const out = serializeSpecDoc(stripSources(doc))
    expect(out).toBe('| a | b |  |\n| --- | --- | --- |\n| x | y | extra |\n')
    expect(gfmTable(out)!.rows).toEqual([['x', 'y', 'extra']])
  })

  it('column widths dragged in the editor are not written and do not count as an edit', () => {
    const md = '|a|b|\n|-|-|\n|1|2|\n'
    const doc = parseSpecMarkdown(md, KIND).doc
    for (const row of doc.content![0]!.content!) for (const cell of row.content!) cell.attrs = { ...cell.attrs, colwidth: [180] }
    expect(serializeSpecDoc(doc)).toBe(md)
  })
})

/** The table's cells' text and types after the codec reads it, for "the same table". */
function structureOf(markdown: string): unknown {
  const strip = (node: JSONContent): JSONContent => {
    const attrs = node.attrs ? Object.fromEntries(Object.entries(node.attrs).filter(([key]) => !(SOURCE_ATTRS as readonly string[]).includes(key))) : undefined
    return { ...node, ...(attrs ? { attrs } : {}), ...(node.content ? { content: node.content.map(strip) } : {}) }
  }
  return blocks(markdown).map(strip)
}

// ─────────────────────────────────────────────────────────────────────────────
// Editing

/** An editor state of `markdown` with the table editing plugins (a headless TipTap editor mounts none). */
function stateOf(markdown: string, kind: SpecDocumentKind = KIND): EditorState {
  const editor = new Editor({ extensions: [...specEditorExtensions(kind), ...specTableEditing()], content: { type: N.doc, content: [{ type: N.paragraph }] } })
  const plugins: Plugin[] = editor.extensionManager.plugins
  editor.destroy()
  return EditorState.create({ schema: specSchema(kind), doc: specSchema(kind).nodeFromJSON(parseSpecMarkdown(markdown, kind).doc), plugins })
}

/** The position before the cell at `row`, `col` of the first table. */
function cellStart(doc: ProseMirrorNode, row: number, col: number): number {
  const end = cellEnd(doc, row, col)
  return end - 1 - doc.resolve(end).parent.content.size
}

/** The position at the end of the text of the cell at `row`, `col` of the `index`th table. */
function cellEnd(doc: ProseMirrorNode, row: number, col: number, index = 0): number {
  let found = -1
  let seen = 0
  doc.forEach((node, offset) => {
    if (node.type.name !== N.specTable) return
    if (seen++ !== index) return
    let pos = offset + 1
    for (let r = 0; r < row; r++) pos += node.child(r).nodeSize
    pos += 1
    for (let c = 0; c < col; c++) pos += node.child(row).child(c).nodeSize
    found = pos + 1 + node.child(row).child(col).content.size
  })
  if (found < 0) throw new Error('no such cell')
  return found
}

function at(state: EditorState, pos: number): EditorState {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

/** Runs a command; returns the new state and whether it applied. */
function run(state: EditorState, command: Command): { state: EditorState; applied: boolean } {
  let next = state
  const applied = command(state, (tr) => {
    next = state.apply(tr)
  })
  return { state: next, applied }
}

const markdownOf = (state: EditorState) => serializeSpecDoc(state.doc)
const tableOf = (state: EditorState, index = 0): ProseMirrorNode => {
  const tables: ProseMirrorNode[] = []
  state.doc.forEach((node) => {
    if (node.type.name === N.specTable) tables.push(node)
  })
  return tables[index]!
}

/** The cell the caret is in, as [row, col] of its table. */
function caretCell(state: EditorState): [number, number] {
  const $head = state.selection.$head
  for (let d = $head.depth; d > 0; d--) if ([N.specTableHeader, N.specTableCell].includes($head.node(d).type.name as never)) return [$head.index(d - 2), $head.index(d - 1)]
  throw new Error('not in a cell')
}

const MEASURES = '# Measures of success\n\n| Measure | Today | Target |\n| --- | --- | ---: |\n| Sign-ups | 10 | 50 |\n\nAfter.\n'

describe('the table commands', () => {
  it('Measures: adding a row and saving gives valid GFM with the new row, and only the table changes', () => {
    let state = at(stateOf(MEASURES), cellEnd(stateOf(MEASURES).doc, 1, 2))
    ;({ state } = run(state, TABLE_COMMANDS.addRowAfter))
    state = state.apply(state.tr.insertText('Churn', cellEnd(state.doc, 2, 0)))
    const out = markdownOf(state)
    expect(out).toBe('# Measures of success\n\n| Measure | Today | Target |\n| --- | --- | ---: |\n| Sign-ups | 10 | 50 |\n| Churn |  |  |\n\nAfter.\n')
    expect(gfmTable(out)).toEqual({ header: ['Measure', 'Today', 'Target'], rows: [['Sign-ups', '10', '50'], ['Churn', '', '']], align: [null, null, 'right'] })
    // the new row's cells take their column's alignment, as the Markdown does
    expect(cellAligns(tableOf(state).toJSON())[2]).toEqual([null, null, 'right'])
  })

  it('a row or a column added takes the caret: into the caret\'s column of the new row, or its row of the new column', () => {
    const base = at(stateOf(MEASURES), cellEnd(stateOf(MEASURES).doc, 1, 1))
    expect(caretCell(run(base, TABLE_COMMANDS.addRowAfter).state)).toEqual([2, 1])
    expect(caretCell(run(base, TABLE_COMMANDS.addRowBefore).state)).toEqual([1, 1])
    expect(caretCell(run(base, TABLE_COMMANDS.addColumnAfter).state)).toEqual([1, 2])
    expect(caretCell(run(base, TABLE_COMMANDS.addColumnBefore).state)).toEqual([1, 1])
    const added = run(base, TABLE_COMMANDS.addColumnBefore).state
    expect(cellTexts(tableOf(added))[1]).toEqual(['Sign-ups', '', '10', '50'])
    const typed = added.apply(added.tr.insertText('new'))
    expect(cellTexts(tableOf(typed))[1]).toEqual(['Sign-ups', 'new', '10', '50'])
  })

  it('adds and removes columns, and refuses to remove the last column or the last row', () => {
    let state = at(stateOf(MEASURES), cellEnd(stateOf(MEASURES).doc, 0, 0))
    ;({ state } = run(state, TABLE_COMMANDS.addColumnBefore))
    // the caret went into the new column: the next one goes after it
    ;({ state } = run(state, TABLE_COMMANDS.addColumnAfter))
    expect(cellTexts(tableOf(state))[0]).toEqual(['', '', 'Measure', 'Today', 'Target'])
    expect(cellTypes(tableOf(state).toJSON())[0]).toEqual(Array(5).fill(N.specTableHeader))
    for (let i = 0; i < 4; i++) ({ state } = run(at(state, cellEnd(state.doc, 1, 0)), TABLE_COMMANDS.deleteColumn))
    expect(cellTexts(tableOf(state))).toEqual([['Target'], ['50']])
    expect(run(at(state, cellEnd(state.doc, 0, 0)), TABLE_COMMANDS.deleteColumn).applied).toBe(false)
    // asked without dispatch (what the menu shows), the same: no item that does nothing
    expect(TABLE_COMMANDS.deleteColumn(at(state, cellEnd(state.doc, 0, 0)))).toBe(false)
    expect(TABLE_COMMANDS.deleteRow(at(state, cellEnd(state.doc, 0, 0)))).toBe(true)
    ;({ state } = run(at(state, cellEnd(state.doc, 1, 0)), TABLE_COMMANDS.deleteRow))
    expect(markdownOf(state)).toContain('| Target |\n| ---: |\n\nAfter.\n')
    expect(run(at(state, cellEnd(state.doc, 0, 0)), TABLE_COMMANDS.deleteRow).applied).toBe(false)
    expect(TABLE_COMMANDS.deleteRow(at(state, cellEnd(state.doc, 0, 0)))).toBe(false)
    expect(TABLE_COMMANDS.deleteTable(at(state, cellEnd(state.doc, 0, 0)))).toBe(true)
  })

  it('removing the header row makes the next row the header, with the columns keeping their alignment', () => {
    let state = at(stateOf(MEASURES), cellEnd(stateOf(MEASURES).doc, 0, 1))
    ;({ state } = run(state, TABLE_COMMANDS.deleteRow))
    expect(cellTypes(tableOf(state).toJSON())).toEqual([Array(3).fill(N.specTableHeader)])
    expect(markdownOf(state)).toContain('| Sign-ups | 10 | 50 |\n| --- | --- | ---: |\n\nAfter.')
  })

  it('a row added above the header row becomes the header row, and the old header a body row, aligned as before', () => {
    let state = at(stateOf(MEASURES), cellEnd(stateOf(MEASURES).doc, 0, 1))
    ;({ state } = run(state, TABLE_COMMANDS.addRowBefore))
    const table = tableOf(state).toJSON()
    expect(cellTypes(table)).toEqual([Array(3).fill(N.specTableHeader), Array(3).fill(N.specTableCell), Array(3).fill(N.specTableCell)])
    expect(cellAligns(table)).toEqual(Array(3).fill([null, null, 'right']))
    expect(markdownOf(state)).toContain('|  |  |  |\n| --- | --- | ---: |\n| Measure | Today | Target |\n| Sign-ups | 10 | 50 |\n')
  })

  it('sets a column alignment on every cell of the column, and takes it off when it is set already', () => {
    let state = at(stateOf(MEASURES), cellEnd(stateOf(MEASURES).doc, 1, 1))
    ;({ state } = run(state, TABLE_COMMANDS.alignCenter))
    expect(columnAlignAt(state)).toBe('center')
    expect(markdownOf(state)).toContain('| --- | :---: | ---: |')
    ;({ state } = run(state, TABLE_COMMANDS.alignCenter))
    expect(columnAlignAt(state)).toBeNull()
    expect(markdownOf(state)).toContain('| --- | --- | ---: |')
    // a cell selection over two columns sets both
    const table = tableOf(state)
    let tablePos = 0
    state.doc.forEach((node, offset) => {
      if (node === table) tablePos = offset
    })
    const first = tablePos + 2
    const second = first + table.child(0).child(0).nodeSize
    state = state.apply(state.tr.setSelection(CellSelection.create(state.doc, first, second)))
    ;({ state } = run(state, TABLE_COMMANDS.alignRight))
    expect(markdownOf(state)).toContain('| ---: | ---: | ---: |')
  })

  it('deletes the table; a document that held only the table keeps an empty paragraph', () => {
    let state = at(stateOf(MEASURES), cellEnd(stateOf(MEASURES).doc, 1, 0))
    ;({ state } = run(state, TABLE_COMMANDS.deleteTable))
    expect(markdownOf(state)).toBe('# Measures of success\n\nAfter.\n')
    let only = at(stateOf('| a |\n|---|\n'), 3)
    ;({ state: only } = run(only, TABLE_COMMANDS.deleteTable))
    expect(only.doc.childCount).toBe(1)
    expect(only.doc.firstChild!.type.name).toBe(N.paragraph)
  })

  it('every command refuses outside a table', () => {
    const state = at(stateOf(MEASURES), 3)
    for (const [id, command] of Object.entries(TABLE_COMMANDS)) expect({ id, applied: command(state) }).toEqual({ id, applied: false })
    expect(columnAlignAt(state)).toBeNull()
  })

  it('inserts a table of a header row and two rows in place of an empty paragraph, the caret in its first cell', () => {
    let state = stateOf('# Doc\n\nText.\n')
    state = state.apply(state.tr.insert(state.doc.content.size, state.schema.nodes[N.paragraph]!.create()))
    state = at(state, state.doc.content.size - 1)
    ;({ state } = run(state, insertTable()))
    expect(state.doc.lastChild!.type.name).toBe(N.specTable)
    expect(caretCell(state)).toEqual([0, 0])
    state = state.apply(state.tr.insertText('Name'))
    expect(markdownOf(state)).toBe('# Doc\n\nText.\n\n| Name |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n')
    expect(gfmTable(markdownOf(state))!.header).toEqual(['Name', '', ''])
  })

  it('inserts a table after the block the caret is in: a heading, a list item (at the top level), a table', () => {
    for (const [md, pos] of [
      ['# Doc\n\nAfter.\n', 3],
      ['- one\n- two\n\nAfter.\n', 4],
    ] as const) {
      let state = at(stateOf(md), pos)
      ;({ state } = run(state, insertTable(2, 1)))
      expect(state.doc.child(1).type.name).toBe(N.specTable)
      expect(caretCell(state)).toEqual([0, 0])
      state.doc.check()
    }
    let state = at(stateOf(MEASURES), cellEnd(stateOf(MEASURES).doc, 1, 1))
    ;({ state } = run(state, insertTable(2, 1)))
    expect(state.doc.child(2).type.name).toBe(N.specTable)
    state.doc.check()
  })
})

describe('the table keys', () => {
  const TABLE = '| a | b |\n|---|---|\n| 1 | 2 |\n\nAfter.\n'

  it('Tab goes to the next cell, Shift+Tab back; Shift+Tab in the first cell stays', () => {
    let state = at(stateOf(TABLE), cellEnd(stateOf(TABLE).doc, 0, 0))
    ;({ state } = run(state, tabInTable(1)))
    expect(caretCell(state)).toEqual([0, 1])
    ;({ state } = run(state, tabInTable(1)))
    expect(caretCell(state)).toEqual([1, 0])
    ;({ state } = run(state, tabInTable(-1)))
    ;({ state } = run(state, tabInTable(-1)))
    expect(caretCell(state)).toEqual([0, 0])
    const stay = run(state, tabInTable(-1))
    expect(stay.applied).toBe(true)
    expect(stay.state.doc.eq(state.doc)).toBe(true)
  })

  it('Tab in the last cell adds a row and goes to its first cell', () => {
    let state = at(stateOf(TABLE), cellEnd(stateOf(TABLE).doc, 1, 1))
    ;({ state } = run(state, tabInTable(1)))
    expect(caretCell(state)).toEqual([2, 0])
    expect(markdownOf(state)).toBe('| a | b |\n| --- | --- |\n| 1 | 2 |\n|  |  |\n\nAfter.\n')
  })

  it('Enter goes to the cell below, and in the last row adds a row: it never splits a cell', () => {
    let state = at(stateOf(TABLE), cellEnd(stateOf(TABLE).doc, 0, 1))
    ;({ state } = run(state, enterInTable))
    expect(caretCell(state)).toEqual([1, 1])
    ;({ state } = run(state, enterInTable))
    expect(caretCell(state)).toEqual([2, 1])
    expect(cellTexts(tableOf(state))).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['', ''],
    ])
    // in the middle of a cell's text too
    state = at(state, cellEnd(state.doc, 0, 0) - 1)
    ;({ state } = run(state, enterInTable))
    expect(cellTexts(tableOf(state))[0]).toEqual(['a', 'b'])
  })

  it('the arrow keys leave a table that ends or starts the document: the caret goes after or before it (a gap cursor)', () => {
    const only = stateOf('| a | b |\n|---|---|\n| 1 | 2 |\n')
    const atEnd = () => true
    const down = run(at(only, cellEnd(only.doc, 1, 0)), leaveTable('down', atEnd))
    expect(down.applied).toBe(true)
    expect(down.state.selection).toBeInstanceOf(GapCursor)
    expect(down.state.selection.head).toBe(only.doc.content.size)
    // typing there makes a paragraph after the table (the gap cursor's own input)
    const typed = down.state.apply(down.state.tr.replaceSelectionWith(only.schema.nodes[N.paragraph]!.create(null, only.schema.text('After.'))))
    expect(serializeSpecDoc(typed.doc)).toBe('| a | b |\n|---|---|\n| 1 | 2 |\n\nAfter.\n')
    expect(run(at(only, cellEnd(only.doc, 1, 1)), leaveTable('right', atEnd)).state.selection.head).toBe(only.doc.content.size)
    expect(run(at(only, cellEnd(only.doc, 1, 0)), leaveTable('right', atEnd)).applied).toBe(false)
    const up = run(at(only, cellEnd(only.doc, 0, 1)), leaveTable('up', atEnd))
    expect(up.state.selection).toBeInstanceOf(GapCursor)
    expect(up.state.selection.head).toBe(0)
    expect(run(at(only, cellEnd(only.doc, 0, 0) - 1), leaveTable('left', atEnd)).state.selection.head).toBe(0)
    // not from a row inside, not when a block follows, not when the caret is not on the cell's last line
    expect(run(at(only, cellEnd(only.doc, 0, 0)), leaveTable('down', atEnd)).applied).toBe(false)
    const followed = stateOf('| a |\n|---|\n| 1 |\n\nAfter.\n')
    expect(run(at(followed, cellEnd(followed.doc, 1, 0)), leaveTable('down', atEnd)).applied).toBe(false)
    expect(run(at(only, cellEnd(only.doc, 1, 0)), leaveTable('down', () => false)).applied).toBe(false)
  })

  it('Tab, Shift+Tab and Enter outside a table are left to the other keys', () => {
    const state = at(stateOf(TABLE), stateOf(TABLE).doc.content.size - 2)
    expect(tabInTable(1)(state)).toBe(false)
    expect(tabInTable(-1)(state)).toBe(false)
    expect(enterInTable(state)).toBe(false)
    expect(lineBreakInCell(state)).toBe(false)
    expect(deleteAtCellEdge(-1)(state)).toBe(false)
  })

  it('Shift+Enter in a cell adds nothing; Backspace at its start and Delete at its end stay in it', () => {
    const state = stateOf(TABLE)
    const start = cellEnd(state.doc, 1, 1) - 1
    expect(lineBreakInCell(at(state, start))).toBe(true)
    expect(deleteAtCellEdge(-1)(at(state, start))).toBe(true)
    expect(deleteAtCellEdge(-1)(at(state, start + 1))).toBe(false)
    expect(deleteAtCellEdge(1)(at(state, start + 1))).toBe(true)
    expect(deleteAtCellEdge(1)(at(state, start))).toBe(false)
  })

  it('Backspace with every cell selected deletes the table; with some selected it is prosemirror-tables\' (cells emptied)', () => {
    let state = stateOf(TABLE)
    const table = tableOf(state)
    const first = 2
    const last = 1 + table.child(0).nodeSize + 1 + table.child(1).child(0).nodeSize
    state = state.apply(state.tr.setSelection(CellSelection.create(state.doc, first, last)))
    expect(state.selection instanceof CellSelection && state.selection.isRowSelection() && state.selection.isColSelection()).toBe(true)
    ;({ state } = run(state, deleteAtCellEdge(-1)))
    expect(markdownOf(state)).toBe('After.\n')
    const some = stateOf(TABLE)
    expect(deleteAtCellEdge(-1)(some.apply(some.tr.setSelection(CellSelection.create(some.doc, first, first))))).toBe(false)
  })
})

describe('the header rule (after each change of the person\'s)', () => {
  it('makes the first row header cells and the others body cells, each with its column\'s alignment', () => {
    const state = stateOf('| a | b |\n|:-:|---|\n| 1 | 2 |\n')
    const { schema } = state
    // a change that makes a header cell a body cell, and a body cell a header cell that is right-aligned
    const tr = state.tr
    tr.setNodeMarkup(cellStart(state.doc, 0, 0), schema.nodes[N.specTableCell], { align: 'center' })
    tr.setNodeMarkup(cellStart(state.doc, 1, 1), schema.nodes[N.specTableHeader], { align: 'right' })
    const table = tableOf(state.apply(tr)).toJSON()
    expect(cellTypes(table)).toEqual([
      [N.specTableHeader, N.specTableHeader],
      [N.specTableCell, N.specTableCell],
    ])
    expect(cellAligns(table)).toEqual([
      ['center', null],
      ['center', null],
    ])
  })

  it('leaves tables the change did not touch, and changes from the shared document', () => {
    const state = stateOf('| a |\n|---|\n| 1 |\n\n| b |\n|---|\n| 2 |\n')
    expect(normaliseTables(state, state.doc)).toBeNull()
  })
})

describe('a paste into a cell', () => {
  it('blocks become one line of their inline content, marks kept; inline content pastes as it is', () => {
    const schema = specSchema(KIND)
    const doc = schema.nodeFromJSON(parseSpecMarkdown('# Title\n\nOne **bold**\n\n- item\n\n```\ncode\n```\n', KIND).doc)
    const slice = inlineSliceOf(new Slice(doc.content, 0, 0), schema)
    expect(slice.content.textBetween(0, slice.content.size)).toBe('Title One bold item code')
    let bold = false
    slice.content.forEach((node) => {
      if (node.text === 'bold') bold = node.marks.some((mark) => mark.type.name === N.bold)
    })
    expect(bold).toBe(true)
    expect(slice.openStart).toBe(0)
    const inline = inlineSliceOf(new Slice(Fragment.from(schema.text('plain')), 0, 0), schema)
    expect(inline.content.textBetween(0, inline.content.size)).toBe('plain')
  })
})

describe('suggestions and comments in cells', () => {
  const MD = '# Design\n\n| Part | Owner |\n| --- | --- |\n| Timer | web |\n| Store | api |\n'

  it('a suggestion in a cell is like any other: pending, it is not in the Markdown; accepted, it is', () => {
    for (const decision of ['accept', 'reject'] as const) {
      const doc = A.fromMarkdown(MD, KIND)
      const pm = A.read(doc, KIND)
      const state = EditorState.create({ schema: specSchema(KIND), doc: pm })
      const ownerEnd = cellEnd(state.doc, 1, 1)
      A.edit(doc, KIND, (tr) => proposeSuggestion(tr, { id: 's-1', kind: 'replace', from: ownerEnd - 3, to: ownerEnd, text: 'web team' }), 'test')
      expect(A.toMarkdown(doc, KIND)).toBe(MD)
      const found = suggestionsIn(A.read(doc, KIND)).get('s-1')!
      expect(found.kind).toBe('replace')
      A.edit(doc, KIND, (tr) => expect(decideSuggestion(tr, 's-1', decision)).toBe(true), 'test')
      expect(A.toMarkdown(doc, KIND)).toBe(decision === 'accept' ? MD.replace('| Timer | web |', '| Timer | web team |') : MD)
    }
  })

  it('a comment on a cell\'s text anchors to it, and finds it again after other cells and rows change', () => {
    const doc = A.fromMarkdown(MD, KIND)
    const state = EditorState.create({ schema: specSchema(KIND), doc: A.read(doc, KIND) })
    const end = cellEnd(state.doc, 2, 0)
    const anchor = A.anchorAt(doc, KIND, end - 5, end)
    expect(anchor.quote.exact).toBe('Store')
    A.edit(
      doc,
      KIND,
      (tr) => {
        tr.insertText('Clock ', cellEnd(tr.doc, 1, 0) - 5)
        tr.insertText(' and more', cellEnd(tr.doc, 1, 1))
      },
      'test',
    )
    const range = A.resolveAnchor(doc, KIND, anchor)!
    expect(A.read(doc, KIND).textBetween(range.from, range.to)).toBe('Store')
    // a row added above it: still found
    A.edit(doc, KIND, (tr) => {
      const s = EditorState.create({ schema: specSchema(KIND), doc: tr.doc, selection: TextSelection.create(tr.doc, cellEnd(tr.doc, 1, 0)) })
      TABLE_COMMANDS.addRowBefore(s, (t) => {
        for (const step of t.steps) tr.step(step)
      })
    }, 'test')
    const again = A.resolveAnchor(doc, KIND, anchor)!
    expect(A.read(doc, KIND).textBetween(again.from, again.to)).toBe('Store')
  })
})

describe('two people editing the same table', () => {
  const MD = '# Design\n\n| Part | Owner |\n| --- | --- |\n| Timer | web |\n| Store | api |\n'

  it('editing different cells at once keeps both edits, in both documents and the Markdown', () => {
    const a = A.fromMarkdown(MD, KIND)
    const b = A.createDoc()
    A.applyUpdate(b, A.encodeState(a))
    const one = bindEditor(a, KIND)
    const two = bindEditor(b, KIND)
    try {
      // both type before either hears of the other
      one.editor.view.dispatch(one.editor.state.tr.insertText(' v2', cellEnd(one.editor.state.doc, 1, 0)))
      two.editor.view.dispatch(two.editor.state.tr.insertText(' + mobile', cellEnd(two.editor.state.doc, 1, 1)))
      const store = cellEnd(two.editor.state.doc, 2, 0)
      two.editor.view.dispatch(two.editor.state.tr.insertText('Cache', store - 5, store))
      syncDocs(a, b)
      const expected = '# Design\n\n| Part | Owner |\n| --- | --- |\n| Timer v2 | web + mobile |\n| Cache | api |\n'
      expect(A.toMarkdown(a, KIND)).toBe(expected)
      expect(A.toMarkdown(b, KIND)).toBe(expected)
      expect(serializeSpecDoc(one.editor.state.doc)).toBe(expected)
      expect(serializeSpecDoc(two.editor.state.doc)).toBe(expected)
      expect([...one.errors, ...two.errors]).toEqual([])
    } finally {
      one.destroy()
      two.destroy()
    }
  })

  it('a row added by one while the other types in a cell keeps both', () => {
    const a = A.fromMarkdown(MD, KIND)
    const b = A.createDoc()
    A.applyUpdate(b, A.encodeState(a))
    A.edit(a, KIND, (tr) => {
      const s = EditorState.create({ schema: specSchema(KIND), doc: tr.doc, selection: TextSelection.create(tr.doc, cellEnd(tr.doc, 2, 1)) })
      TABLE_COMMANDS.addRowAfter(s, (t) => {
        for (const step of t.steps) tr.step(step)
      })
    }, 'test')
    A.edit(b, KIND, (tr) => tr.insertText('!', cellEnd(tr.doc, 1, 1)), 'test')
    syncDocs(a, b)
    const expected = '# Design\n\n| Part | Owner |\n| --- | --- |\n| Timer | web! |\n| Store | api |\n|  |  |\n'
    expect(A.toMarkdown(a, KIND)).toBe(expected)
    expect(A.toMarkdown(b, KIND)).toBe(expected)
    expect(gfmTable(expected)!.rows).toEqual([['Timer', 'web!'], ['Store', 'api'], ['', '']])
  })

  /** Runs a table command in a server-side edit, the caret at `pos`. */
  const commandAt = (tr: Transaction, pos: number, command: Command) => {
    const s = EditorState.create({ schema: specSchema(KIND), doc: tr.doc, selection: TextSelection.create(tr.doc, pos) })
    expect(
      command(s, (t) => {
        for (const step of t.steps) tr.step(step)
      }),
    ).toBe(true)
  }

  it('a row one deletes while the other types in it is gone for both; the other rows keep their edits', () => {
    const a = A.fromMarkdown(MD, KIND)
    const b = A.createDoc()
    A.applyUpdate(b, A.encodeState(a))
    A.edit(a, KIND, (tr) => commandAt(tr, cellEnd(tr.doc, 1, 0), TABLE_COMMANDS.deleteRow), 'test')
    // the later cell first, so the earlier position still holds
    A.edit(b, KIND, (tr) => tr.insertText('!', cellEnd(tr.doc, 2, 1)).insertText(' v2', cellEnd(tr.doc, 1, 0)), 'test')
    syncDocs(a, b)
    const expected = '# Design\n\n| Part | Owner |\n| --- | --- |\n| Store | api! |\n'
    expect(A.toMarkdown(a, KIND)).toBe(expected)
    expect(A.toMarkdown(b, KIND)).toBe(expected)
    const one = bindEditor(a, KIND)
    try {
      expect(serializeSpecDoc(one.editor.state.doc)).toBe(expected)
      expect(one.errors).toEqual([])
    } finally {
      one.destroy()
    }
  })

  it('a column one deletes while the other adds a row: both agree, no text is lost, and the Markdown is a GFM table', () => {
    const a = A.fromMarkdown(MD, KIND)
    const b = A.createDoc()
    A.applyUpdate(b, A.encodeState(a))
    A.edit(a, KIND, (tr) => commandAt(tr, cellEnd(tr.doc, 1, 1), TABLE_COMMANDS.deleteColumn), 'test')
    A.edit(b, KIND, (tr) => {
      commandAt(tr, cellEnd(tr.doc, 2, 0), TABLE_COMMANDS.addRowAfter)
      tr.insertText('Cache', cellEnd(tr.doc, 3, 0))
    }, 'test')
    syncDocs(a, b)
    const markdown = A.toMarkdown(a, KIND)
    expect(A.toMarkdown(b, KIND)).toBe(markdown)
    // the new row was made with two cells before its author heard of the deletion: the table is as wide as that row,
    // the deleted column's text stays deleted and the new row's text is kept
    const table = gfmTable(markdown)!
    expect(table.rows.map((row) => row[0])).toEqual(['Timer', 'Store', 'Cache'])
    expect(markdown).not.toContain('Owner')
    expect(markdown).not.toContain('web')
    for (const row of [table.header, ...table.rows]) expect(row).toHaveLength(table.header.length)
    const one = bindEditor(a, KIND)
    try {
      expect(serializeSpecDoc(one.editor.state.doc)).toBe(markdown)
      expect(one.errors).toEqual([])
    } finally {
      one.destroy()
    }
  })

  it('an update that puts a paragraph in a row, or a table in a cell, is refused by the update check', () => {
    const room = A.fromMarkdown(MD, KIND)
    for (const child of [N.paragraph, N.specTable]) {
      const peer = A.createDoc()
      A.applyUpdate(peer, A.encodeState(room))
      const table = peer.getXmlFragment(SPEC_COLLAB_FIELD).toArray().find((node) => node instanceof Y.XmlElement && node.nodeName === N.specTable) as Y.XmlElement
      const row = table.get(1) as Y.XmlElement
      const target = child === N.paragraph ? row : (row.get(0) as Y.XmlElement)
      const updates: Uint8Array[] = []
      peer.on('update', (update: Uint8Array) => updates.push(update))
      target.insert(0, [new Y.XmlElement(child)])
      expect(updates).toHaveLength(1)
      expect(A.validateUpdate(updates[0]!, KIND, room).ok).toBe(false)
    }
    // a cell's text and its width are fine
    const peer = A.createDoc()
    A.applyUpdate(peer, A.encodeState(room))
    const table = peer.getXmlFragment(SPEC_COLLAB_FIELD).toArray().find((node) => node instanceof Y.XmlElement && node.nodeName === N.specTable) as Y.XmlElement
    const cell = (table.get(1) as Y.XmlElement).get(0) as Y.XmlElement
    const updates: Uint8Array[] = []
    peer.on('update', (update: Uint8Array) => updates.push(update))
    cell.setAttribute('colwidth', [120] as never)
    ;(cell.get(0) as Y.XmlText).insert(0, 'x')
    for (const update of updates) expect(A.validateUpdate(update, KIND, room)).toEqual({ ok: true })
  })
})
