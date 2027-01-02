/**
 * What a gallery card shows (ART-28, #261), pure and browser-safe:
 * - which preview a type gets: a live one drawn from the content (`doc`: its title, a date line
 *   and its first lines; `code`: its first 12 lines), or the thumbnail the thumbnailer captured;
 * - the short date under the card ("2 days ago", "Nov 12");
 * - the card's accessible name ("Launch plan, Doc, updated 2 days ago");
 * - the well's tint per type, as a CSS variable a design system (ART-12) may set, with a default.
 */

import type { ArtifactConfig, ArtifactType } from '@nexgile/core/types'
import { ARTIFACT_BETA_TYPES } from '@nexgile/shared/artifacts/policy'
import { hostNow } from '../../../lib/host-clock'

export type GalleryPreviewKind = 'doc' | 'code' | 'thumbnail'

/** Types drawn from their content in the card; every other type shows its captured thumbnail. */
export const LIVE_PREVIEW_TYPES: ReadonlySet<ArtifactType> = new Set(['doc', 'code'])

/** Types the thumbnailer captures (ART-28): everything visual, i.e. all but the live previews. */
export const THUMBNAIL_TYPES: readonly ArtifactType[] = ['html', 'svg', 'mermaid', 'slides', 'design', 'data', 'sheet', 'whiteboard', 'app']

export function galleryPreviewKind(type: ArtifactType): GalleryPreviewKind {
  if (type === 'doc') return 'doc'
  if (type === 'code') return 'code'
  return 'thumbnail'
}

/** The first lines of code a card shows. */
export const CODE_PREVIEW_LINES = 12
/** How many lines of a doc's text a card shows, at most. */
export const DOC_PREVIEW_LINES = 6

export interface DocPreview {
  /** The doc's own title (its `# ` heading), else the artifact's name. */
  title: string
  /** The doc's first lines of text, Markdown taken off. */
  lines: string[]
}

const NAMED_CHARACTERS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Words outside a code span: links, images, HTML tags and emphasis taken off, then escapes read (`&lt;`, `\*`). */
function plainWords(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<\/?[A-Za-z][^>]*>|<!--.*?-->/g, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*\\])[*_]([^*_]+)[*_](?=[^\w*]|$)/g, '$1$2')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/&(?:([a-z]+)|#(\d{1,6})|#x([\da-f]{1,5}));/gi, (whole, name?: string, decimal?: string, hex?: string) => {
      if (name) return NAMED_CHARACTERS[name.toLowerCase()] ?? whole
      const code = decimal ? Number(decimal) : parseInt(hex!, 16)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    })
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
}

