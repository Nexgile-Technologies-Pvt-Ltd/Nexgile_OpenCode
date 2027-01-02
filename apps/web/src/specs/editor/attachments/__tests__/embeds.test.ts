/**
 * EDT-3: prototypes and videos in a spec document, the editor's side, as state and data: which files become embeds
 * (`../embed-files.ts`), where a ready one goes, the refusals before any request (`../upload.ts`), the upload
 * placeholders of embeds in Editing and Suggesting (`../image-uploads.ts`), and what the embed's node view asks before it
 * shows anything (`../embed-view.ts`), with what its bar says of a wireframe's versions (UX-1). The frame, Interact,
 * resize, full screen and the video player are tested in the browser (`apps/web/e2e/specs/specs-embeds.e2e.ts`; a
 * wireframe's versions in `specs-agent-wireframe.e2e.ts`).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { ATTACHMENT_LIMITS, PlatformApiError, type AttachmentSummary, type PlatformErrorCode } from '@nexgile/platform-client'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { N, parseSpecMarkdown, serializeSpecDoc, specSchema, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { UploadFile } from '../../../../host/files/signed-request'
import { installSuggestWriter } from '../../../suggestions/suggest-plugin'
import { installSuggestRemote } from '../../../suggestions/suggest-remote'
import { fakeEditor } from '../../../suggestions/__tests__/fake-editor'
import { canEditEmbeds } from '../../extensions'
import { documentFilesOf, EMBED_ACCEPT, embedLabelOf, insertEmbedAt, isEmbedFile } from '../embed-files'
import { setIsolatedFrameHost } from '@nexgile/ui/frames'
import { checkEmbed, clampEmbedHeight, EMBED_HEIGHT, embedFailureKey, embedKindKey, embedPlan, forgetEmbedChecks, PROTOTYPE_SANDBOX, prototypeFramed, prototypeHtml, versionWords, wireframeVersions, type EmbedViewSetup } from '../embed-view'
import { smartPasteSlice } from '../../smart-paste'
import { imageUploadsKey, imageUploadsOf, imageUploadsPlugin, placeholderPositions } from '../image-uploads'
import { AttachmentUploadError, uploadAttachment, uploadFailureKey, type AttachmentUploadDeps, type UploadTarget } from '../upload'

const ORG = '11111111-1111-4111-8111-111111111111'
const OTHER_ORG = '99999999-9999-4999-8999-999999999999'
const PROJECT = '22222222-2222-4222-8222-222222222222'
const OTHER_PROJECT = '88888888-8888-4888-8888-888888888888'
const DOC = '33333333-3333-4333-8333-333333333333'
const ITEM = '44444444-4444-4444-8444-444444444444'
const ATT = '55555555-5555-4555-8555-555555555555'
const MiB = 1024 * 1024
const url = (org = ORG, id = ATT) => `/api/v1/orgs/${org}/attachments/${id}`

const messages = LOCALE_REGISTRY.en.messages as Record<string, string>
const t = (key: string, values?: Record<string, unknown>) => (messages[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? ''))

function stateOf(markdown: string, kind: SpecDocumentKind = 'requirements', plugins: EditorState['plugins'] = []): EditorState {
  const schema = specSchema(kind)
  return EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc), plugins })
}

/** The position `offset` characters into the first textblock whose text includes `text`. */
function inside(state: EditorState, text: string, offset: number | 'end' = 'end'): number {
  let at = -1
  state.doc.descendants((node, pos) => {
    if (at === -1 && node.isTextblock && node.textContent.includes(text)) at = pos + 1 + (offset === 'end' ? node.content.size : offset)
    return at === -1
  })
  if (at === -1) throw new Error(`no textblock with ${text}`)
  return at
}

function summary(extra: Partial<AttachmentSummary> = {}): AttachmentSummary {
  return {
    id: ATT,
    projectId: PROJECT,
    targetType: 'document',
    targetId: DOC,
    documentId: DOC,
    name: 'checkout.html',
    contentType: 'text/html',
    sizeBytes: 2048,
    status: 'ready',
    width: null,
    height: null,
    url: url(),
    createdBy: null,
    createdByName: null,
    createdAt: '2026-12-19T10:00:00.000Z',
    ...extra,
  }
}

const apiError = (status: number, code: PlatformErrorCode) => new PlatformApiError({ status, code, message: code, requestId: 'r' })

/** A file of `size` bytes without reading any (a 100 MB video costs nothing here). */
function file(name: string, size: number, type?: string): UploadFile {
  return { name, size, ...(type !== undefined ? { type } : {}), slice: () => new Blob([new Uint8Array(Math.min(size, 16))]) }
}

const html = (name = 'checkout.html') => new File(['<!doctype html><button>Pay</button>'], name, { type: 'text/html' })
const mp4 = (name = 'demo.mp4') => new File([new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70])], name, { type: 'video/mp4' })
const png = (name = 'shot.png') => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])], name, { type: 'image/png' })

const markdownOf = (doc: EditorState['doc']) => serializeSpecDoc(doc)

