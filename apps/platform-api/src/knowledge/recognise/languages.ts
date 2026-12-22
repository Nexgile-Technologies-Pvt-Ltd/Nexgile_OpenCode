/**
 * The languages text recognition reads (DRD-5): Tesseract's own codes of three letters, and the file with what it
 * learned of each. English and German come with the product (npm packages); an operator adds one by putting its
 * `<code>.traineddata` (or `.traineddata.gz`) from https://github.com/tesseract-ocr/tessdata_best into the folder
 * KNOWLEDGE_OCR_LANGUAGE_DIR names and the code into KNOWLEDGE_OCR_LANGUAGES. A file in that folder goes before ours.
 */
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)

/** Finds which way up a page is; it always goes with the languages. */
export const ORIENTATION = 'osd'

/** The languages that come with the product. */
export const BUILT_IN_LANGUAGES = ['eng', 'deu'] as const

/** `eng`, `chi_sim`, `deu_latf`: also what keeps a code from naming a path. */
export const LANGUAGE_CODE = /^[a-z]{3}(_[a-z]{2,8}){0,2}$/

/** The file of a language, or null when there is none. */
export function languageFile(code: string, dir: string | null): string | null {
  if (!LANGUAGE_CODE.test(code)) return null
  for (const name of dir ? [`${code}.traineddata`, `${code}.traineddata.gz`] : []) {
    const path = join(dir!, name)
    if (existsSync(path)) return path
  }
  if (code !== ORIENTATION && !(BUILT_IN_LANGUAGES as readonly string[]).includes(code)) return null
  try {
    return require.resolve(`@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`)
  } catch {
    return null
  }
}

/** The languages of a list that have no file. */
export const missingLanguages = (codes: readonly string[], dir: string | null): string[] => codes.filter((code) => languageFile(code, dir) === null)
