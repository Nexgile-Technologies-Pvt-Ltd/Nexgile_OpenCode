/**
 * The page that draws a film and encodes it (CWK-5): a page of its own in the same Chromium, without a network. It gets the pictures of the
 * browsers, draws them beside each other and hands back what the browser's encoder made of them, and a JPEG where one is asked for.
 * The encoder is offered on secure pages only, so the page has an https address that is answered here and never asked of anybody.
 */
import type { Browser } from 'playwright-core'
import type { BrowserHostLog } from '../log'
import type { Box, Place } from './layout'
import type { EncodedPicture, WebmInput } from './webm'

/** What changes with one picture of the film. */
export interface DrawnFrame {
  at: number
  whole: boolean
  /** New pictures (JPEG, base64), each with the place it goes to. */
  shots: Array<{ place: Place; data: string; name: string }>
  /** Where the places stand in this picture. */
  boxes: Partial<Record<Place, Box>>
  /** Whether a JPEG of it is wanted. */
  isShown: boolean
}

export interface FilmPage {
  /** Answers what the film is encoded as; null when this browser can encode none, and only pictures come. */
  begin(film: { width: number; height: number; bitsPerSecond: number }): Promise<WebmInput['codec'] | null>
  draw(frames: readonly DrawnFrame[]): Promise<{ encoded: EncodedPicture[]; shown: Uint8Array[]; error?: string }>
  end(): Promise<{ encoded: EncodedPicture[]; error?: string }>
  close(): Promise<void>
}

const ADDRESS = 'https://film.invalid/'
const BACKGROUND = '#20303a'
const NAME_COLOR = '#e6eef1'

const SCRIPT = String.raw`
window.__nexgileFilm = (() => {
  let canvas, ctx, encoder, failed, length = 0
  let made = []
  const now = {}

  const toBase64 = (bytes) => {
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    return btoa(binary)
  }
  const image = async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    return createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
  }
  const taken = () => { const all = made; made = []; return all }

  function paint(boxes) {
    ctx.fillStyle = '${BACKGROUND}'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    for (const place of ['wide', 'narrow']) {
      const box = boxes[place], shot = now[place]
      if (!box || !shot) continue
      const scale = Math.min(box.width / shot.image.width, box.height / shot.image.height)
      const width = shot.image.width * scale, height = shot.image.height * scale
      const x = box.x + (box.width - width) / 2, y = box.y + (box.height - height) / 2
      const isFull = width >= canvas.width - 1 && height >= canvas.height - 1
      ctx.save()
      if (!isFull) {
        ctx.beginPath()
        ctx.roundRect(x, y, width, height, place === 'narrow' ? 22 : 10)
        ctx.clip()
      }
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(shot.image, x, y, width, height)
      ctx.restore()
      if (shot.name) {
        ctx.fillStyle = '${NAME_COLOR}'
        ctx.font = '500 20px system-ui, -apple-system, "Segoe UI", "Noto Sans", sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(shot.name, box.x + box.width / 2, box.y + box.height + 20, Math.max(box.width, 200))
      }
    }
  }

  return {
    async begin(film) {
      canvas = new OffscreenCanvas(film.width, film.height)
      ctx = canvas.getContext('2d')
      if (typeof VideoEncoder === 'undefined') return null
      for (const [codec, name] of [['vp09.00.31.08', 'V_VP9'], ['vp8', 'V_VP8']]) {
        const config = { codec, width: film.width, height: film.height, bitrate: film.bitsPerSecond, framerate: 10 }
        const can = await VideoEncoder.isConfigSupported(config).catch(() => null)
        if (!can || !can.supported) continue
        encoder = new VideoEncoder({
          output: (chunk) => {
            const bytes = new Uint8Array(chunk.byteLength)
            chunk.copyTo(bytes)
            made.push({ at: chunk.timestamp / 1000, whole: chunk.type === 'key', data: toBase64(bytes) })
          },
          error: (error) => { failed = String(error && error.message || error) },
        })
        encoder.configure(config)
        return name
      }
      return null
    },
    async draw(frames) {
      const shown = []
      for (const frame of frames) {
        for (const shot of frame.shots) {
          const next = { image: await image(shot.data), name: shot.name }
          if (now[shot.place]) now[shot.place].image.close()
          now[shot.place] = next
        }
        paint(frame.boxes)
        if (encoder && !failed) {
          const picture = new VideoFrame(canvas, { timestamp: Math.round(frame.at * 1000) })
          encoder.encode(picture, { keyFrame: frame.whole })
          picture.close()
          while (encoder.encodeQueueSize > 4 && !failed) await new Promise((resolve) => { setTimeout(resolve, 5) })
        }
        if (frame.isShown) shown.push(toBase64(new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 })).arrayBuffer())))
      }
      return { encoded: taken(), shown, error: failed }
    },
    async end() {
      if (encoder && !failed) await encoder.flush().catch((error) => { failed = String(error && error.message || error) })
      return { encoded: taken(), error: failed }
    },
  }
})()
true
`

type Encoded = Array<{ at: number; whole: boolean; data: string }>
declare const window: { __nexgileFilm: {
  begin(film: { width: number; height: number; bitsPerSecond: number }): Promise<WebmInput['codec'] | null>
  draw(frames: readonly DrawnFrame[]): Promise<{ encoded: Encoded; shown: string[]; error?: string }>
  end(): Promise<{ encoded: Encoded; error?: string }>
} }

const bytesOf = (base64: string): Uint8Array => Buffer.from(base64, 'base64')
const pictures = (encoded: Encoded): EncodedPicture[] => encoded.map((picture) => ({ ...picture, data: bytesOf(picture.data) }))

export async function openFilmPage(browser: Browser, log: BrowserHostLog): Promise<FilmPage> {
  const context = await browser.newContext({ offline: true, acceptDownloads: false, serviceWorkers: 'block', viewport: { width: 320, height: 240 } })
  try {
    await context.route('**/*', (route) => (route.request().url() === ADDRESS && route.request().isNavigationRequest()
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta charset="utf-8"><title>Film</title></head><body></body></html>' })
      : route.abort('blockedbyclient')))
    await context.routeWebSocket(/.*/, (ws) => { void ws.close({ code: 1008, reason: 'The film has no network.' }) })
    const page = await context.newPage()
    page.on('crash', () => {
      log.warn('[browser-host] the page of a film crashed')
      void context.close().catch(() => {})
    })
    await page.goto(ADDRESS)
    await page.evaluate(SCRIPT)
    return {
      begin: (film) => page.evaluate((f) => window.__nexgileFilm.begin(f), film),
      draw: async (frames) => {
        const { encoded, shown, error } = await page.evaluate((f) => window.__nexgileFilm.draw(f), frames)
        return { encoded: pictures(encoded), shown: shown.map(bytesOf), ...(error ? { error } : {}) }
      },
      end: async () => {
        const { encoded, error } = await page.evaluate(() => window.__nexgileFilm.end())
        return { encoded: pictures(encoded), ...(error ? { error } : {}) }
      },
      close: () => context.close().catch(() => {}),
    }
  } catch (error) {
    await context.close().catch(() => {})
    throw error
  }
}
