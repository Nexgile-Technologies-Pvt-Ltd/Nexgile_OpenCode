/**
 * EDT-5's paste transforms (`smart-paste.ts`): what counts as Markdown and as code, the slices they make, and what a
 * paste of each leaves in the document's Markdown, applied as ProseMirror applies a paste (`replaceSelection`). The
 * plugin's event handling (Ctrl+Shift+V, Suggesting, code blocks) runs on a fake view; the browser test pastes for real.
 */
import { describe, expect, test } from 'bun:test'
import { N, parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { Fragment, Slice } from '@tiptap/pm/model'
import { EditorState, TextSelection, type Plugin, type Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { withoutImages } from '../extensions'
import { codeFromClipboard, codeOfHtml, fenceLanguage, type ClipboardLike } from '../pasted-code'
import { joinListsBelow, looksLikeMarkdown, markdownSlice, pasteBesideItem, pasteInPlan, pasteTasksInQuote, pasteTransaction, smartPastePlugin, smartPasteSlice } from '../smart-paste'
import { deleteInTasks } from '../task-ids'

const schema = specSchema('design')

function clipboard(data: Record<string, string>): ClipboardLike {
  return { types: Object.keys(data), getData: type => data[type] ?? '' }
}

/** A document of `markdown` with the caret at `at` (a function of the document, for positions past its start). */
function stateOf(markdown: string, at: number | ((state: EditorState) => number)): EditorState {
  const doc = schema.nodeFromJSON(parseSpecMarkdown(markdown, 'design').doc)
  const state = EditorState.create({ schema, doc })
  const pos = typeof at === 'number' ? at : at(state)
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

/** The Markdown after pasting `data` into `markdown` at `at` (the default paste when the smart paste leaves it). */
function pasted(markdown: string, at: number | ((state: EditorState) => number), data: Record<string, string>): string | null {
  const state = stateOf(markdown, at)
  const slice = smartPasteSlice(clipboard(data), schema)
  if (!slice) return null
  return serializeSpecDoc(state.apply(state.tr.replaceSelection(slice)).doc)
}

const VSCODE_HTML = '<meta charset="utf-8"><div style="color: #d4d4d4;background-color: #1e1e1e;font-family: Consolas, \'Courier New\', monospace;font-weight: normal;font-size: 14px;line-height: 19px;white-space: pre;"><div><span style="color: #569cd6;">const</span><span> limit = </span><span style="color: #b5cea8;">100</span></div><div><span>export</span><span> {}</span></div></div>'
const vscode = (text: string, mode: string) => ({ 'text/plain': text, 'text/html': VSCODE_HTML, 'vscode-editor-data': JSON.stringify({ version: 1, isFromEmptySelection: false, multicursorText: null, mode }) })

describe('looksLikeMarkdown', () => {
  test('block syntax at the start of a line: headings, lists, task lines, quotes, fences, tables', () => {
    for (const text of ['# Title', 'intro\n## Part', '- one\n- two', '* one', '+ one', '1. first', '2) second', '- [ ] 1. Task', '> quoted', '```\ncode\n```', '~~~', '| a | b |\n| --- | --- |\n| 1 | 2 |', '   - indented three']) {
      expect(looksLikeMarkdown(text)).toBe(true)
    }
  })

  test('inline syntax that plain text rarely holds: bold, italics, code, links, highlights, strike', () => {
    for (const text of ['some **bold** text', 'run `bun test`', 'see [docs](https://x.test)', 'a ==marked== word', '~~old~~ new', '__strong__', 'an *italic* word', 'an _italic_ word', '(_aside_)']) expect(looksLikeMarkdown(text)).toBe(true)
  })

  test('ordinary text is not Markdown: sentences, snake_case, sums, prices, hashtags, one star', () => {
    for (const text of ['', '   ', 'Just a sentence.', 'Line one\nLine two', 'use snake_case_names here', 'a * b * c', '2 + 2 = 4', 'Costs $5 - $10', '#hashtag', '    four spaces in', 'x == y', '1.5 KB', '-1 degrees', '** not bold **', 'file_name_here.ts', '2*3*4', 'a_b']) {
      expect(looksLikeMarkdown(text)).toBe(false)
    }
  })
})

describe('Markdown pasted as plain text', () => {
  test('a Markdown list gives a list, in an empty document and after a paragraph', () => {
    expect(pasted('\n', 1, { 'text/plain': '- one\n- two\n' })).toBe('- one\n- two\n')
    expect(pasted('Intro\n', s => s.doc.firstChild!.nodeSize - 1, { 'text/plain': '- one\n- two' })).toBe('Intro\n\n- one\n- two\n')
  })

  test('headings, an ordered list, a fence, a quote and a table become their blocks', () => {
    const text = '## Limits\n\n1. first\n2. second\n\n```ts\nconst a = 1\n```\n\n> note\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n'
    expect(pasted('\n', 1, { 'text/plain': text })).toBe(text)
  })

  test('one paragraph of inline Markdown joins the paragraph the caret is in', () => {
    expect(pasted('abcd\n', 3, { 'text/plain': 'with **bold**, `code` and ==marked==' })).toBe('abwith **bold**, `code` and ==marked==cd\n')
  })

  test('blocks pasted mid-paragraph split it: its start, the blocks, its end', () => {
    expect(pasted('abcd\n', 3, { 'text/plain': '# Title\n\nbody' })).toBe('ab\n\n# Title\n\nbodycd\n')
    expect(pasted('abcd\n', 3, { 'text/plain': '```\nx\n```' })).toBe('ab\n\n```\nx\n```\n\ncd\n')
  })

  test('blocks pasted over a section take its heading away too, and leave no empty one above them', () => {
    const over = (from: string, to: string, markdown: string) => {
      const state = stateOf('# T\n\nIntro\n\n## B\n\nText\n\n- a\n- b\n', 1)
      const at = (text: string) => {
        let found = -1
        state.doc.descendants((node, pos) => {
          if (node.isText && node.text === text) found = pos
        })
        return found
      }
      const selected = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at(from), at(to) + to.length)))
      return serializeSpecDoc(selected.apply(pasteTransaction(selected, markdownSlice(markdown, schema)!)).doc)
    }
    expect(over('B', 'Text', '## New\n\nHello\n')).toBe('# T\n\nIntro\n\n## New\n\nHello\n\n- a\n- b\n')
    expect(over('B', 'b', '## New\n\n- x\n')).toBe('# T\n\nIntro\n\n## New\n\n- x\n')
    expect(over('B', 'a', '| x |\n| --- |\n| y |\n')).toStartWith('# T\n\nIntro\n\n| x |')
    // text that joins the heading keeps it, and so does what of the heading was not selected
    expect(over('B', 'Text', '**Bold** words\n')).toBe('# T\n\nIntro\n\n## **Bold** words\n\n- a\n- b\n')
  })

  test('task lines pasted into a tasks document are tasks', () => {
    const tasks = specSchema('tasks')
    const slice = markdownSlice('- [ ] 1. Build it\n- [x] 2. Ship it', tasks)!
    expect(slice.content.firstChild?.type.name).toBe(N.specTaskList)
    expect(slice.content.firstChild?.childCount).toBe(2)
  })

  test('CRLF text reads as LF text', () => {
    expect(pasted('\n', 1, { 'text/plain': '- one\r\n- two\r\n' })).toBe('- one\n- two\n')
  })

  test('text that is not Markdown, and HTML from a page, are left to the editor’s own paste', () => {
    expect(smartPasteSlice(clipboard({ 'text/plain': 'Just a sentence.\nAnother one.' }), schema)).toBeNull()
    expect(smartPasteSlice(clipboard({ 'text/plain': '- one', 'text/html': '<ul><li>one</li></ul>' }), schema)).toBeNull()
  })

  test('a link with an unsafe href is pasted as its text', () => {
    expect(pasted('\n', 1, { 'text/plain': '- [bad](javascript:alert(1)) and [good](https://x.test)' })).toBe('- bad and [good](https://x.test)\n')
  })

  test('Markdown over the codec’s limit gives no slice (the size guard refuses the paste before)', () => {
    expect(markdownSlice('- a\n'.repeat(200_000), schema)).toBeNull()
  })
})

