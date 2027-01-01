/**
 * The first file, `feedback-<version>.js` (BTN-2): what a customer's page loads with `async`. It must stay small (a test
 * holds it under 6 KB) and must never get in the way of the page, so it does four things only:
 *
 * - `<nexgile-feedback form="nfb_…">`, a web component with a shadow root of its own, draws a button in a corner. It is
 *   `position: fixed`, so nothing of the page moves.
 * - `NexgileFeedback({ form: 'nfb_…' })` makes the same element for an application that would rather call a function, and
 *   any element with `data-nexgile-feedback` opens the window when it is pressed.
 * - It keeps the last 5 errors of the page in memory. They go nowhere until the person presses Send, and are cleaned
 *   before the person sees them (errors.ts).
 * - On the first press it loads `window-<version>.js`, which has all the rest, and the words of the page's language, each with
 *   its integrity hash.
 *
 * Nothing is stored, no cookie is read or set, and no request is made before that press. A browser that is too old gets a
 * plain link to the project's form, when the element says one (`link`).
 *
 * It is built for old browsers too (ES2015), so that they can read it far enough to show that link: no `async` here.
 */
import { hexOf, textOn } from './color.ts'
import { addStyles, h, icon } from './dom.ts'
import { LABELS, languageOf, type Language } from './language.ts'
import { SETTINGS, type FeedbackButton, type FeedbackSettings, type FeedbackWindow, type RawError, type Setting, type WindowEnv } from './settings.ts'
import type { Words } from './words.ts'

/** Filled in by the build (scripts/release.ts). */
declare const __VERSION__: string
/** The hash of the window, and of the words of each language but English. */
declare const __INTEGRITY__: Record<string, string>

type MakeWindow = (env: WindowEnv) => FeedbackWindow
interface Api {
  (settings: FeedbackSettings): FeedbackButton
  /** The other files put themselves here. */
  window?: MakeWindow
  words: Partial<Record<Language, Words>>
}

const TAG = 'nexgile-feedback'
const KEPT_ERRORS = 5
const ICON = 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'
const STYLES = `:host{all:initial}:host([hidden]),:host([button=none]){display:none}
button,a{all:initial;position:fixed;z-index:2147483000;bottom:calc(16px + env(safe-area-inset-bottom,0px));inset-inline-end:16px;box-sizing:border-box;display:flex;align-items:center;gap:8px;min-height:44px;max-width:calc(100vw - 32px);padding:0 16px;border:0;border-radius:22px;background:var(--a);color:var(--o);font:600 15px/1.3 system-ui,sans-serif;text-align:start;text-decoration:none;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.25)}
.left{inset-inline-end:auto;left:16px;right:auto}.right{inset-inline-end:auto;left:auto;right:16px}
button:hover,a:hover{filter:brightness(1.08)}:focus-visible{outline:3px solid var(--o);outline-offset:-5px}
[aria-busy=true]{cursor:progress;opacity:.75}svg{flex:none}
@media(forced-colors:active){button,a{border:1px solid}}@media print{:host{display:none}}`

