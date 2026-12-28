/** Tesseract as WebAssembly (tesseract.js-core) has no types of its own: what is used of it (its `tesseract.idl`). */
declare module 'tesseract.js-core/*.js' {
  interface TessBaseAPI {
    /** 0 when the languages (`eng+deu`) were loaded from the files in the module's own file system. */
    Init(dataPath: string | null, languages: string, engineMode: number): number
    SetPageSegMode(mode: number): void
    /** Takes `/input`; `exif` is the picture's EXIF orientation (1: upright). 1 when it cannot be read. */
    SetImageFile(exif: number, angle: number, upscale: boolean): number
    /** The picture that was taken as `/image.png`, in its own colours with 0. */
    WriteImage(colours: number): void
    SetSourceResolution(dotsPerInch: number): void
    /** Only this part of the picture is read. The places in the answer are still those in the whole picture. */
    SetRectangle(left: number, top: number, width: number, height: number): void
    /** 0 when the page was read. */
    Recognize(monitor: null): number
    GetUTF8Text(): string
    /** The average confidence of the words, 0 to 100. */
    MeanTextConf(): number
    /** A line for each block, paragraph, line and word of the page, with its box, the certainty and the text, between tabs. */
    GetTSVText(page: number): string
    SetVariable(name: string, value: string): boolean
    /** Finds which way up the page is. False: there are too few words on it. */
    DetectOS(results: OsResults): boolean
    Clear(): void
  }
  /** Which way up a page is: `orientation_id` quarter turns to the left bring it upright. */
  interface OsResults {
    best_result: { orientation_id: number; oconfidence: number }
    __destroy__(): void
  }
  interface TesseractCore {
    FS: { writeFile(path: string, data: Uint8Array): void; readFile(path: string): Uint8Array }
    TessBaseAPI: new () => TessBaseAPI
    OSResults: new () => OsResults
  }
  export default function createCore(options: { print(line: string): void; printErr(line: string): void }): Promise<TesseractCore>
}
