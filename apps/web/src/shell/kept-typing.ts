/**
 * What somebody typed and did not send, when their sign-in ends by itself (QAL). The tab goes to the sign-in page, and a form on the page
 * that they left is gone with its words. They are kept in this tab for the same person: `KeptTyping` gives them back after the sign-in,
 * on the page where they were typed.
 *
 * - Only fields that the person typed in count, and only while the words stand in them: a form that was sent is empty or gone.
 * - A field that keeps its words itself says so with `data-keeps-itself` (the agent's box; `page`: a comment or the box of a new change,
 *   whose words are lost when the page itself is gone), and one whose words are stored already with `data-is-stored`.
 * - Only on the pages where people write to each other (`PAGES`), so not in the settings, where keys are entered, and never a password, a
 *   code or a search (`isForKeeping`). Studio keeps its words itself (`studio/unsent.ts`).
 * - Short words alone (a name to confirm, a number) are typed again sooner than read.
 * - The name of the entry holds the person. It goes when they have taken the words back, when they sign out
 *   (`security/clear-browser-data.ts`) and with the tab.
 */
import { COMMENT_DRAFT_PREFIX, KEPT_CHAT_KEY, KEPT_TYPING_PREFIX } from '../security/clear-browser-data'

export interface KeptField {
  /** The name of the dialog that the field was in; empty on the page itself. */
  dialog: string
  /** What the field is called there; empty when it has no name. */
  label: string
  text: string
}
export interface KeptTyping {
  /** The page: its path and query. */
  page: string
  fields: KeptField[]
}

type Field = HTMLInputElement | HTMLTextAreaElement
type StorageLike = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

/** One text of this length is worth keeping; the shorter ones beside it are then kept with it. */
export const KEPT_FROM_CHARS = 20
/** More fields than this were not typed by a person in one go. */
const FIELDS_MAX = 30
/** The projects, the first page of an organisation, and what is shared with a guest or asked of somebody. */
const PAGES = /^\/(?:shared|answer)\/|^\/o\/[^/]+\/(?:specs|home)(?:[/?]|$)/

const storage = (): StorageLike | null => {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}
const nameOf = (userId: string) => `${KEPT_TYPING_PREFIX}${userId}`
const draftsOf = (userId: string) => `${KEPT_TYPING_PREFIX}${userId}.comments`

const isField = (one: unknown): one is Field => one instanceof HTMLTextAreaElement || (one instanceof HTMLInputElement && (one.type === 'text' || one.type === 'url'))

/** Whether the words of this field may be kept, whoever typed them. `isGone`: see `typedNow`. */
export function isForKeeping(field: Field, isGone = false): boolean {
  if (field.matches('[role="combobox"], [role="searchbox"], [list], [data-is-stored]') || field.closest('[role="search"]')) return false
  if (field.matches(isGone ? '[data-keeps-itself=""]' : '[data-keeps-itself]')) return false
  return !/one-time-code|password|cc-/.test(field.autocomplete)
}

const wordsOf = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

