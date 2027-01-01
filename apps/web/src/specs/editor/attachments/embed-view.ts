/**
 * How the page's editor draws an embed block (EDT-3): an HTML prototype in an isolated frame, or a video in the
 * browser's own player, for this project's attachments only.
 *
 * - The destination is checked before anything is requested, as an image's is (`image-view.ts`): another
 *   organisation's attachment, an address that is not an attachment (an `assets/` path imported as written, another
 *   site) or another project's attachment shows "This embed comes from elsewhere and isn't shown here"; no answer
 *   (404, 410, a refused file) shows "This file is no longer available"; a file that is neither a prototype nor a
 *   video says so.
 * - A prototype's text comes from `specs.attachments.html` (JSON) and goes to `IsolatedFrame` on the frames origin
 *   (WEB-13): a sandbox without `allow-same-origin` on another site, whose policy allows no request (`connect-src
 *   'none'`), so its scripts run without the app's origin, cookies or API. What it tries to reach is named under it.
 *   The page installs the frames origin when it has not yet (`setup.frames`); without one, no prototype is drawn
 *   (never a `srcdoc` frame, whose requests would leave from the app's origin).
 * - **Interact** gives the frame the pointer and the keyboard; until then a shield lies over it, so scrolling the
 *   document never gets stuck in the frame and a click selects the block. Interacting ends with **Stop interacting**, a
 *   click outside the block or Escape on its buttons. **Full screen** shows the frame (or the video) on the whole
 *   screen, interacting. The handle under it resizes it (drag, or the arrow keys): the height is the person's own, kept
 *   for the page and never written into the document.
 * - **Replace** (Editing only: hidden while the editor is read-only or Suggesting, see `extensions.ts`) uploads another
 *   prototype or video and points the block at it; a Viewer interacts but never replaces.
 * - A wireframe the agent wrote (UX-1, `propose_wireframe`) is a prototype whose answer names its wireframe: the bar
 *   says **Wireframe** and "Version n", and when earlier versions are kept a list of the versions shows another one in
 *   the frame for a while, without changing the document (a sentence under it says which one the document has). Back,
 *   a new version accepted or a reload shows the document's own again.
 *
 * Every placeholder is `role="img"` with its sentence as its name.
 */
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView, NodeView } from '@tiptap/pm/view'
import { IsolatedFrame, isolatedFrameHost } from '@nexgile/ui/frames'
import { ATTACHMENT_HTML_TYPE, isAttachmentVideoType, isPlatformApiError, parseAttachmentUrl, type AttachmentHtml, type AttachmentSummary, type PlatformClient } from '@nexgile/platform-client'
import { blockSuggestionOf } from '@nexgile/spec-editor'
import { holdUntil } from '../../hooks/useUnsaved'
import type { Translate } from '../nodes/SpecTaskItemView'
import { EMBED_ACCEPT } from './embed-files'
import { uploadFailureKey, uploadAttachment, type AttachmentUploadDeps } from './upload'

export interface EmbedViewSetup {
  orgId: string
  projectId: string
  documentId: string
  t: Translate
  client: Pick<PlatformClient, 'call'>
  /** Uploads of **Replace**. */
  deps: AttachmentUploadDeps
  /** Whether the person may change the document here now (Editing, not Suggesting). */
  canEdit: (view: EditorView) => boolean
  /** Whether prototypes are drawn on the frames origin, installing it when needed (`ensureWebFrames`); default: whether a host is set. */
  frames?: () => boolean
}

/**
 * Whether a prototype may be drawn: only in a frame of the frames origin (WEB-13). Without a frames host `IsolatedFrame`
 * would draw a `srcdoc` frame, whose requests leave from the app's own origin: the prototype is then not drawn at all.
 */
export function prototypeFramed(setup: Pick<EmbedViewSetup, 'frames'>): boolean {
  return setup.frames ? setup.frames() && isolatedFrameHost() !== null : isolatedFrameHost() !== null
}

/** The sandbox of a prototype: its scripts and forms run (the frame's policy lets no form go anywhere); never the app's origin. */
export const PROTOTYPE_SANDBOX = 'allow-scripts allow-forms'

/** Heights a person may give a prototype or a video, in CSS pixels. */
export const EMBED_HEIGHT = { min: 160, max: 2000, prototype: 480, video: 360, step: 40 } as const