describe('pasted in a task of a plan', () => {
  const tasks = specSchema('tasks')
  const PLAN = '- [ ] 1. Table\n  - Make it\n  - _Requirements: 1.1_\n- [x] 2. Merge\n  - [ ] 2.1 Test\n'
  /** The plan with everything from the start of `from` to the end of `to` marked; the same text twice: a caret behind it. */
  const marked = (markdown: string, from: string, to = from, caret = false) => {
    const doc = tasks.nodeFromJSON(parseSpecMarkdown(markdown, 'tasks').doc)
    const at = (text: string) => {
      let found = -1
      doc.descendants((node, pos) => {
        if (node.isText && node.text!.includes(text)) found = pos + node.text!.indexOf(text)
      })
      return found
    }
    const end = at(to) + to.length
    const state = EditorState.create({ schema: tasks, doc })
    return state.apply(state.tr.setSelection(TextSelection.create(doc, caret ? end : at(from), end)))
  }
  const behind = (markdown: string, text: string) => marked(markdown, text, text, true)
  const paste = (state: EditorState, slice: Slice) => serializeSpecDoc(state.apply(pasteTransaction(state, slice)).doc)
  const copied = (markdown: string, from: string, to: string) => marked(markdown, from, to).selection.content()

  test('what stands below the task stays with it: the tasks that were copied do not get its requirements', () => {
    const others = copied('- [ ] 1. Alpha\n  - its line\n- [ ] 2. B\n', 'Alpha', 'B')
    expect(paste(behind(PLAN, 'Table'), others)).toBe('- [ ] 1. TableAlpha\n  - Make it\n  - _Requirements: 1.1_\n  - its line\n- [ ] 2. B\n- [x] 2. Merge\n  - [ ] 2.1 Test\n')
  })

  test('whole tasks of Markdown stand beside the task: behind it and what is its own, before it from the start of its text', () => {
    const two = markdownSlice('- [ ] 3. A\n- [ ] 4. B', tasks)!
    const NEW = '- [ ] 3. A\n- [ ] 4. B\n'
    const [first, second] = ['- [ ] 1. Table\n  - Make it\n  - _Requirements: 1.1_\n', '- [x] 2. Merge\n  - [ ] 2.1 Test\n']
    for (const at of ['Table', 'Tab', 'Make']) expect(paste(behind(PLAN, at), two)).toBe(first + NEW + second)
    expect(paste(behind(PLAN, 'Test'), two)).toBe(PLAN + NEW)
    const start = marked(PLAN, 'Merge')
    expect(paste(start.apply(start.tr.setSelection(TextSelection.create(start.doc, start.selection.from))), two)).toBe(first + NEW + second)
    // over the words of a task: they take its place
    expect(paste(marked(PLAN, 'Test'), two)).toBe(`${PLAN.replace('  - [ ] 2.1 Test\n', '')}${NEW}`)
  })

  test('cut and pasted back, a plan is what it was; over other tasks, theirs go with them', () => {
    const state = marked(PLAN, 'Table', 'Test')
    const slice = state.selection.content()
    let after = state
    expect(deleteInTasks(state, tr => (after = state.apply(tr)), -1)).toBe(true)
    expect(serializeSpecDoc(after.doc)).toBe('- [ ] 1. \n  - _Requirements: 1.1_\n')
    expect(paste(after, slice)).toBe(PLAN)
    expect(paste(state, slice)).toBe(PLAN)
    expect(paste(marked(PLAN, 'Merge', 'Test'), copied('- [ ] 1. A\n  - _Requirements: 9_\n- [ ] 2. B\n', 'A', 'B'))).toBe('- [ ] 1. Table\n  - Make it\n  - _Requirements: 1.1_\n- [x] 2. A\n  - _Requirements: 9_\n- [ ] 2. B\n')
  })

  test('on an empty line with requirements they take its place, and the requirements stay', () => {
    expect(paste(marked(PLAN, 'Table').apply(marked(PLAN, 'Table').tr.deleteSelection()), markdownSlice('- [ ] 3. A\n- [ ] 4. B', tasks)!)).toBe('- [ ] 3. A\n  - Make it\n  - _Requirements: 1.1_\n- [ ] 4. B\n- [x] 2. Merge\n  - [ ] 2.1 Test\n')
  })

  test('in the middle of a text its second half, and what stands below, come behind what is pasted', () => {
    // cut from the first task into a detail, and into another task, and put back
    for (const [from, to] of [['ble', 'Mak'], ['ble', 'Mer'], ['able', 'Te'], ['rge', 'Te']] as const) {
      const state = marked(PLAN, from, to)
      const slice = state.selection.content()
      let cut = state.apply(state.tr.deleteSelection())
      deleteInTasks(state, tr => (cut = state.apply(tr)), -1)
      expect(paste(cut, slice)).toBe(PLAN)
    }
    // a task with a detail, and no other task: what stands below stays below
    expect(paste(behind(PLAN, 'Table'), copied('- [ ] 1. Alpha\n  - its line\n', 'Alpha', 'its line'))).toBe('- [ ] 1. TableAlpha\n  - its line\n  - Make it\n  - _Requirements: 1.1_\n- [x] 2. Merge\n  - [ ] 2.1 Test\n')
  })

  test('one task is its words, and a task without lines of its own takes them as before', () => {
    expect(pasteInPlan(behind(PLAN, 'Table'), copied(PLAN, 'Merge', 'Merge'))).toBeNull()
    expect(pasteInPlan(behind(PLAN, 'Test'), copied(PLAN, 'Merge', 'Test'))).toBeNull()
    expect(pasteInPlan(behind(PLAN, 'Make'), copied(PLAN, 'Merge', 'Test'))).toBeNull()
  })
})

