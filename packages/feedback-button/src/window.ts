/**
 * The second file, `window-<version>.js` (BTN-2): the window, loaded when the button is pressed for the first time.
 *
 * - "Tell us what happened": the words, a picture of the page when the person asks for one, an email address if they may be
 *   asked back, and in one line what else is sent. "See it" shows exactly that: the very text that goes to the service, from
 *   which each part can be taken out, and the picture itself, on which anything can be covered.
 * - It is a modal `<dialog>` in a shadow root of its own at the end of the document, so it lies above everything, the focus
 *   stays in it, Escape closes it, and neither the page's styles nor its keyboard shortcuts reach it.
 * - What was written stays until it was sent, also when the window is closed. It is in memory only: nothing is stored, and a
 *   page that is loaded again begins anew.
 */
import { deviceName, pageAddress, pageErrors, pictureName } from './collect.ts'
import { hexOf, luminance, OUR_COLOR, textOn } from './color.ts'
import { addStyles, h, icon } from './dom.ts'
import { fileOf, paintOver, randomId, takePicture } from './picture.ts'
import type { Box } from './secrets.ts'
import { sendMessage, type Outcome } from './send.ts'
import type { FeedbackWindow, WindowEnv } from './settings.ts'
import { STYLES } from './styles.ts'
import { en, type Words } from './words.ts'

const MOST_TEXT = 4000
const CLOSE = 'M18 6 6 18M6 6l12 12'
const CAMERA = 'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3zM12 10a3 3 0 1 0 0 6 3 3 0 0 0 0-6'
const INFO = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20M12 16v-4M12 8h.01'
/** Something to see: more than spaces and characters without a shape. */
const VISIBLE = /[^\p{Cc}\p{Cf}\p{Z}]/u
/** What comes along when something is copied out of a terminal, and what the service refuses. */
const CONTROLS = /[\0-\x08\v\f\x0e-\x1f\x7f]/g
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface Picture {
  /** The page without what was covered by itself. It never leaves the window; `file` does, with the person's own covers. */
  page: HTMLCanvasElement
  covers: Box[]
  shown: HTMLCanvasElement
  file: Blob
}
/** What goes along with the words, as it was when the window opened. */
interface Facts {
  page: string
  device: string
  language: string
  version: string
  person: string
  errors: { message: string; place?: string }[]
}
type Fact = keyof Facts
const FACTS: readonly Fact[] = ['page', 'device', 'language', 'version', 'person', 'errors']

/** A dark window on a dark page: what its background says, not only what the person's system would like. */
function isDark(theme: string): boolean {
  if (theme) return theme === 'dark'
  for (const element of [document.body, document.documentElement]) {
    const color = getComputedStyle(element).backgroundColor
    if (!/^(?:transparent|rgba\(.*, 0\))$/.test(color)) return luminance(hexOf(color)) < 0.18
  }
  return getComputedStyle(document.documentElement).colorScheme.includes('dark') && matchMedia('(prefers-color-scheme: dark)').matches
}

