/**
 * xterm.js colors and font from the app's theme tokens, so the terminal follows light / dark mode
 * and color themes.
 */

import type { ITheme } from '@xterm/xterm'

const DARK_ANSI = {
  black: '#1e1f22', red: '#f2777a', green: '#99cc99', yellow: '#ffcc66', blue: '#6699cc', magenta: '#cc99cc', cyan: '#66cccc', white: '#d3d7cf',
  brightBlack: '#6b6f76', brightRed: '#ff8f8f', brightGreen: '#b5e8a5', brightYellow: '#ffe08a', brightBlue: '#8fb8ef', brightMagenta: '#e0b0e8', brightCyan: '#8ee6e6', brightWhite: '#f5f6f7',
}

const LIGHT_ANSI = {
  black: '#1a1c1e', red: '#c4302b', green: '#2e7d32', yellow: '#9a6700', blue: '#1f5fbf', magenta: '#8e3fa8', cyan: '#0f7b85', white: '#9ca0a6',
  brightBlack: '#5f636a', brightRed: '#e0443e', brightGreen: '#3c9a40', brightYellow: '#b88400', brightBlue: '#2f74d8', brightMagenta: '#a752c4', brightCyan: '#14939e', brightWhite: '#c8ccd2',
}

/**
 * A CSS color in any syntax the page knows (oklch, color-mix, var(), …) as [r, g, b, a]: resolved
 * by the element's computed style, then painted on a 1×1 canvas, which always reads back as RGBA.
 */
function resolveColor(probe: HTMLElement, value: string): [number, number, number, number] | null {
  probe.style.color = ''
  probe.style.color = value
  const computed = getComputedStyle(probe).color
  if (!computed) return null
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.clearRect(0, 0, 1, 1)
  ctx.fillStyle = '#000'
  ctx.fillStyle = computed
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
  return [r!, g!, b!, (a ?? 255) / 255]
}

const rgb = (c: [number, number, number, number]) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`
const rgba = (c: [number, number, number, number], alpha: number) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha})`

export function readTerminalTheme(host: HTMLElement, isDark: boolean): ITheme {
  const probe = document.createElement('span')
  probe.style.display = 'none'
  host.appendChild(probe)
  try {
    const background = resolveColor(probe, 'var(--background)')
    const foreground = resolveColor(probe, 'var(--foreground)')
    const accent = resolveColor(probe, 'var(--accent)')
    // Opaque: the tokens may be translucent (window vibrancy), xterm needs a solid cell color
    const bg = background ? rgb(background) : (isDark ? '#1e1f22' : '#fcfdfe')
    const fg = foreground ? rgb(foreground) : (isDark ? '#eceff4' : '#1a1c1e')
    return {
      ...(isDark ? DARK_ANSI : LIGHT_ANSI),
      background: bg,
      foreground: fg,
      cursor: fg,
      cursorAccent: bg,
      selectionBackground: accent ? rgba(accent, 0.35) : (isDark ? 'rgba(167, 139, 250, 0.35)' : 'rgba(109, 40, 217, 0.25)'),
    }
  } finally {
    probe.remove()
  }
}

export function readTerminalFont(host: HTMLElement): string {
  const font = getComputedStyle(host).getPropertyValue('--font-mono').trim()
  return font || 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
}
