/**
 * The page tools browser_tool reaches through one call to the main process (BRW-14): the mouse at
 * a point, hover, drop, an element's facts (for the verify commands and `generate-locator`), one
 * network request in full, request mocking and the accessibility check. The Coding Agent offers
 * them as separate tools (`browser_mouse_*`, `browser_hover`, `browser_drop`, `browser_verify_*`,
 * `browser_generate_locator`, `browser_network_request`, `browser_route*`,
 * `browser_network_state_set`, `browser_check_accessibility`); see `agent/browser-tool-parity.ts`
 * for the whole mapping.
 *
 * PURE: no Electron, no fs.
 */

export type BrowserMouseButton = 'left' | 'right' | 'middle'

/** The parts of one request `network-request` can give alone. */
export const BROWSER_NETWORK_REQUEST_PARTS = ['request-headers', 'request-body', 'response-headers', 'response-body'] as const
export type BrowserNetworkRequestPart = (typeof BROWSER_NETWORK_REQUEST_PARTS)[number]

/** The kinds of field `fill-form` and `verify-value` know, as the Coding Agent names them. */
export const BROWSER_FIELD_TYPES = ['textbox', 'checkbox', 'radio', 'combobox', 'slider'] as const
export type BrowserFieldType = (typeof BROWSER_FIELD_TYPES)[number]

export type BrowserPageToolRequest =
  | { op: 'mouse-move'; x: number; y: number }
  | { op: 'mouse-click'; x: number; y: number; button?: BrowserMouseButton; clickCount?: number; delayMs?: number }
  | { op: 'mouse-down'; button?: BrowserMouseButton }
  | { op: 'mouse-up'; button?: BrowserMouseButton }
  | { op: 'mouse-wheel'; deltaX: number; deltaY: number }
  | { op: 'hover'; ref: string }
  | { op: 'drop'; ref: string; paths?: string[]; data?: Record<string, string> }
  | { op: 'inspect'; ref: string }
  | { op: 'network-request'; index: number; part?: BrowserNetworkRequestPart }
  | { op: 'route'; pattern: string; status?: number; body?: string; contentType?: string; headers?: string[] }
  | { op: 'route-list' }
  | { op: 'unroute'; pattern?: string }
  | { op: 'accessibility'; selector?: string }

/** What an element is, read in the page: for the verify commands and `generate-locator`. */
export interface BrowserElementFacts {
  tagName: string
  /** The accessibility role and name the last snapshot gave its ref. */
  role?: string
  name?: string
  /** Its visible text, flattened, at most 2000 characters. */
  text: string
  /** A field's value; for a <select>, the chosen option's text. */
  value?: string
  checked?: boolean
  visible: boolean
  /** `data-testid` (or `data-test`, `data-cy`), as Playwright's getByTestId would find it. */
  testId?: string
  id?: string
  /** The text of the field's <label>, or its aria-label. */
  label?: string
  placeholder?: string
  alt?: string
  title?: string
  /** `<input type>`. */
  inputType?: string
}

export interface BrowserPageToolResult {
  text: string
  /** `inspect`'s answer. */
  element?: BrowserElementFacts
  /** `accessibility`: how many rules failed (for the step's words). */
  problems?: number
}