describe('which files become embeds', () => {
  test('HTML by type or by name; MP4 and WebM by type or by name; images stay images; anything else is counted', () => {
    const files = [
      html(),
      file('Checkout.HTM', 10),
      file('saved.html', 10, 'application/octet-stream'),
      mp4(),
      file('clip.M4V', 10),
      file('screen.webm', 10, 'video/webm'),
      png(),
      file('clip.mov', 10, 'video/quicktime'),
      file('notes.pdf', 10, 'application/pdf'),
      file('page.xhtml', 10, 'application/xhtml+xml'),
      file('logo.svg', 10, 'image/svg+xml'),
      file('movie.mkv', 10, 'video/x-matroska'),
    ]
    const { images, embeds, others } = documentFilesOf(files)
    expect(embeds.map((f) => f.name)).toEqual(['checkout.html', 'Checkout.HTM', 'saved.html', 'demo.mp4', 'clip.M4V', 'screen.webm'])
    expect(images.map((f) => f.name)).toEqual(['shot.png'])
    expect(others).toBe(5)
    expect(documentFilesOf(null)).toEqual({ images: [], embeds: [], others: 0 })
    expect(documentFilesOf([])).toEqual({ images: [], embeds: [], others: 0 })
  })

  test('isEmbedFile, the label of a new embed, and the picker accepts the same kinds', () => {
    expect(isEmbedFile(html())).toBe(true)
    expect(isEmbedFile(mp4())).toBe(true)
    expect(isEmbedFile(png())).toBe(false)
    expect(isEmbedFile(file('x.mov', 1, 'video/quicktime'))).toBe(false)
    expect(embedLabelOf({ name: '  checkout\r\nflow.html ' })).toBe('checkout flow.html')
    expect(EMBED_ACCEPT.split(',')).toEqual(['text/html', 'video/mp4', 'video/webm', '.html', '.htm', '.mp4', '.m4v', '.webm'])
  })
})

describe('placing a ready embed (a block of the top level)', () => {
  const doc = '# Requirements\n\nThe login page.\n\nThe checkout page.\n'

  test('in a paragraph: after it, as its own line of Markdown that reads back as an embed', () => {
    const state = stateOf(doc)
    const tr = insertEmbedAt(state, inside(state, 'login', 3), summary())!
    const markdown = markdownOf(tr.doc)
    expect(markdown).toBe(`# Requirements\n\nThe login page.\n\n[checkout.html](${url()}){embed}\n\nThe checkout page.\n`)
    const again = parseSpecMarkdown(markdown, 'requirements').doc
    expect(again.content!.map((n) => n.type)).toEqual([N.heading, N.paragraph, N.specEmbed, N.paragraph])
    expect(again.content![2]!.attrs).toMatchObject({ href: url(), label: 'checkout.html' })
  })

  test('at the very start of a paragraph: before it; in an empty paragraph: in its place', () => {
    const state = stateOf(doc)
    const before = insertEmbedAt(state, inside(state, 'checkout', 0), summary())!
    expect(markdownOf(before.doc)).toBe(`# Requirements\n\nThe login page.\n\n[checkout.html](${url()}){embed}\n\nThe checkout page.\n`)
    // an empty paragraph the person made for it
    const withEmpty = state.apply(state.tr.insert(inside(state, 'login') + 1, state.schema.nodes[N.paragraph]!.create()))
    const blocks = withEmpty.doc.childCount
    let empty = -1
    withEmpty.doc.forEach((node, offset) => {
      if (node.type.name === N.paragraph && node.content.size === 0) empty = offset + 1
    })
    const replaced = insertEmbedAt(withEmpty, empty, summary())!
    expect(replaced.doc.childCount).toBe(blocks)
    expect(replaced.doc.child(2).type.name).toBe(N.specEmbed)
  })

  test('in a list, a quote, a table or a code block: after the whole top-level block (an embed is never nested)', () => {
    const cases: Array<[string, string]> = [
      ['- first\n- second item\n\nAfter.\n', 'second item'],
      ['> quoted line\n\nAfter.\n', 'quoted line'],
      ['| a | b |\n| --- | --- |\n| cell one | two |\n\nAfter.\n', 'cell one'],
      ['```js\nconst x = 1\n```\n\nAfter.\n', 'const x'],
      ['1. one\n   - nested deep\n\nAfter.\n', 'nested deep'],
    ]
    for (const [markdown, text] of cases) {
      const state = stateOf(markdown)
      const tr = insertEmbedAt(state, inside(state, text, 2), summary())!
      const names = tr.doc.content.content.map((n) => n.type.name)
      expect(names.indexOf(N.specEmbed)).toBe(1)
      expect(names[names.length - 1]).toBe(N.paragraph)
      const out = markdownOf(tr.doc)
      expect(out).toContain(`\n\n[checkout.html](${url()}){embed}\n\nAfter.\n`)
      // and it stays an embed when read again
      expect(parseSpecMarkdown(out, 'requirements').doc.content!.filter((n) => n.type === N.specEmbed)).toHaveLength(1)
    }
  })

  test('front matter stays first; a position past the end or at the top level is taken as it is', () => {
    const steering = stateOf('---\ninclusion: always\n---\n\nUse the design tokens.\n', 'steering')
    const front = steering.doc.firstChild!
    expect(front.type.name).toBe(N.frontMatter)
    const tr = insertEmbedAt(steering, 1, summary())!
    expect(tr.doc.firstChild!.type.name).toBe(N.frontMatter)
    expect(tr.doc.child(1).type.name).toBe(N.specEmbed)
    const state = stateOf(doc)
    expect(insertEmbedAt(state, 10_000, summary())!.doc.lastChild!.type.name).toBe(N.specEmbed)
    expect(insertEmbedAt(state, 0, summary())!.doc.firstChild!.type.name).toBe(N.specEmbed)
    expect(insertEmbedAt(state, -5, summary())!.doc.firstChild!.type.name).toBe(N.specEmbed)
  })

  test('the label is the file name on one line; a name with Markdown punctuation still round-trips', () => {
    const state = stateOf(doc)
    for (const name of ['a [b] (c).html', 'x*y_z`.mp4', 'back\\slash.html', '{embed}.html', 'tab\there.webm']) {
      const tr = insertEmbedAt(state, inside(state, 'login'), summary({ name }))!
      const markdown = markdownOf(tr.doc)
      const embed = parseSpecMarkdown(markdown, 'requirements').doc.content!.find((n) => n.type === N.specEmbed)
      expect(embed?.attrs).toMatchObject({ href: url(), label: name })
    }
  })
})

