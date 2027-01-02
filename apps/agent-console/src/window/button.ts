/**
 * The line of script on the website of a company (#2177, docs/agents/public-agents.md): a button that opens the talk with an agent in a window.
 *
 *   <script async src="https://agents.example/talk/shop/help/window.js"></script>
 *
 * It is a guest there, so it waits until the page stands, takes no room in it, writes nothing down in the browser, asks for nothing before somebody
 * presses the button, keeps the keys that are pressed on it to itself, and shows itself only where the administrator has allowed it. The talk is a
 * page of the Runtime in a frame: the website cannot read it, and the talk cannot read the website. It holds to the strictest policies: no style
 * and no script in the document, and no HTML made from a text.
 *
 * The Runtime writes its settings into this file, so it can say that the Runtime is away and how people reach the company then.
 */
import { isMarkedSite, lettersOn, type WindowMessage, type WindowSettings } from '@nexgile/agent-spec/public-window'
import de from './locales/button.de.json'
import en from './locales/button.en.json'
import { put } from './put.ts'

declare const WINDOW_SETTINGS: WindowSettings

/** So long nobody has to look at an empty window. */
const AWAY_AFTER_MS = 15_000
/** Lower than the lowest keyboard of a telephone, higher than the bar with which Safari goes to the next field. */
const LEAST_KEYBOARD = 100
const WORDS = { en, de }

const { page, isPage, color, sign, sites, texts } = WINDOW_SETTINGS
const script = document.currentScript as HTMLScriptElement | null
interface Shown {
  page: string
  /** Null: the page does not stand yet. */
  close: (() => void) | null
}
const here = window as unknown as Record<symbol, Shown[] | undefined>
/** The talks that have a button on this page. */
const shown = (here[Symbol.for('nexgile.windows')] ??= [])

const STYLE = `
:host{all:initial!important;position:absolute!important;inset:0 auto auto 0!important;direction:ltr!important;unicode-bidi:isolate!important}
@media print{:host{display:none!important}}
*{box-sizing:border-box;margin:0}
[hidden]{display:none!important}
i{position:fixed;inset:0 auto 0 0;width:0;visibility:hidden}
.open,.box{position:fixed;z-index:2147483000;inset-inline-end:max(20px,env(safe-area-inset-right));font:400 15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
.left{inset-inline:max(20px,env(safe-area-inset-left)) auto}
.open{bottom:calc(max(20px,env(safe-area-inset-bottom)) + var(--up));display:flex;align-items:center;justify-content:center;min-width:56px;max-width:calc(100% - 40px);height:56px;padding:0 18px;border:1px solid var(--on);border-radius:28px;background:var(--of);color:var(--on);font-size:18px;font-weight:600;cursor:pointer;box-shadow:0 4px 16px rgb(0 0 0/.25)}
.open span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.open svg{width:26px;height:26px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
button:focus-visible,a:focus-visible{outline:3px solid var(--of);outline-offset:3px;box-shadow:0 0 0 3px #fff}
.box{inset-block:calc(20px + var(--top,0px)) max(calc(max(20px,env(safe-area-inset-bottom)) + var(--over)),calc(8px + var(--below,0px)));z-index:2147483001;margin-top:auto;display:flex;flex-direction:column;width:384px;max-width:calc(100% - 40px);max-height:640px;overflow:hidden;border:1px solid #c4cbcf;border-radius:14px;background:#fff;color:#17191b;box-shadow:0 8px 32px rgb(0 0 0/.28)}
iframe{flex:1;width:100%;min-height:0;border:0;background:#fff}
.says{flex:1;display:flex;flex-direction:column;justify-content:center;gap:12px;padding:24px;overflow:auto;overflow-wrap:anywhere;text-align:start;white-space:pre-line}
.says b{font-weight:600}
.says a,.says button{align-self:flex-start;min-height:44px;padding:10px 16px;border:1px solid #6f787c;border-radius:9px;background:#fff;color:#17191b;font:inherit;font-weight:500;text-decoration:none;cursor:pointer}
@media (max-width:480px),(max-height:480px){.box{inset:var(--top,0px) 0 var(--below,0px);margin:0;width:auto;max-width:none;max-height:none;border:0;border-radius:0}.box:not([hidden])~.open{display:none}}
@media (prefers-reduced-motion:no-preference){.box{animation:in .16s ease-out}@keyframes in{from{opacity:0;translate:0 8px}}}
`

