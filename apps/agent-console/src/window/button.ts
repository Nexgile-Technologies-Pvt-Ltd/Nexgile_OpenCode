/**
 * The line of script on the website of a company (#2177, docs/agents/public-agents.md): a button that opens the talk with an agent in a window.
 *
 *   <script async src="https://agents.example/talk/shop/help/window.js"></script>
 *
 * It is a guest there, so it waits until the page stands, writes nothing down in the browser, asks for nothing before somebody presses the button,
 * and shows itself only where the administrator has allowed it. The talk is a page of the Runtime in a frame: the website cannot read it, and
 * the talk cannot read the website. It holds to the strictest policies: no style and no script in the document, and no HTML made from a text.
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
:host{all:initial!important}
@media print{:host{display:none!important}}
*{box-sizing:border-box;margin:0}
[hidden]{display:none!important}
.open,.box{position:fixed;z-index:2147483000;inset-inline-end:max(20px,env(safe-area-inset-right));font:400 15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
.left{inset-inline:max(20px,env(safe-area-inset-left)) auto}
.open{bottom:calc(max(20px,env(safe-area-inset-bottom)) + var(--up));display:flex;align-items:center;justify-content:center;min-width:56px;max-width:calc(100vw - 40px);height:56px;padding:0 18px;border:1px solid var(--on);border-radius:28px;background:var(--of);color:var(--on);font-size:18px;font-weight:600;cursor:pointer;box-shadow:0 4px 16px rgb(0 0 0/.25)}
.open span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.open svg{width:26px;height:26px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
button:focus-visible,a:focus-visible{outline:3px solid var(--of);outline-offset:3px;box-shadow:0 0 0 3px #fff}
.box{bottom:calc(max(20px,env(safe-area-inset-bottom)) + var(--up) + 68px);display:flex;flex-direction:column;width:384px;max-width:calc(100vw - 40px);height:min(640px,calc(100vh - 108px - var(--up)));height:min(640px,calc(100dvh - 108px - var(--up)));overflow:hidden;border:1px solid #c4cbcf;border-radius:14px;background:#fff;color:#17191b;box-shadow:0 8px 32px rgb(0 0 0/.28)}
iframe{flex:1;width:100%;min-height:0;border:0;background:#fff}
.says{flex:1;display:flex;flex-direction:column;justify-content:center;gap:12px;padding:24px;overflow:auto;overflow-wrap:anywhere;text-align:start;white-space:pre-line}
.says b{font-weight:600}
.says a,.says button{align-self:flex-start;min-height:44px;padding:10px 16px;border:1px solid #6f787c;border-radius:9px;background:#fff;color:#17191b;font:inherit;font-weight:500;text-decoration:none;cursor:pointer}
@media (max-width:480px),(max-height:480px){.box{inset:0;width:auto;max-width:none;height:auto;border:0;border-radius:0}.box:not([hidden])~.open{display:none}}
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
  root.append(box, button)

  let frame: HTMLIFrameElement | null = null
  let isReady = false
  let late: ReturnType<typeof setTimeout> | undefined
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
    box.hidden = false
    put(button, { ariaExpanded: 'true', ariaLabel: `${name}: ${words.close}` })
    face.replaceChildren('✕')
    if (frame) {
      if (isReady) (frame.focus(), say('opened'))
      return
    }
    isReady = false
    says.hidden = false
    says.replaceChildren(make('p', { role: 'status' }, words.wait))
    // the button that was pressed there is gone
    if (root.activeElement !== button) box.focus()
    const isDark = matchMedia('(prefers-color-scheme:dark)').matches && /dark/.test(getComputedStyle(document.documentElement).colorScheme)
    const query = new URLSearchParams({ door: 'window', site: location.origin, language, look: isDark ? 'dark' : 'light' })
    frame = make('iframe', { title: name, hidden: true, referrerPolicy: 'origin', src: `${page}?${query}` })
    // the page of the talk has said that it is there before it is loaded: whatever else has loaded here is a page of the browser about a mistake
    frame.onload = () => setTimeout(isAway, 1_000)
    late = setTimeout(isAway, AWAY_AFTER_MS)
    box.append(frame)
  }
  function hide(): void {
    box.hidden = true
    put(button, { ariaExpanded: 'false', ariaLabel: name })
    face.replaceChildren(sign ?? bubble())
  }
  function close(): void {
    hide()
    button.focus()
  }
  me.close = hide
  button.onclick = () => (box.hidden ? open() : close())
  root.addEventListener('keydown', (event) => {
    if ((event as KeyboardEvent).key === 'Escape' && !box.hidden) close()
  })
  window.addEventListener('message', ({ source, origin, data }: MessageEvent<Partial<WindowMessage> | null>) => {
    if (!frame || source !== frame.contentWindow || origin !== new URL(page).origin) return
    if (data?.nexgile === 'close') close()
    if (data?.nexgile !== 'ready') return
    isReady = true
    clearTimeout(late)
    says.hidden = true
    frame.hidden = false
    if (!box.hidden) (frame.focus(), say('opened'))
  })

  // beside the body and not in it: a website that changes its page without loading it again often puts a new body there, and the talk goes on
  document.documentElement.append(host)
  new MutationObserver(() => {
    if (!host.isConnected) document.documentElement.append(host)
  }).observe(document.documentElement, { childList: true })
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