function makeWindow(env: WindowEnv): FeedbackWindow {
  let text = ''
  let email = ''
  let picture: Picture | null = null
  let facts: Facts
  const left = new Set<Fact>()
  /**
   * The message that was tried last, and its id: the same again is the same message. Also with another picture, or with none:
   * after the words arrived and the picture did not, it must not come a second time.
   */
  let tried = { content: '', id: '' }
  let busy: '' | 'sending' | 'picture' = ''
  let problem: { words: string; field?: 'text' | 'email'; canAgain?: boolean; hasForm?: boolean } | null = null

  const host = h('div', { 'data-nexgile-window': '' })
  const root = host.attachShadow({ mode: 'open' })
  addStyles(root, STYLES, env.nonce)
  let dialog: HTMLDialogElement | null = null
  let keysOfCanvas: ((event: KeyboardEvent) => void) | undefined
  /**
   * The page's own shortcuts are not for what is typed in here: for the page every key goes to a `<div>`, so "s" would save. It is
   * stopped before the page's listeners, those that listen first (`capture`) too. What the browser does with a key goes on.
   */
  const keepKeys = (event: Event) => {
    const [target] = event.composedPath()
    if (!dialog || !(target instanceof Node) || !dialog.contains(target)) return
    event.stopPropagation()
    if (event.type !== 'keydown') return
    const { key, repeat, isComposing, ctrlKey, metaKey } = event as KeyboardEvent
    if (target instanceof HTMLCanvasElement) keysOfCanvas?.(event as KeyboardEvent)
    // Enter sends from the last field, as in every form; from the words, where it begins a line, it needs Ctrl or ⌘
    else if (key === 'Enter' && !repeat && !isComposing && (target instanceof HTMLInputElement || (target instanceof HTMLTextAreaElement && (ctrlKey || metaKey)))) {
      event.preventDefault()
      void send()
    }
  }
  const KEYS = ['keydown', 'keyup', 'keypress']
  let t: Words = en
  /** Among words that are read from right to left, what is filled in keeps its own direction. */
  const fill = (words: string, x: string | number) => words.replace(/\{\w+\}/, () => alone(String(x)))
  const alone = (words: string) => (dialog?.dir === 'rtl' ? `\u2068${words}\u2069` : words)

  // ---- the message ----

  const nameOf = ({ file }: Picture) => `${pictureName(location.pathname)}.${file.type === 'image/png' ? 'png' : 'jpg'}`
  const has = (fact: Fact) => facts[fact].length > 0 && !left.has(fact)
  /** The very text that is sent, and that "See it" shows. */
  const body = (): string => {
    const content = {
      text: text.replace(CONTROLS, ' '),
      ...(email.trim() ? { email: email.trim(), agreed: true } : {}),
      ...Object.fromEntries(FACTS.filter(has).map((fact) => [fact, facts[fact]])),
      // (React writes `test={false}` as a word)
      ...(/^(?:|off|false)$/.test(env.setting('test')) ? {} : { test: true }),
    }
    const said = JSON.stringify(content)
    if (said !== tried.content) tried = { content: said, id: randomId() }
    return JSON.stringify({ id: tried.id, ...content, ...(picture ? { picture: { name: nameOf(picture), contentType: picture.file.type, sizeBytes: picture.file.size } } : {}) }, null, 2)
  }
  const alsoSent = (): string => {
    const parts = {
      page: fill(t.partPage, facts.page.replace(/^https?:\/\/[^/]+/, '')),
      device: alone(facts.device.split(', ')[0]!),
      version: fill(t.partVersion, facts.version),
      language: fill(t.partLanguage, facts.language),
      person: t.partPerson,
      errors: facts.errors.length === 1 ? t.oneError : fill(t.errors, facts.errors.length),
    }
    const said = (['page', 'device', 'version', 'language', 'person', 'errors'] as const).filter(has).map((fact) => parts[fact])
    return said.length ? fill(t.also, said.join(', ')) : t.nothingElse
  }

  // ---- what is shown ----

  const show = (focus: string, wide: boolean, ...inside: (Node | null | false | undefined)[]) => {
    if (!dialog) return
    const panel = h('div', { class: wide ? 'panel wide' : 'panel' }, ...inside)
    dialog.querySelector('.panel')?.remove()
    dialog.append(panel)
    panel.querySelector<HTMLElement>(focus)?.focus()
  }
  const button = (words: string, press: () => void, props: Record<string, unknown> = {}, ...before: Node[]) => h('button', { type: 'button', onclick: press, ...props }, ...before, words)
  const heading = (words: string, ...after: Node[]) => h('div', { class: 'row' }, h('h2', { id: 'title', class: 'grow', tabindex: -1, text: words }), ...after)
  const closer = () => h('button', { type: 'button', class: 'plain', 'aria-label': t.close, onclick: close }, icon(CLOSE))
  const small = (canvas: HTMLCanvasElement) => {
    const copy = h('canvas', { class: 'small', width: 148, height: 96, 'aria-hidden': 'true' })
    const by = Math.max(148 / canvas.width, 96 / canvas.height)
    copy.getContext('2d')!.drawImage(canvas, 0, 0, canvas.width * by, canvas.height * by)
    return copy
  }
  const alert = () =>
    problem && [
      h('p', { class: 'bad', role: 'alert', id: 'problem', text: problem.words }),
      problem.hasForm && /^https?:\/\//i.test(env.setting('link')) && h('a', { class: 'link', href: env.setting('link'), target: '_blank', rel: 'noopener noreferrer', text: t.form }),
    ]

  function showForm(focus = 'textarea'): void {
    const wrong = (field: string) => (problem?.field === field ? { 'aria-invalid': 'true', 'aria-describedby': 'problem' } : {})
    // what is added while the message is on its way would not be in it, and would go with the fields once it has arrived
    const isKept = { readonly: busy === 'sending' }
    const words = h('textarea', { rows: 3, maxlength: MOST_TEXT, 'aria-labelledby': 'title', 'aria-required': 'true', dir: 'auto', oninput: () => (text = words.value), ...isKept, ...wrong('text') })
    words.value = text
    const address = h('input', { type: 'email', autocomplete: 'email', maxlength: 254, enterkeyhint: 'send', placeholder: t.email, 'aria-label': t.email, oninput: () => (email = address.value), ...isKept, ...wrong('email') })
    address.value = email
    const wait = busy ? { 'aria-disabled': 'true' } : {}
    show(
      focus,
      false,
      heading(env.setting('heading') || t.title, closer()),
      words,
      picture
        ? h('div', { class: 'row' }, small(picture.shown), h('div', { class: 'grow' }, h('b', { text: nameOf(picture) }), h('p', { class: 'quiet', text: t.picture }), button(t.cover, showCover, { class: 'link', id: 'cover' })), h('button', { type: 'button', class: 'plain', 'aria-label': t.removePicture, onclick: removePicture, ...wait }, icon(CLOSE)))
        : env.setting('picture') !== 'off' && h('div', {}, button(busy === 'picture' ? t.making : t.picture, () => void addPicture(), { id: 'picture', ...wait }, icon(CAMERA))),
      h('p', { class: 'quiet' }, icon(INFO, 13), ` ${alsoSent()} `, button(t.see, showAll, { class: 'link', id: 'see' })),
      ...(alert() || []),
      // (the words of the field a second time, unseen, make it as wide as they are: the button goes below when both do not fit)
      h('div', { class: 'row mail' }, h('div', { class: 'grow' }, h('span', { 'aria-hidden': 'true', text: t.email }), address), button(busy === 'sending' ? t.sending : problem?.canAgain ? t.again : t.send, () => void send(), { class: 'send', id: 'send', ...wait })),
      h('p', { role: 'status', class: 'quiet', text: busy === 'sending' ? t.sending : busy === 'picture' ? t.making : '' }),
    )
  }

  /** "See it": every part with its value, and below the text and the picture as they are sent. */
  function showAll(): void {
    const names: Record<Fact, string> = { page: t.page, device: t.device, language: t.language, version: t.version, person: t.person, errors: t.errorsTitle }
    const line = (fact: Fact) => {
      const isOut = left.has(fact)
      const value = facts[fact]
      const change = () => {
        if (isOut) left.delete(fact)
        else left.add(fact)
        showAll()
        dialog?.querySelector<HTMLElement>(`#take-${fact}`)?.focus()
      }
      return h('li', { class: isOut && 'out' }, h('div', {}, h('b', { text: names[fact] }), ...(typeof value === 'string' ? [value] : value.map((error) => [error.message, error.place].filter(Boolean).join(' · '))).map((words) => h('p', { class: 'quiet' }, h('bdi', { text: words })))), button(isOut ? t.putBack : t.takeOut, change, { id: `take-${fact}`, 'aria-label': `${isOut ? t.putBack : t.takeOut}: ${names[fact]}` }))
    }
    show(
      'h2',
      true,
      heading(t.seeTitle, button(t.back, () => showForm('#see'), { id: 'back' })),
      h('p', { text: t.seeText }),
      h('ul', {}, ...FACTS.filter((fact) => facts[fact].length).map(line)),
      h('pre', { tabindex: 0, role: 'region', 'aria-label': t.seeTitle, text: body() }),
      picture && copyOf(picture.shown),
    )
  }

  function copyOf(canvas: HTMLCanvasElement): HTMLCanvasElement {
    const copy = h('canvas', { width: canvas.width, height: canvas.height, role: 'img', 'aria-label': t.picture })
    copy.getContext('2d')!.drawImage(canvas, 0, 0)
    return copy
  }

  /** Covering by hand: a box drawn with the mouse or a finger, two corners pressed one after the other, or the keyboard. */
  function showCover(): void {
    if (!picture || busy) return
    const { page, covers } = picture
    const canvas = h('canvas', { width: page.width, height: page.height, tabindex: 0, role: 'application', 'aria-label': `${t.coverTitle}. ${t.coverText}` })
    const box = h('div', { class: 'mark', hidden: true })
    const point = h('div', { class: 'point', hidden: true })
    let corner: { x: number; y: number } | null = null
    let at = { x: 0.5, y: 0.5 }
    const paint = () => {
      canvas.getContext('2d')!.drawImage(page, 0, 0)
      paintOver(canvas, covers)
    }
    const place = () => {
      const other = corner ?? at
      box.hidden = !corner
      Object.assign(box.style, { left: `${Math.min(at.x, other.x) * 100}%`, top: `${Math.min(at.y, other.y) * 100}%`, width: `${Math.abs(at.x - other.x) * 100}%`, height: `${Math.abs(at.y - other.y) * 100}%` })
      Object.assign(point.style, { left: `${at.x * 100}%`, top: `${at.y * 100}%` })
    }
    const finish = () => {
      if (corner && (corner.x !== at.x || corner.y !== at.y)) {
        covers.push({ x: Math.min(at.x, corner.x) * page.width, y: Math.min(at.y, corner.y) * page.height, width: Math.abs(at.x - corner.x) * page.width, height: Math.abs(at.y - corner.y) * page.height })
        corner = null
        paint()
      } else corner = corner ? null : at
      place()
    }
    const where = (event: PointerEvent) => {
      const area = canvas.getBoundingClientRect()
      const part = (value: number) => Math.min(1, Math.max(0, value))
      return { x: part((event.clientX - area.x) / area.width), y: part((event.clientY - area.y) / area.height) }
    }
    let down: { x: number; y: number } | null = null
    canvas.addEventListener('pointerdown', (event) => {
      canvas.setPointerCapture(event.pointerId)
      at = where(event)
      down = { x: event.clientX, y: event.clientY }
      finish()
    })
    canvas.addEventListener('pointermove', (event) => {
      if (!corner) return
      at = where(event)
      place()
    })
    canvas.addEventListener('pointerup', (event) => {
      const moved = down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6
      down = null
      if (moved && corner) {
        at = where(event)
        finish()
      }
    })
    keysOfCanvas = (event) => {
      const step = event.shiftKey ? 0.005 : 0.025
      const x = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
      const y = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
      if (event.key === 'Enter' || event.key === ' ') finish()
      else if (!x && !y) return
      else at = { x: Math.min(1, Math.max(0, at.x + x)), y: Math.min(1, Math.max(0, at.y + y)) }
      event.preventDefault()
      point.hidden = false
      place()
    }
    const undo = () => {
      if (corner) corner = null
      else covers.pop()
      paint()
      place()
    }
    const done = async () => {
      const file = await fileOf(paper()).catch(() => null)
      if (file && picture) Object.assign(picture, { shown: paper(), file })
      else picture = null
      showForm('#cover')
    }
    const paper = () => {
      const copy = copyOf(page)
      paintOver(copy, covers)
      return copy
    }
    paint()
    show('canvas', true, heading(t.coverTitle, button(t.undo, undo, { id: 'undo' }), button(t.done, () => void done(), { class: 'send', id: 'done' })), h('p', { class: 'quiet', text: t.coverText }), h('div', { class: 'paper' }, canvas, box, point))
  }

  function showThanks(): void {
    show('h2', false, heading(t.thanks), h('div', { class: 'row' }, button(t.close, close, { class: 'send', id: 'close' })))
    dialog?.querySelector('h2')?.setAttribute('role', 'status')
  }

  // ---- what it does ----

  async function addPicture(): Promise<void> {
    if (busy) return
    busy = 'picture'
    problem = null
    showForm('#picture')
    const mine = dialog
    try {
      dialog?.classList.add('shooting')
      // the browser paints the page without our window first
      await new Promise((next) => requestAnimationFrame(() => setTimeout(next)))
      const page = await takePicture({ customers: env.setting('private'), how: env.setting('picture'), host, isOurs: (element) => element.localName === 'nexgile-feedback' })
      picture = { page, covers: [], shown: page, file: await fileOf(page) }
    } catch (error) {
      // for the people who build the page: a wrong selector in `private`, or a script that changed what we need
      console.warn('nexgile-feedback: no picture.', error)
      problem = { words: t.noPicture }
    }
    busy = ''
    if (mine !== dialog) {
      // closed meanwhile, and perhaps opened again: they did not wait for it
      picture = null
      if (dialog) showForm()
      return
    }
    dialog?.classList.remove('shooting')
    showForm(picture ? '#cover' : '#picture')
  }

  function removePicture(): void {
    if (busy) return
    picture = null
    showForm('#picture')
  }

  async function send(): Promise<void> {
    if (busy) return
    problem = !VISIBLE.test(text) ? { words: t.empty, field: 'text' } : email.trim() && !EMAIL.test(email.trim()) ? { words: t.wrongEmail, field: 'email' } : null
    if (problem) return showForm(problem.field === 'text' ? 'textarea' : 'input')
    busy = 'sending'
    const message = body()
    const file = picture ? picture.file : null
    showForm('#send')
    const outcome = await sendMessage({ server: env.server(), form: env.setting('form'), body: message, picture: file, script: env.script })
    busy = ''
    problem = problemOf(outcome)
    if (outcome.is === 'sent') {
      text = email = ''
      picture = null
      left.clear()
      tried = { content: '', id: '' }
      showThanks()
    } else if (dialog) showForm(problem?.field ? 'input' : '#send')
    // closed while it was on its way: they believe that it has arrived
    else env.unsent()
  }

  function problemOf(outcome: Outcome): typeof problem {
    switch (outcome.is) {
      case 'sent':
        return null
      case 'email':
        return { words: t.wrongEmail, field: 'email' }
      case 'tooMany':
        return { words: fill(t.tooMany, outcome.minutes), canAgain: true, hasForm: true }
      case 'half':
        return { words: t.halfThanks, canAgain: true }
      case 'offline':
        return { words: t.offline, canAgain: true }
      default:
        return { words: t.off, canAgain: true, hasForm: true }
    }
  }

  function open(): void {
    if (dialog) return
    const language = env.language()
    t = { ...en, ...env.words() }
    const accent = hexOf(env.setting('color'))
    facts = {
      page: pageAddress(location),
      device: deviceName(navigator.userAgent, navigator.maxTouchPoints, innerWidth, innerHeight),
      language: (document.documentElement.lang || navigator.language).slice(0, 35),
      version: env.setting('version').slice(0, 100),
      person: env.setting('person').slice(0, 100),
      errors: pageErrors(env.errors),
    }
    const dark = isDark(env.setting('theme'))
    dialog = h('dialog', { class: [env.setting('position'), dark && 'dark'].filter(Boolean).join(' '), lang: language, dir: language === 'ar' ? 'rtl' : 'ltr', 'aria-labelledby': 'title', onclose: closed })
    const color = dark && accent === OUR_COLOR ? '#2dd4bf' : accent
    dialog.style.setProperty('--a', color)
    dialog.style.setProperty('--o', textOn(color))
    for (const type of KEYS) window.addEventListener(type, keepKeys, true)
    // the page's "a press outside closes it" is not for what happens in here
    for (const type of ['click', 'mousedown', 'pointerdown', 'touchstart', 'focusin', 'focusout', 'paste', 'copy', 'cut']) dialog.addEventListener(type, (event) => event.stopPropagation())
    dialog.addEventListener('mousedown', (event) => {
      if (event.target === dialog) event.preventDefault()
    })
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog && !busy) close()
    })
    root.append(dialog)
    document.documentElement.append(host)
    dialog.showModal()
    env.hide(true)
    showForm()
  }

  function close(): void {
    dialog?.close()
    // its event comes later, and the window may be opened again before
    closed()
  }

  function closed(event?: Event): void {
    if (!dialog || (event && event.target !== dialog)) return
    dialog.remove()
    dialog = null
    host.remove()
    for (const type of KEYS) window.removeEventListener(type, keepKeys, true)
    env.hide(false)
  }

  return { show: open, close }
}

const api = (window as unknown as { NexgileFeedback?: { window?: typeof makeWindow } }).NexgileFeedback
if (api) api.window = makeWindow
