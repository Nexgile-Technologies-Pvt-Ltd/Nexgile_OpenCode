/**
 * Page dialogs, file choosers and field pickers as Browser panel cards (BRW-11).
 *
 * The page preload (`preload/browser-page.ts`) sends what the page asked for: a dialog
 * (synchronously: the page waits for the answer), a print request, a file field or a native
 * picker. The browser then holds one card (`instance.pageCard`), shown by the Browser panel and
 * described to the agent; the user answers on the card (`answerPageCard`), the agent with
 * `browser_handle_dialog`, `upload <path…>` or `pick <value>` (`pageCardsForSession`). The
 * "Leave this page?" question comes from Electron's `will-prevent-unload` instead.
 *
 * Cards are shown where the panel shows the page: a docked browser, a browser the agent drives,
 * or one no window shows. A browser the user has in a window of its own keeps the browser's own
 * dialogs and pickers.
 *
 * Part of BrowserPaneManager. Functions that take `this: BrowserPaneManager` are the bodies of
 * BrowserPaneManager methods; the class delegates to them.
 */

import { app, dialog, ipcMain, type IpcMainEvent } from 'electron'
import { existsSync, statSync } from 'fs'
import { mkdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { stepArtifactDir } from './steps'
import {
  BROWSER_FIELD_PICKER_KINDS,
  BROWSER_FIELD_PICKER_MAX_OPTIONS,
  BROWSER_PAGE_LABEL_CHARS,
  BROWSER_PAGE_MESSAGE_CHARS,
  BROWSER_PAGE_PROMPT_CHARS,
  clipPageText,
  fileDialogFilters,
  isPickerValue,
  type BrowserFieldPickerCard,
  type BrowserFieldPickerKind,
  type BrowserFieldPickerOption,
  type BrowserPageCard,
  type BrowserPageCardAction,
  type BrowserPageCardAnswer,
  type BrowserPageCardStatus,
  type BrowserPageDialogKind,
} from '@nexgile/shared/protocol'
import { PAGE_DIALOG_ANSWERED_EVENT } from '@nexgile/shared/browser-workflow/types'
import { validateFilePath, getWorkspaceAllowedDirs } from '@nexgile/server-core/handlers'
import { mainLog } from '../logger'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

export const PAGE_CARD_CHANNELS = {
  DIALOG: 'browser-page:dialog',
  PRINT: 'browser-page:print',
  FILE_CHOOSER: 'browser-page:file-chooser',
  FIELD_PICKER: 'browser-page:field-picker',
  SET_FIELD: 'browser-page:set-field',
  CARD_CLOSED: 'browser-page:card-closed',
} as const

/** The selector of the file field a card is for (marked by the preload). */
export function fileChooserSelector(id: string): string {
  return `[data-nexgile-file-chooser="${id.replace(/["\\]/g, '')}"]`
}

type DialogReply = { accept: boolean; text?: string } | null

/** Per-browser card state, beside the instance (the instance type stays the BRW-01..06 one). */
export interface PageCardState {
  card: BrowserPageCard | null
  /** Answers the page's waiting dialog (sets the sync IPC's returnValue). */
  reply: ((answer: DialogReply) => void) | null
  /** What the last answer did, for the agent's next result. */
  result: string | null
  /** The next beforeunload is let through (the user or agent chose Leave). */
  allowUnload: boolean
  /** Runs the navigation a "Leave this page?" question stopped, once it is answered Leave. */
  retryUnload: (() => void) | null
}

const states = new WeakMap<BrowserInstance, PageCardState>()
let cardSeq = 0

export function pageCardState(instance: BrowserInstance): PageCardState {
  let state = states.get(instance)
  if (!state) {
    state = { card: null, reply: null, result: null, allowUnload: false, retryUnload: null }
    states.set(instance, state)
  }
  return state
}

/** Whether the panel (or the agent) answers the page's dialogs and pickers, not the browser's own windows. */
export function interceptsPageCards(instance: BrowserInstance): boolean {
  if (instance.dock && !instance.dock.host.isDestroyed()) return true
  if (instance.agentControl) return true
  return !instance.isVisible
}

function setCard(manager: BrowserPaneManager, instance: BrowserInstance, card: BrowserPageCard | null, reply?: PageCardState['reply']): void {
  const state = pageCardState(instance)
  // A new card replaces an open one that does not hold the page (a picker the user left open)
  if (card && state.card && state.card.type !== 'dialog') closeCard(manager, instance, { cancelled: true, quiet: true })
  state.card = card
  state.reply = reply ?? null
  if (card) {
    state.result = null
    mainLog.info(`[browser-pane] page card id=${instance.id} type=${card.type}${'kind' in card ? ` kind=${card.kind}` : ''}`)
  }
  manager.emitStateChange(instance)
}

function sendToPage(instance: BrowserInstance, channel: string, payload: unknown): void {
  const wc = instance.pageView.webContents
  if (!wc.isDestroyed()) wc.send(channel, payload)
}

/**
 * Tells a recording of this tab how a question of the page was answered (#1257): the answer is
 * given here, outside the page, so the recorder's script in the page cannot see it.
 */
function tellRecorder(instance: BrowserInstance, kind: BrowserPageDialogKind, accept: boolean, text?: string): void {
  try {
    const wc = instance.pageView.webContents
    if (!wc.isDestroyed()) (wc as unknown as { emit(event: string, ...args: unknown[]): boolean }).emit(PAGE_DIALOG_ANSWERED_EVENT, {}, { kind, accept, text: text ?? '' })
  } catch { /* the page is gone */ }
}

/** Close the open card; a dialog still waiting gets `answer` (Cancel by default). */
function closeCard(manager: BrowserPaneManager, instance: BrowserInstance, options: { cancelled?: boolean; answer?: DialogReply; result?: string; quiet?: boolean } = {}): void {
  const state = pageCardState(instance)
  const card = state.card
  if (!card) return
  const reply = state.reply
  state.card = null
  state.reply = null
  if (options.result) state.result = options.result
  if (reply) {
    const answer = options.answer ?? { accept: false }
    try { reply(answer) } catch { /* the page is gone */ }
    if (card.type === 'dialog') tellRecorder(instance, card.kind, answer.accept, answer.text)
  }
  if (card.type === 'file' || card.type === 'field') sendToPage(instance, PAGE_CARD_CHANNELS.CARD_CLOSED, { id: card.id, cancelled: options.cancelled })
  if (card.type === 'dialog' && card.kind === 'beforeunload') state.retryUnload = null
  if (!options.quiet) manager.emitStateChange(instance)
}

function nextId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${++cardSeq}`
}

function readString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string' || value === '') return undefined
  return clipPageText(value, max)
}

function readOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : undefined
  } catch {
    return undefined
  }
}

const DIALOG_KINDS: BrowserPageDialogKind[] = ['alert', 'confirm', 'prompt']

/** A page dialog from the preload. Sets the sync reply now (null: the browser's own dialog) or when answered. */
export function handlePageDialog(this: BrowserPaneManager, event: IpcMainEvent, payload: unknown): void {
  const instance = this.findInstanceByPageWebContentsId(event.sender.id)
  const req = (payload ?? {}) as Record<string, unknown>
  const kind = DIALOG_KINDS.find(k => k === req.kind)
  if (!instance || !kind || !interceptsPageCards(instance)) {
    event.returnValue = null
    return
  }
  let answered = false
  setCard(this, instance, {
    type: 'dialog',
    id: nextId('dialog'),
    kind,
    message: readString(req.message, BROWSER_PAGE_MESSAGE_CHARS) ?? '',
    defaultValue: kind === 'prompt' ? (readString(req.defaultValue, BROWSER_PAGE_PROMPT_CHARS) ?? '') : undefined,
    origin: readOrigin(req.origin),
    since: Date.now(),
  }, (answer) => {
    if (answered) return
    answered = true
    event.returnValue = answer
  })
}

/** `window.print()`: a card offering the page as a PDF. Returns true to the preload when it shows one. */
export function handlePagePrint(this: BrowserPaneManager, event: IpcMainEvent, payload: unknown): void {
  const instance = this.findInstanceByPageWebContentsId(event.sender.id)
  if (!instance || !interceptsPageCards(instance)) {
    event.returnValue = false
    return
  }
  const req = (payload ?? {}) as Record<string, unknown>
  setCard(this, instance, { type: 'print', id: nextId('print'), origin: readOrigin(req.origin), title: readString(req.title, BROWSER_PAGE_LABEL_CHARS), since: Date.now() })
  event.returnValue = true
}

/** A file field asked for files. Returns true to the preload when a card shows instead of the system dialog. */
export function handleFileChooser(this: BrowserPaneManager, event: IpcMainEvent, payload: unknown): void {
  const instance = this.findInstanceByPageWebContentsId(event.sender.id)
  const req = (payload ?? {}) as Record<string, unknown>
  if (!instance || typeof req.id !== 'string' || !interceptsPageCards(instance)) {
    event.returnValue = false
    return
  }
  const strings = (value: unknown, max: number) => Array.isArray(value)
    ? value.filter((s): s is string => typeof s === 'string').slice(0, 50).map(s => clipPageText(s, max))
    : []
  setCard(this, instance, {
    type: 'file',
    id: req.id,
    origin: readOrigin(req.origin),
    label: readString(req.label, BROWSER_PAGE_LABEL_CHARS),
    accept: strings(req.accept, 100),
    multiple: req.multiple === true,
    directory: req.directory === true,
    current: strings(req.current, 200),
    since: Date.now(),
  })
  event.returnValue = true
}

/** A native picker (select, date, time, colour…) is about to open. Returns true when a card shows instead. */
export function handleFieldPicker(this: BrowserPaneManager, event: IpcMainEvent, payload: unknown): void {
  const instance = this.findInstanceByPageWebContentsId(event.sender.id)
  const req = (payload ?? {}) as Record<string, unknown>
  if (req.left === true) {
    // The person went on elsewhere in the page: the card goes, as the browser's own picker would
    const card = instance ? pageCardState(instance).card : null
    if (instance && card?.type === 'field' && card.id === req.id) closeCard(this, instance, { cancelled: true })
    event.returnValue = true
    return
  }
  const kind = BROWSER_FIELD_PICKER_KINDS.find(k => k === req.kind) as BrowserFieldPickerKind | undefined
  if (!instance || !kind || typeof req.id !== 'string' || !interceptsPageCards(instance)) {
    event.returnValue = false
    return
  }
  const options: BrowserFieldPickerOption[] | undefined = kind === 'select' && Array.isArray(req.options)
    ? (req.options as Array<Record<string, unknown>>).slice(0, BROWSER_FIELD_PICKER_MAX_OPTIONS).map(o => ({
        value: typeof o.value === 'string' ? o.value : String(o.value ?? ''),
        label: readString(o.label, 300) ?? '',
        ...(o.disabled === true ? { disabled: true } : {}),
        ...(o.selected === true ? { selected: true } : {}),
        ...(typeof o.group === 'string' && o.group ? { group: clipPageText(o.group, BROWSER_PAGE_LABEL_CHARS) } : {}),
      }))
    : undefined
  const card: BrowserFieldPickerCard = {
    type: 'field',
    id: req.id,
    kind,
    origin: readOrigin(req.origin),
    label: readString(req.label, BROWSER_PAGE_LABEL_CHARS),
    value: typeof req.value === 'string' ? clipPageText(req.value, 300) : '',
    min: readString(req.min, 40),
    max: readString(req.max, 40),
    step: readString(req.step, 40),
    since: Date.now(),
    ...(options ? { options } : {}),
    ...(kind === 'select' && typeof req.optionCount === 'number' && req.optionCount > (options?.length ?? 0) ? { optionCount: req.optionCount } : {}),
    ...(req.multiple === true ? { multiple: true } : {}),
    ...(req.clearable === true ? { clearable: true } : {}),
  }
  setCard(this, instance, card)
  event.returnValue = true
}

/**
 * `will-prevent-unload`: the page's beforeunload handler asks to stay. Leave lets the navigation
 * through (`allowUnload`, then `retryUnload`); a browser in its own window asks with a message box.
 */
export function handleWillPreventUnload(this: BrowserPaneManager, instance: BrowserInstance, event: { preventDefault: () => void }): void {
  const state = pageCardState(instance)
  if (state.allowUnload) {
    state.allowUnload = false
    event.preventDefault()
    return
  }
  if (!interceptsPageCards(instance)) {
    try {
      const choice = dialog.showMessageBoxSync(instance.window, {
        type: 'question',
        buttons: ['Leave', 'Stay'],
        defaultId: 0,
        cancelId: 1,
        title: 'Leave this page?',
        message: 'Leave this page?',
        detail: 'The page says changes you made may not be saved.',
      })
      if (choice === 0) event.preventDefault()
    } catch { /* no dialog: stay */ }
    return
  }
  const retry = this.takeUnloadRetry(instance)
  let origin: string | undefined
  try { origin = readOrigin(instance.pageView.webContents.getURL()) } catch { /* destroyed */ }
  setCard(this, instance, { type: 'dialog', id: nextId('leave'), kind: 'beforeunload', message: '', origin, since: Date.now() })
  state.retryUnload = retry
}

function answerLeave(manager: BrowserPaneManager, instance: BrowserInstance, accept: boolean): string {
  const state = pageCardState(instance)
  const retry = state.retryUnload
  closeCard(manager, instance, { result: accept ? 'Left the page.' : 'Stayed on the page.' })
  tellRecorder(instance, 'beforeunload', accept)
  if (accept) {
    state.allowUnload = true
    if (retry) {
      try { retry() } catch (error) { mainLog.warn(`[browser-pane] leaving the page failed id=${instance.id}:`, error) }
    }
  }
  return accept ? 'Left the page.' : 'Stayed on the page.'
}

/**
 * Save the page as a PDF, as it would print: into `filePath` (the person's choice), or the browser's
 * step files for the agent, so its step can open it ("Open the PDF") and nothing lands in the
 * person's Downloads unasked.
 */
async function savePagePdf(manager: BrowserPaneManager, instance: BrowserInstance, filePath?: string): Promise<string> {
  const data = await instance.pageView.webContents.printToPDF({ printBackground: true })
  let target = filePath
  if (!target) {
    const dir = stepArtifactDir(instance, 'pdf')
    await mkdir(dir, { recursive: true })
    const base = (instance.title || 'page').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'page'
    target = join(dir, manager.uniqueFilename(dir, `${base}.pdf`))
  }
  await writeFile(target, data)
  return target
}

function describeDialogAnswer(kind: BrowserPageDialogKind, accept: boolean, text?: string): string {
  if (kind === 'alert') return 'Closed the alert.'
  if (kind === 'prompt') return accept ? `Answered the prompt${text ? ` with "${clipPageText(text, 80)}"` : ' with an empty answer'}.` : 'Cancelled the prompt.'
  return accept ? 'Accepted the confirm dialog (OK).' : 'Dismissed the confirm dialog (Cancel).'
}

/** Set files on the card's field (DOM.setFileInputFiles) and close the card. */
async function setChooserFiles(manager: BrowserPaneManager, instance: BrowserInstance, paths: string[]): Promise<string> {
  const card = pageCardState(instance).card
  if (!card || card.type !== 'file') throw new Error('No file chooser is open.')
  if (paths.length === 0) {
    closeCard(manager, instance, { cancelled: true, result: 'Cancelled the file chooser.' })
    return 'Cancelled the file chooser.'
  }
  if (!card.multiple && !card.directory && paths.length > 1) throw new Error('This field takes one file: give one path.')
  for (const p of paths) {
    if (!existsSync(p)) throw new Error(`File not found: ${p}`)
    const isDir = statSync(p).isDirectory()
    if (isDir && !card.directory) throw new Error(`${p} is a folder: this field takes files.`)
  }
  await instance.cdp.setFileInputFilesBySelector(fileChooserSelector(card.id), paths)
  const names = paths.map(p => p.split(/[\\/]/).pop() ?? p)
  const result = `Set ${names.length === 1 ? names[0] : `${names.length} files (${names.slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''})`} on the page's file field.`
  closeCard(manager, instance, { result })
  return result
}

