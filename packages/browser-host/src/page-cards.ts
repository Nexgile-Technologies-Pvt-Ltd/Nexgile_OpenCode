/**
 * Page dialogs, file choosers, print requests and field pickers as Browser panel cards in the cloud
 * (RUN-14 step 6): the desktop's BRW-11 (apps/electron `browser-pane-manager/page-cards.ts`) on
 * headless Chromium.
 *
 * - Playwright's `dialog` event (alert, confirm, prompt, beforeunload) becomes a dialog card. The
 *   page waits until it is answered, as it waits for the browser's own dialog. The listener is set
 *   before the page's first navigation, so no dialog is dismissed unseen.
 * - Playwright's `filechooser` event becomes a file card. Its files come from the session folder or
 *   the workspace (`chooserFiles`); files from the person's computer reach the workspace first
 *   (WEB-09), so Browse… has no system dialog to open here. A folder field is refused.
 * - `window.print()` and the native pickers report through `PAGE_CARDS_SCRIPT` (server-core
 *   `browser/page-picker.ts`), since Playwright has no event for them. Save as PDF writes
 *   `page.pdf()` into `<session folder>/downloads`.
 *
 * One card is open per browser at a time. The panel reads it from `BrowserInstanceInfo.pageCard` and
 * answers with `browser-pane:answer-page-card`; the agent reads and answers it with `pageCardsAsync`
 * (`browser_handle_dialog`, `upload <path…>`, `pick <value>`), with the desktop's results.
 */

import {
  BROWSER_FIELD_PICKER_KINDS,
  BROWSER_FIELD_PICKER_MAX_OPTIONS,
  BROWSER_PAGE_LABEL_CHARS,
  BROWSER_PAGE_MESSAGE_CHARS,
  BROWSER_PAGE_PROMPT_CHARS,
  clipPageText,
  isPickerValue,
  type BrowserFieldPickerCard,
  type BrowserFieldPickerKind,
  type BrowserFieldPickerOption,
  type BrowserPageCard,
  type BrowserPageCardAction,
  type BrowserPageCardAnswer,
  type BrowserPageCardStatus,
  type BrowserPageDialogKind,
  type BrowserStepArtifact,
} from '@nexgile/shared/protocol'
import { pageCardsClosedScript, pageCardsSetFieldScript } from '@nexgile/server-core/browser/page-picker'
import type { BrowserHostLog } from './log'

/** What the cards need of a Playwright dialog. */
export interface PageDialogLike {
  type(): string
  message(): string
  defaultValue(): string
  accept(promptText?: string): Promise<void>
  dismiss(): Promise<void>
}

/** What the cards need of a Playwright file chooser. */
export interface FileChooserLike {
  isMultiple(): boolean
  setFiles(files: string[]): Promise<void>
  // The page's element: typed loosely, since this package has no DOM types
  element(): { evaluate<R>(fn: (el: any) => R): Promise<R>; dispatchEvent(type: string): Promise<void> }
}

/** A browser record, as far as its cards go. */
export interface PageCardBrowser {
  id: string
  url: string
  title: string
}

export interface PageCardsHost<B extends PageCardBrowser> {
  log: BrowserHostLog
  now(): number
  /** The browser's state changed (its card is part of it): push it. */
  changed(browser: B): void
  /** A note on the step rail, with the file it made. */
  noteStep(browser: B, label: string, artifact?: BrowserStepArtifact): void
  /** Saves the page as a PDF, laid out as it would print, in the session's downloads: its path. */
  savePdf(browser: B): Promise<string>
  /** The files a file chooser may be given, checked (session folder or workspace); throws "Access denied: …". */
  chooserFiles(browser: B, paths: string[]): Promise<string[]>
  /** Runs a script in the page's main frame. */
  evaluate(browser: B, script: string): Promise<unknown>
}

interface CardState {
  card: BrowserPageCard | null
  /** The page's waiting dialog. */
  dialog: PageDialogLike | null
  /** The page's waiting file chooser. */
  chooser: FileChooserLike | null
  /** What the last answer did, for the agent's next result. */
  result: string | null
}

/** What Browse… answers in the cloud: the runner has no file dialog to show. */
export const BROWSE_NOT_IN_CLOUD = 'The cloud browser has no file dialog: add the file to the workspace first, then choose it with From workspace….'
/** A folder field: the cloud browser gives a page files only. */
export const FOLDER_FIELD_NOT_IN_CLOUD = 'This field takes a folder, and the cloud browser gives a page single files only. Cancel it (upload --cancel), or set files on the field with upload @ref <path>.'