describe('pasted in an item of a list', () => {
  const requirements = specSchema('requirements')
  /** `markdown` with the caret behind the first `text`, or over it. */
  const caret = (markdown: string, text: string, over = false) => {
    const doc = requirements.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc)
    let end = 0
    doc.descendants((node, pos) => {
      if (end === 0 && node.isText && node.text!.includes(text)) end = pos + node.text!.indexOf(text) + text.length
    })
    const state = EditorState.create({ schema: requirements, doc })
    return state.apply(state.tr.setSelection(TextSelection.create(doc, over ? end - text.length : end, end)))
  }
  const after = (state: EditorState, text: string) => serializeSpecDoc(state.apply(pasteTransaction(state, markdownSlice(text, requirements)!)).doc)
  const CRITERIA = '### Requirement 1\n\n1. one\n2. two\n3. three\n'
  const SECTION = '### Requirement 2\n\n1. new\n'

  test('a requirement pasted behind the last criterion of another stands on its own, not inside that criterion', () => {
    expect(after(caret(CRITERIA, 'three'), SECTION)).toBe(`${CRITERIA}\n${SECTION}`)
    // Enter first: the empty item gives its place
    const state = caret(CRITERIA, 'three')
    expect(after(state.apply(state.tr.split(state.selection.from, 2)), SECTION)).toBe(`${CRITERIA}\n${SECTION}`)
  })

  test('a section pasted further up goes between the halves of the list, and of a text the caret is in', () => {
    expect(after(caret(CRITERIA, 'two'), '### Requirement 2\n\nText\n')).toBe('### Requirement 1\n\n1. one\n2. two\n\n### Requirement 2\n\nText\n\n1. three\n')
    expect(after(caret(CRITERIA, 'tw'), SECTION)).toBe('### Requirement 1\n\n1. one\n2. tw\n\n### Requirement 2\n\n1. new\n2. o\n3. three\n')
    expect(after(caret('1. one\n   - in it\n', 'one'), '### Requirement 2\n')).toBe('1. one\n   - in it\n\n### Requirement 2\n')
  })

  test('what comes before the heading belongs to the item, or to its list', () => {
    expect(after(caret(CRITERIA, 'three'), `, and *more*\n\n${SECTION}`)).toBe(`### Requirement 1\n\n1. one\n2. two\n3. three, and *more*\n\n${SECTION}`)
    expect(after(caret(CRITERIA, 'three'), `4. four\n\n${SECTION}`)).toBe(`${CRITERIA}4. four\n\n${SECTION}`)
  })

  test('cut from a list into the section below it and put back: the words stand in their order, the second half of a text behind all of them', () => {
    const markdown = '## Rules\n\n- one\n- two\n  - in two\n- three\n\n1. first\n   - in it\n\n## Not part of this\n\n- an *order* of a firm\n\n```ts\nrun(a)\n```\n'
    const doc = requirements.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc)
    const places: number[] = []
    doc.descendants((node, pos) => {
      if (node.isTextblock) for (let at = 0; at <= node.content.size; at++) places.push(pos + 1 + at)
    })
    const words = (node: typeof doc) => node.textBetween(0, node.content.size, '', ' ').replaceAll('\n', '')
    const wrong: string[] = []
    let tries = 0
    for (const from of places) {
      for (const to of places) {
        if (to <= from) continue
        // behind a whole text with a list below it, a section comes after that list: whose it is nobody can say any more
        const $to = doc.resolve(to)
        if ($to.parentOffset === $to.parent.content.size && $to.index(-1) + 1 < $to.node(-1).childCount && $to.depth > 1) continue
        tries++
        const state = EditorState.create({ schema: requirements, doc, selection: TextSelection.create(doc, from, to) })
        const cut = state.apply(state.tr.deleteSelection())
        const back = cut.apply(pasteTransaction(cut, state.selection.content()))
        back.doc.check()
        if (words(back.doc) !== words(doc) || words(back.doc.cut(0, back.selection.from)) !== words(doc.cut(0, to))) wrong.push(`${doc.textBetween(from, to, '|')}: ${words(back.doc)}`)
      }
    }
    expect(tries).toBeGreaterThan(3000)
    expect(wrong).toEqual([])
  })

  test('a heading and half a list cut and pasted back: one list again, whose numbers go on; also the list around it', () => {
    const plugin = smartPastePlugin()
    const back = (markdown: string, from: string, to: string, kind: 'requirements' | 'tasks' = 'requirements', meta = 'paste') => {
      const schema = specSchema(kind)
      const doc = schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc)
      const at = (text: string) => {
        let found = -1
        doc.descendants((node, pos) => {
          if (found < 0 && node.isText && node.text!.includes(text)) found = pos + node.text!.indexOf(text)
        })
        return found
      }
      const state = EditorState.create({ schema, doc, plugins: [plugin], selection: TextSelection.create(doc, at(from), at(to) + to.length) })
      const cut = state.apply(state.tr.deleteSelection())
      return serializeSpecDoc(cut.applyTransaction(pasteTransaction(cut, state.selection.content()).setMeta(meta, true)).state.doc)
    }
    const criteria = '#### Acceptance Criteria\n\n1. one is paid\n2. two\n3. three\n'
    expect(back(criteria, 'Criteria', 'one is')).toBe(criteria)
    expect(back(criteria, 'Criteria', 'one is paid')).toBe(criteria)
    const nested = '## Rules\n\n- one\n  - in one\n  - too\n- two\n'
    expect(back(nested, 'les', 'in o')).toBe(nested)
    // a cut that ends in a nested list leaves an item there without words of its own
    const deep = '# Rules\n\n- one\n  - in one\n  - too\n    - far in\n- two\n'
    expect(back(deep, 'les', 'far')).toBe(deep)
    const plan = '# Plan\n\n- [ ] 1. Table\n  - Make it\n- [x] 2. Merge\n'
    expect(back(plan, 'an', 'Tab', 'tasks')).toBe(plan)
    // another change than a paste joins nothing
    expect(back(criteria, 'Criteria', 'one is', 'requirements', 'other')).toContain('\n\n1. one is paid\n\n1. two\n')
    // lists of another kind or with another sign are two in Markdown as well
    const state = caret('- a\n\n* b\n\n1. c\n', 'a')
    expect(joinListsBelow(state)).toBeNull()
    expect(joinListsBelow(caret('- a\n\n* b\n\n1. c\n', 'b'))).toBeNull()
  })

  test('tasks pasted in a quote come behind it, where Markdown reads them as tasks; the words around them keep their order', () => {
    const plan = '- [ ] 1. Table\n  - Make it\n- [x] 2. Merge'
    const whole = markdownSlice(plan, requirements)!
    const put = (state: EditorState, slice: Slice) => serializeSpecDoc(pasteTransaction(state, slice).doc)
    expect(put(caret('> A quote of two\n\nbelow\n', 'two'), whole)).toBe(`> A quote of two\n\n${plan}\n\nbelow\n`)
    expect(put(caret('> A quote of two\n\nbelow\n', 'A '), whole)).toBe(`> A\n\n${plan}\n\n> quote of two\n\nbelow\n`)
    // copied from the middle of the first task to the middle of the last one
    const copied = caret('- [ ] 1. Table\n  - Make it\n- [x] 2. Merge\n', 'Ta')
    const open = copied.doc.slice(copied.selection.from, copied.doc.content.size - 4, true)
    expect(put(caret('> A quote of two\n>\n> more\n\nbelow\n', 'qu'), open)).toBe('> A quble\n\n  - Make it\n- [x] 2. Merote of two\n\n> more\n\nbelow\n')
    // one task is a few words, and another place is not a quote
    expect(put(caret('> A quote\n', 'qu'), new Slice(Fragment.from(open.content.firstChild!.copy(Fragment.from(open.content.firstChild!.firstChild!))), 2, 2))).toBe('> A qubleote\n')
    expect(pasteTasksInQuote(caret('A text\n', 'text'), whole)).toBeNull()
    expect(pasteTasksInQuote(caret('> A quote\n', 'quote'), markdownSlice('## Rules\n\n- a', requirements)!)).toBeNull()
  })

  test('whole blocks pasted into the middle of an item: its second half stands below them, with what was under it', () => {
    const into = caret('1. one two\n   - in it\n2. three\n', 'one')
    expect(after(into, `, and *more*\n\n- a\n- b\n\n## Next\n`)).toBe('1. one, and *more*\n   - a\n   - b\n\n## Next\n\ntwo\n\n- in it\n\n1. three\n')
  })

  test('items of a list of the same kind come after the item, not as a list inside it', () => {
    expect(after(caret(CRITERIA, 'three'), '4. four\n5. five\n')).toBe(`${CRITERIA}4. four\n5. five\n`)
    const state = caret(CRITERIA, 'three')
    expect(after(state.apply(state.tr.split(state.selection.from, 2)), '4. four\n')).toBe(`${CRITERIA}4. four\n`)
    expect(after(caret('- a\n  - in a\n- b\n', 'in a'), '- new\n')).toBe('- a\n  - in a\n  - new\n- b\n')
    // bullets under a criterion are its own list
    expect(after(caret('1. one\n', 'one'), '- a\n- b\n')).toBe('1. one\n   - a\n   - b\n')
  })

  test('over the only item of a list, a section takes the list away', () => {
    expect(after(caret('Intro\n\n1. one\n', 'one', true), SECTION)).toBe(`Intro\n\n${SECTION}`)
  })

  test('the caret comes behind the last text that was pasted', () => {
    const state = caret(CRITERIA, 'two')
    const { selection } = state.apply(pasteTransaction(state, markdownSlice(SECTION, requirements)!))
    expect(selection.$from.parent.textContent).toBe('new')
    expect(selection.$from.parentOffset).toBe(3)
  })

  test('a section copied from a page or from the editor (HTML) is put there too', () => {
    const state = caret(CRITERIA, 'three')
    const empty = state.apply(state.tr.split(state.selection.from, 2))
    const copied = caret(`${SECTION}`, 'new')
    // as ProseMirror reads its own clipboard: open at both ends
    const slice = copied.doc.slice(1, copied.selection.from)
    expect([slice.openStart, slice.openEnd]).toEqual([1, 3])
    const beside = pasteBesideItem(empty, slice)
    expect(serializeSpecDoc(empty.apply(beside!).doc)).toBe(`${CRITERIA}\n${SECTION}`)
    // behind a text, the first text of an open slice joins it, as anywhere
    expect(pasteBesideItem(state, slice)).toBeNull()
    expect(pasteBesideItem(caret('Text\n', 'Text'), slice)).toBeNull()
  })
})

