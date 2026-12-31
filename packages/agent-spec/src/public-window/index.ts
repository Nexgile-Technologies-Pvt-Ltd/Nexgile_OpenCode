/**
 * What the Runtime writes into the window of an agent for people without an account (#2177, docs/agents/public-agents.md), and what the pages of the
 * Console read there: the line of script on the website of the company, and the page of the talk. Without zod, because both are loaded by visitors.
 */
import type { PublicLanguage } from '../schema/public-agents.ts'

/** In the script for a website, in the place of `WINDOW_SETTINGS`. */
export interface WindowSettings {
  /** The address of the talk, `https://agents.example/talk/shop/help`. */
  page: string
  /** Whether everybody may open this address as a page. */
  isPage: boolean
  color: string | null
  sign: string | null
  /** The websites that may show it, as marks: a stranger who reads the script does not learn their names. */
  sites: string[]
  texts: Partial<Record<PublicLanguage, { name: string; otherWay: string | null }>>
}

/** In the page of the talk, as the content of `<meta name="talk">`. */
export interface TalkSettings<Face = unknown> {
  /** `api/v1/public/shop/help`, below the address of the document. */
  api: string
  door: 'page' | 'window'
  site: string | null
  face: Face
}

/** What the window and the website around it say to each other. */
export type WindowMessage = { nexgile: 'ready' | 'close' | 'opened' }

/** FNV-1a. It hides a name from a reader and holds nothing off: whether a website may show the window, the Runtime and the browser say. */
export function markOfSite(site: string): string {
  let hash = 0x811c9dc5
  for (const byte of new TextEncoder().encode(site)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0
  return hash.toString(36)
}

/** `https://a.b.shop.example` is one of `https://*.b.shop.example` and `https://*.shop.example`, too. */
export function isMarkedSite(marks: readonly string[], origin: string): boolean {
  const [scheme, host] = origin.split('://')
  if (host === undefined) return false
  const names = host.split('.')
  return [origin, ...names.slice(1).map((_, at) => `${scheme}://*.${names.slice(at + 1).join('.')}`)].some((one) => marks.includes(markOfSite(one)))
}

const lightOf = (color: string): number => {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16) / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
/** Black or white letters on this colour, whichever can be read better: one of them has always enough contrast. */
export const lettersOn = (color: string): '#ffffff' | '#000000' => (1.05 / (lightOf(color) + 0.05) >= (lightOf(color) + 0.05) / 0.05 ? '#ffffff' : '#000000')
