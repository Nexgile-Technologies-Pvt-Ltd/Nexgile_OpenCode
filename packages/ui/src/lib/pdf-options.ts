/**
 * The options every pdf.js document of the app is opened with (react-pdf's `options`).
 *
 * pdf.js turns a font's outlines into a function with `new Function` when it can, and finds out
 * with a probe that is itself a violation of a policy without eval. The web app (WEB-10), whose
 * policy allows no eval, calls `openPdfsWithoutEval()` before anything renders; pdf.js then draws
 * the outlines without compiling them and runs no probe, in the page or in its worker. The
 * desktop keeps pdf.js's defaults (`undefined`, as before).
 */
export interface PdfDocumentOptions {
  readonly isEvalSupported: boolean
}

/** One object, so react-pdf never sees new options and opens the document again. */
const WITHOUT_EVAL: PdfDocumentOptions = Object.freeze({ isEvalSupported: false })

let options: PdfDocumentOptions | undefined

export function openPdfsWithoutEval(): void {
  options = WITHOUT_EVAL
}

export function pdfDocumentOptions(): PdfDocumentOptions | undefined {
  return options
}
