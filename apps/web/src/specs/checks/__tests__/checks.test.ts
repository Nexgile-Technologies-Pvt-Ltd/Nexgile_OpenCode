/**
 * The checks in the browser (SPC-08 step 5): findings placed on their blocks, the underlines (a ProseMirror plugin on
 * an `EditorState`, mapped through later edits), the worker client (a run that throws, a worker that cannot start, a
 * run longer than 5 s, the newest run wins, the restart at most once a minute), the runner on a stand-in editor
 * (AC7 within 1 s; AC15: a failing worker takes the underlines away, shows "Checks unavailable" and reports ids and
 * the error's name; Retry shows the findings again) and the Checks tab's view. No DOM test library: the plugin runs on
 * `EditorState` and the views render with `react-dom/server`.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { EditorState, TextSelection, type Plugin, type PluginKey, type Transaction } from '@tiptap/pm/state'
import { N, parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { serializeSpecDocWithLines } from '@nexgile/spec-editor/codec'
import { proposeSuggestion } from '@nexgile/spec-editor/suggestions'
import { runSpecChecks, type SpecChecksResult } from '@nexgile/spec-model/checks'
import { SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { en, render, textOf } from '../../__tests__/fixtures'
import { CHECK_WINDOW_MARGIN, checkDecorationsKey, checkDecorationsPlugin, checkRange, clearCheckMarks, findingsAt, saidOnce, setCheckMarks, visibleRange, windowFor, type CheckMark } from '../CheckDecorations'
import { ChecksPanel, checksGroups } from '../ChecksPanel'
import { comparable, lineContent, placeFindings, placeLines } from '../placement'
import { isWritten, startSpecChecks } from '../runner'
import { checksStore, EMPTY_CHECKS_VIEW } from '../store'
import { forgetStandards } from '../id-style'
import { documentScopeFor, resetDocumentScope } from '../../scope/document-scope'
import { requirement } from '../../scope/__tests__/fixtures'
import { resetSourcesStores, sourcesStoreFor } from '../../sources/store'
import { forgetProjectTerms } from '../../terms/project-terms'
import { specTerm } from '../../terms/__tests__/fixtures'
import { resetProjectVariants } from '../../variants/project-variants'
import { ChecksFailed, createChecksClient, type ChecksReply, type ChecksRequest, type ChecksWorkerLike } from '../worker-client'

const schema = specSchema('requirements')
const stateOf = (markdown: string, plugins: Plugin[] = []) => EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc), plugins })

const DOC = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'Sign **in** quickly.',
  '',
  '### Requirement 1: Sign in',
  '',
  '**User Story:** As a user, I want to sign in, so that I see my work.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. the system should respond fast',
  '2. WHEN the user signs in THEN THE system SHALL show the dashboard within 2 seconds',
  '3. the system should respond fast',
  '4. IF <unwanted condition> THEN THE <system> SHALL <response>',
  '',
].join('\n')

/** The text of the document between two positions. */
const textAt = (doc: ProseMirrorNode, from: number | null, to: number | null) => (from === null || to === null ? null : doc.textBetween(from, to))

function checked(markdown: string) {
  const state = stateOf(markdown)
  const serialized = serializeSpecDocWithLines(state.doc)
  const result = runSpecChecks([{ kind: 'requirements', markdown: serialized.markdown }])
  return { state, serialized, result, placed: placeFindings(result.findings, { doc: state.doc, ...serialized }) }
}

describe('placing findings', () => {
  test('the serializer gives each top-level block its line', () => {
    const { serialized, state } = checked(DOC)
    expect(serialized.markdown).toBe(DOC)
    const lines: Array<[string, number]> = []
    state.doc.forEach((node, _o, i) => lines.push([node.textContent.slice(0, 12), serialized.blockLines[i]!]))
    expect(lines).toEqual([
      ['Requirements', 0],
      ['Introduction', 2],
      ['Sign in quic', 4],
      ['Requirement ', 6],
      ['User Story: ', 8],
      ['Acceptance C', 10],
      ['the system s', 12],
    ])
  })

  test('AC7: the vague word and the not-EARS findings land on the criterion they are about, the same text twice included', () => {
    const { placed, state } = checked(DOC)
    const on = (code: string, line: number) => placed.filter((f) => f.code === code && f.line === line).map((f) => textAt(state.doc, f.from, f.to))
    expect(on('EARS_FORM', 13)).toEqual(['the system should respond fast'])
    expect(on('EARS_FORM', 15)).toEqual(['the system should respond fast'])
    // the two items alike: the second finding is on the second item, not the first again
    const [first, second] = placed.filter((f) => f.code === 'EARS_FORM')
    expect(first!.from).not.toBe(second!.from)
    expect(placed.some((f) => f.line === 13 && /vague|fast/i.test(f.message))).toBe(true)
  })

  test('a placeholder is underlined on its own text, not the whole line', () => {
    const { placed, state } = checked(DOC)
    expect(placed.filter((f) => f.code === 'SPEC_PLACEHOLDER').map((f) => textAt(state.doc, f.from, f.to))).toEqual(['<unwanted condition>', '<system>', '<response>'])
  })

  test('a line no block holds is listed without a place', () => {
    const { state, serialized } = checked(DOC)
    const [far, blank] = placeFindings(
      [
        { code: 'X', source: 'grammar', severity: 'info', file: 'requirements', line: 999, message: 'far' },
        { code: 'Y', source: 'grammar', severity: 'info', file: 'requirements', line: 2, message: 'blank line before the introduction' },
      ],
      { doc: state.doc, ...serialized },
    )
    expect([far!.from, far!.to]).toEqual([null, null])
    // a blank line after a block belongs to that block
    expect(textAt(state.doc, blank!.from, blank!.to)).toBe('Requirements Document')
  })

  test('marks, links and Windows line endings do not stop a line being found', () => {
    expect(lineContent('#### Acceptance Criteria')).toEqual({ text: 'Acceptance Criteria', offset: 5 })
    expect(lineContent('  - [x] 1.1 Task')).toEqual({ text: '1.1 Task', offset: 8 })
    expect(comparable('See **the [docs](https://x.test)** _now_')).toBe('see the docs now')
    const crlf = DOC.replace(/\n/g, '\r\n')
    const { placed, state } = checked(crlf)
    expect(placed.filter((f) => f.code === 'EARS_FORM').map((f) => textAt(state.doc, f.from, f.to))).toEqual(['the system should respond fast', 'the system should respond fast'])
  })

  test('a finding about a task, or about its line of requirements, is on the title of that task', () => {
    const tasks = ['# Implementation Plan', '', '- [ ] 1. Find the open files', '  - _Requirements: 1.1, 1.2_', '- [x] 2. Cancel', '  - a note', '  - _Requirements: 2.1, 9.9_', '- [ ] 3. Tidy up', '', 'After.', ''].join('\n')
    const doc = specSchema('tasks').nodeFromJSON(parseSpecMarkdown(tasks, 'tasks').doc)
    const about = (line: number) => ({ code: 'X', source: 'grammar' as const, severity: 'info' as const, file: 'tasks' as const, line, message: 'x' })
    const placed = placeFindings([3, 4, 5, 6, 7, 8, 10].map(about), { doc, ...serializeSpecDocWithLines(doc) })
    expect(placed.map((f) => textAt(doc, f.from, f.to))).toEqual(['Find the open files', 'Find the open files', 'Cancel', 'a note', 'Cancel', 'Tidy up', 'After.'])
  })

  test('each line of a list of 1,500 finds its own item, also among many alike, and the list is read once', () => {
    const items = Array.from({ length: 1_500 }, (_, i) => (i % 3 === 0 ? 'THE shop SHALL send a letter' : `THE **shop** SHALL send letter ${i} of [the box](https://x.test/${i})`))
    const doc = stateOf(['# Rules', '', ...items.map((text, i) => `${i + 1}. ${text}`), ''].join('\n')).doc
    let read = 0
    doc.child(1).descendants((node) => {
      const each = node.forEach.bind(node)
      if (node.isTextblock) node.forEach = (f) => (read++, each(f))
    })
    const lines = items.map((_, i) => i + 3)
    // not in their order, as findings by their weight are
    const asked = [...lines.filter((l) => l % 2 === 0).reverse(), ...lines.filter((l) => l % 2 === 1)]
    const { markdown, blockLines } = serializeSpecDocWithLines(doc)
    read = 0
    const placed = placeLines(asked, { doc, markdown, blockLines })
    expect(read).toBeLessThanOrEqual(items.length)
    const at: number[] = []
    doc.child(1).descendants((node, pos) => void (node.isTextblock && at.push(doc.child(0).nodeSize + 1 + pos + 1)))
    expect(placed.map((p) => at.indexOf(p!.from))).toEqual(asked.map((l) => l - 3))
  })

  describe('a line whose change waits for a decision', () => {
    const note = '   _Quality target: Answer time. Measured by: load test_'
    const NOTED = [
      '### Requirement 1: Quality targets',
      '',
      '#### Acceptance Criteria',
      '',
      '1. WHEN a run starts THEN THE shop SHALL finish within 5 hours',
      '',
      note,
      '2. WHEN the search is called THEN THE shop SHALL answer within 764 ms (today: 679 ms)',
      '',
      note,
      '3. WHEN 800 <things> arrive THEN THE shop SHALL answer <in time>',
      '',
      note,
      '',
    ].join('\n')
    /** `NOTED` with `text` waiting in place of `replaced`. */
    const waiting = (replaced: string, text: string) => {
      const { state } = checked(NOTED)
      let from = -1
      state.doc.descendants((node, pos) => {
        const at = node.isTextblock ? node.textContent.indexOf(replaced) : -1
        if (at !== -1) from = pos + 1 + at
      })
      const tr = state.tr
      proposeSuggestion(tr, { kind: 'replace', id: '00000000-0000-4000-8000-0000000000f1', from, to: from + replaced.length, text })
      return { doc: tr.doc, ...serializeSpecDocWithLines(tr.doc) }
    }
    const lineOf = (markdown: string, words: string) => markdown.split('\n').findIndex((l) => l.includes(words)) + 1

    test('keeps its marks, and no other line of the list gets them', () => {
      const input = waiting('764 ms', '780 ms, measured in December')
      expect(input.markdown).toContain('within 764 ms')
      expect(input.markdown).not.toContain('780')
      const placed = placeLines(['1. WHEN', '2. WHEN', '3. WHEN'].map((words) => lineOf(input.markdown, words)), input)
      expect(placed.map((p) => textAt(input.doc, p!.from, p!.to)?.slice(0, 20))).toEqual(['WHEN a run starts TH', 'WHEN the search is c', 'WHEN 800 <things> ar'])
    })

    test('a part of the line is found in what is written, not in what is only suggested', () => {
      const input = waiting('800', 'many <in time>')
      const line = lineOf(input.markdown, '3. WHEN')
      const column = input.markdown.split('\n')[line - 1]!.indexOf('<in time>') + 1
      const [found] = placeFindings([{ code: 'X', source: 'grammar', severity: 'info', file: 'requirements', line, column, length: 9, message: '' }], input)
      expect(textAt(input.doc, found!.from, found!.to)).toBe('<in time>')
      expect(textAt(input.doc, found!.from! - 7, found!.from)).toBe('answer ')
    })
  })

  test('new lines that are only suggested below a line: it ends before them, and after words that are suggested for the line itself', () => {
    const LAST = 'WHEN the user signs in THEN THE system SHALL show the dashboard within 2 seconds'
    const { state } = checked(DOC)
    let end = -1
    state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === LAST) end = pos + 1 + LAST.length
    })
    const endWith = (...suggested: string[]) => {
      const tr = state.tr
      let at = end
      for (const [i, text] of suggested.entries()) {
        proposeSuggestion(tr, { kind: 'insert', id: `00000000-0000-4000-8000-0000000000f${i}`, from: at, to: at, text })
        at += text.length
      }
      const serialized = serializeSpecDocWithLines(tr.doc)
      const line = serialized.markdown.split('\n').findIndex((one) => one.includes(LAST)) + 1
      const [placed] = placeLines([line], { doc: tr.doc, ...serialized })
      return textAt(tr.doc, placed!.from, placed!.to)
    }
    const [more, next] = [', also on a phone', '\nWHEN they sign out THEN THE system SHALL say so']
    expect(endWith()).toBe(LAST)
    expect(endWith(next)).toBe(LAST)
    expect(endWith(more)).toBe(LAST + more)
    expect(endWith(more, next)).toBe(LAST + more)
    expect(endWith(`${more}${next}`, next)).toBe(LAST + more)
  })

  test('Unicode and right-to-left text: the placeholder after them is found', () => {
    const md = DOC.replace('4. IF <unwanted condition>', '4. IF «مرحبا» 你好 <unwanted condition>')
    const { placed, state } = checked(md)
    expect(placed.filter((f) => f.code === 'SPEC_PLACEHOLDER').map((f) => textAt(state.doc, f.from, f.to))).toEqual(['<unwanted condition>', '<system>', '<response>'])
  })
})

