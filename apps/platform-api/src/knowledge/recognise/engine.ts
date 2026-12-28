/**
 * The text recognition engine (DRD-5, docs/adr/0022-text-recognition.md): Tesseract as WebAssembly
 * (`@nexgile/text-recognition`, which the agent Runtime uses too). One engine reads one picture after another
 * and answers the text and how sure it is of it, 0 to 100 (the average of the words).
 *
 * A page that lies on its side or stands on its head is turned first (Tesseract's own detection, for which it needs
 * its older engine too: the `-lstm` builds of the package lack it). With few words on it the detection says nothing
 * about head or foot, so a page that is hard to read is read once more upside down, and the surer text counts.
 */
import { hasInk } from '@nexgile/text-recognition/ink'
import { openTesseract, pgm } from '@nexgile/text-recognition/tesseract'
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
/** The EXIF orientation (1 to 8) of the same picture upside down. */
const UPSIDE_DOWN = [0, 3, 4, 1, 2, 7, 8, 5, 6] as const

/** The engine with its languages loaded (about 0.3 seconds); it throws for a language without a file. */
export async function openEngine(languages: readonly string[], dir: string | null): Promise<TextEngine> {
  const { core, api } = await openTesseract(languages, dir)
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