/** The language of the website first, as `languageFor` of the Runtime. */
const wanted = [script?.dataset.language, document.documentElement.lang, ...navigator.languages].filter((one): one is string => !!one)
const languages = Object.keys(texts) as Array<keyof typeof texts>
const language = wanted.map((one) => languages.find((has) => has === one.toLowerCase().split(/[-_]/)[0])).find((one) => one !== undefined) ?? languages[0]!
const { name, otherWay } = texts[language]!
const words = WORDS[language]

function make<Name extends keyof HTMLElementTagNameMap>(tag: Name, set: Partial<HTMLElementTagNameMap[Name]> = {}, ...inside: Array<Node | string>): HTMLElementTagNameMap[Name] {
  const made = put(document.createElement(tag), set)
  made.append(...inside)
  return made
}

function bubble(): SVGElement {
  const [svg, path] = ['svg', 'path'].map((tag) => document.createElementNS('http://www.w3.org/2000/svg', tag)) as [SVGElement, SVGElement]
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  path.setAttribute('d', 'M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z')
  svg.append(path)
  return svg
}

function show(me: Shown): void {
  const host = make('div')
  const root = host.attachShadow({ mode: 'open' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(STYLE)
  root.adoptedStyleSheets = [sheet]
  const of = color ?? '#00665e'
  host.style.setProperty('--of', of)
  host.style.setProperty('--on', lettersOn(of))
  // another agent of this page has its button there already
  host.style.setProperty('--up', `${shown.indexOf(me) * 68}px`)
  // the words of an Arabic or a Hebrew website run the other way, and ours do not
  Object.assign(host, { lang: language, dir: 'ltr' })

  const side = script?.dataset.side === 'left' ? ' left' : ''
  const face = make('span', {}, sign ?? bubble())
  const button = make('button', { type: 'button', className: `open${side}`, ariaLabel: name, ariaExpanded: 'false' }, face)
  const says = make('div', { className: 'says' })
  const box = make('div', { className: `box${side}`, hidden: true, role: 'dialog', ariaLabel: name, tabIndex: -1 }, says)
  const whole = make('i')
  root.append(whole, box, button)

  let frame: HTMLIFrameElement | null = null
  let isReady = false
  let late: ReturnType<typeof setTimeout> | undefined

  /**
   * It begins behind everything else in the body. A program that takes the whole document over when it starts (React 18) throws the page away and
   * draws it again when something stands beside the body that it did not write, and it does not mind what stands at the end of it.
   * With its first talk it goes beside the body: a website that changes its page without loading it again often puts a new body there, a frame that
   * is moved begins anew, and the talk has to go on.
   */
  let isBeside = false
  let isOnTop = false
  let stoodAt = -Infinity
  const stand = (): void => {
    const place = (isBeside ? null : document.body) ?? document.documentElement
    if (host.isConnected || !place) return
    stoodAt = performance.now()
    place.append(host)
    listen()
    if (isOnTop) host.showPopover()
    for (const one of [document.documentElement, document.body]) if (one) away.observe(one, { childList: true })
  }
  // the website took it away together with its page. One that takes away whatever it does not know gets it back once in a second, and not at once without an end
  const away = new MutationObserver(() => {
    if (host.isConnected) return
    const since = performance.now() - stoodAt
    if (since > 1_000) stand()
    else setTimeout(stand, 1_000 - since)
  })
  const goBeside = (): void => {
    if (isBeside || document.readyState !== 'complete') return
    isBeside = true
    const had = root.activeElement as HTMLElement | null
    document.documentElement.append(host)
    had?.focus({ preventScroll: true })
  }
  // where the website moves, filters or turns its whole body, or the whole page, a fixed place is one in the page, and the button is somewhere below
  const sight = new IntersectionObserver(
    ([seen]) => {
      if (seen!.isIntersecting || seen!.boundingClientRect.width === 0 || isOnTop) return
      if (document.readyState !== 'complete') return window.addEventListener('load', lookAgain, { once: true })
      if (!isBeside && !frame) goBeside()
      else if ('showPopover' in host) {
        isOnTop = true
        host.popover = 'manual'
        host.showPopover()
      }
      lookAgain()
    },
    { root: document },
  )
  function lookAgain(): void {
    sight.unobserve(button)
    sight.observe(button)
  }

  const say = (message: WindowMessage['nexgile']): void => frame?.contentWindow?.postMessage({ nexgile: message } satisfies WindowMessage, new URL(page).origin)

  const isAway = (): void => {
    if (isReady || !frame) return
    clearTimeout(late)
    frame.remove()
    frame = null
    says.replaceChildren(
      make('b', { role: 'alert' }, words.away),
      ...(otherWay === null ? [] : [make('p', {}, otherWay)]),
      make('button', { type: 'button', onclick: open }, words.again),
      ...(isPage ? [make('a', { href: page, target: '_blank', rel: 'noopener' }, words.ownPage)] : []),
      make('button', { type: 'button', onclick: close }, words.close),
    )
  }
  function open(): void {
    for (const other of shown) if (other !== me) other.close?.()
    // above the buttons of all agents, and on a telephone over them
    host.style.setProperty('--over', `${shown.length * 68}px`)
    box.hidden = false
    put(button, { ariaExpanded: 'true', ariaLabel: `${name}: ${words.close}` })
    face.replaceChildren('✕')
    if (frame) {
      if (isReady) (frame.focus(), say('opened'))
      return
    }
    goBeside()
    isReady = false
    says.hidden = false
    says.replaceChildren(make('p', { role: 'status' }, words.wait))
    // the button that was pressed there is gone
    if (root.activeElement !== button) box.focus()
    const isDark = matchMedia('(prefers-color-scheme:dark)').matches && /dark/.test(getComputedStyle(document.documentElement).colorScheme)
    const query = new URLSearchParams({ door: 'window', site: location.origin, language, look: isDark ? 'dark' : 'light', ...(script?.dataset.shared !== undefined && { shared: '' }) })
    frame = make('iframe', { title: name, hidden: true, referrerPolicy: 'origin', src: `${page}?${query}` })
    // the page of the talk has said that it is there before it is loaded: whatever else has loaded here is a page of the browser about a mistake
    frame.onload = () => setTimeout(isAway, 1_000)
    late = setTimeout(isAway, AWAY_AFTER_MS)
    box.append(frame)
  }
  /**
   * The keyboard of a telephone lies over the website, and so over the lower half of the window: over the field of the talk and the button that sends. What is left above it is the
   * room of the window then. A page can ask Chrome for a lower window instead (`interactive-widget`), but this one is not ours, and an iPhone does not know the word.
   */
  function standAbove(): void {
    const seen = window.visualViewport
    if (!seen) return
    // what two fingers have made larger is no keyboard
    const isOver = !box.hidden && root.activeElement === frame && seen.scale < 1.02 && matchMedia('(pointer:coarse)').matches
    const lies = isOver ? whole.getBoundingClientRect().height - seen.height : 0
    const [top, below] = lies < LEAST_KEYBOARD ? [0, 0] : [seen.offsetTop, Math.max(0, lies - seen.offsetTop)]
    host.style.setProperty('--top', `${Math.round(top)}px`)
    host.style.setProperty('--below', `${Math.round(below)}px`)
  }
  function hide(): void {
    box.hidden = true
    standAbove()
    put(button, { ariaExpanded: 'false', ariaLabel: name })
    face.replaceChildren(sign ?? bubble())
  }
  function close(): void {
    hide()
    button.focus()
  }
  me.close = hide
  const toggle = (): void => (box.hidden ? open() : close())
  /** What is pressed here is nothing to the website: no Escape for its menu, no Space for its slides, no dialog that takes the keyboard back. */
  const keep = (event: Event): void => {
    event.stopPropagation()
    if (event.type === 'keydown' && (event as KeyboardEvent).key === 'Escape' && !box.hidden) close()
  }
  const hear = ({ source, origin, data }: MessageEvent<Partial<WindowMessage> | null>): void => {
    if (!frame || source !== frame.contentWindow || origin !== new URL(page).origin) return
    if (data?.nexgile === 'close') close()
    if (data?.nexgile !== 'ready') return
    isReady = true
    clearTimeout(late)
    says.hidden = true
    frame.hidden = false
    if (!box.hidden) (frame.focus(), say('opened'))
  }
  // once more with each new page: one that the website writes anew (`document.write`) takes the ears of everything in it
  function listen(): void {
    button.onclick = toggle
    for (const kind of ['keydown', 'keyup', 'keypress', 'focusin', 'focusout']) root.addEventListener(kind, keep)
    window.addEventListener('message', hear)
    for (const kind of ['resize', 'scroll']) window.visualViewport?.addEventListener(kind, standAbove)
  }

  away.observe(document, { childList: true })
  stand()
  sight.observe(button)
}

if (!shown.some((one) => one.page === page)) {
  // Chrome 73, Firefox 101, Safari 16.4. An older one cannot draw the page of the talk either, so the website stays as it is without us
  if (!('adoptedStyleSheets' in document)) console.warn(`"${name}" does not open here: this browser is too old.`)
  else if (isMarkedSite(sites, location.origin)) {
    const me: Shown = { page, close: null }
    shown.push(me)
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => show(me), { once: true })
    else show(me)
  } else console.warn(`"${name}" does not open on ${location.origin}. An administrator names the websites that may show it.`)
}
