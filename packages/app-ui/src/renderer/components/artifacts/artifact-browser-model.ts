/**
 * The browser view of a creation (Open in browser): what its toolbar offers, the same as the
 * Nexgile Coding Agent's artifact viewer in a browser tab (`uiPreview` toolbar): the version
 * picker ("Version 3 · Adds a table · by you (latest)"), Comment, Edit, Export, and the ⋯ menu
 * with View (theme), Preview width (Mobile 390, Tablet 768, Desktop 1280, Phone + desktop, Fit),
 * Versions (Compare with…, Restore) and Reload.
 */

import type { ArtifactVersion } from '@nexgile/core/types'
import { otherAuthor } from '@/lib/message-author'

/** Preview width: the page drawn at a phone's, a tablet's or a desktop's width, both, or the window's */
export type PreviewWidth = 'mobile' | 'tablet' | 'desktop' | 'both' | 'fit'

/** The Coding Agent's widths (its render check draws a page at the phone's and the desktop's) */
export const PHONE_WIDTH = 390
export const TABLET_WIDTH = 768
export const DESKTOP_WIDTH = 1280

/** In the order the menu lists them */
export const PREVIEW_WIDTHS: readonly PreviewWidth[] = ['mobile', 'tablet', 'desktop', 'both', 'fit']

/** The width a preview width draws the page at, in CSS pixels; null fills the window (Fit). */
export function previewFrameWidth(width: PreviewWidth): number | null {
  switch (width) {
    case 'mobile': return PHONE_WIDTH
    case 'tablet': return TABLET_WIDTH
    case 'desktop': return DESKTOP_WIDTH
    case 'both': return PHONE_WIDTH
    default: return null
  }
}

/** The gap between the phone and the desktop, and the stage's padding on each side */
export const BOTH_GAP = 16
export const STAGE_PADDING = 12

/**
 * Phone + desktop: the desktop drawn beside the phone at 1280px, scaled down to the room left
 * (never above 1, never below a quarter), as the Coding Agent does.
 */
export function bothScale(stageWidth: number): number {
  const room = stageWidth - PHONE_WIDTH - BOTH_GAP - 2 * STAGE_PADDING
  const factor = room / DESKTOP_WIDTH
  if (!Number.isFinite(factor)) return 0.25
  return Math.max(0.25, Math.min(1, factor))
}

type Translate = (key: string, values?: Record<string, unknown>) => string

type CaptionedVersion = Pick<ArtifactVersion, 'n' | 'changeNote' | 'restoredFrom' | 'author' | 'person'>

/** One version as a person reads it: "Version 3 · Adds a table · by you (latest)". */
export function versionCaption(version: CaptionedVersion, latest: number, t: Translate, memberId?: string): string {
  const other = otherAuthor(version.person, memberId)
  const parts = [
    t('artifacts.browser.versionOption', { n: version.n }),
    // A restore's own note ("Restored version 1") says what "restored from version 1" says
    version.restoredFrom === undefined ? version.changeNote?.trim() || undefined : undefined,
    version.restoredFrom !== undefined
      ? t('artifacts.browser.restoredFrom', { n: version.restoredFrom })
      : version.author === 'user'
        ? other ? t('artifacts.browser.byName', { name: other }) : t('artifacts.browser.byYou')
        : undefined,
  ].filter((part): part is string => Boolean(part))
  const text = parts.join(' · ')
  return version.n === latest ? `${text} ${t('artifacts.browser.latest')}` : text
}

/**
 * The version picker's choices, newest first. A version the list does not hold yet (the record
 * moved on before the list was read again) is still offered by its number, so the picker always
 * names the version shown.
 */
export function versionChoices(
  versions: readonly (CaptionedVersion & Pick<ArtifactVersion, 'unreadable'>)[],
  latest: number,
  viewing: number,
  t: Translate,
  memberId?: string,
): { n: number; label: string; unreadable: boolean }[] {
  const byN = new Map(versions.map(v => [v.n, v]))
  const numbers = new Set<number>(versions.map(v => v.n))
  for (let n = 1; n <= latest; n++) numbers.add(n)
  if (viewing >= 1) numbers.add(viewing)
  return [...numbers]
    .sort((a, b) => b - a)
    .map(n => {
      const version = byN.get(n)
      return {
        n,
        label: version ? versionCaption(version, latest, t, memberId) : versionCaption({ n, author: 'agent' }, latest, t),
        unreadable: Boolean(version?.unreadable),
      }
    })
}

/** Compare with…: every other version that can be read, newest first. */
export function compareChoices(
  versions: readonly Pick<ArtifactVersion, 'n' | 'unreadable'>[],
  viewing: number,
): number[] {
  return versions.filter(v => v.n !== viewing && !v.unreadable).map(v => v.n).sort((a, b) => b - a)
}

/** The pair the compare view shows for the version viewed and the one picked: older first. */
export function comparePair(viewing: number, other: number): { from: number; to: number } {
  return viewing < other ? { from: viewing, to: other } : { from: other, to: viewing }
}

/**
 * Restore: makes a new version equal to the one viewed. Nothing to restore on the latest; none
 * while creations are read-only (turned off, or the type not allowed).
 */
export function restoreState(viewing: number, latest: number, writable: boolean): 'latest' | 'read-only' | 'ready' {
  if (viewing >= latest) return 'latest'
  if (!writable) return 'read-only'
  return 'ready'
}
