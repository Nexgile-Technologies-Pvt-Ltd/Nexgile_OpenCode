/** DGN-5: the first words of a design: how they are kept, when they make the page, and how they come into its text without standing there twice. */
import { describe, expect, test } from 'bun:test'
import type { Editor } from '@tiptap/core'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import type { WordStorage } from '../../../shell/steady-storage'
import { areFirstWordsAsked, askFirstWords, endsWord, firstWordsOf, keepFirstWords, linesOf, linesWithCaret, putFirstWords, sentAt, type FirstWords } from '../first-words'

const schema = specSchema('system_design')
/** An open page with this text, as much of an editor as the words need. */
function pageOf(markdown: string) {
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'system_design').doc) })
  const sent: Transaction[] = []
  const editor = {
    get state() { return state },
    view: { dispatch: (tr: Transaction) => { sent.push(tr); state = state.apply(tr) } },
  } as unknown as Editor
  return {
    put: (words: FirstWords, caret = words.text.length) => putFirstWords(editor, words, caret),
    text: () => serializeSpecDoc(state.doc).trim(),
    /** The text of the paragraph with the caret, and where in it. */
    caret: () => { const { $from } = state.selection; return `${$from.parent.textContent.slice(0, $from.parentOffset)}|${$from.parent.textContent.slice($from.parentOffset)}` },
    isCaret: () => state.selection instanceof TextSelection && state.selection.empty,
    changes: () => sent.filter((tr) => tr.docChanged).length,
  }
}
const START = '*How it works inside.*\n\n## Overview\n\nWe keep\n\n## Parts\n\n*What it is made of.*'

describe('the words come into the page', () => {
  test('what was typed since takes the place of what the page began with, with the caret where it was', () => {
    const page = pageOf(START)
    page.put({ text: 'We keep the baskets for sixty days.', sent: 'We keep' }, 11)
    expect(page.text()).toBe('*How it works inside.*\n\n## Overview\n\nWe keep the baskets for sixty days.\n\n## Parts\n\n*What it is made of.*')
    expect([page.caret(), page.isCaret()]).toEqual(['We keep the| baskets for sixty days.', true])
  })
  test('nothing more was typed: the text stays as it is, and the caret goes to its end', () => {
    const page = pageOf(START)
    page.put({ text: 'We keep', sent: 'We keep' })
    expect([page.changes(), page.caret()]).toEqual([0, 'We keep|'])
  })
  test('lines are paragraphs, and a new line at the end waits for its words', () => {
    const page = pageOf(START)
    page.put({ text: 'We keep baskets.\n\nAnd orders.\n', sent: 'We keep' })
    expect(page.text()).toContain('## Overview\n\nWe keep baskets.\n\nAnd orders.')
    expect([page.caret(), page.isCaret()]).toEqual(['|', true])
    expect(page.text()).toContain('## Parts\n\n*What it is made of.*')
  })
  test('somebody else began a moment before: their words stay, and these come after them, in the same section', () => {
    const page = pageOf(START.replace('We keep', 'Written by Bo.'))
    page.put({ text: 'Written by Ann.', sent: 'Written by Ann.' })
    expect(page.text()).toBe('*How it works inside.*\n\n## Overview\n\nWritten by Bo.\n\nWritten by Ann.\n\n## Parts\n\n*What it is made of.*')
    expect(page.caret()).toBe('Written by Ann.|')
  })
  test('the answer that made the page was lost, and the words were sent again: they stand there once', () => {
    const page = pageOf(START.replace('We keep', 'Written by Bo.\n\nWe keep'))
    page.put({ text: 'We keep baskets', sent: 'We keep' })
    expect(page.text()).toContain('## Overview\n\nWritten by Bo.\n\nWe keep baskets\n\n## Parts')
  })
  test('words that were taken back leave the page as it is', () => {
    const page = pageOf(START.replace('We keep', 'Written by Bo.'))
    page.put({ text: '  ', sent: 'We keep' })
    expect(page.changes()).toBe(0)
    const own = pageOf(START)
    own.put({ text: '', sent: 'We keep' })
    expect(own.text()).not.toContain('We keep')
  })
  test('a page without a section, and one whose first section is empty', () => {
    const bare = pageOf('Some text.')
    bare.put({ text: 'More.', sent: null })
    expect(bare.text()).toBe('Some text.\n\nMore.')
    const empty = pageOf('## Overview\n\n## Parts')
    empty.put({ text: 'More.', sent: null })
    expect(empty.text()).toBe('## Overview\n\nMore.\n\n## Parts')
  })
  test('what looks like Markdown or HTML stays what was typed', () => {
    const page = pageOf(START)
    page.put({ text: '# <b>Fee</b> *is* 5', sent: 'We keep' })
    expect(page.caret()).toBe('# <b>Fee</b> *is* 5|')
  })
})

