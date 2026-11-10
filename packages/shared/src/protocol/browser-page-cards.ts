/**
 * Page dialogs, file choosers and field pickers as cards in the Browser panel (BRW-11).
 *
 * A page's own dialogs (alert, confirm, prompt, "Leave this page?", print), its file fields and its
 * native pickers (select, date, week, month, time, date and time, colour) are windows no picture
 * of the page shows, and the agent cannot see them either. The browser page's preload catches
 * them, and the Browser panel shows them as cards above the page instead:
 *
 * - A dialog holds the page until it is answered, as the browser's own would. Whoever drives the
 *   session answers it: the agent with `browser_handle_dialog`, or the user (their own browsing,
 *   after Take over, or once the agent let go of the page).
 * - A file chooser offers From workspace… (a list of the project's files), Browse… (the system's
 *   file dialog) and Cancel; the agent answers it with `upload <path…>` (or `upload --cancel`).
 * - A field picker offers the field's choices (a searchable list, a calendar, time columns,
 *   colours); the agent answers it with `pick <value>` (or `pick --cancel`).
 *
 * One card is open per browser at a time. The renderer reads it from `BrowserInstanceInfo.pageCard`
 * and answers with `browserPane.answerPageCard`; the agent's side reads and answers it through
 * `BrowserPaneFns.pageCards`.
 */

/** The page's JavaScript dialogs, and the question a page's `beforeunload` handler asks. */
export type BrowserPageDialogKind = 'alert' | 'confirm' | 'prompt' | 'beforeunload'

/** Native pickers the panel shows as cards. */
export type BrowserFieldPickerKind = 'select' | 'date' | 'week' | 'month' | 'time' | 'datetime-local' | 'color'

export const BROWSER_FIELD_PICKER_KINDS: readonly BrowserFieldPickerKind[] = ['select', 'date', 'week', 'month', 'time', 'datetime-local', 'color']

/** Longest prompt answer, message and label the card carries; a page can pass any length. */
export const BROWSER_PAGE_PROMPT_CHARS = 2_000
export const BROWSER_PAGE_MESSAGE_CHARS = 2_000
export const BROWSER_PAGE_LABEL_CHARS = 200
/** Most options a select card lists (the rest are counted). */
export const BROWSER_FIELD_PICKER_MAX_OPTIONS = 500
/** Most workspace files the From workspace list shows for one search. */
export const BROWSER_FILE_CHOOSER_MAX_FILES = 200

interface BrowserPageCardBase {
  /** Unique per card, so an answer never reaches a later one. */
  id: string
  /** The page's origin ("http://localhost:4200"); its host names the site on the card. */
  origin?: string
  since: number
}

export interface BrowserPageDialogCard extends BrowserPageCardBase {
  type: 'dialog'
  kind: BrowserPageDialogKind
  /** The page's own words (drawn as text, never as markup). Empty for beforeunload. */
  message: string
  /** A prompt's default answer. */
  defaultValue?: string
}

export interface BrowserPagePrintCard extends BrowserPageCardBase {
  type: 'print'
  /** The page's title, the name its PDF gets. */
  title?: string
}

export interface BrowserFileChooserCard extends BrowserPageCardBase {
  type: 'file'
  /** The field's label (its <label>, aria-label, name or placeholder), when it has one. */
  label?: string
  /** The kinds the field takes (its `accept`): ".pdf", "image/*"… */
  accept: string[]
  multiple: boolean
  /** A folder field (`webkitdirectory`): every file in the chosen folder is set. */
  directory: boolean
  /** The names of the files it holds now. */
  current: string[]
}

export interface BrowserFieldPickerOption {
  value: string
  label: string
  disabled?: boolean
  selected?: boolean
  /** The <optgroup> it is in. */
  group?: string
}

export interface BrowserFieldPickerCard extends BrowserPageCardBase {
  type: 'field'
  kind: BrowserFieldPickerKind
  label?: string
  /** The field's value now, in HTML's format ("2026-11-10", "2026-W46", "13:05", "#1e90ff"). */
  value: string
  min?: string
  max?: string
  step?: string
  /** A select's options (at most BROWSER_FIELD_PICKER_MAX_OPTIONS). */
  options?: BrowserFieldPickerOption[]
  /** How many options the select has, when more than are listed. */
  optionCount?: number
  /** A multiple select: the answer is every value to select. */
  multiple?: boolean
  /** The field may be left empty (Clear). */
  clearable?: boolean
}

export type BrowserPageCard = BrowserPageDialogCard | BrowserPagePrintCard | BrowserFileChooserCard | BrowserFieldPickerCard

/** The user's answer from the Browser panel. */
export type BrowserPageCardAnswer =
  | { type: 'dialog'; id: string; accept: boolean; promptText?: string }
  | { type: 'print'; id: string; action: 'save-pdf' | 'close' }
  | { type: 'file'; id: string; action: 'cancel' }
  /** Browse…: the system's file dialog, starting in `defaultPath` (the project folder). */
  | { type: 'file'; id: string; action: 'browse'; defaultPath?: string }
  /** From workspace…: the files the user picked from the list. */
  | { type: 'file'; id: string; action: 'files'; paths: string[] }
  /** A value to set (a list of values for a multiple select), or null to close without one. */
  | { type: 'field'; id: string; value: string | string[] | null }

