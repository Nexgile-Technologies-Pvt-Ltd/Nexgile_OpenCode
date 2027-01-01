/**
 * Signing in with a test account without a model (SHW-9, #2347; docs/cloud/browser-sign-ins.md): what a page asks of whoever signs in, and a
 * program that gives it. It knows the usual ways: a user name and a password on one page or on two, and the code of an authenticator app after it.
 * A page that asks anything else (a picture, a message to a phone, a sign-in at another company) is for a person: the program says so and stops.
 *
 * It types each value once. A password that the page does not take is not typed a second time, so that no account gets locked; a code is tried
 * once more, because the one before may have been used in the same half minute.
 *
 * Nothing that it types is in an error, a log or a result: what goes wrong is one of a few words.
 */
import type { Frame, Page, Request } from 'playwright-core'
import { totpCode } from '@nexgile/shared/config/browser-test-accounts'

export interface SignInValues {
  /** Its user name or its email address. */
  user: string
  password: string
  /** The key of its codes. */
  authenticator?: string | undefined
}

/** No fields for it on the page; not let in; a further question; the page did not open. As `BROWSER_RENEW_PROBLEMS` of the platform. */
export type SignInProblem = 'no_form' | 'not_let_in' | 'asks_more' | 'not_open'
export type SignInResult = { is: 'done' } | { is: 'failed'; why: SignInProblem }

/** What one frame of a page asks; each number is the place in `document.querySelectorAll('input')`, or null. */
interface Asked {
  password: number | null
  user: number | null
  code: number | null
  /** The place among `button, input[type=submit], a, [role=button]` of what sends it, or of a plain "Sign in". */
  button: number | null
  link: number | null
  /** A picture to look at, a box "I am no robot". */
  riddle: boolean
  /** It has a field for something else, to fill in and send. */
  other: boolean
  /** The page is about signing in: its address or its title says so. */
  named: boolean
}

/** Words of an address that belongs to signing in or out, as whole pieces of its path. */
const SIGN_IN_PATH = /(?:^|[/_.-])(?:log[-_]?in|sign[-_]?in|sign[-_]?on|sso|sessions?\/new|anmelden|anmeldung|einloggen|connexion|iniciar-sesion|entrar)(?:$|[/_.-])/i
const SIGN_OUT_PATH = /(?:^|[/_.-])(?:log[-_]?out|sign[-_]?out|sign[-_]?off|abmelden|ausloggen|deconnexion|cerrar-sesion|sair)(?:$|[/_.-])/i

const pathOf = (url: string): string | null => {
  try {
    return new URL(url).pathname
  } catch {
    return null
  }
}
/** Whether an address is the page where one signs in. */
export const isSignInAddress = (url: string): boolean => SIGN_IN_PATH.test(pathOf(url) ?? '')
/** Whether an address signs whoever opens it out. */
export const isSignOutAddress = (url: string): boolean => SIGN_OUT_PATH.test(pathOf(url) ?? '')

