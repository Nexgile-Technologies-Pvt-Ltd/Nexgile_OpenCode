/**
 * SPC-08 step 3 in the browser: front matter changes only through the Front matter panel. The guard refuses every
 * other local change of it (typing, a deletion across it) and lets others' changes and the panel's own through; the
 * panel's write keeps unknown keys and comments and the desktop reads back what was set; hostile front matter is never
 * edited (unless replaced); the panel shows each field issue, the too-complex sentence and why it is read only.
 * No DOM library: the plugin runs on `EditorState`, the panel renders with `react-dom/server` on a stand-in editor.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { AllSelection, EditorState, TextSelection, type Plugin } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import type { Editor } from '@tiptap/core'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { FrontMatterNotEditable, frontMatterOfDoc, frontMatterProblem, parseSpecMarkdown, readFrontMatter, serializeSpecDoc, setFrontMatterFields, specSchema, type SpecDocumentKind } from '@nexgile/spec-editor'
import { STARTER_PROJECT_DOCS } from '@nexgile/spec-model/project-docs'
import { parseSteeringContent } from '@nexgile/spec-model/steering/front-matter'
import { render, textOf } from '../../__tests__/fixtures'
import type { SpecDocumentContext, SpecEditorMode } from '../../editor/registries'
import { markdownSlice, pasteTransaction } from '../../editor/smart-paste'
import { FrontMatterPanel } from '../FrontMatterPanel'
import * as Y from 'yjs'
import { changesFrontMatterUnasked, FRONT_MATTER_PANEL_META, frontMatterFieldsTransaction, frontMatterGuardPlugin, frontMatterLineEdits, type TextEdit } from '../front-matter-guard'
import { ACCESS_KEYS, draftOf, fieldsOfDraft, INCLUSION_KEYS, ISSUE_KEYS, mergeDraft, panelAccess, PROBLEM_KEYS } from '../panel-model'

const messages = LOCALE_REGISTRY.en.messages as Record<string, string>

const OWNED = '---\n# who looks after this file\ninclusion: always\nowner: platform-team\n---\n\n# Technology\n\nUse Bun.\n'

/** Ten anchors, each a list of ten aliases of the one before. */
function aliasChain(): string {
  const lines = ['inclusion: manual', 'a0: &a0 [x, x, x, x, x, x, x, x, x, x]']
  for (let i = 1; i < 10; i++) lines.push(`a${i}: &a${i} [${Array(10).fill(`*a${i - 1}`).join(', ')}]`)
  return `---\n${lines.join('\n')}\n---\n\n# Bomb\n`
}

function stateOf(markdown: string, plugins: Plugin[] = [], kind: SpecDocumentKind = 'steering'): EditorState {
  const schema = specSchema(kind)
  return EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc), plugins })
}

/** Applies `tr` as the view would (filters included): the new state, or the same one when refused. */
function apply(state: EditorState, tr: ReturnType<EditorState['tr']['insertText']>): EditorState {
  return state.applyTransaction(tr).state
}

function guarded(markdown: string) {
  const refusals: number[] = []
  const state = stateOf(markdown, [frontMatterGuardPlugin(() => refusals.push(1))])
  return { state, refusals }
}