/** `https:` or `http:`: a page's settings must not become a `javascript:` address. */
const webAddress = (value: string): string => (/^https?:\/\//i.test(value) ? value : '')

function start(): void {
  // (a page that loads it as a module has no `currentScript`)
  const script = (document.currentScript || document.querySelector(`script[src$="feedback-${__VERSION__}.js"]`)) as HTMLScriptElement | null
  const source = script ? script.src : ''
  const nonce = (script && script.nonce) || ''
  const errors: RawError[] = []

  const keep = (message: unknown, place: string) => {
    let text: string
    try {
      text = String(message)
    } catch {
      return
    }
    // the same error again and again must not push the others out
    const same = errors.findIndex((error) => error.message === text && error.place === place)
    if (same >= 0) errors.splice(same, 1)
    errors.push({ message: text.slice(0, 2000), place: place.slice(0, 2000) })
    if (errors.length > KEPT_ERRORS) errors.shift()
  }
  window.addEventListener('error', (event) => {
    if (event.message) keep(event.message, event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : '')
  })
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { message?: unknown; name?: unknown; stack?: unknown } | null | undefined
    const isError = reason instanceof Error
    keep(isError ? `${String(reason.name)}: ${String(reason.message)}` : typeof reason === 'string' ? reason : 'Unhandled rejection', isError ? (/\bhttps?:\/\/[^\s)]+/.exec(String(reason.stack)) || [''])[0]! : '')
  })

  /** The other files, each once for the page. Loaded again after a failure. */
  const files: Record<string, Promise<void> | undefined> = {}
  let policy: { createScriptURL(url: string): unknown } | null = null
  const load = (name: string): Promise<void> => {
    const loading =
      files[name] ||
      new Promise<void>((resolve, reject) => {
        const element = h('script')
        const address = source.replace(/[^/]*$/, `${name}-${__VERSION__}.js`)
        // a page that asks for Trusted Types allows us by this name
        const types = (window as { trustedTypes?: { createPolicy(name: string, rules: { createScriptURL(url: string): string }): typeof policy } }).trustedTypes
        if (types && !policy) policy = types.createPolicy(TAG, { createScriptURL: (url) => url })
        element.integrity = __INTEGRITY__[name]!
        element.crossOrigin = 'anonymous'
        element.nonce = nonce
        element.onload = () => resolve()
        element.onerror = reject
        element.src = (policy ? policy.createScriptURL(address) : address) as string
        document.head.append(element)
      })
    files[name] = loading
    loading.catch(() => {
      files[name] = undefined
    })
    return loading
  }

  class Button extends HTMLElement implements FeedbackButton {
    static observedAttributes = ['label', 'language', 'color', 'position']
    words: Partial<Words> | undefined
    private shown: FeedbackWindow | undefined
    /** What the button says in place of its label: a place in `LABELS`. */
    private says: 0 | 1 | 2 = 0
    /** Pressed again while the window is loaded, closed or taken out of the page meanwhile: only the last one counts. */
    private asked = 0

    connectedCallback(): void {
      this.draw()
    }

    disconnectedCallback(): void {
      this.close()
    }

    attributeChangedCallback(): void {
      if (this.isConnected) this.draw()
    }

    private setting(name: Setting): string {
      const value = this.getAttribute(name)
      // (`<nexgile-feedback test>`)
      return value || (name === 'test' && value !== null ? 'on' : '')
    }

    /** (not `language`: React and Vue set an attribute as a property when the element has one of its name) */
    private speaks(): Language {
      const around = this.closest('[lang]')
      return languageOf(this.setting('language'), around && around.getAttribute('lang'), navigator.language)
    }

    /** The button. After the window did not load (1) it says so and tries again, or is a link to the form. 2: there is a message that did not arrive. */
    private draw(says: 0 | 1 | 2 = 0): void {
      const root = this.shadowRoot || this.attachShadow({ mode: 'open' })
      const accent = hexOf(this.setting('color'))
      const link = says === 1 && webAddress(this.setting('link'))
      const words = LABELS[this.speaks()]
      const hadFocus = root.activeElement
      const place = { part: 'button', class: this.setting('position') }
      const inside = [icon(ICON), h('span', { text: says && !link ? words[says] : this.setting('label') || words[0] })] as const
      const button = link ? h('a', { ...place, href: link, target: '_blank', rel: 'noopener noreferrer' }, ...inside) : h('button', { ...place, type: 'button', 'aria-haspopup': 'dialog', onclick: () => this.open() }, ...inside)
      root.textContent = ''
      addStyles(root, `:host{--a:${accent};--o:${textOn(accent)}}${STYLES}`, nonce)
      // (around the button: an alert inside it would take its name away)
      root.append(h('span', { role: says ? 'alert' : null }, button))
      if (hadFocus) button.focus()
      this.says = says
    }

    open(): void {
      const mine = ++this.asked
      const button = this.shadowRoot && this.shadowRoot.querySelector('button')
      if (button) button.setAttribute('aria-busy', 'true')
      const language = this.speaks()
      Promise.all([load('window'), language !== 'en' && load(`words-${language}`)]).then(
        () => {
          if (button) button.removeAttribute('aria-busy')
          if (mine !== this.asked || !this.isConnected) return
          if (this.says) this.draw()
          if (!this.shown) {
            this.shown = api.window!({
              setting: (name) => this.setting(name),
              words: () => ({ ...api.words[this.speaks()], ...this.words }),
              language: () => this.speaks(),
              server: () => (webAddress(this.setting('server')) || source)
                .split('/')
                .slice(0, 3)
                .join('/'),
              script: source,
              nonce,
              errors,
              hide: (hidden) => {
                this.style.opacity = hidden ? '0' : ''
              },
              unsent: () => {
                if (this.isConnected) this.draw(2)
              },
            })
          }
          this.shown.show()
        },
        () => {
          if (this.isConnected) this.draw(1)
        },
      )
    }

    close(): void {
      this.asked++
      if (this.shown) this.shown.close()
    }
  }

  const make = (settings: FeedbackSettings): FeedbackButton => {
    const element = document.createElement(TAG) as Button
    for (const name of SETTINGS) if (settings[name]) element.setAttribute(name, settings[name]!)
    element.words = settings.words
    ;(document.body || document.documentElement).append(element)
    return element
  }
  const api: Api = Object.assign(make, { words: {} })
  ;(window as unknown as { NexgileFeedback: Api }).NexgileFeedback = api

  addEventListener('click', (event) => {
    const target = event.target as Element | null
    if (!target || !target.closest || !target.closest('[data-nexgile-feedback]')) return
    const element = document.querySelector<Button>(TAG)
    if (element && element.open) {
      event.preventDefault()
      element.open()
    }
  })
  customElements.define(TAG, Button)
}

/** No web components, or no `<dialog>`: a link to the form for each element that names one. */
function fallBack(): void {
  const link = () => {
    for (const element of Array.from(document.getElementsByTagName(TAG))) {
      const address = webAddress(element.getAttribute('link') || '')
      if (!address || element.firstElementChild) continue
      const anchor = document.createElement('a')
      anchor.href = address
      anchor.target = '_blank'
      anchor.rel = 'noopener noreferrer'
      anchor.textContent = element.getAttribute('label') || LABELS[languageOf(element.getAttribute('language'), document.documentElement.lang, navigator.language)][0]
      element.appendChild(anchor)
    }
  }
  link()
  document.addEventListener('DOMContentLoaded', link)
}

const known = typeof customElements === 'object' && typeof HTMLDialogElement === 'function' && 'attachShadow' in Element.prototype && 'replaceChildren' in Element.prototype
if (!known) fallBack()
else if (!customElements.get(TAG)) start()
