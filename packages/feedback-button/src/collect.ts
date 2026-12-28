/**
 * What goes with a message besides the person's words: the page, the device and the page's last errors, each without what
 * could say something about the person. The person sees all of it before it is sent and can take each part out; the
 * service cuts and cleans it once more (apps/platform-api/src/feedback/send.ts).
 */
import type { RawError } from './settings.ts'

const GONE = '…'

/** A part of a path that is long and has a digit: a session, a code of a letter, an id. */
const CODE = /^(?=.*\d)[\w.~%-]{20,}$/

/** `https://shop.example/basket`: without what stands behind `?` and `#`, and without codes and email addresses in the path. */
export function pageAddress(at: Pick<Location, 'protocol' | 'host' | 'pathname'>): string {
  const path = at.pathname
    .split('/')
    .map((part) => (CODE.test(part) || /@|%40/.test(part) ? GONE : part))
    .join('/')
  return (/^https?:$/.test(at.protocol) ? `${at.protocol}//${at.host}${path}` : path).slice(0, 500)
}

const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/\bEdg(?:e|A|iOS)?\/(\d+)/, 'Edge'],
  [/\b(?:OPR|OPiOS)\/(\d+)/, 'Opera'],
  [/\bSamsungBrowser\/(\d+)/, 'Samsung Internet'],
  [/\b(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'],
  [/(?:Chrome|CriOS)\/(\d+)/, 'Chrome'],
  [/\bVersion\/(\d+).*Safari\//, 'Safari'],
]
const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/iPhone|iPod/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/CrOS/, 'ChromeOS'],
  [/Mac OS X|Macintosh/, 'Mac'],
  [/Linux/, 'Linux'],
]

/** `Safari 18 on iPhone, 390 x 844`. No more than that: the rest of what a browser says about itself tells people apart. */
export function deviceName(userAgent: string, touchPoints: number, width: number, height: number): string {
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))
  let system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1]
  // an iPad says that it is a Mac
  if (system === 'Mac' && touchPoints > 1) system = 'iPad'
  const name = browser ? `${browser[1]} ${browser[0].exec(userAgent)![1]}` : ''
  return `${[name, system].filter(Boolean).join(' on ') || 'Browser'}, ${Math.round(width)} x ${Math.round(height)}`
}

/** Words after which a quoted name is a name in the program and not something a person typed. */
const NAMES_A_THING = /(?:reading|setting|evaluating|property|variable|function|method|module|class|named|near)\s*$/
const NAME = /^[\w$.()[\]-]{1,80}$/

/** An error's message without values: what is quoted, long numbers, email addresses, codes, and the queries of addresses. */
export function withoutValues(message: string): string {
  return message
    .replace(/\b([a-z]+:\/\/[^\s?#"'`)]+)[?#][^\s"'`)]*/gi, '$1')
    .replace(/(^|\W)(["'`])((?:(?!\2)[^\\]|\\.)*)\2/g, (all, before: string, quote: string, inside: string, at: number) =>
      (NAMES_A_THING.test(message.slice(0, at + before.length)) && NAME.test(inside)) || /^[^\w\s]{1,2}$/.test(inside) ? all : `${before}${quote}${GONE}${quote}`)
    .replace(/“[^”]*”|«[^»]*»|‘[^’]*’/g, (quoted) => `${quoted[0]}${GONE}${quoted[quoted.length - 1]}`)
    .replace(/[^\s@"'`<>()]+@[^\s@"'`<>()]+\.[a-z]{2,}/gi, GONE)
    .replace(/\b(?=[\w-]*\d)[\w-]{20,}\b/g, GONE)
    .replace(/\d{4,}/g, GONE)
}

/** The page's last errors, the newest first, cleaned. The place loses only what stands behind `?`: `app.js:10:3`. */
export function pageErrors(errors: readonly RawError[]): { message: string; place?: string }[] {
  return errors
    .map((error) => {
      const place = error.place.replace(/[?#].*?((?::\d+){0,2})$/, '$1').slice(0, 500)
      return { message: withoutValues(error.message).trim().slice(0, 500), ...(place ? { place } : {}) }
    })
    .filter((error) => error.message)
    .reverse()
}

/** `basket` of `/shop/basket`, for the picture's name; `page` when the last part is no word. */
export function pictureName(path: string): string {
  let last = path.split('/').filter(Boolean).pop() ?? ''
  try {
    last = decodeURIComponent(last)
  } catch {
    // not written as an address should be: as it is
  }
  const name = last.replace(/\.\w+$/, '').toLowerCase()
  return /^[\p{L}\p{M}\p{N}_-]{1,40}$/u.test(name) && !CODE.test(name) ? name : 'page'
}