describe('code copied from an editor', () => {
  test('VS Code: a fenced block with its language', () => {
    expect(pasted('\n', 1, vscode('const limit = 100\nexport {}\n', 'typescript'))).toBe('```typescript\nconst limit = 100\nexport {}\n```\n')
    expect(pasted('\n', 1, vscode('<X />\n<Y />', 'typescriptreact'))).toBe('```tsx\n<X />\n<Y />\n```\n')
  })

  test('VS Code’s plaintext, or a language the fence cannot hold, gives a fence without one', () => {
    expect(pasted('\n', 1, vscode('a\nb', 'plaintext'))).toBe('```\na\nb\n```\n')
    expect(pasted('\n', 1, vscode('a\nb', 'x`y'))).toBe('```\na\nb\n```\n')
    expect(pasted('\n', 1, { 'text/plain': 'a\nb', 'vscode-editor-data': '{not json' })).toBe('```\na\nb\n```\n')
  })

  test('one line of code is inline code in the paragraph', () => {
    expect(pasted('Use  here\n', 5, vscode('rateLimit', 'typescript'))).toBe('Use `rateLimit` here\n')
  })

  test('code holding a fence gets a longer fence; CRLF becomes LF', () => {
    expect(pasted('\n', 1, vscode('```\ninner\n```', 'markdown2'))).toBe('````markdown2\n```\ninner\n```\n````\n')
    expect(pasted('\n', 1, vscode('a\r\nb\r\n', 'python'))).toBe('```python\na\nb\n```\n')
  })

  test('Markdown copied from VS Code is read as Markdown, not shown as code', () => {
    expect(pasted('\n', 1, vscode('# Title\n\n- one\n', 'markdown'))).toBe('# Title\n\n- one\n')
  })

  test('code from a code block mid-paragraph splits the paragraph', () => {
    expect(pasted('abcd\n', 3, vscode('x\ny', 'go'))).toBe('ab\n\n```go\nx\ny\n```\n\ncd\n')
  })

  test('HTML whose one root is a <pre> or a monospace element (JetBrains, VS Code without its data)', () => {
    expect(codeOfHtml('<html><body><!--StartFragment--><pre style="font-family:\'JetBrains Mono\',monospace;">x\ny</pre><!--EndFragment--></body></html>')).toEqual({ language: '' })
    expect(codeOfHtml(VSCODE_HTML)).toEqual({ language: '' })
    expect(codeOfHtml('<pre><code class="language-rust">fn main() {}</code></pre>')).toEqual({ language: 'rust' })
    expect(pasted('\n', 1, { 'text/plain': 'x\ny', 'text/html': '<pre>x\ny</pre>' })).toBe('```\nx\ny\n```\n')
  })

  test('HTML of a page is not code: a paragraph, a <pre> with more after it, a sans-serif root', () => {
    expect(codeOfHtml('<p>Hello</p>')).toBeNull()
    expect(codeOfHtml('<pre>x</pre><p>after</p>')).toBeNull()
    expect(codeOfHtml('<div style="font-family: Inter, sans-serif">text</div>')).toBeNull()
    expect(codeOfHtml('plain text')).toBeNull()
    expect(codeOfHtml('<pre><pre>nested</pre></pre>')).toEqual({ language: '' })
  })

  test('an empty clipboard text is not code', () => {
    expect(codeFromClipboard(clipboard({ 'text/plain': '  ', 'vscode-editor-data': '{"mode":"ts"}' }))).toBeNull()
  })

  test('fenceLanguage keeps safe names and maps VS Code’s', () => {
    expect(fenceLanguage('Python')).toBe('python')
    expect(fenceLanguage('shellscript')).toBe('sh')
    expect(fenceLanguage('c++')).toBe('c++')
    expect(fenceLanguage('a b')).toBe('')
    expect(fenceLanguage('x'.repeat(40))).toBe('')
  })
})