const LOOK = `(() => {
  const seen = el => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== 'hidden' && !el.disabled && !el.readOnly }
  const inputs = [...document.querySelectorAll('input')]
  const about = el => [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('autocomplete'), ...[...(el.labels || [])].map(l => l.textContent)].filter(Boolean).join(' ').slice(0, 400)
  const kind = el => (el.getAttribute('type') || 'text').toLowerCase()
  const texts = inputs.filter(el => ['text', 'email', 'tel', 'number', 'password', 'url'].includes(kind(el)) && seen(el))
  const says = (el, word) => (el.getAttribute('autocomplete') || '').toLowerCase().split(/\\s+/).includes(word)
  const isCode = el => says(el, 'one-time-code') || /\\b(?:otp|totp|mfa|2fa|passcode)\\b|two.?factor|one.?time|authenticator|verification.?code|security.?code|einmal|best(?:ae|ä)tigungscode/i.test(about(el)) || (/\\bcode\\b/i.test(about(el)) && (el.inputMode === 'numeric' || el.maxLength === 6 || el.maxLength === 1))
  const code = texts.find(el => isCode(el) && !says(el, 'current-password')) || null
  const passwords = texts.filter(el => kind(el) === 'password' && el !== code && !says(el, 'new-password'))
  const isNew = texts.filter(el => kind(el) === 'password' && el !== code).length !== 1
  const password = !isNew && passwords.length === 1 ? passwords[0] : null
  const names = texts.filter(el => kind(el) !== 'password' && el !== code)
  const isUser = el => says(el, 'username') || says(el, 'email') || kind(el) === 'email' || /user|login|e-?mail|account|benutzer|kennung|identifier|identifiant|usuario/i.test(about(el))
  const before = password ? names.filter(el => el.form === password.form && (password.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING)) : []
  const user = password ? before.filter(isUser).pop() || before.pop() || null : names.find(isUser) || null
  const buttons = [...document.querySelectorAll('button, input[type=submit], a, [role=button]')]
  const words = el => (el.textContent || el.value || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim()
  const field = code || password || user
  const button = field ? buttons.find(el => seen(el) && el.tagName !== 'A' && (el.type === 'submit' || !el.type) && el.form && el.form === field.form)
    || buttons.find(el => seen(el) && el.tagName !== 'A' && /^(?:sign in|log ?in|next|continue|verify|submit|anmelden|einloggen|weiter|best(?:ä|ae)tigen)$/i.test(words(el))) || null : null
  const link = buttons.find(el => seen(el) && /^(?:sign in|sign-in|log ?in|log-in|anmelden|einloggen|zur anmeldung|to the sign-in|connexion|iniciar sesión|entrar)$/i.test(words(el))) || null
  const riddle = [...document.querySelectorAll('iframe')].some(el => seen(el) && /captcha|turnstile|challenge/i.test(el.src + ' ' + el.title))
  const place = (list, el) => el ? list.indexOf(el) : null
  return { password: place(inputs, password), user: place(inputs, user), code: place(inputs, code), button: place(buttons, button), link: place(buttons, link), riddle,
    other: texts.some(el => el !== code && el !== password && el !== user && !/search|query|such|filter/i.test(kind(el) + ' ' + about(el)) && el.form && el.form.method === 'post'),
    named: /\\b(?:sign.?in|log.?in|anmeld\\w*|einloggen|connexion)\\b/i.test(document.title + ' ' + [...document.querySelectorAll('h1, h2')].slice(0, 5).map(h => h.textContent).join(' ')) }
})()`

const NOTHING: Asked = { password: null, user: null, code: null, button: null, link: null, riddle: false, other: false, named: false }

async function lookAt(frame: Frame): Promise<Asked> {
  try {
    return (await frame.evaluate(LOOK)) as Asked
  } catch {
    return NOTHING
  }
}

/** The frame that asks: the page itself, or a frame of it (a sign-in of another address inside of the page). */
async function asks(page: Page): Promise<{ frame: Frame; asked: Asked }> {
  const main = page.mainFrame()
  const own = await lookAt(main)
  if (own.password !== null || own.code !== null || own.user !== null) return { frame: main, asked: own }
  for (const frame of page.frames()) {
    if (frame === main) continue
    const asked = await lookAt(frame)
    if (asked.password !== null || asked.code !== null) return { frame, asked }
  }
  return { frame: main, asked: own }
}

/**
 * Whether the page asks for a sign-in. A field for a password alone does not say so: whoever is signed in sees one where they change theirs, or where
 * a page wants to be sure. `sure`: the page also says that it is about signing in (its address, its title), or has a field for the user beside it.
 */
export async function asksToSignIn(page: Page): Promise<'no' | 'maybe' | 'sure'> {
  const { asked } = await asks(page)
  const named = asked.named || isSignInAddress(page.url())
  if (asked.password !== null) return named || asked.user !== null ? 'sure' : 'maybe'
  // the first of two pages has only a field for the user; so has each page with a newsletter
  return named && (asked.user !== null || asked.code !== null) ? 'sure' : 'no'
}

export interface SignInByItself {
  page: Page
  /** Where to begin, one after the other: the page that asked for the sign-in, the address of the environment. */
  from: readonly string[]
  /** Whether the values may be typed on a page of this address: a page that leads elsewhere gets none of them. */
  mayTypeAt(url: string): boolean
  values: SignInValues
  now(): number
  sleep(ms: number): Promise<void>
  /** After so many milliseconds it is given up. */
  within: number
}

