/**
 * DBR-10: covering parts of a picture before it is uploaded, so that no customer's name or number leaves the computer. What is
 * covered is painted over in the picture itself (`coverPicture`): the upload has the black boxes and nothing under them, and
 * nothing of what the original file says about itself. The boxes are in parts of the picture's width and height, so they stay
 * where they are when the window changes.
 */
export interface Box {
  id: number
  /** 0 to 1, from the left and the top. */
  x: number
  y: number
  width: number
  height: number
}

const MIN = 0.01
const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max)

/** Between the two corners that a person dragged; null for a press that did not move. */
export function boxBetween(id: number, a: { x: number; y: number }, b: { x: number; y: number }): Box | null {
  const [x1, x2] = [clamp(Math.min(a.x, b.x), 0, 1), clamp(Math.max(a.x, b.x), 0, 1)]
  const [y1, y2] = [clamp(Math.min(a.y, b.y), 0, 1), clamp(Math.max(a.y, b.y), 0, 1)]
  return x2 - x1 < MIN / 2 || y2 - y1 < MIN / 2 ? null : { id, x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
}

const STEP = 0.01
const BIG = 0.05
/** The arrow keys move a box, with Shift they change its size; it stays inside the picture. Null for another key. */
export function boxAfterKey(box: Box, key: string, resize: boolean, big = false): Box | null {
  const by = big ? BIG : STEP
  const [dx, dy] = key === 'ArrowLeft' ? [-by, 0] : key === 'ArrowRight' ? [by, 0] : key === 'ArrowUp' ? [0, -by] : key === 'ArrowDown' ? [0, by] : [0, 0]
  if (dx === 0 && dy === 0) return null
  return resize
    ? { ...box, width: clamp(box.width + dx, MIN, 1 - box.x), height: clamp(box.height + dy, MIN, 1 - box.y) }
    : { ...box, x: clamp(box.x + dx, 0, 1 - box.width), y: clamp(box.y + dy, 0, 1 - box.height) }
}

/** In pixels of the picture, outwards, so that no half pixel of what is covered shines through. */
export function pixelsOf(box: Box, width: number, height: number): { x: number; y: number; width: number; height: number } {
  const x = Math.floor(box.x * width)
  const y = Math.floor(box.y * height)
  return { x, y, width: Math.min(width, Math.ceil((box.x + box.width) * width)) - x, height: Math.min(height, Math.ceil((box.y + box.height) * height)) - y }
}

/** The picture with the boxes painted over, as a new file; a JPEG stays one, everything else becomes a PNG. */
export async function coverPicture(file: File, image: HTMLImageElement, boxes: readonly Box[]): Promise<File> {
  const [width, height] = [image.naturalWidth, image.naturalHeight]
  const canvas = image.ownerDocument.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const pen = canvas.getContext('2d')
  if (!pen) throw new Error('no canvas')
  const isJpeg = file.type === 'image/jpeg'
  if (isJpeg) {
    pen.fillStyle = '#fff'
    pen.fillRect(0, 0, width, height)
  }
  pen.drawImage(image, 0, 0, width, height)
  pen.fillStyle = '#000'
  for (const box of boxes) {
    const at = pixelsOf(box, width, height)
    pen.fillRect(at.x, at.y, at.width, at.height)
  }
  const type = isJpeg ? 'image/jpeg' : 'image/png'
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.92))
  if (!blob) throw new Error('the picture could not be written')
  return new File([blob], file.name.replace(/\.[a-z0-9]{1,5}$/i, '') + (isJpeg ? '.jpg' : '.png'), { type })
}
