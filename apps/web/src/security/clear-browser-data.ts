/**
 * What sign-out removes from the browser (WEB-10 step 11). Every sign-out path calls it: the
 * person's own sign-out, a sign-out in another tab (the session channel) and a session the platform
 * ended (a 401 without a sign-in address); a later "delete my account" flow reuses it.
 *
 * - `localStorage`: every key the shared app writes (`craft-…`: drafts, sidebar and panel state,
 *   recent items, workspace colours) except `craft-theme`, the person's theme for this browser.
 *   The web app's own per-browser choices stay: `nexgile.web.notifications.v1` and
 *   `nexgile.web.crashReporting.v1` (WEB-02), which hold a yes or a no and no workspace data. The list of the documents and
 *   work items the person opened last (`RECENT_LIST_PREFIX`, with their titles) goes only when the person signs out, and so do the
 *   answers to an agent's questions that they did not send (`KEPT_ANSWERS_PREFIX`), the words of a change that they began
 *   (`NEW_CHANGE_PREFIX`) and an answer about a rule that waited for a connection (`RULE_GRADE_PREFIX`).
 *   `__tests__/kept-in-the-browser.test.ts` goes through every other name that Studio and the shell write there: each has to be said to hold no words.
 * - `sessionStorage`: everything but a pending invitation (`nexgile.web.pendingInvitation`, WEB-03, a
 *   guest's, `nexgile.web.pendingGuestInvitation`, SGN-2.2, a step of a setup, `nexgile.web.pendingSetupStep`, and an Owner's way back, `nexgile.web.pendingWayBack`, CTL-4), which the page's "Use another account" saves just before it signs out so that the
 *   invitation is still there after the next sign-in. What somebody typed into a form of Studio and did not send
 *   (`STUDIO_UNSENT_PREFIX`) goes only when the person signs out, as the drafts below; so does what stood in the fields of another page
 *   (`KEPT_TYPING_PREFIX`, `shell/kept-typing.ts`) and in the agent's box (`KEPT_CHAT_KEY`), when the session ended by itself.
 * - IndexedDB: what somebody wrote in Studio's code editor and did not save (`STUDIO_DRAFTS_DATABASE`, STU-6), and the files that are
 *   on their way into a workspace (`UPLOADS_DATABASE`, SHW-8). Only when the
 *   person signs out: when the platform ended the session, the same person goes on with it after the next sign-in, and nobody
 *   else is shown it. The offline copies of spec documents (`OFFLINE_COPY_PREFIX`, SPC-02) go the same way, whichever page the
 *   person signs out on: they hold the whole text of every document opened in this browser.
 *   The chats of Cowork that run without a workspace (`CHATS_DATABASE`) stay: they are in this browser and nowhere else, and a person who signs in
 *   again wants them. On a computer that others use, somebody signs out with `forgetChats`, which the menu offers as soon as there is one.
 * - Cache Storage: every cache. The web app makes none itself, also not in its service worker (EVR-1);
 *   a browser extension or a later feature might.
 * - Messages (EVR-1): when the person signs out, the browser gives its address up, so that nothing can reach it any more, and what
 *   stands on the screen goes. The platform ends the device with the session anyway. When the session ended by itself, the messages go on
 *   until the platform has said that the person has to sign in again.
 *
 * Every step is on its own: a browser that refuses one storage still clears the others.
 */
import { PENDING_GUEST_INVITATION_KEY, PENDING_INVITATION_KEY, PENDING_SETUP_STEP_KEY, PENDING_WAY_BACK_KEY } from '../shell/invite-token'
import { KEPT_HASH_KEY } from '../shell/kept-hash'
import { forgetRefused } from '../shell/steady-storage'

/** The shared app's prefix for its `localStorage` keys. */
export const SHARED_APP_KEY_PREFIX = 'craft-'

/** Whose the things are that carry no person in their name: an id. Whoever signs in next may be somebody else, and no page may have been open when the session ended. */
export const PERSON_KEY = 'nexgile.web.person'

