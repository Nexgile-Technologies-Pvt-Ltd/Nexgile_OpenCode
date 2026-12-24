/**
 * What a person or the agent types into a browser's address: the one rule of the built-in browser, the cloud's
 * browser and the connected Chrome.
 *
 * A host without a scheme gets https, as browsers do. A host only this machine or its network can have (localhost,
 * an IP address, `.localhost`, `.local`) gets http: development servers speak it, and https there ends in
 * "ERR_SSL_PROTOCOL_ERROR".
 */

const HOST = /^(localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:.]+\]|[\w-]+(?:\.[\w-]+)+)(?::\d+)?(?:[/?#]|$)/i
const LOCAL_HOST = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[.*\]|.+\.(?:localhost|local))$/i

/** The web address `typed` names when it is a host without a scheme (`localhost:3000/a`, `example.com`), else null. */
export function typedHostAddress(typed: string): string | null {
  const trimmed = typed.trim()
  const host = HOST.exec(trimmed)?.[1]
  if (!host) return null
  return `${LOCAL_HOST.test(host) ? 'http' : 'https'}://${trimmed}`
}

/** A web search for the words `typed`. */
export function typedSearchAddress(typed: string): string {
  return `https://duckduckgo.com/?q=${encodeURIComponent(typed.trim())}`
}
