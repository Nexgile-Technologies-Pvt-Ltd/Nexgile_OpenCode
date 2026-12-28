/**
 * The picture of the page, made when the person presses the button for it and at no other time.
 *
 * First what is secret is found and covered (secrets.ts). Then, where the browser can take a picture of its own tab and the
 * person agrees to its question, that is used: only of this very tab, which the picture has to prove with a word that we gave
 * the tab before; a picture of anything else is thrown away unseen. Otherwise the page is drawn (draw.ts). What is
 * covered is painted over once more in the picture itself, at every place where it stood while the picture was made.
 *
 * It fails rather than show something that should be covered: the caller then says that no picture can be made here.
 */
import { drawPage, MOST_PIXELS } from './draw.ts'
import { h } from './dom.ts'
import { findSecrets, type Box } from './secrets.ts'

const COVER = '#33403e'
/** A picture larger than this is made smaller by JPEG. */
const MOST_BYTES = 2_000_000

interface TabTrack extends MediaStreamTrack {
  getCaptureHandle?(): { handle?: string } | null
}
interface TabDevices {
  setCaptureHandleConfig?(config: { handle: string; permittedOrigins: string[] }): void
  getDisplayMedia(wish: object): Promise<MediaStream>
}
declare const ImageCapture: (new (track: MediaStreamTrack) => { grabFrame(): Promise<ImageBitmap> }) | undefined

const wait = (milliseconds: number) => new Promise((done) => setTimeout(done, milliseconds))

export function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The frame of this tab, or null: the browser cannot, the person said no, or it is a picture of something else. */
async function frameOfThisTab(): Promise<ImageBitmap | null> {
  const devices = navigator.mediaDevices as unknown as TabDevices | undefined
  // enlarged with two fingers, the tab's picture shows only a part, and nobody could say which
  if (!devices?.setCaptureHandleConfig || typeof ImageCapture === 'undefined' || (visualViewport?.scale ?? 1) !== 1) return null
  const word = randomId()
  let stream: MediaStream | null = null
  try {
    devices.setCaptureHandleConfig({ handle: word, permittedOrigins: [location.origin] })
    stream = await devices.getDisplayMedia({ video: { displaySurface: 'browser' }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude' })
    const track = stream.getVideoTracks()[0] as TabTrack
    if (track.getCaptureHandle?.()?.handle !== word) return null
    // the browser's own line about the picture moves the page
    await wait(300)
    const frame = await new ImageCapture(track).grabFrame()
    // with black bars beside the page nobody could say where in it something stands
    return Math.abs((frame.width * innerHeight) / (frame.height * innerWidth) - 1) < 0.02 ? frame : null
  } catch {
    return null
  } finally {
    stream?.getTracks().forEach((track) => track.stop())
  }
}

export interface PictureWish {
  /** The customer's selectors (`private`). */
  customers: string
  /** `drawn`: never ask for the tab. */
  how: string
  /** The element with our window: covers are put into its shadow root, above everything on the page. */
  host: Element
  isOurs(element: Element): boolean
}

export async function takePicture({ customers, how, host, isOurs }: PictureWish): Promise<HTMLCanvasElement> {
  const root = host.shadowRoot!
  let secrets = findSecrets(customers, host, isOurs)
  const covered = new Map<string, Box>()
  let frame: ImageBitmap | null = null
  if (how !== 'drawn') {
    const layer = h('div', { class: 'covers' })
    ;(root.querySelector('dialog') ?? root).append(layer)
    let isOver = false
    let problem: unknown
    const cover = () => {
      for (const box of secrets.boxes) covered.set([box.x, box.y, box.width, box.height].join(), box)
      layer.replaceChildren(
        ...secrets.boxes.map((box) => {
          const element = h('div')
          element.style.cssText = `position:fixed;left:${box.x - 2}px;top:${box.y - 2}px;width:${box.width + 4}px;height:${box.height + 4}px;background:${COVER}`
          return element
        }),
      )
    }
    /** Where they are now, as long as the person thinks about the browser's question; on a very large page less often. */
    const coverAgain = () => {
      if (isOver) return
      const started = performance.now()
      try {
        secrets = findSecrets(customers, host, isOurs)
      } catch (error) {
        problem = error
        return
      }
      cover()
      setTimeout(() => requestAnimationFrame(coverAgain), 3 * (performance.now() - started))
    }
    try {
      cover()
      requestAnimationFrame(coverAgain)
      frame = await frameOfThisTab()
    } finally {
      isOver = true
      layer.remove()
    }
    if (problem) throw problem
    if (!frame) secrets = findSecrets(customers, host, isOurs)
  }
  let canvas: HTMLCanvasElement
  if (frame) {
    const smaller = Math.min(1, Math.sqrt(MOST_PIXELS / (frame.width * frame.height)))
    canvas = h('canvas', { width: Math.round(frame.width * smaller), height: Math.round(frame.height * smaller) })
    canvas.getContext('2d')!.drawImage(frame, 0, 0, canvas.width, canvas.height)
    frame.close()
  } else canvas = drawPage(secrets, (element) => element === host || isOurs(element))
  const scale = canvas.width / innerWidth
  paintOver(canvas, (frame ? [...covered.values()] : secrets.boxes).map((box) => ({ x: (box.x - 2) * scale, y: (box.y - 2) * scale, width: (box.width + 4) * scale, height: (box.height + 4) * scale })))
  return canvas
}

/** Boxes in the picture's own pixels. Nothing of what was there is left. */
export function paintOver(canvas: HTMLCanvasElement, boxes: readonly Box[]): void {
  const pen = canvas.getContext('2d')!
  pen.setTransform(1, 0, 0, 1, 0, 0)
  pen.fillStyle = COVER
  for (const box of boxes) {
    const x = Math.floor(box.x)
    const y = Math.floor(box.y)
    pen.fillRect(x, y, Math.ceil(box.x + box.width) - x, Math.ceil(box.y + box.height) - y)
  }
}

export async function fileOf(canvas: HTMLCanvasElement): Promise<Blob> {
  const make = (type: string, quality?: number) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality))
  const exact = await make('image/png')
  const file = exact && exact.size > MOST_BYTES ? ((await make('image/jpeg', 0.85)) ?? exact) : exact
  if (!file) throw new Error('The picture could not be made')
  return file
}