const LOOK_EVERY_MS = 250
/** So long a page that shows nothing yet may take to draw its fields. */
const DRAWS_MS = 6_000
/** So long a page may take after something was sent. */
const ANSWERS_MS = 12_000
/** After Enter alone did nothing for so long, the button is pressed. */
const BUTTON_AFTER_MS = 2_500
/** A page that answered and asks the same for so long did not take what was typed. */
const ASKS_AGAIN_MS = 1_500
const CALM_MS = 1_200
const CODE_SECONDS = 30
const PRESSABLE = 'button, input[type=submit], a, [role=button]'
const MOST_STEPS = 12

/** Signs in. It never throws: what does not work is one of four words. */
export async function signInByItself(o: SignInByItself): Promise<SignInResult> {
  const until = o.now() + o.within
  const left = () => Math.max(1, until - o.now())
  const failed = (why: SignInProblem): SignInResult => ({ is: 'failed', why })
  let opened = false
  for (const from of o.from) {
    if (!(await opens(o.page, from, Math.min(30_000, left())))) continue
    opened = true
    const result = await fromHere(o, until)
    if (result.is === 'done') {
      // a question that no field above is for: seen only when the page before it does not open now either
      const { other } = (await asks(o.page)).asked
      return (await staysIn(o, from, left)) ? result : failed(other ? 'asks_more' : 'not_let_in')
    }
    if (result.why !== 'no_form') return result
  }
  return failed(opened ? 'no_form' : 'not_open')
}

async function opens(page: Page, url: string, timeout: number): Promise<boolean> {
  try {
    const answer = await page.goto(url, { waitUntil: 'load', timeout })
    return !answer || answer.status() < 500
  } catch {
    return false
  }
}

/** The page that asked for the sign-in opens now without asking. */
async function staysIn(o: SignInByItself, url: string, left: () => number): Promise<boolean> {
  if (!(await opens(o.page, url, Math.min(30_000, left())))) return false
  const end = o.now() + Math.min(2_000, left())
  do {
    if ((await asksToSignIn(o.page)) !== 'no') return false
    await o.sleep(LOOK_EVERY_MS)
  } while (o.now() < end)
  return true
}

async function fromHere(o: SignInByItself, until: number): Promise<SignInResult> {
  const { page, values } = o
  const failed = (why: SignInProblem): SignInResult => ({ is: 'failed', why })
  const typed = { user: false, password: false, codes: 0, link: false }
  let codeOf = -1
  let nothingSince = o.now()
  /** Since when the page asks nothing after the password: one that is still working shows nothing for a moment either. */
  let calmSince: number | null = null
  for (let step = 0; step < MOST_STEPS && o.now() < until; ) {
    const { frame, asked } = await asks(page)
    const isForm = asked.code !== null || asked.password !== null || (asked.user !== null && (asked.named || isSignInAddress(page.url())))
    if (asked.code !== null || asked.password !== null) calmSince = null
    if (isForm && !o.mayTypeAt(frame.url())) return failed('asks_more')
    if (asked.riddle && (typed.user || typed.password)) return failed('asks_more')
    if (asked.code !== null) {
      if (!values.authenticator) return failed('asks_more')
      if (typed.codes === 2) return failed('not_let_in')
      // the same code does not work twice
      while (halfMinute(o.now()) === codeOf && o.now() < until) await o.sleep(500)
      codeOf = halfMinute(o.now())
      let code: string
      try {
        code = totpCode(values.authenticator, o.now())
      } catch {
        return failed('not_let_in')
      }
      typed.codes++
      step++
      await gives(o, frame, [[asked.code, code]], asked, until)
    } else if (asked.password !== null) {
      if (typed.password) return failed('not_let_in')
      typed.password = true
      step++
      await gives(o, frame, [...(asked.user !== null ? [[asked.user, values.user] as [number, string]] : []), [asked.password, values.password]], asked, until)
    } else if (asked.user !== null && !typed.password && (asked.named || isSignInAddress(page.url()))) {
      if (typed.user) return failed('not_let_in')
      typed.user = true
      step++
      await gives(o, frame, [[asked.user, values.user]], asked, until)
    } else if (typed.password) {
      calmSince ??= o.now()
      if (o.now() - calmSince >= CALM_MS) return { is: 'done' }
      await o.sleep(LOOK_EVERY_MS)
      continue
    } else if (asked.link !== null && !typed.link) {
      typed.link = true
      step++
      await frame.locator(PRESSABLE).nth(asked.link).click({ timeout: 3_000 }).catch(() => {})
      await changes(o, asked, null, Math.min(until, o.now() + ANSWERS_MS))
    } else {
      if (o.now() - nothingSince > DRAWS_MS) return failed('no_form')
      await o.sleep(LOOK_EVERY_MS)
      continue
    }
    nothingSince = o.now()
  }
  return failed(typed.password || typed.user ? 'not_let_in' : 'no_form')
}