describe('the guard', () => {
  test('typing in the body passes; typing in the front matter is refused and said', () => {
    const { state, refusals } = guarded(OWNED)
    const end = state.doc.content.size - 1
    const typed = apply(state, state.tr.insertText('!', end))
    expect(serializeSpecDoc(typed.doc)).toBe(OWNED.replace('Use Bun.', 'Use Bun.!'))
    const inFrontMatter = apply(state, state.tr.insertText('x', 3))
    expect(inFrontMatter).toBe(state)
    expect(refusals).toEqual([1])
  })

  test('a caret in the front matter goes to the text after it, so the keyboard is not held there', () => {
    const { state } = guarded(OWNED)
    const body = state.doc.firstChild!.nodeSize
    const caretAt = (pos: number) => apply(state, state.tr.setSelection(TextSelection.create(state.doc, pos)))
    for (const pos of [1, 5, body - 1]) {
      const moved = caretAt(pos)
      expect(moved.selection.empty).toBe(true)
      expect(moved.selection.$from.parent.textContent).toBe('Technology')
    }
    // elsewhere it stays, and so does a selection that begins in it and ends before the text does
    expect(caretAt(body + 4).selection.from).toBe(body + 4)
    const part = apply(state, state.tr.setSelection(TextSelection.create(state.doc, 1, body + 4)))
    expect([part.selection.from, part.selection.to]).toEqual([1, body + 4])
  })

  test('select all leaves the front matter out: what is pasted, typed or deleted then goes for the text', () => {
    const own = '# Our own text\n\nFirst.\n\n- one\n- two\n'
    const frontMatter = OWNED.slice(0, OWNED.indexOf('# Technology'))
    const all = (doc: EditorState['doc']) => [new AllSelection(doc), TextSelection.create(doc, 1, doc.content.size - 1)]
    for (const at of [0, 1]) {
      const { state, refusals } = guarded(OWNED)
      const selected = apply(state, state.tr.setSelection(all(state.doc)[at]!))
      expect(selected.doc.textBetween(selected.selection.from, selected.selection.to, '|')).toBe('Technology|Use Bun.')
      const pasted = apply(selected, pasteTransaction(selected, markdownSlice(own, selected.schema)!))
      expect(serializeSpecDoc(pasted.doc)).toBe(frontMatter + own)
      expect(frontMatterOfDoc(apply(selected, selected.tr.deleteSelection()).doc)).toBe(frontMatterOfDoc(state.doc))
      expect(refusals).toEqual([])
    }
    // front matter with nothing after it, and no front matter at all: as the editor does it
    const none = guarded('# Notes\n\nText.\n').state
    expect(apply(none, none.tr.setSelection(new AllSelection(none.doc))).selection.from).toBe(0)
  })

  test('a deletion across the front matter is refused', () => {
    const { state, refusals } = guarded(OWNED)
    const all = state.tr.setSelection(TextSelection.create(state.doc, 1, state.doc.content.size - 1)).deleteSelection()
    expect(apply(state, all)).toBe(state)
    const node = state.tr.delete(0, state.doc.firstChild!.nodeSize)
    expect(apply(state, node)).toBe(state)
    expect(refusals).toHaveLength(2)
  })

  test("the panel's own change, someone else's change and selection moves pass", () => {
    const { state, refusals } = guarded(OWNED)
    const panel = frontMatterFieldsTransaction(state, { inclusion: 'manual' })!
    expect(panel.getMeta(FRONT_MATTER_PANEL_META)).toBe(true)
    expect(frontMatterOfDoc(apply(state, panel).doc)).toContain('inclusion: manual')
    const remote = state.tr.insertText('x', 3).setMeta(ySyncPluginKey, { isChangeOrigin: true })
    expect(apply(state, remote)).not.toBe(state)
    expect(changesFrontMatterUnasked(state.tr.setSelection(TextSelection.create(state.doc, 3)), state)).toBe(false)
    expect(refusals).toEqual([])
  })

  test('a document without front matter takes any edit, and the panel adds front matter', () => {
    const { state } = guarded('# Notes\n\nText.\n')
    expect(apply(state, state.tr.insertText('A ', 1))).not.toBe(state)
    const added = apply(state, frontMatterFieldsTransaction(state, { inclusion: 'manual', name: 'notes' })!)
    expect(serializeSpecDoc(added.doc)).toBe('---\ninclusion: manual\nname: notes\n---\n\n# Notes\n\nText.\n')
  })
})

