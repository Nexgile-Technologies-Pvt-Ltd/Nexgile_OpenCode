/**
 * What the Runtime writes into the window of an agent for people without an account (#2177, docs/agents/public-agents.md), and what the pages of the
 * Console read there: the line of script on the website of the company, and the page of the talk. And what an administrator may type when they open
 * one, for the Runtime and the form of the Console. Without zod, because visitors load this too.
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

// --- What an administrator types ------------------------------------------------------------------------------------------------------

/** How far an administrator may go. */
export const MOST_TERMS = { perVisitor: 1_000, perNetwork: 100_000, forAll: 1_000_000, dayUsd: 100_000, keepDays: 3_650, sites: 50 } as const
/** In the address of an opened agent. */
export const PUBLIC_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

const HOST = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/**
 * What an administrator has typed, as a browser names a website: `https://shop.example`. A path behind it is left out, because a window is for the
 * whole website. `https://*.shop.example` is every website below it. Null: it is none.
 */
export function siteOf(typed: string): string | null {
  const text = typed.trim()
  const isBelow = /^(?:https?:\/\/)?\*\./i.test(text)
  try {
    const whole = /^https?:\/\//i.test(text) ? text : `https://${text}`
    const url = new URL(isBelow ? whole.replace('*.', '') : whole)
    const isIp = /^[\d.]+$|^\[/.test(url.hostname)
    if (url.username !== '' || url.password !== '' || (!isIp && !HOST.test(url.hostname))) return null
    // every website of a whole ending is nobody's
    if (isBelow && (isIp || !url.hostname.includes('.'))) return null
    // a word alone is mostly a slip, and only this machine has such a name
    if (!isIp && !url.hostname.includes('.') && url.hostname !== 'localhost') return null
    return `${url.protocol}//${isBelow ? '*.' : ''}${url.host}`
  } catch {
    return null
  }
}
