/**
 * What an `app` artifact's page tells the render check (ART-73, #315). Pure and browser-safe: the
 * compiler (server-core `artifacts/app-build.ts` and its worker), the check's window (apps/electron
 * `main/artifact-render-check.ts`) and the lint (`render-check/lint.ts`) read the same names here.
 *
 * - **Errors.** The page's entry (`APP_ENTRY_SOURCE`) keeps each error it reports in
 *   `window[APP_ERRORS_KEY]` as `{ message, phase }`: `render` when the error boundary caught it (a
 *   component, or an effect, threw), `error` for an uncaught error (an event handler's, a timer's),
 *   `rejection` for a promise nobody caught. It still posts `nexgile-app-error/v1` to the viewer as
 *   before (ART-68); the list is only read by the check.
 * - **React's advice.** The kit's React is its production build, which says nothing about a list
 *   without keys or an input that cannot be typed in. The app's own JSX goes through a small wrapper
 *   of `react/jsx-runtime` (`APP_JSX_CHECK_SOURCE`, the compiler resolves the app's import to it) that
 *   checks the elements it makes as React's development build would, and keeps what it finds in
 *   `window[APP_WARNINGS_KEY]`. Only the check's window defines that list, so in the viewer the
 *   wrapper does nothing but call React.
 */

/** Where the page keeps the errors it reported (`{ message, phase }`). */
export const APP_ERRORS_KEY = '__nexgileAppErrors'

/** Where the check's window collects React's advice; absent everywhere else. */
export const APP_WARNINGS_KEY = '__nexgileAppWarnings'

/** How an app's error came about (see the file comment). */
export type AppErrorPhase = 'render' | 'error' | 'rejection'

/** The module the compiler answers the app's own `react/jsx-runtime` import with. */
export const APP_JSX_CHECK_SPECIFIER = 'nexgile:jsx-check'

/**
 * The wrapper of `react/jsx-runtime` for the app's own JSX (see the file comment). `jsx` gets
 * children an expression made (a `.map()`), so each element in an array there needs a key; `jsxs`
 * gets children written out, so only an array among them (`<ul><li/>{rows.map(…)}</ul>`) needs
 * keys. An `<input>`, `<textarea>` or `<select>` given `value` (or a checkbox or radio given
 * `checked`) with no `onChange`, `readOnly` or `disabled` cannot be changed by the person.
 */
export const APP_JSX_CHECK_SOURCE = `
import { jsx as reactJsx, jsxs as reactJsxs, Fragment } from 'react/jsx-runtime'
export { Fragment }

const ELEMENT = Symbol.for('react.element')
const KEY = ${JSON.stringify(APP_WARNINGS_KEY)}

const advice = () => {
  const list = typeof window === 'undefined' ? undefined : window[KEY]
  return Array.isArray(list) ? list : null
}
const nameOf = type => typeof type === 'string' ? '<' + type + '>' : '<' + ((type && (type.displayName || type.name)) || 'Component') + '>'
const note = (list, text) => { if (list.length < 50 && !list.includes(text)) list.push(text) }
const fieldOf = props => {
  const named = props['aria-label'] || props.name || props.placeholder || props.id
  return named ? ' (' + String(named).slice(0, 40) + ')' : ''
}

function keys(list, items, parent) {
  const seen = new Set()
  for (const item of items) {
    if (!item || item.$$typeof !== ELEMENT) continue
    if (item.key === null) {
      note(list, 'Each child in a list should have a unique "key" prop: the ' + nameOf(item.type) + ' items in ' + nameOf(parent) + '. Give each one key={item.id} (a stable id, not its index).')
      return
    }
    if (seen.has(item.key)) {
      note(list, 'Two children with the same key "' + String(item.key).slice(0, 40) + '" among the ' + nameOf(item.type) + ' items in ' + nameOf(parent) + ': React may drop or mix them up. Keys must be unique among siblings.')
      return
    }
    seen.add(item.key)
  }
}

function check(type, props, written) {
  const list = advice()
  if (!list || !props) return
  const children = props.children
  if (Array.isArray(children)) {
    if (!written) keys(list, children, type)
    else for (const child of children) if (Array.isArray(child)) keys(list, child, type)
  }
  if (type === 'input' || type === 'textarea' || type === 'select') {
    const toggles = type === 'input' && (props.type === 'checkbox' || props.type === 'radio')
    const field = toggles ? 'checked' : 'value'
    if (props[field] !== undefined && props[field] !== null && !props.onChange && !props.readOnly && !props.disabled) {
      note(list, 'A controlled ' + nameOf(type) + fieldOf(props) + ' has ' + field + ' but no onChange, so the person cannot change it. Add onChange that sets the state, or use default' + field[0].toUpperCase() + field.slice(1) + ', or readOnly.')
    }
  }
}

export function jsx(type, props, key) {
  check(type, props, false)
  return reactJsx(type, props, key)
}

export function jsxs(type, props, key) {
  check(type, props, true)
  return reactJsxs(type, props, key)
}
`
