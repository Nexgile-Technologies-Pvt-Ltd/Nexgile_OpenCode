/**
 * DOC-3 in the web app, without a browser: what `#` writes and when it opens the picker, the component chip and where
 * it leads, the component page's address, the sentence of each block error, how the names of an editor count
 * (a name defined twice warns), the stored Markdown of a ```component or ```model fence (as typed, byte for byte), the
 * category form's checks, the New design document dialog's category, the Design page's category groups, decision log
 * and component list. The cards themselves are checked in the browser (`e2e/specs/specs-design-registry.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { N, parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { parseItemMention } from '@nexgile/spec-editor/mentions'
import { DESIGN_BLOCK_ERROR_CODES, DESIGN_BLOCK_LIMITS, PART_KINDS, integrationMissing, parseDesignBlock, type DesignBlockError, type IntegrationBlock } from '@nexgile/spec-model/design-blocks'
import { INTEGRATION_QUESTIONS, type DesignComponentDefinition, type DesignComponentEntry, type DesignDocumentSummary, type MentionTarget } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { matchSpecsRoute } from '../../paths'
import { blockErrorText, blockNamesOf, BlockNames, isDesignBlockFence, isTakenOut } from '../DesignBlockView'
import { categoryProblem, checkCategory } from '../DesignCategoriesSettings'
import { DefinitionCard } from '../DesignComponentPage'
import { categoryGroups, ComponentList, DecisionLog, IntegrationList } from '../DesignPage'
import { INTEGRATION_LABEL_KEYS, INTEGRATION_QUESTION_KEYS, addressOf, integrationRows, usersByName } from '../integration-model'
import { BLOCK_ERROR_KEYS, PART_KIND_KEYS } from '../links-model'
import { componentTriggerPlugin, insertMention, MentionPickerDialog, typedComponentName } from '../MentionPicker'
import { chipOfTarget, chipText, mentionLink, mentionPath, startsComponentMention, statusKey } from '../mentions-model'
import { checkNewDesignDoc, newDesignDocBody, refusedField, withFeature, type NewDesignDocValues } from '../NewDesignDocDialog'
import { namesOutside } from '../registry-store'

const ORIGIN = 'https://app.example.test'
const AT = { origin: ORIGIN, orgSlug: 'acme', projectKey: 'NEX', filePath: '.nexgile/steering/design-overview.md' }
const DOC = '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5c'
const OTHER = '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5d'
const CAT = '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a60'
const docOf = (markdown: string) => ProseMirrorNode.fromJSON(specSchema('system_design'), parseSpecMarkdown(markdown, 'system_design').doc)
const component = (over: Partial<MentionTarget> = {}): MentionTarget => ({ kind: 'component', ref: 'BillingService', documentId: null, documentKind: null, documentName: null, specSlug: null, specTitle: 'Billing design', title: 'BillingService', status: 'component', path: null, ...over })

describe('# writes a link to the component', () => {
  test('its text is # and the name, its address the component page; the chip says the defining document', () => {
    const link = mentionLink(component(), AT)!
    expect(link).toEqual({ text: '#BillingService', href: `${ORIGIN}/o/acme/specs/NEX/design/components/BillingService` })
    expect(parseItemMention(link.href)).toMatchObject({ kind: 'component', ref: 'BillingService' })
    const chip = chipOfTarget(component(), link)
    // as the service says it after the document is read again: the name's key, the defining document's title
    expect(chip).toMatchObject({ target: 'component', ref: 'billingservice', title: 'Billing design', status: 'component', found: true })
    expect(chipText(chip, en)).toBe('Billing design · Component')
    expect(mentionPath(chip, 'acme', 'NEX')).toBe('/o/acme/specs/NEX/design/components/BillingService')
    expect(statusKey('component', 'model')).toBe('specs.designDocs.blocks.kind.model')
    expect(statusKey('component', 'other')).toBeNull()
    // other scripts: the name is encoded in the address and read back as typed
    const intl = mentionLink(component({ ref: 'Größe_2.v1' }), AT)!
    expect(intl.text).toBe('#Größe_2.v1')
    expect(parseItemMention(intl.href)).toMatchObject({ kind: 'component', ref: 'Größe_2.v1' })
    expect(mentionPath(chipOfTarget(component({ ref: 'Größe_2.v1' }), intl), 'acme', 'NEX')).toBe(`/o/acme/specs/NEX/design/components/${encodeURIComponent('Größe_2.v1')}`)
    // no name: no link
    expect(mentionLink(component({ ref: null }), AT)).toBeNull()
  })

  test('a component that is gone: the chip says so', () => {
    const link = mentionLink(component(), AT)!
    expect(chipText({ ...chipOfTarget(component(), link), found: false }, en)).toBe(en('specs.mentions.chip.notFound'))
  })

  test('# then a letter opens the picker where @ would: never inside a word, an address or a heading mark', () => {
    for (const before of ['#', 'See #', 'see (#', '"#']) expect(startsComponentMention(before, 'B')).toBe(true)
    // a letter of another script counts; a digit, a space or a second # does not
    expect(startsComponentMention('See #', 'Ж')).toBe(true)
    for (const typed of ['1', ' ', '#', '_', '😀']) expect(startsComponentMention('See #', typed)).toBe(false)
    for (const before of ['C#', 'a#', 'issue-#', 'See', '']) expect(startsComponentMention(before, 'B')).toBe(false)
  })

  const typeAt = (md: string, at: (doc: ProseMirrorNode) => number, opts: { editable?: boolean; names?: boolean; text?: string } = {}) => {
    const doc = docOf(md)
    const plugin = componentTriggerPlugin('doc-1')
    const state = EditorState.create({ doc, plugins: [plugin] })
    const pos = at(doc)
    const view = { editable: opts.editable ?? true, composing: false, state: state.apply(state.tr.setSelection(TextSelection.create(doc, pos))) }
    if (opts.names ?? true) blockNamesOf(view as never).setRemote(new Map([['billingservice', 1]]))
    return plugin.props.handleTextInput!.call(plugin, view as never, pos, pos, opts.text ?? 'B', () => state.tr)
  }

  test('the trigger never takes the letter itself, in every case', () => {
    // with names, without names, in code, read-only: the letter is always typed as usual
    expect(typeAt('# T\n\nSee #\n', d => d.content.size - 1)).toBe(false)
    expect(typeAt('# T\n\nSee #\n', d => d.content.size - 1, { names: false })).toBe(false)
    expect(typeAt('# T\n\n```\nx #\n```\n', d => d.content.size - 3)).toBe(false)
    expect(typeAt('# T\n\nSee #\n', d => d.content.size - 1, { editable: false })).toBe(false)
  })

  test('the chosen link replaces the typed # and its letter; what is typed next is plain text', () => {
    const doc = docOf('# T\n\nSee #B now\n')
    let state = EditorState.create({ doc })
    let at = -1
    doc.descendants((node, pos) => {
      if (node.isText && node.text!.includes('#B')) at = pos + node.text!.indexOf('#B')
    })
    const editor = { isEditable: true, get state() { return state }, view: { dispatch: (tr: never) => (state = state.apply(tr)) } }
    const href = `${ORIGIN}/o/acme/specs/NEX/design/components/BillingService`
    expect(insertMention(editor as never, at, href, '#BillingService', null, '#B')).toBe(true)
    expect(serializeSpecDoc(state.doc)).toBe(`# T\n\nSee [#BillingService](${href}) now\n`)
    expect(state.storedMarks).toEqual([])
  })

  test('typed faster than the picker opened: the picker searches the whole name, and the link replaces all of it', () => {
    const doc = docOf('# T\n\nSee #Bil.v2-x_y now, #Größe\n')
    let at = -1
    let at2 = -1
    doc.descendants((node, pos) => {
      if (node.isText && node.text!.includes('#Bil')) at = pos + node.text!.indexOf('#Bil')
      if (node.isText && node.text!.includes('#Gr')) at2 = pos + node.text!.indexOf('#Gr')
    })
    // the name stops at a space or punctuation other than _ . -
    expect(typedComponentName(doc, at)).toBe('Bil.v2-x_y')
    expect(typedComponentName(doc, at2)).toBe('Größe')
    expect(typedComponentName(doc, at + 1)).toBe('')
    let state = EditorState.create({ doc })
    const editor = { isEditable: true, get state() { return state }, view: { dispatch: (tr: never) => (state = state.apply(tr)) } }
    const href = `${ORIGIN}/o/acme/specs/NEX/design/components/BillingService`
    expect(insertMention(editor as never, at, href, '#BillingService', null, '#B')).toBe(true)
    expect(serializeSpecDoc(state.doc)).toBe(`# T\n\nSee [#BillingService](${href}) now, #Größe\n`)
    // an @ mention is never extended over the word after it
    const other = docOf('# T\n\nSee @now\n')
    state = EditorState.create({ doc: other })
    let atSign = -1
    other.descendants((node, pos) => {
      if (node.isText && node.text!.includes('@')) atSign = pos + node.text!.indexOf('@')
    })
    expect(insertMention(editor as never, atSign, 'design.md', 'Design')).toBe(true)
    expect(serializeSpecDoc(state.doc)).toBe('# T\n\nSee [Design](design.md)now\n')
  })

  test('the picker in component mode says what it searches and keeps what was typed', () => {
    const html = render(<MentionPickerDialog orgId="o" projectId="p" documentId="d" mode="component" initialQuery="Bil" onChoose={() => {}} onClose={() => {}} />)
    expect(html).toContain('data-mention-picker="component"')
    expect(textOf(html)).toContain(en('specs.mentions.picker.componentTitle'))
    expect(textOf(html)).toContain(en('specs.mentions.picker.componentLabel'))
    expect(html).toContain('value="Bil"')
  })
})

describe('the component page', () => {
  test('its address: any script, NFC; anything else is not found', () => {
    expect(matchSpecsRoute('NEX/design/components/BillingService')).toEqual({ page: 'designComponent', key: 'NEX', name: 'BillingService' })
    expect(matchSpecsRoute(`NEX/design/components/${'Cafe\u0301'}`)).toEqual({ page: 'designComponent', key: 'NEX', name: 'Café' })
    for (const bad of ['2fa', 'a b', 'x'.repeat(65), '_x', '']) expect(matchSpecsRoute(`NEX/design/components/${bad}`).page).not.toBe('designComponent')
  })
})

describe('the cards', () => {
  const error = (over: Partial<DesignBlockError>): DesignBlockError => ({ code: 'notText', line: null, ...over })

  test('every error code has a sentence; the line and a model field come first', () => {
    for (const code of DESIGN_BLOCK_ERROR_CODES) {
      expect(BLOCK_ERROR_KEYS[code]).toBe(`specs.designDocs.blocks.error.${code}`)
      expect(en(BLOCK_ERROR_KEYS[code])).not.toBe(BLOCK_ERROR_KEYS[code])
    }
    expect(blockErrorText(error({ code: 'notText', field: 'owner', line: 3 }), en)).toBe('Line 3: owner must be text.')
    expect(blockErrorText(error({ code: 'fieldIncomplete', field: 'type', line: 5, index: 2 }), en)).toBe('Line 5: Field 2: The field has no type.')
    expect(blockErrorText(error({ code: 'tooMany', field: 'fields' }), en)).toContain('200')
    expect(blockErrorText(error({ code: 'tooMany', field: 'interfaces' }), en)).toContain('100')
    expect(blockErrorText(error({ code: 'tooLarge' }), en)).toContain((20_000).toLocaleString())
    // a hostile YAML message is text, cut to 300 characters
    const yaml = blockErrorText(error({ code: 'yaml', line: 1, message: `<img src=x onerror=alert(1)>${'x'.repeat(400)}` }), en)
    expect(yaml.startsWith('Line 1: This is not YAML: <img src=x onerror=alert(1)>')).toBe(true)
    expect(yaml.length).toBeLessThan(400)
  })

  test('what the parser says of real blocks reads as sentences', () => {
    const parsed = parseDesignBlock('model', 'name: Invoice\nfields:\n  - name: id\n  - name: total\n    type: money\n  - name: ID\n    type: uuid\n')
    expect(parsed.ok).toBe(false)
    const texts = parsed.ok ? [] : parsed.errors.map(e => blockErrorText(e, en))
    expect(texts).toEqual(['Line 3: Field 1: The field has no type.', 'Line 6: Field 3: Another field of this model has the same name.'])
  })

  test('a part of the system: what its block says wrong, each with its own limit (MAP-1)', () => {
    const say = (yaml: string) => {
      const parsed = parseDesignBlock('component', yaml)
      return parsed.ok ? [] : parsed.errors.map(e => blockErrorText(e, en))
    }
    expect(say('name: A\nkind: server\n')).toEqual(['Line 2: kind must be one of person, application, service, job, store, outside, piece.'])
    expect(say(`name: A\ntitle: ${'x'.repeat(DESIGN_BLOCK_LIMITS.titleChars + 1)}\n`)).toEqual([`Line 2: title is longer than ${DESIGN_BLOCK_LIMITS.titleChars} characters.`])
    expect(say(`name: A\ndepends_on:\n  - B: ${'x'.repeat(DESIGN_BLOCK_LIMITS.wordChars + 1)}\n`)).toEqual([`Line 3: depends_on is longer than ${DESIGN_BLOCK_LIMITS.wordChars} characters.`])
    expect(say(`name: A\nowner: ${'x'.repeat(2_001)}\n`)).toEqual([`Line 2: owner is longer than ${(2_000).toLocaleString()} characters.`])
  })

  test('the names of one editor: a name defined twice, here or in another document, in any case', () => {
    const names = new BlockNames()
    const a = { key: 'billingservice', showNames: () => {} }
    const b = { key: null as string | null, showNames: () => {} }
    names.views.add(a as never)
    names.views.add(b as never)
    expect(names.hasNames()).toBe(true)
    expect(names.count('billingservice')).toBe(1)
    b.key = 'billingservice'
    expect(names.count('billingservice')).toBe(2)
    b.key = null
    names.setRemote(new Map([['billingservice', 1], ['invoice', 2]]))
    expect(names.count('billingservice')).toBe(2)
    expect(names.count('invoice')).toBe(2)
    expect(names.count('other')).toBe(0)
    // no card and no registry: # has nothing to offer
    expect(new BlockNames().hasNames()).toBe(false)
    // the registry's names of the other documents only
    const entries = [
      { name: 'BillingService', documentId: DOC },
      { name: 'billingSERVICE', documentId: OTHER },
      { name: 'Invoice', documentId: OTHER },
    ] as DesignComponentEntry[]
    expect([...namesOutside(entries, DOC)]).toEqual([['billingservice', 1], ['invoice', 1]])
    expect(namesOutside(null, DOC).size).toBe(0)
  })

  test('a block that a suggestion takes out does not define its name beside the one that takes its place (WLK-6)', () => {
    const schema = specSchema('system_design')
    const block = (suggestion: string | null) => {
      const node = schema.nodes[N.specCodeBlock]!.create({ info: 'component', suggestion }, schema.text('name: WebShop'))
      node.check()
      return node
    }
    expect([null, 'insert:a', 'delete:a'].map((one) => isTakenOut(block(one)))).toEqual([false, false, true])

    const names = new BlockNames()
    const card = (taken: boolean) => ({ key: 'webshop', isTakenOut: taken, showNames: () => {} })
    const [before, after] = [card(true), card(false)]
    names.views.add(before as never)
    names.views.add(after as never)
    expect(names.count('webshop')).toBe(1)
    // the suggestion is rejected: both stand there for a moment, and another document that has the name counts as ever
    before.isTakenOut = false
    expect(names.count('webshop')).toBe(2)
    before.isTakenOut = true
    names.setRemote(new Map([['webshop', 1]]))
    expect(names.count('webshop')).toBe(2)
  })

  test('the room in the card of each component that reads is told once, and again when a card or its name changes (MAP-5)', () => {
    const names = new BlockNames()
    const card = (id: string, key: string | null) => ({ id, key, room: { id } as HTMLElement, showNames: () => {} })
    const [a, b] = [card('1', 'prices'), card('2', null)]
    names.views.add(a as never)
    names.views.add(b as never)
    const told: string[][] = []
    const stop = names.onRooms((rooms) => told.push(rooms.map((r) => `${r.id} ${r.key}`)))
    names.refresh()
    // typing in a block reads it again and again
    names.refresh()
    b.key = 'orders'
    names.refresh()
    a.key = null
    names.refresh()
    names.views.delete(b as never)
    names.refresh()
    expect(told).toEqual([[], ['1 prices'], ['1 prices', '2 orders'], ['2 orders'], []])
    stop()
    a.key = 'prices'
    names.refresh()
    expect(told).toHaveLength(5)
    // who comes later hears what is there now
    names.onRooms((rooms) => told.push(rooms.map((r) => r.key)))
    expect(told.at(-1)).toEqual(['prices'])
  })

  test('only ```component, ```model and ```integration fences get a card; the stored Markdown is what was typed', () => {
    const fence = (info: string) => docOf(`# T\n\n\`\`\`${info}\nname: X\n\`\`\`\n`).child(1)
    expect(isDesignBlockFence(fence('component'))).toBe(true)
    expect(isDesignBlockFence(fence('model'))).toBe(true)
    expect(isDesignBlockFence(fence('integration'))).toBe(true)
    expect(isDesignBlockFence(fence('ts'))).toBe(false)
    expect(isDesignBlockFence(fence('mermaid'))).toBe(false)
    for (const body of [
      'name: BillingService\nresponsibility: Charges cards\ninterfaces:\n  - POST /charges\ndepends_on: [Ledger]\n',
      'name: Größe\nowner: "Équipe 🚀"\n',
      'name: [broken\n',
      'name: X\n# a comment\n\n\n  trailing:   spaces   \n',
      'name: <script>alert(1)</script>\n',
    ]) {
      const md = `# Billing\n\n\`\`\`component\n${body}\`\`\`\n`
      expect(serializeSpecDoc(parseSpecMarkdown(md, 'system_design').doc)).toBe(md)
    }
  })
})

describe('design categories', () => {
  test('the form: a name (trimmed, at most 60 characters, one line), a starting text up to 20,000', () => {
    expect(checkCategory({ name: '', startingText: '' })).toEqual({ name: 'specs.designCategories.nameRequired' })
    expect(checkCategory({ name: '   ', startingText: '' })).toEqual({ name: 'specs.designCategories.nameRequired' })
    expect(checkCategory({ name: 'Security', startingText: '' })).toEqual({})
    expect(checkCategory({ name: 'x'.repeat(60), startingText: '' })).toEqual({})
    expect(checkCategory({ name: 'x'.repeat(61), startingText: '' })).toEqual({ name: 'specs.designCategories.nameRule' })
    // emoji count as one character each, as the service counts them
    expect(checkCategory({ name: '🔒'.repeat(30), startingText: '' })).toEqual({})
    expect(checkCategory({ name: 'Sécurité データ', startingText: '' })).toEqual({})
    expect(checkCategory({ name: 'a\nb', startingText: '' })).toEqual({ name: 'specs.designCategories.nameRule' })
    expect(checkCategory({ name: 'Security', startingText: 'x'.repeat(20_000) })).toEqual({})
    expect(checkCategory({ name: 'Security', startingText: 'x'.repeat(20_001) })).toEqual({ startingText: 'specs.designCategories.textTooLong' })
  })

  test("the service's refusals: a name taken, the limit, the rest as any Specs problem", () => {
    const err = (status: number, code: string) => ({ status, code, message: `${code} in English`, requestId: 'req_1' })
    expect(categoryProblem(err(409, 'name_taken'))).toMatchObject({ key: 'specs.designCategories.nameTaken', field: 'name' })
    expect(categoryProblem(err(403, 'forbidden')).key).not.toBe('specs.designCategories.nameTaken')
  })

  const values = (over: Partial<NewDesignDocValues> = {}): NewDesignDocValues => ({ scope: 'overview', categoryId: '', featureId: '', name: 'security', title: 'Security', repositoryId: '', exportPath: '', ...over })
  test('a new document of a category needs one; the category goes to the service only then', () => {
    expect(checkNewDesignDoc(values({ scope: 'category' }))).toEqual([{ field: 'scope', key: 'specs.designDocs.new.categoryRequired' }])
    expect(checkNewDesignDoc(values({ scope: 'category', categoryId: CAT }))).toEqual([])
    expect(newDesignDocBody(values({ scope: 'category', categoryId: CAT }))).toMatchObject({ kind: 'system_design', scope: 'category', categoryId: CAT })
    expect(newDesignDocBody(values({ scope: 'decision', categoryId: CAT }))).not.toHaveProperty('categoryId')
    expect(checkNewDesignDoc(values({ scope: 'decision' }))).toEqual([])
    // a title that is too long says so, not that it needs one line
    expect(checkNewDesignDoc(values({ title: 'x'.repeat(201) }))).toEqual([{ field: 'title', key: 'specs.productDocs.new.titleTooLong', values: { max: 200 } }])
    expect(checkNewDesignDoc(values({ title: 'two\nlines' }))).toEqual([{ field: 'title', key: 'specs.productDocs.new.titleRule' }])
  })

  test('MAP-4: the design of a feature needs its feature; the title and the name follow it until the person wrote their own', () => {
    const [basket, cards] = [{ id: 'f-1', name: 'saved-basket', title: 'Saved basket' }, { id: 'f-2', name: 'gift-cards', title: 'Gift cards' }]
    const known = [basket, cards]
    const empty = values({ name: '', title: '' })
    const first = withFeature({ ...empty, categoryId: CAT }, undefined, known)
    expect(checkNewDesignDoc(first).map((fault) => fault.field)).toEqual(['feature', 'name', 'title'])
    const chosen = withFeature(first, basket, known)
    expect(chosen).toMatchObject({ scope: 'feature', categoryId: '', featureId: 'f-1', name: 'saved-basket', title: 'Saved basket' })
    expect(checkNewDesignDoc(chosen)).toEqual([])
    expect(newDesignDocBody(chosen)).toEqual({ kind: 'system_design', scope: 'feature', featureId: 'f-1', name: 'saved-basket', title: 'Saved basket' })
    expect(withFeature(chosen, cards, known)).toMatchObject({ featureId: 'f-2', name: 'gift-cards', title: 'Gift cards' })
    expect(withFeature({ ...chosen, title: 'My own words' }, cards, known)).toMatchObject({ featureId: 'f-2', name: 'gift-cards', title: 'My own words' })
    // a feature that was chosen before another kind goes nowhere
    expect(newDesignDocBody({ ...chosen, scope: 'service' })).not.toHaveProperty('featureId')
    expect(refusedField({ code: 'conflict', details: { reason: 'feature_has_design' } }, chosen)).toEqual({ field: 'feature', key: 'specs.designDocs.errors.featureHasDesign' })
  })

  test('a refusal of the service is said under its field: the path that no export may write, a file of another document, a name that is taken', () => {
    const own = values({ exportPath: '.github/x.md' })
    expect(refusedField({ code: 'path_not_allowed' }, own)).toEqual({ field: 'exportPath', key: 'specs.designDocs.errors.pathNotAllowed' })
    expect(refusedField({ code: 'export_path_taken' }, own)).toEqual({ field: 'exportPath', key: 'specs.designDocs.errors.exportPathTaken' })
    // nobody chose a path: the name is what is taken
    expect(refusedField({ code: 'export_path_taken' }, values({}))).toEqual({ field: 'name', key: 'specs.designDocs.errors.nameTaken' })
    expect(refusedField({ code: 'unavailable' }, own)).toBeNull()
  })
})

describe('the Design page', () => {
  const summary = (over: Partial<DesignDocumentSummary>): DesignDocumentSummary => ({
    id: DOC,
    projectId: OTHER,
    name: 'overview',
    title: 'Overview',
    scope: 'overview',
    exportPath: '.nexgile/steering/design-overview.md',
    repositoryId: null,
    revision: 1,
    links: { code: 0, document: 0, external: 0, ok: 0, missing: 0, outsideRepo: 0, unchecked: 0 },
    checkedAt: null,
    categoryId: null,
    categoryName: null,
    decision: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...over,
  })

  test('category documents grouped by category, by name; a deleted category\'s last', () => {
    const groups = categoryGroups([
      summary({ name: 'a', scope: 'category', categoryId: 'c2', categoryName: 'Security' }),
      summary({ name: 'b', scope: 'overview' }),
      summary({ name: 'c', scope: 'category', categoryId: null, categoryName: null }),
      summary({ name: 'd', scope: 'category', categoryId: 'c1', categoryName: 'Data' }),
      summary({ name: 'e', scope: 'category', categoryId: 'c2', categoryName: 'Security' }),
    ])
    expect(groups.map(g => [g.name, g.docs.map(d => d.name)])).toEqual([
      ['Data', ['d']],
      ['Security', ['a', 'e']],
      [null, ['c']],
    ])
  })

  test('the decision log: each decision with its date and status, or says it has none', () => {
    const html = render(
      <DecisionLog
        orgSlug="acme"
        projectKey="NEX"
        items={[
          summary({ name: 'use-postgres', title: 'Use PostgreSQL', scope: 'decision', decision: { status: 'Accepted', date: '2026-12-18' } }),
          summary({ name: 'drop-redis', title: '<b>Drop</b> Redis 🚀', scope: 'decision', decision: { status: null, date: null } }),
        ]}
      />,
    )
    expect(html).toContain('href="/o/acme/specs/NEX/design/use-postgres"')
    expect(textOf(html)).toContain('Use PostgreSQL')
    expect(textOf(html)).toContain('Accepted')
    expect(textOf(html)).toContain(en('specs.designDocs.page.noDate'))
    // a title is text, never markup
    expect(html).not.toContain('<b>Drop</b>')
    expect(textOf(render(<DecisionLog orgSlug="acme" projectKey="NEX" items={[]} />))).toContain(en('specs.designDocs.page.noDecisions'))
  })

  test('the component list: each name once, a link to its page, a name defined twice says so', () => {
    const entry = (over: Partial<DesignComponentEntry>): DesignComponentEntry => ({ name: 'BillingService', kind: 'component', documentId: DOC, documentKind: 'system_design', documentName: 'overview', documentTitle: 'Overview', specSlug: null, specTitle: null, position: 0, line: 3, duplicate: false, usedBy: [], missing: [], ...over })
    const html = render(<ComponentList orgSlug="acme" projectKey="NEX" entries={[entry({ duplicate: true }), entry({ name: 'billingservice', documentId: OTHER, documentTitle: 'Billing', duplicate: true }), entry({ name: 'Invoice', kind: 'model' })]} />)
    expect(html).toContain('href="/o/acme/specs/NEX/design/components/BillingService"')
    expect(html).toContain('href="/o/acme/specs/NEX/design/components/Invoice"')
    expect(textOf(html)).toContain(en('specs.designDocs.page.definedTimes', { count: 2 }))
    expect(textOf(html)).toContain(en('specs.designDocs.blocks.kind.model'))
    expect(textOf(render(<ComponentList orgSlug="acme" projectKey="NEX" entries={[]} />))).toContain(en('specs.designDocs.page.noComponents'))
  })
})

describe('the sheets of outside systems (DSI-3)', () => {
  const sheet = (source: string): IntegrationBlock => {
    const parsed = parseDesignBlock('integration', source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors))
    return parsed.block as IntegrationBlock
  }
  const entry = (over: Partial<DesignComponentEntry> = {}): DesignComponentEntry => ({ name: 'Cardway', kind: 'integration', documentId: DOC, documentKind: 'system_design', documentName: 'cardway', documentTitle: 'Card payments', specSlug: null, specTitle: null, position: 0, line: 5, duplicate: false, usedBy: [], missing: [], ...over })

  test('every question has a short label and a sentence of its own', () => {
    expect(Object.keys(INTEGRATION_LABEL_KEYS)).toEqual([...INTEGRATION_QUESTIONS])
    expect(Object.keys(INTEGRATION_QUESTION_KEYS)).toEqual([...INTEGRATION_QUESTIONS])
    const said = INTEGRATION_QUESTIONS.flatMap(q => [en(INTEGRATION_LABEL_KEYS[q]), en(INTEGRATION_QUESTION_KEYS[q])])
    expect(new Set(said).size).toBe(28)
    expect(said.filter(text => text.startsWith('specs.'))).toEqual([])
  })

  test('the rows: what is answered, in the order of the questions, what was found out last; an address is a link', () => {
    const block = sheet('name: Cardway\nwhen_down: Orders wait\npurpose: Card payments\ncontract: https://docs.cardway.test/v2\nlimits: [100 calls a minute]\nfound:\n  - {date: 2026-11-02, note: Refunds take two minutes}\n  - {date: 2026-12-01, note: "<b>Slow</b> on Mondays"}\n')
    const rows = integrationRows(block, en)
    expect(rows.map(r => r.key)).toEqual(['purpose', 'contract', 'limits', 'when_down', 'found'])
    expect(rows.map(r => r.href)).toEqual([null, 'https://docs.cardway.test/v2', null, null, null])
    expect(rows.at(-1)!.value).toHaveLength(2)
    expect(rows.at(-1)!.value[0]).toContain('<b>Slow</b> on Mondays')
    expect(rows.at(-1)!.value[0]).toContain('2026')
    expect(integrationRows(sheet('name: Cardway\n'), en)).toEqual([])
  })

  test('only one http(s) address and nothing else is a link', () => {
    expect(addressOf('https://a.test/b?c=1')).toBe('https://a.test/b?c=1')
    for (const text of ['javascript:alert(1)', 'see https://a.test', 'https://a.test and more', 'https://', 'ftp://a.test', 'data:text/html,x', '']) expect(addressOf(text)).toBeNull()
  })

  test("the errors of a sheet: an entry's place, a private contact, a value that looks like a key", () => {
    const say = (source: string, secrets?: (text: string) => { line: number; label: string }[]) => {
      const parsed = parseDesignBlock('integration', source, secrets ? { secrets } : {})
      return parsed.ok ? [] : parsed.errors.map(e => blockErrorText({ ...e, kind: 'integration' }, en))
    }
    expect(say('name: X\ncolour: red\n')).toEqual(['Line 2: The key colour is not known.'].map(() => expect.stringContaining('colour')))
    expect(say('name: X\nfound:\n  - {date: 2026-02-30, note: a}\n')[0]).toMatch(/^Line 3: Entry 1: The date must be a real day/)
    expect(say('name: X\ncontact: jane@cardway.test\n')[0]).toMatch(/^Line 2: The contact must be a role/)
    expect(say(`name: X\nsign_in: ${'y'.repeat(201)}\n`)[0]).toContain('200')
    expect(say('name: X\nsign_in: something\n', () => [{ line: 2, label: 'an API key' }])[0]).toBe('Line 2: This looks like an API key. Say only the kind of sign-in, and keep the key out of the document.')
  })

  test('who uses a name, for the cards: only names somebody uses', () => {
    expect([...usersByName([entry({ usedBy: ['Checkout', 'Refunds'] }), entry({ name: 'Postlane' })])]).toEqual([['cardway', ['Checkout', 'Refunds']]])
    expect(usersByName(null).size).toBe(0)
  })

  test('the Integrations list: a link to each sheet, who uses it, and the open questions in words', () => {
    const html = render(<IntegrationList orgSlug="acme" projectKey="NEX" entries={[entry({ usedBy: ['Checkout'], missing: ['when_down', 'costs'] }), entry({ name: 'Postlane', missing: [] })]} />)
    expect(html).toContain('href="/o/acme/specs/NEX/design/components/Cardway"')
    expect(html).toContain('href="/o/acme/specs/NEX/design/components/Checkout"')
    expect(textOf(html)).toContain('2 questions not answered: When it is down, Costs')
    expect(textOf(html)).toContain(en('specs.designDocs.page.integrationComplete'))
    expect(textOf(render(<IntegrationList orgSlug="acme" projectKey="NEX" entries={[entry({ missing: ['costs'] })]} />))).toContain('1 question not answered: Costs')
    expect(textOf(render(<IntegrationList orgSlug="acme" projectKey="NEX" entries={[]} />))).toContain(en('specs.designDocs.page.noIntegrations'))
  })

  test('the page of a sheet: its rows, each open question with its key, and who uses it; markup is text', () => {
    const { kind, name, ...rest } = sheet('name: Cardway\npurpose: "<img src=x onerror=alert(1)>"\ncontract: https://docs.cardway.test/v2\n')
    const definition: DesignComponentDefinition = { ...entry({ usedBy: ['Checkout'], missing: integrationMissing(rest) }), details: { kind, ...rest } }
    const html = render(<DefinitionCard d={definition} orgSlug="acme" projectKey="NEX" />)
    expect(html).not.toContain('<img')
    expect(html).toContain('href="https://docs.cardway.test/v2"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).toContain('data-integration-open="12"')
    expect(textOf(html)).toContain(`when_down ${en('specs.designDocs.integration.question.whenDown')}`)
    expect(html).toContain('href="/o/acme/specs/NEX/design/components/Checkout"')
  })

  test('what a component depends on is a link once the project defines the name, in any case', () => {
    const definition = { ...entry({ name: 'Checkout', kind: 'component' }), details: { kind: 'component', responsibility: null, interfaces: ['Cardway'], dependsOn: ['CARDWAY', 'Ledger'], owner: null } } as DesignComponentDefinition
    const html = render(<DefinitionCard d={definition} orgSlug="acme" projectKey="NEX" defined={new Set(['cardway'])} />)
    expect(html.match(/data-component-dependency/g)).toHaveLength(1)
    expect(html).toContain('href="/o/acme/specs/NEX/design/components/CARDWAY"')
    expect(render(<DefinitionCard d={definition} orgSlug="acme" projectKey="NEX" />)).not.toContain('data-component-dependency')
  })

  test('what a component is on the map of the system, and what it needs the others for; nothing of it on one that says none (MAP-1)', () => {
    const details = { kind: 'component', responsibility: 'Removes baskets', interfaces: [], dependsOn: ['Orders', 'Mail'], owner: null }
    const page = (more: object) => render(<DefinitionCard d={{ ...entry({ name: 'ClearingJob', kind: 'component' }), details: { ...details, ...more } } as DesignComponentDefinition} orgSlug="acme" projectKey="NEX" defined={new Set(['mail'])} />).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')
    expect(page({ title: 'Clearing job', part: 'job', partOf: 'Checkout service', code: ['services/checkout/src/clearing.ts'], dependsFor: [{ on: 'Mail', word: 'tells the customer' }] })).toContain(
      '|Called|Clearing job|Kind|Job in the background|Part of|Checkout service|Responsibility|Removes baskets|Depends on|Orders|Mail|: tells the customer|Code|services/checkout/src/clearing.ts|',
    )
    expect(page({ part: 'job', concludedFrom: ['jobs/night.sql:3', 'acme/bank//run.ts:8'] })).toContain(
      '|Kind|Job in the background|Concluded from|jobs/night.sql:3, acme/bank//run.ts:8|Responsibility|',
    )
    const plain = page({})
    for (const word of ['Called', 'Kind', 'Part of', 'Concluded from', 'Code']) expect(plain).not.toContain(`|${word}|`)
    for (const kind of PART_KINDS) expect(en(PART_KIND_KEYS[kind])).not.toBe(PART_KIND_KEYS[kind])
  })
})