describe('the panel write', () => {
  test('File match with src/**/*.ts keeps owner: platform-team and the comment; the desktop reads fileMatch and the pattern', () => {
    const state = stateOf(OWNED)
    const next = state.apply(frontMatterFieldsTransaction(state, fieldsOfDraft({ inclusion: 'fileMatch', patterns: 'src/**/*.ts', description: '', name: '' }))!)
    const markdown = serializeSpecDoc(next.doc)
    expect(markdown).toContain('# who looks after this file\n')
    expect(markdown).toContain('owner: platform-team\n')
    expect(markdown.endsWith('\n# Technology\n\nUse Bun.\n')).toBe(true)
    const read = parseSteeringContent(markdown)
    expect({ inclusion: read.inclusion, patterns: read.fileMatchPattern }).toEqual({ inclusion: 'fileMatch', patterns: ['src/**/*.ts'] })
  })

  test('fields already so write nothing', () => {
    const state = stateOf(OWNED)
    expect(frontMatterFieldsTransaction(state, { inclusion: 'always' })).toBeNull()
  })

  test('every starter document takes each inclusion and reads it back', () => {
    for (const starter of STARTER_PROJECT_DOCS) {
      for (const inclusion of ['always', 'fileMatch', 'manual', 'auto'] as const) {
        const state = stateOf(starter.markdown, [], starter.kind)
        const fields = fieldsOfDraft({ inclusion, patterns: 'docs/**', description: 'About it', name: '' })
        const tr = frontMatterFieldsTransaction(state, fields)
        const markdown = serializeSpecDoc(tr ? state.apply(tr).doc : state.doc)
        expect(parseSteeringContent(markdown).inclusion).toBe(inclusion)
        // the body never changes
        expect(markdown.slice(markdown.indexOf('\n# '))).toBe(starter.markdown.slice(starter.markdown.indexOf('\n# ')))
      }
    }
  })

  test('an alias chain or 20 KB of front matter is not edited; replacing writes the four fields alone', () => {
    for (const markdown of [aliasChain(), `---\ninclusion: manual\nnote: "${'n'.repeat(20 * 1024)}"\n---\n# Big\n`]) {
      const state = stateOf(markdown)
      const started = performance.now()
      expect(() => frontMatterFieldsTransaction(state, { inclusion: 'auto', description: 'x' })).toThrow(FrontMatterNotEditable)
      expect(performance.now() - started).toBeLessThan(1000)
      const replaced = serializeSpecDoc(state.apply(frontMatterFieldsTransaction(state, { inclusion: 'auto', description: 'About it' }, { replace: true })!).doc)
      expect(replaced.startsWith('---\ninclusion: auto\ndescription: About it\n---\n')).toBe(true)
    }
  })
})

/** Two people's copies of `text`, each changed by its own edit, then merged (`first` sent first). */
function merged(text: string, mine: (t: string) => TextEdit[], theirs: (t: string) => TextEdit[]): string {
  const base = new Y.Doc()
  base.getText('t').insert(0, text)
  const a = new Y.Doc()
  const b = new Y.Doc()
  Y.applyUpdate(a, Y.encodeStateAsUpdate(base))
  Y.applyUpdate(b, Y.encodeStateAsUpdate(base))
  for (const [doc, edit] of [[a, mine], [b, theirs]] as const) {
    const t = doc.getText('t')
    for (const e of edit(t.toString()).reverse()) {
      if (e.insert) t.insert(e.index, e.insert)
      if (e.remove) t.delete(e.index + e.insert.length, e.remove)
    }
  }
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  expect(a.getText('t').toString()).toBe(b.getText('t').toString())
  return a.getText('t').toString()
}

const applyEdits = (text: string, edits: TextEdit[]) => [...edits].reverse().reduce((t, e) => t.slice(0, e.index) + e.insert + t.slice(e.index + e.remove), text)
/** The panel's line edit for setting `fields`. */
const setting = (fields: Parameters<typeof setFrontMatterFields>[1]) => (raw: string) => frontMatterLineEdits(raw, setFrontMatterFields(raw, fields))

