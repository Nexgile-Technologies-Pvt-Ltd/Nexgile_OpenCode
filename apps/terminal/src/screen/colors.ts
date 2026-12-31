/** The colours of the program: few, each with a meaning that also stands in words or signs, on the ground that the terminal has. */

export type Tone = 'accent' | 'good' | 'warn' | 'bad' | 'quiet'

export interface Style {
  tone?: Tone
  bold?: true
  italic?: true
  underline?: true
  strike?: true
  /** The place of the cursor, or the row that is chosen */
  inverse?: true
}

export type ColorDepth = 'none' | 'basic' | '256' | 'true'

/** At least 4.5 to 1 on a black and on a white ground (test/colors.test.ts). */
export const PALETTE: Record<'dark' | 'light', Record<Tone, readonly [number, number, number]>> = {
  dark: { accent: [102, 209, 197], good: [127, 214, 164], warn: [240, 195, 109], bad: [242, 154, 143], quiet: [139, 152, 157] },
  light: { accent: [11, 104, 96], good: [26, 112, 55], warn: [125, 78, 0], bad: [180, 35, 24], quiet: [87, 96, 106] },
}
const IN_256: Record<'dark' | 'light', Record<Tone, number>> = {
  dark: { accent: 79, good: 115, warn: 221, bad: 210, quiet: 245 },
  light: { accent: 23, good: 22, warn: 94, bad: 124, quiet: 240 },
}
/** The sixteen that a person chose for their terminal: they fit its ground by themselves */
const IN_16: Record<Tone, number> = { accent: 36, good: 32, warn: 33, bad: 31, quiet: 90 }

export function colorDepth(env: NodeJS.ProcessEnv = process.env, isTerminal = true): ColorDepth {
  if (env.NO_COLOR) return 'none'
  const forced = env.FORCE_COLOR
  if (forced !== undefined) return ({ 0: 'none', false: 'none', 1: 'basic', true: 'basic', '': 'basic', 2: '256', 3: 'true' } as Record<string, ColorDepth>)[forced] ?? 'basic'
  if (!isTerminal || env.TERM === 'dumb') return 'none'
  if (/^(truecolor|24bit)$/i.test(env.COLORTERM ?? '') || env.WT_SESSION) return 'true'
  if (/256color|kitty|ghostty|alacritty|direct/.test(env.TERM ?? '')) return '256'
  return 'basic'
}

/** Turns a style into the terminal's codes. Without colour the meaning stays: bold, underline and the inverse row are no colours. */
export function styler(depth: ColorDepth, ground: 'dark' | 'light'): (text: string, style?: Style) => string {
  return (text, style) => {
    if (!style || !text) return text
    const codes: Array<number | string> = []
    if (style.bold) codes.push(1)
    if (style.italic) codes.push(3)
    if (style.underline) codes.push(4)
    if (style.inverse) codes.push(7)
    if (style.strike) codes.push(9)
    if (style.tone && depth !== 'none') {
      codes.push(depth === 'true' ? `38;2;${PALETTE[ground][style.tone].join(';')}` : depth === '256' ? `38;5;${IN_256[ground][style.tone]}` : IN_16[style.tone])
    }
    return codes.length ? `\x1b[${codes.join(';')}m${text}\x1b[0m` : text
  }
}

/** Whether the terminal's ground is light, by its answer to OSC 11 (`rgb:ffff/ffff/ffff`), else by COLORFGBG; null when nothing says so. */
export function isLightGround(answer: string | null, env: NodeJS.ProcessEnv = process.env): boolean | null {
  const rgb = answer && /rgba?:([\da-f]+)\/([\da-f]+)\/([\da-f]+)/i.exec(answer)
  if (rgb) {
    const [r, g, b] = rgb.slice(1, 4).map((part) => parseInt(part, 16) / (16 ** part.length - 1)) as [number, number, number]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5
  }
  const ground = /;(\d+)$/.exec(env.COLORFGBG ?? '')?.[1]
  return ground === undefined ? null : ground === '7' || ground === '15'
}
