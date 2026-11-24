/**
 * The design system in force, for the artifact tools (ART-32, #265).
 *
 * The lookup (`lookUpDesignSystem`: the project's `.nexgile/design-system/`, the tokens its code
 * defines, the person's default, the machine's default) runs on the chat's folder: a chat's or a
 * project's folder, a thread's worktree, a scheduled run's folder. What it finds reaches the
 * artifact three ways:
 *
 *  - the `create_artifact` quickstart of `html`, `slides`, `design` and `data` carries the DESIGN
 *    SYSTEM fragment (the same words the UI Designer gets) and, when a system is in force, a
 *    starter: the token CSS for a page, the canvas theme for a deck or a design;
 *  - a `slides` deck written without a `"theme"` gets the design system's theme, so it looks like
 *    the project in the viewer, the exports and the deck check (the deck docs promise this);
 *  - a `data` dashboard written without a `"brand"` gets the design system as its brand, drawn
 *    over its design style (ART-56);
 *  - the render check (ART-20) reports colours the version writes that the system does not have.
 *
 * Nothing here throws: an unreadable folder means no design system.
 */

import {
  artifactThemeCss,
  artifactThemeFor,
  colourKey,
  coloursOutsideDesignSystem,
  designSystemPromptFragment,
  DESIGN_SYSTEM_SECTION_TITLE,
  kitFontStylesheets,
  lookUpDesignSystem,
  offSystemFinding,
  type ArtifactTheme,
  type DesignSystemLookup,
} from '@nexgile/shared/design-system'
import type { RenderFinding } from '@nexgile/shared/artifacts/render-check'
import { brandOf, type DashboardBrand } from '@nexgile/shared/artifacts/data'
import { canvasThemeFromArtifactTheme, type CanvasTheme } from '@nexgile/ui/canvas/deck-tools'
import type { ArtifactType } from '@nexgile/core/types'

/**
 * The types made with a look: they get the design system (the issue's html starters, slides, design and data).
 * Not `app` yet: its look comes from `@nexgile/ui` and the design styles (ART-69), and its guide's starter is ART-72's.
 */
export const DESIGN_SYSTEM_ARTIFACT_TYPES: ReadonlySet<ArtifactType> = new Set<ArtifactType>(['html', 'slides', 'design', 'data'])

/** The types whose content is read for colours outside the design system (what they write as colour literals). */
const OFF_SYSTEM_CHECKED_TYPES: ReadonlySet<ArtifactType> = new Set<ArtifactType>(['html', 'svg', 'slides', 'design', 'data'])

/** The design system for a chat's folder, or undefined without a folder or when it cannot be read. */
export function lookUpArtifactDesignSystem(folder: string | undefined): DesignSystemLookup | undefined {
  if (!folder) return undefined
  try {
    return lookUpDesignSystem({ cwd: folder })
  } catch {
    return undefined
  }
}

/** A canvas theme as the deck JSON's `"theme"` object (what `resolveTheme` reads back). */
function canvasThemeJson(theme: CanvasTheme): Record<string, unknown> {
  return {
    background: theme.background,
    foreground: theme.foreground,
    muted: theme.muted,
    accent: theme.accent,
    surface: theme.surface,
    onAccent: theme.onAccent,
    fontFamily: theme.fontFamily,
    ...(theme.palette.length > 0 ? { palette: theme.palette } : {}),
  }
}

/** The deck theme a design system gives (light, its paper and ink), or undefined when none is in force. */
export function deckThemeFor(lookup: DesignSystemLookup | undefined): CanvasTheme | undefined {
  const theme = lookup ? artifactThemeFor(lookup) : undefined
  return theme ? canvasThemeFromArtifactTheme(theme, 'light') : undefined
}

function htmlStarter(theme: ArtifactTheme): string {
  const fonts = kitFontStylesheets(theme)
  return [
    'Starter for this page: begin its <style> with these variables (the design system in force on the artifact token names, light then dark) and use var(--accent), var(--paper), var(--ink), var(--ink-muted), var(--rule) and the font variables instead of colours and fonts of your own:',
    '```css',
    artifactThemeCss(theme),
    '```',
    ...(fonts.length > 0 ? [`Link the kit fonts the stacks use: ${fonts.map((href) => `<link rel="stylesheet" href="${href}">`).join(' ')}`] : []),
  ].join('\n')
}

function canvasStarter(type: 'slides' | 'design', theme: CanvasTheme): string {
  const what = type === 'slides' ? 'deck' : 'design'
  const lead =
    type === 'slides'
      ? 'Starter for this deck: leave "theme" out and the app gives it this theme, the design system in force as a canvas theme; write it yourself only to change it:'
      : 'Starter for this design: give it this "theme", the design system in force as a canvas theme:'
  return [lead, '```json', JSON.stringify({ theme: canvasThemeJson(theme) }, null, 2), '```', `Every other colour in the ${what} comes from this theme's colours and palette.`].join('\n')
}

/**
 * The DESIGN SYSTEM part of a type's quickstart guide: the prompt fragment and, when a system is
 * in force, the type's starter. '' for a type made without a look, or without a lookup.
 */
