/**
 * How the page's editor draws an image (SPC-17 step 6): SPC-15's rules, plus a check before an attachment is loaded.
 *
 * - A source SPC-15 does not take (`isSafeImageSrc`: not `https:` and not an attachment path) shows its alt text, as
 *   SPC-15's own `renderHTML` does; an `https:` image loads as before.
 * - An attachment of another organisation is never requested: "This image comes from elsewhere and isn't shown here".
 * - An attachment of this organisation is loaded only once `…/info` said it belongs to this project (one answer per
 *   attachment is kept for the page). Another project's: the same placeholder, and no request to the image.
 *   No answer (404: deleted, or not readable by this person): "This image is no longer available".
 * - An image that does not load is checked again through `…/info` (the kept answer is dropped): no answer, or 410
 *   (its file is gone), is "This image is no longer available"; anything else "Image could not be loaded" with
 *   **Retry**. Every request goes through the platform client; the image itself is the browser's own request.
 *
 * Every placeholder is `role="img"` with its sentence as its name; the image itself keeps the alt text written in the
 * document. An uploaded image has none until somebody writes it: while the person may change the document here
 * (Editing), **Describe the picture** under it opens a line for the words a person hears who does not see it.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView, NodeView } from '@tiptap/pm/view'
import { isPlatformApiError, parseAttachmentUrl, type PlatformClient } from '@nexgile/platform-client'
import { isSafeImageSrc } from '@nexgile/spec-editor'
import type { Translate } from '../nodes/SpecTaskItemView'

export interface ImageViewSetup {
  orgId: string
  projectId: string
  t: Translate
  client: Pick<PlatformClient, 'call'>
  /** Whether the person may change the document here now (Editing, not Suggesting). */
  canEdit: (view: EditorView) => boolean
}

/** The longest description the field takes: more is a text beside the picture, not its alternative. */
export const IMAGE_WORDS_MAX = 500

const ALT_STAND_INS: Record<string, string> = { '[': '(', ']': ')', '\\': '/', '`': "'", '<': '‹', '>': '›' }

