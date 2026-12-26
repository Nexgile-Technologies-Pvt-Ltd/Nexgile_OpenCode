/**
 * The script that watches the page while a workflow is recorded (issue #76). It runs in an
 * isolated world, so the page's own scripts cannot see or call it, and reports each step as a
 * console message that starts with a per-recording signal the main process listens for.
 *
 * It reports what the user did, not every event: a click on a button or link, the final value
 * typed in a field, a choice in a list, a ticked box, Enter. Passwords and card numbers are never
 * reported, only that one was entered and in which field.
 */

/** Fixed start of every recorder message; the browser's console log for the agent skips these. */
export const WORKFLOW_SIGNAL_PREFIX = '⁣nxg-workflow:'

/** The world the script runs in; separate from the page's own scripts. */
export const WORKFLOW_RECORDER_WORLD_ID = 1076

/** Stops the page's recorder (its listeners stay until the page changes, but report nothing). */
export const STOP_CAPTURE_SCRIPT = 'window.__nexgileWorkflowRecorder = null'

export function buildCaptureScript(signal: string): string {
  return `(() => {
  if (window.__nexgileWorkflowRecorder === ${JSON.stringify(signal)}) return
  window.__nexgileWorkflowRecorder = ${JSON.stringify(signal)}
  const SIGNAL = ${JSON.stringify(signal)}
  const send = (step) => { if (window.__nexgileWorkflowRecorder !== SIGNAL) return; try { console.debug(SIGNAL + JSON.stringify(step)) } catch {} }
  const TEXT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'number', 'password', 'date', 'datetime-local', 'month', 'time', 'week'])
  const BUTTON_TYPES = new Set(['button', 'submit', 'reset', 'image'])
  const CLICKABLE = 'a[href],button,input,select,textarea,label,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=checkbox],[role=radio],[role=switch],[role=treeitem],[onclick],[contenteditable=""],[contenteditable=true]'
  const ROLE_NAMES = { menuitem: 'menu item', menuitemcheckbox: 'menu item', menuitemradio: 'menu item', radio: 'radio button', treeitem: 'item', combobox: 'list', listbox: 'list', textbox: 'text box', searchbox: 'search box' }
  const clean = (text) => String(text || '').replace(/\\s+/g, ' ').trim().slice(0, 80)

  const isTextField = (el) => (el.tagName === 'INPUT' && TEXT_TYPES.has((el.getAttribute('type') || '').toLowerCase())) || el.tagName === 'TEXTAREA'
  const isSecret = (el) => {
    if (el.tagName !== 'INPUT') return false
    const type = (el.getAttribute('type') || '').toLowerCase()
    const auto = (el.getAttribute('autocomplete') || '').toLowerCase()
    return type === 'password' || /cc-number|cc-csc|cc-exp|one-time-code|new-password|current-password/.test(auto)
  }

  const roleOf = (el) => {
    const explicit = (el.getAttribute('role') || '').toLowerCase()
    if (explicit) return ROLE_NAMES[explicit] || explicit
    const tag = el.tagName
    if (tag === 'A') return 'link'
    if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button'
    if (tag === 'SELECT') return 'list'
    if (tag === 'TEXTAREA') return 'text box'
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || '').toLowerCase()
      if (BUTTON_TYPES.has(type)) return 'button'
      if (type === 'checkbox') return 'checkbox'
      if (type === 'radio') return 'radio button'
      if (type === 'search') return 'search box'
      if (type === 'password') return 'password field'
      return 'text box'
    }
    if (el.isContentEditable) return 'text box'
    return 'element'
  }

  const nameOf = (el) => {
    const aria = el.getAttribute('aria-label')
    if (clean(aria)) return clean(aria)
    const labelledBy = el.getAttribute('aria-labelledby')
    if (labelledBy) {
      const text = labelledBy.split(/\\s+/).map(id => document.getElementById(id)?.innerText || '').join(' ')
      if (clean(text)) return clean(text)
    }
    if (el.labels && el.labels.length) {
      // The label's own words, not the options or text of the field inside it
      const labelText = (label) => {
        const copy = label.cloneNode(true)
        copy.querySelectorAll('input,select,textarea,button,option').forEach(n => n.remove())
        return copy.textContent
      }
      const text = Array.from(el.labels).map(labelText).join(' ')
      if (clean(text)) return clean(text)
    }
    if (el.tagName === 'INPUT' && BUTTON_TYPES.has((el.getAttribute('type') || '').toLowerCase())) {
      if (clean(el.value || el.getAttribute('alt'))) return clean(el.value || el.getAttribute('alt'))
    }
    if (!isTextField(el) && el.tagName !== 'SELECT') {
      const text = clean(el.innerText || el.textContent)
      if (text) return text
      const img = el.querySelector && el.querySelector('img[alt]')
      if (img && clean(img.getAttribute('alt'))) return clean(img.getAttribute('alt'))
    }
    return clean(el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name'))
  }

  const selectorOf = (el) => {
    const esc = (v) => (window.CSS && CSS.escape) ? CSS.escape(v) : v
    const tag = el.tagName.toLowerCase()
    if (el.id && !/\\d{4,}/.test(el.id) && document.querySelectorAll('#' + esc(el.id)).length === 1) return '#' + esc(el.id)
    for (const attr of ['data-testid', 'data-test', 'name', 'aria-label']) {
      const value = el.getAttribute(attr)
      if (value && value.length <= 60) {
        const sel = tag + '[' + attr + '="' + value.replace(/"/g, '\\\\"') + '"]'
        try { if (document.querySelectorAll(sel).length === 1) return sel } catch {}
      }
    }
    const parts = []
    let node = el
    while (node && node.nodeType === 1 && node !== document.body && parts.length < 4) {
      let part = node.tagName.toLowerCase()
      const parent = node.parentElement
      if (parent) {
        const same = Array.from(parent.children).filter(c => c.tagName === node.tagName)
        if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(node) + 1) + ')'
      }
      parts.unshift(part)
      node = parent
    }
    return parts.join(' > ')
  }

  const target = (el) => ({ role: roleOf(el), name: nameOf(el), selector: selectorOf(el) })

  // Fields: report the final value once (on change, on Enter, when a rich editor loses focus, or
  // before the next step, so the steps keep the order the user did them in)
  const lastValue = new WeakMap()
  const editing = new Set()
  const flushFields = (except) => {
    for (const el of Array.from(editing)) if (el !== except) reportField(el)
  }
  const reportField = (el) => {
    editing.delete(el)
    const value = el.isContentEditable ? clean(el.innerText).slice(0, 2000) : String(el.value ?? '')
    if (lastValue.get(el) === value) return
    lastValue.set(el, value)
    // The field's own name too: a form sent with GET writes the value into the next address under it
    if (isSecret(el)) send({ type: 'fill', target: target(el), value: '', secret: true, field: (el.getAttribute('name') || '').slice(0, 200) })
    else send({ type: 'fill', target: target(el), value })
  }

  const origin = (event) => {
    const path = event.composedPath ? event.composedPath() : []
    const first = path.find(n => n && n.nodeType === 1)
    return first || event.target
  }

  document.addEventListener('input', (event) => {
    const el = origin(event)
    if (el && el.tagName && (isTextField(el) || el.isContentEditable)) editing.add(el)
  }, true)

  // Enter in a form's field also clicks the form's button, and Enter on a button clicks it: the browser
  // makes that click itself (no mouse press: detail 0). Enter is the step, or a replay sends the form twice.
  let enterDown = false

  document.addEventListener('click', (event) => {
    if (enterDown && event.detail === 0) return
    const start = origin(event)
    if (!start || !start.closest) return
    if (start === document.body || start === document.documentElement) return // an empty spot of the page
    let el = start.closest(CLICKABLE)
    if (el && el.tagName === 'LABEL' && el.control) return // the click reaches the control itself
    if (el && el.tagName === 'LABEL') el = null
    if (el && (isTextField(el) || el.tagName === 'SELECT' || el.isContentEditable)) return // focusing a field
    if (el && el.tagName === 'INPUT') {
      const type = (el.getAttribute('type') || '').toLowerCase()
      if (type === 'checkbox' || type === 'radio') { flushFields(el); send({ type: 'check', target: target(el), checked: !!el.checked }); return }
    }
    if (!el) {
      // Something clickable built from plain elements: only when it has a short label
      const text = clean(start.innerText || start.textContent)
      if (!text || text.length > 60) return
      el = start
    }
    flushFields(el)
    send({ type: 'click', target: target(el) })
  }, true)

  document.addEventListener('change', (event) => {
    const el = origin(event)
    if (!el || !el.tagName) return
    if (el.tagName === 'SELECT') {
      flushFields(el)
      const chosen = Array.from(el.selectedOptions || []).map(o => clean(o.label || o.text)).join(', ')
      send({ type: 'select', target: target(el), value: chosen })
    } else if (isTextField(el)) {
      reportField(el)
    }
  }, true)

  document.addEventListener('focusout', (event) => {
    const el = origin(event)
    if (el && el.isContentEditable) reportField(el)
  }, true)

  document.addEventListener('keyup', () => { enterDown = false }, true)
  document.addEventListener('pointerdown', () => { enterDown = false }, true)

  document.addEventListener('keydown', (event) => {
    enterDown = false
    if (event.key !== 'Enter' || event.isComposing || event.shiftKey) return
    const el = origin(event)
    if (!el || !el.tagName || el.tagName === 'TEXTAREA' || el.isContentEditable) return
    flushFields(el)
    if (isTextField(el)) reportField(el)
    enterDown = true
    send({ type: 'key', key: 'Enter', target: el === document.body ? undefined : target(el) })
  }, true)
})()`
}