describe("an embed's line pasted as plain text (EDT-5's smart paste reads it as Markdown)", () => {
  const line = `[Checkout](${url()}){embed}`
  const pasted = (markdown: string, at: string, text: string): string => {
    const state = stateOf(markdown)
    const slice = smartPasteSlice({ types: ['text/plain'], getData: () => text }, state.schema)!
    expect(slice).not.toBeNull()
    return markdownOf(state.apply(state.tr.setSelection(TextSelection.create(state.doc, inside(state, at))).replaceSelection(slice)).doc)
  }

  test('at the end of a paragraph: an embed of its own after it; with text around it, the text joins the paragraph', () => {
    expect(pasted('# R\n\nThe login page.\n', 'login', line)).toBe(`# R\n\nThe login page.\n\n${line}\n`)
    const around = pasted('# R\n\nThe login page.\n', 'login', `Before\n\n${line}\n\nAfter`)
    expect(around).toBe(`# R\n\nThe login page.Before\n\n${line}\n\nAfter\n`)
  })

  test('in a list or a quote: the embed stands at the top level (its Markdown is read there only), the items and the quote stay', () => {
    for (const [markdown, at] of [['# R\n\n- one\n- two\n', 'one'], ['# R\n\n> quoted text\n', 'quoted text']] as const) {
      const out = pasted(markdown, at, line)
      const blocks = parseSpecMarkdown(out, 'requirements').doc.content!
      expect(blocks.filter((n) => n.type === N.specEmbed).map((n) => n.attrs?.href)).toEqual([url()])
      expect(out).toContain(at)
      expect(serializeSpecDoc(specSchema('requirements').nodeFromJSON(parseSpecMarkdown(out, 'requirements').doc))).toBe(out)
    }
  })

  test('an embed line of another organisation is still an embed in the text, which the page never asks about', () => {
    const out = pasted('# R\n\nText.\n', 'Text', `[x](${url(OTHER_ORG)}){embed}`)
    expect(out).toContain(`[x](${url(OTHER_ORG)}){embed}`)
    expect(embedPlan(url(OTHER_ORG), ORG).kind).not.toBe('check')
  })
})

