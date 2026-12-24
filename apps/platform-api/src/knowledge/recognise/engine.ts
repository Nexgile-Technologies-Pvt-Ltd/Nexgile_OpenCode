/**
 * The text recognition engine (DRD-5, docs/adr/0022-text-recognition.md): Tesseract as WebAssembly, so it needs no
 * package of the operating system and works inside a sandbox of its own. One engine reads one picture after another
 * and answers the text and how sure it is of it, 0 to 100 (the average of the words).
 *
 * A page that lies on its side or stands on its head is turned first (Tesseract's own detection, for which it needs
 * its older engine too: the `-lstm` builds of the package lack it). With few words on it the detection says nothing
 * about head or foot, so a page that is hard to read is read once more upside down, and the surer text counts.
 */
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { languageFile, ORIENTATION, readingOrder } from './languages.ts'
import { hasInk } from './ink.ts'
import { HARD_TO_READ_BELOW } from './pages.ts'
import { tidyText } from './text.ts'

/** A page as a grey picture (one byte a pixel), or an image file as it is. */
export type PageImage = { grey: Uint8Array; width: number; height: number; dotsPerInch: number } | { file: Uint8Array; exif: number }

export interface PageText {
  /** Empty when nothing that looks like text was found. */
  text: string
  /** 0 to 100. With an empty text 0, or 100 for a page that is blank: there it is sure that nothing is missing. */
  confidence: number
}

export interface TextEngine {
  read(image: PageImage): PageText
}

/** Layout detection with orientation (Tesseract's PSM_AUTO_OSD). */
const AUTOMATIC_WITH_ORIENTATION = 1
/** The neural engine (OEM_LSTM_ONLY). */
const NEURAL_ENGINE = 1

/** A language file unpacked is at most this large (the largest of tessdata_best is 90 MB). */
const LANGUAGE_FILE_MAX_BYTES = 128 * 1024 * 1024

/** A function that uses the 128-bit instructions of WebAssembly: an older processor's engine refuses it. */
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])

async function loadCore() {
  const silent = { print: () => undefined, printErr: () => undefined }
  const { default: createCore } = WebAssembly.validate(SIMD_PROBE) ? await import('tesseract.js-core/tesseract-core-simd.js') : await import('tesseract.js-core/tesseract-core.js')
  return createCore(silent)
}

const languageData = (path: string): Uint8Array => {
  const file = readFileSync(path)
  return path.endsWith('.gz') ? gunzipSync(file, { maxOutputLength: LANGUAGE_FILE_MAX_BYTES }) : file
}

/** The PGM file of a grey picture: the simplest format Tesseract's reader takes. */
function pgm(grey: Uint8Array, width: number, height: number): Uint8Array {
  const head = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`)
  const out = new Uint8Array(head.byteLength + grey.byteLength)
  out.set(head)
  out.set(grey, head.byteLength)
  return out
}

/** The EXIF orientation (1 to 8) of the same picture upside down. */
const UPSIDE_DOWN = [0, 3, 4, 1, 2, 7, 8, 5, 6] as const

/** The engine with its languages loaded (about 0.3 seconds); it throws for a language without a file. */
export async function openEngine(languages: readonly string[], dir: string | null): Promise<TextEngine> {
  const core = await loadCore()
  for (const code of [...languages, ORIENTATION]) {
    const path = languageFile(code, dir)
    if (!path) throw new Error(`no language file for ${code}`)
    core.FS.writeFile(`${code}.traineddata`, languageData(path))
  }
  const api = new core.TessBaseAPI()
  if (api.Init(null, readingOrder(languages).join('+'), NEURAL_ENGINE) !== 0) throw new Error('the languages could not be loaded')
  api.SetPageSegMode(AUTOMATIC_WITH_ORIENTATION)

  /** Reads `/input`, held as `exif` says. */
  function readHeld(exif: number, dotsPerInch: number | null): PageText {
    if (api.SetImageFile(exif, 0, false) !== 0) throw new Error('the picture could not be read')
    if (dotsPerInch !== null) api.SetSourceResolution(dotsPerInch)
    if (api.Recognize(null) !== 0) throw new Error('the page could not be read')
    const text = tidyText(api.GetUTF8Text())
    const confidence = text === '' ? 0 : Math.min(100, Math.max(0, api.MeanTextConf()))
    api.Clear()
    return { text, confidence }
  }

  return {
    read(image) {
      const isFile = 'file' in image
      const exif = isFile ? image.exif : 1
      const dotsPerInch = isFile ? null : image.dotsPerInch
      core.FS.writeFile('/input', isFile ? image.file : pgm(image.grey, image.width, image.height))
      const upright = readHeld(exif, dotsPerInch)
      if (upright.text === '') return isFile || hasInk(image) ? upright : { text: '', confidence: 100 }
      if (upright.confidence >= HARD_TO_READ_BELOW) return upright
      const turned = readHeld(UPSIDE_DOWN[exif]!, dotsPerInch)
      return turned.confidence > upright.confidence ? turned : upright
    },
  }
}