describe('the underlines', () => {
  const marksOf = (state: EditorState) =>
    checkDecorationsKey
      .getState(state)!
      .decorations.find()
      .map((d) => [state.doc.textBetween(d.from, d.to), (d.spec as { severity: string }).severity])

  test('a result is drawn on its text, with its severity, words and code', () => {
    const { state: plain, placed } = checked(DOC)
    const state = EditorState.create({ schema, doc: plain.doc, plugins: [checkDecorationsPlugin()] })
    const marks: CheckMark[] = placed.filter((f) => f.code === 'SPEC_PLACEHOLDER').map((f, i) => ({ id: `p${i}`, from: f.from!, to: f.to!, severity: f.severity, code: f.code, text: f.message }))
    const after = state.apply(setCheckMarks(state.tr, marks, state.doc))
    expect(marksOf(after)).toEqual([
      ['<unwanted condition>', 'info'],
      ['<system>', 'info'],
      ['<response>', 'info'],
    ])
    const deco = checkDecorationsKey.getState(after)!.decorations.find()[0]!
    expect((deco as unknown as { type: { attrs: Record<string, string> } }).type.attrs).toMatchObject({ class: 'spec-check spec-check-info', 'data-check-code': 'SPEC_PLACEHOLDER', title: marks[0]!.text, 'aria-description': marks[0]!.text })
    // the caret inside one: its words, for the keyboard
    expect(findingsAt(after, marks[1]!.from + 1).map((f) => f.code)).toEqual(['SPEC_PLACEHOLDER'])
    expect(checkRange(after, 'p2')).toEqual({ from: marks[2]!.from, to: marks[2]!.to })
  })

  test('QAL-1: a press on a word of the template chooses all of it, a second press does not, and neither does one on another underline', () => {
    const { state: plain, placed } = checked(DOC)
    const plugin = checkDecorationsPlugin()
    const base = EditorState.create({ schema, doc: plain.doc, plugins: [plugin] })
    const marks: CheckMark[] = placed.filter((f) => f.from !== null && f.to !== null).map((f, i) => ({ id: `p${i}`, from: f.from!, to: f.to!, severity: f.severity, code: f.code, text: f.message }))
    const blank = marks.find((m) => m.code === 'SPEC_PLACEHOLDER')!
    const view = { state: base.apply(setCheckMarks(base.tr, marks, base.doc)), editable: true, dispatch: (tr: Transaction) => void (view.state = view.state.apply(tr)) }
    const press = (pos: number, over: Partial<MouseEvent> = {}) => plugin.props.handleClick!.call(plugin, view as unknown as EditorView, pos, { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...over } as MouseEvent)
    const chosen = () => view.state.doc.textBetween(view.state.selection.from, view.state.selection.to)

    expect(press(blank.from + 4, { shiftKey: true })).toBe(false)
    expect(press(blank.from + 4)).toBe(true)
    expect(chosen()).toBe('<unwanted condition>')
    expect(press(blank.from + 6)).toBe(false)
    const other = marks.find((m) => m.code !== 'SPEC_PLACEHOLDER' && !marks.some((one) => one.code === 'SPEC_PLACEHOLDER' && one.from <= m.from + 1 && one.to >= m.from + 1))!
    expect(press(other.from + 1)).toBe(false)
    // the underline is a moment behind: what no longer reads as a word of the template is somebody's own
    view.state = view.state.apply(view.state.tr.insertText('b>', blank.from + 4))
    view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)))
    expect(press(blank.from + 2)).toBe(false)
    // nobody types where they may only read
    view.state = base.apply(setCheckMarks(base.tr, marks, base.doc))
    view.editable = false
    expect(press(blank.from + 4)).toBe(false)
  })

  test('a vague word is said once under the text, though two checks find it, and all of them in one line', () => {
    const criterion = 'WHEN a customer opens a parcel THEN THE shop SHALL show its status Quickly, often, appropriately and in a user-friendly way'
    const { state: plain, placed } = checked(`# Requirements Document\n\n## Requirements\n\n### Requirement 1: Status\n\n#### Acceptance Criteria\n\n1. ${criterion}\n`)
    const on = placed.filter((f) => f.code === 'EARS005' || f.code === 'ANALYZE_AMBIGUITY')
    const marks: CheckMark[] = on.map((f, i) => ({ id: `${i}`, from: f.from!, to: f.to!, severity: f.severity, code: f.code, text: f.message }))
    const state = EditorState.create({ schema, doc: plain.doc, plugins: [checkDecorationsPlugin()] })
    const after = state.apply(setCheckMarks(state.tr, marks, state.doc))
    const here = findingsAt(after, on[0]!.from! + 1)
    for (const word of ['quickly', 'user-friendly', 'often', 'appropriate']) expect(here.filter((f) => f.text.toLowerCase().includes(word)).length, word).toBeGreaterThan(0)
    const read = saidOnce(here)
    expect(read.map((f) => f.text)).toEqual(['1.1: Vague terms: quickly, user-friendly, appropriately, often. Say what can be measured or checked instead.'])
    // what is no vague word, and a line of another form, stay as they are
    const other = { id: 'o', severity: 'warning' as const, code: 'ANALYZE_AMBIGUITY', text: 'Criterion 1.1 refers to "it/they/this" without saying what.' }
    expect(saidOnce([other, ...here]).map((f) => f.text)).toEqual([other.text, read[0]!.text])
    expect(saidOnce([other])).toEqual([other])
    const [deco] = checkDecorationsKey.getState(after)!.decorations.find()
    const { attrs } = (deco as unknown as { type: { attrs: Record<string, string> } }).type
    expect(attrs.title).toBe(read.map((f) => f.text).join('\n'))
    // the underline still names every check
    expect(attrs['data-check-id']!.split(' ')).toHaveLength(marks.length)
  })

  test('findings on the same text are one underline naming them all, most severe first; one inside another is its own', () => {
    const { state: plain, placed } = checked(DOC)
    const state = EditorState.create({ schema, doc: plain.doc, plugins: [checkDecorationsPlugin()] })
    const line = placed.find((f) => f.code === 'EARS_FORM')!
    const holder = placed.find((f) => f.code === 'SPEC_PLACEHOLDER')!
    // the whole of line 16 (the placeholder's), from its textblock
    const $holder = plain.doc.resolve(holder.from!)
    const whole = { from: $holder.start(), to: $holder.end() }
    const marks: CheckMark[] = [
      { id: 'v', from: line.from!, to: line.to!, severity: 'warning', code: 'EARS005', text: 'Vague term: fast.' },
      { id: 'f', from: line.from!, to: line.to!, severity: 'error', code: 'EARS_FORM', text: 'Not EARS.' },
      { id: 'p', from: holder.from!, to: holder.to!, severity: 'info', code: 'SPEC_PLACEHOLDER', text: 'Replace <unwanted condition>.' },
      { id: 'w', ...whole, severity: 'warning', code: 'ANALYZE_STRUCTURE', text: 'A line about the whole criterion.' },
    ]
    const after = state.apply(setCheckMarks(state.tr, marks, state.doc))
    const decos = checkDecorationsKey.getState(after)!.decorations.find()
    expect(decos).toHaveLength(3)
    // the placeholder inside the whole line's underline: its own element (`nodeName`), with its own code
    expect(whole.from <= holder.from! && holder.to! <= whole.to && whole.to - whole.from > holder.to! - holder.from!).toBe(true)
    expect(findingsAt(after, holder.from! + 1).map((f) => f.code)).toEqual(['ANALYZE_STRUCTURE', 'SPEC_PLACEHOLDER'])
    const attrs = decos.map((d) => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs)
    expect(attrs).toContainEqual({
      nodeName: 'span',
      class: 'spec-check spec-check-error',
      'data-check-code': 'EARS_FORM EARS005',
      'data-check-id': 'f v',
      title: 'Not EARS.\nVague term: fast.',
      'aria-description': 'Not EARS.\nVague term: fast.',
    })
    expect(findingsAt(after, line.from! + 1).map((f) => f.code)).toEqual(['EARS_FORM', 'EARS005'])
    expect(checkRange(after, 'v')).toEqual({ from: line.from!, to: line.to! })
    expect(checkRange(after, 'f')).toEqual({ from: line.from!, to: line.to! })
    expect(checkRange(after, 'p')).toEqual({ from: holder.from!, to: holder.to! })
  })

  test('only the underlines in the window on screen are drawn; the caret, Go to finding and every edit still see them all', () => {
    const { state: plain, placed } = checked(DOC)
    let state = EditorState.create({ schema, doc: plain.doc, plugins: [checkDecorationsPlugin()] })
    const marks: CheckMark[] = placed.filter((f) => f.from !== null).map((f, i) => ({ id: `m${i}`, from: f.from!, to: f.to!, severity: f.severity, code: f.code, text: f.message }))
    state = state.apply(setCheckMarks(state.tr, marks, state.doc))
    const drawn = (s: EditorState) => checkDecorationsKey.getState(s)!.shown.find().length
    const all = checkDecorationsKey.getState(state)!.decorations.find().length
    // no window yet (no view): every underline is drawn
    expect(drawn(state)).toBe(all)
    // a window over the introduction only: none of the criteria's underlines
    const intro = { from: 0, to: plain.doc.child(0).nodeSize + plain.doc.child(1).nodeSize + plain.doc.child(2).nodeSize }
    state = state.apply(state.tr.setMeta(checkDecorationsKey, { window: intro }))
    expect(drawn(state)).toBe(checkDecorationsKey.getState(state)!.decorations.find(intro.from, intro.to).length)
    expect(drawn(state)).toBeLessThan(all)
    const far = marks.find((m) => m.code === 'SPEC_PLACEHOLDER')!
    expect(findingsAt(state, far.from + 1).map((f) => f.code)).toContain('SPEC_PLACEHOLDER')
    expect(checkRange(state, far.id)).toEqual({ from: far.from, to: far.to })
    // typing before them moves every underline, drawn or not
    state = state.apply(state.tr.insertText('Hello ', 2))
    expect(checkRange(state, far.id)).toEqual({ from: far.from + 6, to: far.to + 6 })
    // the whole document in the window: all drawn again
    state = state.apply(state.tr.setMeta(checkDecorationsKey, { window: { from: 0, to: state.doc.content.size } }))
    expect(drawn(state)).toBe(all)
  })

  test('the window: what is on screen and a margin, kept while scrolling stays inside half the margin', () => {
    const size = 200_000
    const first = windowFor({ from: 50_000, to: 53_000 }, null, size)
    expect(first).toEqual({ from: 50_000 - CHECK_WINDOW_MARGIN, to: 53_000 + CHECK_WINDOW_MARGIN })
    expect(windowFor({ from: 50_500, to: 53_500 }, first, size)).toBe(first)
    expect(windowFor({ from: 52_000, to: 55_000 }, first, size)).toBe(first)
    expect(windowFor({ from: 52_500, to: 55_500 }, first, size)).toEqual({ from: 52_500 - CHECK_WINDOW_MARGIN, to: 55_500 + CHECK_WINDOW_MARGIN })
    // at the top and the end of the document the margin is cut, and the window kept
    const top = windowFor({ from: 0, to: 3_000 }, null, size)
    expect(top).toEqual({ from: 0, to: 3_000 + CHECK_WINDOW_MARGIN })
    expect(windowFor({ from: 100, to: 3_100 }, top, size)).toBe(top)
    const end = windowFor({ from: size - 3_000, to: size }, null, size)
    expect(windowFor({ from: size - 3_100, to: size - 100 }, end, size)).toBe(end)
    // off screen: nothing drawn
    expect(windowFor({ from: 0, to: 0 }, first, size)).toEqual({ from: 0, to: CHECK_WINDOW_MARGIN })
  })

  test('what is on screen is read from the blocks\' boxes, a few reads however long the document, never by measuring every block', () => {
    // 2,000 blocks of 40 px, scrolled 4,000 px down a window 800 px high; block i holds positions 10i to 10i + 8
    const reads = { boxes: 0 }
    const blocks = Array.from({ length: 2000 }, (_, i) => ({
      childNodes: { length: 1 },
      index: i,
      getBoundingClientRect: () => {
        reads.boxes++
        return { top: -4000 + 40 * i, bottom: -4000 + 40 * (i + 1) }
      },
    }))
    const view = {
      dom: { children: blocks, getBoundingClientRect: () => ({ top: -4000, bottom: 76_000, left: 0, right: 800, width: 800 }) },
      state: { doc: { content: { size: 20_000 } } },
      posAtDOM: (block: { index: number }, offset: number) => 10 * block.index + 1 + (offset > 0 ? 7 : 0),
      posAtCoords: () => {
        throw new Error('posAtCoords measures every block of the editor when the point is between two of them')
      },
    } as unknown as EditorView
    const g = globalThis as { window?: unknown }
    const before = g.window
    g.window = { innerHeight: 800 }
    try {
      expect(visibleRange(view)).toEqual({ from: 1001, to: 1198 })
      expect(reads.boxes).toBeLessThanOrEqual(2 * Math.ceil(Math.log2(2000)) + 2)
      // above the window: nothing on screen
      const below = { ...view, dom: { ...view.dom, getBoundingClientRect: () => ({ top: 900, bottom: 80_900, left: 0, right: 800, width: 800 }) } } as unknown as EditorView
      expect(visibleRange(below)).toEqual({ from: 0, to: 0 })
    } finally {
      g.window = before
    }
  })

  test('a result that arrives after more typing is mapped onto the document as it is now', () => {
    const { state: plain, placed } = checked(DOC)
    let state = EditorState.create({ schema, doc: plain.doc, plugins: [checkDecorationsPlugin()] })
    const runDoc = state.doc
    const marks: CheckMark[] = placed.filter((f) => f.code === 'EARS_FORM').map((f, i) => ({ id: `e${i}`, from: f.from!, to: f.to!, severity: 'error', code: f.code, text: f.message }))
    // someone types at the start of the introduction while the run works
    for (const ch of 'Hello ') state = state.apply(state.tr.insertText(ch, 1 + plain.doc.child(0).nodeSize + plain.doc.child(1).nodeSize))
    state = state.apply(setCheckMarks(state.tr, marks, runDoc))
    expect(marksOf(state)).toEqual([
      ['the system should respond fast', 'error'],
      ['the system should respond fast', 'error'],
    ])
    // and the underlines follow later edits until the next result
    state = state.apply(state.tr.insertText('X', 1))
    expect(marksOf(state).map((m) => m[0])).toEqual(['the system should respond fast', 'the system should respond fast'])
  })

  test('a result older than the edits remembered is dropped; clearing takes every underline away', () => {
    const { state: plain, placed } = checked(DOC)
    let state = EditorState.create({ schema, doc: plain.doc, plugins: [checkDecorationsPlugin()] })
    const mark: CheckMark = { id: 'a', from: placed[0]!.from!, to: placed[0]!.to!, severity: 'error', code: 'EARS_FORM', text: 'x' }
    state = state.apply(setCheckMarks(state.tr, [mark], state.doc))
    const unknownDoc = stateOf('# Other\n').doc
    state = state.apply(setCheckMarks(state.tr, [{ ...mark, id: 'b' }], unknownDoc))
    expect(checkRange(state, 'a')).not.toBeNull()
    expect(checkRange(state, 'b')).toBeNull()
    state = state.apply(clearCheckMarks(state.tr))
    expect(checkDecorationsKey.getState(state)!.decorations.find()).toEqual([])
  })
})