describe('refused before any request (the server answers the same)', () => {
  const docTarget: UploadTarget = { orgId: ORG, projectId: PROJECT, targetType: 'document', targetId: DOC }
  const itemTarget: UploadTarget = { orgId: ORG, projectId: PROJECT, targetType: 'work_item', targetId: ITEM }

  function world() {
    const calls: Array<{ route: string; body?: Record<string, unknown> }> = []
    const deps: AttachmentUploadDeps = {
      client: {
        call: (async (route: string, input: { body?: Record<string, unknown> }) => {
          calls.push({ route, ...(input.body ? { body: input.body } : {}) })
          if (route === 'specs.attachments.create') {
            return { attachment: summary({ status: 'uploading' }), upload: { url: 'https://storage.test/put', method: 'PUT', headers: {}, expiresAt: '2026-12-19T10:15:00.000Z' }, objectId: '66666666-6666-4666-8666-666666666666', url: url() }
          }
          if (route === 'objects.complete') return {}
          if (route === 'specs.attachments.info') return summary()
          throw new Error(route)
        }) as unknown as AttachmentUploadDeps['client']['call'],
      },
      hash: async () => 'a'.repeat(64),
      put: async () => undefined,
      sleep: async () => undefined,
    }
    return { deps, calls }
  }

  async function reason(promise: Promise<unknown>): Promise<string> {
    try {
      await promise
    } catch (error) {
      expect(error).toBeInstanceOf(AttachmentUploadError)
      return (error as AttachmentUploadError).reason
    }
    return 'uploaded'
  }

  test('a prototype up to 5 MB and a video up to 100 MB go to a document; one byte more does not', async () => {
    const w = world()
    expect(await reason(uploadAttachment(w.deps, docTarget, file('checkout.html', ATTACHMENT_LIMITS.maxHtmlBytes, 'text/html')))).toBe('uploaded')
    expect(await reason(uploadAttachment(w.deps, docTarget, file('checkout.html', ATTACHMENT_LIMITS.maxHtmlBytes + 1, 'text/html')))).toBe('tooLarge')
    expect(await reason(uploadAttachment(w.deps, docTarget, file('demo.mp4', 100 * MiB, 'video/mp4')))).toBe('uploaded')
    expect(await reason(uploadAttachment(w.deps, docTarget, file('demo.mp4', 100 * MiB + 1, 'video/mp4')))).toBe('tooLarge')
    expect(await reason(uploadAttachment(w.deps, docTarget, file('demo.webm', 20 * MiB, 'video/webm')))).toBe('uploaded')
    // an image keeps its 10 MB
    expect(await reason(uploadAttachment(w.deps, docTarget, file('big.png', 10 * MiB + 1, 'image/png')))).toBe('tooLarge')
    const created = w.calls.filter((c) => c.route === 'specs.attachments.create').map((c) => [c.body!.contentType, c.body!.sizeBytes, c.body!.name])
    expect(created).toEqual([
      ['text/html', 5 * MiB, 'checkout.html'],
      ['video/mp4', 100 * MiB, 'demo.mp4'],
      ['video/webm', 20 * MiB, 'demo.webm'],
    ])
  })

  test('a prototype or a video goes nowhere but a document; an empty one, a QuickTime film or a PDF neither', async () => {
    const w = world()
    expect(await reason(uploadAttachment(w.deps, itemTarget, html()))).toBe('typeNotAllowed')
    expect(await reason(uploadAttachment(w.deps, { ...itemTarget, targetType: 'comment' }, mp4()))).toBe('typeNotAllowed')
    expect(await reason(uploadAttachment(w.deps, docTarget, file('empty.html', 0, 'text/html')))).toBe('empty')
    expect(await reason(uploadAttachment(w.deps, docTarget, file('film.mov', 10, 'video/quicktime')))).toBe('typeNotAllowed')
    expect(await reason(uploadAttachment(w.deps, docTarget, file('notes.pdf', 10, 'application/pdf')))).toBe('typeNotAllowed')
    expect(w.calls).toEqual([])
  })

  test('Replace takes a prototype or a video only (embedOnly), never an image', async () => {
    const w = world()
    expect(await reason(uploadAttachment(w.deps, docTarget, png(), { embedOnly: true }))).toBe('typeNotAllowed')
    expect(w.calls).toEqual([])
    expect(await reason(uploadAttachment(w.deps, docTarget, html(), { embedOnly: true }))).toBe('uploaded')
    expect(await reason(uploadAttachment(w.deps, docTarget, mp4(), { embedOnly: true }))).toBe('uploaded')
  })

  test('the sentence of each failure says the limit of its kind, or what a document takes', () => {
    expect(uploadFailureKey('tooLarge', { name: 'checkout.html' })).toBe('specs.editor.embeds.tooLargeHtml')
    expect(uploadFailureKey('tooLarge', { name: 'demo', type: 'video/webm' })).toBe('specs.editor.embeds.tooLargeVideo')
    expect(uploadFailureKey('tooLarge', { name: 'shot.png' })).toBe('specs.editor.attachments.tooLarge')
    expect(uploadFailureKey('typeNotAllowed', { name: 'checkout.html' })).toBe('specs.editor.embeds.typeNotAllowed')
    expect(uploadFailureKey('typeNotAllowed', { name: 'notes.pdf' })).toBe('specs.editor.embeds.typeNotAllowed')
    expect(uploadFailureKey('typeNotAllowed', { name: 'shot.png' })).toBe('specs.editor.embeds.typeNotAllowed')
    expect(uploadFailureKey('uploadFailed', { name: 'demo.mp4' })).toBe('specs.editor.attachments.uploadFailed')
    for (const key of ['specs.editor.embeds.tooLargeHtml', 'specs.editor.embeds.tooLargeVideo', 'specs.editor.embeds.typeNotAllowed']) {
      expect(messages[key]).toBeString()
    }
    expect(t('specs.editor.embeds.tooLargeHtml')).toContain('5 MB')
    expect(t('specs.editor.embeds.tooLargeVideo')).toContain('100 MB')
  })
})

