import { WIDE_MARKS } from '@nexgile/shared/utils/written-address'

/**
 * Which links in the terminal open when clicked (WEB-08): web addresses only, whether xterm found them in the text or
 * a program printed them as OSC 8 hyperlinks. `javascript:`, `file:`, `data:` and every other scheme open nothing; a
 * terminal's output is text, never markup the page runs. The host's `openUrl` then opens a loopback address in the
 * session's Browser panel (the web app) or a public one in a new tab.
 */
export function isOpenableTerminalLink(uri: string): boolean {
  return /^https?:\/\/[^\s/]/i.test(uri.trim())
}

/**
 * An address in the terminal's text: the rule of xterm's own `WebLinksAddon`, which a Chinese sentence ends too
 * (`已启动：http://localhost:8080/（按 Ctrl+C 停止）`).
 */
export const TERMINAL_ADDRESS = new RegExp(`(?:https?|HTTPS?)://[^\\s"'!*(){}|\\\\^<>\`${WIDE_MARKS}]*[^\\s"':,.!?{}|\\\\^~\\[\\]\`()<>${WIDE_MARKS}]`)
