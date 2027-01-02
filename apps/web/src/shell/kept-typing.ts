/**
 * What somebody typed and did not send, when their sign-in ends by itself (QAL). The tab goes to the sign-in page, and a form on the page
 * that they left is gone with its words. They are kept in this tab for the same person: `KeptTyping` gives them back after the sign-in,
 * on the page where they were typed.
 *
 * - Only fields that the person typed in count, and only while the words stand in them: a form that was sent is empty or gone.
 * - A field that keeps its words itself says so with `data-keeps-itself` (the agent's box; `page`: a comment or the box of a new change,
 *   whose words are lost when the page itself is gone), and one whose words are stored already with `data-is-stored`. A page that saves all its
 *   fields together says it once, around them.
 * - Only on the pages where people write to each other (`PAGES`), so not where keys are entered, as in the settings of Git and AI, and never a password, a
 *   code or a search (`isForKeeping`).
 * - Studio keeps most of its words itself, for another page and a reload too (`studio/unsent.ts`). What no form there has kept is kept here, also
 *   short words: nothing else would say that they are gone.
 * - A key that has several lines, so that its field cannot be a password, says so with `data-is-secret`.
 * - A name that is typed to confirm that something goes (`data-is-confirming`) is typed again.
 * - Short words alone (a number, one name) are typed again sooner than read, on the other pages.
 * - The name of the entry holds the person. It goes when they have taken the words back, when they sign out
 *   (`security/clear-browser-data.ts`) and with the tab.
 */
import { COMMENT_DRAFT_PREFIX, KEPT_CHAT_KEY, KEPT_TYPING_PREFIX, STUDIO_UNSENT_PREFIX } from '../security/clear-browser-data'

export interface KeptField {
  /** The name of the dialog that the field was in; empty on the page itself. */
  dialog: string
  /** What the field is called there; empty when it has no name. */
  label: string
  text: string
  /** What of it is stored: the form was sent with these words, and the person typed on until the answer closed it (`closed-typing.ts`). */
  saved?: string
}
export interface KeptTyping {
  /** The page: its path and query. */
  page: string
  fields: KeptField[]
  /** The form closed while they typed (`closed-typing.ts`); without it the sign-in ended. */
  isClosed?: boolean
}

type Field = HTMLInputElement | HTMLTextAreaElement
export type StorageLike = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