/** A few fields of an element: what the placeholder writes. */
class FakeElement {
  className = ''
  contentEditable = ''
  textContent: string | null = ''
  type = ''
  readonly attributes = new Map<string, string>()
  children: FakeElement[] = []
  constructor(readonly tagName: string) {}
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }
  append(...children: FakeElement[]) {
    this.children.push(...children)
  }
  replaceChildren() {
    this.children = []
  }
  addEventListener() {}
  text(): string {
    return [this.textContent ?? '', ...this.children.map((c) => c.text())].filter(Boolean).join(' ')
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the upload placeholders of embeds', () => {
  function uploadsWorld() {
    const calls: string[] = []
    const deleted: string[] = []
    let n = 0
    let release: (() => void) | null = null
    const gate = { held: false }
    const deps: AttachmentUploadDeps = {
      client: {
        call: (async (route: string, input: { params: { attachmentId?: string }; body?: { name: string; contentType: string } }) => {
          calls.push(route)
          if (route === 'specs.attachments.create') {
            n += 1
            const id = `55555555-5555-4555-8555-55555555555${n}`
            // a photo is looked at first, so another file can be created before it
            if (names.length > 0) [names[n - 1], types[n - 1]] = [input.body!.name, input.body!.contentType]
            return { attachment: summary({ id, status: 'uploading', name: input.body!.name, contentType: input.body!.contentType, url: url(ORG, id) }), upload: { url: 'https://storage.test/put', method: 'PUT', headers: {}, expiresAt: '2026-12-19T10:15:00.000Z' }, objectId: '66666666-6666-4666-8666-666666666666', url: url(ORG, id) }
          }
          if (route === 'objects.complete') {
            if (gate.held) await new Promise<void>((resolve) => (release = resolve))
            return {}
          }
          if (route === 'specs.attachments.info') {
            const id = input.params.attachmentId!
            const k = Number(id.slice(-1))
            return summary({ id, url: url(ORG, id), name: names[k - 1] ?? 'x', contentType: types[k - 1] ?? 'text/html' })
          }
          if (route === 'specs.attachments.delete') {
            deleted.push(input.params.attachmentId!)
            return undefined
          }
          throw new Error(route)
        }) as unknown as AttachmentUploadDeps['client']['call'],
      },
      hash: async () => 'a'.repeat(64),
      put: async () => undefined,
      sleep: async () => undefined,
    }
    const names: string[] = []
    const types: string[] = []
    return { deps, calls, deleted, names, types, gate, release: () => release?.() }
  }

  function editorWith(w: ReturnType<typeof uploadsWorld>, markdown = '# Requirements\n\nThe login page.\n') {
    const seen: string[] = []
    const plugin = imageUploadsPlugin({ orgId: ORG, projectId: PROJECT, documentId: DOC, t, deps: w.deps, onMessage: (key) => seen.push(key), hold: () => () => {} })
    const { editor, view } = fakeEditor(stateOf(markdown, 'requirements', [plugin]))
    Object.assign(view, { dom: { ownerDocument: { createElement: (tag: string) => new FakeElement(tag) } }, editable: true })
    const uploads = imageUploadsOf(view.state)!
    uploads.attach(view as unknown as EditorView)
    const placeholders = () => imageUploadsKey.getState(view.state)!.find().map((d) => (d as unknown as { type: { toDOM: FakeElement } }).type.toDOM)
    return { editor, view, uploads, seen, placeholders }
  }

  test('a prototype dropped in a paragraph: a placeholder marked as an embed, then an embed block after the paragraph', async () => {
    const w = uploadsWorld()
    w.names.push('checkout.html')
    w.types.push('text/html')
    const { view, uploads, placeholders } = editorWith(w)
    const at = inside(view.state, 'login', 4)
    uploads.start([html()], at)
    expect([...placeholderPositions(view.state).values()]).toEqual([at])
    expect(placeholders()[0]!.attributes.has('data-embed-upload')).toBe(true)
    expect(markdownOf(view.state.doc)).not.toContain('/attachments/')
    await flush()
    await flush()
    expect(placeholderPositions(view.state).size).toBe(0)
    expect(markdownOf(view.state.doc)).toBe(`# Requirements\n\nThe login page.\n\n[checkout.html](${url(ORG, '55555555-5555-4555-8555-555555555551')}){embed}\n`)
  })

  test('images, a prototype, a video and a PDF together: the PDF is refused with what a document takes; the rest keep their order', async () => {
    const w = uploadsWorld()
    w.names.push('shot.png', 'checkout.html', 'demo.mp4')
    w.types.push('image/png', 'text/html', 'video/mp4')
    const { view, uploads, seen, placeholders } = editorWith(w)
    uploads.start([png(), html(), file('notes.pdf', 10, 'application/pdf'), mp4()], inside(view.state, 'login'))
    expect(seen).toEqual(['specs.editor.embeds.typeNotAllowed'])
    expect(placeholders().map((p) => p.attributes.has('data-embed-upload'))).toEqual([false, true, true])
    for (let i = 0; i < 6; i++) await flush()
    const markdown = markdownOf(view.state.doc)
    expect(markdown.replace(/\(\/api[^)]*\)/g, '()')).toBe('# Requirements\n\nThe login page.![]()\n\n[checkout.html](){embed}\n\n[demo.mp4](){embed}\n')
    expect(new Set(markdown.match(/\(\/api[^)]*\)/g)).size).toBe(3)
  })

  test('a prototype over 5 MB keeps its placeholder saying so, with Remove only; nothing was sent', async () => {
    const w = uploadsWorld()
    const { view, uploads, placeholders } = editorWith(w)
    uploads.start([file('big.html', 5 * MiB + 1, 'text/html') as File], inside(view.state, 'login'))
    await flush()
    const placeholder = placeholders()[0]!
    expect(placeholder.attributes.get('data-state')).toBe('failed')
    expect(placeholder.text()).toContain(t('specs.editor.embeds.tooLargeHtml'))
    expect(w.calls).toEqual([])
    uploads.start([file('long.webm', 100 * MiB + 1, 'video/webm') as File], inside(view.state, 'login'))
    await flush()
    expect(placeholders().map((p) => p.text()).join(' ')).toContain(t('specs.editor.embeds.tooLargeVideo'))
  })

  test('in Suggesting no prototype, video or image is taken ("added in Editing mode"): a suggestion holds text only', () => {
    const w = uploadsWorld()
    const { editor, view, uploads, seen } = editorWith(w)
    installSuggestWriter(editor as never, { mine: new Set(), onNew: () => undefined, onRefused: () => undefined })
    expect(canEditEmbeds(view as unknown as EditorView)).toBe(false)
    uploads.start([html(), mp4()], inside(view.state, 'login'))
    expect(seen).toEqual(['specs.editor.embeds.editingOnly'])
    expect(placeholderPositions(view.state).size).toBe(0)
    expect(w.calls).toEqual([])
    uploads.start([png()], inside(view.state, 'login'))
    expect(seen).toEqual(['specs.editor.embeds.editingOnly', 'specs.editor.embeds.editingOnly'])
    expect(placeholderPositions(view.state).size).toBe(0)
    expect(w.calls).toEqual([])
  })

  test('Suggesting for someone who may not write (a Commenter: the editor is editable, its drafts are sent): no embed is taken, no Replace', () => {
    const w = uploadsWorld()
    const { editor, view, uploads, seen } = editorWith(w)
    expect(canEditEmbeds(view as unknown as EditorView)).toBe(true)
    const off = installSuggestRemote(editor as never, {
      api: { create: () => new Promise(() => undefined), withdraw: () => new Promise(() => undefined) },
      anchor: () => ({ quote: '' }) as never,
      t,
      onRefused: () => undefined,
      setTimer: () => 0,
      clearTimer: () => undefined,
    })
    expect(canEditEmbeds({ editable: true, state: view.state } as unknown as EditorView)).toBe(false)
    uploads.start([html(), mp4()], inside(view.state, 'login'))
    expect(seen).toEqual(['specs.editor.embeds.editingOnly'])
    expect(placeholderPositions(view.state).size).toBe(0)
    expect(w.calls).toEqual([])
    off()
    expect(canEditEmbeds({ editable: true, state: view.state } as unknown as EditorView)).toBe(true)
  })

  test.each([['a prototype', 'checkout.html', 'text/html', html], ['an image', 'shot.png', 'image/png', png]] as const)('Suggesting turned on while %s uploads: not placed, the placeholder goes, the person is told and the upload is deleted', async (_what, name, type, made) => {
    const w = uploadsWorld()
    w.names.push(name)
    w.types.push(type)
    w.gate.held = true
    const { editor, view, uploads, seen } = editorWith(w)
    const before = markdownOf(view.state.doc)
    uploads.start([made()], inside(view.state, 'login'))
    await flush()
    installSuggestWriter(editor as never, { mine: new Set(), onNew: () => undefined, onRefused: () => undefined })
    w.release()
    for (let i = 0; i < 4; i++) await flush()
    expect(placeholderPositions(view.state).size).toBe(0)
    expect(markdownOf(view.state.doc)).toBe(before)
    expect(seen).toEqual(['specs.editor.embeds.editingOnly'])
    expect(w.deleted).toEqual(['55555555-5555-4555-8555-555555555551'])
  })

  test('Replace shows only where the person may change the document: editable, not Suggesting', () => {
    const state = stateOf('# R\n\nText.\n')
    expect(canEditEmbeds({ editable: true, state } as unknown as EditorView)).toBe(true)
    expect(canEditEmbeds({ editable: false, state } as unknown as EditorView)).toBe(false)
  })
})