/** A worker that answers with `runSpecChecks` (or as `behave` says). */
function fakeWorker(behave: (request: ChecksRequest) => ChecksReply | 'silent' | 'crash' = (r) => ({ id: r.id, ok: true, result: runSpecChecks(r.files, r.options) })) {
  const made: Array<ChecksWorkerLike & { terminated: boolean; requests: ChecksRequest[] }> = []
  const create = () => {
    const worker = {
      onmessage: null as ChecksWorkerLike['onmessage'],
      onerror: null as ChecksWorkerLike['onerror'],
      terminated: false,
      requests: [] as ChecksRequest[],
      postMessage(request: ChecksRequest) {
        worker.requests.push(request)
        queueMicrotask(() => {
          if (worker.terminated) return
          const answer = behave(request.fault === 'throw' ? { ...request } : request)
          if (request.fault === 'throw') return worker.onmessage?.({ data: { id: request.id, ok: false, error: 'TypeError' } })
          if (answer === 'silent') return
          if (answer === 'crash') return worker.onerror?.(new Event('error'))
          worker.onmessage?.({ data: answer })
        })
      },
      terminate() {
        worker.terminated = true
      },
    }
    made.push(worker)
    return worker
  }
  return { create, made }
}

const FILES = [{ kind: 'requirements' as const, markdown: DOC }]

