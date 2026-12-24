/**
 * The recorder page (BRW-08): a hidden window that turns a browser's screencast frames into an
 * animated GIF or a WebM video.
 *
 * The main process sends each CDP screencast frame (a JPEG) with the recording's clock and the
 * caption of the step under way. The page draws it on a canvas: a GIF gets the caption in a bar
 * under the picture, and each frame is encoded at once (`GIF_ENCODER_SOURCE`, a GIF89a encoder
 * with a fixed 256-colour palette, ordered dithering and LZW); a video records the canvas with
 * Chromium's own MediaRecorder (VP8 WebM), so it needs no ffmpeg. A chapter is a card drawn over a
 * blurred copy of the last frame, held for its duration. `stop()` answers the file, base64. The
 * cloud (RUN-18) asks `size()` as it goes, then `finish()` and `read()` the file in parts.
 *
 * Both are plain scripts (no imports), injected into the page as text; the tests run the encoder
 * the same way.
 */

/** Why a recording has no picture at all, for whoever stopped it. */
export function nothingRecorded(recording: { startedAt: number; pausedAt: number | null }): string {
  // Paused from its start to its end
  return recording.pausedAt === recording.startedAt
    ? 'Nothing was recorded: a recording pauses while a person has the browser, and a person had it the whole time. It records once they give it back.'
    : 'Nothing was recorded: the page showed no picture.'
}

/**
 * `GifEncoder(width, height)`: `addFrame(rgba, atMs)` takes a frame's RGBA pixels at a time on the
 * recording's clock; a frame equal to the one before only lengthens it. `finish(atMs)` ends the
 * last frame there and answers the file as a Uint8Array. Loops forever.
 */
