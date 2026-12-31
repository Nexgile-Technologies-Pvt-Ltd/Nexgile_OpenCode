/**
 * How the tree of a JSON value looks, in a message and in the preview: no background of its own, so that the well behind it shows, and
 * the app's own fixed-width letters. The library's words beside a value ("2 items") and its red are too pale to read on our light
 * background (2.1 and 4.49 to 1, where 4.5 is the least), so those are ours.
 */
import { vscodeTheme } from '@uiw/react-json-view/vscode'
import { githubLightTheme } from '@uiw/react-json-view/githubLight'

const OURS = {
  '--w-rjv-font-family': 'var(--font-mono, ui-monospace, monospace)',
  '--w-rjv-background-color': 'transparent',
  '--w-rjv-info-color': 'var(--text-secondary)',
}

export const jsonDarkTheme = { ...vscodeTheme, ...OURS }

export const jsonLightTheme = {
  ...githubLightTheme,
  ...OURS,
  '--w-rjv-type-boolean-color': '#b31d28',
  '--w-rjv-type-null-color': '#b31d28',
}