/** What the agent's side asks of a browser's open card. */
export type BrowserPageCardAction =
  | { op: 'status' }
  | { op: 'dialog'; accept: boolean; promptText?: string }
  /** Files for the open file chooser; none cancels it. */
  | { op: 'upload'; paths: string[] }
  /** A value for the open field picker; null closes it. */
  | { op: 'pick'; value: string | string[] | null }

export interface BrowserPageCardStatus {
  /** The browser exists. */
  exists: boolean
  card: BrowserPageCard | null
  /** What an answer did ("Accepted the confirm dialog", "Saved the page as a PDF: …"). */
  result?: string
}

/** Cards that hold the page: its scripts wait until they are answered. */
export function isBlockingPageCard(card: BrowserPageCard | null | undefined): card is BrowserPageDialogCard {
  return card?.type === 'dialog'
}

/** "localhost:4200" for "http://localhost:4200": the site a card names. */
export function browserPageCardSite(origin: string | undefined): string | undefined {
  if (!origin) return undefined
  try {
    return new URL(origin).host || undefined
  } catch {
    return undefined
  }
}

/** Collapse whitespace and cut long page text, so a card and a tool result stay readable. */
export function clipPageText(text: unknown, max: number): string {
  const value = typeof text === 'string' ? text : text == null ? '' : String(text)
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

function quote(text: string, max = 300): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return `"${flat.length > max ? `${flat.slice(0, max - 1)}…` : flat}"`
}

const PICKER_NAMES: Record<BrowserFieldPickerKind, string> = {
  select: 'list',
  date: 'date picker',
  week: 'week picker',
  month: 'month picker',
  time: 'time picker',
  'datetime-local': 'date and time picker',
  color: 'colour picker',
}

const PICKER_EXAMPLES: Record<Exclude<BrowserFieldPickerKind, 'select'>, string> = {
  date: '2026-11-10',
  week: '2026-W46',
  month: '2026-11',
  time: '13:05',
  'datetime-local': '2026-11-10T13:05',
  color: '#1e90ff',
}

/** The line that tells the agent a card is open, and how to answer it. */
export function describePageCardForAgent(card: BrowserPageCard): string {
  const site = browserPageCardSite(card.origin)
  const from = site ? ` from ${site}` : ''
  switch (card.type) {
    case 'dialog':
      if (card.kind === 'beforeunload') {
        return `The page asks "Leave this page?" (it may have unsaved changes)${from}. Answer it with browser_handle_dialog: accept true leaves, false stays.`
      }
      if (card.kind === 'alert') {
        return `The page shows an alert${from}: ${quote(card.message)}. The page waits until it is closed: call browser_handle_dialog with accept true.`
      }
      if (card.kind === 'prompt') {
        return `The page asks a question${from}: ${quote(card.message)}${card.defaultValue ? ` (default answer ${quote(card.defaultValue, 80)})` : ''}. The page waits for an answer: call browser_handle_dialog with accept true and promptText, or accept false to cancel.`
      }
      return `The page asks for confirmation${from}: ${quote(card.message)}. The page waits for an answer: call browser_handle_dialog with accept true (OK) or false (Cancel).`
    case 'print':
      return `The page asked to print${from}. Nothing was printed. browser_handle_dialog with accept true saves the page as a PDF; false closes the request.`
    case 'file': {
      const what = card.directory ? 'a folder' : card.multiple ? 'files' : 'a file'
      const field = card.label ? ` for ${quote(card.label, 80)}` : ''
      const accepts = card.accept.length > 0 ? ` It takes: ${card.accept.join(', ')}.` : ''
      return `The page asks for ${what}${field}${from}.${accepts} Answer with \`upload <absolute path>${card.multiple || card.directory ? ' [more paths…]' : ''}\` (files inside the project), or \`upload --cancel\`.`
    }
    case 'field': {
      const field = card.label ? ` for ${quote(card.label, 80)}` : ''
      const current = card.value ? ` (now ${quote(card.value, 80)})` : ''
      if (card.kind === 'select') {
        const options = (card.options ?? []).filter(o => !o.disabled)
        const listed = options.slice(0, 15).map(o => (o.label && o.label !== o.value ? `${quote(o.value, 60)} (${clipPageText(o.label, 60)})` : quote(o.value, 60))).join(', ')
        const more = (card.optionCount ?? options.length) > 15 ? `, … ${(card.optionCount ?? options.length) - 15} more` : ''
        return `A ${card.multiple ? 'multiple-choice ' : ''}list is open${field}${current}. Options: ${listed || 'none'}${more}. Answer with \`pick <value or label>\`${card.multiple ? ' (one value per argument)' : ''}, or \`pick --cancel\`.`
      }
      const limits = [card.min ? `from ${card.min}` : '', card.max ? `until ${card.max}` : ''].filter(Boolean).join(' ')
      return `A ${PICKER_NAMES[card.kind]} is open${field}${current}${limits ? `, ${limits}` : ''}. Answer with \`pick ${PICKER_EXAMPLES[card.kind]}\` (that format)${card.clearable ? ', `pick --clear`' : ''} or \`pick --cancel\`.`
    }
  }
}

