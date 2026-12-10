/**
 * Which links in the terminal open when clicked (WEB-08): web addresses only, whether xterm found them in the text or
 * a program printed them as OSC 8 hyperlinks. `javascript:`, `file:`, `data:` and every other scheme open nothing; a
 * terminal's output is text, never markup the page runs. The host's `openUrl` then opens a loopback address in the
 * session's Browser panel (the web app) or a public one in a new tab.
 */
export function isOpenableTerminalLink(uri: string): boolean {
  return /^https?:\/\/[^\s/]/i.test(uri.trim())
}