export const GIF_ENCODER_SOURCE = String.raw`
const GIF_BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]

/** 6 reds × 7 greens × 6 blues, then four greys: 256 colours. */
function gifPalette() {
  const palette = new Uint8Array(768)
  let i = 0
  for (let r = 0; r < 6; r++) {
    for (let g = 0; g < 7; g++) {
      for (let b = 0; b < 6; b++) {
        palette[i++] = Math.round(r * 255 / 5)
        palette[i++] = Math.round(g * 255 / 6)
        palette[i++] = Math.round(b * 255 / 5)
      }
    }
  }
  for (const grey of [32, 96, 160, 224]) {
    palette[i++] = grey; palette[i++] = grey; palette[i++] = grey
  }
  return palette
}

/** Each pixel's palette index, with 4×4 ordered dithering. */
function gifIndices(rgba, width, height) {
  const out = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x
      const t = GIF_BAYER[(y & 3) * 4 + (x & 3)] / 16 - 0.5
      const r = Math.min(5, Math.max(0, Math.round(rgba[p * 4] / 51 + t)))
      const g = Math.min(6, Math.max(0, Math.round(rgba[p * 4 + 1] / 42.5 + t)))
      const b = Math.min(5, Math.max(0, Math.round(rgba[p * 4 + 2] / 51 + t)))
      out[p] = r * 42 + g * 6 + b
    }
  }
  return out
}

class GifBytes {
  constructor() { this.parts = []; this.buf = new Uint8Array(65536); this.len = 0 }
  byte(v) {
    if (this.len === this.buf.length) { this.parts.push(this.buf); this.buf = new Uint8Array(65536); this.len = 0 }
    this.buf[this.len++] = v & 0xff
  }
  word(v) { this.byte(v & 0xff); this.byte((v >> 8) & 0xff) }
  bytes(list) { for (const v of list) this.byte(v) }
  text(s) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)) }
  size() { return this.parts.length * 65536 + this.len }
  result() {
    const total = this.parts.reduce((n, p) => n + p.length, 0) + this.len
    const out = new Uint8Array(total)
    let at = 0
    for (const p of this.parts) { out.set(p, at); at += p.length }
    out.set(this.buf.subarray(0, this.len), at)
    return out
  }
}

/** The LZW-compressed image data, in sub-blocks of at most 255 bytes. */
function gifLzw(indices, out) {
  const minCodeSize = 8
  const clearCode = 1 << minCodeSize
  const eoiCode = clearCode + 1
  let codeSize = minCodeSize + 1
  let nextCode = eoiCode + 1
  let table = new Map()
  let cur = 0
  let curBits = 0
  const block = []
  const flushBlock = () => {
    if (block.length === 0) return
    out.byte(block.length)
    out.bytes(block)
    block.length = 0
  }
  const emit = (code) => {
    cur |= code << curBits
    curBits += codeSize
    while (curBits >= 8) {
      block.push(cur & 0xff)
      if (block.length === 255) flushBlock()
      cur >>>= 8
      curBits -= 8
    }
  }
  out.byte(minCodeSize)
  emit(clearCode)
  let prefix = indices[0]
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i]
    const key = prefix * 256 + k
    const found = table.get(key)
    if (found !== undefined) { prefix = found; continue }
    emit(prefix)
    if (nextCode === 4096) {
      emit(clearCode)
      nextCode = eoiCode + 1
      codeSize = minCodeSize + 1
      table = new Map()
    } else {
      if (nextCode >= (1 << codeSize)) codeSize++
      table.set(key, nextCode++)
    }
    prefix = k
  }
  emit(prefix)
  emit(eoiCode)
  if (curBits > 0) {
    block.push(cur & 0xff)
    if (block.length === 255) flushBlock()
  }
  flushBlock()
  out.byte(0)
}

class GifEncoder {
  constructor(width, height) {
    this.width = width
    this.height = height
    this.out = new GifBytes()
    this.pending = null
    this.frames = 0
    const out = this.out
    out.text('GIF89a')
    out.word(width); out.word(height)
    out.byte(0xf7); out.byte(0); out.byte(0)
    out.bytes(gifPalette())
    // Loop forever (NETSCAPE2.0)
    out.bytes([0x21, 0xff, 0x0b]); out.text('NETSCAPE2.0'); out.bytes([0x03, 0x01, 0x00, 0x00, 0x00])
  }

  addFrame(rgba, atMs) {
    const indices = gifIndices(rgba, this.width, this.height)
    if (this.pending) {
      const before = this.pending.indices
      let same = before.length === indices.length
      for (let i = 0; same && i < indices.length; i++) same = before[i] === indices[i]
      if (same) return false
      this.writeFrame(this.pending.indices, atMs - this.pending.at)
    }
    this.pending = { indices, at: atMs }
    return true
  }

  writeFrame(indices, durationMs) {
    const out = this.out
    const delay = Math.min(65535, Math.max(2, Math.round(durationMs / 10)))
    out.bytes([0x21, 0xf9, 0x04, 0x04]); out.word(delay); out.bytes([0x00, 0x00])
    out.byte(0x2c); out.word(0); out.word(0); out.word(this.width); out.word(this.height); out.byte(0)
    gifLzw(indices, out)
    this.frames++
  }

  finish(atMs) {
    if (this.pending) {
      this.writeFrame(this.pending.indices, Math.max(500, atMs - this.pending.at))
      this.pending = null
    }
    this.out.byte(0x3b)
    return this.out.result()
  }
}
`