/** The answer to a call that cannot run while a dialog holds the page. */
export function blockedByDialogNote(card: BrowserPageDialogCard): string {
  return `Nothing was done: the page is waiting for an answer to its ${card.kind === 'beforeunload' ? '"Leave this page?" question' : `${card.kind} dialog`}, and runs no script until then.\n${describePageCardForAgent(card)}`
}

/**
 * The value a field picker sets for the agent's `pick` arguments: the matching option's value for
 * a select (by value, then by label, ignoring case), the value in HTML's format for the others.
 * Throws with what the field takes.
 */
export function resolvePickValue(card: BrowserFieldPickerCard, args: string[]): string | string[] {
  if (card.kind === 'select') {
    const options = card.options ?? []
    const find = (wanted: string) => {
      const exact = options.find(o => o.value === wanted)
        ?? options.find(o => o.label === wanted)
        ?? options.find(o => o.value.toLowerCase() === wanted.toLowerCase() || o.label.trim().toLowerCase() === wanted.trim().toLowerCase())
      if (!exact) throw new Error(`The list has no option ${quote(wanted, 80)}. Options: ${options.slice(0, 20).map(o => quote(o.value, 40)).join(', ')}`)
      if (exact.disabled) throw new Error(`The option ${quote(wanted, 80)} is disabled.`)
      return exact.value
    }
    if (card.multiple) return args.map(find)
    return find(args.join(' '))
  }
  const raw = args.join(' ').trim()
  const value = card.kind === 'color' ? normalizeHexColor(raw) : raw
  if (!value || !isPickerValue(card.kind, value)) {
    throw new Error(`"${raw}" is not a ${PICKER_NAMES[card.kind]} value: use the format ${PICKER_EXAMPLES[card.kind]}.`)
  }
  return value
}

function normalizeHexColor(value: string): string | undefined {
  const text = value.trim().toLowerCase()
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text)
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`
  const long = /^#?([0-9a-f]{6})$/.exec(text)
  return long ? `#${long[1]}` : undefined
}

/** Whether a value has the format HTML gives the field kind. */
export function isPickerValue(kind: Exclude<BrowserFieldPickerKind, 'select'>, value: string): boolean {
  switch (kind) {
    case 'date': return /^\d{4,6}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)
    case 'week': return /^\d{4,6}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(value)
    case 'month': return /^\d{4,6}-(0[1-9]|1[0-2])$/.test(value)
    case 'time': return /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?$/.test(value)
    case 'datetime-local': return /^\d{4,6}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?$/.test(value)
    case 'color': return /^#[0-9a-f]{6}$/.test(value)
  }
}

/** Whether a file name matches a field's `accept` list (".pdf", "image/*", "application/json"). */
export function fileMatchesAccept(fileName: string, accept: string[], mimeType?: string): boolean {
  if (accept.length === 0) return true
  const lower = fileName.toLowerCase()
  const type = (mimeType ?? guessMimeType(lower)).toLowerCase()
  return accept.some((raw) => {
    const item = raw.trim().toLowerCase()
    if (!item) return false
    if (item.startsWith('.')) return lower.endsWith(item)
    if (item.endsWith('/*')) return type.startsWith(item.slice(0, -1))
    return type === item
  })
}

const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon',
  pdf: 'application/pdf', json: 'application/json', zip: 'application/zip', xml: 'application/xml',
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

function guessMimeType(fileName: string): string {
  const ext = fileName.split('.').pop() ?? ''
  return MIME_BY_EXTENSION[ext] ?? 'application/octet-stream'
}

/** The system file dialog's filters for a field's `accept` list (extensions only; none = any file). */
export function fileDialogFilters(accept: string[]): Array<{ name: string; extensions: string[] }> {
  const extensions = new Set<string>()
  for (const raw of accept) {
    const item = raw.trim().toLowerCase()
    if (item.startsWith('.')) extensions.add(item.slice(1))
    else if (item.endsWith('/*')) {
      const prefix = item.slice(0, -1)
      for (const [ext, mime] of Object.entries(MIME_BY_EXTENSION)) if (mime.startsWith(prefix)) extensions.add(ext)
    } else {
      for (const [ext, mime] of Object.entries(MIME_BY_EXTENSION)) if (mime === item) extensions.add(ext)
    }
  }
  if (extensions.size === 0) return []
  return [{ name: accept.join(', '), extensions: [...extensions] }, { name: 'All files', extensions: ['*'] }]
}
