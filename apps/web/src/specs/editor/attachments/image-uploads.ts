/**
 * Images pasted, dropped or inserted into a spec document (SPC-17 step 6, the editor's side).
 *
 * - A pasted or dropped image file, an `<img src="data:image/…;base64,…">` in pasted HTML (a screenshot tool, a word
 *   processor) and the files picked with **Insert image** are uploaded with `uploadAttachment` to the document; the
 *   document never holds the bytes (SPC-15's image has `allowBase64: false`, and a data URL is never inserted). The
 *   images of pasted HTML go where they stood in its text: a private character marks each place while ProseMirror
 *   reads the HTML, and leaves before anything is in the document.
 * - A spreadsheet or a word processor puts a picture of the copied cells or text beside them: the text is pasted, not
 *   its picture (`pastedFiles`).
 * - At most `UPLOADS_AT_ONCE` are sent at a time; the others wait at 0%.
 * - While a file uploads, a placeholder stands where it will go: a local decoration, so nobody else sees it and nothing
 *   is written. It says how far the upload is, then "Checking image…" while the server inspects the file.
 * - Once the attachment is `ready` the placeholder becomes `![](/api/v1/orgs/<org>/attachments/<id>)` at the place it
 *   moved to with everyone's edits; the co-editing binding sends it to the others like any edit.
 * - In Suggesting nothing is taken ("added in Editing mode": a suggestion holds text only), nor placed when Suggesting
 *   was turned on while it uploaded (the upload is deleted). Text pasted with pictures is suggested without them.
 * - A failure keeps the placeholder with its sentence (`attachmentFailureKey`); **Retry** for what may go through
 *   again (storage or the network: the same `Idempotency-Key`, so one attachment; "Still checking this file": the
 *   check is waited for again, the file is not sent again), **Remove** always (an upload already made is deleted).
 * - A file that is not an image is refused here before any request (`typeNotAllowed`, through `onMessage`).
 * - An upload ends with the editor: while one is under way, the page is not left without a question.
 * - EDT-3: an HTML file (a prototype) or an MP4 or WebM file (a video) is uploaded the same way and becomes an embed
 *   block at the top level once ready (`embed-files.ts`). Any other file says what a document takes.
 */
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { insertPoint } from '@tiptap/pm/transform'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { ATTACHMENT_IMAGE_TYPES, ATTACHMENT_LIMITS, createIdempotencyKey, isAttachmentImageType, type AttachmentSummary } from '@nexgile/platform-client'
import { N } from '@nexgile/spec-editor'
import { htmlHasText } from '@nexgile/ui/copied-files'
import { photoEndings } from '../../../host/files/photos'
import type { UploadFile } from '../../../host/files/signed-request'
import type { Translate } from '../nodes/SpecTaskItemView'
import { clipboardOf } from '../our-page'
import { holdUntil } from '../../hooks/useUnsaved'
import { isSuggesting } from '../../suggestions/suggest-remote'
import { documentFilesOf, insertEmbedAt, isEmbedFile } from './embed-files'
import { pickedType } from './picked'
import { attachmentFailureKey, AttachmentUploadError, uploadAttachment, uploadFailureKey, waitUntilReady, type AttachmentUploadDeps, type UploadProgressEvent } from './upload'

export interface ImageUploadsSetup {
  orgId: string
  projectId: string
  documentId: string
  t: Translate
  deps: AttachmentUploadDeps
  /** A sentence (an i18n key) shown and said aloud outside a placeholder, and the names of the files it is about: files that are no images. */
  onMessage?: (key: string, files?: string) => void
  /** Holds the page while a file is on its way (`holdUntil` unless given: tests). */
  hold?: typeof holdUntil
}

/** What a placeholder shows. */
export type UploadPlaceholderState =
  | { phase: 'uploading'; percent: number }
  | { phase: 'checking' }
  | { phase: 'failed'; reason: AttachmentUploadError['reason']; retryable: boolean }

interface Placed {
  id: string
  pos: number
  element: HTMLElement
}
/** `move`: placeholders that go to another place than the change of the text takes them to. */
type Meta = { add: Placed[] } | { remove: string; move?: Placed[] }