const DIALOG_KINDS: BrowserPageDialogKind[] = ['alert', 'confirm', 'prompt', 'beforeunload']

function readString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string' || value === '') return undefined
  return clipPageText(value, max)
}

/** The page's origin, for http(s) pages only. */
export function readOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : undefined
  } catch {
    return undefined
  }
}

function describeDialogAnswer(kind: BrowserPageDialogKind, accept: boolean, text?: string): string {
  if (kind === 'alert') return 'Closed the alert.'
  if (kind === 'prompt') return accept ? `Answered the prompt${text ? ` with "${clipPageText(text, 80)}"` : ' with an empty answer'}.` : 'Cancelled the prompt.'
  return accept ? 'Accepted the confirm dialog (OK).' : 'Dismissed the confirm dialog (Cancel).'
}

/** "Member A closed the alert." from "Closed the alert.". */
function byMember(who: string, sentence: string): string {
  return `${who} ${sentence.replace(/^./, c => c.toLowerCase())}`
}

/** The value a field card may set: an option of the list, or a value in the field's format (empty clears). */
export function checkFieldValue(card: BrowserFieldPickerCard, value: string | string[]): string | string[] {
  if (card.kind === 'select') {
    const values = (Array.isArray(value) ? value : [value]).filter(v => typeof v === 'string')
    const known = new Set((card.options ?? []).filter(o => !o.disabled).map(o => o.value))
    const kept = values.filter(v => known.has(v))
    if (kept.length === 0) throw new Error('The list has no such option.')
    return card.multiple ? kept : kept[0]!
  }
  const text = Array.isArray(value) ? (value[0] ?? '') : value
  if (typeof text !== 'string') throw new Error('A field takes a value as text.')
  if (text === '' && card.clearable) return ''
  if (!isPickerValue(card.kind, text)) throw new Error(`"${text}" is not a ${card.kind} value.`)
  return text
}

/** A file card's field, read from the page (runs there): its label, kinds, whether it takes several, the files it holds. */
function describeFileField(input: any): { label?: string; accept: string[]; multiple: boolean; directory: boolean; current: string[] } {
  const clip = (text: string | null | undefined) => {
    const value = (text ?? '').replace(/\s+/g, ' ').trim()
    return value ? value.slice(0, 200) : undefined
  }
  const fromLabel: string | null = input.labels && input.labels.length > 0 ? input.labels[0].textContent : null
  return {
    label: clip(fromLabel) ?? clip(input.getAttribute('aria-label')) ?? clip(input.getAttribute('title')) ?? clip(input.getAttribute('name')),
    accept: String(input.accept || '').split(',').map(s => s.trim()).filter(Boolean),
    multiple: !!input.multiple,
    directory: input.hasAttribute('webkitdirectory'),
    current: Array.from(input.files ?? [], (f: any) => String(f.name)),
  }
}

export class PageCards<B extends PageCardBrowser> {
  private readonly states = new WeakMap<B, CardState>()
  private seq = 0

  constructor(private readonly host: PageCardsHost<B>) {}

  private state(browser: B): CardState {
    let state = this.states.get(browser)
    if (!state) {
      state = { card: null, dialog: null, chooser: null, result: null }
      this.states.set(browser, state)
    }
    return state
  }

  private nextId(prefix: string): string {
    return `${prefix}-${this.host.now().toString(36)}-${++this.seq}`
  }

  /** A page dialog (alert, confirm, prompt, leave page) is open and waits for its answer: it holds the page's input. */
  hasOpenDialog(browser: B): boolean {
    return this.states.get(browser)?.dialog != null
  }

  /** The browser's open card, as the panel shows it. */
  cardOf(browser: B): BrowserPageCard | null {
    const card = this.states.get(browser)?.card
    return card ? structuredClone(card) : null
  }

  private setCard(browser: B, card: BrowserPageCard, waiting: { dialog?: PageDialogLike; chooser?: FileChooserLike } = {}): void {
    const state = this.state(browser)
    // A new card replaces one still open: a picker the person left open, or a dialog that went
    if (state.card) this.closeCard(browser, { cancelled: true, quiet: true })
    state.card = card
    state.dialog = waiting.dialog ?? null
    state.chooser = waiting.chooser ?? null
    state.result = null
    this.host.log.info(`[browser-host] page card id=${browser.id} type=${card.type}${'kind' in card ? ` kind=${card.kind}` : ''}`)
    this.host.changed(browser)
  }

