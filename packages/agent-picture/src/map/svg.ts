/** The shapes of the map as a file that other programs read and that stays sharp at every size (GRF-1). Pure. */
import { ICONS } from './icons.ts'
import { isFromRight, type Shape } from './shapes.ts'

const number = (value: number): string => String(Math.round(value * 100) / 100)
/** What somebody wrote, as text: never as a part of the file. */
const written = (text: string): string => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`)

export interface SvgText {
  /** The name of the picture, read out by a screen reader. */
  title: string
  /** What stands below it. */
  lines: readonly string[]
}
export function svgOf(shapes: readonly Shape[], { width, height }: { width: number; height: number }, { ground, text, second, font }: { ground: string; text: string; second: string; font: string }, { title, lines }: SvgText): string {
  const foot = lines.length > 0 ? lines.length * 18 + 20 : 0
  const body = shapes.map((shape): string => {
    switch (shape.is) {
      case 'dots': return ''
      case 'rect': return `<rect x="${number(shape.x)}" y="${number(shape.y)}" width="${number(shape.width)}" height="${number(shape.height)}" rx="${number(shape.r)}" fill="${shape.fill ?? 'none'}"${shape.stroke ? ` stroke="${shape.stroke}" stroke-width="${number(shape.wide ?? 1)}"${dashed(shape.dash)}` : ''}/>`
      case 'line': {
        const [from, middle, to] = shape.points
        return `<path d="M${number(from.x)} ${number(from.y)}Q${number(middle.x)} ${number(middle.y)} ${number(to.x)} ${number(to.y)}" fill="none" stroke="${shape.stroke}" stroke-width="${number(shape.wide)}"${dashed(shape.dash)}/>`
      }
      case 'head': {
        const corners = [-0.42, 0.42].map((side) => `${number(shape.at.x - shape.size * Math.cos(shape.angle + side))} ${number(shape.at.y - shape.size * Math.sin(shape.angle + side))}`)
        return `<path d="M${number(shape.at.x)} ${number(shape.at.y)}L${corners.join('L')}Z" fill="${shape.fill}"/>`
      }
      // not by "middle" of the line: some programs do not know it
      case 'text': return `<text x="${number(shape.x)}" y="${number(shape.y + shape.size * 0.35)}" font-size="${number(shape.size)}" font-weight="${shape.weight}" fill="${shape.fill}"${isFromRight(shape.text) ? ' direction="rtl"' : ''}${shape.align === 'center' ? ' text-anchor="middle"' : isFromRight(shape.text) ? ' text-anchor="end"' : ''}>${written(shape.text)}</text>`
      case 'icon': return `<path transform="translate(${number(shape.x)} ${number(shape.y)}) scale(${number(shape.size / 24)})" d="${ICONS[shape.name].join(' ')}" fill="none" stroke="${shape.stroke}" stroke-width="2"/>`
    }
  })
  const words = lines.map((line, i) => `<text x="14" y="${number(height + 20 + i * 18)}" font-size="12" font-weight="${i === 0 ? 650 : 400}" fill="${i === 0 ? text : second}">${written(line)}</text>`)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${number(width)}" height="${number(height + foot)}" viewBox="0 0 ${number(width)} ${number(height + foot)}" font-family="${written(font)}" stroke-linecap="round" stroke-linejoin="round" role="img"><title>${written(title)}</title><rect width="100%" height="100%" fill="${ground}"/>${body.join('')}${words.join('')}</svg>`
}
const dashed = (dash: readonly number[] | undefined): string => (dash ? ` stroke-dasharray="${dash.map(number).join(' ')}"` : '')
