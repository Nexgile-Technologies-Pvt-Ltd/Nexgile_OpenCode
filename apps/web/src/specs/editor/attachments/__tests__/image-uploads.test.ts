/**
 * SPC-17: images pasted, dropped and inserted into a spec document (`../image-uploads.ts`) and how the page draws an
 * attachment image (`../image-view.ts`), as state and data: the editor state is real (SPC-15's schema), the view is a
 * stand-in holding it, and the placeholder's DOM is a few fields (no DOM in unit tests; the end-to-end test pastes,
 * drops and inserts).
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { Fragment, Slice } from '@tiptap/pm/model'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { PlatformApiError, type AttachmentSummary, type PlatformErrorCode } from '@nexgile/platform-client'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { N, parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { dataUrlImages, imageFilesOf, ImageUploads, imageUploadsKey, imageUploadsOf, imageUploadsPlugin, insertImageAt, pastedFiles, placeholderPositions, type ImageUploadsSetup } from '../image-uploads'
import { checkAttachment, forgetAttachmentChecks, imagePlan, imageWords } from '../image-view'
import type { AttachmentUploadDeps } from '../upload'

const ORG = '11111111-1111-4111-8111-111111111111'
const OTHER_ORG = '99999999-9999-4999-8999-999999999999'
const PROJECT = '22222222-2222-4222-8222-222222222222'
const OTHER_PROJECT = '88888888-8888-4888-8888-888888888888'
const DOC = '33333333-3333-4333-8333-333333333333'
const ATT = '55555555-5555-4555-8555-555555555555'
const url = (org = ORG, id = ATT) => `/api/v1/orgs/${org}/attachments/${id}`

const messages = LOCALE_REGISTRY.en.messages as Record<string, string>
const t = (key: string, values?: Record<string, unknown>) => (messages[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? ''))
const schema = specSchema('requirements')

function stateOf(markdown: string, plugins = [] as ReturnType<typeof imageUploadsPlugin>[]): EditorState {
  return EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc), plugins })
}

/** The end of the first paragraph whose text includes `text`. */
function endOf(state: EditorState, text: string): number {
  let at = -1
  state.doc.descendants((node, pos) => {
    if (at === -1 && node.type.name === N.paragraph && node.textContent.includes(text)) at = pos + 1 + node.content.size
    return at === -1
  })
  if (at === -1) throw new Error(`no paragraph with ${text}`)
  return at
}

function summary(extra: Partial<AttachmentSummary> = {}): AttachmentSummary {
  return {
    id: ATT,
    projectId: PROJECT,
    targetType: 'document',
    targetId: DOC,
    documentId: DOC,
    name: 'shot.png',
    contentType: 'image/png',
    sizeBytes: 2048,
    status: 'ready',
    width: 640,
    height: 480,
    url: url(),
    createdBy: null,
    createdByName: null,
    createdAt: '2026-12-03T10:00:00.000Z',
    ...extra,
  }
}

const apiError = (status: number, code: PlatformErrorCode) => new PlatformApiError({ status, code, message: code, requestId: 'r' })