describe('a whole line at a time (C19)', () => {
  test('the edits turn the text into the new one, whole lines only, and leave the lines both keep', () => {
    const cases: [string, string][] = [
      ['inclusion: always', 'inclusion: manual'],
      ['inclusion: always', 'inclusion: auto\ndescription: API rules'],
      ['# c\ninclusion: always\nowner: x', '# c\ninclusion: fileMatch\nowner: x\nfileMatchPattern: src/**/*.ts'],
      ['a\nb\nc', 'a\nc'],
      ['a\nb\nc', 'b\nc'],
      ['b\nc', 'a\nb\nc'],
      ['a\nb', 'a\nb\n'],
      ['a\nb\nc\nd', 'x\nb\ny\nd\ne'],
      ['a\na\nb', 'a\nb\nb'],
      ['', 'inclusion: manual'],
      ['inclusion: manual', ''],
      ['x', 'x'],
    ]
    for (const [before, after] of cases) {
      const edits = frontMatterLineEdits(before, after)
      expect(applyEdits(before, edits), JSON.stringify([before, after])).toBe(after)
      for (const edit of edits) {
        // it starts at the start of a line (or the break before it) and removes whole lines
        expect(edit.index === 0 || edit.index === before.length || before[edit.index] === '\n', JSON.stringify(edit)).toBe(true)
        const end = edit.index + edit.remove
        expect(edit.remove === 0 || end === before.length || before[end] === '\n' || before[end - 1] === '\n', JSON.stringify(edit)).toBe(true)
      }
    }
    expect(frontMatterLineEdits('inclusion: always', 'inclusion: manual')).toEqual([{ index: 0, remove: 17, insert: 'inclusion: manual' }])
    expect(frontMatterLineEdits('inclusion: always\nowner: x', 'inclusion: manual\nowner: x')).toEqual([{ index: 0, remove: 18, insert: 'inclusion: manual\n' }])
    // the owner line, which both keep, is not touched
    expect(frontMatterLineEdits('# c\ninclusion: always\nowner: x', '# c\ninclusion: fileMatch\nowner: x\nfileMatchPattern: a')).toEqual([
      { index: 3, remove: 18, insert: '\ninclusion: fileMatch' },
      { index: 30, remove: 0, insert: '\nfileMatchPattern: a' },
    ])
  })

  test('two people changing different lines, one of them offline: both changes, as they were made', () => {
    const raw = '# who looks after this file\ninclusion: always\nowner: platform-team'
    const both = merged(raw, setting({ inclusion: 'fileMatch', fileMatchPattern: ['src/**/*.ts'] }), t => frontMatterLineEdits(t, t.replace('owner: platform-team', 'owner: api-team')))
    expect(both).toBe('# who looks after this file\ninclusion: fileMatch\nowner: api-team\nfileMatchPattern: src/**/*.ts')
    expect(readFrontMatter(both).problem).toBeNull()
    // one sets Manual, the other adds a description: both kept
    const two = merged('inclusion: manual', setting({ inclusion: 'always' }), setting({ inclusion: 'manual', description: 'API rules' }))
    expect(readFrontMatter(two)).toMatchObject({ problem: null, fields: { inclusion: 'always', description: 'API rules' } })
  })

  test('two people changing one line at once: not valid YAML, never a value neither chose', () => {
    // what the binding would have written, letters only: `manualuto`
    const letters = (from: string, to: string) => (t: string): TextEdit => {
      let i = 0
      while (i < t.length && i < to.length && t[i] === to[i]) i++
      let j = 0
      while (j + i < t.length && j + i < to.length && t[t.length - 1 - j] === to[to.length - 1 - j]) j++
      expect(t).toBe(from)
      return { index: i, remove: t.length - i - j, insert: to.slice(i, to.length - j) }
    }
    // (which of the two goes first depends on the two copies' ids)
    expect(['inclusion: manualuto', 'inclusion: utomanual']).toContain(merged('inclusion: always', t => [letters('inclusion: always', 'inclusion: manual')(t)], t => [letters('inclusion: always', 'inclusion: auto')(t)]))

    for (const raw of ['inclusion: always', '# who looks after this file\ninclusion: always\nowner: platform-team']) {
      const both = merged(raw, setting({ inclusion: 'manual' }), setting({ inclusion: 'auto', description: 'Rules for the API' }))
      expect(frontMatterProblem(both), both).toBe('invalid')
      // whatever was merged, every line is one of the two people's lines or one they both kept
      const lines = new Set([...raw.split('\n'), 'inclusion: manual', 'inclusion: auto', 'description: Rules for the API'])
      for (const line of both.split('\n')) expect(lines.has(line) || line === 'inclusion: manualinclusion: auto' || line === 'inclusion: autoinclusion: manual' || /^description: Rules for the APIinclusion: manual$/.test(line), line).toBe(true)
    }
  })
})