describe('the lines', () => {
  test('as the server makes paragraphs of them', () => {
    expect(linesOf(' one \r\n\n\ttwo\rthree\n')).toEqual(['one', 'two', 'three'])
    expect(linesOf(' \n ')).toEqual([])
  })
  test('the line with the caret keeps the space that was just typed', () => {
    expect(linesWithCaret('one two ', 8)).toEqual({ lines: ['one two '], at: { line: 0, offset: 8 } })
    expect(linesWithCaret('  one \ntwo  ', 4)).toEqual({ lines: ['one ', 'two'], at: { line: 0, offset: 2 } })
    expect(linesWithCaret('one\n\ntwo', 4)).toEqual({ lines: ['one', '', 'two'], at: { line: 1, offset: 0 } })
    expect(linesWithCaret('  one', 1)).toEqual({ lines: ['one'], at: { line: 0, offset: 0 } })
  })
  test('the lines that were sent are found one after another, or not at all', () => {
    expect(sentAt(['a', 'b', 'c'], ['b', 'c'])).toBe(1)
    expect(sentAt(['a', null, 'b', 'c '], ['b', 'c'])).toBe(2)
    expect([sentAt(['a', 'b'], ['b', 'c']), sentAt(['a'], []), sentAt([], ['a'])]).toEqual([-1, -1, -1])
  })
  test('a word ends with what comes after it', () => {
    expect(['We ', 'We\n', 'We. '].map(endsWord)).toEqual([true, true, true])
    expect(['We', ' ', '', 'We  '].map(endsWord)).toEqual([false, false, false, false])
  })
})

describe('kept with the tab', () => {
  const storage = (): WordStorage & { all: Map<string, string> } => {
    const all = new Map<string, string>()
    return { all, getItem: (key: string) => all.get(key) ?? null, setItem: (key: string, value: string) => void all.set(key, value), removeItem: (key: string) => void all.delete(key) } as WordStorage & { all: Map<string, string> }
  }
  test('for one person and one feature, until they are in the page', () => {
    const at = storage()
    keepFirstWords('ann.acme', 'f1', { text: 'We keep', sent: null }, at)
    expect(firstWordsOf('ann.acme', 'f1', at)).toEqual({ text: 'We keep', sent: null })
    expect([firstWordsOf('bo.acme', 'f1', at), firstWordsOf('ann.acme', 'f2', at)]).toEqual([null, null])
    keepFirstWords('ann.acme', 'f1', { text: 'We keep all', sent: 'We keep' }, at)
    expect(firstWordsOf('ann.acme', 'f1', at)).toEqual({ text: 'We keep all', sent: 'We keep' })
    keepFirstWords('ann.acme', 'f1', { text: ' ', sent: null }, at)
    expect(at.all.size).toBe(0)
  })
  test('something else in the storage is nothing', () => {
    const at = storage()
    keepFirstWords('ann.acme', 'f1', { text: 'x', sent: null }, at)
    const [key] = at.all.keys()
    for (const value of ['{', '[]', 'null', '{"text":4}', '{"text":""}']) {
      at.all.set(key!, value)
      expect([value, firstWordsOf('ann.acme', 'f1', at)]).toEqual([value, null])
    }
    at.all.set(key!, '{"text":"a","sent":7}')
    expect(firstWordsOf('ann.acme', 'f1', at)).toEqual({ text: 'a', sent: null })
  })
  test('who pressed Write it myself on the page of a feature is asked for once', () => {
    askFirstWords('f1')
    expect([areFirstWordsAsked('f1'), areFirstWordsAsked('f2')]).toEqual([true, false])
    askFirstWords(null)
    expect(areFirstWordsAsked('f1')).toBe(false)
  })
})