/** What somebody wrote in a workspace and did not send, under names of its own: the draft of a project, remarks on a document and on a plan. */
export const SHARED_APP_WORDS: readonly string[] = ['nexgile-project-drafts', 'nexgile.markdownReview.comments:', 'nexgile:spec-review:', 'nexgile:document-review:', 'nexgile:plan-review:']

/** `localStorage` keys kept on sign-out: the theme, the language of the last page (EVR-5, `languages/app-language.ts`) and the web app's own per-browser choices. */
export const KEPT_LOCAL_KEYS: readonly string[] = ['craft-theme', 'nexgile.web.language', 'nexgile.web.notifications.v1', 'nexgile.web.crashReporting.v1']

/** `sessionStorage` keys kept on sign-out. */
export const KEPT_SESSION_KEYS: readonly string[] = [PENDING_INVITATION_KEY, PENDING_GUEST_INVITATION_KEY, PENDING_SETUP_STEP_KEY, PENDING_WAY_BACK_KEY]

/** The database of `studio/code/kept-drafts.ts`. The name stands here, because nothing of Studio loads with the page. */
export const STUDIO_DRAFTS_DATABASE = 'nexgile-studio-drafts'

/** The database of `host/files/kept-uploads.ts`: files that are on their way into a workspace, with a copy of each (SHW-8). It goes with the drafts above. */
export const UPLOADS_DATABASE = 'nexgile-uploads'

/** The `sessionStorage` keys of `studio/unsent.ts`. The person's id follows. */
export const STUDIO_UNSENT_PREFIX = 'nexgile.studio.unsent.'

/** The `sessionStorage` keys of `shell/kept-typing.ts`. The person's id follows. */
export const KEPT_TYPING_PREFIX = 'nexgile.web.typed.'

/** The `sessionStorage` key of `specs/agent/chat/kept-words.ts`, which holds the person's id with the words. */
export const KEPT_CHAT_KEY = 'nexgile.specs.agentChat.kept'

/** The `sessionStorage` keys of a comment that somebody began (`specs/comments/model.ts`): a document and a thread follow, and no person. */
export const COMMENT_DRAFT_PREFIX = 'nexgile.specs.comment.draft.'

/** The databases of `@nexgile/spec-editor`'s offline copies: a person's id and a document's follow (`offlineDatabaseName`). */
export const OFFLINE_COPY_PREFIX = 'nexgile-spec-'

/** The person whose offline copies this browser holds (`specs/editor/offline-copies.ts`), an id only. */
export const OFFLINE_PERSON_KEY = 'nexgile.specs.offlinePerson'

/** The `localStorage` keys of `specs/home/recent.ts`: person, organisation and project follow. */
export const RECENT_LIST_PREFIX = 'nexgile.specs.recent.'

/** The `localStorage` keys of `specs/agent/chat/course.ts`: answers to an agent's questions that were not sent. The person's id follows. */
export const KEPT_ANSWERS_PREFIX = 'nexgile.specs.agentChat.answers.'

/** The `localStorage` keys of `specs/new-change/new-change.ts`: what somebody wants to change, with the names of its files. The person's id follows. */
export const NEW_CHANGE_PREFIX = 'nexgile.specs.newChange.'

/** The `localStorage` keys of `specs/rule-samples/model.ts`: an answer about a rule that waits for a connection. The person's id follows. */
export const RULE_GRADE_PREFIX = 'nexgile.specs.ruleGrade.'

const OWN_WORDS = [RECENT_LIST_PREFIX, KEPT_ANSWERS_PREFIX, NEW_CHANGE_PREFIX, RULE_GRADE_PREFIX]

/** The database of `cloud/agents/direct-chat.ts`, which has one chat under `[person/organisation, chat]`. */
export const CHATS_DATABASE = 'nexgile-cowork'
export const CHATS_STORE = 'threads'