export const imageUploadsKey = new PluginKey<DecorationSet>('specImageUploads')

/** The types an image upload takes, for the file picker's `accept`. */
export const IMAGE_ACCEPT = `${ATTACHMENT_IMAGE_TYPES.join(',')}${photoEndings()}`

/** The image files among `files` (by their type or, without one, their name) and whether any other file was there. */
export function imageFilesOf(files: ArrayLike<UploadFile> | null | undefined): { images: UploadFile[]; others: number } {
  const images: UploadFile[] = []
  let others = 0
  for (const file of Array.from(files ?? [])) {
    if (isAttachmentImageType(pickedType(file))) images.push(file)
    else others += 1
  }
  return { images, others }
}

/** At most three names, and how many more there are. */
function namesOf(files: readonly UploadFile[]): string {
  const names = files.map((file) => file.name).filter(Boolean)
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} (+${names.length - 3})` : names.join(', ')
}

const DATA_IMAGE = /<img\b[^>]*?\bsrc\s*=\s*(["'])data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=\s]+)\1/gi

/** The most images one paste of HTML uploads; what is past it is said, not dropped in silence. */
const MAX_PASTED_IMAGES = 100

/** How many files one editor sends at the same time. */
const UPLOADS_AT_ONCE = 4

/** The place of a pasted image in the text ProseMirror reads: this character plus the image's index (private use). */
const PLACE = 0xe100
const PLACES = /[\ue100-\ue163]/g

/**
 * The base64 images of pasted HTML, as files to upload (at most `MAX_PASTED_IMAGES`; one larger than the upload limit is
 * left out and counted in `tooLarge`, without decoding it), and the HTML with a private character where each stood.
 */
export function dataUrlImages(html: string): { files: File[]; tooLarge: number; tooMany: number; marked: string } {
  const files: File[] = []
  let tooLarge = 0
  let tooMany = 0
  if (!html.includes('data:image/')) return { files, tooLarge, tooMany, marked: html }
  let marked = ''
  let end = 0
  for (const match of html.matchAll(DATA_IMAGE)) {
    if (files.length >= MAX_PASTED_IMAGES) {
      tooMany += 1
      continue
    }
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
    // `[^>]*?` of the expression ends at the address: the rest of the tag goes with it
    const close = html.indexOf('>', match.index + match[0].length)
    marked += `${html.slice(end, match.index).replace(PLACES, '')}${String.fromCharCode(PLACE + files.length)}`
    end = close === -1 ? html.length : close + 1
    files.push(new File([bytes], `image.${ext}`, { type }))
  }
  return { files, tooLarge, tooMany, marked: files.length > 0 ? marked + html.slice(end).replace(PLACES, '') : html }
}

/**
 * The files of a paste that are uploaded: none when they are only a picture of text that came with them (a spreadsheet's
 * cells, a word processor's text), which is pasted itself.
 */
export function pastedFiles(files: readonly UploadFile[], html: string): UploadFile[] {
  return files.length > 0 && imageFilesOf(files).others === 0 && htmlHasText(html) ? [] : [...files]
}

/** A slice without the characters that hold the places of its images. */
function withoutPlaces(fragment: Fragment): Fragment {
  const nodes: ProseMirrorNode[] = []
  fragment.forEach((node) => {
    if (!node.isText) {
      nodes.push(node.isLeaf ? node : node.copy(withoutPlaces(node.content)))
      return
    }
    const text = node.text!.replace(PLACES, '')
    if (text) nodes.push(text === node.text ? node : node.type.schema.text(text, node.marks))
  })
  return Fragment.fromArray(nodes)
}

/** Takes the places of images out of `tr`'s document between `from` and `to`; answers where each image goes, by its index. */
function takePlaces(tr: Transaction, from: number, to: number): Map<number, number> {
  const found: Array<{ index: number; pos: number }> = []
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return
    for (const match of node.text!.matchAll(PLACES)) {
      const at = pos + match.index
      if (at >= from && at < to) found.push({ index: match[0].charCodeAt(0) - PLACE, pos: at })
    }
  })
  for (const { pos } of [...found].reverse()) tr.delete(pos, pos + 1)
  // each place moves back by the characters taken out before it
  return new Map(found.map(({ index, pos }, before) => [index, pos - before]))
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

/** Where the picture or the embed of `url` is that was placed last; null when there is none. */
export function placedAt(doc: EditorState['doc'], url: string): number | null {
  let at: number | null = null
  doc.descendants((node, pos) => {
    if (node.attrs.src === url || node.attrs.href === url) at = pos
  })
  return at
}

function inSight(element: Element): boolean {
  const { top, bottom } = element.getBoundingClientRect()
  return bottom > 0 && top < (element.ownerDocument.defaultView?.innerHeight ?? 0)
}

function bringIntoView(node: Node | null, block: 'nearest' | 'center'): void {
  if (node && 'scrollIntoView' in node) (node as Element).scrollIntoView({ block })
}

function placeholderSet(state: EditorState): DecorationSet {
  return imageUploadsKey.getState(state) ?? DecorationSet.empty
}

interface Upload {
  id: string
  /** Its number among all of this editor, in the order of the person. */
  nth: number
  file: UploadFile
  /** EDT-3: a prototype or a video, placed as an embed block. */
  embed: boolean
  key: string
  element: HTMLElement
  controller: AbortController
  attachmentId?: string
  /** It goes where the caret is, which may be the last line of the window: the page follows it (`bringIntoView`). */
  follow: boolean
  /** Why the last try failed: after "Still checking this file", Retry waits for the check again. */
  lastReason?: AttachmentUploadError['reason']
  state: UploadPlaceholderState
}

/** The uploads of one editor. */
export class ImageUploads {
  private view: EditorView | null = null
  private isLeft = false
  private readonly uploads = new Map<string, Upload>()
  /** Uploads not sent yet: `UPLOADS_AT_ONCE` are under way. */
  private waiting: Upload[] = []
  private running = 0
  private seq = 0
  /** Lets the page go again; null while no file is on its way. */
  private letGo: (() => void) | null = null

  constructor(private readonly setup: ImageUploadsSetup) {}

  attach(view: EditorView): void {
    this.view = view
    this.isLeft = false
  }

  /**
   * The editor lets go of this plugin: because it ends, or because another plugin came or went, and then it makes them all anew in
   * the same moment. What is under way goes on then.
   */
  leave(): void {
    this.isLeft = true
    queueMicrotask(() => {
      if (this.isLeft) this.destroy()
    })
  }

  destroy(): void {
    for (const upload of this.uploads.values()) upload.controller.abort()
    this.uploads.clear()
    this.waiting = []
    this.view = null
    this.hold()
  }

  /** The page asks before it is left for as long as a file is on its way. */
  private hold(): void {
    const isSending = [...this.uploads.values()].some(({ state }) => state.phase !== 'failed')
    if (isSending) this.letGo ??= (this.setup.hold ?? holdUntil)('specs.uploads.leaving')
    else {
      this.letGo?.()
      this.letGo = null
    }
  }

  /**
   * Uploads `files` (images, prototypes and videos) to the document, each with a placeholder at `pos`. With `paste`, the
   * placeholders go into the transaction that pastes the text they came with, each at its own place in it (by the
   * file's index), so that whatever the editor makes of that text moves them with it.
   */
  start(files: readonly UploadFile[], pos?: number, paste?: { tr: Transaction; places: ReadonlyMap<number, number> }): void {
    const view = this.view
    if (!view || files.length === 0) return
    const { images, embeds, others } = documentFilesOf(files)
    // in the order they came
    const taken = files.filter((f) => images.includes(f) || embeds.includes(f))
    if (others > 0) this.setup.onMessage?.('specs.editor.embeds.typeNotAllowed', namesOf(files.filter((f) => !taken.includes(f))))
    if (taken.length === 0) return
    if (isSuggesting(view.state)) {
      this.setup.onMessage?.('specs.editor.embeds.editingOnly')
      return
    }
    let tr = paste?.tr ?? view.state.tr
    if (pos === undefined && !paste && !view.state.selection.empty) tr = tr.deleteSelection()
    const at = pos ?? tr.selection.from
    const added: Placed[] = []
    for (const file of taken) {
      const upload: Upload = {
        id: `upload-${Date.now().toString(36)}-${(this.seq += 1)}`,
        nth: this.seq,
        file,
        embed: isEmbedFile(file),
        follow: pos === undefined && !paste,
        key: createIdempotencyKey(),
        element: view.dom.ownerDocument.createElement('span'),
        controller: new AbortController(),
        state: { phase: 'uploading', percent: 0 },
      }
      this.uploads.set(upload.id, upload)
      this.draw(upload)
      added.push({ id: upload.id, pos: paste?.places.get(files.indexOf(file)) ?? at, element: upload.element })
    }
    tr = tr.setMeta(imageUploadsKey, { add: added } satisfies Meta)
    // the placeholders alone are nothing to undo; the text they came with is
    view.dispatch(paste ? tr : tr.setMeta('addToHistory', false))
    if (pos === undefined && !paste) bringIntoView(added[0]!.element, 'nearest')
    this.hold()
    for (const { id } of added) this.queue(this.uploads.get(id)!)
  }

  /** Sends an upload, or keeps it until one that is under way ends. */
  private queue(upload: Upload): void {
    if (this.running >= UPLOADS_AT_ONCE) {
      this.waiting.push(upload)
      return
    }
    this.running += 1
    void this.run(upload).finally(() => {
      this.running -= 1
      let next = this.waiting.shift()
      while (next && !this.uploads.has(next.id)) next = this.waiting.shift()
      if (next) this.queue(next)
    })
  }

  /** The person's **Retry** on a failed placeholder. */
  retry(id: string): void {
    const upload = this.uploads.get(id)
    if (!upload || upload.state.phase !== 'failed' || !upload.state.retryable) return
    upload.controller = new AbortController()
    upload.state = { phase: 'uploading', percent: 0 }
    this.draw(upload)
    this.hold()
    this.queue(upload)
  }

  /** The person's **Remove**: stops the upload, takes the placeholder away and deletes an upload already made. */
  remove(id: string): void {
    const upload = this.uploads.get(id)
    if (!upload) return
    upload.controller.abort()
    this.uploads.delete(id)
    this.hold()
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
          : await uploadAttachment(this.setup.deps, target, upload.file, { signal, onProgress, idempotencyKey: upload.key, onStarted: (id) => (upload.attachmentId = id) })
      if (signal.aborted || !this.uploads.has(upload.id)) return
      this.place(upload, ready)
    } catch (error) {
      if (signal.aborted || !this.uploads.has(upload.id)) return
      const failure = error instanceof AttachmentUploadError ? error : new AttachmentUploadError('uploadFailed')
      if (failure.detail.attachmentId) upload.attachmentId = failure.detail.attachmentId
      upload.lastReason = failure.reason
      upload.state = { phase: 'failed', reason: failure.reason, retryable: failure.retryable }
      this.draw(upload)
      this.hold()
    }
  }

  private place(upload: Upload, ready: AttachmentSummary): void {
    const view = this.view
    this.uploads.delete(upload.id)
    this.hold()
    if (!view) return
    const places = placeholderPositions(view.state)
    const pos = places.get(upload.id) ?? view.state.selection.from
    const tr = view.state.tr.setMeta(imageUploadsKey, { remove: upload.id } satisfies Meta)
    if (isSuggesting(view.state)) {
      // Suggesting was turned on while it uploaded: a suggestion holds text only, so the file is not placed (the
      // placeholder goes, the person is told, and the upload is deleted rather than left unused)
      view.dispatch(tr.setMeta('addToHistory', false))
      this.setup.onMessage?.('specs.editor.embeds.editingOnly')
      void this.setup.deps.client.call('specs.attachments.delete', { params: { orgId: this.setup.orgId, attachmentId: ready.id } }).catch(() => undefined)
      return
    }
    const inserted = upload.embed ? insertEmbedAt(view.state, pos, ready, tr) : insertImageAt(view.state, pos, ready, tr)
    if (inserted) this.keepOrder(inserted, upload, pos, places)
    // a person who scrolled away meanwhile stays where they are
    const follow = upload.follow && inSight(upload.element)
    view.dispatch(inserted ?? tr)
    if (!follow || !inserted) return
    const at = placedAt(view.state.doc, ready.url)
    // an embed grows once its page is read: in the middle there is room for it
    if (at !== null) bringIntoView(view.nodeDOM(at), upload.embed ? 'center' : 'nearest')
  }

  /** Files that were added together stand in the order of the person, whichever is there first: what waits at the same place stays before it, or goes behind it. */
  private keepOrder(tr: Transaction, upload: Upload, pos: number, places: ReadonlyMap<string, number>): void {
    let [before, behind] = [pos, pos]
    tr.mapping.maps.at(-1)?.forEach((_from, _to, start, end) => ([before, behind] = [start, end]))
    const all = [...this.uploads.values()].filter(({ id }) => places.get(id) === pos)
    const move = all.map(({ id, nth, element }) => ({ id, element, pos: nth < upload.nth ? Math.min(pos, before) : behind }))
    if (move.length > 0) tr.setMeta(imageUploadsKey, { remove: upload.id, move } satisfies Meta)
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
      const reason = t(uploadFailureKey(state.reason, upload.file))
      // which of several files it was: nothing else says so once the picture is not there
      text.textContent = upload.file.name ? t('specs.editor.attachments.ofFile', { name: upload.file.name, reason }) : reason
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
  // A paste reads its HTML, then its slice, then is handled, one after the other: what the first found goes with it
  let read: Omit<ReturnType<typeof dataUrlImages>, 'marked'> | null = null
  let pasted: (Omit<ReturnType<typeof dataUrlImages>, 'marked'> & { slice: Slice }) | null = null
  const spec = {
    key: imageUploadsKey,
    uploads,
    state: {
      init: () => DecorationSet.empty,
      apply(tr: Transaction, set: DecorationSet): DecorationSet {
        let next = set.map(tr.mapping, tr.doc)
        const meta = tr.getMeta(imageUploadsKey) as Meta | undefined
        if (!meta) return next
        const placed = 'add' in meta ? meta.add : (meta.move ?? [])
        const gone = new Set('add' in meta ? [] : [meta.remove, ...placed.map(({ id }) => id)])
        if (gone.size > 0) next = next.remove(next.find(undefined, undefined, (s) => gone.has((s as { id: string }).id)))
        return next.add(
          tr.doc,
          placed.map(({ id, pos, element }) => Decoration.widget(Math.min(pos, tr.doc.content.size), element, { id, key: id, side: 1, ignoreSelection: true, stopEvent: () => true })),
        )
      },
    },
    view(view: EditorView) {
      uploads.attach(view)
      return { destroy: () => uploads.leave() }
    },
    props: {
      decorations: (state: EditorState) => placeholderSet(state),
      transformPastedHTML(html: string): string {
        const { files, tooLarge, tooMany, marked } = dataUrlImages(html)
        read = files.length > 0 || tooLarge > 0 || tooMany > 0 ? { files, tooLarge, tooMany } : null
        return marked
      },
      transformPasted(slice: Slice): Slice {
        // the paste that follows its HTML, and no later one
        pasted = read ? { ...read, slice } : null
        read = null
        return pasted ? new Slice(withoutPlaces(slice.content), slice.openStart, slice.openEnd) : slice
      },
      handlePaste(view: EditorView, event: ClipboardEvent): boolean {
        const images = pasted
        pasted = null
        const files = pastedFiles(Array.from(event.clipboardData?.files ?? []), event.clipboardData ? clipboardOf(event.clipboardData).getData('text/html') : '')
        if (files.length > 0) {
          uploads.start(files)
          return true
        }
        if (!images) return false
        if (isSuggesting(view.state)) {
          setup.onMessage?.('specs.editor.embeds.editingOnly')
          return false
        }
        if (images.tooLarge > 0) setup.onMessage?.(attachmentFailureKey('tooLarge'))
        if (images.tooMany > 0) setup.onMessage?.('specs.editor.attachments.tooMany')
        if (images.files.length === 0) return false
        // the text goes in as usual, then each image where it stood in it
        const { from, to } = view.state.selection
        const tr = view.state.tr.replaceSelection(images.slice)
        const places = takePlaces(tr, tr.mapping.map(from, -1), tr.mapping.map(to, 1))
        uploads.start(images.files, undefined, { tr: tr.scrollIntoView().setMeta('paste', true), places })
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
