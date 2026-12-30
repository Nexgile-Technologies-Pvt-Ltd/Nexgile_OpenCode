/** A diagram that was drawn from its text (docs/agents/sheets.md#diagrams), in the colours of a theme. What is kept names its colours by what they are for, `var(--_line)`, and this puts the colours in: the picture is the same one in the light, in the dark and on paper. */
export const DIAGRAM_COLOURS: Readonly<Record<'light' | 'dark', Readonly<Record<string, string>>>> = {
  light: { bg: '#ffffff', fg: '#1a1c1e', muted: '#5d6163', accent: '#009081', _text: '#1a1c1e', '_text-sec': '#5d6163', '_text-muted': '#6b6f71', '_text-faint': '#c6c7c7', _line: '#85888a', _arrow: '#3c3e40', '_node-fill': '#f8f8f8', '_node-stroke': '#b9bcbd', '_group-fill': '#ffffff', '_group-hdr': '#f1f2f2', '_inner-stroke': '#dfe0e0', '_key-badge': '#e7e8e8' },
  dark: { bg: '#17181a', fg: '#ececed', muted: '#a9acae', accent: '#0ab3a5', _text: '#ececed', '_text-sec': '#a9acae', '_text-muted': '#9a9da0', '_text-faint': '#4c4d4f', _line: '#85888a', _arrow: '#cccdcd', '_node-fill': '#1e1f21', '_node-stroke': '#5b5e60', '_group-fill': '#17181a', '_group-hdr': '#222325', '_inner-stroke': '#313234', '_key-badge': '#2c2d2f' },
}

/** The drawing with the colours of the theme in place of their names. `ground`: with a ground of its own, for a file that is opened anywhere. */
export function diagramIn(drawn: string, theme: 'light' | 'dark', { ground = false }: { ground?: boolean } = {}): string {
  const colours = DIAGRAM_COLOURS[theme]
  const svg = drawn.replace(/var\(--([\w-]+)\)/g, (_, name: string) => colours[name] ?? colours.fg!)
  return ground ? svg.replace(/^(<svg\b[^>]*>)/, `$1<rect width="100%" height="100%" fill="${colours.bg}"/>`) : svg
}

/** Its size, as the drawing says it. */
export function sizeOfDiagram(drawn: string): { width: number; height: number } | null {
  const [, width, height] = /^<svg\b[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"/.exec(drawn) ?? []
  return width === undefined || height === undefined ? null : { width: Number(width), height: Number(height) }
}