describe('the draft', () => {
  test('patterns are one per line, trimmed, empty lines left out; empty fields are not written', () => {
    expect(fieldsOfDraft({ inclusion: 'fileMatch', patterns: ' src/**/*.ts \n\n test/** \r\n', description: '  ', name: '' })).toEqual({ inclusion: 'fileMatch', fileMatchPattern: ['src/**/*.ts', 'test/**'] })
    expect(draftOf({ inclusion: 'auto', fileMatchPattern: ['a', 'b'], description: 'D', name: 'n' })).toEqual({ inclusion: 'auto', patterns: 'a\nb', description: 'D', name: 'n' })
  })

  test("someone else's change shows, except in the field being typed in", () => {
    const current = { inclusion: 'always' as const, patterns: '', description: 'typing…', name: '' }
    expect(mergeDraft(current, { inclusion: 'manual', description: 'theirs', name: 'x' }, new Set(['description']))).toEqual({ inclusion: 'manual', patterns: '', description: 'typing…', name: 'x' })
  })

  test('who changes the fields here', () => {
    const edit = ['document.read', 'document.edit']
    const cases: Array<[SpecEditorMode, readonly string[], boolean, string]> = [
      ['editing', edit, false, 'edit'],
      ['suggesting', edit, false, 'suggesting'],
      ['viewing', edit, false, 'switchToEditing'],
      ['viewing', ['document.read'], false, 'readOnly'],
      ['suggesting', ['document.read', 'document.suggest'], false, 'suggesting'],
      ['editing', edit, true, 'readOnly'],
    ]
    for (const [mode, allowed, locked, want] of cases) expect(panelAccess(mode, allowed, locked)).toBe(want as never)
  })

  test('every sentence exists', () => {
    const keys = [
      ...Object.values(ACCESS_KEYS),
      ...Object.values(ISSUE_KEYS),
      ...Object.values(PROBLEM_KEYS),
      ...Object.values(INCLUSION_KEYS).flatMap(k => [k.label, k.hint]),
      'specs.productDocs.frontMatter.usePanel',
      'specs.productDocs.frontMatter.replace',
      'specs.productDocs.frontMatter.notReady',
      'specs.productDocs.frontMatter.failed',
      'specs.productDocs.frontMatter.errors.unknownInclusion',
      'specs.productDocs.frontMatter.inclusion.unknown',
      'specs.productDocs.checks.unknownInclusion',
    ]
    for (const key of keys) expect(messages[key], key).toBeString()
    expect(messages['specs.productDocs.frontMatter.tooComplex']).toBe('This front matter is too large or complex to edit here.')
  })
})

/** A stand-in editor: what the panel reads before its effects run. */
function editorOf(markdown: string, editable = true): Editor {
  const state = stateOf(markdown)
  return { state, isDestroyed: false, isEditable: editable, on() {}, off() {}, view: { dispatch() {} } } as unknown as Editor
}

const ctxOf = (markdown: string, overrides: Partial<SpecDocumentContext> = {}): SpecDocumentContext => ({
  orgId: 'o1',
  projectId: 'p1',
  specId: null,
  documentId: 'd1',
  kind: 'steering',
  editor: editorOf(markdown),
  selection: null,
  allowed: ['document.read', 'document.edit'],
  mode: 'editing',
  ...overrides,
})

