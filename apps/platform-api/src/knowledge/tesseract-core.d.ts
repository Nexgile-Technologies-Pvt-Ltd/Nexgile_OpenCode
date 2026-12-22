/** Tesseract as WebAssembly (tesseract.js-core) has no types of its own: what `recognise/engine.ts` uses of it. */
declare module 'tesseract.js-core/*.js' {
  interface TessBaseAPI {
    /** 0 when the languages (`eng+deu`) were loaded from the files in the module's own file system. */
    Init(dataPath: string | null, languages: string, engineMode: number): number
    SetPageSegMode(mode: number): void
    /** Takes `/input`; `exif` is the picture's EXIF orientation (1: upright). 1 when it cannot be read. */
    SetImageFile(exif: number, angle: number, upscale: boolean): number
    SetSourceResolution(dotsPerInch: number): void
    /** 0 when the page was read. */
    Recognize(monitor: null): number
    GetUTF8Text(): string
    /** The average confidence of the words, 0 to 100. */
    MeanTextConf(): number
    Clear(): void
  }
  interface TesseractCore {
    FS: { writeFile(path: string, data: Uint8Array): void }
    TessBaseAPI: new () => TessBaseAPI
  }
  export default function createCore(options: { print(line: string): void; printErr(line: string): void }): Promise<TesseractCore>
}