  /** Close the open card; a dialog still waiting gets `answer` (Cancel by default). */
  private closeCard(browser: B, options: { cancelled?: boolean; answer?: { accept: boolean; text?: string }; result?: string; quiet?: boolean } = {}): void {
    const state = this.state(browser)
    const card = state.card
    if (!card) return
    const dialog = state.dialog
    const chooser = state.chooser
    state.card = null
    state.dialog = null
    state.chooser = null
    if (options.result) state.result = options.result
    if (dialog) {
      const answer = options.answer ?? { accept: false }
      const done = answer.accept ? dialog.accept(answer.text) : dialog.dismiss()
      void done.catch(() => { /* the page went away with it */ })
    }
    // A cancelled file chooser tells the page, as Chrome does
    if (card.type === 'file' && options.cancelled && chooser) void chooser.element().dispatchEvent('cancel').catch(() => {})
    if (card.type === 'field') void this.host.evaluate(browser, pageCardsClosedScript(card.id)).catch(() => {})
    if (!options.quiet) this.host.changed(browser)
  }

  // -- What the page asks ----------------------------------------------------

  /** Playwright's `dialog`: the page waits until the card is answered. */
  onDialog(browser: B, dialog: PageDialogLike): void {
    const kind = DIALOG_KINDS.find(k => k === dialog.type())
    if (!kind) {
      void dialog.dismiss().catch(() => {})
      return
    }
    this.setCard(browser, {
      type: 'dialog',
      id: this.nextId(kind === 'beforeunload' ? 'leave' : 'dialog'),
      kind,
      message: kind === 'beforeunload' ? '' : clipPageText(dialog.message(), BROWSER_PAGE_MESSAGE_CHARS),
      ...(kind === 'prompt' ? { defaultValue: clipPageText(dialog.defaultValue(), BROWSER_PAGE_PROMPT_CHARS) } : {}),
      origin: readOrigin(browser.url),
      since: this.host.now(),
    }, { dialog })
  }

  /** Playwright's `filechooser`: a card offering the workspace's files instead of the system dialog. */
  async onFileChooser(browser: B, chooser: FileChooserLike): Promise<void> {
    let field: ReturnType<typeof describeFileField>
    try {
      field = await chooser.element().evaluate(describeFileField)
    } catch {
      field = { accept: [], multiple: chooser.isMultiple(), directory: false, current: [] }
    }
    const strings = (values: unknown, max: number) => Array.isArray(values) ? values.filter((s): s is string => typeof s === 'string').slice(0, 50).map(s => clipPageText(s, max)) : []
    this.setCard(browser, {
      type: 'file',
      id: this.nextId('file'),
      origin: readOrigin(browser.url),
      label: readString(field.label, BROWSER_PAGE_LABEL_CHARS),
      accept: strings(field.accept, 100),
      multiple: field.multiple === true || chooser.isMultiple(),
      directory: field.directory === true,
      current: strings(field.current, 200),
      since: this.host.now(),
    }, { chooser })
  }

  /** `window.print()` (through `PAGE_CARDS_SCRIPT`): a card offering the page as a PDF. */
  onPrint(browser: B, payload: unknown): void {
    const req = (payload ?? {}) as Record<string, unknown>
    this.setCard(browser, { type: 'print', id: this.nextId('print'), origin: readOrigin(req.origin) ?? readOrigin(browser.url), title: readString(req.title, BROWSER_PAGE_LABEL_CHARS), since: this.host.now() })
  }