/** A few fields of an element: what the placeholder writes and what a click needs. */
class FakeElement {
  className = ''
  contentEditable = ''
  textContent: string | null = ''
  type = ''
  readonly attributes = new Map<string, string>()
  children: FakeElement[] = []
  private readonly listeners = new Map<string, Array<(event: { preventDefault(): void }) => void>>()
  readonly ownerDocument = { defaultView: { innerHeight: 700 } }
  /** Where it stands in a window 700 high, and how it was brought into view. */
  top = 0
  readonly shown: string[] = []
  constructor(readonly tagName: string) {}
  getBoundingClientRect() {
    return { top: this.top, bottom: this.top + 20 }
  }
  scrollIntoView({ block }: { block: string }) {
    this.shown.push(block)
  }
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
  addEventListener(type: string, listener: (event: { preventDefault(): void }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }
  click() {
    for (const listener of this.listeners.get('click') ?? []) listener({ preventDefault: () => undefined })
  }
  /** The texts of this element and its children. */
  text(): string {
    return [this.textContent ?? '', ...this.children.map((c) => c.text())].filter(Boolean).join(' ')
  }
  find(attribute: string): FakeElement | undefined {
    return this.children.find((c) => c.attributes.has(attribute))
  }
}

const fakeDocument = { createElement: (tag: string) => new FakeElement(tag) }

/** A view holding the state: dispatch applies the transaction. */
function fakeView(state: EditorState) {
  const view = {
    state,
    editable: true,
    dom: { ownerDocument: fakeDocument },
    /** The element of each node that was asked for. */
    nodes: new Map<number, FakeElement>(),
    nodeDOM(at: number) {
      const element = view.nodes.get(at) ?? new FakeElement('p')
      view.nodes.set(at, element)
      return element
    },
    dispatch(tr: Transaction) {
      view.state = view.state.apply(tr)
    },
  }
  return view
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

interface World {
  deps: AttachmentUploadDeps
  calls: string[]
  deleted: string[]
  failPut: { error: Error | null }
}

function world(): World {
  const calls: string[] = []
  const deleted: string[] = []
  const failPut = { error: null as Error | null }
  let n = 0
  const deps: AttachmentUploadDeps = {
    client: {
      call: (async (route: string, input: { params: { attachmentId?: string } }) => {
        calls.push(route)
        if (route === 'specs.attachments.create') {
          n += 1
          const id = `55555555-5555-4555-8555-55555555555${n}`
          return { attachment: summary({ id, status: 'uploading', url: url(ORG, id) }), upload: { url: 'https://storage.test/put', method: 'PUT', headers: {}, expiresAt: '2026-12-03T10:15:00.000Z' }, objectId: '66666666-6666-4666-8666-666666666666', url: url(ORG, id) }
        }
        if (route === 'objects.complete') return {}
        if (route === 'specs.attachments.info') return summary({ id: input.params.attachmentId!, url: url(ORG, input.params.attachmentId!) })
        if (route === 'specs.attachments.delete') {
          deleted.push(input.params.attachmentId!)
          return undefined
        }
        throw new Error(route)
      }) as unknown as AttachmentUploadDeps['client']['call'],
    },
    hash: async () => 'a'.repeat(64),
    put: async () => {
      if (failPut.error) throw failPut.error
    },
    sleep: async () => undefined,
  }
  return { deps, calls, deleted, failPut }
}

const png = (name = 'shot.png') => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])], name, { type: 'image/png' })

/** What holds the page now, each with the key of its question. */
const held: Array<string | undefined> = []
const hold = (about?: string) => {
  held.push(about)
  return () => void held.splice(held.indexOf(about), 1)
}

function setupWith(w: World, messagesSeen: string[] = [], about: Array<string | undefined> = []): ImageUploadsSetup {
  return { orgId: ORG, projectId: PROJECT, documentId: DOC, t, deps: w.deps, onMessage: (key, files) => void (messagesSeen.push(key), about.push(files)), hold }
}

/** An editor state with the plugin, a view over it and the plugin's uploads. */
function editor(w: World, markdown = '# Requirements\n\nThe login page.\n', seen: string[] = [], about: Array<string | undefined> = []) {
  const plugin = imageUploadsPlugin(setupWith(w, seen, about))
  const view = fakeView(stateOf(markdown, [plugin]))
  const uploads = imageUploadsOf(view.state)!
  uploads.attach(view as unknown as EditorView)
  return { view, uploads }
}

const placeholderOf = (view: ReturnType<typeof fakeView>) => {
  const decorations = imageUploadsKey.getState(view.state)!.find()
  return decorations.map((d) => (d as unknown as { type: { toDOM: FakeElement } }).type.toDOM)
}

