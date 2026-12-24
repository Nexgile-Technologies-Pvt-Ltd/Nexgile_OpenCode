/**
 * SPC-03 step 5: what a task line, a meta chip and a caret show, as data (the DOM is built from it; typing, clicks
 * and remote carets are covered by the end-to-end tests). Also what a paste keeps: the page drops images (unsafe links
 * are SPC-15's link mark's; the end-to-end test pastes both).
 */
import { describe, expect, test } from 'bun:test'
import { specSchema } from '@nexgile/spec-editor'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { Slice } from '@tiptap/pm/model'
import { AllSelection, EditorState, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { parseSpecMarkdown } from '@nexgile/spec-editor'
import { caretInOwnBlock, pasteGuardPlugin, renderSelection, withoutImages } from '../extensions'
import { cleanMetaValue, metaChipParts } from '../nodes/SpecMetaChip'
import { taskItemParts, taskStateName } from '../nodes/SpecTaskItemView'
import { TEXT_BLOCK_LABELS } from '../nodes/RawBlockView'

const messages = LOCALE_REGISTRY.en.messages as Record<string, string>

describe('a task line', () => {
  test('each state as people read it: the box is unchecked, mixed or checked, queued says so', () => {
    expect([' ', '~', '-', 'x', 'X', '?'].map(taskStateName)).toEqual(['pending', 'queued', 'inProgress', 'done', 'done', 'pending'])
    expect(taskItemParts({ state: ' ', id: '2.1', optional: false, indent: '  ' }).checked).toBe('false')
    expect(taskItemParts({ state: '-', id: '2.1', optional: false, indent: '  ' }).checked).toBe('mixed')
    expect(taskItemParts({ state: 'x', id: '2.1', optional: false, indent: '  ' }).checked).toBe('true')
    expect(taskItemParts({ state: '~', id: '2.1', optional: false, indent: '  ' }).state).toBe('queued')
    for (const name of ['pending', 'queued', 'inProgress', 'done']) expect(messages[`specs.editor.task.state.${name}`]).toBeString()
  })

  test('its id, optional marker and level come from the line as written', () => {
    const parts = taskItemParts({ state: ' ', id: '2.2', optional: true, indent: '  ' })
    expect(parts).toMatchObject({ id: '2.2', optional: true, level: 1 })
    expect(parts.boxLabel).toEqual({ key: 'specs.editor.task.boxLabel', values: { id: '2.2', state: 'specs.editor.task.state.pending' } })
    expect(taskItemParts({ state: ' ', id: '3', optional: false, indent: '' }).level).toBe(0)
    expect(taskItemParts({ state: ' ', id: '1.1.1', optional: false, indent: '    ' }).level).toBe(2)
    // a line without an id still has a name
    expect(taskItemParts({ state: 'x', id: null, optional: false, indent: '' }).boxLabel.key).toBe('specs.editor.task.boxLabelNoId')
    // an indent that is not spaces and tabs counts as none
    expect(taskItemParts({ state: ' ', id: '1', optional: false, indent: '<b>' }).level).toBe(0)
  })
})

describe('a meta line', () => {
  test('reads "Requirements 1.1, 2.3"', () => {
    expect(metaChipParts({ key: 'Requirements', value: '1.1, 2.3', indent: '    ' })).toMatchObject({ key: 'Requirements', value: '1.1, 2.3', text: 'Requirements 1.1, 2.3', level: 2 })
    expect(metaChipParts({ key: 'Depends', value: '' }).text).toBe('Depends')
  })

  test('a value is written back on one line without a closing underscore', () => {
    expect(cleanMetaValue(' 1.1,\n2.3 ')).toBe('1.1, 2.3')
    expect(cleanMetaValue('1.1_')).toBe('1.1')
    expect(cleanMetaValue('snake_case 1.1')).toBe('snake_case 1.1')
  })
})

describe('text blocks', () => {
  test('raw blocks and front matter are labelled', () => {
    for (const key of Object.values(TEXT_BLOCK_LABELS)) expect(messages[key]).toBeString()
  })
})

describe('a remote selection', () => {
  test('takes only a #rrggbb colour, at 20 %', () => {
    expect(renderSelection({ color: '#2563eb' }).style).toBe('background-color: #2563eb33')
    expect(renderSelection({ color: 'red; position: fixed' }).style).toBe('background-color: #4b556333')
  })
})

describe('a paste', () => {
  test('images are dropped from what a paste adds, text and its other marks stay', () => {
    const schema = specSchema('requirements')
    const doc = schema.nodeFromJSON({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }, { type: 'image', attrs: { src: 'x', alt: '' } }, { type: 'text', text: 'y', marks: [{ type: 'bold' }] }] }],
    })
    const kept = withoutImages(doc.content)
    expect(kept.childCount).toBe(1)
    expect(kept.firstChild!.textContent).toBe('xy')
    let images = 0
    kept.forEach(node => node.descendants(child => void (child.type.name === 'image' && images++)))
    expect(images).toBe(0)
  })

  test('a picture of a document stays: an uploaded one, one copied or cut on this page, and all that is moved with the mouse', () => {
    const ORG = '0192d4e0-7b1a-7c3e-9f42-3a5b8c1d2e4f'
    const uploaded = (org: string) => `/api/v1/orgs/${org}/attachments/0192d4e0-7b1a-7c3e-9f42-3a5b8c1d2e50`
    const other = uploaded('0192d4e0-7b1a-7c3e-9f42-3a5b8c1d2e51')
    const schema = specSchema('requirements')
    const doc = (...addresses: string[]) => schema.nodeFromJSON({ type: 'doc', content: [{ type: 'paragraph', content: addresses.map(src => ({ type: 'image', attrs: { src, alt: '' } })) }] })
    const props = pasteGuardPlugin(undefined, 'requirements', ORG).props
    const view = (over: object) => over as unknown as EditorView
    const pasted = (addresses: string[], over: object = { dragging: null }) => {
      const kept: string[] = []
      const slice = props.transformPasted!.call(undefined as never, new Slice(doc(...addresses).content, 0, 0), view(over), false)
      slice.content.descendants(node => void (node.type.name === 'image' && kept.push(String(node.attrs.src))))
      return kept
    }
    const plan = 'https://pictures.test/plan.png'
    expect(pasted([uploaded(ORG), plan, other])).toEqual([uploaded(ORG)])
    expect(pasted([plan, other], { dragging: { slice: null, move: true } })).toEqual([plan, other])
    const state = EditorState.create({ doc: doc(plan) })
    props.handleDOMEvents!.cut!.call(undefined as never, view({ state: state.apply(state.tr.setSelection(new AllSelection(state.doc))) }), {} as ClipboardEvent)
    expect(pasted([plan, other])).toEqual([plan])
  })
})