const halfMinute = (now: number): number => Math.floor(now / 1000 / CODE_SECONDS)

/** What went out since something was sent, and since when the last of it is answered. */
class Sent {
  /** Requests that are no plain reading. */
  private open = 0
  sent = false
  answeredAt: number | null = null
  constructor(private readonly page: Page, private readonly now: () => number) {
    page.on('request', this.asked)
    page.on('requestfinished', this.over)
    page.on('requestfailed', this.over)
  }
  private readonly counts = (request: Request) => request.method() !== 'GET' || request.isNavigationRequest()
  private readonly asked = (request: Request) => {
    if (!this.counts(request)) return
    this.sent = true
    this.open++
    this.answeredAt = null
  }
  private readonly over = (request: Request) => {
    if (!this.counts(request)) return
    this.open = Math.max(0, this.open - 1)
    if (this.open === 0) this.answeredAt = this.now()
  }
  stop(): void {
    this.page.off('request', this.asked)
    this.page.off('requestfinished', this.over)
    this.page.off('requestfailed', this.over)
  }
}

/** Types the values and sends them once, and waits until the page is another one, or has answered. */
async function gives(o: SignInByItself, frame: Frame, values: Array<[place: number, value: string]>, asked: Asked, until: number): Promise<void> {
  const sent = new Sent(o.page, o.now)
  try {
    for (const [place, value] of values) {
      const field = frame.locator('input').nth(place)
      // a code with a box for each number goes from one to the next by itself
      if ((await field.getAttribute('maxlength', { timeout: 2_000 })) === '1') await field.pressSequentially(value, { delay: 30, timeout: 5_000 })
      else await field.fill(value, { timeout: 5_000 })
    }
    if (!sent.sent) await frame.locator('input').nth(values.at(-1)![0]).press('Enter', { timeout: 3_000, noWaitAfter: true })
  } catch {
    // the page went on by itself, or took the field away: what it asks now is looked at next
  }
  try {
    if (await changes(o, asked, sent, Math.min(until, o.now() + BUTTON_AFTER_MS))) return
    if (!sent.sent && asked.button !== null) await frame.locator(PRESSABLE).nth(asked.button).click({ timeout: 3_000, noWaitAfter: true }).catch(() => {})
    await changes(o, asked, sent, Math.min(until, o.now() + ANSWERS_MS))
  } finally {
    sent.stop()
  }
}

/** Waits until the page asks something else than it did and has loaded, or has answered and asks the same. */
async function changes(o: SignInByItself, before: Asked, sent: Sent | null, until: number): Promise<boolean> {
  const same = (now: Asked) => (['password', 'user', 'code'] as const).every((field) => (now[field] === null) === (before[field] === null)) && now.riddle === before.riddle
  while (o.now() < until) {
    await o.sleep(LOOK_EVERY_MS)
    if (same((await asks(o.page)).asked)) {
      if (sent?.answeredAt != null && o.now() - sent.answeredAt > ASKS_AGAIN_MS) return true
      continue
    }
    await o.page.waitForLoadState('load', { timeout: Math.max(1, Math.min(10_000, until - o.now())) }).catch(() => {})
    // a page between two others shows nothing for a moment
    await o.sleep(LOOK_EVERY_MS)
    return true
  }
  return false
}
