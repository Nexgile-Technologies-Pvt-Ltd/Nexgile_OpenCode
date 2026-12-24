/**
 * What the built-in browser and the cloud browser say about a page that did not load, to the person at the address bar and
 * to the agent: the browser's program names its method, its call log or a number.
 */

/** Chromium's code of a load that failed (`net::ERR_CERT_DATE_INVALID`), told apart by what somebody can do about it. */
const FAILURES: ReadonlyArray<[RegExp, (host: string) => string]> = [
  [/^ERR_CERT_/, host => `${host} has no certificate that this browser trusts, so its page was not opened`],
  [/^ERR_SSL_/, host => `${host} gave no secure answer. If it has no certificate, open it with http://`],
  [/^ERR_NAME_/, host => `There is no site at ${host}: the name was not found`],
  [/^ERR_CONNECTION_REFUSED$/, host => `${host} refused the connection: nothing answers at this address now`],
  [/^ERR_(?:CONNECTION_)?TIMED_OUT$/, host => `${host} did not answer in time`],
  [/^ERR_(?:CONNECTION_(?:RESET|CLOSED|ABORTED)|EMPTY_RESPONSE)$/, host => `${host} closed the connection without an answer`],
  [/^ERR_TOO_MANY_REDIRECTS$/, host => `${host} sends the browser from one address to the next without an end`],
  [/^ERR_INTERNET_DISCONNECTED$/, () => 'There is no connection to the network'],
]

/**
 * A sentence for a page that did not load, from what the browser's program said about it, with Chromium's code at its end for
 * the agent. Null: nothing in it is such a code, or the load was only given up (`ERR_ABORTED`: another one began).
 */
export function loadFailure(address: string, message: string): string | null {
  const code = /\bERR_[A-Z0-9_]+/.exec(message)?.[0]
  if (!code || code === 'ERR_ABORTED') return null
  const host = URL.canParse(address) ? new URL(address).host || address : address
  const say = FAILURES.find(([known]) => known.test(code))?.[1] ?? ((h: string) => `${h} could not be opened`)
  return `${say(host)} (net::${code}).`
}

/**
 * What a load that was given up says (`ERR_ABORTED`), to the agent: the browser shows another page and nothing went wrong, so
 * it is a note and no error, as Chrome says nothing either. Null: it was not given up.
 */
export function loadGivenUp(address: string, message: string, stopped = false): string | null {
  const replaced = /is interrupted by another navigation to (?!"?chrome-error:)/.test(message)
  if (!replaced && !/\bERR_ABORTED\b/.test(message)) return null
  const host = URL.canParse(address) ? new URL(address).host || address : address
  return stopped
    ? loadStopped(address)
    : `The page of ${host} is not shown: it was stopped, another address was opened before it had loaded, or its answer was no page.`
}

/** What a load that the person stopped says to the agent: what had arrived is shown, or else the page before it. */
export function loadStopped(address: string): string {
  return `Loading ${URL.canParse(address) ? new URL(address).host || address : address} was stopped before it was done.`
}
