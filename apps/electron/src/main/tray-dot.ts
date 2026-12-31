/** The icon in the bar of the system with a dot: the cloud may use folders of this computer (CLI-7). Drawn from the icon that is there, at each of its sizes. */
import type { NativeImage } from 'electron'

/** Blue, green, red: the order of a bitmap of Electron. */
const GREEN = [0x4a, 0xa3, 0x16] as const
/** On macOS the icon is a stencil: the bar gives it its colour. */
const STENCIL = [0, 0, 0] as const

/** A dot at the lower right with a gap around it, so that it is seen on every icon. The picture that came in stays as it is. */
export function drawDot(bitmap: Uint8Array, width: number, height: number, [blue, green, red]: readonly [number, number, number]): Buffer {
  const drawn = Buffer.from(bitmap)
  const radius = Math.min(width, height) * 0.24
  const gap = radius * 0.4
  const [atX, atY] = [width - radius, height - radius]
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const away = Math.hypot(x + 0.5 - atX, y + 0.5 - atY)
      const at = (y * width + x) * 4
      // how much of this point the dot covers, and how much of it the gap takes away
      const dot = Math.min(1, Math.max(0, radius - away + 0.5))
      const cut = Math.min(1, Math.max(0, radius + gap - away + 0.5))
      if (cut === 0) continue
      const parts = [blue, green, red, 255] as const
      for (let part = 0; part < 4; part += 1) drawn[at + part] = Math.round(drawn[at + part]! * (1 - cut) + parts[part]! * dot)
    }
  }
  return drawn
}

/** `dotted`: an empty picture, which gets it. */
export function withDot(icon: Pick<NativeImage, 'getScaleFactors' | 'getSize' | 'toBitmap'>, dotted: NativeImage, isStencil: boolean): NativeImage {
  for (const scaleFactor of icon.getScaleFactors()) {
    const { width, height } = icon.getSize(scaleFactor)
    const [w, h] = [Math.round(width * scaleFactor), Math.round(height * scaleFactor)]
    dotted.addRepresentation({ scaleFactor, width: w, height: h, buffer: drawDot(icon.toBitmap({ scaleFactor }), w, h, isStencil ? STENCIL : GREEN) })
  }
  if (isStencil) dotted.setTemplateImage(true)
  return dotted
}