  /** A native picker would open (through `PAGE_CARDS_SCRIPT`): a field card instead. `left`: the person went on elsewhere. */
  onFieldPicker(browser: B, payload: unknown): void {
    const req = (payload ?? {}) as Record<string, unknown>
    if (req.left === true) {
      const card = this.states.get(browser)?.card
      if (card?.type === 'field' && card.id === req.id) this.closeCard(browser, { cancelled: true })
      return
    }
    const kind = BROWSER_FIELD_PICKER_KINDS.find(k => k === req.kind) as BrowserFieldPickerKind | undefined
    if (!kind || typeof req.id !== 'string' || req.id.length > 64) return
    const options: BrowserFieldPickerOption[] | undefined = kind === 'select' && Array.isArray(req.options)
      ? (req.options as Array<Record<string, unknown>>).slice(0, BROWSER_FIELD_PICKER_MAX_OPTIONS).map(o => ({
          value: typeof o?.value === 'string' ? o.value : String(o?.value ?? ''),
          label: readString(o?.label, 300) ?? '',
          ...(o?.disabled === true ? { disabled: true } : {}),
          ...(o?.selected === true ? { selected: true } : {}),
          ...(typeof o?.group === 'string' && o.group ? { group: clipPageText(o.group, BROWSER_PAGE_LABEL_CHARS) } : {}),
        }))
      : undefined
    this.setCard(browser, {
      type: 'field',
      id: req.id,
      kind,
      origin: readOrigin(req.origin) ?? readOrigin(browser.url),
      label: readString(req.label, BROWSER_PAGE_LABEL_CHARS),
      value: typeof req.value === 'string' ? clipPageText(req.value, 300) : '',
      min: readString(req.min, 40),
      max: readString(req.max, 40),
      step: readString(req.step, 40),
      since: this.host.now(),
      ...(options ? { options } : {}),
      ...(kind === 'select' && typeof req.optionCount === 'number' && req.optionCount > (options?.length ?? 0) ? { optionCount: req.optionCount } : {}),
      ...(req.multiple === true ? { multiple: true } : {}),
      ...(req.clearable === true ? { clearable: true } : {}),
    })
  }

  /** The page navigated or went away: a card for the old page goes; a dialog holds the page until it is destroyed. */
  drop(browser: B, reason: 'navigated' | 'destroyed'): void {
    const card = this.states.get(browser)?.card
    if (!card) return
    if (card.type === 'dialog' && reason !== 'destroyed') return
    this.closeCard(browser, { cancelled: true, quiet: reason === 'destroyed' })
  }

  // -- Answers ---------------------------------------------------------------

  private async savePrint(browser: B, by: string): Promise<string> {
    const saved = await this.host.savePdf(browser)
    this.host.noteStep(browser, `${by} saved the page as a PDF`, { kind: 'pdf', path: saved })
    return saved
  }

  /** Set files on the card's field and close the card. */
  private async setChooserFiles(browser: B, paths: string[], who?: string): Promise<string> {
    const state = this.state(browser)
    const card = state.card
    if (!card || card.type !== 'file' || !state.chooser) throw new Error('No file chooser is open.')
    if (paths.length === 0) {
      const result = who ? `${who} cancelled the file chooser.` : 'Cancelled the file chooser.'
      this.closeCard(browser, { cancelled: true, result })
      return result
    }
    if (card.directory) throw new Error(FOLDER_FIELD_NOT_IN_CLOUD)
    if (!card.multiple && paths.length > 1) throw new Error('This field takes one file: give one path.')
    const checked = await this.host.chooserFiles(browser, paths)
    // The card may have closed while the files were checked
    if (state.card !== card || !state.chooser) throw new Error('No file chooser is open.')
    await state.chooser.setFiles(checked)
    const names = checked.map(p => p.split(/[\\/]/).pop() ?? p)
    const what = names.length === 1 ? names[0] : `${names.length} files (${names.slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''})`
    const result = `${who ? `${who} set` : 'Set'} ${what} on the page's file field.`
    this.closeCard(browser, { result })
    return result
  }