describe('the worker client', () => {
  test('a run answers the checks; a later ask while one waits replaces it', async () => {
    const { create } = fakeWorker()
    const client = createChecksClient({ createWorker: create })
    const [a, b, c] = [client.run(FILES), client.run(FILES), client.run(FILES)]
    const results = await Promise.all([a, b, c])
    // the first was running; the second waited and was replaced by the third
    expect(results.map((r) => (r === null ? null : 'result'))).toEqual(['result', null, 'result'])
  })

  test('a run that throws breaks the client until Retry, and Retry starts a new worker', async () => {
    let fault = true
    const { create, made } = fakeWorker()
    const client = createChecksClient({ createWorker: create, fault: () => fault })
    const error = await client.run(FILES).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ChecksFailed)
    expect((error as ChecksFailed).reason).toBe('threw')
    expect((error as ChecksFailed).errorName).toBe('TypeError')
    expect(made[0]!.terminated).toBe(true)
    expect(client.broken).toBe('threw')
    // within the minute: no new worker by itself
    expect(((await client.run(FILES).catch((e: unknown) => e)) as ChecksFailed).reason).toBe('broken')
    expect(made.length).toBe(1)
    fault = false
    client.restart()
    expect(client.broken).toBeNull()
    expect((await client.run(FILES))?.findings.length).toBeGreaterThan(0)
    expect(made.length).toBe(2)
  })

  test('a broken client starts a worker by itself at most once a minute', async () => {
    let now = 0
    let fault = true
    const { create, made } = fakeWorker()
    const client = createChecksClient({ createWorker: create, fault: () => fault, now: () => now })
    await client.run(FILES).catch(() => null)
    now = 59_999
    await client.run(FILES).catch(() => null)
    expect(made.length).toBe(1)
    fault = false
    now = 60_000
    expect(await client.run(FILES)).not.toBeNull()
    expect(made.length).toBe(2)
  })

  test('a worker that cannot start, fails, or takes longer than its time is unavailable', async () => {
    const none = createChecksClient({ createWorker: () => null })
    expect(((await none.run(FILES).catch((e: unknown) => e)) as ChecksFailed).reason).toBe('start')
    const throws = createChecksClient({
      createWorker: () => {
        throw new Error('no workers here')
      },
    })
    expect(((await throws.run(FILES).catch((e: unknown) => e)) as ChecksFailed).reason).toBe('start')
    const crash = createChecksClient({ createWorker: fakeWorker(() => 'crash').create })
    expect(((await crash.run(FILES).catch((e: unknown) => e)) as ChecksFailed).reason).toBe('start')
    const slow = fakeWorker(() => 'silent')
    const hang = createChecksClient({ createWorker: slow.create, limitMs: 20 })
    const started = performance.now()
    expect(((await hang.run(FILES).catch((e: unknown) => e)) as ChecksFailed).reason).toBe('timeout')
    expect(performance.now() - started).toBeLessThan(1000)
    expect(slow.made[0]!.terminated).toBe(true)
  })

  test('the reported code is the reason, never a message', () => {
    expect(new ChecksFailed('timeout').code).toBe('timeout')
  })
})

/** A stand-in for TipTap's editor: state, dispatch through the plugins, `update` after a change. */
function standIn(markdown: string) {
  let state = stateOf(markdown)
  const handlers = new Map<string, Set<() => void>>()
  const editor = {
    get state() {
      return state
    },
    isDestroyed: false,
    view: {
      dispatch(tr: Transaction) {
        state = state.apply(tr)
        if (tr.docChanged) for (const h of handlers.get('update') ?? []) h()
      },
      focus() {},
    },
    on(event: string, handler: () => void) {
      if (!handlers.has(event)) handlers.set(event, new Set())
      handlers.get(event)!.add(handler)
    },
    off(event: string, handler: () => void) {
      handlers.get(event)?.delete(handler)
    },
    registerPlugin(plugin: Plugin) {
      state = state.reconfigure({ plugins: [...state.plugins, plugin] })
    },
    unregisterPlugin(key: PluginKey) {
      state = state.reconfigure({ plugins: state.plugins.filter((p) => (p as unknown as { key: string }).key !== (key as unknown as { key: string }).key) })
    },
  }
  return editor
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const DOCUMENT_ID = '00000000-0000-4000-8000-00000000d0c1'

async function until(check: () => boolean, ms = 2000) {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > ms) throw new Error('timed out')
    await wait(5)
  }
}

