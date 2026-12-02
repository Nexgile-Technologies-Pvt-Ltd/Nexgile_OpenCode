/**
 * The offline copies of spec documents (SPC-02's IndexedDB databases `nexgile-spec-<userId>-<documentId>`) belong to
 * one person and leave the browser with them (SPC-03, Production readiness, Privacy):
 *
 * - The person signed out, in this tab or another (`BroadcastChannel('nexgile-session')` carries `signed-out`; the
 *   tab's session store posts it on its own channel, which this listener's channel hears): the copies of the person
 *   this browser last opened a spec for are removed.
 * - A session the platform ended (a 401: the message carries `ended: true`) keeps them: the status line says "Sign in
 *   again to send your changes", and the same person coming back sends what they typed meanwhile.
 * - A spec page that starts for another person removes the copies of the last one first (`noteSpecsPerson`).
 * - A `4403` close or a 404 ticket deletes that document's copy (SPC-02's provider does it).
 *
 * The person is remembered under `nexgile.specs.offlinePerson` (an id only). Every storage step is on its own: a
 * browser that refuses `localStorage` only loses this bookkeeping.
 */
import { clearOfflineCopies } from '@nexgile/spec-editor'
import { SESSION_CHANNEL, SIGNED_OUT_MESSAGE } from '../../shell/session'

export const OFFLINE_PERSON_KEY = 'nexgile.specs.offlinePerson'

type KeyStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function pageStorage(): KeyStorage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- an id only, kept across sign-outs on purpose (see above)
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function read(storage: KeyStorage | null): string | null {
  try {
    return storage?.getItem(OFFLINE_PERSON_KEY) ?? null
  } catch {
    return null
  }
}

/**
 * A spec page starts for `userId`: the copies of the person who used this browser before are removed first (when it
 * was someone else), then `userId` is remembered. Resolves once the removal is done, so no provider opens a copy of
 * the other person meanwhile.
 */
export async function noteSpecsPerson(userId: string, storage: KeyStorage | null = pageStorage(), clear: (userId: string) => Promise<unknown> = clearOfflineCopies): Promise<void> {
  const before = read(storage)
  if (before && before !== userId) await clear(before).catch(() => undefined)
  try {
    storage?.setItem(OFFLINE_PERSON_KEY, userId)
  } catch {
    // Storage refused: the next start cannot tell, and clears nothing
  }
}

/** Another tab signed out: the remembered person's copies go, and so does the record. */
export async function forgetSpecsPerson(storage: KeyStorage | null = pageStorage(), clear: (userId: string) => Promise<unknown> = clearOfflineCopies): Promise<void> {
  const before = read(storage)
  if (!before) return
  await clear(before).catch(() => undefined)
  try {
    storage?.removeItem(OFFLINE_PERSON_KEY)
  } catch {
    // ignored
  }
}

interface ChannelLike {
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
  close?(): void
}

let listening = false

/** Whether a session channel message is the person's own sign-out (not a session that ended, not something else). */
export function isPersonSignOut(data: unknown): boolean {
  const message = data as { type?: unknown; ended?: unknown } | null
  return message?.type === SIGNED_OUT_MESSAGE.type && message.ended !== true
}

/** Listens once per tab for a sign-out (the spec page calls it when it opens). */
export function listenForSignOut(open: () => ChannelLike | null = openChannel, forget: () => Promise<void> = () => forgetSpecsPerson()): void {
  if (listening) return
  const channel = open()
  if (!channel) return
  listening = true
  channel.addEventListener('message', event => {
    if (isPersonSignOut(event.data)) void forget()
  })
}

function openChannel(): ChannelLike | null {
  try {
    return typeof BroadcastChannel === 'function' ? new BroadcastChannel(SESSION_CHANNEL) : null
  } catch {
    return null
  }
}