describe('what an embed asks before it shows anything', () => {
  afterEach(() => forgetEmbedChecks())

  test('only an attachment of this organisation is asked about; anything else is "from elsewhere"', () => {
    expect(embedPlan(url(), ORG)).toEqual({ kind: 'check', attachmentId: ATT })
    for (const href of [
      url(OTHER_ORG),
      'assets/55555555-5555-4555-8555-555555555555-checkout.html',
      'https://evil.example/checkout.html',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      `${url()}/html`,
      `${url()}?download=1`,
      `https://app.example${url()}`,
      `//evil.example${url()}`,
      url().toUpperCase(),
      '',
    ]) {
      expect(embedPlan(href, ORG)).toEqual({ kind: 'blocked' })
    }
  })

  function client(answers: Array<AttachmentSummary | Error>) {
    const calls: Array<{ route: string; attachmentId: string }> = []
    return {
      calls,
      client: {
        call: (async (route: string, input: { params: { attachmentId: string } }) => {
          calls.push({ route, attachmentId: input.params.attachmentId })
          const next = answers.length > 1 ? answers.shift()! : answers[0]!
          if (next instanceof Error) throw next
          if (route === 'specs.attachments.html') return { id: input.params.attachmentId, html: '<p>hi</p>', reaches: [] }
          return next
        }) as unknown as EmbedViewSetup['client']['call'],
      },
    }
  }
  const setupOf = (c: ReturnType<typeof client>) => ({ orgId: ORG, projectId: PROJECT, client: c.client })

  test('a ready HTML file of this project is a prototype; MP4 and WebM are videos; anything else says so', async () => {
    expect((await checkEmbed(setupOf(client([summary()])), ATT)).kind).toBe('prototype')
    forgetEmbedChecks()
    expect((await checkEmbed(setupOf(client([summary({ contentType: 'video/mp4' })])), ATT)).kind).toBe('video')
    forgetEmbedChecks()
    expect((await checkEmbed(setupOf(client([summary({ contentType: 'video/webm' })])), ATT)).kind).toBe('video')
    forgetEmbedChecks()
    expect((await checkEmbed(setupOf(client([summary({ contentType: 'image/png' })])), ATT)).kind).toBe('unsupported')
  })

  test("another project's attachment, or one not ready, is from elsewhere; 404, 410 and 422 are gone", async () => {
    expect((await checkEmbed(setupOf(client([summary({ projectId: OTHER_PROJECT })])), ATT)).kind).toBe('blocked')
    forgetEmbedChecks()
    for (const status of ['uploading', 'rejected', 'pending'] as const) {
      expect((await checkEmbed(setupOf(client([summary({ status: status as AttachmentSummary['status'] })])), ATT)).kind).toBe('blocked')
      forgetEmbedChecks()
    }
    for (const [status, code] of [[404, 'not_found'], [410, 'gone'], [422, 'validation_failed']] as const) {
      expect((await checkEmbed(setupOf(client([apiError(status, code)])), ATT)).kind).toBe('gone')
      forgetEmbedChecks()
    }
  })

  test('an answer is kept for the page; a failure (the network, 500) is asked again', async () => {
    const ok = client([summary()])
    await checkEmbed(setupOf(ok), ATT)
    await checkEmbed(setupOf(ok), ATT)
    expect(ok.calls).toHaveLength(1)
    // the same attachment seen from another project is asked about again (and is from elsewhere there)
    const other = client([summary()])
    expect((await checkEmbed({ ...setupOf(other), projectId: OTHER_PROJECT }, ATT)).kind).toBe('blocked')
    forgetEmbedChecks()
    const flaky = client([apiError(500, 'internal'), summary()])
    await expect(checkEmbed(setupOf(flaky), ATT)).rejects.toThrow()
    expect((await checkEmbed(setupOf(flaky), ATT)).kind).toBe('prototype')
    expect(flaky.calls).toHaveLength(2)
  })

  test("a prototype's text is asked once; a failure is asked again; only the last eight are kept", async () => {
    const c = client([summary()])
    const setup = setupOf(c)
    await prototypeHtml(setup, ATT)
    await prototypeHtml(setup, ATT)
    expect(c.calls.filter((x) => x.route === 'specs.attachments.html')).toHaveLength(1)
    const ids = Array.from({ length: 9 }, (_, i) => `77777777-7777-4777-8777-77777777777${i}`)
    for (const id of ids) await prototypeHtml(setup, id)
    await prototypeHtml(setup, ids[8]!)
    await prototypeHtml(setup, ATT)
    // ATT and the first of the nine were dropped to keep eight
    expect(c.calls.filter((x) => x.route === 'specs.attachments.html').map((x) => x.attachmentId).slice(-1)).toEqual([ATT])
    expect(c.calls.filter((x) => x.route === 'specs.attachments.html')).toHaveLength(11)
    forgetEmbedChecks()
    const failing = client([apiError(503, 'unavailable')])
    await expect(prototypeHtml(setupOf(failing), ATT)).rejects.toThrow()
    await flush()
    await expect(prototypeHtml(setupOf(failing), ATT)).rejects.toThrow()
    expect(failing.calls).toHaveLength(2)
  })

  test('forgetting one embed asks again for it only', async () => {
    const c = client([summary()])
    const setup = setupOf(c)
    await checkEmbed(setup, ATT)
    await checkEmbed(setup, '77777777-7777-4777-8777-777777777777')
    forgetEmbedChecks({ setup, attachmentId: ATT })
    await checkEmbed(setup, ATT)
    await checkEmbed(setup, '77777777-7777-4777-8777-777777777777')
    expect(c.calls.map((x) => x.attachmentId)).toEqual([ATT, '77777777-7777-4777-8777-777777777777', ATT])
  })

  test('a prototype is drawn only on the frames origin: never in a srcdoc frame of the app', () => {
    setIsolatedFrameHost(null)
    try {
      expect(prototypeFramed({})).toBe(false)
      // the page could not install it
      expect(prototypeFramed({ frames: () => false })).toBe(false)
      // the page installs it
      expect(prototypeFramed({ frames: () => (setIsolatedFrameHost({ framesOrigin: 'https://frames.example.test' }), true) })).toBe(true)
      expect(prototypeFramed({})).toBe(true)
      // a page that says yes while no host is set is not believed
      setIsolatedFrameHost(null)
      expect(prototypeFramed({ frames: () => true })).toBe(false)
    } finally {
      setIsolatedFrameHost(null)
    }
  })

  test('the sandbox never gives the app origin; heights stay between 160 and 2,000 pixels', () => {
    expect(PROTOTYPE_SANDBOX.split(' ').sort()).toEqual(['allow-forms', 'allow-scripts'])
    expect(PROTOTYPE_SANDBOX).not.toContain('allow-same-origin')
    expect(PROTOTYPE_SANDBOX).not.toContain('allow-top-navigation')
    expect(PROTOTYPE_SANDBOX).not.toContain('allow-popups')
    expect(clampEmbedHeight(Number.NaN)).toBe(EMBED_HEIGHT.prototype)
    expect(clampEmbedHeight(Number.POSITIVE_INFINITY)).toBe(EMBED_HEIGHT.prototype)
    expect(clampEmbedHeight(-50)).toBe(160)
    expect(clampEmbedHeight(159.6)).toBe(160)
    expect(clampEmbedHeight(480.4)).toBe(480)
    expect(clampEmbedHeight(2000.4)).toBe(2000)
    expect(clampEmbedHeight(1e9)).toBe(2000)
  })
})