describe('the caret after someone else\'s change', () => {
  const schema = specSchema('tasks')
  const md = '# Plan\n\n- [ ] 2. Apply\n  - [ ] 2.2 Switch\n  - [ ] 2.3\n  - [ ] 2.3\n  - [ ] 2.4 Other\n'
  // two new tasks as Enter makes them: the same attributes (no source line yet)
  const fresh = { src: null, srcHash: null, gap: null, srcNext: null, state: ' ', optional: false, id: '2.3', idDot: false, marker: '-', indent: '  ' }
  const json = parseSpecMarkdown(md, 'tasks').doc as { content: Array<{ type: string; attrs?: Record<string, unknown>; content?: unknown[] }> }
  const list = json.content.find(n => n.type !== 'heading' && Array.isArray(n.content))! as { content: Array<{ attrs: Record<string, unknown> }> }
  for (const item of list.content) if (item.attrs.id === '2.3') item.attrs = { ...item.attrs, ...fresh }
  const doc = schema.nodeFromJSON(json)
  const starts: number[] = []
  doc.descendants((node, pos) => void (node.type.name === 'specTaskItem' && starts.push(pos)))
  const at = (pos: number) => EditorState.create({ doc, selection: TextSelection.create(doc, pos) })

  test('two new empty tasks that look alike: the CRDT\'s position wins', () => {
    const [, , first, second] = starts as [number, number, number, number]
    expect(caretInOwnBlock(at(first + 1), second + 1)).toBe(second + 1)
  })

  test('a block that differs, the same place, a selection or no position: left as y-tiptap put it', () => {
    const [, switchTask, first, , other] = starts as [number, number, number, number, number]
    expect(caretInOwnBlock(at(first + 1), other + 1)).toBeNull()
    expect(caretInOwnBlock(at(first + 1), switchTask + 1)).toBeNull()
    expect(caretInOwnBlock(at(first + 1), first + 1)).toBeNull()
    expect(caretInOwnBlock(at(first + 1), null)).toBeNull()
    expect(caretInOwnBlock(at(first + 1), doc.content.size + 5)).toBeNull()
    const range = EditorState.create({ doc, selection: TextSelection.create(doc, other + 1, other + 3) })
    expect(caretInOwnBlock(range, first + 1)).toBeNull()
  })
})
