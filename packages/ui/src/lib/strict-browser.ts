/**
 * A browser in which a company has switched off what it can, for the browser tests of the Console and of the web app: it keeps nothing, lets no page
 * write into the clipboard, opens no second window, and shows no notifications. Each function runs in the page before everything else
 * (`context.addInitScript(allowsNothing)`), so none of them may use anything from outside itself.
 */

/** As the settings of a browser forbid it: each part is there, and refuses. Cookies are allowed, because without them nobody can sign in. */
export function allowsNothing(): void {
  const refuse = (): never => { throw new DOMException('Access is denied for this document.', 'SecurityError') }
  const refused = (): Promise<never> => Promise.reject(new DOMException('The request is not allowed in the current context.', 'NotAllowedError'))
  // as Firefox does it: these two refuse as soon as one looks at them, and the other two when somebody wants to open something
  for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { configurable: true, get: refuse })
  const put = (on: object, name: string, value: unknown) => Object.defineProperty(on, name, { configurable: true, value })
  put(window, 'indexedDB', { open: refuse, deleteDatabase: refuse, databases: refused, cmp: indexedDB.cmp })
  if (typeof caches !== 'undefined') put(window, 'caches', { open: refused, keys: refused, match: refused, has: refused, delete: refused })
  if (navigator.clipboard) for (const name of ['writeText', 'write', 'readText', 'read']) put(navigator.clipboard, name, refused)
  if (navigator.locks) for (const name of ['request', 'query']) put(navigator.locks, name, refused)
  if (navigator.serviceWorker) put(navigator.serviceWorker, 'register', refused)
  if (navigator.mediaDevices) put(navigator.mediaDevices, 'getUserMedia', refused)
  put(window, 'BroadcastChannel', function () { refuse() })
  put(window, 'open', () => null)
  put(document, 'execCommand', () => false)
  if (typeof Notification === 'undefined') return
  put(Notification, 'permission', 'denied')
  put(Notification, 'requestPermission', () => Promise.resolve('denied'))
}

/** As in a page that came without encryption: these parts are not there at all. */
export function hasNoEncryption(): void {
  for (const name of ['clipboard', 'locks', 'serviceWorker', 'mediaDevices', 'storage']) Object.defineProperty(navigator, name, { configurable: true, value: undefined })
  for (const name of ['randomUUID', 'subtle']) Object.defineProperty(crypto, name, { configurable: true, value: undefined })
}

/** The store of the browser has no room left: what is in there can be read, and nothing new comes in. */
export function hasNoRoom(): void {
  Storage.prototype.setItem = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError') }
}