describe('picking what to upload', () => {
  test('image files by type, or by name without one; other files counted', () => {
    const files = [png(), new File(['x'], 'photo.JPG'), new File(['%PDF'], 'spec.pdf', { type: 'application/pdf' }), new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' })]
    const { images, others } = imageFilesOf(files)
    expect(images.map((f) => f.name)).toEqual(['shot.png', 'photo.JPG'])
    expect(others).toBe(2)
    expect(imageFilesOf(null)).toEqual({ images: [], others: 0 })
  })

  test('AC8: base64 images of pasted HTML become files; other data URLs are left alone', () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const b64 = btoa(String.fromCharCode(...bytes))
    const html = `<p>Before</p><img alt="a" src="data:image/png;base64,${b64}"><img src='data:image/jpeg;base64,${b64}'><img src="data:image/svg+xml;base64,PHN2Zy8+"><img src="https://example.com/x.png">`
    const { files, tooLarge } = dataUrlImages(html)
    expect(tooLarge).toBe(0)
    expect(files.map((f) => [f.name, f.type, f.size])).toEqual([
      ['image.png', 'image/png', 8],
      ['image.jpg', 'image/jpeg', 8],
    ])
    expect(dataUrlImages('<p>no images</p>')).toEqual({ files: [], tooLarge: 0, tooMany: 0, marked: '<p>no images</p>' })
    // past 10 MB: counted, never decoded
    const huge = `<img src="data:image/png;base64,${'A'.repeat(14_000_000)}">`
    expect(dataUrlImages(huge)).toEqual({ files: [], tooLarge: 1, tooMany: 0, marked: huge })
  })

  test('forty pictures of a document are forty files, each with its place in the text; past a hundred the rest is counted', () => {
    const picture = '<img width=10 src="data:image/png;base64,iVBORw0KGgo=" alt="x">'
    const forty = dataUrlImages(Array.from({ length: 40 }, (_, n) => `<p>Step ${n}</p>${picture}`).join(''))
    expect(forty.files.length).toBe(40)
    expect(forty.marked).toStartWith('<p>Step 0</p>\ue100<p>Step 1</p>\ue101<p>')
    expect(forty.marked).not.toContain('<img')
    expect(dataUrlImages(picture.repeat(103))).toMatchObject({ tooMany: 3, tooLarge: 0 })
  })

  test('a picture of the cells or the text that came with it is not uploaded; a copied picture, and any other file, is', () => {
    const cells = '<html><head><style>td {}</style></head><body><table><tr><td>Reading</td><td>5 s</td></tr></table></body></html>'
    expect(pastedFiles([png()], cells)).toEqual([])
    const copied = '<meta charset="utf-8"><!-- a picture --><img src="https://example.com/x.png" alt="A plan">'
    expect(pastedFiles([png()], copied).length).toBe(1)
    expect(pastedFiles([png()], '').length).toBe(1)
    expect(pastedFiles([new File(['x'], 'clip.mp4', { type: 'video/mp4' })], cells).length).toBe(1)
  })
})

describe('placing the ready image', () => {
  test('inline at the place in a paragraph; the Markdown is an attachment link, never a data URL', () => {
    const state = stateOf('# Requirements\n\nThe login page.\n')
    const tr = insertImageAt(state, endOf(state, 'login'), summary())!
    const markdown = serializeSpecDoc(tr.doc)
    expect(markdown).toContain(`The login page.![](${url()})`)
    expect(markdown).not.toContain('data:')
  })

  test('where text cannot hold an image (a heading boundary, the end of the document): a paragraph of its own', () => {
    const state = stateOf('# Requirements\n\nThe login page.\n')
    const tr = insertImageAt(state, state.doc.content.size, summary())!
    expect(serializeSpecDoc(tr.doc).trimEnd().endsWith(`![](${url()})`)).toBe(true)
    expect(tr.doc.lastChild!.type.name).toBe(N.paragraph)
  })
})

/** Pastes HTML as ProseMirror does: the plugin's own reading of the string, the slice, then its `handlePaste`. */
function pasteHtml(view: ReturnType<typeof fakeView>, html: string, slice: (marked: string) => Slice, files: File[] = []): boolean {
  const { props } = imageUploadsKey.get(view.state)! as unknown as { props: { transformPastedHTML(html: string): string; transformPasted(slice: Slice): Slice; handlePaste(view: unknown, event: unknown, slice: Slice): boolean } }
  const read = props.transformPasted(slice(props.transformPastedHTML(html)))
  return props.handlePaste(view, { clipboardData: { files, getData: (type: string) => (type === 'text/html' ? html : '') } }, read)
}