/** What an embed's destination lets the editor do before anything is requested. */
export type EmbedPlan = { kind: 'blocked' } | { kind: 'check'; attachmentId: string }

export function embedPlan(href: string, orgId: string): EmbedPlan {
  const attachment = parseAttachmentUrl(href)
  if (!attachment || attachment.orgId !== orgId) return { kind: 'blocked' }
  return { kind: 'check', attachmentId: attachment.attachmentId }
}

/** What `…/info` says of an embed's attachment for this project. */
export type EmbedCheck = { kind: 'prototype' | 'video'; info: AttachmentSummary } | { kind: 'blocked' | 'gone' | 'unsupported' }

const infos = new Map<string, Promise<EmbedCheck>>()

/** Whether this project's page may show the attachment, and as what; answers are kept for the page (failures are asked again). */
export function checkEmbed(setup: Pick<EmbedViewSetup, 'orgId' | 'projectId' | 'client'>, attachmentId: string): Promise<EmbedCheck> {
  const key = `${setup.orgId}:${setup.projectId}:${attachmentId}`
  const known = infos.get(key)
  if (known) return known
  const asked = setup.client.call('specs.attachments.info', { params: { orgId: setup.orgId, attachmentId } }).then(
    (info): EmbedCheck => {
      if (info.projectId !== setup.projectId || info.status !== 'ready') return { kind: 'blocked' }
      if (info.contentType === ATTACHMENT_HTML_TYPE) return { kind: 'prototype', info }
      if (isAttachmentVideoType(info.contentType)) return { kind: 'video', info }
      return { kind: 'unsupported' }
    },
    (error: unknown): EmbedCheck => {
      if (isPlatformApiError(error) && (error.status === 404 || error.status === 410 || error.status === 422)) return { kind: 'gone' }
      infos.delete(key)
      throw error
    },
  )
  infos.set(key, asked)
  return asked
}

const pages = new Map<string, Promise<AttachmentHtml>>()
/** Prototypes kept for the page (each at most 5 MB). */
const PAGES_KEPT = 8

/** A prototype's text; the last few are kept for the page (a failure is asked again). */
export function prototypeHtml(setup: Pick<EmbedViewSetup, 'orgId' | 'client'>, attachmentId: string): Promise<AttachmentHtml> {
  const key = `${setup.orgId}:${attachmentId}`
  const known = pages.get(key)
  if (known) return known
  const asked = setup.client.call('specs.attachments.html', { params: { orgId: setup.orgId, attachmentId } })
  asked.catch(() => pages.delete(key))
  pages.set(key, asked)
  while (pages.size > PAGES_KEPT) pages.delete(pages.keys().next().value as string)
  return asked
}

/** Forgets the kept answers: all of them (tests), or one attachment's (an embed that did not load). */
export function forgetEmbedChecks(one?: { setup: Pick<EmbedViewSetup, 'orgId' | 'projectId'>; attachmentId: string }): void {
  if (one) {
    infos.delete(`${one.setup.orgId}:${one.setup.projectId}:${one.attachmentId}`)
    pages.delete(`${one.setup.orgId}:${one.attachmentId}`)
  } else {
    infos.clear()
    pages.clear()
  }
}

/** UX-1: what an embed's bar says of a wireframe: the version in the frame, whether it is an earlier one, and the list's entries. */
export interface WireframeVersions {
  /** The wireframe's id (its first version's attachment). */
  id: string
  /** The version in the frame, and the one the document has. */
  shown: number
  inDocument: number
  earlier: boolean
  /** The list: the document's version first, then the earlier ones, newest first; empty when none is kept. */
  options: Array<{ attachmentId: string; version: number; inDocument: boolean }>
}

/** What the bar shows for the document's version (`own`) and the one in the frame (`shown`); null for a prototype that is no wireframe. */
export function wireframeVersions(own: AttachmentHtml, shown: AttachmentHtml): WireframeVersions | null {
  const wireframe = own.wireframe
  if (!wireframe) return null
  const earlier = shown.id !== own.id
  const listed = wireframe.earlier.find((e) => e.attachmentId === shown.id)?.version
  return {
    id: wireframe.id,
    shown: earlier ? (listed ?? shown.wireframe?.version ?? wireframe.version) : wireframe.version,
    inDocument: wireframe.version,
    earlier,
    options: wireframe.earlier.length === 0 ? [] : [{ attachmentId: own.id, version: wireframe.version, inDocument: true }, ...wireframe.earlier.map((e) => ({ attachmentId: e.attachmentId, version: e.version, inDocument: false }))],
  }
}