/** A string in a Playwright locator: single quotes, as Playwright's own generator writes them. */
function quote(text: string): string {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`
}

/** Roles a getByRole locator cannot name an element by. */
const NAMELESS_ROLES = new Set(['', 'generic', 'none', 'presentation', 'statictext', 'inlinetextbox', 'linebreak', 'paragraph', 'group', 'section'])

/**
 * A Playwright locator for the element, preferring what users and tests rely on, as Playwright's
 * own generator does: a test id, then role and name, label, placeholder, alt text, text, title,
 * and only then a CSS id or tag.
 */
export function browserLocatorFor(facts: BrowserElementFacts): string {
  const role = (facts.role ?? '').toLowerCase()
  const name = (facts.name ?? '').trim()
  const text = facts.text.trim()
  if (facts.testId) return `getByTestId(${quote(facts.testId)})`
  if (role && !NAMELESS_ROLES.has(role) && name) return `getByRole(${quote(role)}, { name: ${quote(name)} })`
  if (facts.label) return `getByLabel(${quote(facts.label)})`
  if (facts.placeholder) return `getByPlaceholder(${quote(facts.placeholder)})`
  if (facts.alt) return `getByAltText(${quote(facts.alt)})`
  if (text && text.length <= 80) return `getByText(${quote(text)})`
  if (facts.title) return `getByTitle(${quote(facts.title)})`
  if (role && !NAMELESS_ROLES.has(role)) return `getByRole(${quote(role)})`
  if (facts.id && /^[A-Za-z][\w-]*$/.test(facts.id)) return `locator(${quote(`#${facts.id}`)})`
  return `locator(${quote(facts.tagName.toLowerCase())})`
}

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** `verify-value`: whether the element holds the value, and what it holds instead. */
export function verifyElementValue(type: BrowserFieldType, facts: BrowserElementFacts, expected: string): { ok: boolean; message: string } {
  if (type === 'checkbox' || type === 'radio') {
    const want = expected.trim().toLowerCase()
    if (want !== 'true' && want !== 'false') return { ok: false, message: `For a ${type}, the value to verify is "true" or "false", not "${expected}".` }
    const actual = facts.checked === true
    return actual === (want === 'true')
      ? { ok: true, message: `Done: the ${type} is ${actual ? 'checked' : 'not checked'}.` }
      : { ok: false, message: `Expected the ${type} to be ${want === 'true' ? 'checked' : 'not checked'}, but it is ${actual ? 'checked' : 'not checked'}.` }
  }
  const actual = facts.value ?? ''
  return flat(actual) === flat(expected)
    ? { ok: true, message: `Done: the ${type} has the value "${flat(actual)}".` }
    : { ok: false, message: `Expected value "${expected}", but got "${actual}".` }
}

/** `verify-list`: whether every item is visible in the list, in the list's own text. */
export function verifyListItems(facts: BrowserElementFacts, items: readonly string[]): { ok: boolean; message: string } {
  if (!facts.visible) return { ok: false, message: 'The list is not visible on the page.' }
  const text = flat(facts.text).toLowerCase()
  const missing = items.filter(item => !text.includes(flat(item).toLowerCase()))
  if (missing.length > 0) return { ok: false, message: `The list does not show: ${missing.map(item => `"${item}"`).join(', ')}.` }
  return { ok: true, message: `Done: the list shows all ${items.length} ${items.length === 1 ? 'item' : 'items'}.` }
}

/**
 * Runs in the page (as a function on the element): its facts for `BrowserElementFacts`, without
 * role and name, which the snapshot gives.
 */
export const ELEMENT_FACTS_FN = `function () {
  const el = this
  const style = el.ownerDocument.defaultView.getComputedStyle(el)
  const rect = el.getBoundingClientRect()
  const visible = rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0
  const attr = (name) => { const value = el.getAttribute && el.getAttribute(name); return value ? String(value).trim() : undefined }
  let label = attr('aria-label')
  if (!label && el.labels && el.labels.length) label = String(el.labels[0].innerText || el.labels[0].textContent || '').replace(/\\s+/g, ' ').trim() || undefined
  if (!label && attr('aria-labelledby')) {
    const ref = el.ownerDocument.getElementById(attr('aria-labelledby'))
    if (ref) label = String(ref.textContent || '').replace(/\\s+/g, ' ').trim() || undefined
  }
  let value
  if (el instanceof HTMLSelectElement) {
    value = Array.from(el.selectedOptions).map((option) => option.text.trim()).join(', ')
  } else if ('value' in el && typeof el.value === 'string' && !(el instanceof HTMLButtonElement) && !(el instanceof HTMLLIElement)) {
    value = el.value
  } else if (el.isContentEditable) {
    value = el.innerText
  } else if (attr('aria-valuenow') !== undefined) {
    value = attr('aria-valuenow')
  }
  let checked
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) checked = el.checked
  else if (attr('aria-checked') !== undefined) checked = attr('aria-checked') === 'true'
  return {
    tagName: el.tagName.toLowerCase(),
    text: String(el.innerText !== undefined ? el.innerText : el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 2000),
    value,
    checked,
    visible,
    testId: attr('data-testid') || attr('data-test') || attr('data-cy'),
    id: el.id || undefined,
    label,
    placeholder: attr('placeholder'),
    alt: attr('alt'),
    title: attr('title'),
    inputType: el instanceof HTMLInputElement ? el.type : undefined,
  }
}`