describe('the checks of the open document', () => {
  let stop: (() => void) | null = null
  afterEach(() => {
    stop?.()
    stop = null
    // one for the page's life: each test has an API of its own
    resetSourcesStores()
  })

  test('AC7: a typed criterion shows its findings within 1 s of the last key, and rewriting it in EARS clears them', async () => {
    const editor = standIn(DOC.replace('3. the system should respond fast\n', '').replace('4. IF <unwanted condition> THEN THE <system> SHALL <response>\n', ''))
    const client = createChecksClient({ createWorker: fakeWorker().create })
    stop = startSpecChecks(editor as never, { orgId: 'o', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client, api: null, t, report: () => {} })
    await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
    const criterion = (text: string) => {
      let at: { from: number; to: number } | null = null
      editor.state.doc.descendants((node, pos) => {
        if (!at && node.isTextblock && node.textContent === text) at = { from: pos + 1, to: pos + 1 + node.content.size }
      })
      return at!
    }
    const range = criterion('the system should respond fast')
    const line13 = () => checksStore.get(DOCUMENT_ID).findings.filter((f) => f.line === 13).map((f) => f.code)
    expect(line13()).toContain('EARS_FORM')
    expect(line13()).toContain('EARS005')
    const underlined = () => checkDecorationsKey.getState(editor.state)!.decorations.find(range.from, range.to).length
    expect(underlined()).toBeGreaterThan(0)
    // the same run's traceability (step 7): the document's criteria, no tasks.md here
    expect(checksStore.get(DOCUMENT_ID).traceability).toEqual(expect.objectContaining({ tasks: 0, covered: 0 }))
    expect(checksStore.get(DOCUMENT_ID).traceability!.criteria.length).toBeGreaterThan(0)
    // rewrite it, key by key; the checks run once, 400 ms after the last key
    editor.view.dispatch(editor.state.tr.delete(range.from, range.to))
    const at = range.from
    const typed = 'WHEN the user signs in THEN THE system SHALL show the dashboard within 2 seconds'
    let started = 0
    for (let i = 0; i < typed.length; i++) {
      editor.view.dispatch(editor.state.tr.insertText(typed[i]!, at + i))
      started = performance.now()
    }
    await until(() => line13().length === 0)
    expect(performance.now() - started).toBeLessThan(1000)
    expect(checkDecorationsKey.getState(editor.state)!.decorations.find(at, at + typed.length)).toEqual([])
  })

  test('DPH-1: the requirements on the page of a feature are checked and underlined where the switch is on, and nothing is said about them where it is off', async () => {
    const PAGE = '# Reserve a tool\n\n## Requirements\n\n### REQ-RT-001: Reserve a tool\n\n**User Story:** As a customer, I want to reserve a tool, so that it is there when I come.\n\n#### Acceptance Criteria\n\n1. WHEN a customer reserves a tool THEN THE shop SHALL quickly confirm it\n2. IF the tool is out THEN THE shop SHALL refuse the reservation\n'
    const asked: unknown[] = []
    const run = async (isOn: boolean) => {
      const client = createChecksClient({ createWorker: fakeWorker().create })
      const editor = standIn(PAGE)
      const feature = { orgId: 'o', specId: null, documentId: `${DOCUMENT_ID}-${isOn}`, kind: 'feature' as const }
      stop?.()
      stop = startSpecChecks(editor as never, feature, { client: { ...client, run: (files, options) => (asked.push(options), client.run(files, options)) }, api: null, t, report: () => {}, depthOn: () => isOn })
      await until(() => checksStore.get(feature.documentId).status === 'ready')
      return { found: checksStore.get(feature.documentId).findings.map((f) => [f.line, f.code]), underlined: checkDecorationsKey.getState(editor.state)!.decorations.find().length }
    }
    expect(await run(true)).toEqual({ found: [[11, 'ANALYZE_AMBIGUITY']], underlined: 1 })
    expect(await run(false)).toEqual({ found: [], underlined: 0 })
    expect(asked).toEqual([{ featureRequirements: true, twoWays: true }, { twoWays: true }])
  })

  test('a text that is there when the page opens is checked at once; an empty one, and a very long one, after the wait', async () => {
    const LONG = `# Requirements Document: Long\n\n${Array.from({ length: 1_001 }, (_, i) => `Sentence ${i}.`).join('\n\n')}\n`
    const isReadIn = async (editor: ReturnType<typeof standIn>, ms: number) => {
      stop?.()
      let runs = 0
      stop = startSpecChecks(editor as never, { orgId: 'o', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client: { broken: null, run: () => (runs++, Promise.resolve(null)), restart: () => {}, dispose: () => {} }, api: null, t, report: () => {}, debounceMs: 300 })
      await new Promise((resolve) => setTimeout(resolve, ms))
      return runs
    }
    expect(await isReadIn(standIn(DOC), 100)).toBe(1)
    // the wait after a change stays: one run for all that was typed in it
    const editor = standIn(DOC)
    const typed = isReadIn(editor, 600)
    await new Promise((resolve) => setTimeout(resolve, 50))
    for (const word of ['One.', 'Two.']) editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, editor.state.schema.nodes[N.paragraph]!.create(null, editor.state.schema.text(word))))
    expect(await typed).toBe(2)
    expect(await isReadIn(standIn(''), 100)).toBe(0)
    expect(await isReadIn(standIn(LONG), 100)).toBe(0)
    expect(await isReadIn(standIn(LONG), 600)).toBe(1)
  })

  test('nothing is underlined before somebody wrote a word; the list has the findings, and the first sentence brings the underlines', async () => {
    const EMPTY = ['# Requirements Document: Visit reminders', '', '## Introduction', '', '<!-- Say what the feature is. -->', '', '## Requirements', ''].join('\n')
    const underlines = (editor: ReturnType<typeof standIn>) => checkDecorationsKey.getState(editor.state)!.decorations.find().length
    const start = (editor: ReturnType<typeof standIn>) => {
      stop?.()
      checksStore.update(DOCUMENT_ID, { status: 'idle' as never, findings: [] })
      stop = startSpecChecks(editor as never, { orgId: 'o', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client: createChecksClient({ createWorker: fakeWorker().create }), api: null, t, report: () => {}, debounceMs: 5 })
      return until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
    }
    const editor = standIn(EMPTY)
    await start(editor)
    expect(underlines(editor)).toBe(0)
    expect(checksStore.get(DOCUMENT_ID).findings.map((f) => f.code)).toContain('ANALYZE_STRUCTURE')
    editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, editor.state.schema.nodes[N.paragraph]!.create(null, editor.state.schema.text('Patients forget their visits.'))))
    await until(() => underlines(editor) > 0)
  })

  test('a sentence with a blank of the template is underlined at its blanks only; the list has its mistakes, and once it is filled in it is checked', async () => {
    const over = (editor: ReturnType<typeof standIn>, text: string) => {
      const found: string[] = []
      editor.state.doc.descendants((node, pos) => {
        if (node.isTextblock && node.textContent === text) for (const { from, to, spec } of checkDecorationsKey.getState(editor.state)!.decorations.find(pos + 1, pos + 1 + node.content.size)) found.push(`${editor.state.doc.textBetween(from, to)}: ${(spec as { severity: string }).severity}`)
      })
      return found.sort()
    }
    const BLANKS = 'IF <unwanted condition> THEN THE <system> SHALL <response>'
    const start = async () => {
      stop?.()
      checksStore.update(DOCUMENT_ID, { status: 'idle' as never, findings: [] })
      const editor = standIn(DOC)
      stop = startSpecChecks(editor as never, { orgId: 'o', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client: createChecksClient({ createWorker: fakeWorker().create }), api: null, t, report: () => {}, debounceMs: 5 })
      await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
      return editor
    }
    const blanks = ['<response>: info', '<system>: info', '<unwanted condition>: info']
    const editor = await start()
    expect(over(editor, BLANKS)).toEqual(blanks)
    expect(checksStore.get(DOCUMENT_ID).findings.filter((f) => f.severity === 'error').map((f) => f.text)).toContain('Criterion 1.4 still has template placeholders.')
    // what somebody wrote is checked as before
    expect(over(editor, 'the system should respond fast').length).toBeGreaterThan(0)
    let at = -1
    editor.state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === BLANKS) at = pos + 1
    })
    editor.view.dispatch(editor.state.tr.insertText('the system should be nice', at, at + BLANKS.length))
    await until(() => over(editor, 'the system should be nice').some((one) => one.endsWith(': error')))
  })

  test('what counts as written: any text but headings, front matter, a comment and a sentence of the template with a blank', () => {
    const doc = (...lines: string[]) => stateOf(lines.join('\n')).doc
    expect(isWritten(doc('# Title', '', '## Part', ''))).toBe(false)
    expect(isWritten(doc('# Title', '', '<!-- a note -->', ''))).toBe(false)
    expect(isWritten(doc('---', 'language: de', '---', '# Titel', ''))).toBe(false)
    expect(isWritten(doc('# Title', '', '- ', ''))).toBe(false)
    for (const text of ['One word', '1. WHEN a THE SYSTEM SHALL b', '> quoted', '<!-- a --> and more <!-- b -->', '<b>bold</b>', '```\ncode\n```', '| a |\n|---|\n| b |']) expect([text, isWritten(doc('# Title', '', ...text.split('\n'), ''))]).toEqual([text, true])
    for (const text of ['<What it is>', '1. WHEN <trigger> THEN THE <system> SHALL save it', '- As a **<role>**, I want it']) expect([text, isWritten(doc('# Title', '', text, ''))]).toEqual([text, false])
    for (const text of ['`<trigger>` is a blank', 'less than < 5 kg and more than > 3 kg', 'See <https://example.test/a>']) expect([text, isWritten(doc('# Title', '', text, ''))]).toEqual([text, true])
  })

  test('a draft of the agent that waits for a decision is not written yet; accepted, it is', () => {
    const state = stateOf('# Title\n\n## Part\n\nCustomers find their basket.\n')
    let at = { from: 0, to: 0 }
    state.doc.descendants((node, pos) => {
      if (node.type.name === N.paragraph) at = { from: pos + 1, to: pos + 1 + node.content.size }
    })
    const mark = (name: string, to = at.to) => state.tr.addMark(at.from, to, schema.marks[name]!.create({ suggestionId: 's' })).doc
    expect(isWritten(mark(N.suggestionInsert))).toBe(false)
    expect(isWritten(state.doc)).toBe(true)
    // one word of the person beside it, and text that somebody wants to take out, are text of the page
    expect(isWritten(mark(N.suggestionInsert, at.to - 3))).toBe(true)
    expect(isWritten(mark(N.suggestionDelete))).toBe(true)
  })

  test('the text a page starts with is nobody\'s, in every language', () => {
    const start = (kind: 'requirements' | 'design' | 'bugfix', options: Parameters<typeof buildStarterDocument>[6], description?: string) =>
      specSchema(kind).nodeFromJSON(parseSpecMarkdown(buildStarterDocument(kind, 'Visit reminders', description, kind === 'bugfix' ? 'bugfix' : 'feature', undefined, undefined, options), kind).doc)
    for (const language of SPEC_LANGUAGES) for (const kind of ['requirements', 'design', 'bugfix'] as const) expect([language, kind, isWritten(start(kind, { language }))]).toEqual([language, kind, false])
    expect(isWritten(start('requirements', {}, 'Patients forget their visits.'))).toBe(true)
  })

  test('AC15: a worker that throws takes the underlines away, says unavailable and reports ids and the error name; Retry shows the findings again', async () => {
    const editor = standIn(DOC)
    let fault = false
    const client = createChecksClient({ createWorker: fakeWorker().create, fault: () => fault })
    const reports: unknown[] = []
    stop = startSpecChecks(editor as never, { orgId: 'o', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client, api: null, t, report: (e) => reports.push(e), debounceMs: 10 })
    await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
    expect(checkDecorationsKey.getState(editor.state)!.decorations.find().length).toBeGreaterThan(0)
    // the hook in place of runSpecChecks: every run throws
    fault = true
    editor.view.dispatch(editor.state.tr.insertText('!', 2))
    await until(() => checksStore.get(DOCUMENT_ID).status === 'unavailable')
    expect(checkDecorationsKey.getState(editor.state)!.decorations.find()).toEqual([])
    expect(checksStore.get(DOCUMENT_ID).findings).toEqual([])
    expect(reports).toHaveLength(1)
    expect((reports[0] as ChecksFailed).code).toBe('threw')
    // typing still works (the document changes, nothing waits on the checks)
    editor.view.dispatch(editor.state.tr.insertText('?', 2))
    expect(editor.state.doc.textContent.startsWith('R?!')).toBe(true)
    const markup = render(createElement(ChecksPanel, { ctx: { documentId: DOCUMENT_ID } }))
    expect(textOf(markup)).toContain(en('specs.productDocs.checks.unavailable'))
    expect(markup).toContain('data-checks-retry')
    // Retry with the hook removed
    fault = false
    checksStore.retry(DOCUMENT_ID)
    await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
    expect(checksStore.get(DOCUMENT_ID).findings.some((f) => f.code === 'EARS_FORM')).toBe(true)
    expect(checkDecorationsKey.getState(editor.state)!.decorations.find().length).toBeGreaterThan(0)
  })

  // #1121: nothing was read after the last change until somebody typed again, so a key pasted last was never warned about
  test('a key pasted as the last thing is warned about without another change', async () => {
    const editor = standIn(DOC)
    const secret = { code: 'SPEC_SECRET', source: 'secret', severity: 'warning', file: 'requirements', line: 1, message: 'An API token', messageKey: undefined }
    const typed = () => editor.state.doc.textContent.includes('made-up key')
    const api = {
      call: async (route: string) => {
        if (route === 'specs.document.checks') return { documents: [], findings: typed() ? [secret] : [] }
        throw Object.assign(new Error(route), { status: 404, code: 'not_found' })
      },
    } as never
    const client = createChecksClient({ createWorker: fakeWorker().create })
    stop = startSpecChecks(editor as never, { orgId: 'o', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client, api, t, report: () => {}, debounceMs: 5, refreshMs: 80, storedAfterMs: 20 })
    const server = () => checksStore.get(DOCUMENT_ID).server
    await until(() => server().status === 'ready')
    expect(server().findings).toEqual([])
    editor.view.dispatch(editor.state.tr.insertText('made-up key ', 2))
    await until(() => server().findings.length > 0)
    expect(server().findings.map((f) => f.code)).toEqual(['SPEC_SECRET'])
  })

  describe('TRC-7: a source for every requirement', () => {
    const TEXT = ['# Requirements Document', '', '## Requirements', '', '### Requirement 1: Pay', '', '#### Acceptance Criteria', '', '1. WHEN a buyer pays THE SYSTEM SHALL send a receipt.', '', '### Requirement 2: Refund', '', '#### Acceptance Criteria', '', '1. WHEN a buyer asks THE SYSTEM SHALL pay it back.', ''].join('\n')
    const found = () => checksStore.get(DOCUMENT_ID).findings.filter((f) => f.source === 'sources')
    const start = (sourceRequired: boolean, sources: () => unknown[]) => {
      forgetStandards()
      const api = {
        call: async (route: string) => {
          if (route === 'specs.sources.list') return { items: sources(), nextCursor: null }
          if (route === 'specs.writingStandard.get') return { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'en', ...(sourceRequired ? { sourceRequired } : {}) }
          throw Object.assign(new Error(route), { status: 404, code: 'not_found' })
        },
      } as never
      stop = startSpecChecks(standIn(TEXT) as never, { orgId: 'o', projectId: 'p', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client: createChecksClient({ createWorker: fakeWorker().create }), api, t, report: () => undefined, debounceMs: 1 })
      return sourcesStoreFor(api, 'o', DOCUMENT_ID)
    }
    const named = { id: 's', anchor: '1.1', anchorText: 'WHEN a buyer pays THE SYSTEM SHALL send a receipt.', anchorGone: false, state: 'active', kind: 'statement' }
    afterEach(() => {
      resetSourcesStores()
      forgetStandards()
    })

    test('the finding comes with the project’s switch, goes with a source without a reload, and comes back with its removal', async () => {
      let sources: unknown[] = [named]
      const store = start(true, () => sources)
      await store.refresh()
      await until(() => found().length === 1)
      expect(found().map((f) => [f.code, f.severity, f.anchor, f.line, f.text])).toEqual([['SPEC_NO_SOURCE', 'warning', '2', 11, 'Requirement 2 has no source: neither it nor any of its criteria says where it comes from.']])
      const panel = (ctx: object) => render(createElement(ChecksPanel, { ctx: { documentId: DOCUMENT_ID, orgId: 'o', kind: 'requirements', editor: {} as never, ...ctx } }))
      expect(panel({ allowed: ['document.edit'] })).toContain('data-check-add-source="2"')
      expect(panel({ allowed: ['document.edit'] })).toContain('aria-label="Add source: Requirement 2"')
      for (const ctx of [{ allowed: ['document.suggest'] }, { allowed: ['document.edit'], locked: true }]) expect(panel(ctx)).not.toContain('data-check-add-source')
      sources = [named, { ...named, id: 't', anchor: '2', anchorText: 'Refund' }]
      await store.refresh()
      await until(() => found().length === 0)
      sources = []
      await store.refresh()
      await until(() => found().length === 2)
      expect(found().map((f) => f.anchor)).toEqual(['1', '2'])
    })

    test('with the switch off nothing is said', async () => {
      const store = start(false, () => [])
      await store.refresh()
      await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
      await new Promise((done) => setTimeout(done, 20))
      expect(found()).toEqual([])
    })
  })

  test('SCP-11: a requirement that becomes "not now" has to be covered by nothing, without a reload; and again when it comes back', async () => {
    const REQUIREMENTS = ['# Requirements Document', '', '## Requirements', '', ...['Pay', 'Points'].flatMap((title, i) => [`### Requirement ${i + 1}: ${title}`, '', '#### Acceptance Criteria', '', `1. WHEN a buyer pays THE SYSTEM SHALL do ${title}.`, ''])].join('\n')
    const TASKS = '# Implementation Plan\n\n- [ ] 1. Receipts\n  - _Requirements: 1.1_\n'
    let importance: 'must' | 'not_now' = 'must'
    const SPEC_ID = '00000000-0000-4000-8000-00000000d0c2'
    const TASKS_ID = '00000000-0000-4000-8000-00000000d0c3'
    const api = {
      call: async (route: string) => {
        if (route === 'specs.scope.document') return { enabled: true, specSlug: 'cart', settings: { days: { S: 1, M: 3, L: 8 }, mustShare: 60 }, items: [requirement(['2', importance, null, null])] }
        if (route === 'specs.specs.get') return { slug: 'cart', type: 'feature', documents: [{ id: TASKS_ID, kind: 'tasks', revision: 1 }] }
        if (route === 'specs.document.get') return { revision: 1, markdown: TASKS }
        throw Object.assign(new Error(route), { status: 404, code: 'not_found' })
      },
    } as never
    const uncovered = () => checksStore.get(DOCUMENT_ID).findings.filter((f) => f.code === 'SPEC104').map((f) => f.line)
    const isReady = () => checksStore.get(DOCUMENT_ID).status === 'ready'
    stop = startSpecChecks(standIn(REQUIREMENTS) as never, { orgId: 'o', projectId: 'p', specId: SPEC_ID, documentId: DOCUMENT_ID, kind: 'requirements' }, { client: createChecksClient({ createWorker: fakeWorker().create }), api, t, report: () => undefined, debounceMs: 1 })
    const store = documentScopeFor(api, 'o', DOCUMENT_ID)
    await until(() => isReady() && uncovered().length === 1)
    importance = 'not_now'
    // another follower's read, as after an event of the project
    await store.refresh()
    await until(() => uncovered().length === 0)
    expect(checksStore.get(DOCUMENT_ID).traceability!.criteria.map((c) => c.notNow ?? false)).toEqual([false, true])
    importance = 'must'
    await store.refresh()
    await until(() => uncovered().length === 1)
    resetDocumentScope()
  })

  describe('DSI-4: the project’s terms', () => {
    const TEXT = ['# Requirements Document', '', '## Introduction', '', 'The Client pays. An HTTP client sends it.', '', '```', 'client = 1', '```', ''].join('\n')
    const anchor = ((_kind: string, state: EditorState, from: number, to: number) => ({ relative: { start: from, end: to }, quote: { exact: state.doc.textBetween(from, to) } })) as never
    const found = () => checksStore.get(DOCUMENT_ID).findings.filter((f) => f.source === 'terms')

    /** The checks with an API that answers `items` and records the suggestions asked for. */
    function withTerms(editor: ReturnType<typeof standIn>, answer: { enabled: boolean; items: unknown[] }) {
      forgetProjectTerms()
      const asked: Array<{ body: unknown; key: string | undefined }> = []
      let outcome: () => Promise<unknown> = async () => ({ id: 's' })
      const api = {
        call: async (route: string, input: { body?: unknown }, opts?: { idempotencyKey?: string }) => {
          if (route === 'specs.terms.list') return answer
          if (route === 'specs.suggestions.create') {
            asked.push({ body: input.body, key: opts?.idempotencyKey })
            return outcome()
          }
          throw Object.assign(new Error(route), { status: 404, code: 'not_found' })
        },
      } as never
      stop = startSpecChecks(editor as never, { orgId: 'o', projectId: 'p', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client: createChecksClient({ createWorker: fakeWorker().create }), api, t, report: () => {}, debounceMs: 5, anchor })
      return { asked, answers: (next: () => Promise<unknown>) => (outcome = next) }
    }
    const customer = () => specTerm({ avoid: ['client'], exceptions: ['HTTP client'] })

    test('a word the list says not to use is a hint on that word, not in code nor in an exception', async () => {
      const editor = standIn(TEXT)
      withTerms(editor, { enabled: true, items: [customer()] })
      await until(() => found().length > 0)
      expect(found().map((f) => [f.code, f.severity, f.text, f.replacement])).toEqual([['SPEC_TERM', 'info', 'Client: this project says customer.', 'Customer']])
      const range = checkRange(editor.state, found()[0]!.id)!
      expect(editor.state.doc.textBetween(range.from, range.to)).toBe('Client')
      const markup = render(createElement(ChecksPanel, { ctx: { documentId: DOCUMENT_ID, allowed: ['document.suggest'] } }))
      expect(markup).toContain('data-check-replace="Customer"')
      expect(markup).toContain('aria-label="Replace Client with Customer"')
      expect(render(createElement(ChecksPanel, { ctx: { documentId: DOCUMENT_ID, allowed: ['document.read'] } }))).not.toContain('data-check-replace')
    })

    test('Replace proposes the agreed word as a suggestion: one request for a double press, the same key after a failure', async () => {
      const editor = standIn(TEXT)
      const { asked, answers } = withTerms(editor, { enabled: true, items: [customer()] })
      await until(() => found().length > 0)
      const id = found()[0]!.id
      const range = checkRange(editor.state, id)!
      answers(async () => Promise.reject(Object.assign(new Error('x'), { status: 503, code: 'unavailable' })))
      await expect(checksStore.replace(DOCUMENT_ID, id)).rejects.toMatchObject({ code: 'unavailable' })
      expect(found()[0]!.suggested).toBeUndefined()
      answers(async () => ({ id: 's' }))
      await Promise.all([checksStore.replace(DOCUMENT_ID, id), checksStore.replace(DOCUMENT_ID, id)])
      expect(asked).toHaveLength(2)
      expect(asked[1]!.key).toBe(asked[0]!.key!)
      expect(asked[1]!.body).toEqual({ kind: 'replace', anchor: { relative: { start: range.from, end: range.to }, quote: { exact: 'Client' } }, text: 'Customer' })
      expect(found()[0]!.suggested).toBe(true)
      // the document itself is unchanged: somebody accepts the suggestion
      expect(editor.state.doc.textContent).toContain('The Client pays.')
      const markup = render(createElement(ChecksPanel, { ctx: { documentId: DOCUMENT_ID, allowed: ['document.suggest'] } }))
      expect(textOf(markup)).toContain('Suggested: Customer.')
      expect(markup).not.toContain('data-check-replace=')
    })

    test('a word typed over since the check is not replaced', async () => {
      const editor = standIn(TEXT)
      const { asked } = withTerms(editor, { enabled: true, items: [customer()] })
      await until(() => found().length > 0)
      const id = found()[0]!.id
      const { from } = checkRange(editor.state, id)!
      editor.view.dispatch(editor.state.tr.insertText('x', from + 2))
      await expect(checksStore.replace(DOCUMENT_ID, id)).rejects.toMatchObject({ code: 'anchor_not_found' })
      expect(asked).toEqual([])
    })

    test('a pending suggestion on the word says so after the next run', async () => {
      const editor = standIn(TEXT)
      withTerms(editor, { enabled: true, items: [customer()] })
      await until(() => found().length > 0)
      const { from, to } = checkRange(editor.state, found()[0]!.id)!
      const mark = schema.marks.suggestionDelete!.create({ suggestionId: '00000000-0000-4000-8000-0000000000f1' })
      editor.view.dispatch(editor.state.tr.addMark(from, to, mark))
      await until(() => found()[0]?.suggested === true)
      expect(found()).toHaveLength(1)
    })

    test('the switch off, and a project without terms, mark nothing', async () => {
      for (const answer of [{ enabled: false, items: [customer()] }, { enabled: true, items: [] }]) {
        const editor = standIn(TEXT)
        withTerms(editor, answer)
        await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
        await wait(30)
        expect(found()).toEqual([])
        stop?.()
        stop = null
      }
    })
  })

  describe('#2547: days and amounts that can be two', () => {
    const TEXT = ['# Requirements Document', '', '## Introduction', '', 'The new price of the company holds from 03/04/2027, and an order above 1.500 EUR waits.', ''].join('\n')
    const anchor = ((_kind: string, state: EditorState, from: number, to: number) => ({ quote: { exact: state.doc.textBetween(from, to) } })) as never
    const found = () => checksStore.get(DOCUMENT_ID).findings.filter((f) => f.source === 'values')
    const panel = (allowed: string[]) => render(createElement(ChecksPanel, { ctx: { documentId: DOCUMENT_ID, allowed: allowed as never } }))

    function start(editor: ReturnType<typeof standIn>, { on = true, language = 'en', kind = 'requirements' as const as 'requirements' | 'product' } = {}) {
      const asked: unknown[] = []
      const api = {
        call: async (route: string, input: { body?: unknown }) => {
          if (route === 'specs.suggestions.create') return void asked.push(input.body)
          if (route === 'specs.writingStandard.get') return { language, ids: 'numbered', sections: false, sourceRequired: false }
          throw Object.assign(new Error(route), { status: 404, code: 'not_found' })
        },
      } as never
      stop = startSpecChecks(editor as never, { orgId: 'o', projectId: `p-${language}`, specId: null, documentId: DOCUMENT_ID, kind }, { client: createChecksClient({ createWorker: fakeWorker().create }), api, t, report: () => {}, debounceMs: 5, anchor, twoWaysOn: () => on })
      return asked
    }

    test('each is found on its words, with a button for each of the two', async () => {
      const editor = standIn(TEXT)
      const asked = start(editor)
      await until(() => found().length === 2)
      expect(found().map((f) => [f.severity, f.text, f.readings])).toEqual([
        ['warning', '03/04/2027 can be read in two ways: as 3 April 2027, or as 4 March 2027. Write the one that is meant.', ['3 April 2027', '4 March 2027']],
        ['warning', '1.500 can be read in two ways: as 1,500, or as 1.50. Write the one that is meant.', ['1,500', '1.50']],
      ])
      const range = checkRange(editor.state, found()[0]!.id)!
      expect(editor.state.doc.textBetween(range.from, range.to)).toBe('03/04/2027')
      const markup = panel(['document.suggest'])
      expect(textOf(markup)).toContain('Days and amounts')
      expect(markup).toContain('role="group" aria-label="Which one is meant"')
      expect(markup).toContain('aria-label="Replace 03/04/2027 with 4 March 2027"')
      expect(markup.match(/data-check-replace=/g)).toHaveLength(4)
      // who may only read is told, and has nothing to press
      expect(panel(['document.read'])).not.toContain('data-check-replace')
      expect(textOf(panel(['document.read']))).toContain('can be read in two ways')

      await checksStore.replace(DOCUMENT_ID, found()[0]!.id, '4 March 2027')
      expect(asked).toEqual([{ kind: 'replace', anchor: { quote: { exact: '03/04/2027' } }, text: '4 March 2027' }])
      expect(textOf(panel(['document.suggest']))).toContain('Suggested: 4 March 2027.')
      // nothing else than the two goes into the document
      await expect(checksStore.replace(DOCUMENT_ID, found()[1]!.id, '2,500')).rejects.toMatchObject({ code: 'anchor_not_found' })
      await expect(checksStore.replace(DOCUMENT_ID, found()[1]!.id)).rejects.toMatchObject({ code: 'anchor_not_found' })
      expect(asked).toHaveLength(1)
    })

    test('a later run says which one is proposed', async () => {
      const editor = standIn(TEXT)
      start(editor)
      await until(() => found().length === 2)
      const { from, to } = checkRange(editor.state, found()[1]!.id)!
      const mark = { suggestionId: '00000000-0000-4000-8000-0000000000f2' }
      editor.view.dispatch(editor.state.tr.addMark(from, to, schema.marks.suggestionDelete!.create(mark)).insert(to, schema.text('1,500', [schema.marks.suggestionInsert!.create(mark)])))
      await until(() => found()[1]?.suggested === true)
      expect(found().map((f) => [f.suggested, f.proposed])).toEqual([[undefined, undefined], [true, '1,500']])
      expect(textOf(panel(['document.read']))).toContain('Suggested: 1,500.')
    })

    test('two people who chose two at the same moment: both are named, one beside the other', async () => {
      const editor = standIn(TEXT)
      start(editor)
      await until(() => found().length === 2)
      const { from, to } = checkRange(editor.state, found()[1]!.id)!
      const mark = (n: number) => ({ suggestionId: `00000000-0000-4000-8000-0000000000f${n}` })
      const put = (words: string, n: number) => schema.text(words, [schema.marks.suggestionInsert!.create(mark(n))])
      const taken = (n: number) => schema.marks.suggestionDelete!.create(mark(n))
      editor.view.dispatch(editor.state.tr.addMark(from, to, taken(2)).addMark(from, to, taken(3)).insert(to, [put('1,500', 2), put('1.', 3), put('50', 3)]))
      await until(() => found()[1]?.suggested === true)
      expect(found()[1]!.proposed).toBe('1,500 / 1.50')
      expect(textOf(panel(['document.read']))).toContain('Suggested: 1,500 / 1.50.')
    })

    test('a page that does not show its language has the one of its project, whatever its kind', async () => {
      for (const kind of ['requirements', 'product'] as const) {
        start(standIn('# 1\n\n03/04/2027\n'), { language: 'de', kind })
        await until(() => checksStore.get(DOCUMENT_ID).status === 'ready' && found().length === 0)
        await wait(30)
        expect(found()).toEqual([])
        stop?.()
        start(standIn('# 1\n\n03/04/2027\n'), { language: 'en', kind })
        await until(() => found().length === 1)
        stop?.()
        stop = null
      }
    })

    test('nothing while the switch is off', async () => {
      start(standIn(TEXT), { on: false })
      await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
      expect(found()).toEqual([])
    })

    describe('a place that says one of two things which its source can mean', () => {
      const PLACE = ['# Requirements Document', '', '## Requirements', '', '### Requirement 1: Prices', '', '#### Acceptance Criteria', '', '1. WHEN an order is placed after 3 April 2027 THE SYSTEM SHALL take the new price.', ''].join('\n')
      const DAY = { kind: 'day', written: '03/04/2027', readings: ['3 April 2027', '4 March 2027'], values: ['2027-04-03', '2027-03-04'] }
      const letter = (meant?: string, id = 's') => ({ id, anchor: '1.1', anchorText: 'WHEN an order is placed after 3 April 2027 THE SYSTEM SHALL take the new price.', anchorGone: false, state: 'active', kind: 'knowledge', name: 'Letter.pdf', twoWays: { values: [{ ...DAY, ...(meant ? { meant } : {}) }] } })
      const all = (allowed: string[], ctx: object = {}) => render(createElement(ChecksPanel, { ctx: { documentId: DOCUMENT_ID, orgId: 'o', kind: 'requirements', editor: {} as never, allowed: allowed as never, ...ctx } }))
      let said: unknown[] = []
      function follow(sources: () => unknown[], on = true) {
        said = []
        const editor = standIn(PLACE)
        const api = {
          call: async (route: string, input: { body?: unknown }) => {
            if (route === 'specs.sources.list') return { items: sources(), nextCursor: null }
            if (route === 'specs.suggestions.create') return void said.push(input.body)
            throw Object.assign(new Error(route), { status: 404, code: 'not_found' })
          },
        } as never
        stop = startSpecChecks(editor as never, { orgId: 'o', projectId: 'p-source', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client: createChecksClient({ createWorker: fakeWorker().create }), api, t, report: () => {}, debounceMs: 5, anchor, twoWaysOn: () => on })
        return { editor, store: sourcesStoreFor(api, 'o', DOCUMENT_ID) }
      }
      test('asks which one is meant, and stops once somebody said that it is this one', async () => {
        let sources: unknown[] = [letter()]
        const { editor, store } = follow(() => sources)
        await store.refresh()
        await until(() => found().length === 1)
        const [one] = found()
        expect(one).toMatchObject({ severity: 'warning', text: 'Letter.pdf says 03/04/2027, which can be read in two ways: as 3 April 2027, as it is here, or as 4 March 2027. Say which one is meant.', sourceId: 's', underlined: true })
        const range = checkRange(editor.state, one!.id)!
        expect(editor.state.doc.textBetween(range.from, range.to)).toBe('3 April 2027')

        const markup = all(['document.edit', 'document.suggest'])
        expect(markup.match(/data-source-means=/g)).toHaveLength(2)
        expect(markup).toContain('role="group" aria-label="What 03/04/2027 means"')
        expect(textOf(markup)).toContain('4 March 2027 is meant')
        // the readings are about the source: none of them is written into the page
        expect(markup).not.toContain('data-check-replace')
        await expect(checksStore.replace(DOCUMENT_ID, one!.id, '4 March 2027')).rejects.toMatchObject({ code: 'anchor_not_found' })
        // who may not say it reads the finding
        for (const without of [all(['document.suggest']), all(['document.edit'], { shared: true })]) {
          expect(without).not.toContain('data-source-means')
          expect(textOf(without)).toContain('can be read in two ways')
        }

        sources = [letter('2027-04-03')]
        await store.refresh()
        await until(() => found().length === 0)
        expect(said).toEqual([])
      })

      test('is an error with the other one to write, once somebody said that it is not this one', async () => {
        const { store } = follow(() => [letter('2027-03-04')])
        await store.refresh()
        await until(() => found().length === 1)
        expect(found()[0]).toMatchObject({ severity: 'error', text: '03/04/2027 in Letter.pdf means 4 March 2027, and here it is 3 April 2027.' })
        const markup = all(['document.edit', 'document.suggest'])
        expect(markup).not.toContain('data-source-means')
        expect(markup).toContain('aria-label="Replace 3 April 2027 with 4 March 2027"')
        await checksStore.replace(DOCUMENT_ID, found()[0]!.id)
        expect(said).toEqual([{ kind: 'replace', anchor: { quote: { exact: '3 April 2027' } }, text: '4 March 2027' }])
      })

      test('nothing while the switch is off, and nothing of a source that the reader may not open', async () => {
        const { store } = follow(() => [letter()], false)
        await store.refresh()
        await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
        await wait(30)
        expect(found()).toEqual([])
        stop?.()
        resetSourcesStores()
        const { twoWays: _, ...closed } = letter()
        const other = follow(() => [{ ...closed, name: null, readable: false }])
        await other.store.refresh()
        await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
        await wait(30)
        expect(found()).toEqual([])
      })
    })
  })

  test('choosing a finding selects its text', async () => {
    const editor = standIn(DOC)
    stop = startSpecChecks(editor as never, { orgId: 'o', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client: createChecksClient({ createWorker: fakeWorker().create }), api: null, t, report: () => {}, debounceMs: 10 })
    await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
    const placeholder = checksStore.get(DOCUMENT_ID).findings.find((f) => f.code === 'SPEC_PLACEHOLDER')!
    checksStore.reveal(DOCUMENT_ID, placeholder.id)
    const { from, to } = editor.state.selection as TextSelection
    expect(editor.state.doc.textBetween(from, to)).toBe('<unwanted condition>')
  })

  test('stopping takes the plugin and the findings away', async () => {
    const editor = standIn(DOC)
    const off = startSpecChecks(editor as never, { orgId: 'o', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client: createChecksClient({ createWorker: fakeWorker().create }), api: null, t, report: () => {}, debounceMs: 10 })
    await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
    off()
    expect(checkDecorationsKey.getState(editor.state)).toBeUndefined()
    expect(checksStore.get(DOCUMENT_ID)).toBe(EMPTY_CHECKS_VIEW)
  })
})