/** The paragraphs of simple HTML (`<p>…</p>` only) as a slice. */
const paragraphs = (html: string) => {
  const texts = [...html.matchAll(/<p>(.*?)<\/p>/g)].map((m) => m[1]!)
  return new Slice(Fragment.fromArray(texts.map((text) => schema.nodes[N.paragraph]!.create(null, text ? schema.text(text) : null))), 1, 1)
}

describe('pictures among pasted text', () => {
  const PICTURE = '<img src="data:image/png;base64,iVBORw0KGgo=">'

  test('each stays where it stood in the text, and no character that held its place is left', async () => {
    const w = world()
    const { view } = editor(w)
    const at = endOf(view.state, 'login')
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)))
    const html = `<p> First:</p><p>${PICTURE}</p><p>Second ${PICTURE} and third ${PICTURE}.</p><p>End</p>`
    expect(pasteHtml(view, html, paragraphs)).toBe(true)
    expect(serializeSpecDoc(view.state.doc)).toContain('The login page. First:\n\n')
    expect(view.state.doc.textContent).toBe('RequirementsThe login page. First:Second  and third .End')
    const places = [...placeholderPositions(view.state).values()]
    expect(places.map((pos) => [view.state.doc.resolve(pos).parent.textContent, view.state.doc.resolve(pos).parentOffset])).toEqual([
      ['', 0],
      ['Second  and third .', 7],
      ['Second  and third .', 18],
    ])
    for (let i = 0; i < 20 && placeholderPositions(view.state).size > 0; i += 1) await flush()
    expect(serializeSpecDoc(view.state.doc).replace(/!\[\]\([^)]*attachments[^)]*(\d)\)/g, '![$1]')).toContain('First:\n\n![1]\n\nSecond ![2] and third ![3].\n\nEnd')
  })

  test('at most four are sent at a time; every one is placed', async () => {
    const w = world()
    const { view, uploads } = editor(w)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, endOf(view.state, 'login'))))
    pasteHtml(view, `<p>${PICTURE.repeat(40)}</p>`, paragraphs)
    expect(uploads.states().size).toBe(40)
    expect(w.calls.filter((c) => c === 'specs.attachments.create').length).toBeLessThanOrEqual(4)
    for (let i = 0; i < 200 && uploads.states().size > 0; i += 1) await flush()
    expect(serializeSpecDoc(view.state.doc).split('![](/api/v1/orgs/').length - 1).toBe(40)
  })

  test("a paste without pictures after one with them is the editor's own", () => {
    const w = world()
    const { view } = editor(w)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, endOf(view.state, 'login'))))
    pasteHtml(view, `<p>${PICTURE}</p>`, paragraphs)
    expect(pasteHtml(view, '<p>plain</p>', paragraphs)).toBe(false)
  })
})

