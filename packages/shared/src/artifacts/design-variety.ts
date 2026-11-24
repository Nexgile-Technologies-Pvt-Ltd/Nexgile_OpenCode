/**
 * Variety across chats: the design styles the newest artifacts used.
 *
 * The design brief asks for a style "for the subject, not the one used last", but a new chat,
 * thread or UI Designer session has no memory of the last one, so the same kind of request landed on
 * the same style every time (Studio for most dashboards and app screens). The quickstart of a styled
 * type adds `recentDesignStylesNote` from the workspace's newest artifacts, so the rule can be kept
 * across chats. A design system in force still wins: the caller leaves the note out then.
 *
 * Browser-safe: plain string work only.
 */

import { getDesignStyle, type DesignStyleId } from './design-styles.ts'

/** How many of the newest styled artifacts the note looks at. */
export const RECENT_DESIGN_ARTIFACTS = 6

/** The types whose content names a design style. */
export const STYLE_NAMING_TYPES: ReadonlySet<string> = new Set(['html', 'slides', 'design', 'data'])

/** A style id from a name the content gives (`studio`, `Studio`, `studio-dark`), or undefined. */
function styleOf(name: unknown): DesignStyleId | undefined {
  if (typeof name !== 'string') return undefined
  const base = name.trim().toLowerCase().replace(/-dark$/, '')
  return base ? getDesignStyle(base)?.id : undefined
}

/**
 * The design style an artifact's content uses, when it names one: an html page's first
 * `kit:styles/<style>.css` link, a deck's or design's `"theme"` (a name, or `{ "base": name }`),
 * a dashboard's `"style"`. Undefined for anything else, and never throws.
 */
export function designStyleOfContent(type: string, content: string): DesignStyleId | undefined {
  // An html page names its style with a kit link; an app's `@style` line is not read here (ART-65)
  if (type === 'html') {
    const match = /kit:styles\/([a-z0-9-]+)\.css/i.exec(content)
    return match ? styleOf(match[1]) : undefined
  }
  if (!STYLE_NAMING_TYPES.has(type)) return undefined
  let spec: unknown
  try {
    spec = JSON.parse(content)
  } catch {
    return undefined
  }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return undefined
  const record = spec as Record<string, unknown>
  if (type === 'data') return styleOf(record.style)
  const theme = record.theme
  if (theme && typeof theme === 'object' && !Array.isArray(theme)) return styleOf((theme as Record<string, unknown>).base)
  return styleOf(theme)
}

/**
 * The line a quickstart adds after the guide: the styles of the newest artifacts, newest first,
 * each once. Empty when none named a style.
 */
export function recentDesignStylesNote(styles: readonly (DesignStyleId | undefined)[]): string {
  const seen: DesignStyleId[] = []
  for (const style of styles) if (style && !seen.includes(style)) seen.push(style)
  if (seen.length === 0) return ''
  return `Recently used design styles in this workspace, newest first: ${seen.join(', ')}. Choose a different style for this one unless the person asked for that look, it continues one of those artifacts (the same report series, the same deck), or the design system above applies to it.`
}