/** A fake view with the plugin, its state and a paste event: what ProseMirror calls. */
function fakeView(state: EditorState, editable = true) {
  const dispatched: Transaction[] = []
  const view = {
    state,
    editable,
    isDestroyed: false,
    pasted: [] as string[],
    dispatch(tr: Transaction) {
      view.state = view.state.apply(tr)
      dispatched.push(tr)
    },
    someProp() {
      return undefined
    },
    pasteText(text: string) {
      view.pasted.push(text)
      return true
    },
  }
  return { view, dispatched }
}

type Props = {
  handlePaste: (view: EditorView, event: ClipboardEvent, slice?: Slice) => boolean
  handleDOMEvents: { keydown: (view: EditorView, event: KeyboardEvent) => boolean; keyup: (view: EditorView, event: KeyboardEvent) => boolean; paste: (view: EditorView, event: ClipboardEvent) => boolean }
}
const propsOf = (plugin: Plugin) => plugin.props as unknown as Props
const pasteEvent = (data: Record<string, string>) => ({ clipboardData: { types: Object.keys(data), getData: (type: string) => data[type] ?? '' } }) as unknown as ClipboardEvent
const key = (init: Partial<KeyboardEvent>) => ({ shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, key: '', code: '', ...init }) as KeyboardEvent