describe('SCP-5: quality targets', () => {
  const PROJECT = { orgId: 'o', projectId: 'p', specId: 's', documentId: DOCUMENT_ID, kind: 'requirements' as const }
  const TARGETS = [
    '# Requirements Document', '', '## Introduction', '', 'A shop.', '',
    '### Requirement 1: Quality targets', '', '**User Story:** As the owner of this system, I want targets with numbers, so that we can test how well it works.', '',
    '#### Acceptance Criteria', '',
    '1. WHEN 500 people search at the same time THEN THE shop SHALL answer 95 of 100 searches within 800 ms', '', '   _Quality target: Answer time_', '',
    '2. WHEN the database fails THEN THE shop SHALL take orders again within 30 minutes', '', '   _Quality target: Back after a failure. Measured by: a restart each quarter_', '',
  ].join('\n')
  let stop: (() => void) | null = null
  afterEach(() => {
    stop?.()
    stop = null
  })
  const found = () => checksStore.get(DOCUMENT_ID).findings.filter((f) => f.source === 'quality')

  /** The checks with an API whose test cases answer `counts()`; `event` tells of a change in the project. */
  function start(markdown: string, counts: () => Promise<unknown>, overrides: { on?: boolean; specId?: string | null; kind?: 'requirements' | 'product' } = {}) {
    forgetProjectTerms()
    const editor = standIn(markdown)
    let reads = 0
    let tell: (event: { verb: string }) => void = () => {}
    let stopped = 0
    const api = {
      call: async (route: string) => {
        if (route === 'specs.testCases.criteria') {
          reads += 1
          return counts()
        }
        throw Object.assign(new Error(route), { status: 404, code: 'not_found' })
      },
    } as never
    const target = { ...PROJECT, ...(overrides.specId === undefined ? {} : { specId: overrides.specId }), ...(overrides.kind ? { kind: overrides.kind } : {}) }
    stop = startSpecChecks(editor as never, target, {
      client: createChecksClient({ createWorker: fakeWorker().create }), api, t, report: () => {}, debounceMs: 5,
      qualityOn: () => overrides.on ?? true,
      onEvent: (_o, _p, listener) => {
        tell = listener
        return () => (stopped += 1)
      },
    })
    return { editor, reads: () => reads, event: (verb: string) => tell({ verb }), stopped: () => stopped }
  }
  const ready = () => until(() => checksStore.get(DOCUMENT_ID).status === 'ready')

  test('a target without a test case and without a measurement is listed; a test case takes it off the list when it is added', async () => {
    let active = 0
    const page = start(TARGETS, async () => ({ counts: [{ criterionId: '1.1', active }] }))
    await until(() => found().length > 0)
    expect(found().map((f) => [f.code, f.severity, f.text])).toEqual([['SPEC_QUALITY_NO_PROOF', 'info', en('specs.quality.checks.noProof', { id: '1.1', name: 'Answer time' })]])
    const html = render(createElement(ChecksPanel, { ctx: { documentId: DOCUMENT_ID } }))
    expect(textOf(html)).toContain(en('specs.productDocs.checks.source.quality'))
    active = 1
    page.event('specs.document.renamed')
    await wait(30)
    expect(page.reads()).toBe(1)
    page.event('specs.test_case.created')
    await until(() => found().length === 0)
    expect(page.reads()).toBe(2)
    stop!()
    stop = null
    expect(page.stopped()).toBe(1)
  })

  test('while the test cases cannot be read nothing is said about a target; no right to read them leaves the measurement as the proof', async () => {
    start(TARGETS, async () => Promise.reject(Object.assign(new Error('x'), { status: 503, code: 'service_unavailable' })))
    await ready()
    await wait(30)
    expect(found()).toEqual([])
  })

  test('the constraints document has no test cases: each target needs a named measurement, and nothing is read', async () => {
    const page = start(TARGETS, async () => ({ counts: [] }), { specId: null, kind: 'product' })
    await until(() => found().length > 0)
    expect(found().map((f) => f.text)).toEqual([en('specs.quality.checks.noMeasurement', { id: '1.1', name: 'Answer time' })])
    expect(page.reads()).toBe(0)
  })

  test('the switch off, and a document without a target, read and list nothing', async () => {
    for (const [markdown, on] of [[TARGETS, false], [DOC, true]] as const) {
      const page = start(markdown, async () => ({ counts: [] }), { on })
      await ready()
      await wait(30)
      expect([found(), page.reads()]).toEqual([[], 0])
      stop?.()
      stop = null
    }
  })

  test('a vague word the catalogue has questions for offers Set a target to people who may write the document', () => {
    const { result } = checked(DOC)
    const fast = result.findings.find((f) => f.qualityTopic !== undefined)!
    expect(fast.qualityTopic).toBe('answer_time')
    checksStore.update('quality-doc', { ...EMPTY_CHECKS_VIEW, status: 'ready', kind: 'requirements', findings: [{ ...fast, id: 'f', text: fast.message, underlined: true }] })
    const ctx = { documentId: 'quality-doc', orgId: 'o', kind: 'requirements' as const, mode: 'editing' as const, editor: { isEditable: true } as never, allowed: ['document.edit' as const], shared: false }
    const shown = (overrides: Partial<Parameters<typeof ChecksPanel>[0]['ctx']> = {}) => render(createElement(ChecksPanel, { ctx: { ...ctx, ...overrides } }))
    expect(shown()).toContain('data-check-set-target="answer_time"')
    expect(textOf(shown())).toContain('Set a target: Answer time')
    // a Commenter, a page that shares one document, and the Viewing mode only read the finding
    for (const other of [{ allowed: ['document.suggest' as const] }, { shared: true }, { mode: 'viewing' as const }]) expect(shown(other)).not.toContain('data-check-set-target')
    // a finding of another document of the spec has no place here
    checksStore.update('quality-doc', { kind: 'design' })
    expect(shown()).not.toContain('data-check-set-target')
  })
})

