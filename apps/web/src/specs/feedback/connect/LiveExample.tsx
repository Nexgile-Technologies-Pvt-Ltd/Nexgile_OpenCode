/**
 * The live example of the page Connect (BTN-3): a shop that does not exist, with the released button in it, the very files that a customer's
 * page loads. It follows the settings while they are typed, and a message from it is a test.
 *
 * The page of the shop is an empty frame that this file fills: it has an address of its own (`/basket`), so that the window shows and
 * sends what it would in the customer's application, and nothing of it reaches the app around it.
 *
 * Its window stands open from the start with somebody's words in it, as a picture of what people will see. Until somebody presses **See it
 * live**, or the shop itself, it is `inert` and takes no focus: nobody who came to read the page asked for a window to write in.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { SenderLook } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { exampleAttributes, NO_KEY, RELEASE } from './model'

export interface LiveExampleProps {
  look: SenderLook
  /** The key that a test is sent with; null: there is none yet. */
  formKey: string | null
  /** How often **See it live** was pressed. */
  asked: number
  /** The shop itself was pressed; null: this person only looks. */
  onAsk: (() => void) | null
}

/** A setting that is typed comes letter by letter. */
const SETTLE_MS = 250
const TAG = 'nexgile-feedback'
type Button = HTMLElement & { open(): void }

const watchTheme = (tell: () => void) => {
  const observer = new MutationObserver(tell)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}
const useIsDark = () => useSyncExternalStore(watchTheme, () => document.documentElement.classList.contains('dark'), () => false)

const PAGE = `*{box-sizing:border-box}html{height:100%;background:#fff;color:#1a1c1e;font:14px/1.5 system-ui,sans-serif}html.dark{background:#16191b;color:#e6e9ea}
body{margin:0;padding:18px}header,main{opacity:.6}header{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;font-weight:600}header b{font-size:16px}header span{font-size:12px;line-height:24px}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(max(100px,30%),1fr));gap:12px;margin-top:16px}main div{height:120px;border-radius:8px;background:#eef2f3}.dark main div{background:#23282b}`

/** Where to write, in the window's own shadow root. */
const fieldOf = (frame: HTMLIFrameElement): HTMLTextAreaElement | null => frame.contentDocument?.querySelector('[data-nexgile-window]')?.shadowRoot?.querySelector('textarea') ?? null

/**
 * While the frame is `inert` its window is a picture: it has somebody's words in it, and it leaves the focus where the person has it.
 * (`inert` alone does not do that: a window that opens in such a frame still takes the focus from the page around it.)
 */
function keepAsPicture(frame: HTMLIFrameElement, said: string): void {
  const { HTMLElement: Elements, HTMLDialogElement: Dialogs } = frame.contentWindow as Window & typeof globalThis
  const { focus } = Elements.prototype
  const { showModal } = Dialogs.prototype
  Elements.prototype.focus = function (options) {
    if (!frame.inert) focus.call(this, options)
  }
  Dialogs.prototype.showModal = function () {
    if (frame.inert) this.setAttribute('open', '')
    else showModal.call(this)
  }
  // the window comes some time after `open()`: its script is loaded first
  new MutationObserver(() => {
    const field = frame.inert && fieldOf(frame)
    if (field) field.value = said
  }).observe(frame.contentDocument!.documentElement, { childList: true })
}

/** The shop, and the button's script in it. */
function fill(frame: HTMLIFrameElement, words: { shop: string; basket: string; said: string }, onReady: () => void, onError: () => void): void {
  const page = frame.contentDocument!
  page.open()
  page.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>')
  page.close()
  // the window says and sends the address of the page it is on
  frame.contentWindow!.history.replaceState(null, '', '/basket')
  keepAsPicture(frame, words.said)
  const add = (parent: Node, tag: string, text = '') => {
    const element = page.createElement(tag)
    element.textContent = text
    parent.appendChild(element)
    return element
  }
  page.title = words.shop
  add(page.head, 'style', PAGE)
  const header = add(page.body, 'header')
  add(header, 'b', words.shop)
  add(header, 'span', words.basket)
  const things = add(page.body, 'main')
  for (let n = 0; n < 6; n++) add(things, 'div')
  const name = `feedback-${RELEASE.version}.js`
  const script = page.createElement('script')
  script.crossOrigin = 'anonymous'
  script.integrity = RELEASE.files[name]!
  script.onload = () => {
    // the last error of the shop: what goes along with a message is shown with one
    frame.contentWindow!.dispatchEvent(new ErrorEvent('error', { message: 'TypeError: basket.items is undefined', filename: `${window.location.origin}/basket.js`, lineno: 214, colno: 9 }))
    onReady()
  }
  script.onerror = onError
  script.src = `/button/${name}`
  page.head.appendChild(script)
}