/** Paths the agent may upload: inside the project folder, the workspace, home or temp (as `upload`). */
async function validateAgentPaths(manager: BrowserPaneManager, instance: BrowserInstance, paths: string[]): Promise<string[]> {
  const allowed = getWorkspaceAllowedDirs(instance.workspaceId ?? manager.resolveLaunchWorkspaceId())
  const folder = manager.projectFolderResolver?.(instance.ownerSessionId ?? instance.boundSessionId, instance.workspaceId)
  if (folder) allowed.push(folder)
  const safe: string[] = []
  for (const p of paths) safe.push(await validateFilePath(p, allowed))
  return safe
}

/** The user's answer from the Browser panel's card. */
export async function answerPageCard(this: BrowserPaneManager, id: string, answer: BrowserPageCardAnswer): Promise<{ ok: boolean; result?: string }> {
  const instance = this.instances.get(id)
  if (!instance) return { ok: false }
  const card = pageCardState(instance).card
  // An answer to a card that was answered or replaced meanwhile goes nowhere
  if (!card || card.id !== answer.id || card.type !== answer.type) return { ok: false }

  if (answer.type === 'dialog' && card.type === 'dialog') {
    if (card.kind === 'beforeunload') return { ok: true, result: answerLeave(this, instance, answer.accept) }
    const text = typeof answer.promptText === 'string' ? clipPageText(answer.promptText, BROWSER_PAGE_PROMPT_CHARS) : undefined
    const result = `The user ${describeDialogAnswer(card.kind, answer.accept, text).replace(/^./, c => c.toLowerCase())}`
    closeCard(this, instance, { answer: { accept: answer.accept, text }, result })
    return { ok: true, result }
  }

  if (answer.type === 'print') {
    if (answer.action === 'close') {
      closeCard(this, instance, { result: 'The user closed the print request.' })
      return { ok: true }
    }
    const parent = this.windowManager?.getFocusedWindow?.() ?? instance.dock?.host ?? instance.window
    const defaultPath = join(app.getPath('downloads'), `${(card.type === 'print' && card.title ? card.title : instance.title || 'page').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'page'}.pdf`)
    const choice = await dialog.showSaveDialog(parent, { defaultPath, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (choice.canceled || !choice.filePath) return { ok: false }
    const saved = await savePagePdf(this, instance, choice.filePath)
    this.noteStep(instance, 'You saved the page as a PDF', { artifact: { kind: 'pdf', path: saved } })
    closeCard(this, instance, { result: `The user saved the page as a PDF: ${saved}` })
    return { ok: true, result: saved }
  }

  if (answer.type === 'file') {
    if (answer.action === 'cancel') {
      closeCard(this, instance, { cancelled: true, result: 'The user cancelled the file chooser.' })
      return { ok: true }
    }
    if (answer.action === 'files') {
      const result = await setChooserFiles(this, instance, answer.paths.filter(p => typeof p === 'string'))
      return { ok: true, result }
    }
    if (card.type !== 'file') return { ok: false }
    const parent = this.windowManager?.getFocusedWindow?.() ?? instance.dock?.host ?? instance.window
    const properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> = card.directory ? ['openDirectory'] : card.multiple ? ['openFile', 'multiSelections'] : ['openFile']
    const folder = answer.defaultPath ?? this.projectFolderResolver?.(instance.ownerSessionId ?? instance.boundSessionId, instance.workspaceId) ?? undefined
    const choice = await dialog.showOpenDialog(parent, { defaultPath: folder, properties, filters: fileDialogFilters(card.accept) })
    // Cancelling the system dialog leaves the card open, as the reference's does
    if (choice.canceled || choice.filePaths.length === 0) return { ok: false }
    const result = await setChooserFiles(this, instance, choice.filePaths)
    return { ok: true, result }
  }

  if (answer.type === 'field' && card.type === 'field') {
    if (answer.value === null) {
      closeCard(this, instance, { cancelled: true })
      return { ok: true }
    }
    const value = checkFieldValue(card, answer.value)
    sendToPage(instance, PAGE_CARD_CHANNELS.SET_FIELD, { id: card.id, value })
    closeCard(this, instance, { result: `The user set ${card.label ? `"${card.label}"` : 'the field'} to ${Array.isArray(value) ? value.join(', ') : value || '(empty)'}.` })
    return { ok: true }
  }
  return { ok: false }
}

/** The value a field card may set: an option of the list, or a value in the field's format (empty clears). */
function checkFieldValue(card: BrowserFieldPickerCard, value: string | string[]): string | string[] {
  if (card.kind === 'select') {
    const values = (Array.isArray(value) ? value : [value]).filter(v => typeof v === 'string')
    const known = new Set((card.options ?? []).filter(o => !o.disabled).map(o => o.value))
    const kept = values.filter(v => known.has(v))
    if (kept.length === 0) throw new Error('The list has no such option.')
    return card.multiple ? kept : kept[0]!
  }
  const text = Array.isArray(value) ? (value[0] ?? '') : value
  if (text === '' && card.clearable) return ''
  if (!isPickerValue(card.kind, text)) throw new Error(`"${text}" is not a ${card.kind} value.`)
  return text
}

/** The agent's side of a session's open card: read it, or answer it. */
export async function pageCardsForSession(this: BrowserPaneManager, sessionId: string, browserSession: string | undefined, action: BrowserPageCardAction): Promise<BrowserPageCardStatus> {
  const instance = this.findBrowserSessionInstance(sessionId, browserSession)
  if (!instance) return { exists: false, card: null }
  const state = pageCardState(instance)
  const card = state.card
  if (action.op === 'status') return { exists: true, card: card ? { ...card } : null }

  if (action.op === 'dialog') {
    if (!card || (card.type !== 'dialog' && card.type !== 'print')) {
      throw new Error(state.result
        ? `No dialog is open on this page; nothing was answered now. The last one: ${state.result}`
        : 'No dialog is open on this page. A dialog shows in your browser results ("The page asks for confirmation…") when a page opens one.')
    }
    if (card.type === 'print') {
      if (!action.accept) {
        closeCard(this, instance, { result: 'Closed the print request.' })
        return { exists: true, card: null, result: 'Closed the print request without saving.' }
      }
      const saved = await savePagePdf(this, instance)
      // Answering the print card is no browser_tool command: the save is a note of the session that opens the PDF
      this.noteStep(instance, 'The agent saved the page as a PDF', { artifact: { kind: 'pdf', path: saved } })
      closeCard(this, instance, { result: `Saved the page as a PDF: ${saved}` })
      return { exists: true, card: null, result: `Saved the page as a PDF, laid out as it would print: ${saved}` }
    }
    if (card.kind === 'beforeunload') return { exists: true, card: null, result: answerLeave(this, instance, action.accept) }
    // A prompt answered without text gets the default answer the page offered, as OK in the browser does
    const text = typeof action.promptText === 'string'
      ? clipPageText(action.promptText, BROWSER_PAGE_PROMPT_CHARS)
      : card.kind === 'prompt' ? card.defaultValue : undefined
    const result = describeDialogAnswer(card.kind, action.accept, text)
    closeCard(this, instance, { answer: { accept: action.accept, text: card.kind === 'prompt' ? (text ?? '') : undefined }, result })
    return { exists: true, card: null, result }
  }

  if (action.op === 'upload') {
    if (!card || card.type !== 'file') throw new Error('No file chooser is open. Use `upload <ref> <path>` to set files on a file field directly.')
    const paths = action.paths.length > 0 ? await validateAgentPaths(this, instance, action.paths) : []
    const result = await setChooserFiles(this, instance, paths)
    return { exists: true, card: null, result }
  }

  if (!card || card.type !== 'field') throw new Error('No field picker is open. Click a select, date, time or colour field first, or use `select`/`fill`.')
  if (action.value === null) {
    closeCard(this, instance, { cancelled: true, result: 'Closed the picker without a value.' })
    return { exists: true, card: null, result: 'Closed the picker without a value.' }
  }
  const value = checkFieldValue(card, action.value)
  sendToPage(instance, PAGE_CARD_CHANNELS.SET_FIELD, { id: card.id, value })
  const result = `Set ${card.label ? `"${card.label}"` : 'the field'} to ${Array.isArray(value) ? value.join(', ') : value || '(empty)'}.`
  closeCard(this, instance, { result })
  return { exists: true, card: null, result }
}

/** The page navigated or went away: a card for the old page goes, a waiting dialog is cancelled. */
export function dropPageCard(this: BrowserPaneManager, instance: BrowserInstance, reason: 'navigated' | 'destroyed'): void {
  const card = pageCardState(instance).card
  if (!card) return
  // A dialog holds the page: it cannot navigate away under one, except when the page is destroyed
  if (card.type === 'dialog' && reason !== 'destroyed') return
  closeCard(this, instance, { cancelled: true, quiet: reason === 'destroyed' })
}

const unloadRetries = new WeakMap<BrowserInstance, { run: () => void; at: number }>()

/** The browser is about to leave the page (navigate, back, forward, reload): how to do it again after Leave. */
export function noteUnloadRetry(instance: BrowserInstance, run: () => void): void {
  unloadRetries.set(instance, { run, at: Date.now() })
}

/** The navigation a beforeunload question just stopped, if it was ours and recent. */
export function takeUnloadRetry(instance: BrowserInstance): (() => void) | null {
  const retry = unloadRetries.get(instance)
  unloadRetries.delete(instance)
  return retry && Date.now() - retry.at < 10_000 ? retry.run : null
}

let ipcRegistered = false
const managers = new Set<BrowserPaneManager>()

/** The manager whose browser sent the request, or none (a page of another kind). */
function ownerOf(event: IpcMainEvent): BrowserPaneManager | undefined {
  for (const manager of managers) if (manager.findInstanceByPageWebContentsId(event.sender.id)) return manager
  return undefined
}

/** Listen for the page preload's requests (once per process; each manager answers for its pages). */
export function registerPageCardIpc(manager: BrowserPaneManager): void {
  managers.add(manager)
  if (ipcRegistered || typeof ipcMain?.on !== 'function') return
  ipcRegistered = true
  ipcMain.on(PAGE_CARD_CHANNELS.DIALOG, (event, payload) => {
    const owner = ownerOf(event)
    if (owner) owner.handlePageDialog(event, payload)
    else event.returnValue = null
  })
  ipcMain.on(PAGE_CARD_CHANNELS.PRINT, (event, payload) => {
    const owner = ownerOf(event)
    if (owner) owner.handlePagePrint(event, payload)
    else event.returnValue = false
  })
  ipcMain.on(PAGE_CARD_CHANNELS.FILE_CHOOSER, (event, payload) => {
    const owner = ownerOf(event)
    if (owner) owner.handleFileChooser(event, payload)
    else event.returnValue = false
  })
  ipcMain.on(PAGE_CARD_CHANNELS.FIELD_PICKER, (event, payload) => {
    const owner = ownerOf(event)
    if (owner) owner.handleFieldPicker(event, payload)
    else event.returnValue = false
  })
  // The site storage of a saved sign-in, for the page preload before the page runs (BRW-12)
  ipcMain.on('browser-page:restore-storage', (event, payload) => {
    const owner = ownerOf(event)
    if (owner) owner.handleRestoreStorage(event, payload)
    else event.returnValue = null
  })
}

/** For tests: forget that the IPC listeners were registered. */
export function resetPageCardIpcForTests(): void {
  ipcRegistered = false
  managers.clear()
}