describe('SCP-10: the variants of the project', () => {
  const MARKED = DOC.replace(/^(1\. .*)$/m, '$1\n   _Variants: DE, IT_\n   _Value: Days: 14; DE: 30_')
  beforeEach(resetProjectVariants)
  afterEach(resetProjectVariants)
  const start = (dimensions: unknown[]) => {
    const asked: string[] = []
    const api = {
      call: async (route: string) => {
        asked.push(route)
        if (route === 'specs.variants.get') return { enabled: true, version: 1, dimensions }
        throw Object.assign(new Error(route), { status: 404, code: 'not_found' })
      },
    } as never
    const editor = standIn(MARKED)
    const stop = startSpecChecks(editor as never, { orgId: 'o', projectId: 'p', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client: createChecksClient({ createWorker: fakeWorker().create }), api, t, report: () => {}, debounceMs: 5 })
    return { stop, asked }
  }
  const found = () => checksStore.get(DOCUMENT_ID).findings.filter((f) => f.source === 'variants')

  test('go with each run: a mark that names none of them is an error in its own group', async () => {
    const { stop } = start([{ name: 'Country', variants: [{ code: 'DE', name: 'Germany' }, { code: 'AT', name: 'Austria' }] }])
    await until(() => found().length > 0)
    expect(found().map((f) => [f.code, f.severity, f.text, f.underlined])).toEqual([['SPEC_VARIANT_UNKNOWN', 'error', en('specs.variants.checks.unknown', { code: 'IT' }), true]])
    expect(textOf(render(createElement(ChecksPanel, { ctx: { documentId: DOCUMENT_ID } })))).toContain(en('specs.productDocs.checks.source.variants'))
    stop()
  })
  test('a project without variants has nothing to say about a line that looks like a mark', async () => {
    const { stop, asked } = start([])
    await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
    await wait(30)
    expect([found(), asked.filter((route) => route === 'specs.variants.get').length]).toEqual([[], 1])
    stop()
  })
})

