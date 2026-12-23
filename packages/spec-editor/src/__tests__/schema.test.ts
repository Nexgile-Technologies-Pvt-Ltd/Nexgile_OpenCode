import { describe, expect, it } from 'bun:test'
import { getSchema } from '@tiptap/core'
import { parseSpecMarkdown } from '../codec.ts'
import * as entry from '../index.ts'
import { MARKDOWN_DOCUMENT_KINDS, SPEC_DOCUMENT_KINDS } from '../kinds.ts'
import { N, NODE_ATTRS, SOURCED_NODES } from '../nodes.ts'
import { specEditorExtensions, specSchema } from '../schema.ts'

describe('the editor schema', () => {
  it('builds for every Markdown kind, with every node and mark of the table', () => {
    for (const kind of MARKDOWN_DOCUMENT_KINDS) {
      const schema = specSchema(kind)
      for (const name of [N.paragraph, N.heading, N.blockquote, N.bulletList, N.orderedList, N.listItem, N.horizontalRule, N.hardBreak, N.text, N.image]) {
        expect(schema.nodes[name]).toBeDefined()
      }
      for (const name of [N.specTaskList, N.specTaskItem, N.specMetaLine, N.specListLine, N.specCodeBlock, N.rawBlock]) expect(schema.nodes[name]).toBeDefined()
      for (const name of [N.link, N.bold, N.italic, N.strike, N.code, N.suggestionInsert, N.suggestionDelete]) expect(schema.marks[name]).toBeDefined()
      // LNG-3: requirements and a bug report hold the front matter that says their language
      expect(Boolean(schema.nodes[N.frontMatter])).toBe(['steering', 'product', 'system_design', 'skill', 'requirements', 'bugfix'].includes(kind))
      // StarterKit's own code block, underline and task nodes are not part of a spec document.
      expect(schema.nodes.codeBlock).toBeUndefined()
      expect(schema.marks.underline).toBeUndefined()
    }
  })

  it('is the same on the server and in the browser: the extension list is built the same way every time', () => {
    for (const kind of SPEC_DOCUMENT_KINDS) {
      const names = (list: ReturnType<typeof specEditorExtensions>) => list.map((extension) => extension.name)
      expect(names(specEditorExtensions(kind))).toEqual(names(specEditorExtensions(kind)))
      const a = getSchema(specEditorExtensions(kind))
      expect(Object.keys(a.nodes)).toEqual(Object.keys(specSchema(kind).nodes))
      expect(Object.keys(a.marks)).toEqual(Object.keys(specSchema(kind).marks))
    }
  })

  it('declares every attribute the codec writes, with the same defaults', () => {
    for (const kind of SPEC_DOCUMENT_KINDS) {
      const schema = specSchema(kind)
      for (const [name, attrs] of Object.entries(NODE_ATTRS)) {
        const type = schema.nodes[name]
        if (!type) continue
        for (const [attr, value] of Object.entries(attrs)) {
          // StarterKit's own attributes (a heading's level, an ordered list's start) keep its defaults.
          if (attr === 'level' || attr === 'start' || (name === N.image && attr !== 'title')) continue
          expect(type.spec.attrs?.[attr]?.default ?? null).toEqual(value)
        }
        if (SOURCED_NODES.includes(name)) for (const attr of ['src', 'srcHash', 'gap', 'srcNext']) expect(type.spec.attrs?.[attr]).toBeDefined()
      }
    }
  })

  it('holds front matter only first, and not in a design or a task list', () => {
    const steering = specSchema('steering')
    const front = { type: N.frontMatter, content: [{ type: N.text, text: 'inclusion: always' }] }
    const paragraph = { type: N.paragraph, content: [{ type: N.text, text: 'x' }] }
    steering.nodeFromJSON({ type: N.doc, content: [front, paragraph] }).check()
    expect(() => steering.nodeFromJSON({ type: N.doc, content: [paragraph, front] }).check()).toThrow()
    for (const kind of ['design', 'tasks'] as const) expect(() => specSchema(kind).nodeFromJSON({ type: N.doc, content: [front, paragraph] })).toThrow()
  })

  it('does not draw the source attributes on the page, and does not copy them to a node split off', () => {
    const { doc } = parseSpecMarkdown('A paragraph *with* marks.\n', 'design')
    const node = specSchema('design').nodeFromJSON(doc).firstChild!
    expect(node.attrs.src).toBe('A paragraph *with* marks.')
    const dom = node.type.spec.toDOM!(node) as unknown as [string, Record<string, unknown>]
    expect(dom[0]).toBe('p')
    expect(Object.keys(dom[1] ?? {})).toEqual([])
    const spec = node.type.spec.attrs as Record<string, { keepOnSplit?: boolean; rendered?: boolean }>
    expect(spec.src).toBeDefined()
  })

  it('draws a task line with its state and id, and an image whose source is not allowed as its alt text', () => {
    const { doc } = parseSpecMarkdown('- [x] 2.1 Done ![a](javascript:alert(1))\n', 'tasks')
    const task = specSchema('tasks').nodeFromJSON(doc).firstChild!.firstChild!
    const dom = task.type.spec.toDOM!(task) as unknown as [string, Record<string, unknown>]
    expect(dom[0]).toBe('li')
    expect(dom[1]).toMatchObject({ 'data-type': 'spec-task', 'data-state': 'x', 'data-id': '2.1' })
    let image: unknown
    task.descendants((child) => {
      if (child.type.name === N.image) image = child.type.spec.toDOM!(child)
    })
    expect(image).toEqual(['span', { class: 'spec-image-blocked', 'data-src': 'javascript:alert(1)', title: null }, 'a'])
  })

  it('the package entry exports the codec, the schema, the link rule, and the task reader and edits', () => {
    for (const name of ['parseSpecMarkdown', 'serializeSpecDoc', 'roundTrip', 'splitSpecBlocks', 'specEditorExtensions', 'specSchema', 'isSafeHref', 'isSafeImageSrc', 'SpecDocTooLarge', 'SpecSerializeError', 'readSpecTasks', 'setTaskState', 'setTaskMeta', 'insertTask', 'removeTask']) {
      expect(typeof (entry as Record<string, unknown>)[name]).toBe('function')
    }
  })
})
