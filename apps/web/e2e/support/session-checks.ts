/**
 * Checks the sign-in journeys share (WEB-03): the unsafe calls a page sends to `/api/v1/` and their
 * CSRF header, the browser storage of a tab, and the English text of a locale key (tests name the
 * strings a person reads, from `en.json`).
 */
import { expect, type APIRequestContext, type BrowserContext, type Page, type Request } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { QUANTITY_NAMES, writeQuantity, writeWait } from '../../../../packages/shared/src/i18n/quantities.ts'
import { partsOn } from './parts.ts'
import { REPO_ROOT } from './people.ts'
import { stack } from './stack.ts'

const EN = JSON.parse(readFileSync(join(REPO_ROOT, 'packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>

/** The English text of `key`, with `{{name}}` values filled in; how many there are of something and how long to wait are written as the app writes them ("1,000", "2 minutes"). */
export function en(key: string, values: Record<string, string | number> = {}): string {
  const text = EN[key]
  if (text === undefined) throw new Error(`en.json has no ${key}`)
  return text.replace(/\{\{(\w+)(?:, (number|wait))?\}\}/g, (as, name: string, format?: string) => {
    const value = values[name]
    if (value === undefined) return as
    if (typeof value === 'number' && format === 'wait') return writeWait(value)
    return typeof value === 'number' && (format !== undefined || QUANTITY_NAMES.has(name)) ? writeQuantity(value) : String(value)
  })
}

/**
 * The source of a pattern for what a call says when its connection went while it waited: the client's own words, or the
 * page's words for people (`wordConnectionLoss`, packages/app-ui/src/renderer/lib/file-error.ts).
 */
export const CONNECTION_LOST = `(?:Connection lost|${en('workbench.fileError.connection').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`

/**
 * The shared app's log of its read of a new chat that a close cut off (App.tsx's session_created handler). Chromium's
 * text goes on with the error's stack, one line per frame; Firefox's names only the error's class.
 */
export const CUT_OFF_CHAT_READ = new RegExp(`^Failed to handle session_created event: Error(: ${CONNECTION_LOST})?(\\n|$)`)

export interface UnsafeApiCall {
  method: string
  url: string
  csrf: string | null
  body: string | null
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** With the app's languages on, a page tells by itself which one the browser speaks (`AppLanguage.tsx`): no step of a journey, and it can come at any time. */
const tellsLanguage = (request: Request): boolean => partsOn().length > 0 && request.method() === 'PATCH' && /^\{"browserLanguage":"[\w-]+"\}$/.test(request.postData() ?? '')

/** Records every POST, PUT, PATCH and DELETE the pages of `context` send to `/api/v1/`, with their headers. */
export function recordUnsafeApiCalls(context: BrowserContext): UnsafeApiCall[] {
  const calls: UnsafeApiCall[] = []
  context.on('request', request => {
    const url = new URL(request.url())
    if (!UNSAFE.has(request.method()) || url.origin !== new URL(stack.web).origin || !url.pathname.startsWith('/api/v1/') || tellsLanguage(request)) return
    // The entry exists at once (order kept); its headers are read as they were sent
    const call: UnsafeApiCall = { method: request.method(), url: request.url(), csrf: null, body: request.postData() }
    calls.push(call)
    // A page that closes while it sends a call takes the headers with it: the call then stays one without the header
    request.allHeaders().then(headers => {
      call.csrf = headers['x-csrf-token'] ?? null
    }, () => {})
  })
  return calls
}

/**
 * Every recorded call carried `X-CSRF-Token`, and `replay` (one of them) sent again without it,
 * as a browser would with the session's cookie, answers 403 `csrf_invalid`.
 */
export async function expectCsrfOnEveryCall(calls: UnsafeApiCall[], request: APIRequestContext, replay: (call: UnsafeApiCall) => boolean): Promise<void> {
  expect(calls.length, 'the journey sent unsafe calls to /api/v1/').toBeGreaterThan(0)
  await expect.poll(() => calls.filter(c => !c.csrf).map(c => `${c.method} ${new URL(c.url).pathname}`), { message: 'every unsafe call carries X-CSRF-Token' }).toEqual([])
  const chosen = calls.find(replay)
  expect(chosen, 'the call to replay was sent').toBeDefined()
  const response = await request.fetch(chosen!.url, {
    method: chosen!.method,
    headers: { origin: new URL(stack.web).origin, ...(chosen!.body ? { 'content-type': 'application/json' } : {}) },
    ...(chosen!.body ? { data: chosen!.body } : {}),
    failOnStatusCode: false,
    maxRedirects: 0,
  })
  expect(response.status(), `${chosen!.method} ${new URL(chosen!.url).pathname} without X-CSRF-Token`).toBe(403)
  expect(((await response.json()) as { error: { code: string } }).error.code).toBe('csrf_invalid')
}

/** All of a tab's `localStorage`, `sessionStorage` and IndexedDB, as one text to search. */
export async function browserStorageText(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const parts: string[] = []
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i)!
        parts.push(`${key}=${store.getItem(key)}`)
      }
    }
    const databases = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []
    for (const info of databases) {
      if (!info.name) continue
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(info.name!)
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
      for (const name of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((resolve, reject) => {
          const read = db.transaction(name, 'readonly').objectStore(name).getAll()
          read.onsuccess = () => resolve(read.result)
          read.onerror = () => reject(read.error)
        })
        parts.push(`${info.name}/${name}=${JSON.stringify(rows)}`)
      }
      db.close()
    }
    return parts.join('\n')
  })
}

/** The session id and CSRF token of the person signed in on `request` (for the storage check). */
export async function sessionSecrets(request: APIRequestContext): Promise<{ sessionId: string; csrfToken: string }> {
  const me = (await (await request.get(`${stack.web}/api/v1/me`)).json()) as { csrfToken: string; session: { id: string } }
  return { sessionId: me.session.id, csrfToken: me.csrfToken }
}