/** One text of this length is worth keeping; the shorter ones beside it are then kept with it. */
export const KEPT_FROM_CHARS = 20
/** More fields than this were not typed by a person in one go. */
const FIELDS_MAX = 30
/** The projects, the first page of an organisation, what is shared with a guest or asked of somebody, the company map (CMP-3, USE-10), the findings (SCN-1), the attack tests (SCN-6), the wikis (WIS-3), the kept answers (WIS-5), the pull requests (PRQ-5), the shared chats (SHW-4), the list of all work (CLI-8), the settings of the automatic review, of environments and of own machines, where nobody types a key (PRQ-2, MCH-4, MCH-10), the databases, whose fields for keys say what they are (WIS-4), the roles (CTL-3), the groups (CTL-15), the budgets with the person's own page of them (CTL-1, CTL-2), the sets of rules (CTL-6), the plugins (CTL-14), the chat programs, whose keys are passwords (DOR-5), the sign-ins to a cloud, which hold no secret (MCH-13), and the scheduled tasks of a workspace (AUT-1). */
export const PAGES = /^\/(?:shared|answer)\/|^\/o\/[^/]+\/(?:specs|home|map|agents\/(?:security|attack-tests|wiki|data|pull-requests|shared|work)|settings\/(?:automatic-review|chat-programs|environments|machines|databases|cloud-sign-in|message-rules|plugins|rule-sets|sign-in-data|groups|roles|usage))(?:[/?]|$)|^\/account\/usage(?:[/?]|$)|^\/o\/[^/]+\/agents\/w\/[^/?]+\?(?:[^#]*&)?route=automations(?:%2[Ff]|[/&]|$)/

export const STUDIO = /^\/o\/[^/]+\/studio(?:[/?]|$)/

export const storage = (): StorageLike | null => {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}
const entryOf = (userId: string) => `${KEPT_TYPING_PREFIX}${userId}`
const draftsOf = (userId: string) => `${KEPT_TYPING_PREFIX}${userId}.comments`

const isField = (one: unknown): one is Field => one instanceof HTMLTextAreaElement || (one instanceof HTMLInputElement && (one.type === 'text' || one.type === 'url'))

/** Whether the words of this field may be kept, whoever typed them. `isGone`: see `typedNow`. */
export function isForKeeping(field: Field, isGone = false): boolean {
  if (field.matches('[role="combobox"], [role="searchbox"], [list], [data-is-confirming], [data-is-secret]') || field.closest('[role="search"], [data-is-stored]')) return false
  if (field.matches(isGone ? '[data-keeps-itself=""]' : '[data-keeps-itself]')) return false
  return !/one-time-code|password|cc-/.test(field.autocomplete)
}

export const wordsOf = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

const namedBy = (element: Element): string =>
  (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((id) => wordsOf(document.getElementById(id))).filter(Boolean).join(' ') || (element.getAttribute('aria-label') ?? '')
/** What a person calls a button. */
export const nameOf = (button: Element): string => (namedBy(button) || wordsOf(button)).slice(0, 200)
/** The words of a label that stands around its field, without what is typed there: the text of an area is a part of its label. */
function wordsAround(label: Element | undefined): string {
  if (!label?.querySelector('textarea, select')) return wordsOf(label)
  const copy = label.cloneNode(true) as Element
  for (const field of copy.querySelectorAll('textarea, select')) field.remove()
  return wordsOf(copy)
}
/** What a person calls the field: its label, else what stands in it while it is empty. */
export const labelOf = (field: Field): string => (namedBy(field) || wordsAround(field.labels?.[0]) || field.placeholder).slice(0, 200)
export const dialogAround = (field: Field): Element | null => field.closest('dialog, [role="dialog"], [role="alertdialog"]')
export const dialogOf = (field: Field): string => {
  const dialog = dialogAround(field)
  return dialog ? namedBy(dialog).slice(0, 200) : ''
}

const typed = new Set<Field>()
/** What a field held before the person typed in it. */
const before = new WeakMap<Field, string>()
export const heldBefore = (field: Field): string => before.get(field) ?? ''
/** The query of the address when the person typed in it: it says what a side sheet shows. */
const queries = new WeakMap<Field, string>()
export const queryOf = (field: Field): string => queries.get(field) ?? ''
export const wasTyped = (field: Field): boolean => typed.has(field)
/** What stands in it is the person's own from before: they typed it, and the form had it for them when it opened again. */
export function isOwnFromBefore(field: Field): void {
  typed.add(field)
  before.set(field, '')
  queries.set(field, window.location.search)
}
/** The fields that somebody typed in and that are on the page, in its order. What an area holds that is covered now is not on the page. */
export const typedFields = (): Field[] => [...typed].filter((field) => field.isConnected && !field.closest('[data-app-covered]')).sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))

/** Somebody typed in them and they are not on the page any more. Each is told once. */
export function typedGone(): Field[] {
  const gone = [...typed].filter((field) => !field.isConnected)
  for (const field of gone) typed.delete(field)
  return gone
}
/** The words of these stand where they were typed, on what says that the thing is gone. */
const told = new WeakSet<Field>()
export const wasTold = (field: Field): boolean => told.has(field)

/** From now on it is known which fields somebody typed in. */
export function watchTyping(where: Document = document): () => void {
  const onInput = (event: Event) => {
    if (!isField(event.target)) return
    if (typed.size > FIELDS_MAX) for (const field of typed) if (!field.isConnected) typed.delete(field)
    typed.add(event.target)
    queries.set(event.target, window.location.search)
  }
  const onBefore = (event: Event) => {
    if (isField(event.target) && !typed.has(event.target)) before.set(event.target, event.target.value)
  }
  // The focus too: not every way to fill a field says `beforeinput`
  where.addEventListener('focusin', onBefore, true)
  where.addEventListener('beforeinput', onBefore, true)
  where.addEventListener('input', onInput, true)
  return () => {
    where.removeEventListener('focusin', onBefore, true)
    where.removeEventListener('beforeinput', onBefore, true)
    where.removeEventListener('input', onInput, true)
    typed.clear()
  }
}

/**
 * What stands unsent on the page now, in the order of the page. `isGone`: the page itself is gone (`NotFoundPage`), so a field that keeps
 * its words for the next visit of the page counts too, because there is none. `isMeant`: only these fields, for a part of the page that is gone.
 */
export function typedNow(isGone = false, isMeant: (field: HTMLInputElement | HTMLTextAreaElement) => boolean = () => true): KeptField[] {
  const meant = typedFields().filter((field) => isForKeeping(field, isGone) && field.value.trim() !== '' && isMeant(field))
  if (isGone) for (const field of meant) told.add(field)
  const fields = meant.slice(0, FIELDS_MAX).map(asKept)
  return fields.some(({ text }) => text.trim().length >= KEPT_FROM_CHARS) ? fields : []
}
const asKept = (field: Field): KeptField => ({ dialog: dialogOf(field), label: labelOf(field), text: field.value })

/** What stands unsent on a page of Studio, and no form there keeps itself. */
export function typedInStudio(userId: string, store: StorageLike | null = storage()): KeptField[] {
  const own = ownWords(userId, store)
  return typedFields()
    .filter((field) => isForKeeping(field) && field.value.trim() !== '' && field.value !== heldBefore(field) && !own.has(field.value))
    .slice(0, FIELDS_MAX).map(asKept)
}
/** Each text that a form of Studio keeps for this person. */
export function ownWords(userId: string, store: StorageLike | null = storage()): ReadonlySet<string> {
  const words = new Set<string>()
  const read = (one: unknown): void => {
    if (typeof one === 'string' || typeof one === 'number') words.add(String(one))
    else if (typeof one === 'object' && one !== null) for (const inner of Object.values(one)) read(inner)
  }
  try {
    for (let at = 0; at < (store?.length ?? 0); at++) {
      const key = store?.key(at)
      if (key?.startsWith(`${STUDIO_UNSENT_PREFIX}${userId}.`)) read(JSON.parse(store?.getItem(key) ?? 'null'))
    }
  } catch {
    // Storage refused, or not what Studio wrote: then the words are kept twice
  }
  return words
}

let leftAt: { path: string; words: KeptField[] } | null = null
/**
 * The same for a page that is going now, by its address. The first who asks reads the fields while they still stand; a page that then says more
 * of why it went, as `OrgRoute` does for somebody who is no member any more, has the same words.
 */
export function wordsOfGone(path: string): KeptField[] {
  const words = typedNow(true)
  if (words.length > 0) leftAt = { path, words }
  return leftAt?.path === path ? leftAt.words : []
}

const isKept = (kept: unknown): kept is KeptTyping => {
  const { page, fields } = (kept ?? {}) as Partial<KeptTyping>
  return typeof page === 'string' && page.startsWith('/') && Array.isArray(fields) && fields.length > 0 && fields.every((one) => [one?.dialog, one?.label, one?.text].every((words) => typeof words === 'string'))
}

export function readKeptTyping(userId: string, store: StorageLike | null = storage()): KeptTyping | null {
  try {
    const kept: unknown = JSON.parse(store?.getItem(entryOf(userId)) ?? 'null')
    return isKept(kept) ? kept : null
  } catch {
    return null
  }
}

export function writeKeptTyping(userId: string, kept: KeptTyping | null, store: StorageLike | null = storage()): void {
  try {
    if (kept && kept.fields.length > 0) store?.setItem(entryOf(userId), JSON.stringify(kept))
    else store?.removeItem(entryOf(userId))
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
  const fields = PAGES.test(page) ? typedNow() : STUDIO.test(page) ? typedInStudio(userId, store) : []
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

/** Words that had left their field when the sign-in ended, such as a message on its way (SHW-4): they wait with the others of the page. */
export function keepAlso(userId: string, page: string, field: KeptField, store: StorageLike | null = storage()): void {
  const before = readKeptTyping(userId, store)
  writeKeptTyping(userId, { page, fields: before?.page === page ? [...before.fields, field] : [field] }, store)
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

/** A person can type in it now, and its words may be kept. */
export const isFillable = (field: Field): boolean => !field.disabled && !field.readOnly && isForKeeping(field)

/** The fields of this name, in the same dialog or on the page itself. */
export function sameNamed({ dialog, label }: Pick<KeptField, 'dialog' | 'label'>, where: ParentNode = document): Field[] {
  if (label === '') return []
  return [...where.querySelectorAll<Field>('textarea, input')].filter((field) => isField(field) && field.checkVisibility() && labelOf(field) === label && dialogOf(field) === dialog)
}

/** The field that these words came from: it has the same name, in the same dialog or on the page itself, and is empty or holds only what was stored of them. */
export const fieldFor = (named: Omit<KeptField, 'text'>, where: ParentNode = document): Field | null =>
  sameNamed(named, where).find((field) => isFillable(field) && (field.value === '' || field.value.trim() === named.saved?.trim())) ?? null

/** Puts the words into the field as if they were typed, so that the form knows of them. */
export function putBack(field: Field, text: string): void {
  if (!typed.has(field)) before.set(field, field.value)
  const own = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(own, 'value')!.set!.call(field, text)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}