type StorageLike = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem' | 'clear'>
type CachesLike = Pick<CacheStorage, 'keys' | 'delete'>
interface WorkerLike {
  getNotifications?(): Promise<ReadonlyArray<{ close(): void }>>
  pushManager?: { getSubscription(): Promise<{ unsubscribe(): Promise<unknown> } | null> }
}
/** The browser asks its push service, which may not answer: nobody waits longer for the sign-in page. */
const UNSUBSCRIBE_MS = 2_000
type DatabasesLike = Pick<IDBFactory, 'deleteDatabase'> & Partial<Pick<IDBFactory, 'databases'>>

/** The storages to clear (default: the page's own); `null` skips one. */
export interface ClearBrowserDataDeps {
  local?: StorageLike | null
  session?: StorageLike | null
  caches?: CachesLike | null
  /** IndexedDB: Studio's drafts and the offline copies of documents. */
  drafts?: DatabasesLike | null
  /** The service worker's registration (EVR-1). */
  worker?: WorkerLike | null
  /** The session ended by itself: what the person did not send, and what they opened last, stays for them. */
  keepsUnsent?: boolean
  /** Somebody signed in just now: the place in a document that their link names stays. */
  keepsPlace?: boolean
}

export interface ClearedBrowserData {
  localKeys: number
  sessionKeys: number
  caches: number
}

function keysOf(storage: StorageLike): string[] {
  const keys: string[] = []
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index)
    if (key !== null) keys.push(key)
  }
  return keys
}

function pageValue<T>(read: () => T): T | null {
  try {
    return typeof window === 'undefined' ? null : read()
  } catch {
    return null
  }
}

/** Removes the workspace data this browser holds (see the file comment). Never throws. */
export async function clearWorkspaceDataFromBrowser(deps: ClearBrowserDataDeps = {}): Promise<ClearedBrowserData> {
  const cleared: ClearedBrowserData = { localKeys: 0, sessionKeys: 0, caches: 0 }
  if (!deps.keepsUnsent) forgetRefused()
  // eslint-disable-next-line craft-agent/no-localstorage -- the shared app's keys are what sign-out removes
  const local = 'local' in deps ? deps.local : pageValue(() => window.localStorage)
  if (local) {
    try {
      for (const key of keysOf(local)) {
        const theirs = !deps.keepsUnsent && (OWN_WORDS.some(words => key.startsWith(words)) || key === OFFLINE_PERSON_KEY || key === PERSON_KEY)
        const sharedApps = key.startsWith(SHARED_APP_KEY_PREFIX) || SHARED_APP_WORDS.some(words => key.startsWith(words))
        if (theirs || (sharedApps && !KEPT_LOCAL_KEYS.includes(key))) {
          local.removeItem(key)
          cleared.localKeys++
        }
      }
    } catch {
      // Storage refused: nothing more to do there
    }
  }
  const session = 'session' in deps ? deps.session : pageValue(() => window.sessionStorage)
  if (session) {
    try {
      for (const key of keysOf(session)) {
        if (!KEPT_SESSION_KEYS.includes(key) && !(deps.keepsPlace && key === KEPT_HASH_KEY) && !(deps.keepsUnsent && (key === KEPT_CHAT_KEY || key.startsWith(STUDIO_UNSENT_PREFIX) || key.startsWith(KEPT_TYPING_PREFIX)))) {
          session.removeItem(key)
          cleared.sessionKeys++
        }
      }
    } catch {
      // Storage refused
    }
  }
  const caches = 'caches' in deps ? deps.caches : pageValue(() => (typeof window.caches === 'undefined' ? null : window.caches))
  if (caches) {
    try {
      for (const name of await caches.keys()) {
        if (await caches.delete(name)) cleared.caches++
      }
    } catch {
      // Cache Storage refused (an insecure origin, a private window)
    }
  }
  if (!deps.keepsUnsent) await forgetMessages(deps)
  const drafts = 'drafts' in deps ? deps.drafts : pageValue(() => (typeof window.indexedDB === 'undefined' ? null : window.indexedDB))
  if (drafts) await Promise.all([STUDIO_DRAFTS_DATABASE, UPLOADS_DATABASE, ...(await offlineCopies(drafts))].map(name => forget(drafts, name)))
  return cleared
}