describe('the plugin', () => {
  test('pastes Markdown and code in Editing, and dispatches one paste transaction', () => {
    const plugin = smartPastePlugin()
    const { view, dispatched } = fakeView(stateOf('\n', 1))
    expect(propsOf(plugin).handlePaste(view as unknown as EditorView, pasteEvent({ 'text/plain': '- a\n- b' }))).toBe(true)
    expect(dispatched).toHaveLength(1)
    expect(serializeSpecDoc(view.state.doc)).toBe('- a\n- b\n')
  })

  test('pictures of pasted Markdown, of which only the addresses came, are said to be left out', () => {
    let said = 0
    const plugin = smartPastePlugin({ onPicturesLeftOut: () => (said += 1) })
    const paste = (text: string) => {
      const { view } = fakeView(stateOf('\n', 1))
      // the page's own transform of a paste takes the pictures out
      view.someProp = ((_name: string, use: (transform: (slice: Slice) => Slice) => void) => use(slice => new Slice(withoutImages(slice.content), slice.openStart, slice.openEnd))) as typeof view.someProp
      propsOf(plugin).handlePaste(view as unknown as EditorView, pasteEvent({ 'text/plain': text }))
      return serializeSpecDoc(view.state.doc)
    }
    expect(paste('**Before** ![a plan](https://pictures.test/plan.png) after')).toBe('**Before**  after\n')
    expect(said).toBe(1)
    paste('**Before** and after')
    expect(said).toBe(1)
  })

  test('a smart paste is no `uiEvent: paste`, so TipTap’s paste rules do not read an escaped `\\*\\*` as bold', () => {
    const plugin = smartPastePlugin()
    const { view, dispatched } = fakeView(stateOf('\n', 1))
    propsOf(plugin).handlePaste(view as unknown as EditorView, pasteEvent({ 'text/plain': '# Title with \\*\\*stars\\*\\*' }))
    expect(dispatched[0]!.getMeta('uiEvent')).toBeUndefined()
    expect(dispatched[0]!.getMeta('paste')).toBe(true)
    expect(view.state.doc.firstChild?.textContent).toBe('Title with **stars**')
  })

  test('Ctrl+Shift+V and Cmd+Shift+V paste the text ProseMirror read as it is, never as Markdown or code, without paste rules', () => {
    const plainText = (text: string) => new Slice(Fragment.from(schema.nodes[N.paragraph]!.create(null, schema.text(text))), 1, 1)
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      const plugin = smartPastePlugin({ fallbackDelayMs: 1_000_000 })
      const { view, dispatched } = fakeView(stateOf('\n', 1))
      propsOf(plugin).handleDOMEvents.keydown(view as unknown as EditorView, key({ key: 'Shift', shiftKey: true }))
      propsOf(plugin).handleDOMEvents.keydown(view as unknown as EditorView, key({ key: 'V', code: 'KeyV', shiftKey: true, ...modifier }))
      propsOf(plugin).handleDOMEvents.paste(view as unknown as EditorView, pasteEvent({}))
      expect(propsOf(plugin).handlePaste(view as unknown as EditorView, pasteEvent({ 'text/plain': '## **x**' }), plainText('## **x**'))).toBe(true)
      expect(dispatched).toHaveLength(1)
      expect(dispatched[0]!.getMeta('uiEvent')).toBeUndefined()
      expect(serializeSpecDoc(view.state.doc)).toBe('\\## \\*\\*x\\*\\*\n')
      // Shift let go: the next paste is smart again
      propsOf(plugin).handleDOMEvents.keyup(view as unknown as EditorView, key({ key: 'Shift' }))
      expect(propsOf(plugin).handlePaste(view as unknown as EditorView, pasteEvent(vscode('a\nb', 'ts')), Slice.empty)).toBe(true)
      expect(view.state.doc.lastChild?.type.name).toBe(N.specCodeBlock)
    }
  })

  test('Shift+Insert is an ordinary paste, as ProseMirror reads it', () => {
    const plugin = smartPastePlugin()
    const { view } = fakeView(stateOf('\n', 1))
    propsOf(plugin).handleDOMEvents.keydown(view as unknown as EditorView, key({ key: 'Insert', shiftKey: true }))
    expect(propsOf(plugin).handlePaste(view as unknown as EditorView, pasteEvent({ 'text/plain': '# T' }))).toBe(true)
  })

  test('where the browser does not paste on Cmd+Shift+V, the clipboard’s text goes through the editor’s own paste, as plain text', async () => {
    const plugin = smartPastePlugin({ fallbackDelayMs: 1, readClipboardText: async () => '# not a heading' })
    const { view } = fakeView(stateOf('\n', 1))
    // as ProseMirror's pasteText does: its paste logic with the text only, and an event without clipboard data
    let handled: boolean | undefined
    view.pasteText = (text: string) => {
      view.pasted.push(text)
      handled = propsOf(plugin).handlePaste(view as unknown as EditorView, { clipboardData: null } as unknown as ClipboardEvent, new Slice(Fragment.from(schema.nodes[N.paragraph]!.create(null, schema.text(text))), 1, 1))
      return true
    }
    propsOf(plugin).handleDOMEvents.keydown(view as unknown as EditorView, key({ key: 'v', code: 'KeyV', shiftKey: true, metaKey: true }))
    propsOf(plugin).handleDOMEvents.keyup(view as unknown as EditorView, key({ key: 'Shift' }))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(view.pasted).toEqual(['# not a heading'])
    expect(handled).toBe(true)
    expect(serializeSpecDoc(view.state.doc)).toBe('\\# not a heading\n')
  })

  test('the clipboard is not read when the browser pasted, the editor is read-only, or reading fails', async () => {
    let reads = 0
    const read = async () => {
      reads++
      return 'x'
    }
    const pastedPlugin = smartPastePlugin({ fallbackDelayMs: 1, readClipboardText: read })
    const one = fakeView(stateOf('\n', 1))
    propsOf(pastedPlugin).handleDOMEvents.keydown(one.view as unknown as EditorView, key({ key: 'V', shiftKey: true, ctrlKey: true }))
    propsOf(pastedPlugin).handleDOMEvents.paste(one.view as unknown as EditorView, pasteEvent({}))
    const readOnlyPlugin = smartPastePlugin({ fallbackDelayMs: 1, readClipboardText: read })
    const two = fakeView(stateOf('\n', 1), false)
    propsOf(readOnlyPlugin).handleDOMEvents.keydown(two.view as unknown as EditorView, key({ key: 'V', shiftKey: true, ctrlKey: true }))
    const failing = smartPastePlugin({ fallbackDelayMs: 1, readClipboardText: () => Promise.reject(new Error('denied')) })
    const three = fakeView(stateOf('\n', 1))
    propsOf(failing).handleDOMEvents.keydown(three.view as unknown as EditorView, key({ key: 'V', shiftKey: true, ctrlKey: true }))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(reads).toBe(0)
    expect([one.view.pasted, two.view.pasted, three.view.pasted]).toEqual([[], [], []])
  })

  test('does nothing in a code block, while read-only, or without clipboard data', () => {
    const plugin = smartPastePlugin()
    const inCode = fakeView(stateOf('```\ncode\n```\n', 2))
    expect(propsOf(plugin).handlePaste(inCode.view as unknown as EditorView, pasteEvent({ 'text/plain': '# T' }))).toBe(false)
    const readOnly = fakeView(stateOf('\n', 1), false)
    expect(propsOf(plugin).handlePaste(readOnly.view as unknown as EditorView, pasteEvent({ 'text/plain': '# T' }))).toBe(false)
    expect(propsOf(plugin).handlePaste(readOnly.view as unknown as EditorView, { clipboardData: null } as unknown as ClipboardEvent)).toBe(false)
  })

  test('a paste over a selection that only begins or ends in a block of code, a diagram or a table is read like any other', () => {
    const plugin = smartPastePlugin()
    const over = (markdown: string, from: (doc: EditorState['doc']) => number, to: (doc: EditorState['doc']) => number) => {
      const state = stateOf(markdown, 1)
      const { view } = fakeView(state.apply(state.tr.setSelection(TextSelection.create(state.doc, from(state.doc), to(state.doc)))))
      expect(propsOf(plugin).handlePaste(view as unknown as EditorView, pasteEvent({ 'text/plain': '## Parts\n\n- a\n- b' }))).toBe(true)
      return serializeSpecDoc(view.state.doc)
    }
    const end = (doc: EditorState['doc']) => doc.content.size - 1
    // the hints and the diagram a template ends with, marked whole
    expect(over('# Title\n\nA hint.\n\n```mermaid\nflowchart LR\n```\n', () => 8, end)).toBe('# Title\n\n## Parts\n\n- a\n- b\n')
    expect(over('```sh\nls\n```\n\nText.\n', () => 1, end)).toBe('## Parts\n\n- a\n- b\n')
    expect(over('Text.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n', () => 1, doc => doc.content.size - 4)).toContain('## Parts\n\n- a\n- b\n')
  })

  test('does nothing in a table cell: the table’s own paste makes Markdown or code one line of the cell (EDT-4)', () => {
    const plugin = smartPastePlugin()
    const inCell = fakeView(stateOf('| a | b |\n| --- | --- |\n| 1 | 2 |\n', 3))
    expect(inCell.view.state.selection.$from.parent.type.name).toBe(N.specTableHeader)
    expect(propsOf(plugin).handlePaste(inCell.view as unknown as EditorView, pasteEvent({ 'text/plain': '- a\n- b' }))).toBe(false)
    expect(propsOf(plugin).handlePaste(inCell.view as unknown as EditorView, pasteEvent(vscode('a\nb', 'ts')))).toBe(false)
    expect(inCell.dispatched).toHaveLength(0)
  })
})
