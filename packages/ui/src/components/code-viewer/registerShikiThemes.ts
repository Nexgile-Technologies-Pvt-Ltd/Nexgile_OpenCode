import { preloadHighlighter, registerCustomTheme, resolveTheme, type DiffsThemeNames } from '@pierre/diffs'
import { useEffect, useState } from 'react'
import { READABLE, mixed, parseColor, readableTheme, toHex, type Rgb } from '../../lib/code-colors'

const GLOBAL_THEME_KEY = '__craftShikiThemesRegistered__'

/**
 * Register craft-dark / craft-light Shiki themes once per runtime.
 * Prevents duplicate registration warnings during HMR or StrictMode re-mounts.
 */
export function registerCraftShikiThemes() {
  if (typeof globalThis === 'undefined') return
  const globalRef = globalThis as typeof globalThis & { [GLOBAL_THEME_KEY]?: boolean }
  if (globalRef[GLOBAL_THEME_KEY]) return
  globalRef[GLOBAL_THEME_KEY] = true

  registerCustomTheme('craft-dark', async () => {
    const theme = await resolveTheme('pierre-dark')
    return { ...theme, name: 'craft-dark', bg: 'transparent', colors: { ...theme.colors, 'editor.background': 'transparent' } }
  })

  registerCustomTheme('craft-light', async () => {
    const theme = await resolveTheme('pierre-light')
    return { ...theme, name: 'craft-light', bg: 'transparent', colors: { ...theme.colors, 'editor.background': 'transparent' } }
  })
}

type DiffTheme = Awaited<ReturnType<typeof resolveTheme>>

/**
 * The backgrounds of a difference that `@pierre/diffs` draws with a theme's own colours: the theme's, and on it the
 * tint of an added and a removed line, and of the changed words there (its `style.js`: 12% and 15% in light, 20% and
 * 20% in dark).
 */
export function diffLineColors(theme: Pick<DiffTheme, 'bg' | 'type' | 'colors'>): string[] {
  const background = parseColor(theme.bg)
  if (!background) return []
  const dark = theme.type !== 'light'
  const tint = (kind: 'added' | 'deleted', ansi: string, fallback: Rgb): string[] => {
    const base = parseColor(theme.colors?.[`gitDecoration.${kind}ResourceForeground`] ?? theme.colors?.[`terminal.${ansi}`] ?? '') ?? fallback
    const line = mixed(base, background, dark ? 0.2 : 0.12)
    return [toHex(line), toHex(mixed(base, line, dark ? 0.2 : 0.15))]
  }
  return [toHex(background), ...tint('added', 'ansiGreen', [0, 255, 0]), ...tint('deleted', 'ansiRed', [255, 0, 0])]
}

/** `diffLineColors` mixes in RGB and the browser in Lab: a little more than the contrast that is asked for */
const MIXED_OTHERWISE = 0.2

const READABLE_THEMES_KEY = '__readableDiffThemes__'

/**
 * The name of the theme for a difference whose code can be read on each of its lines, also on the tinted ones.
 * `surfaces` are the backgrounds that the code gets, for a theme without one (craft-dark, craft-light) and where the
 * page gives the tints; without them the theme's own count.
 */
export function readableDiffTheme(theme: string, surfaces?: readonly string[]): DiffsThemeNames {
  if (typeof globalThis === 'undefined' || (surfaces && !surfaces.length)) return theme as DiffsThemeNames
  const name = [theme, 'readable', ...(surfaces ?? []).map(color => color.replace('#', ''))].join('-')
  const globalRef = globalThis as typeof globalThis & { [READABLE_THEMES_KEY]?: Set<string> }
  const known = (globalRef[READABLE_THEMES_KEY] ??= new Set())
  if (!known.has(name)) {
    known.add(name)
    registerCustomTheme(name, async () => {
      const base = await resolveTheme(theme as DiffsThemeNames)
      return readableTheme(base, name, surfaces ?? diffLineColors(base), surfaces ? READABLE : READABLE + MIXED_OTHERWISE)
    })
  }
  return name as DiffsThemeNames
}

/**
 * The theme to give to a difference that is on the screen: the new one only after it was loaded. `@pierre/diffs` waits
 * for the theme that it was given first and then draws with the one that it was given last, which is an error
 * ("Theme … not found") while that one is still on its way.
 */
export function useLoadedDiffTheme(theme: DiffsThemeNames): DiffsThemeNames {
  const [shown, setShown] = useState(theme)
  useEffect(() => {
    if (shown === theme) return
    let wanted = true
    const show = () => { if (wanted) setShown(theme) }
    preloadHighlighter({ themes: [theme], langs: [] }).then(show, show)
    return () => { wanted = false }
  }, [theme, shown])
  return shown
}