/** The recorder page's own script: `window.__nexgileRecorder`. */
export const RECORDER_SCRIPT = String.raw`
${GIF_ENCODER_SOURCE}

const CAPTION_HEIGHT = 36

window.__nexgileRecorder = (() => {
  let format = 'gif'
  let fps = 10
  let maxSize = { width: 800, height: 600 }
  let canvas = null
  let ctx = null
  let pictureHeight = 0
  let gif = null
  let recorder = null
  let chunks = []
  let last = null
  let lastCaption = ''
  let holdUntil = 0
  let frames = 0
  let queue = Promise.resolve()
  let finished = null

  const even = (n) => Math.max(2, Math.round(n / 2) * 2)

  function setUp(image) {
    const scale = Math.min(1, maxSize.width / image.width, maxSize.height / image.height)
    const width = even(image.width * scale)
    pictureHeight = even(image.height * scale)
    canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = pictureHeight + (format === 'gif' ? CAPTION_HEIGHT : 0)
    document.body.appendChild(canvas)
    ctx = canvas.getContext('2d', { willReadFrequently: format === 'gif' })
    if (format === 'gif') {
      gif = new GifEncoder(canvas.width, canvas.height)
    } else {
      const stream = canvas.captureStream(fps)
      const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
      const mimeType = types.find(t => MediaRecorder.isTypeSupported(t)) || ''
      recorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 2_500_000 } : { videoBitsPerSecond: 2_500_000 })
      recorder.ondataavailable = (event) => { if (event.data && event.data.size > 0) chunks.push(event.data) }
      recorder.start(1000)
    }
  }

  function drawPicture(image) {
    ctx.fillStyle = '#111'
    ctx.fillRect(0, 0, canvas.width, pictureHeight)
    const scale = Math.min(canvas.width / image.width, pictureHeight / image.height)
    const w = image.width * scale
    const h = image.height * scale
    ctx.drawImage(image, (canvas.width - w) / 2, (pictureHeight - h) / 2, w, h)
  }

  function drawCaption(caption) {
    if (format !== 'gif') return
    ctx.fillStyle = '#1f1f1f'
    ctx.fillRect(0, pictureHeight, canvas.width, CAPTION_HEIGHT)
    ctx.fillStyle = '#f2f2f2'
    ctx.font = '15px system-ui, -apple-system, "Segoe UI", sans-serif'
    ctx.textBaseline = 'middle'
    let text = caption || ''
    while (text.length > 1 && ctx.measureText(text).width > canvas.width - 24) text = text.slice(0, -2) + '…'
    ctx.fillText(text, 12, pictureHeight + CAPTION_HEIGHT / 2)
  }

  function commit(at) {
    frames++
    if (gif) gif.addFrame(ctx.getImageData(0, 0, canvas.width, canvas.height).data, at)
    else if (recorder && recorder.state === 'recording') {
      const track = recorder.stream.getVideoTracks()[0]
      if (track && track.requestFrame) track.requestFrame()
    }
  }

  async function decode(base64) {
    const blob = await (await fetch('data:image/jpeg;base64,' + base64)).blob()
    return await createImageBitmap(blob)
  }

  function wrapLines(text, width) {
    const words = String(text).split(/\s+/).filter(Boolean)
    const lines = []
    let line = ''
    for (const word of words) {
      const next = line ? line + ' ' + word : word
      if (ctx.measureText(next).width > width && line) { lines.push(line); line = word } else line = next
    }
    if (line) lines.push(line)
    return lines.slice(0, 4)
  }

  const serial = (work) => { queue = queue.then(work, work); return queue }

  return {
    init(options) {
      format = options.format === 'webm' ? 'webm' : 'gif'
      fps = options.fps || (format === 'gif' ? 4 : 10)
      if (options.maxWidth && options.maxHeight) maxSize = { width: options.maxWidth, height: options.maxHeight }
      return true
    },
    frame(base64, at, caption) {
      return serial(async () => {
        const image = await decode(base64)
        if (!canvas) setUp(image)
        if (last && last !== image && last.close) last.close()
        last = image
        lastCaption = caption || ''
        if (at < holdUntil) return frames
        drawPicture(image)
        drawCaption(lastCaption)
        commit(at)
        return frames
      })
    },
    chapter(title, description, at, durationMs) {
      return serial(async () => {
        if (!canvas || !last) return false
        ctx.save()
        ctx.filter = 'blur(10px)'
        drawPicture(last)
        ctx.restore()
        ctx.fillStyle = 'rgba(0, 0, 0, 0.55)'
        ctx.fillRect(0, 0, canvas.width, pictureHeight)
        ctx.fillStyle = '#ffffff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        const titleSize = Math.max(18, Math.round(canvas.width / 24))
        ctx.font = '600 ' + titleSize + 'px system-ui, -apple-system, "Segoe UI", sans-serif'
        const titleLines = wrapLines(title, canvas.width * 0.8)
        ctx.font = Math.round(titleSize * 0.55) + 'px system-ui, -apple-system, "Segoe UI", sans-serif'
        const descLines = description ? wrapLines(description, canvas.width * 0.8) : []
        let y = pictureHeight / 2 - ((titleLines.length * titleSize * 1.2) + descLines.length * titleSize * 0.7) / 2 + titleSize / 2
        ctx.font = '600 ' + titleSize + 'px system-ui, -apple-system, "Segoe UI", sans-serif'
        for (const line of titleLines) { ctx.fillText(line, canvas.width / 2, y); y += titleSize * 1.2 }
        ctx.font = Math.round(titleSize * 0.55) + 'px system-ui, -apple-system, "Segoe UI", sans-serif'
        for (const line of descLines) { ctx.fillText(line, canvas.width / 2, y); y += titleSize * 0.7 }
        ctx.textAlign = 'start'
        drawCaption(title)
        commit(at)
        holdUntil = at + durationMs
        return true
      })
    },
    /** The file's size so far, in bytes (RUN-18: the cloud stops a recording at its size limit). */
    size() { return gif ? gif.out.size() : chunks.reduce((n, c) => n + c.size, 0) },
    pause() { if (recorder && recorder.state === 'recording') recorder.pause(); return true },
    resume() { if (recorder && recorder.state === 'paused') recorder.resume(); return true },
    stop(at) {
      return serial(async () => {
        let bytes
        if (gif) {
          bytes = gif.finish(at)
        } else if (recorder) {
          if (recorder.state === 'paused') recorder.resume()
          await new Promise((resolve) => { recorder.onstop = resolve; recorder.stop() })
          bytes = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer())
        } else {
          return { base64: '', frames: 0, width: 0, height: 0 }
        }
        let binary = ''
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
        return { base64: btoa(binary), frames, width: canvas.width, height: canvas.height }
      })
    },
    /**
     * RUN-18: ends the file like stop() and keeps it in the page, for read() to hand over in parts
     * (a recording of up to 200 MB does not cross as one string). Answers its size.
     */
    finish(at) {
      return serial(async () => {
        if (gif) {
          finished = gif.finish(at)
        } else if (recorder) {
          if (recorder.state === 'paused') recorder.resume()
          // MediaRecorder keeps a frame only when the canvas is drawn, so a page that stood still at the end
          // would end the video at its last change: the last picture is drawn once more and given a frame's
          // time to reach the file, so the video lasts as long as the recording
          if (last && canvas) {
            drawPicture(last)
            commit(at)
            await new Promise((resolve) => setTimeout(resolve, Math.ceil(1000 / fps) + 150))
          }
          await new Promise((resolve) => { recorder.onstop = resolve; recorder.stop() })
          finished = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer())
          chunks = []
        } else {
          finished = new Uint8Array(0)
        }
        return { bytes: finished.length, frames, width: canvas ? canvas.width : 0, height: canvas ? canvas.height : 0 }
      })
    },
    /** RUN-18: length bytes of the finished file from offset, base64. */
    read(offset, length) {
      if (!finished) return ''
      const part = finished.subarray(offset, offset + length)
      let binary = ''
      for (let i = 0; i < part.length; i += 0x8000) binary += String.fromCharCode.apply(null, part.subarray(i, i + 0x8000))
      return btoa(binary)
    },
  }
})()
true
`

/** The recorder page itself, loaded as a data URL. */
export const RECORDER_PAGE_HTML = '<!doctype html><html><head><meta charset="utf-8"><title>Recorder</title></head><body style="margin:0;background:#111"></body></html>'