const namedBy = (element: Element): string =>
  (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((id) => wordsOf(document.getElementById(id))).filter(Boolean).join(' ') || (element.getAttribute('aria-label') ?? '')
/** What a person calls the field: its label, else what stands in it while it is empty. */
const labelOf = (field: Field): string => (namedBy(field) || wordsOf(field.labels?.[0]) || field.placeholder).slice(0, 200)
const dialogOf = (field: Field): string => {
  const dialog = field.closest('dialog, [role="dialog"], [role="alertdialog"]')
  return dialog ? namedBy(dialog).slice(0, 200) : ''
}

const typed = new Set<Field>()

/** From now on it is known which fields somebody typed in. */
export function watchTyping(where: Document = document): () => void {
  const onInput = (event: Event) => {
    if (!isField(event.target)) return
    if (typed.size > FIELDS_MAX) for (const field of typed) if (!field.isConnected) typed.delete(field)
    typed.add(event.target)
  }
  where.addEventListener('input', onInput, true)
  return () => {
    where.removeEventListener('input', onInput, true)
    typed.clear()
  }
}

/**
 * What stands unsent on the page now, in the order of the page. `isGone`: the page itself is gone (`NotFoundPage`), so a field that keeps
 * its words for the next visit of the page counts too, because there is none.
 */
export function typedNow(isGone = false): KeptField[] {
  const fields = [...typed]
    .filter((field) => field.isConnected && !field.closest('[data-app-covered]') && isForKeeping(field, isGone) && field.value.trim() !== '')
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .slice(0, FIELDS_MAX)
    .map((field) => ({ dialog: dialogOf(field), label: labelOf(field), text: field.value }))
  return fields.some(({ text }) => text.trim().length >= KEPT_FROM_CHARS) ? fields : []
}

const isKept = (kept: unknown): kept is KeptTyping => {
  const { page, fields } = (kept ?? {}) as Partial<KeptTyping>
  return typeof page === 'string' && page.startsWith('/') && Array.isArray(fields) && fields.length > 0 && fields.every((one) => [one?.dialog, one?.label, one?.text].every((words) => typeof words === 'string'))
}

export function readKeptTyping(userId: string, store: StorageLike | null = storage()): KeptTyping | null {
  try {
    const kept: unknown = JSON.parse(store?.getItem(nameOf(userId)) ?? 'null')
    return isKept(kept) ? kept : null
  } catch {
    return null
  }
}

export function writeKeptTyping(userId: string, kept: KeptTyping | null, store: StorageLike | null = storage()): void {
  try {
    if (kept && kept.fields.length > 0) store?.setItem(nameOf(userId), JSON.stringify(kept))
    else store?.removeItem(nameOf(userId))
  } catch {
    // Storage refused or full: the words go with the page, as they did before
  }
}

/** Whether this tab keeps words for anybody, in the agent's box or in another. */
export function hasKeptTyping(store: StorageLike | null = storage()): boolean {
  try {
    for (let at = 0; at < (store?.length ?? 0); at++) {
      const key = store?.key(at)
      if (key === KEPT_CHAT_KEY || key?.startsWith(KEPT_TYPING_PREFIX)) return true
    }
  } catch {
    // Storage refused
  }
  return false
}

/** The sign-in has ended: keeps what stands on the page, and the comments that were begun, which know no person. */
export function keepTyping(userId: string, page: string, store: StorageLike | null = storage()): void {
  const fields = PAGES.test(page) ? typedNow() : []
  // What waits already since the time before is not lost to a sign-in that ends twice
  const before = readKeptTyping(userId, store)
  if (fields.length > 0) writeKeptTyping(userId, { page, fields: before?.page === page ? [...before.fields, ...fields] : fields }, store)
  if (!store) return
  try {
    const drafts: Record<string, string> = {}
    for (let at = 0; at < store.length; at++) {
      const key = store.key(at)
      if (key?.startsWith(COMMENT_DRAFT_PREFIX)) drafts[key] = store.getItem(key) ?? ''
    }
    if (Object.keys(drafts).length > 0) store.setItem(draftsOf(userId), JSON.stringify(drafts))
  } catch {
    // Storage refused or full
  }
}

/** The same person is back: their comments stand in their boxes again. */
export function returnComments(userId: string, store: StorageLike | null = storage()): void {
  try {
    const kept = store?.getItem(draftsOf(userId))
    if (!store || !kept) return
    store.removeItem(draftsOf(userId))
    for (const [key, text] of Object.entries(JSON.parse(kept) as Record<string, unknown>)) {
      if (key.startsWith(COMMENT_DRAFT_PREFIX) && typeof text === 'string' && store.getItem(key) === null) store.setItem(key, text)
    }
  } catch {
    // Storage refused, or not what this page wrote
  }
}

/** One field less that waits; null when it was the last. */
export function taken(kept: KeptTyping, one: KeptField): KeptTyping | null {
  const at = kept.fields.findIndex((field) => field.dialog === one.dialog && field.label === one.label && field.text === one.text)
  const fields = kept.fields.filter((_, n) => n !== at)
  return fields.length > 0 ? { ...kept, fields } : null
}

/** The field that these words came from: it has the same name, in the same dialog or on the page itself, and is empty. */
export function fieldFor({ dialog, label }: Pick<KeptField, 'dialog' | 'label'>, where: ParentNode = document): Field | null {
  if (label === '') return null
  return [...where.querySelectorAll<Field>('textarea, input')].find((field) => isField(field) && !field.disabled && !field.readOnly && field.value === '' && isForKeeping(field) && field.checkVisibility() && labelOf(field) === label && dialogOf(field) === dialog) ?? null
}

/** Puts the words into the field as if they were typed, so that the form knows of them. */
export function putBack(field: Field, text: string): void {
  const own = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(own, 'value')!.set!.call(field, text)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}
