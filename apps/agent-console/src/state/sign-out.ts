/**
 * The end of a sign-in, in every tab of this browser. Whoever signs out leaves the computer to somebody else, and nothing that the Console has shown
 * may be there then: not in another tab, and not behind the button Back. There the browser shows a page again as it was left, without asking anybody.
 */
const nameFor = (base: string): string => `nexgile-console signed-out ${base}`

type Kept = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>
interface Browser {
  /** What lives as long as a tab: names of files that were half sent, and for which release somebody makes a knowledge base. */
  tab(): Kept
  /** What all tabs share: in which areas somebody was last, beside the language, which belongs to the computer. */
  all(): Kept
}
const BROWSER: Browser = { tab: () => globalThis.sessionStorage, all: () => globalThis.localStorage }

const WHO = 'nexgile-console.who'
const OF_PERSON = { tab: ['nexgile-console.', 'nexgile.base-for.'], all: ['nexgile-console.area', 'nexgile-console.lastAreas'] }

/** A browser can forbid to keep anything. Then there is nothing to forget. */
function within(storage: () => Kept, work: (kept: Kept) => void): void {
  try {
    work(storage())
  } catch {
    // forbidden
  }
}

function forget(kept: Kept, beginnings: readonly string[]): void {
  const names = Array.from({ length: kept.length }, (_, at) => kept.key(at) ?? '')
  for (const name of names) if (name !== WHO && beginnings.some((one) => name.startsWith(one))) kept.removeItem(name)
}

/** What this tab keeps of whoever was here. The areas stay: they are no words of anybody, and who comes back goes on there. Somebody else does not (`onlyFor`). */
export const forgetInTab = (browser = BROWSER): void => within(browser.tab, (kept) => forget(kept, OF_PERSON.tab))

/**
 * Somebody is here, and no page has looked at what the browser keeps. What another person has left there goes: a session also ends by itself, or in a
 * browser that was closed, and then nobody has signed out.
 */
export function onlyFor(person: string, browser = BROWSER): void {
  for (const where of ['tab', 'all'] as const)
    within(browser[where], (kept) => {
      const before = kept.getItem(WHO)
      if (before !== null && before !== person) forget(kept, OF_PERSON[where])
      if (before !== person) kept.setItem(WHO, person)
    })
}

/** To the first page of the Console. What stands here now is not shown again: it is hidden while the browser keeps it, and asked for anew. */
function leave(base: string): void {
  forgetInTab()
  window.addEventListener('pagehide', ({ persisted }) => {
    // a file that arrived a moment ago was written down again
    forgetInTab()
    document.documentElement.hidden = persisted
  })
  window.addEventListener('pageshow', ({ persisted }) => {
    if (persisted) location.reload()
  })
  location.assign(base)
}

/** The person has signed out here. */
export function leaveEverywhere(base: string): void {
  try {
    const others = new BroadcastChannel(nameFor(base))
    others.postMessage('out')
    others.close()
  } catch {
    // a browser without it: another tab finds out with its next question to the Runtime
  }
  leave(base)
}

/** The person has signed out in another tab. Where something is written that was not sent, the browser asks first. */
export function leaveWithOthers(base: string): (() => void) | undefined {
  try {
    const others = new BroadcastChannel(nameFor(base))
    others.onmessage = () => leave(base)
    return () => others.close()
  } catch {
    return undefined
  }
}
