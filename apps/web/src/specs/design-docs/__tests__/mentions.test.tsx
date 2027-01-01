/**
 * DOC-4 in the web app, without a browser: what a chip says and where it leads, the link `@` writes for each kind of
 * target (a document, a heading, a work item, a knowledge file, a feedback item, a theme), when `@` opens the picker
 * (never in an email address or in code), how the chosen link replaces the typed `@`, the headings offered, the chips'
 * decorations (each mention link once, broken ones marked), and the "Mentioned in" list.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { N, parseSpecMarkdown, serializeSpecDoc, specSchema, type SpecDocumentKind } from '@nexgile/spec-editor'
import { parseItemMention } from '@nexgile/spec-editor/mentions'
import { PlatformApiError, type Backlink, type DocumentMention, type MentionTarget } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { NotRead, notRead } from '../../components/choices'
import { MentionedInList, mentionerPath } from '../MentionedIn'
import { mentionChipsKey, mentionChipsPlugin, mentionDecorations } from '../MentionChips'
import { insertMention, MentionPickerDialog, mentionTriggerPlugin, typedMention } from '../MentionPicker'
import { chipOfTarget, chipText, headingsOfMarkdown, mentionLink, mentionPath, startsMention, statusKey, targetName, tellTargetsApart, typedAfterAt } from '../mentions-model'

const docOf = (markdown: string, kind: SpecDocumentKind) => ProseMirrorNode.fromJSON(specSchema(kind), parseSpecMarkdown(markdown, kind).doc)
const t = (key: string, values?: Record<string, unknown>) => (values ? `${key}(${JSON.stringify(values)})` : key)
const ORIGIN = 'https://app.example.test'
const AT = { origin: ORIGIN, orgSlug: 'acme', projectKey: 'NEX', filePath: '.nexgile/specs/checkout/requirements.md' }
const FILE = '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b'
const DOC_ID = '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5c'

const target = (over: Partial<MentionTarget>): MentionTarget => ({ kind: 'work_item', ref: null, documentId: null, documentKind: null, documentName: null, specSlug: null, specTitle: null, title: 'x', status: null, path: null, ...over })
const mention = (over: Partial<DocumentMention>): DocumentMention => ({ href: 'h', target: 'work_item', ref: null, documentId: null, documentKind: null, documentName: null, specSlug: null, heading: null, title: null, status: null, found: true, ...over })

describe('the link @ writes', () => {
  test('a work item, a feedback item and a theme: their address in the web app, their key as text', () => {
    expect(mentionLink(target({ kind: 'work_item', ref: 'NEX-41', title: 'Store the token' }), AT)).toEqual({ href: `${ORIGIN}/o/acme/specs/NEX/items/NEX-41`, text: 'NEX-41' })
    expect(mentionLink(target({ kind: 'feedback', ref: 'FB-7' }), AT)).toEqual({ href: `${ORIGIN}/o/acme/specs/NEX/feedback/FB-7`, text: 'FB-7' })
    expect(mentionLink(target({ kind: 'theme', ref: 'THM-2' }), AT)).toEqual({ href: `${ORIGIN}/o/acme/specs/NEX/feedback/themes/THM-2`, text: 'THM-2' })
    // and the service reads each back as the same item
    for (const kind of ['work_item', 'feedback', 'theme'] as const) {
      const ref = kind === 'work_item' ? 'NEX-41' : kind === 'feedback' ? 'FB-7' : 'THM-2'
      expect(parseItemMention(mentionLink(target({ kind, ref }), AT)!.href)).toEqual({ kind, orgSlug: 'acme', projectKey: 'NEX', ref })
    }
  })

  test('a knowledge file: its name as text', () => {
    expect(mentionLink(target({ kind: 'knowledge', ref: FILE, title: 'interviews [2026].pdf' }), AT)).toEqual({ href: `${ORIGIN}/o/acme/specs/NEX/knowledge?file=${FILE}`, text: 'interviews [2026].pdf' })
  })

  test('a document: the relative link to its file, its title (with its spec) as text; a heading adds #slug and its text', () => {
    const steering = target({ kind: 'document', documentId: DOC_ID, documentKind: 'steering', documentName: 'rules', title: 'House rules', path: '.nexgile/steering/rules.md' })
    expect(mentionLink(steering, AT)).toEqual({ href: '../../steering/rules.md', text: 'House rules' })
    expect(mentionLink(steering, AT, { text: 'Session timeout', slug: 'session-timeout' })).toEqual({ href: '../../steering/rules.md#session-timeout', text: 'Session timeout' })
    const design = target({ kind: 'document', documentId: DOC_ID, documentKind: 'design', specSlug: 'checkout', specTitle: 'Checkout', title: 'Design', path: '.nexgile/specs/checkout/design.md' })
    expect(mentionLink(design, AT)).toEqual({ href: 'design.md', text: 'Checkout: Design' })
    // a heading of another language keeps its letters (encoded in the address)
    expect(mentionLink(steering, AT, { text: 'Sécurité', slug: 'sécurité' })!.href).toBe('../../steering/rules.md#s%C3%A9curit%C3%A9')
    // without a file of its own (no repository yet), from the repository root
    expect(mentionLink(steering, { ...AT, filePath: null })!.href).toBe('/.nexgile/steering/rules.md')
    // nothing to link to
    expect(mentionLink(target({ kind: 'document', path: null }), AT)).toBeNull()
    expect(mentionLink(target({ kind: 'work_item', ref: null }), AT)).toBeNull()
  })

  test('the link goes into the document as an ordinary Markdown link', () => {
    const md = `See [NEX-41](${ORIGIN}/o/acme/specs/NEX/items/NEX-41) and [Session timeout](../../steering/rules.md#session-timeout).\n`
    expect(serializeSpecDoc(docOf(md, 'requirements'))).toBe(md)
  })
})

describe('when @ opens the picker', () => {
  test('at the start of a block or after a space or an opening bracket; never inside a word or an address', () => {
    for (const before of ['', 'See ', 'see (', 'a [', '"', 'line\n']) expect(startsMention(before)).toBe(true)
    // Chinese and Japanese put no space before a word
    for (const before of ['请见', '见（', '规则，', '客户：', 'こちらは', '第2节。']) expect(startsMention(before)).toBe(true)
    for (const before of ['ana', 'ana.b', 'x1', 'NEX-', ')', '请写信给ana']) expect(startsMention(before)).toBe(false)
  })

  const typeAt = (md: string, kind: SpecDocumentKind, at: (doc: ProseMirrorNode) => number, editable = true) => {
    const doc = docOf(md, kind)
    const opened: number[] = []
    const plugin = mentionTriggerPlugin('doc-1', pos => opened.push(pos))
    const state = EditorState.create({ doc, plugins: [plugin] })
    const pos = at(doc)
    const view = { editable, composing: false, state: state.apply(state.tr.setSelection(TextSelection.create(doc, pos))) }
    const handled = plugin.props.handleTextInput!.call(plugin, view as never, pos, pos, '@', () => state.tr)
    return { handled, opened: () => opened }
  }

  test('typing @ after a space opens it once the @ is in; it never takes the @ itself', async () => {
    // after "See (": the caret at the end of the paragraph
    const r = typeAt('# T\n\nSee (\n', 'requirements', d => d.content.size - 1)
    expect(r.handled).toBe(false)
    await new Promise(res => setTimeout(res, 5))
    expect(r.opened()).toHaveLength(1)
  })

  test('not in an email address, not in code, not while read-only', async () => {
    const email = typeAt('# T\n\nana\n', 'requirements', d => d.content.size - 1)
    const code = typeAt('# T\n\n```\nx \n```\n', 'requirements', d => d.content.size - 3)
    const readOnly = typeAt('# T\n\nSee (\n', 'requirements', d => d.content.size - 1, false)
    await new Promise(res => setTimeout(res, 5))
    for (const r of [email, code, readOnly]) {
      expect(r.handled).toBe(false)
      expect(r.opened()).toHaveLength(0)
    }
  })

  test('the chosen link replaces the typed @, and what is typed next is plain text', () => {
    const doc = docOf('# T\n\nSee @ now\n', 'requirements')
    let state = EditorState.create({ doc })
    let at = -1
    doc.descendants((node, pos) => {
      if (node.isText && node.text!.includes('@')) at = pos + node.text!.indexOf('@')
    })
    const editor = { isEditable: true, get state() { return state }, view: { dispatch: (tr: never) => (state = state.apply(tr)) } }
    expect(insertMention(editor as never, at, `${ORIGIN}/o/acme/specs/NEX/items/NEX-41`, 'NEX-41')).toBe(true)
    expect(serializeSpecDoc(state.doc)).toBe(`# T\n\nSee [NEX-41](${ORIGIN}/o/acme/specs/NEX/items/NEX-41) now\n`)
    expect(state.storedMarks).toEqual([])
    // the caret right after the link
    expect(state.selection.from).toBe(at + 'NEX-41'.length)
    // the @ is gone (someone else's edit): at the cursor instead
    const other = docOf('# T\n\nNo at sign\n', 'requirements')
    state = EditorState.create({ doc: other, selection: TextSelection.create(other, other.content.size - 1) })
    expect(insertMention(editor as never, at, 'design.md', 'Design')).toBe(true)
    expect(serializeSpecDoc(state.doc)).toBe('# T\n\nNo at sign[Design](design.md)\n')
    // a read-only editor changes nothing
    expect(insertMention({ ...editor, isEditable: false } as never, null, 'x', 'x')).toBe(false)
  })

  test('what was typed after the @ before the picker had the keyboard is its first search, and the link takes its place too', () => {
    const doc = docOf('# T\n\nSee @loan now\n', 'requirements')
    const at = 3 + 'See '.length + 1
    const caret = at + '@loan'.length
    let state = EditorState.create({ doc, selection: TextSelection.create(doc, caret) })
    const editor = { isEditable: true, get state() { return state }, view: { dispatch: (tr: never) => (state = state.apply(tr)) } }
    expect(doc.textBetween(at, caret)).toBe('@loan')
    expect(typedMention(state, at)).toBe('loan')
    expect(insertMention(editor as never, at, 'design.md', 'Design', null, '@loan')).toBe(true)
    expect(serializeSpecDoc(state.doc)).toBe('# T\n\nSee [Design](design.md) now\n')
    // the toolbar's picker, a caret that went elsewhere, no @ there any more: nothing was typed for it
    expect(typedMention(state, null)).toBe('')
    expect(typedMention(EditorState.create({ doc, selection: TextSelection.create(doc, 1) }), at)).toBe('')
    expect(typedMention(EditorState.create({ doc, selection: TextSelection.create(doc, caret) }), at - 1)).toBe('')
    // Ask the agent's box
    expect([typedAfterAt('a @lo', 2, 5), typedAfterAt('a @', 2, 3), typedAfterAt('a @x\ny', 2, 6), typedAfterAt('a b', 2, 3)]).toEqual(['lo', '', '', ''])
  })

  test("someone else's edit moved the @: the @ just before the cursor is replaced, not what is at the old place", () => {
    // typed at the end of "See @" (the @ at 9), then someone wrote "Hello " before it: the binding put the cursor back
    // after the @, which is now at 15; at 9 is other text
    const moved = docOf('# T\n\nHello See @\n', 'requirements')
    let state = EditorState.create({ doc: moved, selection: TextSelection.create(moved, moved.content.size - 1) })
    const editor = { isEditable: true, get state() { return state }, view: { dispatch: (tr: never) => (state = state.apply(tr)) } }
    expect(insertMention(editor as never, 9, 'design.md', 'Design')).toBe(true)
    expect(serializeSpecDoc(state.doc)).toBe('# T\n\nHello See [Design](design.md)\n')
    expect(state.selection.from).toBe(state.doc.content.size - 1)
    // opened from the toolbar (no @ typed): an @ before the cursor is text, kept
    const typed = docOf('# T\n\nmail me @\n', 'requirements')
    state = EditorState.create({ doc: typed, selection: TextSelection.create(typed, typed.content.size - 1) })
    expect(insertMention(editor as never, null, 'design.md', 'Design')).toBe(true)
    expect(serializeSpecDoc(state.doc)).toBe('# T\n\nmail me @[Design](design.md)\n')
    // from inside a diagram, whose text is no link: right after it
    const fence = '# T\n\n```mermaid\nflowchart LR\n```\n'
    const diagram = docOf(fence, 'requirements')
    state = EditorState.create({ doc: diagram, selection: TextSelection.create(diagram, diagram.content.size - 1) })
    expect(insertMention(editor as never, null, 'design.md', 'Design')).toBe(true)
    expect(serializeSpecDoc(state.doc)).toBe(`${fence}\n[Design](design.md)\n`)
  })
})

describe('headings the picker offers', () => {
  test('in order, each slug once, not in code fences or front matter', () => {
    const md = ['---', 'title: x', '# not a heading', '---', '# House rules', '', '```', '## In code', '```', '## Session *timeout*', '## Session timeout', '### Sécurité', ''].join('\n')
    expect(headingsOfMarkdown(md)).toEqual([
      { text: 'House rules', slug: 'house-rules' },
      { text: 'Session timeout', slug: 'session-timeout' },
      { text: 'Sécurité', slug: 'sécurité' },
    ])
    expect(headingsOfMarkdown('No headings here.\n')).toEqual([])
    // the marks of a name of code go, its underscores stay
    expect(headingsOfMarkdown('## Chain 1: `TENANT_USAGE_EXPORT` to max_series\n').map((h) => h.text)).toEqual(['Chain 1: TENANT_USAGE_EXPORT to max_series'])
  })
})

describe('the chips', () => {
  test('say the title and status now, or why the mention is broken', () => {
    expect(chipText(mention({ title: 'Store the token', status: 'in_progress' }), t)).toBe('Store the token · specs.workItems.status.inProgress')
    expect(chipText(mention({ target: 'theme', title: 'Speed', status: 'shipped' }), t)).toBe('Speed · specs.feedback.themes.status.shipped')
    expect(chipText(mention({ target: 'feedback', title: 'Slow', status: 'new' }), t)).toBe('Slow · specs.feedback.status.new')
    expect(chipText(mention({ target: 'knowledge', title: 'a.md', status: 'ready' }), t)).toBe('a.md · specs.knowledge.status.ready')
    expect(chipText(mention({ target: 'document', title: 'House rules' }), t)).toBe('House rules')
    // "Requirements" alone does not say of what: the feature's name of today stands before it
    expect(chipText(mention({ target: 'document', title: 'Requirements', specTitle: 'Everything back' }), t)).toBe('Everything back: Requirements')
    // a status this version does not know is shown as written
    expect(chipText(mention({ title: 'X', status: 'someday' }), t)).toBe('X · someday')
    expect(chipText(mention({ found: false }), t)).toBe('specs.mentions.chip.notFound')
    expect(chipText(mention({ target: 'document', found: false, title: 'House rules', heading: 'timeout' }), t)).toBe('specs.mentions.chip.headingMissing')
    expect(chipText(mention({ target: 'document', found: false, title: null }), t)).toBe('specs.mentions.chip.notFound')
    expect(statusKey('document', null)).toBeNull()
  })

  test('lead to the item or document in the web app', () => {
    expect(mentionPath(mention({ href: `${ORIGIN}/o/acme/specs/NEX/items/NEX-41`, ref: 'NEX-41' }), 'acme', 'NEX')).toBe('/o/acme/specs/NEX/items/NEX-41')
    expect(mentionPath(mention({ target: 'feedback', href: `${ORIGIN}/o/acme/specs/NEX/feedback/FB-7`, ref: 'FB-7' }), 'acme', 'NEX')).toBe('/o/acme/specs/NEX/feedback/FB-7')
    expect(mentionPath(mention({ target: 'theme', href: `${ORIGIN}/o/acme/specs/NEX/feedback/themes/THM-2`, ref: 'THM-2' }), 'acme', 'NEX')).toBe('/o/acme/specs/NEX/feedback/themes/THM-2')
    expect(mentionPath(mention({ target: 'knowledge', href: `${ORIGIN}/o/acme/specs/NEX/knowledge?file=${FILE}`, ref: FILE }), 'acme', 'NEX')).toBe(`/o/acme/specs/NEX/knowledge?file=${FILE}`)
    const doc = { target: 'document' as const, documentId: DOC_ID }
    expect(mentionPath(mention({ ...doc, documentKind: 'steering', documentName: 'rules', heading: 'session-timeout' }), 'acme', 'NEX')).toBe('/o/acme/specs/NEX/product/rules#session-timeout')
    expect(mentionPath(mention({ ...doc, documentKind: 'system_design', documentName: 'billing' }), 'acme', 'NEX')).toBe('/o/acme/specs/NEX/design/billing')
    expect(mentionPath(mention({ ...doc, documentKind: 'feature', documentName: 'returns' }), 'acme', 'NEX')).toBe('/o/acme/specs/NEX/features/returns')
    expect(mentionPath(mention({ ...doc, documentKind: 'design', specSlug: 'checkout' }), 'acme', 'NEX')).toBe('/o/acme/specs/NEX/s/checkout/design')
    expect(mentionPath(mention({ target: 'document', documentId: null }), 'acme', 'NEX')).toBeNull()
  })

  test('decorate each mention link once (its text and a chip after it), broken ones marked; other links nothing', () => {
    const item = `${ORIGIN}/o/acme/specs/NEX/items/NEX-41`
    const md = `# T\n\nSee [NEX-41](${item}), **[NEX-41](${item})**, [gone](design.md#gone) and [plain](https://example.com).\n`
    const doc = docOf(md, 'requirements')
    const mentions = new Map([
      [item, mention({ href: item, ref: 'NEX-41', title: 'Store', status: 'done' })],
      ['design.md#gone', mention({ href: 'design.md#gone', target: 'document', documentId: DOC_ID, documentKind: 'design', specSlug: 'checkout', heading: 'gone', found: false, title: 'Design' })],
    ])
    const set = mentionDecorations(doc, 'requirements', mentions, () => '/x', t, () => {})
    const found = set.find()
    const inline = found.filter(d => (d as unknown as { type: { attrs?: Record<string, string> } }).type.attrs?.class)
    expect(inline.map(d => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs.class)).toEqual(['spec-mention spec-mention-found', 'spec-mention spec-mention-found', 'spec-mention spec-mention-broken'])
    expect(found.length).toBe(6)
    // nothing to show: no decorations at all
    expect(mentionDecorations(doc, 'requirements', new Map(), () => null, t, () => {}).find()).toEqual([])
  })

  test('beside a link that says the title already stands an arrow; a feature that was renamed since shows its new name', () => {
    const chips = (text: string, specTitle: string) => {
      const doc = docOf(`# T\n\nSee [${text}](design.md).\n`, 'requirements')
      const m = mention({ href: 'design.md', target: 'document', documentId: DOC_ID, documentKind: 'design', specSlug: 'checkout', title: 'Design', specTitle })
      const widgets = mentionDecorations(doc, 'requirements', new Map([[m.href, m]]), () => '/x', t, () => {}).find().map(d => (d as unknown as { spec: { key?: string } }).spec.key)
      return widgets.filter(Boolean)
    }
    expect(chips('Checkout: Design', 'Checkout')).toEqual(['mention-document-true-Checkout: Design-/x-true'])
    expect(chips('Design', 'Checkout')).toEqual(['mention-document-true-Checkout: Design-/x-true'])
    expect(chips('Checkout: Design', 'Pay at the end')).toEqual(['mention-document-true-Pay at the end: Design-/x-false'])
    // the link's text is cut at 200 characters, and says the same
    const long = 'x'.repeat(220)
    expect(chips(mentionLink(target({ kind: 'document', documentId: DOC_ID, documentKind: 'design', specSlug: 'checkout', specTitle: long, title: 'Design', path: '.nexgile/specs/checkout/design.md' }), AT)!.text, long)).toEqual([`mention-document-true-${long}: Design-/x-true`])
  })

  test('the plugin takes a new list through a meta and keeps it out of the document', () => {
    const item = `${ORIGIN}/o/acme/specs/NEX/items/NEX-41`
    const doc = docOf(`# T\n\nSee [NEX-41](${item}).\n`, 'requirements')
    const plugin = mentionChipsPlugin('requirements', t, () => {})
    let state = EditorState.create({ doc, plugins: [plugin] })
    expect(mentionChipsKey.getState(state)!.decorations.find()).toEqual([])
    state = state.apply(state.tr.setMeta(mentionChipsKey, { mentions: [mention({ href: item, ref: 'NEX-41', title: 'Store' })], pathOf: () => null }))
    expect(mentionChipsKey.getState(state)!.decorations.find().length).toBe(2)
    // typing before the link maps the chip with it
    state = state.apply(state.tr.insertText('Please ', 4))
    const [first] = mentionChipsKey.getState(state)!.decorations.find()
    expect(state.doc.textBetween(first!.from, first!.to)).toBe('NEX-41')
    expect(serializeSpecDoc(state.doc)).toBe(`# T\n\nPlease See [NEX-41](${item}).\n`)
    // typing right after the link leaves the chip beside it
    const typed = state.apply(state.tr.insertText(' and more words', first!.to))
    const beside = mentionChipsKey.getState(typed)!.decorations.find().find(d => d.from === d.to)
    expect(typed.doc.textBetween(4, beside!.from)).toBe('Please See NEX-41')
    // someone else's edit: the collaboration binding replaces the whole document, which maps every chip away; they are
    // found again on the new document
    const remote = docOf(`# T\n\nThey wrote this. Please See [NEX-41](${item}).\n`, 'requirements')
    state = state.apply(state.tr.replaceWith(0, state.doc.content.size, remote.content))
    const again = mentionChipsKey.getState(state)!.decorations.find()
    expect(again.length).toBe(2)
    expect(state.doc.textBetween(again[0]!.from, again[0]!.to)).toBe('NEX-41')
    // the list came before the document's content (a viewer's page: no edit reads the list again): the shared
    // document's first content gets its chips
    let early = EditorState.create({ doc: docOf('# T\n', 'requirements'), plugins: [mentionChipsPlugin('requirements', t, () => {})] })
    early = early.apply(early.tr.setMeta(mentionChipsKey, { mentions: [mention({ href: item, ref: 'NEX-41', title: 'Store' })], pathOf: () => null }))
    expect(mentionChipsKey.getState(early)!.decorations.find()).toEqual([])
    early = early.apply(early.tr.replaceWith(0, early.doc.content.size, remote.content).setMeta(ySyncPluginKey, { isChangeOrigin: true }))
    expect(mentionChipsKey.getState(early)!.decorations.find().length).toBe(2)
    // the link deleted: no chip left behind
    const [link] = mentionChipsKey.getState(state)!.decorations.find()
    state = state.apply(state.tr.delete(link!.from, link!.to))
    expect(mentionChipsKey.getState(state)!.decorations.find()).toEqual([])
  })

  test("what @ wrote shows at once with the target's title", () => {
    const link = mentionLink(target({ kind: 'theme', ref: 'THM-2', title: 'Speed', status: 'open' }), AT)!
    expect(chipOfTarget(target({ kind: 'theme', ref: 'THM-2', title: 'Speed', status: 'open' }), link)).toEqual(mention({ href: link.href, target: 'theme', ref: 'THM-2', title: 'Speed', status: 'open' }))
  })
})

describe('the picker dialog', () => {
  test('a labelled search box (a combobox) and the hint', () => {
    const html = render(<MentionPickerDialog orgId="o" projectId="p" documentId="d" onChoose={() => {}} onClose={() => {}} />)
    expect(html).toContain('role="combobox"')
    expect(html).toContain('role="listbox"')
    expect(textOf(html)).toContain('Search documents, work items, knowledge, feedback and themes')
    expect(textOf(html)).toContain('Type a title or a key, such as NEX-41.')
  })
  test('says that the people could not be read, where it offers them', () => {
    const problem = <NotRead choices={{ problem: notRead('people', new PlatformApiError({ status: 500, code: 'internal', message: 'x', requestId: 'r' })), again: () => {} }} />
    const html = render(<MentionPickerDialog orgId="o" projectId="p" documentId={null} people={null} peopleNotRead={problem} onChoose={() => {}} onClose={() => {}} />)
    expect(html).toContain('data-specs-problem="specs.project.notRead.people"')
    expect(textOf(html)).toContain('The people could not be read. Retry')
  })
})

describe('two of one name in the picker', () => {
  const document = (n: number, over: Partial<MentionTarget>) => target({ kind: 'document', documentId: `${DOC_ID.slice(0, -2)}${n}0`, documentKind: 'feature', title: 'Basket', documentName: 'basket', path: 'docs/features/basket.md', ...over })
  const file = (n: number, over: Partial<MentionTarget>) => target({ kind: 'knowledge', ref: `f${n}`, itemId: `f${n}`, title: 'Rules.pdf', status: 'ready', ...over })
  const tells = (...targets: MentionTarget[]) => {
    const told = tellTargetsApart(targets, 'of all')
    return targets.map((one) => told.get(one))
  }

  test('documents by their short name, or their file where that is the same too; two specs by the short name of the spec', () => {
    expect(tells(document(1, {}), document(2, { documentName: 'basket-2' }), document(3, { title: 'Till', documentName: 'till' }))).toEqual(['basket', 'basket-2', undefined])
    expect(tells(document(1, {}), document(2, { documentKind: 'system_design', title: 'basket ', path: 'docs/design/basket.md' }))).toEqual(['docs/features/basket.md', 'docs/design/basket.md'])
    const part = (n: number, specSlug: string) => document(n, { title: 'Requirements', specTitle: 'Basket', specSlug, documentName: null })
    expect(tells(part(1, 'basket'), part(2, 'basket-2'), document(3, {}))).toEqual(['basket', 'basket-2', undefined])
    expect(targetName(part(1, 'basket'))).toBe('Basket: Requirements')
  })

  test("a file of the organisation beside the project's; what has a key, and another kind of the same name, go without", () => {
    expect(tells(file(1, {}), file(2, { ofOrganisation: true }), file(3, { title: 'Prices.pdf' }))).toEqual([undefined, 'of all', undefined])
    expect(tells(target({ ref: 'NEX-1', title: 'Basket' }), target({ ref: 'NEX-2', title: 'Basket' }), document(1, {}))).toEqual([undefined, undefined, undefined])
    expect(tells(document(1, {}), file(1, { title: 'Basket' }))).toEqual([undefined, undefined])
  })
})

describe('Mentioned in', () => {
  const b = (over: Partial<Backlink>): Backlink => ({ documentId: DOC_ID, kind: 'requirements', title: 'Requirements', name: null, specId: null, specSlug: 'checkout', specTitle: 'Checkout', links: [], ...over })
  test('each document a link to its page; none says how to mention', () => {
    const html = render(<MentionedInList items={[b({}), b({ documentId: FILE, kind: 'steering', name: 'rules', title: 'House rules', specSlug: null, specTitle: null })]} orgSlug="acme" projectKey="NEX" kind="work_item" />)
    expect(html).toContain('href="/o/acme/specs/NEX/s/checkout/requirements"')
    expect(html).toContain('href="/o/acme/specs/NEX/product/rules"')
    expect(textOf(html)).toContain('Requirements (Checkout)')
    expect(textOf(render(<MentionedInList items={[]} orgSlug="acme" projectKey="NEX" kind="work_item" />))).toContain('No document mentions this yet. Type @ in')
    // two documents of one name
    const twins = textOf(render(<MentionedInList items={[b({}), b({ documentId: FILE, specSlug: 'checkout-2' }), b({ documentId: ORIGIN, kind: 'steering', name: 'rules', title: 'House rules', specSlug: null, specTitle: null })]} orgSlug="acme" projectKey="NEX" kind="work_item" />))
    expect(twins).toContain('Requirements (Checkout) (checkout)')
    expect(twins).toContain('Requirements (Checkout) (checkout-2)')
    expect(twins).toEndWith('House rules')
    // the @ picker offers no components: # does
    expect(textOf(render(<MentionedInList items={[]} orgSlug="acme" projectKey="NEX" kind="component" />))).toContain('No document mentions this yet. Type # and the name')
    expect(mentionerPath(b({ specSlug: null, name: null }), 'acme', 'NEX')).toBeNull()
    expect(N.link).toBe('link')
  })
})
