/**
 * VS Code color themes (#67) as Monaco themes. A theme file has `colors` (workbench colors, of
 * which Monaco uses the editor ones) and `tokenColors` (TextMate scope rules). The code editor
 * tokenizes contributed grammars with TextMate scopes, so the scope rules apply as Monaco token rules.
 * Pure: the main process reads the files (and `include`s), the renderer defines the theme.
 */

export interface VsCodeThemeTokenColor {
  name?: string
  scope?: string | string[]
  settings?: { foreground?: string; background?: string; fontStyle?: string }
}

/** A theme file with its `include`s already merged. */
export interface VsCodeThemeData {
  name?: string
  type?: string
  colors: Record<string, string>
  tokenColors: VsCodeThemeTokenColor[]
}

export interface MonacoThemeData {
  base: 'vs' | 'vs-dark' | 'hc-black' | 'hc-light'
  inherit: boolean
  rules: Array<{ token: string; foreground?: string; background?: string; fontStyle?: string }>
  colors: Record<string, string>
}

/** "#abc", "#abcd", "#aabbcc" or "#aabbccdd" as "#aabbcc[dd]"; undefined when not a hex color. */
export function normalizeColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const hex = value.trim().replace(/^#/, '')
  if (!/^[0-9a-f]+$/i.test(hex)) return undefined
  if (hex.length === 3 || hex.length === 4) return `#${hex.split('').map(c => c + c).join('')}`.toLowerCase()
  if (hex.length === 6 || hex.length === 8) return `#${hex}`.toLowerCase()
  return undefined
}

/** Merges a parent (included) theme under a child theme. */
export function mergeThemeData(parent: VsCodeThemeData, child: VsCodeThemeData): VsCodeThemeData {
  return {
    ...(child.name ?? parent.name ? { name: child.name ?? parent.name } : {}),
    ...(child.type ?? parent.type ? { type: child.type ?? parent.type } : {}),
    colors: { ...parent.colors, ...child.colors },
    tokenColors: [...parent.tokenColors, ...child.tokenColors],
  }
}

/** Reads the parts of a parsed theme file the app uses (tokenColors given as a file path are left out). */
export function readThemeData(raw: unknown): VsCodeThemeData & { include?: string } {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const colors: Record<string, string> = {}
  if (data.colors && typeof data.colors === 'object') {
    for (const [key, value] of Object.entries(data.colors as Record<string, unknown>)) {
      if (typeof value === 'string') colors[key] = value
    }
  }
  const tokenColors = Array.isArray(data.tokenColors)
    ? data.tokenColors.filter((item): item is VsCodeThemeTokenColor => !!item && typeof item === 'object')
    : []
  return {
    ...(typeof data.name === 'string' ? { name: data.name } : {}),
    ...(typeof data.type === 'string' ? { type: data.type } : {}),
    ...(typeof data.include === 'string' ? { include: data.include } : {}),
    colors,
    tokenColors,
  }
}

function fontStyle(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const parts = value.split(/\s+/).filter(part => ['italic', 'bold', 'underline', 'strikethrough'].includes(part))
  return parts.join(' ')
}

/** The Monaco theme for a VS Code theme. `uiTheme` (from the contribution) picks the base. */
export function toMonacoTheme(theme: VsCodeThemeData, uiTheme: MonacoThemeData['base']): MonacoThemeData {
  const rules: MonacoThemeData['rules'] = []
  const colors: Record<string, string> = {}
  for (const [key, value] of Object.entries(theme.colors)) {
    const color = normalizeColor(value)
    if (color) colors[key] = color
  }
  for (const entry of theme.tokenColors) {
    const settings = entry.settings ?? {}
    const foreground = normalizeColor(settings.foreground)?.slice(1)
    const background = normalizeColor(settings.background)?.slice(1)
    const style = fontStyle(settings.fontStyle)
    const rule = {
      ...(foreground ? { foreground } : {}),
      ...(background ? { background } : {}),
      ...(style !== undefined ? { fontStyle: style } : {}),
    }
    if (Object.keys(rule).length === 0) continue
    const scopes = entry.scope === undefined
      ? ['']
      : (Array.isArray(entry.scope) ? entry.scope : entry.scope.split(',')).map(scope => String(scope).trim())
    for (const scope of scopes) {
      // Monaco matches tokens by dotted prefix; descendant selectors ("meta.x string") match on their last part
      const token = scope.split(/\s+/).pop() ?? ''
      if (scope && !token) continue
      rules.push({ token, ...rule })
    }
    // Global settings (no scope) are the editor's default colors
    if (entry.scope === undefined) {
      if (foreground && !colors['editor.foreground']) colors['editor.foreground'] = `#${foreground}`
      if (background && !colors['editor.background']) colors['editor.background'] = `#${background}`
    }
  }
  return { base: uiTheme, inherit: true, rules, colors }
}