/** The words for the embed's own version: one that is only proposed is not in the document yet. */
export function versionWords(suggested: boolean): { own: string; earlierShown: string } {
  return suggested
    ? { own: 'specs.editor.embeds.versionSuggested', earlierShown: 'specs.editor.embeds.earlierThanSuggested' }
    : { own: 'specs.editor.embeds.versionInDocument', earlierShown: 'specs.editor.embeds.earlierShown' }
}

/** The heights people gave embeds on this page, by destination. */
const heights = new Map<string, number>()

export function clampEmbedHeight(height: number): number {
  if (!Number.isFinite(height)) return EMBED_HEIGHT.prototype
  return Math.round(Math.min(EMBED_HEIGHT.max, Math.max(EMBED_HEIGHT.min, height)))
}

type Shown = 'loading' | 'prototype' | 'video' | 'blocked' | 'gone' | 'unsupported' | 'failed'

/**
 * What the bar of a block calls it. A block that shows no file (it loads, or its file failed) is called what its file
 * is known to be: a video that the browser cannot play is still a video, not a prototype.
 */
export function embedKindKey(shown: Shown, known: 'prototype' | 'video' | null): string {
  if (shown === 'video') return 'specs.editor.embeds.video'
  if (shown === 'prototype') return 'specs.editor.embeds.prototype'
  return known === 'video' ? 'specs.editor.embeds.video' : 'specs.editor.embeds.prototype'
}

/**
 * The sentence of a block whose file failed, after `…/info` was asked again. The file of a video is there and ready
 * when the player gave up: it is one the browser cannot play, and the sentence says so.
 */
export function embedFailureKey(again: EmbedCheck['kind']): string {
  if (again === 'gone') return 'specs.editor.embeds.gone'
  if (again === 'blocked') return 'specs.editor.embeds.blocked'
  return again === 'video' ? 'specs.editor.embeds.videoFailed' : 'specs.editor.embeds.loadFailed'
}