describe('a block whose file is not shown: what it is called, and why', () => {
  test('a video that the browser cannot play is still called a Video, and a prototype a Prototype', () => {
    expect(t(embedKindKey('video', null))).toBe('Video')
    expect(t(embedKindKey('prototype', null))).toBe('Prototype')
    // the player gave up, or the file went: the bar keeps what the file is known to be
    for (const shown of ['failed', 'loading', 'gone', 'blocked'] as const) {
      expect(t(embedKindKey(shown, 'video'))).toBe('Video')
      expect(t(embedKindKey(shown, 'prototype'))).toBe('Prototype')
    }
    // nothing is known yet (the first answer is on its way, or never came): as before
    expect(t(embedKindKey('loading', null))).toBe('Prototype')
    expect(t(embedKindKey('failed', null))).toBe('Prototype')
    // what is shown counts, whatever was known of an address the block had before
    expect(t(embedKindKey('prototype', 'video'))).toBe('Prototype')
    expect(t(embedKindKey('video', 'prototype'))).toBe('Video')
  })

  test('the file of a video is there and ready, so the sentence is about playing it; any other failure is about loading', () => {
    expect(t(embedFailureKey('video'))).toBe('This video could not be played. The browser may not be able to play its format.')
    expect(t(embedFailureKey('prototype'))).toBe('This embed could not be loaded')
    expect(t(embedFailureKey('unsupported'))).toBe('This embed could not be loaded')
    expect(t(embedFailureKey('gone'))).toBe('This file is no longer available')
    expect(t(embedFailureKey('blocked'))).toBe("This embed comes from elsewhere and isn't shown here")
  })
})