export function LiveExample({ look, formKey, asked, onAsk }: LiveExampleProps) {
  const { t, i18n } = useTranslation()
  const frame = useRef<HTMLIFrameElement>(null)
  const isDark = useIsDark()
  const [load, setLoad] = useState<{ is: 'loading' | 'ready' | 'broken'; times: number }>({ is: 'loading', times: 0 })
  const [isLive, setIsLive] = useState(false)
  const answered = useRef(asked)
  const drawn = useRef('')

  const words = { shop: t('specs.feedback.connect.example.shop'), basket: t('specs.feedback.connect.example.basket'), said: t('specs.feedback.connect.example.said') }
  const latest = useRef(words)
  latest.current = words
  useEffect(() => {
    if (!frame.current) return
    drawn.current = ''
    let isHere = true
    fill(frame.current, latest.current, () => isHere && setLoad((is) => ({ ...is, is: 'ready' })), () => isHere && setLoad((is) => ({ ...is, is: 'broken' })))
    return () => {
      isHere = false
    }
  }, [load.times, i18n.language])

  const attributes = JSON.stringify([['form', formKey ?? NO_KEY], ['test', 'on'], ['version', '4.12'], ...exampleAttributes(look)])
  const wanted = `${attributes} ${isDark} ${i18n.language}`
  // before the browser looks who has the focus: a frame that is still inert takes none
  useLayoutEffect(() => {
    if (load.is !== 'ready') return
    const there = frame.current
    const page = there?.contentDocument
    if (!there || !page) return
    const isAsked = asked !== answered.current
    answered.current = asked
    const draw = () => {
      drawn.current = wanted
      page.documentElement.lang = i18n.language
      page.documentElement.className = isDark ? 'dark' : ''
      page.querySelector(TAG)?.remove()
      const button = page.createElement(TAG) as Button
      for (const [name, value] of JSON.parse(attributes) as Array<[string, string]>) button.setAttribute(name, value)
      page.body.appendChild(button)
      button.open()
    }
    if (isAsked) {
      const wasLive = !there.inert
      there.inert = false
      setIsLive(true)
      // the words of the picture are nobody's: who writes begins with an empty field
      if (wasLive && drawn.current === wanted) page.querySelector<Button>(TAG)?.open()
      else draw()
      there.scrollIntoView({ block: 'nearest' })
      there.contentWindow!.focus()
      fieldOf(there)?.focus()
      return
    }
    if (drawn.current === wanted) return
    there.inert = true
    setIsLive(false)
    if (drawn.current === '') return draw()
    const soon = setTimeout(draw, SETTLE_MS)
    return () => clearTimeout(soon)
  }, [load.is, attributes, wanted, isDark, asked, i18n.language])

  return (
    <div
      role="group"
      aria-label={t('specs.feedback.connect.example.label')}
      className={`flex min-w-0 flex-col rounded-2xl bg-accent-tint p-3 @4xl:p-6 ${onAsk && !isLive ? 'cursor-pointer' : ''}`}
      onClick={onAsk && !isLive ? onAsk : undefined}
      data-connect-example={isLive ? 'live' : 'picture'}
    >
      {load.is === 'broken' && (
        <div className="flex flex-col items-start gap-2 pb-3">
          <Notice>{t('specs.feedback.connect.example.broken')}</Notice>
          <SecondaryButton onClick={() => setLoad(({ times }) => ({ is: 'loading', times: times + 1 }))}>{t('specs.project.retry')}</SecondaryButton>
        </div>
      )}
      <iframe ref={frame} title={t('specs.feedback.connect.example.title')} className="h-[min(44rem,calc(100dvh-14rem))] min-h-[32rem] w-full rounded-xl border-0 bg-raised" />
    </div>
  )
}