  /** The panel's answer (`browser-pane:answer-page-card`); `who` names the member. An answer to a card that was answered or replaced goes nowhere. */
  async answer(browser: B, answer: BrowserPageCardAnswer, who = 'The user'): Promise<{ ok: boolean; result?: string }> {
    const state = this.state(browser)
    const card = state.card
    if (!card || card.id !== answer.id || card.type !== answer.type) return { ok: false }

    if (answer.type === 'dialog' && card.type === 'dialog') {
      if (card.kind === 'beforeunload') {
        const result = answer.accept ? `${who} left the page.` : `${who} stayed on the page.`
        this.closeCard(browser, { answer: { accept: answer.accept }, result })
        return { ok: true, result }
      }
      const text = typeof answer.promptText === 'string' ? clipPageText(answer.promptText, BROWSER_PAGE_PROMPT_CHARS) : undefined
      const result = byMember(who, describeDialogAnswer(card.kind, answer.accept, text))
      this.closeCard(browser, { answer: { accept: answer.accept, ...(card.kind === 'prompt' ? { text: text ?? '' } : {}) }, result })
      return { ok: true, result }
    }

    if (answer.type === 'print') {
      if (answer.action === 'close') {
        this.closeCard(browser, { result: `${who} closed the print request.` })
        return { ok: true }
      }
      if (answer.action !== 'save-pdf') return { ok: false }
      const saved = await this.savePrint(browser, who)
      if (state.card === card) this.closeCard(browser, { result: `${who} saved the page as a PDF: ${saved}` })
      return { ok: true, result: saved }
    }

    if (answer.type === 'file') {
      if (answer.action === 'cancel') {
        this.closeCard(browser, { cancelled: true, result: `${who} cancelled the file chooser.` })
        return { ok: true }
      }
      if (answer.action === 'browse') return { ok: false, result: BROWSE_NOT_IN_CLOUD }
      if (answer.action === 'files' && Array.isArray(answer.paths)) {
        const result = await this.setChooserFiles(browser, answer.paths.filter(p => typeof p === 'string'), who)
        return { ok: true, result }
      }
      return { ok: false }
    }

    if (answer.type === 'field' && card.type === 'field') {
      if (answer.value === null) {
        this.closeCard(browser, { cancelled: true })
        return { ok: true }
      }
      const value = checkFieldValue(card, answer.value)
      await this.host.evaluate(browser, pageCardsSetFieldScript(card.id, value))
      const result = `${who} set ${card.label ? `"${card.label}"` : 'the field'} to ${Array.isArray(value) ? value.join(', ') : value || '(empty)'}.`
      this.closeCard(browser, { result })
      return { ok: true }
    }
    return { ok: false }
  }

  /** The agent's side of a session's open card: read it, or answer it (the desktop's results). */
  async forAgent(browser: B | undefined, action: BrowserPageCardAction): Promise<BrowserPageCardStatus> {
    if (!browser) return { exists: false, card: null }
    const state = this.state(browser)
    const card = state.card
    if (action.op === 'status') return { exists: true, card: card ? structuredClone(card) : null }

    if (action.op === 'dialog') {
      if (!card || (card.type !== 'dialog' && card.type !== 'print')) {
        throw new Error(state.result
          ? `No dialog is open on this page; nothing was answered now. The last one: ${state.result}`
          : 'No dialog is open on this page. A dialog shows in your browser results ("The page asks for confirmation…") when a page opens one.')
      }
      if (card.type === 'print') {
        if (!action.accept) {
          this.closeCard(browser, { result: 'Closed the print request.' })
          return { exists: true, card: null, result: 'Closed the print request without saving.' }
        }
        const saved = await this.savePrint(browser, 'The agent')
        if (state.card === card) this.closeCard(browser, { result: `Saved the page as a PDF: ${saved}` })
        return { exists: true, card: null, result: `Saved the page as a PDF, laid out as it would print: ${saved}` }
      }
      if (card.kind === 'beforeunload') {
        const result = action.accept ? 'Left the page.' : 'Stayed on the page.'
        this.closeCard(browser, { answer: { accept: action.accept }, result })
        return { exists: true, card: null, result }
      }
      // A prompt answered without text gets the default answer the page offered, as OK in the browser does
      const text = typeof action.promptText === 'string'
        ? clipPageText(action.promptText, BROWSER_PAGE_PROMPT_CHARS)
        : card.kind === 'prompt' ? card.defaultValue : undefined
      const result = describeDialogAnswer(card.kind, action.accept, text)
      this.closeCard(browser, { answer: { accept: action.accept, ...(card.kind === 'prompt' ? { text: text ?? '' } : {}) }, result })
      return { exists: true, card: null, result }
    }

    if (action.op === 'upload') {
      if (!card || card.type !== 'file') throw new Error('No file chooser is open. Use `upload <ref> <path>` to set files on a file field directly.')
      const result = await this.setChooserFiles(browser, Array.isArray(action.paths) ? action.paths.filter(p => typeof p === 'string') : [])
      return { exists: true, card: null, result }
    }

    if (!card || card.type !== 'field') throw new Error('No field picker is open. Click a select, date, time or colour field first, or use `select`/`fill`.')
    if (action.value === null) {
      this.closeCard(browser, { cancelled: true, result: 'Closed the picker without a value.' })
      return { exists: true, card: null, result: 'Closed the picker without a value.' }
    }
    const value = checkFieldValue(card, action.value)
    await this.host.evaluate(browser, pageCardsSetFieldScript(card.id, value))
    const result = `Set ${card.label ? `"${card.label}"` : 'the field'} to ${Array.isArray(value) ? value.join(', ') : value || '(empty)'}.`
    this.closeCard(browser, { result })
    return { exists: true, card: null, result }
  }
}