describe('the transaction a placement makes', () => {
  test('is one step, so Undo takes the embed away in one go', () => {
    const state = stateOf('# R\n\nText here.\n')
    const tr: Transaction = insertEmbedAt(state, inside(state, 'Text', 2), summary())!
    expect(tr.steps).toHaveLength(1)
    const after = state.apply(tr)
    expect(after.doc.child(2).type.name).toBe(N.specEmbed)
    expect(after.apply(after.tr.setSelection(TextSelection.create(after.doc, 1))).doc.child(2).type.name).toBe(N.specEmbed)
  })
})

describe("UX-1: what an embed's bar says of a wireframe's versions", () => {
  const V1 = '66666666-6666-4666-8666-666666666661'
  const V2 = '66666666-6666-4666-8666-666666666662'
  const V3 = '66666666-6666-4666-8666-666666666663'
  const page = (id: string, wireframe?: { version: number; earlier: Array<{ version: number; attachmentId: string }> }) => ({
    id,
    html: '<p>hi</p>',
    reaches: [],
    ...(wireframe ? { wireframe: { id: V1, ...wireframe } } : {}),
  })

  test('a prototype someone uploaded is no wireframe: no version, no list', () => {
    expect(wireframeVersions(page(ATT), page(ATT))).toBeNull()
  })

  test('the first version: "Version 1" and no list (nothing earlier is kept)', () => {
    const own = page(V1, { version: 1, earlier: [] })
    expect(wireframeVersions(own, own)).toEqual({ id: V1, shown: 1, inDocument: 1, earlier: false, options: [] })
  })

  test("version 3 with two earlier ones: the document's first, then newest first; one picked is shown as earlier", () => {
    const own = page(V3, { version: 3, earlier: [{ version: 2, attachmentId: V2 }, { version: 1, attachmentId: V1 }] })
    const options = [
      { attachmentId: V3, version: 3, inDocument: true },
      { attachmentId: V2, version: 2, inDocument: false },
      { attachmentId: V1, version: 1, inDocument: false },
    ]
    expect(wireframeVersions(own, own)).toEqual({ id: V1, shown: 3, inDocument: 3, earlier: false, options })
    // the earlier page answers with its own number (and its own, shorter, list): the document's list is kept
    expect(wireframeVersions(own, page(V1, { version: 1, earlier: [] }))).toEqual({ id: V1, shown: 1, inDocument: 3, earlier: true, options })
    expect(wireframeVersions(own, page(V2))).toMatchObject({ shown: 2, earlier: true })
  })

  test('a page that is no longer in the list (deleted meanwhile) says its own number, or the document\'s', () => {
    const own = page(V3, { version: 3, earlier: [{ version: 2, attachmentId: V2 }] })
    expect(wireframeVersions(own, page(V1, { version: 1, earlier: [] }))).toMatchObject({ shown: 1, earlier: true })
    expect(wireframeVersions(own, page(ATT))).toMatchObject({ shown: 3, earlier: true })
  })

  test('a version that is only proposed is not called the one in the document', () => {
    expect(t(versionWords(true).own, { version: 2 })).toBe('Version 2 (suggested)')
    expect(t(versionWords(true).earlierShown, { shown: 1, version: 2 })).toBe('This is version 1, an earlier one. The suggestion has version 2.')
    expect(t(versionWords(false).own, { version: 2 })).toBe('Version 2 (in the document)')
    expect(t(versionWords(false).earlierShown, { shown: 1, version: 2 })).toBe('This is version 1, an earlier one. The document shows version 2.')
  })

  test('the strings say the version, which one the document has, and a failure', () => {
    expect(t('specs.editor.embeds.version', { version: 2 })).toBe('Version 2')
    expect(t('specs.editor.embeds.versionInDocument', { version: 3 })).toBe('Version 3 (in the document)')
    expect(t('specs.editor.embeds.earlierShown', { shown: 1, version: 3 })).toBe('This is version 1, an earlier one. The document shows version 3.')
    expect(t('specs.editor.embeds.wireframe')).toBe('Wireframe')
    expect(t('specs.editor.embeds.versions')).toBe('Versions of this wireframe')
    expect(t('specs.editor.embeds.versionFailed')).not.toBe('specs.editor.embeds.versionFailed')
  })
})
