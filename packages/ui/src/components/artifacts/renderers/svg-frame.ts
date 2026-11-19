/**
 * How an `svg` artifact is drawn and exported (ART-18, #251). Pure helpers: the page the
 * frame shows, the size it is drawn at, and an SVG → PNG conversion for Export (ART-36).
 *
 * The cleaned SVG (`@nexgile/shared/artifacts/svg`) is drawn in a frame with no scripts
 * (`sandbox=""`) and a policy that loads nothing but embedded pictures, so even a gap in
 * the cleaning cannot run code or reach the network, and the SVG's own `<style>` stays in
 * the frame instead of restyling the app.
 */

/** Nothing loads except embedded pictures and fonts; inline styles only. */
export const SVG_FRAME_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:"

export interface SvgFrameTheme {
  theme: 'light' | 'dark'
  /** The ink colour the SVG's `currentColor` takes (the viewer's token, resolved). */
  ink: string
}

/** The frame's page: the SVG filling it, on a transparent background, in the viewer's theme. */
export function svgFrameDocument(svg: string, { theme, ink }: SvgFrameTheme): string {
  const color = /^[#a-z0-9(),.%\s-]+$/i.test(ink) ? ink : 'CanvasText'
  return `<!doctype html><html lang="en" data-theme="${theme}" style="color-scheme:${theme}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${SVG_FRAME_CSP}"><style>html,body{margin:0;height:100%;background:transparent;color:${color};overflow:hidden}body>svg{display:block;width:100%;height:100%}</style></head><body>${svg}</body></html>`
}

export interface SvgIntrinsicSize {
  width?: number
  height?: number
  viewBox?: [number, number, number, number]
}

/** The size the SVG asks for: width/height, else its viewBox, else the browser default 300 × 150. */
export function svgNaturalSize(size: SvgIntrinsicSize): { width: number; height: number } {
  const box = size.viewBox
  if (size.width && size.height) return { width: size.width, height: size.height }
  if (size.width && box) return { width: size.width, height: (size.width * box[3]) / box[2] }
  if (size.height && box) return { width: (size.height * box[2]) / box[3], height: size.height }
  if (box) return { width: box[2], height: box[3] }
  return { width: size.width ?? 300, height: size.height ?? 150 }
}

/**
 * The drawn size. `fit` scales the picture (up or down) to the well's width and at most its
 * height; a number is a zoom factor of the natural size (1 = 100%).
 */
export function svgDrawnSize(
  natural: { width: number; height: number },
  zoom: 'fit' | number,
  well: { width: number; height: number },
): { width: number; height: number } {
  if (zoom !== 'fit') {
    const factor = Number.isFinite(zoom) && zoom > 0 ? zoom : 1
    return { width: Math.round(natural.width * factor), height: Math.round(natural.height * factor) }
  }
  const scale = Math.min(well.width / natural.width, well.height / natural.height)
  const factor = Number.isFinite(scale) && scale > 0 ? scale : 1
  return { width: Math.max(1, Math.floor(natural.width * factor)), height: Math.max(1, Math.floor(natural.height * factor)) }
}

/**
 * Draws an SVG to a PNG (the Export hook for `svg` and `mermaid`, ART-36). The SVG must be
 * self-contained (cleaned, colours written out): it is drawn as a picture, which loads
 * nothing and runs nothing. Browser only.
 */
export async function svgToPng(svg: string, size: { width: number; height: number }, options: { scale?: number; background?: string } = {}): Promise<Blob> {
  const scale = options.scale ?? 2
  const source = svg.includes('xmlns=') ? svg : svg.replace(/<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"')
  const sized = source.replace(/<svg\b([^>]*)>/, (whole, attrs: string) => {
    const rest = attrs.replace(/\s(width|height)="[^"]*"/g, '')
    return `<svg${rest} width="${size.width}" height="${size.height}">`
  })
  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    image.decoding = 'async'
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(size.width * scale)
    canvas.height = Math.round(size.height * scale)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('This system cannot draw a PNG.')
    if (options.background) {
      context.fillStyle = options.background
      context.fillRect(0, 0, canvas.width, canvas.height)
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The PNG could not be made.'))), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}
