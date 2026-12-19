/**
 * Images pasted, dropped or inserted into a spec document (SPC-17 step 6, the editor's side).
 *
 * - A pasted or dropped image file, an `<img src="data:image/…;base64,…">` in pasted HTML (a screenshot tool, a word
 *   processor) and the files picked with **Insert image** are uploaded with `uploadAttachment` to the document; the
 *   document never holds the bytes (SPC-15's image has `allowBase64: false`, and a data URL is never inserted).
 * - While a file uploads, a placeholder stands where it will go: a local decoration, so nobody else sees it and nothing
 *   is written. It says how far the upload is, then "Checking image…" while the server inspects the file.
 * - Once the attachment is `ready` the placeholder becomes `![](/api/v1/orgs/<org>/attachments/<id>)` at the place it
 *   moved to with everyone's edits; the co-editing binding sends it to the others like any edit, and in Suggesting
 *   mode it is a suggested insertion like typed text.
 * - A failure keeps the placeholder with its sentence (`attachmentFailureKey`); **Retry** for what may go through
 *   again (storage or the network: the same `Idempotency-Key`, so one attachment; "Still checking this file": the
 *   check is waited for again, the file is not sent again), **Remove** always (an upload already made is deleted).
 * - A file that is not an image is refused here before any request (`typeNotAllowed`, through `onMessage`).
 * - EDT-3: an HTML file (a prototype) or an MP4 or WebM file (a video) is uploaded the same way and becomes an embed
 *   block at the top level once ready (`embed-files.ts`); in Suggesting it is not taken ("added in Editing mode": a
 *   suggestion holds text only), nor placed when Suggesting was turned on while it uploaded (the upload is deleted).
 *   Any other file says what a document takes.
 */
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Slice } from '@tiptap/pm/model'
import { insertPoint } from '@tiptap/pm/transform'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { ATTACHMENT_IMAGE_TYPES, ATTACHMENT_LIMITS, attachmentContentType, createIdempotencyKey, isAttachmentImageType, type AttachmentSummary } from '@nexgile/platform-client'
import { N } from '@nexgile/spec-editor'
import type { UploadFile } from '../../../host/files/large-files'
import type { Translate } from '../nodes/SpecTaskItemView'
import { isSuggesting } from '../../suggestions/suggest-remote'
import { documentFilesOf, insertEmbedAt, isEmbedFile } from './embed-files'
import { attachmentFailureKey, AttachmentUploadError, uploadAttachment, uploadFailureKey, waitUntilReady, type AttachmentUploadDeps, type UploadProgressEvent } from './upload'

export interface ImageUploadsSetup {
  orgId: string
  projectId: string
  documentId: string
  t: Translate
  deps: AttachmentUploadDeps
  /** A sentence (an i18n key) shown and said aloud outside a placeholder: a file that is not an image. */
  onMessage?: (key: string) => void
}

/** What a placeholder shows. */
export type UploadPlaceholderState =
  | { phase: 'uploading'; percent: number }
  | { phase: 'checking' }
  | { phase: 'failed'; reason: AttachmentUploadError['reason']; retryable: boolean }

type Meta = { add: Array<{ id: string; pos: number; element: HTMLElement }> } | { remove: string }

export const imageUploadsKey = new PluginKey<DecorationSet>('specImageUploads')

/** The types an image upload takes, for the file picker's `accept`. */
export const IMAGE_ACCEPT = ATTACHMENT_IMAGE_TYPES.join(',')

/** The image files among `files` (by their type or, without one, their name) and whether any other file was there. */
export function imageFilesOf(files: ArrayLike<UploadFile> | null | undefined): { images: UploadFile[]; others: number } {
  const images: UploadFile[] = []
  let others = 0
  for (const file of Array.from(files ?? [])) {
    if (isAttachmentImageType(attachmentContentType(file.name, file.type ?? ''))) images.push(file)
    else others += 1
  }
  return { images, others }
}