describe('the upload placeholders', () => {
  test('AC1: a pasted image is uploaded where the caret was; its placeholder becomes the image once ready', async () => {
    const w = world()
    const { view, uploads } = editor(w)
    const at = endOf(view.state, 'login')
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)))
    uploads.start([png()])
    expect([...placeholderPositions(view.state).values()]).toEqual([at])
    expect(placeholderOf(view)[0]!.attributes.get('data-state')).toBe('uploading')
    // nothing is in the document (nobody else sees a placeholder)
    expect(serializeSpecDoc(view.state.doc)).not.toContain('/attachments/')
    await flush()
    await flush()
    expect(w.calls).toEqual(['specs.attachments.create', 'objects.complete', 'specs.attachments.info'])
    expect(placeholderPositions(view.state).size).toBe(0)
    expect(serializeSpecDoc(view.state.doc)).toContain(`The login page.![](${url(ORG, '55555555-5555-4555-8555-555555555551')})`)
  })

  test('a file that goes to the caret is brought into the window, a prototype to its middle; nobody who scrolled away is moved', async () => {
    const shownOf = async (file: File, meanwhile: (placeholder: FakeElement) => void, at?: number) => {
      const { view, uploads } = editor(world())
      uploads.start([file], at)
      const [placeholder] = placeholderOf(view)
      meanwhile(placeholder!)
      await flush()
      await flush()
      expect(placeholderPositions(view.state).size).toBe(0)
      return [placeholder!.shown, [...view.nodes.values()].flatMap((element) => element.shown)]
    }
    const html = new File(['<p>Pay</p>'], 'checkout.html', { type: 'text/html' })
    expect(await shownOf(png(), () => undefined)).toEqual([['nearest'], ['nearest']])
    expect(await shownOf(html, () => undefined)).toEqual([['nearest'], ['center']])
    expect(await shownOf(html, (placeholder) => (placeholder.top = 900))).toEqual([['nearest'], []])
    expect(await shownOf(html, (placeholder) => (placeholder.top = -40))).toEqual([['nearest'], []])
    // dropped: it is where the pointer is
    expect(await shownOf(html, () => undefined, 2)).toEqual([[], []])
  })

  test('the placeholder moves with edits made meanwhile', async () => {
    const w = world()
    const { view, uploads } = editor(w)
    const at = endOf(view.state, 'login')
    uploads.start([png()], at)
    // someone types before it while it uploads
    view.dispatch(view.state.tr.insertText('Before. ', endOf(view.state, 'login') - 'The login page.'.length))
    expect([...placeholderPositions(view.state).values()]).toEqual([at + 'Before. '.length])
    await flush()
    await flush()
    expect(serializeSpecDoc(view.state.doc)).toContain(`Before. The login page.![](`)
  })

  test('AC14: storage down: "Upload failed" with Retry and Remove, nothing inserted; Retry inserts it once', async () => {
    const w = world()
    const { view, uploads } = editor(w)
    w.failPut.error = new Error('network')
    uploads.start([png()], endOf(view.state, 'login'))
    await flush()
    await flush()
    const [id, state] = [...uploads.states()][0]!
    expect(state).toEqual({ phase: 'failed', reason: 'uploadFailed', retryable: true })
    const element = placeholderOf(view)[0]!
    expect(element.text()).toContain('Upload failed')
    expect(element.find('data-image-upload-retry')).toBeDefined()
    expect(element.find('data-image-upload-remove')).toBeDefined()
    expect(serializeSpecDoc(view.state.doc)).not.toContain('/attachments/')

    w.failPut.error = null
    element.find('data-image-upload-retry')!.click()
    await flush()
    await flush()
    expect(uploads.states().has(id)).toBe(false)
    const markdown = serializeSpecDoc(view.state.doc)
    expect(markdown.match(/\/attachments\//g)).toHaveLength(1)
    // one attachment: the retry sent the same create again (its Idempotency-Key is kept)
    expect(w.calls.filter((c) => c === 'specs.attachments.create')).toHaveLength(2)
  })

  test('a refusal shows its sentence and Remove only; Remove deletes the upload already made', async () => {
    const w = world()
    w.deps.client.call = (async (route: string, input: { params: { attachmentId?: string } }) => {
      if (route === 'specs.attachments.create') return { attachment: summary({ status: 'uploading' }), upload: { url: 'https://storage.test/put', method: 'PUT', headers: {}, expiresAt: '2026-12-03T10:15:00.000Z' }, objectId: 'o', url: url() }
      if (route === 'objects.complete') return {}
      if (route === 'specs.attachments.info') throw new PlatformApiError({ status: 422, code: 'image_too_large', message: 'x', details: { attachmentId: ATT } })
      if (route === 'specs.attachments.delete') {
        w.deleted.push(input.params.attachmentId!)
        return undefined
      }
      throw new Error(route)
    }) as unknown as AttachmentUploadDeps['client']['call']
    const { view, uploads } = editor(w)
    uploads.start([png()], endOf(view.state, 'login'))
    await flush()
    await flush()
    const element = placeholderOf(view)[0]!
    expect(element.attributes.get('data-reason')).toBe('imageTooLarge')
    expect(element.text()).toContain(messages['specs.editor.attachments.imageTooLarge']!)
    expect(element.find('data-image-upload-retry')).toBeUndefined()
    element.find('data-image-upload-remove')!.click()
    expect(placeholderPositions(view.state).size).toBe(0)
    expect(w.deleted).toEqual([ATT])
  })

  test('AC11: the quota and uploads-paused sentences', async () => {
    for (const [code, status, key] of [
      ['quota_exceeded', 402, 'specs.editor.attachments.quotaExceeded'],
      ['feature_disabled', 403, 'specs.editor.attachments.uploadsPaused'],
    ] as const) {
      const w = world()
      w.deps.client.call = (async () => {
        throw apiError(status, code)
      }) as unknown as AttachmentUploadDeps['client']['call']
      const { view, uploads } = editor(w)
      uploads.start([png()], endOf(view.state, 'login'))
      await flush()
      await flush()
      expect(placeholderOf(view)[0]!.text()).toContain(messages[key]!)
    }
  })

  test('a file that is not an image, a prototype or a video is refused before any request (EDT-3: the sentence names what a document takes)', () => {
    const w = world()
    const seen: string[] = []
    const { view, uploads } = editor(w, undefined, seen)
    uploads.start([new File(['%PDF'], 'spec.pdf', { type: 'application/pdf' })], endOf(view.state, 'login'))
    expect(seen).toEqual(['specs.editor.embeds.typeNotAllowed'])
    expect(placeholderPositions(view.state).size).toBe(0)
    expect(w.calls).toEqual([])
  })

  test('of several files, each one that is refused says which it is', async () => {
    const w = world()
    w.deps.client.call = (async () => {
      throw apiError(422, 'type_not_allowed')
    }) as unknown as AttachmentUploadDeps['client']['call']
    const about: Array<string | undefined> = []
    const { view, uploads } = editor(w, undefined, [], about)
    const other = (name: string) => new File(['x'], name, { type: 'application/pdf' })
    uploads.start([new File(['x'], '坏的.png', { type: 'image/png' }), other('合同.pdf'), other('b.pdf')], endOf(view.state, 'login'))
    await flush()
    await flush()
    expect(about).toEqual(['合同.pdf, b.pdf'])
    expect(placeholderOf(view)[0]!.text()).toStartWith(`坏的.png: ${messages['specs.editor.embeds.typeNotAllowed']}`)
    uploads.start([other('1.pdf'), other('2.pdf'), other('3.pdf'), other('4.pdf'), other('5.pdf')])
    expect(about.at(-1)).toBe('1.pdf, 2.pdf, 3.pdf (+2)')
  })

  test('the editor closing stops its uploads', async () => {
    const w = world()
    const { view, uploads } = editor(w)
    uploads.start([png()], endOf(view.state, 'login'))
    uploads.destroy()
    await flush()
    await flush()
    expect(serializeSpecDoc(view.state.doc)).not.toContain('/attachments/')
  })

  test('while a picture is on its way the page is not left without a question; one that failed, was removed or is there holds nothing', async () => {
    const w = world()
    const { view, uploads } = editor(w)
    const at = () => endOf(view.state, 'login')
    held.length = 0
    uploads.start([png('a.png'), png('b.png')], at())
    expect(held).toEqual(['specs.uploads.leaving'])
    expect(messages[held[0]!]).toBe('The file is still on its way. If you go on, the upload stops.')
    await flush()
    await flush()
    expect([held, uploads.states().size]).toEqual([[], 0])

    w.failPut.error = new Error('no connection')
    uploads.start([png('c.png')], at())
    expect(held).toHaveLength(1)
    await flush()
    await flush()
    // the person reads that it failed, and may go
    expect([held, [...uploads.states().values()].map((s) => s.phase)]).toEqual([[], ['failed']])
    const [failed] = uploads.states().keys()
    uploads.retry(failed!)
    expect(held).toHaveLength(1)
    uploads.remove(failed!)
    expect(held).toEqual([])

    // the editor ends, and with it the page: nothing is held any more
    uploads.start([png('d.png')], at())
    expect(held).toHaveLength(1)
    uploads.destroy()
    expect(held).toEqual([])
  })

  test('a picture that is taken away while the server looks at it is deleted there', async () => {
    const w = world()
    const call = w.deps.client.call as unknown as (route: string, input: unknown) => Promise<unknown>
    w.deps.client.call = ((route: string, input: unknown) => (route === 'specs.attachments.info' ? new Promise(() => {}) : call(route, input))) as unknown as AttachmentUploadDeps['client']['call']
    const { view, uploads } = editor(w)
    uploads.start([png()], endOf(view.state, 'login'))
    await flush()
    await flush()
    expect([...uploads.states().values()]).toEqual([{ phase: 'checking' }])
    uploads.remove([...uploads.states().keys()][0]!)
    await flush()
    expect(w.deleted).toEqual(['55555555-5555-4555-8555-555555555551'])
  })

  test('files that are added together stand in the order of the person, whichever is there first', async () => {
    // (pictures and videos mixed: a video stands between paragraphs, so it goes behind the line that holds the pictures)
    const orders = [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]]
    const video = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: 'video/mp4' })
    const [line, heading] = [(s: EditorState) => endOf(s, 'login'), (s: EditorState) => s.doc.firstChild!.nodeSize - 1]
    for (const [where, at, file] of [['pictures in a line', line, png], ['pictures in a heading', heading, png], ['videos in a line', line, video], ['videos in a heading', heading, video]] as const) {
      for (const order of orders) {
        const w = world()
        const arrive = new Map<string, () => void>()
        w.deps.put = (_url, _headers, file) => new Promise((resolve) => arrive.set(file.name[0]!, () => resolve()))
        // the number of each file is the last figure of its address
        const call = w.deps.client.call as unknown as (route: string, input: { body?: { name: string } }) => Promise<{ attachment: AttachmentSummary }>
        w.deps.client.call = (async (route: string, input: { body?: { name: string } }) => {
          const answer = await call(route, input)
          if (route !== 'specs.attachments.create') return answer
          const id = ATT.slice(0, -1) + input.body!.name[0]!
          return { ...answer, attachment: { ...answer.attachment, id, url: url(ORG, id) } }
        }) as unknown as AttachmentUploadDeps['client']['call']
        const { view, uploads } = editor(w)
        uploads.start([file('1.x'), file('2.x')], at(view.state))
        uploads.start([file('3.x')], at(view.state))
        await flush()
        for (const n of order) {
          arrive.get(String(n))!()
          for (let i = 0; i < 4; i += 1) await flush()
        }
        const placed = [...serializeSpecDoc(view.state.doc).matchAll(/attachments\/[0-9a-f-]+(\d)\)/g)].map((m) => Number(m[1]))
        expect([where, order, placed]).toEqual([where, order, [1, 2, 3]])
      }
    }
  })

  test('another plugin comes while a picture is on its way: the editor makes the plugins anew, and the picture arrives', async () => {
    const w = world()
    const { view, uploads } = editor(w)
    uploads.start([png()], endOf(view.state, 'login'))
    uploads.leave()
    uploads.attach(view as unknown as EditorView)
    await flush()
    await flush()
    expect(serializeSpecDoc(view.state.doc)).toContain('/attachments/')

    // nobody takes it up again: the editor has ended
    uploads.start([png()], endOf(view.state, 'login'))
    uploads.leave()
    await flush()
    expect(uploads.states().size).toBe(0)
  })

  test('the uploads of another editor are its own', () => {
    const a = new ImageUploads(setupWith(world()))
    expect(a.states().size).toBe(0)
  })
})