export function designSystemGuide(type: ArtifactType, lookup: DesignSystemLookup | undefined): string {
  if (!lookup || !DESIGN_SYSTEM_ARTIFACT_TYPES.has(type)) return ''
  const parts = [DESIGN_SYSTEM_SECTION_TITLE, designSystemPromptFragment(lookup)]
  const theme = artifactThemeFor(lookup, { showsApp: false })
  if (theme) {
    // An app never reaches here: it is not one of DESIGN_SYSTEM_ARTIFACT_TYPES yet (ART-72 gives it a starter)
    if (type === 'html') parts.push(htmlStarter(theme))
    else if (type === 'slides' || type === 'design') parts.push(canvasStarter(type, canvasThemeFromArtifactTheme(theme, 'light')))
    else if (type === 'data') {
      const colours = [theme.light.accent, ...theme.extra].filter((colour): colour is string => !!colour).slice(0, 8)
      if (colours.length > 0) parts.push(`Starter for this dashboard: give the series these colours, in order, with "colors": ${colours.join(', ')}.`)
      parts.push('Leave "brand" out: the app adds the design system in force as the dashboard\'s "brand", and draws its colours, fonts and corners over any "style".')
    }
  }
  return parts.join('\n\n')
}

/**
 * A `slides` deck without a `"theme"`, with the design system's theme added as its first key
 * (written into the text, so the rest of the agent's JSON keeps its exact form and its edits still
 * apply). Undefined when nothing changes: no system in force, a deck with a theme, or not a deck
 * object.
 */
export function withDesignSystemDeckTheme(content: string, lookup: DesignSystemLookup | undefined): { content: string; name?: string } | undefined {
  const theme = deckThemeFor(lookup)
  if (!theme) return undefined
  let spec: unknown
  try {
    spec = JSON.parse(content)
  } catch {
    return undefined
  }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec) || 'theme' in spec) return undefined
  const open = content.indexOf('{')
  if (open < 0) return undefined
  const value = JSON.stringify(canvasThemeJson(theme))
  const rest = content.slice(open + 1)
  const next = Object.keys(spec).length === 0 ? `${content.slice(0, open)}{"theme": ${value}${rest}` : `${content.slice(0, open)}{"theme": ${value},${rest}`
  const name = artifactThemeFor(lookup!)?.name
  return { content: next, ...(name ? { name } : {}) }
}

/**
 * ART-56 (#293): the design system in force as a dashboard's `"brand"` (its colours by role, light
 * and dark, further colours for the charts, kit fonts and corner radius), or undefined with none in
 * force. The renderer draws it over the dashboard's `style`, so the design system still wins.
 */
export function dashboardBrandFor(lookup: DesignSystemLookup | undefined): DashboardBrand | undefined {
  const theme = lookup ? artifactThemeFor(lookup) : undefined
  if (!theme) return undefined
  return brandOf({
    ...(theme.name ? { name: theme.name } : {}),
    light: theme.light,
    dark: theme.dark,
    colors: theme.extra,
    fonts: { display: theme.fonts.display?.kitFamily, text: theme.fonts.text?.kitFamily },
    ...(theme.radius ? { radius: theme.radius } : {}),
  })
}

/**
 * A `data` dashboard without a `"brand"`, with the design system's added as its first key (written
 * into the text, as a deck's theme is, so the agent's JSON keeps its form and its edits still
 * apply). Undefined when nothing changes: no system in force, a dashboard with a brand, or not a
 * dashboard object.
 */
export function withDesignSystemDashboardBrand(content: string, lookup: DesignSystemLookup | undefined): { content: string; name?: string } | undefined {
  const brand = dashboardBrandFor(lookup)
  if (!brand) return undefined
  let spec: unknown
  try {
    spec = JSON.parse(content)
  } catch {
    return undefined
  }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec) || 'brand' in spec) return undefined
  const open = content.indexOf('{')
  if (open < 0) return undefined
  const value = JSON.stringify(brand)
  const rest = content.slice(open + 1)
  const next = Object.keys(spec).length === 0 ? `${content.slice(0, open)}{"brand": ${value}${rest}` : `${content.slice(0, open)}{"brand": ${value},${rest}`
  return { content: next, ...(brand.name ? { name: brand.name } : {}) }
}

/** The result's words for a dashboard that got the design system's brand. */
export function dashboardBrandNote(name: string | undefined): string {
  return `The dashboard has no "brand", so the design system in force${name ? ` (${name})` : ''} was added as its "brand": its colours, fonts and corners are drawn over any "style". Leave it in later versions.`
}

/** The result's words for a deck that got the design system's theme. */
export function deckThemeNote(name: string | undefined): string {
  return `The deck has no "theme", so the design system in force${name ? ` (${name})` : ''} was added as its "theme". Leave it, or change it only when the person asks for another look.`
}

/**
 * The render check's "color" finding for colours the version writes that the design system in
 * force does not have (theme colours the app derives for a deck or design count as the system's),
 * or undefined.
 */
export function offSystemRenderFinding(type: ArtifactType, content: string, lookup: DesignSystemLookup | undefined): RenderFinding | undefined {
  if (!lookup?.found || !OFF_SYSTEM_CHECKED_TYPES.has(type)) return undefined
  let colours = coloursOutsideDesignSystem(content, lookup)
  if (colours.length > 0 && (type === 'slides' || type === 'design')) {
    const theme = artifactThemeFor(lookup)
    const derived = new Set<string>()
    if (theme) {
      for (const scheme of ['light', 'dark'] as const) {
        const canvas = canvasThemeFromArtifactTheme(theme, scheme)
        for (const colour of [canvas.background, canvas.foreground, canvas.muted, canvas.accent, canvas.surface, canvas.onAccent, ...canvas.palette]) {
          const key = colourKey(colour)
          if (key) derived.add(key)
        }
      }
    }
    colours = colours.filter((colour) => !derived.has(colourKey(colour.value) ?? ''))
  }
  const text = offSystemFinding(colours)
  return text ? { kind: 'color', text } : undefined
}