/** Inline Markdown taken off a line. What stands in a code span is kept letter for letter (`<NAME>`). */
export function plainText(line: string): string {
  const spans: string[] = []
  const words = line.replace(/(?<!\\)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (_whole, _ticks: string, code: string) => `\ue000${spans.push(code.trim()) - 1}\ue000`)
  return plainWords(words)
    .replace(/\ue000(\d+)\ue000/g, (_whole, at: string) => spans[Number(at)] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * A doc's card preview: the `# ` title (the artifact's name when the doc has none) and its first
 * lines: the summary, then section headings and paragraph text, without fences, tables or rules.
 * Renaming the artifact changes the card's caption, never this title.
 */
export function docPreview(content: string, fallbackTitle: string, maxLines = DOC_PREVIEW_LINES): DocPreview {
  const source = content.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  let title: string | undefined
  const lines: string[] = []
  let fence: string | null = null
  for (const raw of source.split('\n')) {
    const line = raw.trim()
    const fenceMark = /^(`{3,}|~{3,})/.exec(line)
    if (fence) {
      if (fenceMark && line.startsWith(fence)) fence = null
      continue
    }
    if (fenceMark) {
      fence = fenceMark[1]!
      continue
    }
    if (!line || /^(\||[-*_]{3,}$|\$\$)/.test(line)) continue
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line)
    if (heading && heading[1] === '#' && title === undefined && lines.length === 0) {
      title = plainText(heading[2]!)
      continue
    }
    const text = plainText(heading ? heading[2]! : line.replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '').replace(/^>\s?/, ''))
    if (text) lines.push(text)
    if (lines.length >= maxLines) break
  }
  return { title: title || fallbackTitle, lines }
}

/** A code artifact's first lines, tabs as two spaces, trailing blank lines dropped. */
export function codePreview(content: string, maxLines = CODE_PREVIEW_LINES): string {
  const lines = content.replace(/\r\n?/g, '\n').split('\n').slice(0, maxLines).map(line => line.replace(/\t/g, '  '))
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop()
  return lines.join('\n')
}

/**
 * Intl formatters are costly to build (about a millisecond each): a gallery draws many cards at a
 * time, so each one (per locale and options) is built once.
 */
const formatters = new Map<string, Intl.RelativeTimeFormat | Intl.DateTimeFormat>()
function relativeFormat(locale: string): Intl.RelativeTimeFormat {
  const key = `rel\u0000${locale}`
  let format = formatters.get(key) as Intl.RelativeTimeFormat | undefined
  if (!format) formatters.set(key, (format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })))
  return format
}
function dateFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `date\u0000${locale}\u0000${JSON.stringify(options)}`
  let format = formatters.get(key) as Intl.DateTimeFormat | undefined
  if (!format) formatters.set(key, (format = new Intl.DateTimeFormat(locale, options)))
  return format
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * The short date under a card: relative within a week ("just now" as the locale says it,
 * "5 minutes ago", "yesterday", "2 days ago"), then the day ("Nov 12"), with the year when it
 * is not this year ("Nov 12, 2025").
 */
export function shortArtifactDate(iso: string, now: Date = new Date(hostNow()), locale = 'en-US'): string {
  const then = new Date(iso)
  if (Number.isNaN(then.getTime())) return ''
  const diff = now.getTime() - then.getTime()
  const rtf = relativeFormat(locale)
  if (diff < MINUTE) return rtf.format(0, 'second')
  if (diff < HOUR) return rtf.format(-Math.floor(diff / MINUTE), 'minute')
  if (diff < DAY) return rtf.format(-Math.floor(diff / HOUR), 'hour')
  // Days by the calendar, so last night 23:00 is "yesterday" at 08:00
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOf(now) - startOf(then)) / DAY)
  if (days < 7) return rtf.format(-Math.max(1, days), 'day')
  const sameYear = then.getFullYear() === now.getFullYear()
  return dateFormat(locale, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) }).format(then)
}

/** The doc preview's date line, written out ("November 12, 2026"). */
export function longArtifactDate(iso: string, locale = 'en-US'): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : dateFormat(locale, { dateStyle: 'long' }).format(date)
}

/**
 * The well's tint per type: a design system's `--artifact-tint-<type>` when set, else the artifact
 * well (`--art-well`, ART-12) leaning toward one of the chart colours, so each type reads apart in
 * both themes without a colour of its own.
 */
export const ARTIFACT_TYPE_TINT_TOKENS: Record<ArtifactType, number> = {
  doc: 3,
  code: 8,
  html: 1,
  svg: 7,
  mermaid: 6,
  slides: 2,
  design: 5,
  sheet: 6,
  data: 3,
  whiteboard: 4,
  app: 2,
}

/** How far the well leans toward the type's chart colour. */
export const ARTIFACT_TINT_STRENGTH = 12

export function artifactTint(type: ArtifactType): string {
  return `var(--artifact-tint-${type}, color-mix(in srgb, var(--art-chart-${ARTIFACT_TYPE_TINT_TOKENS[type]}) ${ARTIFACT_TINT_STRENGTH}%, var(--art-well)))`
}

/** The values the card's accessible name is built from ("Launch plan, Doc, updated 2 days ago"). */
export function galleryCardLabelParts(artifact: Pick<ArtifactConfig, 'name' | 'type' | 'updatedAt'>, now?: Date, locale?: string) {
  return { name: artifact.name, type: artifact.type, when: shortArtifactDate(artifact.updatedAt, now, locale) }
}

/** The card's badges, in order. */
export function galleryBadges(artifact: Pick<ArtifactConfig, 'pinned' | 'origin' | 'type'>): Array<'pinned' | 'shared' | 'beta'> {
  const badges: Array<'pinned' | 'shared' | 'beta'> = []
  if (artifact.pinned) badges.push('pinned')
  if (artifact.origin === 'imported') badges.push('shared')
  if (ARTIFACT_BETA_TYPES.includes(artifact.type)) badges.push('beta')
  return badges
}