const DATA_IMAGE = /<img\b[^>]*?\bsrc\s*=\s*(["'])data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=\s]+)\1/gi

/**
 * The base64 images of pasted HTML, as files to upload (at most 20; one larger than the upload limit is left out and
 * counted in `tooLarge`, without decoding it).
 */
export function dataUrlImages(html: string): { files: File[]; tooLarge: number } {
  const files: File[] = []
  let tooLarge = 0
  if (!html.includes('data:image/')) return { files, tooLarge }
  for (const match of html.matchAll(DATA_IMAGE)) {
    if (files.length >= 20) break
    const type = match[2]!.toLowerCase()
    const base64 = match[3]!.replace(/\s+/g, '')
    if (Math.floor((base64.length * 3) / 4) > ATTACHMENT_LIMITS.maxBytes + 2) {
      tooLarge += 1
      continue
    }
    let bytes: Uint8Array<ArrayBuffer>
    try {
      bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    } catch {
      continue
    }
    if (bytes.length === 0) continue
    const ext = type === 'image/jpeg' ? 'jpg' : type.slice('image/'.length)
    files.push(new File([bytes], `image.${ext}`, { type }))
  }
  return { files, tooLarge }
}

/** The placeholders' positions, by upload id. */
export function placeholderPositions(state: EditorState): Map<string, number> {
  const set = imageUploadsKey.getState(state) ?? DecorationSet.empty
  return new Map(set.find().map((d) => [(d.spec as { id: string }).id, d.from]))
}

/**
 * The transaction putting the ready image where its placeholder is now (`pos`): inline where the text there takes an
 * image, else in a paragraph of its own at the nearest place one may go. Null when the schema has no image.
 */
export function insertImageAt(state: EditorState, pos: number, attachment: Pick<AttachmentSummary, 'url'>, tr: Transaction = state.tr): Transaction | null {
  const type = state.schema.nodes[N.image]
  if (!type) return null
  const image = type.create({ src: attachment.url, alt: '' })
  const at = Math.max(0, Math.min(pos, tr.doc.content.size))
  const $at = tr.doc.resolve(at)
  if ($at.parent.inlineContent && $at.parent.canReplaceWith($at.index(), $at.index(), type)) return tr.insert(at, image)
  const paragraph = state.schema.nodes[N.paragraph]
  if (!paragraph) return null
  const block = paragraph.create(null, image)
  const where = insertPoint(tr.doc, at, paragraph)
  if (where === null) return tr.insert(tr.doc.content.size, block)
  return tr.insert(where, block)
}

function placeholderSet(state: EditorState): DecorationSet {
  return imageUploadsKey.getState(state) ?? DecorationSet.empty
}

interface Upload {
  id: string
  file: UploadFile
  /** EDT-3: a prototype or a video, placed as an embed block. */
  embed: boolean
  key: string
  element: HTMLElement
  controller: AbortController
  attachmentId?: string
  /** Why the last try failed: after "Still checking this file", Retry waits for the check again. */
  lastReason?: AttachmentUploadError['reason']
  state: UploadPlaceholderState
}

/** The uploads of one editor. */
export class ImageUploads {
  private view: EditorView | null = null
  private readonly uploads = new Map<string, Upload>()
  private seq = 0

  constructor(private readonly setup: ImageUploadsSetup) {}

  attach(view: EditorView): void {
    this.view = view
  }

  destroy(): void {
    for (const upload of this.uploads.values()) upload.controller.abort()
    this.uploads.clear()
    this.view = null
  }

  /** Uploads `files` (images, prototypes and videos) to the document, each with a placeholder at `pos`. */
  start(files: readonly UploadFile[], pos?: number): void {
    const view = this.view
    if (!view || files.length === 0) return
    const { images, embeds, others } = documentFilesOf(files)
    if (others > 0) this.setup.onMessage?.('specs.editor.embeds.typeNotAllowed')
    const takesEmbeds = !isSuggesting(view.state)
    if (embeds.length > 0 && !takesEmbeds) this.setup.onMessage?.('specs.editor.embeds.editingOnly')
    // in the order they came
    const taken = files.filter((f) => images.includes(f) || (takesEmbeds && embeds.includes(f)))
    if (taken.length === 0) return
    let tr = view.state.tr
    if (pos === undefined && !view.state.selection.empty) tr = tr.deleteSelection()
    const at = pos ?? tr.selection.from
    const added: Array<{ id: string; pos: number; element: HTMLElement }> = []
    for (const file of taken) {
      const upload: Upload = {
        id: `upload-${Date.now().toString(36)}-${(this.seq += 1)}`,
        file,
        embed: isEmbedFile(file),
        key: createIdempotencyKey(),
        element: view.dom.ownerDocument.createElement('span'),
        controller: new AbortController(),
        state: { phase: 'uploading', percent: 0 },
      }
      this.uploads.set(upload.id, upload)
      this.draw(upload)
      added.push({ id: upload.id, pos: at, element: upload.element })
    }
    view.dispatch(tr.setMeta(imageUploadsKey, { add: added } satisfies Meta).setMeta('addToHistory', false))
    for (const { id } of added) void this.run(this.uploads.get(id)!)
  }

  /** The person's **Retry** on a failed placeholder. */
  retry(id: string): void {
    const upload = this.uploads.get(id)
    if (!upload || upload.state.phase !== 'failed' || !upload.state.retryable) return
    upload.controller = new AbortController()
    upload.state = { phase: 'uploading', percent: 0 }
    this.draw(upload)
    void this.run(upload)
  }

  /** The person's **Remove**: stops the upload, takes the placeholder away and deletes an upload already made. */
  remove(id: string): void {
    const upload = this.uploads.get(id)
    if (!upload) return
    upload.controller.abort()
    this.uploads.delete(id)
    this.dropPlaceholder(id)
    if (upload.attachmentId) {
      void this.setup.deps.client.call('specs.attachments.delete', { params: { orgId: this.setup.orgId, attachmentId: upload.attachmentId } }).catch(() => undefined)
    }
  }

  /** What each upload's placeholder shows now (tests). */
  states(): Map<string, UploadPlaceholderState> {
    return new Map([...this.uploads].map(([id, u]) => [id, u.state]))
  }

  private async run(upload: Upload): Promise<void> {
    const signal = upload.controller.signal
    const onProgress = (event: UploadProgressEvent) => {
      if (signal.aborted) return
      upload.state = event.phase === 'checking' ? { phase: 'checking' } : { phase: 'uploading', percent: event.percent ?? 0 }
      this.draw(upload)
    }
    try {
      const target = { orgId: this.setup.orgId, projectId: this.setup.projectId, targetType: 'document' as const, targetId: this.setup.documentId }
      const ready =
        upload.lastReason === 'stillChecking' && upload.attachmentId
          ? await waitUntilReady(this.setup.deps, this.setup.orgId, upload.attachmentId, { signal, onProgress })
          : await uploadAttachment(this.setup.deps, target, upload.file, { signal, onProgress, idempotencyKey: upload.key })
      if (signal.aborted || !this.uploads.has(upload.id)) return
      this.place(upload, ready)
    } catch (error) {
      if (signal.aborted || !this.uploads.has(upload.id)) return
      const failure = error instanceof AttachmentUploadError ? error : new AttachmentUploadError('uploadFailed')
      if (failure.detail.attachmentId) upload.attachmentId = failure.detail.attachmentId
      upload.lastReason = failure.reason
      upload.state = { phase: 'failed', reason: failure.reason, retryable: failure.retryable }
      this.draw(upload)
    }
  }

  private place(upload: Upload, ready: AttachmentSummary): void {
    const view = this.view
    this.uploads.delete(upload.id)
    if (!view) return
    const pos = placeholderPositions(view.state).get(upload.id) ?? view.state.selection.from
    const tr = view.state.tr.setMeta(imageUploadsKey, { remove: upload.id } satisfies Meta)
    if (upload.embed && isSuggesting(view.state)) {
      // Suggesting was turned on while it uploaded: a suggestion holds text only, so the embed is not placed (the
      // placeholder goes, the person is told, and the upload is deleted rather than left unused)
      view.dispatch(tr.setMeta('addToHistory', false))
      this.setup.onMessage?.('specs.editor.embeds.editingOnly')
      void this.setup.deps.client.call('specs.attachments.delete', { params: { orgId: this.setup.orgId, attachmentId: ready.id } }).catch(() => undefined)
      return
    }
    const inserted = upload.embed ? insertEmbedAt(view.state, pos, ready, tr) : insertImageAt(view.state, pos, ready, tr)
    view.dispatch(inserted ?? tr)
  }

  private dropPlaceholder(id: string): void {
    const view = this.view
    if (!view) return
    view.dispatch(view.state.tr.setMeta(imageUploadsKey, { remove: id } satisfies Meta).setMeta('addToHistory', false))
  }

  /** Draws the placeholder (its element is kept by the decoration, so it changes in place). */
  private draw(upload: Upload): void {
    const { t } = this.setup
    const el = upload.element
    const doc = this.view?.dom.ownerDocument ?? el.ownerDocument
    el.className = 'spec-image-upload'
    el.contentEditable = 'false'
    el.setAttribute('data-image-upload', upload.id)
    if (upload.embed) el.setAttribute('data-embed-upload', '')
    else el.removeAttribute('data-embed-upload')
    el.setAttribute('data-state', upload.state.phase)
    el.replaceChildren()
    const text = doc.createElement('span')
    const state = upload.state
    if (state.phase === 'failed') {
      el.setAttribute('data-reason', state.reason)
      text.setAttribute('role', 'alert')
      text.textContent = t(upload.embed ? uploadFailureKey(state.reason, upload.file) : attachmentFailureKey(state.reason))
      el.append(text)
      if (state.retryable) el.append(this.button(t('specs.editor.attachments.retry'), 'retry', () => this.retry(upload.id)))
      el.append(this.button(t('specs.editor.attachments.remove'), 'remove', () => this.remove(upload.id)))
      return
    }
    el.removeAttribute('data-reason')
    text.setAttribute('role', 'status')
    text.textContent = upload.embed
      ? state.phase === 'checking'
        ? t('specs.editor.embeds.checking')
        : t('specs.editor.embeds.uploading', { percent: state.percent })
      : state.phase === 'checking'
        ? t('specs.editor.attachments.checking')
        : t('specs.editor.attachments.uploading', { percent: state.percent })
    el.append(text, this.button(t('specs.editor.attachments.cancel'), 'remove', () => this.remove(upload.id)))
  }

  private button(label: string, action: 'retry' | 'remove', onClick: () => void): HTMLButtonElement {
    const button = this.view!.dom.ownerDocument.createElement('button')
    button.type = 'button'
    button.className = 'spec-image-upload__button'
    button.textContent = label
    button.setAttribute(`data-image-upload-${action}`, '')
    button.addEventListener('mousedown', (event) => event.preventDefault())
    button.addEventListener('click', (event) => {
      event.preventDefault()
      onClick()
    })
    return button
  }
}

/** The uploads of the editor whose state this is, for **Insert image**. */
export function imageUploadsOf(state: EditorState): ImageUploads | null {
  const plugin = imageUploadsKey.get(state)
  return (plugin?.spec as { uploads?: ImageUploads } | undefined)?.uploads ?? null
}

/** The plugin: placeholders as decorations, paste and drop of image files and of base64 images in pasted HTML. */
export function imageUploadsPlugin(setup: ImageUploadsSetup): Plugin<DecorationSet> {
  const uploads = new ImageUploads(setup)
  const spec = {
    key: imageUploadsKey,
    uploads,
    state: {
      init: () => DecorationSet.empty,
      apply(tr: Transaction, set: DecorationSet): DecorationSet {
        let next = set.map(tr.mapping, tr.doc)
        const meta = tr.getMeta(imageUploadsKey) as Meta | undefined
        if (meta && 'add' in meta) {
          next = next.add(
            tr.doc,
            meta.add.map(({ id, pos, element }) => Decoration.widget(Math.min(pos, tr.doc.content.size), element, { id, key: id, side: 1, ignoreSelection: true, stopEvent: () => true })),
          )
        } else if (meta && 'remove' in meta) {
          next = next.remove(next.find(undefined, undefined, (s) => (s as { id?: string }).id === meta.remove))
        }
        return next
      },
    },
    view(view: EditorView) {
      uploads.attach(view)
      return { destroy: () => uploads.destroy() }
    },
    props: {
      decorations: (state: EditorState) => placeholderSet(state),
      handlePaste(view: EditorView, event: ClipboardEvent, slice: Slice) {
        const files = event.clipboardData?.files
        if (files && files.length > 0) {
          uploads.start(Array.from(files))
          return true
        }
        const html = event.clipboardData?.getData('text/html') ?? ''
        const { files: inline, tooLarge } = dataUrlImages(html)
        if (tooLarge > 0) setup.onMessage?.(attachmentFailureKey('tooLarge'))
        if (inline.length === 0) return false
        // the text goes in as usual (its images were taken out), then the images where it ends
        const tr = view.state.tr.replaceSelection(new Slice(slice.content, slice.openStart, slice.openEnd)).scrollIntoView()
        view.dispatch(tr.setMeta('uiEvent', 'paste'))
        uploads.start(inline, view.state.selection.to)
        return true
      },
      handleDrop(view: EditorView, event: DragEvent) {
        const files = event.dataTransfer?.files
        if (!files || files.length === 0) return false
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
        uploads.start(Array.from(files), at)
        return true
      },
    },
  }
  return new Plugin(spec)
}
