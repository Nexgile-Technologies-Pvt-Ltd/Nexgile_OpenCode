/** The customer's colour, and black or white on it, whichever can be read better. */
export const OUR_COLOR = '#00796b'

/** The relative luminance of `#rrggbb` (WCAG 2). */
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const part = parseInt(hex.slice(at, at + 2), 16) / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** White has at least the contrast of black below this luminance: (1.05 / (l + .05)) = ((l + .05) / .05). */
export const textOn = (hex: string): string => (luminance(hex) > 0.179 ? '#000' : '#fff')

/** Any colour a style sheet knows as `#rrggbb`; ours for one that is none, or that lets something shine through. */
export function hexOf(color: string | null | undefined): string {
  const pen = color ? document.createElement('canvas').getContext('2d') : null
  if (!pen) return OUR_COLOR
  pen.fillStyle = OUR_COLOR
  pen.fillStyle = color!
  const hex = String(pen.fillStyle)
  return /^#[0-9a-f]{6}$/i.test(hex) ? hex : OUR_COLOR
}