/** The node view of SPC-15's `specEmbed` on the spec page. */
export function createEmbedView(node: ProseMirrorNode, view: EditorView, getPos: () => number | undefined, setup: EmbedViewSetup): NodeView {
  const doc = view.dom.ownerDocument
  const { t } = setup
  let current = node
  let generation = 0
  /** What the file of this block's address is, once `…/info` said so (`embedKindKey`). */
  let known: 'prototype' | 'video' | null = null
  let knownOf = String(node.attrs.href ?? '')
  let root: Root | null = null
  let interacting = false
  let replacing: AbortController | null = null
  /** UX-1: the answer of the document's own version, the one in the frame, and the requests of another version picked in the list. */
  let documentPage: AttachmentHtml | null = null
  let framedPage: AttachmentHtml | null = null
  let picking = 0

  const dom = doc.createElement('div')
  dom.className = 'spec-embed'
  dom.contentEditable = 'false'
  dom.setAttribute('data-spec-embed', 'loading')

  const bar = doc.createElement('div')
  bar.className = 'spec-embed__bar'
  const kindText = doc.createElement('span')
  kindText.className = 'spec-embed__kind'
  const labelText = doc.createElement('span')
  labelText.className = 'spec-embed__label'
  labelText.setAttribute('data-embed-label', '')
  const actions = doc.createElement('span')
  actions.className = 'spec-embed__actions'
  // UX-1: a wireframe's version, and the list of its versions when earlier ones are kept
  const versionChip = doc.createElement('span')
  versionChip.className = 'spec-embed__version'
  versionChip.hidden = true
  // an embed that waits for a decision says so in words: it has no text to underline or to strike through
  const suggestedChip = doc.createElement('span')
  suggestedChip.className = 'spec-embed__suggested'
  suggestedChip.hidden = true
  const versionPick = doc.createElement('select')
  versionPick.className = 'spec-embed__versions'
  versionPick.setAttribute('data-embed-versions', '')
  versionPick.setAttribute('aria-label', t('specs.editor.embeds.versions'))
  versionPick.hidden = true
  bar.append(kindText, labelText, suggestedChip, versionChip, versionPick, actions)

  const stage = doc.createElement('div')
  stage.className = 'spec-embed__stage'
  stage.setAttribute('data-embed-stage', '')
  const shield = doc.createElement('div')
  shield.className = 'spec-embed__shield'
  shield.setAttribute('data-embed-shield', '')
  shield.setAttribute('aria-hidden', 'true')

  const handle = doc.createElement('div')
  handle.className = 'spec-embed__resize'
  handle.setAttribute('role', 'separator')
  handle.setAttribute('aria-orientation', 'horizontal')
  handle.setAttribute('aria-valuemin', String(EMBED_HEIGHT.min))
  handle.setAttribute('aria-valuemax', String(EMBED_HEIGHT.max))
  handle.setAttribute('data-embed-resize', '')
  handle.setAttribute('aria-label', t('specs.editor.embeds.resize'))
  handle.tabIndex = 0

  const note = doc.createElement('p')
  note.className = 'spec-embed__note'
  note.setAttribute('data-embed-reaches', '')
  note.hidden = true

  const versionNote = doc.createElement('p')
  versionNote.className = 'spec-embed__note'
  versionNote.setAttribute('data-embed-version-note', '')
  versionNote.setAttribute('role', 'status')
  versionNote.hidden = true

  const status = doc.createElement('p')
  status.className = 'spec-embed__status'
  status.setAttribute('data-embed-status', '')
  status.setAttribute('role', 'status')

  dom.append(bar, stage, handle, note, versionNote, status)

  const button = (label: string, data: string, onClick: () => void): HTMLButtonElement => {
    const b = doc.createElement('button')
    b.type = 'button'
    b.className = 'spec-embed__button'
    b.textContent = label
    b.setAttribute(data, '')
    b.addEventListener('mousedown', (event) => event.preventDefault())
    b.addEventListener('click', (event) => {
      event.preventDefault()
      onClick()
    })
    return b
  }

  const interact = button(t('specs.editor.embeds.interact'), 'data-embed-interact', () => setInteracting(!interacting))
  interact.setAttribute('aria-pressed', 'false')
  const fullScreen = button(t('specs.editor.embeds.fullScreen'), 'data-embed-fullscreen', () => enterFullScreen())
  const replace = button(t('specs.editor.embeds.replace'), 'data-embed-replace', () => pickReplacement())
  // the editor's mirror (`extensions.ts`) keeps it hidden while the person cannot edit here
  replace.hidden = !setup.canEdit(view)

  const heightOf = (kind: 'prototype' | 'video') => heights.get(String(current.attrs.href)) ?? EMBED_HEIGHT[kind]
  const setHeight = (height: number) => {
    const h = clampEmbedHeight(height)
    heights.set(String(current.attrs.href), h)
    stage.style.height = `${h}px`
    handle.setAttribute('aria-valuenow', String(h))
  }

  // ── interacting ───────────────────────────────────────────────────────────

  const frameElement = (): HTMLIFrameElement | null => stage.querySelector('iframe')

  function setInteracting(on: boolean): void {
    interacting = on && dom.getAttribute('data-spec-embed') === 'prototype'
    dom.toggleAttribute('data-interacting', interacting)
    interact.setAttribute('aria-pressed', interacting ? 'true' : 'false')
    interact.textContent = t(interacting ? 'specs.editor.embeds.stopInteracting' : 'specs.editor.embeds.interact')
    shield.hidden = interacting
    if (interacting) {
      doc.addEventListener('pointerdown', outside, true)
      frameElement()?.focus()
    } else {
      doc.removeEventListener('pointerdown', outside, true)
    }
  }

  const outside = (event: Event) => {
    if (!(event.target instanceof doc.defaultView!.Node) || !dom.contains(event.target)) setInteracting(false)
  }

  bar.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && interacting) {
      event.preventDefault()
      setInteracting(false)
      interact.focus()
    }
  })

  function enterFullScreen(): void {
    const target = dom.getAttribute('data-spec-embed') === 'video' ? stage.querySelector('video') : stage
    if (!target || !doc.fullscreenEnabled) return
    if (dom.getAttribute('data-spec-embed') === 'prototype') setInteracting(true)
    void target.requestFullscreen().catch(() => undefined)
  }

  const onFullScreenChange = () => {
    const inside = doc.fullscreenElement !== null && dom.contains(doc.fullscreenElement)
    dom.toggleAttribute('data-fullscreen', inside)
  }
  doc.addEventListener('fullscreenchange', onFullScreenChange)

  // ── resizing ──────────────────────────────────────────────────────────────

  handle.addEventListener('pointerdown', (event) => {
    event.preventDefault()
    const startY = event.clientY
    const startHeight = stage.getBoundingClientRect().height
    handle.setPointerCapture?.(event.pointerId)
    dom.setAttribute('data-resizing', '')
    const move = (e: PointerEvent) => setHeight(startHeight + (e.clientY - startY))
    const up = () => {
      dom.removeAttribute('data-resizing')
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  })
  handle.addEventListener('keydown', (event) => {
    const now = stage.getBoundingClientRect().height || Number(handle.getAttribute('aria-valuenow'))
    const by = event.shiftKey ? EMBED_HEIGHT.step * 4 : EMBED_HEIGHT.step
    if (event.key === 'ArrowDown') setHeight(now + by)
    else if (event.key === 'ArrowUp') setHeight(now - by)
    else if (event.key === 'Home') setHeight(EMBED_HEIGHT.min)
    else if (event.key === 'End') setHeight(EMBED_HEIGHT.max)
    else return
    event.preventDefault()
  })

  // ── drawing ───────────────────────────────────────────────────────────────

  const unmountFrame = () => {
    root?.unmount()
    root = null
  }

  const show = (shown: Shown) => {
    dom.setAttribute('data-spec-embed', shown)
    const label = String(current.attrs.label ?? '')
    const href = String(current.attrs.href ?? '')
    if (href !== knownOf) {
      known = null
      knownOf = href
    }
    if (shown === 'video' || shown === 'prototype') known = shown
    kindText.textContent = t(embedKindKey(shown, known))
    labelText.textContent = label || href
    const ready = shown === 'prototype' || shown === 'video'
    actions.replaceChildren(...(shown === 'prototype' ? [interact] : []), ...(ready ? [fullScreen] : []), replace)
    handle.hidden = !ready
    if (shown !== 'prototype') showVersions(null, null)
    if (!ready) {
      unmountFrame()
      stage.replaceChildren()
      stage.style.height = ''
      note.hidden = true
      setInteracting(false)
    }
  }

  function showSuggested(): void {
    const kind = blockSuggestionOf(current)?.kind
    suggestedChip.hidden = !kind
    suggestedChip.textContent = kind ? t(kind === 'insert' ? 'specs.suggestions.marks.insertion' : 'specs.suggestions.marks.deletion') : ''
  }

  /** UX-1: the bar's version and list for the document's version (`own`) and the one in the frame (`shown`). */
  function showVersions(own: AttachmentHtml | null, shown: AttachmentHtml | null): void {
    const versions = own && shown ? wireframeVersions(own, shown) : null
    documentPage = own
    framedPage = shown
    if (!versions) {
      versionChip.hidden = true
      versionChip.removeAttribute('data-embed-version')
      versionChip.removeAttribute('data-embed-earlier')
      versionPick.hidden = true
      versionPick.replaceChildren()
      versionNote.hidden = true
      versionNote.textContent = ''
      dom.removeAttribute('data-embed-wireframe')
      return
    }
    const words = versionWords(blockSuggestionOf(current)?.kind === 'insert')
    dom.setAttribute('data-embed-wireframe', versions.id)
    kindText.textContent = t('specs.editor.embeds.wireframe')
    versionChip.hidden = false
    versionChip.textContent = t('specs.editor.embeds.version', { version: versions.shown })
    versionChip.setAttribute('data-embed-version', String(versions.shown))
    versionChip.toggleAttribute('data-embed-earlier', versions.earlier)
    versionNote.hidden = !versions.earlier
    versionNote.textContent = versions.earlier ? t(words.earlierShown, { shown: versions.shown, version: versions.inDocument }) : ''
    versionPick.hidden = versions.options.length === 0
    versionPick.replaceChildren(
      ...versions.options.map((o) => {
        const option = doc.createElement('option')
        option.value = o.attachmentId
        option.textContent = t(o.inDocument ? words.own : 'specs.editor.embeds.version', { version: o.version })
        return option
      }),
    )
    if (versions.options.length > 0) versionPick.value = shown!.id
  }

  versionPick.addEventListener('change', () => {
    const own = documentPage
    if (!own?.wireframe) return
    const id = versionPick.value
    const mine = (picking += 1)
    const at = generation
    if (id === own.id) {
      drawFrame(own)
      showVersions(own, own)
      return
    }
    prototypeHtml(setup, id).then(
      (page) => {
        if (mine !== picking || at !== generation || documentPage !== own) return
        drawFrame(page)
        showVersions(own, page)
      },
      () => {
        if (mine !== picking || at !== generation || documentPage !== own) return
        forgetEmbedChecks({ setup, attachmentId: id })
        versionPick.value = own.id
        drawFrame(own)
        showVersions(own, own)
        versionNote.hidden = false
        versionNote.textContent = t('specs.editor.embeds.versionFailed')
      },
    )
  })

  const placeholder = (shown: Exclude<Shown, 'prototype' | 'video'>, key: string, retry?: () => void) => {
    show(shown)
    const box = doc.createElement('div')
    box.className = 'spec-embed__placeholder'
    box.setAttribute('role', 'img')
    const sentence = t(key)
    const label = String(current.attrs.label ?? '').trim()
    box.setAttribute('aria-label', label ? `${label}: ${sentence}` : sentence)
    box.textContent = sentence
    stage.append(box)
    if (retry) {
      const again = button(t('specs.editor.attachments.retry'), 'data-embed-retry', retry)
      stage.append(again)
    }
  }

  const failed = (mine: number, attachmentId: string) => {
    if (mine !== generation) return
    forgetEmbedChecks({ setup, attachmentId })
    checkEmbed(setup, attachmentId).then(
      (again) => {
        if (mine !== generation) return
        if (again.kind === 'gone') placeholder('gone', embedFailureKey(again.kind))
        else if (again.kind === 'blocked') placeholder('blocked', embedFailureKey(again.kind))
        else placeholder('failed', embedFailureKey(again.kind), render)
      },
      () => mine === generation && placeholder('failed', 'specs.editor.embeds.loadFailed', render),
    )
  }

  const drawPrototype = (page: AttachmentHtml) => {
    if (!prototypeFramed(setup)) return placeholder('failed', 'specs.editor.embeds.loadFailed')
    show('prototype')
    setHeight(heightOf('prototype'))
    picking += 1
    drawFrame(page)
    showVersions(page, page)
  }

  /** The frame with a prototype's page: the document's own, or another version of its wireframe (UX-1). */
  const drawFrame = (page: AttachmentHtml) => {
    const host = doc.createElement('div')
    host.className = 'spec-embed__frame'
    stage.replaceChildren(host, shield)
    unmountFrame()
    root = createRoot(host)
    const title = t('specs.editor.embeds.frameTitle', { label: String(current.attrs.label ?? '') || page.id })
    root.render(createElement(IsolatedFrame, { html: page.html, sandbox: PROTOTYPE_SANDBOX, scripts: true, title, component: 'SpecEmbed', className: 'spec-embed__iframe', 'data-embed-frame': '' } as never))
    note.hidden = page.reaches.length === 0
    note.textContent = page.reaches.length ? t('specs.editor.embeds.reaches', { list: page.reaches.join(', ') }) : ''
    setInteracting(interacting)
  }

  const drawVideo = (mine: number, info: AttachmentSummary, attachmentId: string) => {
    show('video')
    setHeight(heightOf('video'))
    const video = doc.createElement('video')
    video.className = 'spec-embed__video'
    video.controls = true
    video.preload = 'metadata'
    video.setAttribute('playsinline', '')
    video.setAttribute('data-embed-video', '')
    video.setAttribute('aria-label', String(current.attrs.label ?? '') || info.name)
    video.addEventListener('error', () => failed(mine, attachmentId), { once: true })
    video.src = info.url
    stage.replaceChildren(video)
    note.hidden = true
  }

  function render(): void {
    const mine = (generation += 1)
    const plan = embedPlan(String(current.attrs.href ?? ''), setup.orgId)
    if (plan.kind === 'blocked') return placeholder('blocked', 'specs.editor.embeds.blocked')
    placeholder('loading', 'specs.editor.embeds.loading')
    checkEmbed(setup, plan.attachmentId).then(
      (check) => {
        if (mine !== generation) return
        if (check.kind === 'blocked') return placeholder('blocked', 'specs.editor.embeds.blocked')
        if (check.kind === 'gone') return placeholder('gone', 'specs.editor.embeds.gone')
        if (check.kind === 'unsupported') return placeholder('unsupported', 'specs.editor.embeds.unsupported')
        if (check.kind === 'video') return drawVideo(mine, check.info, plan.attachmentId)
        prototypeHtml(setup, plan.attachmentId).then(
          (page) => mine === generation && drawPrototype(page),
          () => failed(mine, plan.attachmentId),
        )
      },
      () => mine === generation && placeholder('failed', 'specs.editor.embeds.loadFailed', render),
    )
  }

  // ── replacing ─────────────────────────────────────────────────────────────

  function pickReplacement(): void {
    if (!setup.canEdit(view)) return
    const input = doc.createElement('input')
    input.type = 'file'
    input.accept = EMBED_ACCEPT
    input.hidden = true
    input.setAttribute('data-embed-replace-input', '')
    input.addEventListener(
      'change',
      () => {
        const file = input.files?.[0]
        input.remove()
        if (file) void replaceWith(file)
      },
      { once: true },
    )
    input.addEventListener('cancel', () => input.remove(), { once: true })
    doc.body.append(input)
    input.click()
  }

  async function replaceWith(file: File): Promise<void> {
    replacing?.abort()
    const controller = (replacing = new AbortController())
    const letGo = holdUntil('specs.uploads.leaving')
    status.textContent = t('specs.editor.embeds.uploading', { percent: 0 })
    status.removeAttribute('data-failed')
    try {
      const ready = await uploadAttachment(setup.deps, { orgId: setup.orgId, projectId: setup.projectId, targetType: 'document', targetId: setup.documentId }, file, {
        signal: controller.signal,
        embedOnly: true,
        onProgress: (event) => {
          status.textContent = event.phase === 'checking' ? t('specs.editor.embeds.checking') : t('specs.editor.embeds.uploading', { percent: event.percent ?? 0 })
        },
      })
      if (controller.signal.aborted) return
      status.textContent = ''
      const pos = getPos()
      const now = pos === undefined ? null : view.state.doc.nodeAt(pos)
      if (pos === undefined || !now || now.type !== current.type || !setup.canEdit(view)) return
      const plan = embedPlan(String(now.attrs.href ?? ''), setup.orgId)
      const old = plan.kind === 'check' ? await checkEmbed(setup, plan.attachmentId).catch(() => null) : null
      const oldName = old && 'info' in old ? old.info.name : null
      const label = String(now.attrs.label ?? '')
      // a label that was the old file's name (or none) follows the file; one the team wrote stays
      const nextLabel = !label || label === oldName ? ready.name : label
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...now.attrs, href: ready.url, label: nextLabel }))
    } catch (error) {
      if (controller.signal.aborted) return
      const reason = (error as { reason?: string }).reason
      status.setAttribute('data-failed', '')
      status.textContent = t(uploadFailureKey((reason ?? 'uploadFailed') as never, file))
    } finally {
      letGo()
      if (replacing === controller) replacing = null
    }
  }

  showSuggested()
  render()

  return {
    dom,
    update(next) {
      if (next.type !== current.type) return false
      const changed = next.attrs.href !== current.attrs.href
      const relabelled = next.attrs.label !== current.attrs.label
      const decided = next.attrs.suggestion !== current.attrs.suggestion
      current = next
      if (decided) {
        showSuggested()
        showVersions(documentPage, framedPage)
      }
      if (changed) render()
      else if (relabelled) {
        labelText.textContent = String(next.attrs.label ?? '') || String(next.attrs.href ?? '')
        frameElement()?.setAttribute('title', t('specs.editor.embeds.frameTitle', { label: String(next.attrs.label ?? '') }))
      }
      return true
    },
    selectNode() {
      dom.classList.add('ProseMirror-selectednode')
    },
    deselectNode() {
      dom.classList.remove('ProseMirror-selectednode')
    },
    // the bar's buttons, the handle and the frame are the view's own; a click on the shield selects the block
    stopEvent: (event) => {
      const target = event.target
      if (!(target instanceof doc.defaultView!.Node)) return false
      return bar.contains(target) || handle.contains(target) || note.contains(target) || versionNote.contains(target) || status.contains(target) || (stage.contains(target) && !shield.contains(target))
    },
    ignoreMutation: () => true,
    destroy() {
      generation += 1
      replacing?.abort()
      doc.removeEventListener('pointerdown', outside, true)
      doc.removeEventListener('fullscreenchange', onFullScreenChange)
      // React does not unmount a root during another render: after this one
      const r = root
      root = null
      if (r) queueMicrotask(() => r.unmount())
    },
  }
}