describe('the Checks tab', () => {
  test('groups findings by the check that found them, with the server credential warnings', () => {
    const result: SpecChecksResult = runSpecChecks([{ kind: 'requirements', markdown: DOC }])
    const view = {
      ...EMPTY_CHECKS_VIEW,
      status: 'ready' as const,
      kind: 'requirements' as const,
      findings: result.findings.map((f, i) => ({ ...f, id: `f-${i}`, text: f.messageKey ? en(f.messageKey, f.values) : f.message, underlined: true })),
      server: { status: 'ready' as const, findings: [{ code: 'SPEC_SECRET', source: 'secret' as const, severity: 'warning' as const, file: 'requirements' as const, line: 5, message: 'x', id: 'server-0', text: en('specs.productDocs.checks.secret', { rule: 'GitHub token' }), underlined: false }] },
    }
    const groups = checksGroups(view)
    expect(groups.map((g) => g.source)).toEqual(['grammar', 'ears', 'analysis', 'placeholder', 'secret'])
    checksStore.update('panel-doc', view)
    const markup = render(createElement(ChecksPanel, { ctx: { documentId: 'panel-doc' } }))
    const text = textOf(markup)
    expect(text).toContain(en('specs.productDocs.checks.source.ears'))
    expect(text).toContain(en('specs.productDocs.checks.placeholder', { placeholder: '<system>' }))
    expect(text).toContain(en('specs.productDocs.checks.secret', { rule: 'GitHub token' }))
    expect(text).toContain(en('specs.productDocs.checks.line', { line: 13 }))
    // both EARS linters' findings on the same criterion, each with its code
    expect(markup).toContain('data-check-code="EARS_FORM" data-check-line="13"')
    expect(markup).toContain('data-check-code="EARS005" data-check-line="13"')
    checksStore.update('panel-doc', { status: 'unavailable', findings: [] })
    expect(checksGroups(checksStore.get('panel-doc'))).toEqual([])
  })

  test('a spec’s other documents are listed with their file', () => {
    checksStore.update('panel-doc-2', { ...EMPTY_CHECKS_VIEW, status: 'ready', kind: 'tasks', findings: [{ code: 'SPEC104', source: 'grammar', severity: 'warning', file: 'requirements', line: 14, message: 'Criterion 1.2 is not referenced by any task', id: 'o-0', text: 'Criterion 1.2 is not referenced by any task', underlined: false }] })
    const text = textOf(render(createElement(ChecksPanel, { ctx: { documentId: 'panel-doc-2' } })))
    expect(text).toContain(en('specs.productDocs.checks.lineIn', { file: 'Requirements', line: 14 }))
    expect(text).toContain(en('specs.productDocs.checks.count', { count: 1, number: '1' }))
  })

  test('a result that lists only the first findings says how many there are, at its top and at its end', () => {
    const finding = { code: 'SPEC104', source: 'grammar' as const, severity: 'warning' as const, file: 'requirements' as const, line: 14, message: 'x', id: 'o-0', text: 'x', underlined: false }
    checksStore.update('panel-doc-3', { ...EMPTY_CHECKS_VIEW, status: 'ready', kind: 'requirements', findings: Array.from({ length: 1000 }, (_, i) => ({ ...finding, id: `o-${i}` })), omitted: 80_203 })
    const text = textOf(render(createElement(ChecksPanel, { ctx: { documentId: 'panel-doc-3' } })))
    expect(text).toContain('81,203 findings')
    expect(text).toContain('80,203 more findings are not listed.')
  })
})