describe('the panel', () => {
  test('shows the fields as the desktop reads them, editable in Editing', () => {
    const html = render(createElement(FrontMatterPanel, { ctx: ctxOf('---\ninclusion: fileMatch\nfileMatchPattern: ["src/**/*.ts", "test/**"]\nname: api\n---\n# API\n') }))
    expect(html).toContain('data-front-matter-access="edit"')
    expect(html).not.toContain('disabled=""')
    expect(html).toMatch(/<option value="fileMatch" selected="">File match<\/option>/)
    expect(html).toContain('src/**/*.ts\ntest/**')
    expect(html).toContain('value="api"')
    expect(textOf(html)).toContain(messages['specs.productDocs.frontMatter.inclusion.fileMatchHint']!)
  })

  test('Auto without a description shows the panel error; with one, none', () => {
    const without = render(createElement(FrontMatterPanel, { ctx: ctxOf('---\ninclusion: auto\n---\n# A\n') }))
    expect(without).toContain('data-front-matter-issue="description_required"')
    expect(without).toContain('aria-invalid="true"')
    const withOne = render(createElement(FrontMatterPanel, { ctx: ctxOf('---\ninclusion: auto\ndescription: API rules\n---\n# A\n') }))
    expect(withOne).not.toContain('data-front-matter-issue')
    expect(render(createElement(FrontMatterPanel, { ctx: ctxOf('---\ninclusion: fileMatch\n---\n# A\n') }))).toContain('data-front-matter-issue="patterns_required"')
  })

  test('C19: an inclusion two people merged (manualuto) is said under Inclusion, with no mode chosen, and choosing Always writes it', () => {
    const markdown = '---\ninclusion: manualuto\ndescription: API rules\n---\n# A\n'
    const html = render(createElement(FrontMatterPanel, { ctx: ctxOf(markdown) }))
    expect(html).toContain('data-front-matter-issue="unknown_inclusion"')
    expect(textOf(html)).toContain('This document says inclusion “manualuto”, which coding agents do not know, so they read it as Always. Choose one to write it.')
    expect(html).toMatch(/<option value="" disabled="" selected="">“manualuto” \(not known\)<\/option>/)
    expect(html).not.toMatch(/<option value="always" selected="">/)
    expect(html).toContain('aria-invalid="true"')
    expect(html).not.toContain('<fieldset disabled=""')
    // what choosing Always writes: the value replaced, the description kept
    const state = stateOf(markdown)
    const tr = frontMatterFieldsTransaction(state, fieldsOfDraft({ ...draftOf({ inclusion: 'always', description: 'API rules' }), inclusion: 'always' }))!
    expect(frontMatterOfDoc(state.apply(tr).doc)).toBe('inclusion: always\ndescription: API rules')
    // a known mode says nothing
    expect(render(createElement(FrontMatterPanel, { ctx: ctxOf(OWNED) }))).not.toContain('unknown_inclusion')
    // front matter that cannot be edited says its own problem only
    expect(render(createElement(FrontMatterPanel, { ctx: ctxOf('---\ninclusion: [manualuto\n---\n# A\n') }))).not.toContain('unknown_inclusion')
  })

  test('an alias chain: too complex, fields read only, and Replace offered', () => {
    const html = render(createElement(FrontMatterPanel, { ctx: ctxOf(aliasChain()) }))
    expect(html).toContain('data-front-matter-too-complex="too_complex"')
    expect(textOf(html)).toContain('This front matter is too large or complex to edit here.')
    expect(html).toContain('<fieldset disabled=""')
    expect(html).toContain('data-front-matter-replace=""')
  })

  test('Suggesting, Viewing and a reader: read only, each with its reason', () => {
    const suggesting = render(createElement(FrontMatterPanel, { ctx: ctxOf(OWNED, { mode: 'suggesting' }) }))
    expect(suggesting).toContain('data-front-matter-read-only="suggesting"')
    expect(suggesting).toContain('<fieldset disabled=""')
    expect(render(createElement(FrontMatterPanel, { ctx: ctxOf(OWNED, { mode: 'viewing' }) }))).toContain('data-front-matter-read-only="switchToEditing"')
    const reader = render(createElement(FrontMatterPanel, { ctx: ctxOf(OWNED, { mode: 'viewing', allowed: ['document.read', 'document.comment'] }) }))
    expect(reader).toContain('data-front-matter-read-only="readOnly"')
    expect(reader).not.toContain('data-front-matter-replace')
  })

  test('before the editor exists the fields are read only and empty', () => {
    const html = render(createElement(FrontMatterPanel, { ctx: ctxOf(OWNED, { editor: null }) }))
    expect(html).toContain('<fieldset disabled=""')
    expect(html).toMatch(/<option value="always" selected="">/)
  })
})
