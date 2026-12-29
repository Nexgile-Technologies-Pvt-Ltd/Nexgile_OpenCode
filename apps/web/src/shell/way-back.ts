/**
 * The way back to a project from the settings of its organisation (HLP). Several steps of a project end there: its code comes from the
 * organisation's Git accounts, its agent from the organisation's AI connections. Whoever goes there from a page of a project finds that
 * page again with one press, also after the trip to GitHub in between, so it waits in `sessionStorage` and not in the address.
 *
 * It goes with the first page outside the settings: what they do next is not the way they were on.
 */
export const WAY_BACK_KEY = 'nexgile.web.way-back'
/** A person who comes back later than this did something else in between. */
export const WAY_BACK_MAX_AGE_MS = 60 * 60_000

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function storage(): StorageLike | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** The organisation whose settings `path` is a page of. */
const settingsOf = (path: string): string | null => /^\/o\/([^/?#]+)\/settings(?:[/?#]|$)/.exec(path)?.[1] ?? null
/**
 * The organisation whose project `path` is a page of, or in which a spec begins there (`specs/start`) or a chat of Cowork (`agents/open`):
 * both keep what somebody wrote. A project's key is in capitals, so the other pages of Specs are none.
 */
const projectOf = (path: string): string | null => /^\/o\/([^/?#]+)\/(?:specs\/(?:start|[A-Z][A-Z0-9]*)|agents\/open)(?:[/?#]|$)/.exec(path)?.[1] ?? null

/** What the button back is called, and what is said once the code is connected: a spec that is only begun, and a chat, have no project. */
export const wayBackWords = (path: string): { back: string; installed: string } =>
  /^\/o\/[^/?#]+\/(?:specs\/start|agents\/open)(?:[/?#]|$)/.test(path)
    ? { back: 'specs.start.wayBack', installed: 'specs.start.installed' }
    : { back: 'specs.firstSteps.wayBack', installed: 'specs.firstSteps.installed' }

/** Keeps the page `from` when the person leaves a project for the settings of its organisation, and forgets it when they go anywhere else. */
export function noteWayBack(from: string, to: string, store: StorageLike | null = storage(), now = Date.now()): void {
  const org = settingsOf(to)
  if (org !== null && settingsOf(from) === org) return
  try {
    if (org !== null && projectOf(from) === org) store?.setItem(WAY_BACK_KEY, JSON.stringify({ path: from, at: now }))
    else store?.removeItem(WAY_BACK_KEY)
  } catch {
    // Storage refused (a private window's quota): the settings show no way back
  }
}

/** The page of a project that the person came from to the settings of `orgSlug`, or null. */
export function wayBackTo(orgSlug: string, store: StorageLike | null = storage(), now = Date.now()): string | null {
  try {
    const kept = JSON.parse(store?.getItem(WAY_BACK_KEY) ?? 'null') as { path?: unknown; at?: unknown } | null
    if (typeof kept?.path !== 'string' || typeof kept.at !== 'number' || now < kept.at || now - kept.at > WAY_BACK_MAX_AGE_MS) return null
    return projectOf(kept.path) === encodeURIComponent(orgSlug) ? kept.path : null
  } catch {
    return null
  }
}
