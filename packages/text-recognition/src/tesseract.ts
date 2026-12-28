/// <reference path="./tesseract-core.d.ts" />
/**
 * Tesseract as WebAssembly (docs/adr/0022-text-recognition.md): it needs no package of the operating system, and what a crafted picture does to it
 * stays inside its own memory.
 */
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import type { TessBaseAPI, TesseractCore } from 'tesseract.js-core/*.js'
import { languageFile, ORIENTATION, readingOrder } from './languages.ts'

/** The neural engine (OEM_LSTM_ONLY), and the older one, which alone knows which way up a page is (OEM_TESSERACT_ONLY). */
const NEURAL_ENGINE = 1
const OLDER_ENGINE = 0

/** A language file unpacked is at most this large (the largest of tessdata_best is 90 MB). */
const LANGUAGE_FILE_MAX_BYTES = 128 * 1024 * 1024

/** A function that uses the 128-bit instructions of WebAssembly: an older processor's engine refuses it. */
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])

async function loadCore(): Promise<TesseractCore> {
  const silent = { print: () => undefined, printErr: () => undefined }
  const { default: createCore } = WebAssembly.validate(SIMD_PROBE) ? await import('tesseract.js-core/tesseract-core-simd.js') : await import('tesseract.js-core/tesseract-core.js')
  return createCore(silent)
}

const languageData = (path: string): Uint8Array => {
  const file = readFileSync(path)
  return path.endsWith('.gz') ? gunzipSync(file, { maxOutputLength: LANGUAGE_FILE_MAX_BYTES }) : file
}

export interface Tesseract {
  core: TesseractCore
  api: TessBaseAPI
}

/** The engine with its languages loaded (about 0.3 seconds); it throws for a language without a file. */
export async function openTesseract(languages: readonly string[], dir: string | null): Promise<Tesseract> {
  const core = await loadCore()
  for (const code of [...languages, ORIENTATION]) {
    const path = languageFile(code, dir)
    if (!path) throw new Error(`no language file for ${code}`)
    core.FS.writeFile(`${code}.traineddata`, languageData(path))
  }
  const api = new core.TessBaseAPI()
  if (api.Init(null, readingOrder(languages).join('+'), NEURAL_ENGINE) !== 0) throw new Error('the languages could not be loaded')
  return { core, api }
}

/** A second engine that says which way up a page is. */
export function openTurner({ core }: Tesseract): TessBaseAPI {
  const api = new core.TessBaseAPI()
  if (api.Init(null, ORIENTATION, OLDER_ENGINE) !== 0) throw new Error('the file for the orientation could not be loaded')
  return api
}

/** The PGM file of a grey picture: the simplest format Tesseract's reader takes. */
export function pgm(grey: Uint8Array, width: number, height: number): Uint8Array {
  const head = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`)
  const out = new Uint8Array(head.byteLength + grey.byteLength)
  out.set(head)
  out.set(grey, head.byteLength)
  return out
}