/**
 * Somebody is signed in. When the browser was another person's last, what they left without a name on it goes now: their session may have ended
 * overnight, with no page open that could have cleared it. What carries their name waits for them. It is done before this returns.
 */
export function keepOnlyFor(person: string, deps: ClearBrowserDataDeps = {}): void {
  // eslint-disable-next-line craft-agent/no-localstorage -- it is the browser's things that are told apart
  const local = 'local' in deps ? deps.local : pageValue(() => window.localStorage)
  try {
    const before = local?.getItem(PERSON_KEY) ?? null
    if (before === person) return
    if (before !== null) void clearWorkspaceDataFromBrowser({ ...deps, drafts: null, keepsUnsent: true, keepsPlace: true }).catch(() => undefined)
    local?.setItem(PERSON_KEY, person)
  } catch {
    // Storage refused: it keeps nothing either
  }
}

async function forgetMessages(deps: ClearBrowserDataDeps): Promise<void> {
  try {
    const worker = 'worker' in deps ? deps.worker : await pageValue(() => window.navigator.serviceWorker?.getRegistration('/'))
    if (!worker) return
    for (const note of (await worker.getNotifications?.()) ?? []) note.close()
    const given = worker.pushManager?.getSubscription().then(subscription => subscription?.unsubscribe())
    await Promise.race([given?.catch(() => undefined), new Promise(resolve => setTimeout(resolve, UNSUBSCRIBE_MS))])
  } catch {
    // The browser has no messages, or refuses
  }
}

/** The offline copies in this browser, everybody's: only the person who signs out, or one who used it before them, has any. */
async function offlineCopies(databases: DatabasesLike): Promise<string[]> {
  try {
    return ((await databases.databases?.()) ?? []).flatMap(({ name }) => (name?.startsWith(OFFLINE_COPY_PREFIX) ? [name] : []))
  } catch {
    // Storage refused
    return []
  }
}

/** Another tab that writes at this moment holds the database a little longer: it goes as soon as that tab is done, and nobody waits for it. */
function forget(databases: DatabasesLike, name: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const request = databases.deleteDatabase(name)
      request.onsuccess = request.onerror = request.onblocked = () => resolve()
    } catch {
      // Storage refused
      resolve()
    }
  })
}

/** Does `work` with this person's chats in the browser. Null: there is nothing of anybody, or the browser refuses. The database is never made for it. */
async function withChats(person: string, work: (store: IDBObjectStore, theirs: IDBKeyRange) => IDBRequest, databases?: IDBFactory): Promise<unknown> {
  const all = databases ?? pageValue(() => window.indexedDB)
  try {
    if (!all || !(await all.databases()).some(({ name }) => name === CHATS_DATABASE)) return null
    const db = await done(all.open(CHATS_DATABASE))
    try {
      if (!db.objectStoreNames.contains(CHATS_STORE)) return null
      const tx = db.transaction(CHATS_STORE, 'readwrite')
      const ended = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
      const [result] = await Promise.all([done(work(tx.objectStore(CHATS_STORE), IDBKeyRange.bound([`${person}/`], [`${person}/\uffff`]))), ended])
      return result
    } finally {
      db.close()
    }
  } catch {
    // Storage refused
    return null
  }
}
const done = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

/** Whether chats of this person are in this browser, and nowhere else. */
export const hasChats = async (person: string, databases?: IDBFactory): Promise<boolean> => Number(await withChats(person, (store, theirs) => store.count(theirs), databases)) > 0

/** Deletes them, in every organisation. Those of another person stay. */
export const forgetChats = async (person: string, databases?: IDBFactory): Promise<void> => void (await withChats(person, (store, theirs) => store.delete(theirs), databases))
