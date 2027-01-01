import { describe, it, expect } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { getSchema, type Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { findSuggestionMatch } from '@tiptap/suggestion'
import { createSlashCommandItems, filterSlashCommandItems, isSlashCommandAt } from '../TiptapSlashMenu'
import { RICH_BLOCK_EDIT_EVENT } from '../rich-block-events'

setupI18n()

function createMockEditor() {
  const calls: string[] = []

  const chainApi = {
    focus: () => {
      calls.push('focus')
      return chainApi
    },
    setParagraph: () => {
      calls.push('setParagraph')
      return chainApi
    },
    toggleHeading: ({ level }: { level: number }) => {
      calls.push(`toggleHeading:${level}`)
      return chainApi
    },
    toggleBulletList: () => {
      calls.push('toggleBulletList')
      return chainApi
    },
    toggleOrderedList: () => {
      calls.push('toggleOrderedList')
      return chainApi
    },
    toggleTaskList: () => {
      calls.push('toggleTaskList')
      return chainApi
    },
    setBlockquote: () => {
      calls.push('setBlockquote')
      return chainApi
    },
    setHorizontalRule: () => {
      calls.push('setHorizontalRule')
      return chainApi
    },
    setCodeBlock: ({ language }: { language: string }) => {
      calls.push(`setCodeBlock:${language}`)
      return chainApi
    },
    insertContent: (payload: unknown) => {
      calls.push(`insertContent:${JSON.stringify(payload)}`)
      return chainApi
    },
    insertContentAt: (pos: number, payload: unknown) => {
      calls.push(`insertContentAt:${pos}:${JSON.stringify(payload)}`)
      return chainApi
    },
    setTextSelection: (selection: number | { from: number; to: number }) => {
      calls.push(`setTextSelection:${JSON.stringify(selection)}`)
      return chainApi
    },
    setNodeSelection: (pos: number) => {
      calls.push(`setNodeSelection:${pos}`)
      return chainApi
    },
    run: () => {
      calls.push('run')
      return true
    },
  }

  const editor = {
    state: {
      selection: {
        from: 5,
      },
      doc: {
        nodesBetween: () => {},
      },
    },
    can: () => ({
      setCodeBlock: () => true,
    }),
    isActive: () => false,
    getAttributes: () => ({}),
    chain: () => chainApi,
    emit: (event: string) => {
      calls.push(`emit:${event}`)
    },
  }

  return {
    editor: editor as unknown as Editor,
    calls,
  }
}

describe('tiptap slash menu', () => {
  it('filters by title, description, and aliases', () => {
    const { editor } = createMockEditor()
    const items = createSlashCommandItems(editor)

    expect(filterSlashCommandItems(items, 'heading').some((item) => item.id === 'heading-1')).toBe(true)
    expect(filterSlashCommandItems(items, 'divider').some((item) => item.id === 'horizontal-rule')).toBe(true)
    expect(filterSlashCommandItems(items, 'flow').some((item) => item.id === 'mermaid-code-block')).toBe(true)
    expect(filterSlashCommandItems(items, 'checklist').some((item) => item.id === 'task-list')).toBe(true)
  })

  it('returns all items for empty query and includes icons', () => {
    const { editor } = createMockEditor()
    const items = createSlashCommandItems(editor)
    const filtered = filterSlashCommandItems(items, '   ')

    expect(filtered.length).toBe(items.length)
    expect(filtered.every((item) => item.icon.length > 0)).toBe(true)
    expect(filtered.some((item) => (item as { group: string }).group === 'Visual')).toBe(false)
  })

  it('maps commands to expected chain calls', async () => {
    const { editor, calls } = createMockEditor()
    const items = createSlashCommandItems(editor)

    const heading = items.find((item) => item.id === 'heading-1')
    heading?.run(editor)
    expect(calls.slice(-3)).toEqual(['focus', 'toggleHeading:1', 'run'])

    const code = items.find((item) => item.id === 'code-block')
    code?.run(editor)
    expect(calls).toContain('insertContentAt:5:{"type":"codeBlock","attrs":{"language":"plaintext"},"content":[{"type":"text","text":" "}]}')
    expect(calls).toContain('setTextSelection:{"from":6,"to":6}')

    const taskList = items.find((item) => item.id === 'task-list')
    taskList?.run(editor)
    expect(calls.slice(-3)).toEqual(['focus', 'toggleTaskList', 'run'])

    const quote = items.find((item) => item.id === 'blockquote')
    quote?.run(editor, 5)
    expect(calls.slice(-4)).toEqual(['focus', 'setTextSelection:5', 'setBlockquote', 'run'])
    expect(calls).not.toContain('toggleBlockquote')

    const mermaid = items.find((item) => item.id === 'mermaid-code-block')
    mermaid?.run(editor, 5)
    await Promise.resolve()

    expect(calls).toContain('insertContentAt:5:{"type":"mermaidBlock","attrs":{"code":"graph TD\\n  A[Start] --> B[End]"}}')
    expect(calls).toContain('setNodeSelection:5')
    expect(calls).toContain(`emit:${RICH_BLOCK_EDIT_EVENT}`)

    const latex = items.find((item) => item.id === 'latex-code-block')
    latex?.run(editor, 5)
    await Promise.resolve()

    expect(calls).toContain('insertContentAt:5:{"type":"latexBlock","attrs":{"code":"E = mc^2"}}')
  })

  // Found by hand: "km/h" and Enter made a heading, and `</b>` left "No commands found" open over the text
  it('opens at the start of a line or after a space, and goes away when the words are ordinary text', () => {
    const schema = getSchema([StarterKit])
    const items = createSlashCommandItems(createMockEditor().editor)
    const open = (text: string, bold = 0) => {
      const words = bold ? [schema.text(text.slice(0, bold), [schema.marks.bold!.create()]), schema.text(text.slice(bold))] : [schema.text(text)]
      const doc = schema.node('doc', null, [schema.node('paragraph', null, words)])
      const match = findSuggestionMatch({ char: '/', allowSpaces: true, allowToIncludeChar: false, allowedPrefixes: null, startOfLine: false, $position: doc.resolve(text.length + 1) })
      return !!match && isSlashCommandAt(doc, match.range, items)
    }
    expect(['/', '/h', '/heading 2', 'Then /table', 'Then\u00a0/ta'].map((text) => open(text))).toEqual([true, true, true, true, true])
    expect(['km/h', '2026/12', '<b>1</b>.', 'https://a.example', '1 / 2', 'Yes /no, as you like it'].map((text) => open(text))).toEqual([false, false, false, false, false, false])
    expect(open('km/h', 2)).toBe(false)
  })
})
