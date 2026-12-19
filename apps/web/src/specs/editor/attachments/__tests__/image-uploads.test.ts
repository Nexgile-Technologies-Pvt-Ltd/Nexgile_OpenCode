/**
 * SPC-17: images pasted, dropped and inserted into a spec document (`../image-uploads.ts`) and how the page draws an
 * attachment image (`../image-view.ts`), as state and data: the editor state is real (SPC-15's schema), the view is a
 * stand-in holding it, and the placeholder's DOM is a few fields (no DOM in unit tests; the end-to-end test pastes,
 * drops and inserts).
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { PlatformApiError, type AttachmentSummary, type PlatformErrorCode } from '@nexgile/platform-client'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { N, parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { dataUrlImages, imageFilesOf, ImageUploads, imageUploadsKey, imageUploadsOf, imageUploadsPlugin, insertImageAt, placeholderPositions, type ImageUploadsSetup } from '../image-uploads'
import { checkAttachment, forgetAttachmentChecks, imagePlan } from '../image-view'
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

function setupWith(w: World, messagesSeen: string[] = []): ImageUploadsSetup {
  return { orgId: ORG, projectId: PROJECT, documentId: DOC, t, deps: w.deps, onMessage: (key) => messagesSeen.push(key) }
}

/** An editor state with the plugin, a view over it and the plugin's uploads. */
function editor(w: World, markdown = '# Requirements\n\nThe login page.\n', seen: string[] = []) {
  const plugin = imageUploadsPlugin(setupWith(w, seen))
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
    expect(dataUrlImages('<p>no images</p>')).toEqual({ files: [], tooLarge: 0 })
    // past 10 MB: counted, never decoded
    const huge = `<img src="data:image/png;base64,${'A'.repeat(14_000_000)}">`
    expect(dataUrlImages(huge)).toEqual({ files: [], tooLarge: 1 })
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

  test('the editor closing stops its uploads', async () => {
    const w = world()
    const { view, uploads } = editor(w)
    uploads.start([png()], endOf(view.state, 'login'))
    uploads.destroy()
    await flush()
    await flush()
    expect(serializeSpecDoc(view.state.doc)).not.toContain('/attachments/')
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
