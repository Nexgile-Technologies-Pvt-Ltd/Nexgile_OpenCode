import { describe, expect, it } from 'bun:test'
import { codeToHtml } from 'shiki'
import { READABLE, codeColorsOf, contrastRatio, paleCodeColors, parseColor, readableCodeColors, readableTheme, readableTokenColor } from '../code-colors'

const contrast = (a: string, b: string) => contrastRatio(parseColor(a)!, parseColor(b)!)

describe('readableTokenColor', () => {
  it('keeps a colour that already reads at 4.5:1', () => {
    expect(readableTokenColor('#24292e', '#ffffff')).toBe('#24292e')
  })

  it('darkens on a light page and lightens on a dark one until it reads', () => {
    const light = readableTokenColor('#d73a49', '#fcfdfe')
    expect(light).not.toBe('#d73a49')
    expect(contrast(light, '#fcfdfe')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(readableTokenColor('#6a737d', 'rgb(13, 14, 16)'), 'rgb(13, 14, 16)')).toBeGreaterThanOrEqual(4.5)
  })

  it('leaves colours it cannot read alone', () => {
    expect(readableTokenColor('var(--x)', '#fff')).toBe('var(--x)')
    expect(readableTokenColor('#d73a49', 'var(--x)')).toBe('#d73a49')
    expect(readableTokenColor('#d73a49', [])).toBe('#d73a49')
  })

  it('reads on each of several backgrounds, and goes no further than the worst of them asks for', () => {
    const lines = ['#ffffff', '#e2f3e5', '#ffd7d5']
    const color = readableTokenColor('#22863a', lines)
    for (const line of lines) expect(contrast(color, line)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(color, '#ffd7d5')).toBeLessThan(5.2)
  })

  it('counts what a colour lets through, and gives a whole one in its place', () => {
    // vitesse-light writes comments and brackets with an alpha of their own
    const color = readableTokenColor('#24292e80', '#ffffff')
    expect(color).toMatch(/^#[0-9a-f]{6}$/)
    expect(contrast(color, '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(readableTokenColor('#24292ee0', '#ffffff')).toBe('#24292ee0')
  })

  it('goes to the side where there is more room on a background in the middle', () => {
    // On this grey white reaches 3.9:1 and black 5.3:1
    expect(contrast(readableTokenColor('#808080', '#808080'), '#808080')).toBeGreaterThanOrEqual(4.5)
  })
})

describe('the colours of a theme', () => {
  it('only the pale ones are replaced, each by its own hue', async () => {
    const replaced = await readableCodeColors('github-light', ['#f4f5f6'])
    expect(Object.keys(replaced)).toContain('#e36209')
    expect(replaced).not.toHaveProperty('#24292e')
    expect(replaced).not.toHaveProperty('#6f42c1')
    for (const color of Object.values(replaced)) expect(contrast(color, '#f4f5f6')).toBeGreaterThanOrEqual(READABLE)
    const [r, g, b] = parseColor(replaced['#e36209']!)!
    expect(r).toBeGreaterThan(g)
    expect(g).toBeGreaterThan(b)
  })

  it('and the highlighter writes them', async () => {
    const colorReplacements = await readableCodeColors('github-light', ['#f4f5f6'])
    const colors = (html: string) => [...html.matchAll(/<span style="color:(#[0-9a-f]{6})/gi)].map(match => match[1]!)
    const code = 'export const LIMIT = 42 // most'
    expect(colors(await codeToHtml(code, { lang: 'ts', theme: 'github-light' })).some(color => contrast(color, '#f4f5f6') < 4.5)).toBe(true)
    const readable = colors(await codeToHtml(code, { lang: 'ts', theme: 'github-light', colorReplacements }))
    expect(readable.length).toBeGreaterThan(3)
    expect(readable.filter(color => contrast(color, '#f4f5f6') < 4.5)).toEqual([])
  })

  it('stay as they are for a theme of another place, and without a background', async () => {
    expect(await readableCodeColors('craft-light', ['#ffffff'])).toEqual({})
    expect(await readableCodeColors('github-light', [])).toEqual({})
  })

  it('a theme under another name keeps everything else', () => {
    const theme = { name: 'a', type: 'light', fg: '#cccccc', bg: '#ffffff', colors: { 'editor.foreground': '#cccccc', 'editor.background': '#ffffff' }, settings: [{ settings: { foreground: '#cccccc', background: '#ffffff' } }, { scope: 'comment', settings: { foreground: '#AAAAAA', fontStyle: 'italic' } }, { scope: 'string', settings: { fontStyle: 'bold' } }, { scope: 'number', settings: { foreground: '#000000' } }] } as never
    const readable = readableTheme(theme, 'b', ['#ffffff']) as unknown as { name: string; fg: string; bg: string; colors: Record<string, string>; settings: { scope?: string; settings: Record<string, string> }[] }
    expect(readable.name).toBe('b')
    expect(paleCodeColors(readable as never, ['#ffffff'])).toEqual({})
    expect(codeColorsOf(readable as never)).not.toContain('#AAAAAA')
    expect(readable.fg).toBe(readable.colors['editor.foreground']!)
    expect(readable.bg).toBe('#ffffff')
    expect(readable.settings[1]!.settings.fontStyle).toBe('italic')
    expect(readable.settings[2]).toEqual({ scope: 'string', settings: { fontStyle: 'bold' } })
    expect(readable.settings[3]!.settings.foreground).toBe('#000000')
  })
})
