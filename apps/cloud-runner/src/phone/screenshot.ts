/** A picture of a phone for an agent, on request with the refs of the parts that can be touched. */
import sharp from 'sharp'
import type { ScreenPixels } from '../screen/picture.ts'
import type { PhoneElement } from './tree.ts'

const QUALITY = 85
const LABEL = { size: 20, height: 26, perCharacter: 13 }

export async function screenshotOf(pixels: ScreenPixels, elements: readonly PhoneElement[]): Promise<Buffer> {
  const { width, height } = pixels
  const image = sharp(pixels.rgba, { raw: { width, height, channels: 4 } })
  const marks = elements.filter(({ takesTouch }) => takesTouch).map(({ ref, box }) => {
    const [x, y] = [Math.max(0, box.left), Math.max(0, box.top)]
    const wide = ref.length * LABEL.perCharacter + 8
    return `<rect x="${x + 1.5}" y="${y + 1.5}" width="${Math.min(width, box.right) - x - 3}" height="${Math.min(height, box.bottom) - y - 3}" fill="none" stroke="#d00000" stroke-width="3"/>`
      + `<rect x="${x}" y="${y}" width="${wide}" height="${LABEL.height}" fill="#d00000"/><text x="${x + 4}" y="${y + LABEL.size}" font-family="monospace" font-size="${LABEL.size}" font-weight="bold" fill="#ffffff">${ref}</text>`
  })
  const marked = marks.length === 0 ? image : image.composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${marks.join('')}</svg>`) }])
  return marked.jpeg({ quality: QUALITY }).toBuffer()
}