/** What somebody typed as a picture's words, on one line and without the characters that end an image's text in Markdown. */
export function imageWords(typed: string): string {
  return typed.replace(/\s+/gu, ' ').trim().replace(/[[\]\\`<>]/g, (char) => ALT_STAND_INS[char]!)
}

/** What an image's source lets the editor do before anything is requested. */
export type ImagePlan = { kind: 'unsafe' } | { kind: 'https' } | { kind: 'blocked' } | { kind: 'check'; attachmentId: string }

export function imagePlan(src: string, orgId: string): ImagePlan {
  if (!isSafeImageSrc(src)) return { kind: 'unsafe' }
  const attachment = parseAttachmentUrl(src)
  if (!attachment) return /^\/api\//.test(src.trim()) ? { kind: 'blocked' } : { kind: 'https' }
  if (attachment.orgId !== orgId) return { kind: 'blocked' }
  return { kind: 'check', attachmentId: attachment.attachmentId }
}

/** What `…/info` says of an attachment for this project. */
export type AttachmentCheck = 'show' | 'blocked' | 'gone'

const checks = new Map<string, Promise<AttachmentCheck>>()

/** Whether this project's page may load the attachment; answers are kept for the page (failures are asked again). */
export function checkAttachment(setup: Pick<ImageViewSetup, 'orgId' | 'projectId' | 'client'>, attachmentId: string): Promise<AttachmentCheck> {
  const key = `${setup.orgId}:${setup.projectId}:${attachmentId}`
  const known = checks.get(key)
  if (known) return known
  const asked = setup.client.call('specs.attachments.info', { params: { orgId: setup.orgId, attachmentId } }).then(
    (info): AttachmentCheck => (info.projectId === setup.projectId && info.status === 'ready' ? 'show' : 'blocked'),
    (error: unknown): AttachmentCheck => {
      if (isPlatformApiError(error) && (error.status === 404 || error.status === 410 || error.status === 422)) return 'gone'
      checks.delete(key)
      throw error
    },
  )
  checks.set(key, asked)
  return asked
}

/** Forgets the kept answers: all of them (tests), or one attachment's (an image that did not load). */
export function forgetAttachmentChecks(one?: { setup: Pick<ImageViewSetup, 'orgId' | 'projectId'>; attachmentId: string }): void {
  if (one) checks.delete(`${one.setup.orgId}:${one.setup.projectId}:${one.attachmentId}`)
  else checks.clear()
}

type Shown = 'loading' | 'image' | 'unsafe' | 'blocked' | 'gone' | 'failed'

/** The node view of SPC-15's image on the spec page. */
export function createImageView(node: ProseMirrorNode, view: EditorView, getPos: () => number | undefined, setup: ImageViewSetup): NodeView {
  const doc = document
  const dom = doc.createElement('span')
  dom.className = 'spec-image'
  dom.contentEditable = 'false'
  let current = node
  let generation = 0

  const show = (shown: Shown, build?: (el: HTMLElement) => void) => {
    dom.setAttribute('data-spec-image', shown)
    dom.replaceChildren()
    build?.(dom)
  }

  const placeholder = (shown: Exclude<Shown, 'image' | 'unsafe'>, key: string, retry?: () => void) =>
    show(shown, (el) => {
      const box = doc.createElement('span')
      box.className = 'spec-image__placeholder'
      box.setAttribute('role', 'img')
      const alt = String(current.attrs.alt ?? '').trim()
      const sentence = setup.t(key)
      box.setAttribute('aria-label', alt ? `${alt}: ${sentence}` : sentence)
      box.textContent = sentence
      el.append(box)
      if (retry) {
        const button = doc.createElement('button')
        button.type = 'button'
        button.className = 'spec-image__retry'
        button.textContent = setup.t('specs.editor.attachments.retry')
        button.setAttribute('data-spec-image-retry', '')
        button.addEventListener('mousedown', (event) => event.preventDefault())
        button.addEventListener('click', (event) => {
          event.preventDefault()
          render()
        })
        el.append(button)
      }
    })

  const image = (src: string, mine: number, onError?: () => void) =>
    show('image', (el) => {
      const img = doc.createElement('img')
      img.alt = String(current.attrs.alt ?? '')
      if (current.attrs.title) img.title = String(current.attrs.title)
      img.decoding = 'async'
      img.draggable = false
      if (onError) img.addEventListener('error', () => mine === generation && onError(), { once: true })
      img.src = src
      el.append(img, describe())
    })

  /** **Describe the picture**, or the words it has: a button that turns into the line to write them in. */
  const describe = (): HTMLElement => {
    const place = doc.createElement('span')
    place.className = 'spec-image__words'
    // the editor's mirror (`extensions.ts`) shows and hides it with the person's rights
    place.setAttribute('data-image-describe', '')
    place.hidden = !setup.canEdit(view)
    const button = (text: string, marker: string, press: () => void) => {
      const el = doc.createElement('button')
      el.type = 'button'
      el.className = 'spec-image__retry'
      el.textContent = text
      el.setAttribute(marker, '')
      el.addEventListener('mousedown', (event) => event.preventDefault())
      el.addEventListener('click', (event) => {
        event.preventDefault()
        press()
      })
      return el
    }
    const closed = (focus: boolean) => {
      const words = String(current.attrs.alt ?? '').trim()
      const open = button(words ? setup.t('specs.editor.attachments.described', { words }) : setup.t('specs.editor.attachments.describe'), 'data-image-describe-open', opened)
      place.replaceChildren(open)
      if (focus) open.focus()
    }
    const opened = () => {
      const field = doc.createElement('input')
      field.type = 'text'
      field.maxLength = IMAGE_WORDS_MAX
      field.dir = 'auto'
      field.value = String(current.attrs.alt ?? '')
      field.className = 'spec-image__field'
      field.enterKeyHint = 'done'
      field.setAttribute('aria-label', setup.t('specs.editor.attachments.describeField'))
      field.setAttribute('data-image-words', '')
      const before = field.value
      const save = () => {
        // nothing was typed: what somebody else wrote meanwhile stays
        if (field.value === before) return closed(true)
        const pos = getPos()
        const now = pos === undefined ? null : view.state.doc.nodeAt(pos)
        const alt = imageWords(field.value)
        const wrote = pos !== undefined && now?.type === current.type && setup.canEdit(view) && alt !== String(now.attrs.alt ?? '')
        if (wrote) view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...now.attrs, alt }, now.marks))
        closed(true)
      }
      field.addEventListener('keydown', (event) => {
        if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
        event.preventDefault()
        event.stopPropagation()
        if (event.key === 'Enter') save()
        else closed(true)
      })
      place.replaceChildren(field, button(setup.t('specs.editor.attachments.describeSave'), 'data-image-words-save', save), button(setup.t('specs.editor.attachments.describeCancel'), 'data-image-words-cancel', () => closed(true)))
      field.focus()
    }
    closed(false)
    return place
  }

  const render = () => {
    const mine = (generation += 1)
    const src = String(current.attrs.src ?? '')
    const plan = imagePlan(src, setup.orgId)
    if (plan.kind === 'unsafe') {
      show('unsafe', (el) => {
        const text = doc.createElement('span')
        text.className = 'spec-image-blocked'
        text.setAttribute('data-src', src)
        text.textContent = String(current.attrs.alt ?? '')
        el.append(text)
      })
      return
    }
    if (plan.kind === 'https') return image(src, mine)
    if (plan.kind === 'blocked') return placeholder('blocked', 'specs.editor.attachments.blocked')
    placeholder('loading', 'specs.editor.attachments.loading')
    checkAttachment(setup, plan.attachmentId).then(
      (check) => {
        if (mine !== generation) return
        if (check === 'blocked') return placeholder('blocked', 'specs.editor.attachments.blocked')
        if (check === 'gone') return placeholder('gone', 'specs.editor.attachments.gone')
        image(src, mine, () => {
          forgetAttachmentChecks({ setup, attachmentId: plan.attachmentId })
          checkAttachment(setup, plan.attachmentId).then(
            (again) => {
              if (mine !== generation) return
              if (again === 'gone') placeholder('gone', 'specs.editor.attachments.gone')
              else if (again === 'blocked') placeholder('blocked', 'specs.editor.attachments.blocked')
              else placeholder('failed', 'specs.editor.attachments.loadFailed', render)
            },
            () => mine === generation && placeholder('failed', 'specs.editor.attachments.loadFailed', render),
          )
        })
      },
      () => mine === generation && placeholder('failed', 'specs.editor.attachments.loadFailed', render),
    )
  }

  render()

  return {
    dom,
    update(next) {
      if (next.type !== current.type) return false
      const changed = next.attrs.src !== current.attrs.src || next.attrs.title !== current.attrs.title
      const described = next.attrs.alt !== current.attrs.alt
      current = next
      // new words alone do not load the image again, nor close the line somebody is writing in
      const img = dom.querySelector('img')
      if (changed || (described && !img)) render()
      else if (described && img) {
        img.alt = String(next.attrs.alt ?? '')
        if (!dom.querySelector('[data-image-words]')) dom.querySelector('[data-image-describe]')?.replaceWith(describe())
      }
      return true
    },
    selectNode() {
      dom.classList.add('ProseMirror-selectednode')
    },
    deselectNode() {
      dom.classList.remove('ProseMirror-selectednode')
    },
    stopEvent: (event) => event.target instanceof HTMLButtonElement || event.target instanceof HTMLInputElement,
    ignoreMutation: () => true,
    destroy() {
      generation += 1
    },
  }
}
