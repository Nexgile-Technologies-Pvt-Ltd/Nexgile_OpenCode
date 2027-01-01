import { describe, expect, it } from 'bun:test'
import { Editor } from '../src/screen/editor'
import type { Key, KeyName } from '../src/screen/keys'

const key = (name: KeyName, more: Partial<Key> = {}): Key => ({ name, text: '', ...more })
const ctrl = (text: string): Key => ({ name: 'text', text, ctrl: true })
const type = (editor: Editor, text: string) => editor.key({ name: 'text', text })

describe('the box a message is written in', () => {
  it('goes and deletes by signs and by words, as a shell does', () => {
    const editor = new Editor()
    type(editor, 'repair the 👨‍👩‍👧‍👦 test')
    editor.key(key('left', { ctrl: true }))
    editor.key(key('backspace'))
    editor.key(key('backspace'))
    expect(editor.text).toBe('repair the test')
    editor.key(ctrl('w'))
    expect(editor.text).toBe('repair test')
    editor.key(ctrl('y'))
    expect(editor.text).toBe('repair the test')
    editor.key(ctrl('a'))
    editor.key(ctrl('k'))
    expect(editor.isEmpty).toBe(true)
  })

  it('joins an accent that comes after its letter', () => {
    const editor = new Editor()
    type(editor, 'e')
    type(editor, '\u0301')
    editor.key(key('backspace'))
    expect(editor.text).toBe('')
  })

  it('goes through lines, and from the first one on through what was written before', () => {
    const editor = new Editor(['first', 'second'])
    type(editor, 'now')
    editor.key(key('newline'))
    type(editor, 'here')
    editor.key(key('up'))
    expect(editor.cursor).toBe(3)
    editor.key(key('up'))
    expect(editor.text).toBe('second')
    editor.key(key('up'))
    editor.key(key('up'))
    expect(editor.text).toBe('first')
    editor.key(key('down'))
    editor.key(key('down'))
    expect(editor.text).toBe('now\nhere')
  })

  it('shows a long pasted text as one word, sends it whole, and deletes it as one', () => {
    const editor = new Editor()
    const long = Array.from({ length: 340 }, (_, i) => `line ${i}`).join('\n')
    type(editor, 'See ')
    editor.key(key('paste', { text: long }))
    expect(editor.text).toBe('See [Pasted text 1, 340 lines]')
    expect(editor.whole).toBe(`See ${long}`)
    editor.key(key('backspace'))
    expect(editor.text).toBe('See ')
    editor.key(key('paste', { text: 'short\ntext\x1b[2J' }))
    expect(editor.text).toBe('See short\ntext')
  })

  it('says where the cursor stands, also at the edge and beside wide signs', () => {
    const editor = new Editor()
    type(editor, '漢字漢')
    expect(editor.view(5)).toEqual({ lines: ['漢字', '漢'], row: 1, column: 2 })
    editor.clear()
    type(editor, 'abcde')
    expect(editor.view(5)).toEqual({ lines: ['abcde', ''], row: 1, column: 0 })
    editor.key(key('left'))
    expect(editor.view(5)).toEqual({ lines: ['abcde'], row: 0, column: 4 })
  })
})
