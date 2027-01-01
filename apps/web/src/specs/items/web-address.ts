import { withoutBidiControls } from '@nexgile/platform-client'

/** `example.com/x`, `example.com:8443?a`: a host that nobody wrote a scheme before. */
const HOST_ALONE = /^[^\s:/?#@]+\.[^\s:/?#@]+(?::\d+)?(?:[/?#]|$)/

/**
 * The address that somebody means who types or pastes one: `https://` stands before a host alone, as in the bar of a browser, a space in a
 * file's name is `%20`, and the signs that some programs put around what they copy are gone. `http:` stays as it is and is refused.
 */
export function addressOf(typed: string): string {
  const address = withoutBidiControls(typed).trim()
  return (HOST_ALONE.test(address) ? `https://${address}` : address).replace(/ /g, '%20')
}
