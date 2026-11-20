/**
 * A deck's theme from the design system in force (ART-32, #265; used by ART-33, #266).
 *
 * `artifactThemeFor` (`@nexgile/shared/design-system`) gives an artifact its colours by role
 * (accent, paper, ink, muted, rule), its fonts mapped to the bundled kit, and further brand
 * colours. A deck that sets no `"theme"` of its own is drawn with these instead of the canvas
 * built-ins (`compileCanvasSpec(…, { defaultTheme })`); roles the design system leaves out keep
 * the built-in light or dark theme's.
 *
 * Canvas colours end up in SVG attributes and PowerPoint XML, which take hex only, so every colour
 * is read (hex, rgb(), hsl()) and written back as `#RRGGBB`; one that cannot be read is skipped.
 *
 * Pure and browser-safe.
 */

import type { ArtifactTheme, ArtifactThemeFont } from '@nexgile/shared/design-system/browser'
import { CANVAS_THEMES, normalizeColor, type CanvasTheme } from './canvas-spec'
import { contrastRatio, parseColour } from './deck-rules'

/** A colour as `#RRGGBB` (alpha dropped), or undefined when it cannot be read. */
export function hexColour(value: string | undefined): string | undefined {
  if (!value) return undefined
  const direct = normalizeColor(value)
  if (direct) return direct.slice(0, 7)
  // Tailwind/shadcn write channels without the function: "222 47% 11%"
  const bare = /^\s*-?[\d.]+(deg)?\s*[, ]\s*[\d.]+%\s*[, ]\s*[\d.]+%\s*$/.test(value) ? `hsl(${value})` : value
  const rgba = parseColour(bare)
  if (!rgba) return undefined
  const byte = (channel: number) => Math.round(Math.max(0, Math.min(255, channel))).toString(16).padStart(2, '0')
  return `#${byte(rgba[0])}${byte(rgba[1])}${byte(rgba[2])}`.toUpperCase()
}

/** `a` blended toward `b` by `amount` (0..1), both `#RRGGBB`. */
function mix(a: string, b: string, amount: number): string {
  const ca = parseColour(a)!
  const cb = parseColour(b)!
  const byte = (i: number) => Math.round(ca[i]! * (1 - amount) + cb[i]! * amount).toString(16).padStart(2, '0')
  return `#${byte(0)}${byte(1)}${byte(2)}`.toUpperCase()
}

/** The CSS font stack for a design-system font: its own families first, then the kit family it maps to. */
function fontStack(font: ArtifactThemeFont | undefined): string | undefined {
  if (!font) return undefined
  const names = [...font.stack, font.kitFamily]
    .map(name => name.trim().replace(/^['"]|['"]$/g, ''))
    .filter(name => name && /^[\w\s-]+$/.test(name))
  const unique = names.filter((name, i) => names.findIndex(other => other.toLowerCase() === name.toLowerCase()) === i)
  if (unique.length === 0) return undefined
  const generic = /mono/i.test(font.kitFamily) ? 'monospace' : /serif|literata|fraunces/i.test(font.kitFamily) && !/sans/i.test(font.kitFamily) ? 'serif' : 'sans-serif'
  const quoted = unique.filter(name => !['serif', 'sans-serif', 'monospace', 'system-ui'].includes(name.toLowerCase())).map(name => (/\s/.test(name) ? `'${name}'` : name))
  return [...quoted, generic].join(', ')
}

/**
 * The canvas theme for a deck drawn with `theme` in the `scheme` colour scheme. The dark scheme
 * applies only what the design system's dark theme sets, over its light roles and the built-in
 * dark theme.
 */
export function canvasThemeFromArtifactTheme(theme: ArtifactTheme, scheme: 'light' | 'dark' = 'light'): CanvasTheme {
  const base = CANVAS_THEMES[scheme]!
  const roles = scheme === 'dark' ? { ...pickInk(theme.light, theme.dark), ...theme.dark } : theme.light
  const background = hexColour(roles.paper) ?? base.background
  const foreground = hexColour(roles.ink) ?? base.foreground
  const accent = hexColour(roles.accent) ?? base.accent
  const muted = hexColour(roles.muted) ?? (roles.ink ? mix(foreground, background, 0.35) : base.muted)
  const surface = roles.paper || roles.ink ? mix(background, foreground, 0.06) : base.surface
  // Text on the accent: whichever of paper and ink reads better on it
  const onAccent = [background, foreground, '#FFFFFF', '#111111']
    .map(colour => ({ colour, ratio: contrastRatio(parseColour(colour)!, parseColour(accent)!) }))
    .sort((a, b) => b.ratio - a.ratio)[0]!.colour
  const palette = [accent, ...theme.extra.map(hexColour).filter((c): c is string => !!c)]
  for (const colour of base.palette) if (palette.length < 8 && !palette.includes(colour)) palette.push(colour)
  return {
    name: `design-system-${theme.level}`,
    background,
    foreground,
    muted,
    accent,
    surface,
    onAccent,
    fontFamily: fontStack(theme.fonts.text ?? theme.fonts.display) ?? base.fontFamily,
    palette: palette.filter((colour, i) => palette.indexOf(colour) === i),
    // Titles in the design system's display face when it has one (ART-55)
    ...(fontStack(theme.fonts.display) && { displayFont: fontStack(theme.fonts.display) }),
  }
}

/**
 * In the dark scheme a design system with only light colours would draw dark ink on the built-in
 * dark paper; keep its accent (and its light paper/ink only when the dark theme sets neither).
 */
function pickInk(light: ArtifactTheme['light'], dark: ArtifactTheme['dark']): ArtifactTheme['light'] {
  if (dark.paper || dark.ink) return light
  return { ...(light.accent && { accent: light.accent }) }
}