describe('drawing an attachment image', () => {
  beforeEach(() => forgetAttachmentChecks())

  test('AC16: another organisation never asked; a path that is no attachment blocked; https loads; unsafe as text', () => {
    expect(imagePlan(url(OTHER_ORG), ORG)).toEqual({ kind: 'blocked' })
    expect(imagePlan(url(), ORG)).toEqual({ kind: 'check', attachmentId: ATT })
    expect(imagePlan('/api/v1/orgs/acme/attachments/x', ORG)).toEqual({ kind: 'blocked' })
    expect(imagePlan('https://example.com/a.png', ORG)).toEqual({ kind: 'https' })
    expect(imagePlan('javascript:alert(1)', ORG)).toEqual({ kind: 'unsafe' })
    expect(imagePlan('data:image/png;base64,AAAA', ORG)).toEqual({ kind: 'unsafe' })
  })

  test('#1121: the words typed for a picture come back from the Markdown as they were written, in a line and in a table', () => {
    expect(imageWords('  Street plan\nof  Mill Lane 🚰 ')).toBe('Street plan of Mill Lane 🚰')
    expect(imageWords('a ] b [c](x) \\ `d` <script>')).toBe("a ) b (c)(x) / 'd' ‹script›")
    for (const typed of ['خريطة الشارع 街道図', 'ends with \\', '](javascript:alert(1)) ![x', '<b>**bold**</b> | _x_ $1 `code', '{embed} &amp; "quoted"']) {
      const words = imageWords(typed)
      for (const before of [`Text ![](${url()}) more.\n`, `| A | B |\n| --- | --- |\n| ![](${url()}) | b |\n`]) {
        const parsed = parseSpecMarkdown(before, 'requirements')
        const written = JSON.parse(JSON.stringify(parsed.doc), (_, value) => (value?.type === N.image ? { ...value, attrs: { ...value.attrs, alt: words } } : value))
        const markdown = serializeSpecDoc(written, parsed.meta)
        const images: unknown[] = []
        schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc).descendants((node) => void (node.type.name === N.image && images.push([node.attrs.alt, node.attrs.src])))
        expect(images).toEqual([[words, url()]])
      }
    }
  })

  test("AC16: this organisation's attachment loads only when it is this project's; one question per attachment", async () => {
    let asked = 0
    const client = (projectId: string) => ({
      call: (async () => {
        asked += 1
        return summary({ projectId })
      }) as unknown as AttachmentUploadDeps['client']['call'],
    })
    expect(await checkAttachment({ orgId: ORG, projectId: PROJECT, client: client(PROJECT) }, ATT)).toBe('show')
    expect(await checkAttachment({ orgId: ORG, projectId: PROJECT, client: client(PROJECT) }, ATT)).toBe('show')
    expect(asked).toBe(1)
    expect(await checkAttachment({ orgId: ORG, projectId: PROJECT, client: client(OTHER_PROJECT) }, '77777777-7777-4777-8777-777777777777')).toBe('blocked')
  })

  test('C10: no answer is "no longer available"; a failure is asked again', async () => {
    const failing = (error: Error) => ({ call: (async () => Promise.reject(error)) as unknown as AttachmentUploadDeps['client']['call'] })
    expect(await checkAttachment({ orgId: ORG, projectId: PROJECT, client: failing(apiError(404, 'not_found')) }, ATT)).toBe('gone')
    forgetAttachmentChecks()
    await expect(checkAttachment({ orgId: ORG, projectId: PROJECT, client: failing(apiError(500, 'internal')) }, ATT)).rejects.toBeInstanceOf(PlatformApiError)
    // not kept: asked again
    expect(await checkAttachment({ orgId: ORG, projectId: PROJECT, client: { call: (async () => summary()) as unknown as AttachmentUploadDeps['client']['call'] } }, ATT)).toBe('show')
  })

  test('an image that did not load is checked again: its file gone (410) is "no longer available"', async () => {
    const setup = { orgId: ORG, projectId: PROJECT }
    const ok = { call: (async () => summary()) as unknown as AttachmentUploadDeps['client']['call'] }
    const gone = { call: (async () => Promise.reject(apiError(410, 'gone'))) as unknown as AttachmentUploadDeps['client']['call'] }
    expect(await checkAttachment({ ...setup, client: ok }, ATT)).toBe('show')
    // kept: the same answer without asking
    expect(await checkAttachment({ ...setup, client: gone }, ATT)).toBe('show')
    forgetAttachmentChecks({ setup, attachmentId: ATT })
    expect(await checkAttachment({ ...setup, client: gone }, ATT)).toBe('gone')
  })

  test('every sentence the editor shows is in English', () => {
    for (const key of ['retry', 'remove', 'cancel', 'checking', 'uploading', 'insertImage', 'loading', 'gone', 'loadFailed', 'blocked']) expect(messages[`specs.editor.attachments.${key}`]).toBeString()
    expect(messages['specs.editor.attachments.gone']).toBe('This image is no longer available')
    expect(messages['specs.editor.attachments.loadFailed']).toBe('Image could not be loaded')
    expect(t('specs.editor.attachments.uploading', { percent: 40 })).toContain('40')
  })
})
