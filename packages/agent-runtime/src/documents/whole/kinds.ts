/** Which reader of `@nexgile/file-readers` takes a file: by what a look into it found, and by the end of its name where the bytes do not say more. */
import { plainType, TYPES } from '@nexgile/agent-spec/file-kinds'
import { READABLE_CONTENT_TYPES, type ReadableContentType } from '@nexgile/file-readers/file-types'

const [VSDX, DRAWIO, VTT, SRT] = ['application/vnd.ms-visio.drawing.main+xml', 'application/vnd.jgraph.mxfile', 'text/vtt', 'application/x-subrip'] as const

/** With a macro, or as a template, a file has the same text. Nothing here runs a macro. */
const SAME_TEXT: Readonly<Record<string, ReadableContentType>> = { [TYPES.docm]: TYPES.docx, [TYPES.xlsm]: TYPES.xlsx, [TYPES.pptm]: TYPES.pptx }
const OLD_FORM: Readonly<Record<string, ReadableContentType>> = { [TYPES.docm]: TYPES.doc, [TYPES.xlsm]: TYPES.xls, [TYPES.pptm]: TYPES.ppt }

const BY_ENDING: Readonly<Record<string, WholeType>> = {
  pdf: TYPES.pdf, docx: TYPES.docx, docm: TYPES.docx, dotx: TYPES.docx, dotm: TYPES.docx, xlsx: TYPES.xlsx, xlsm: TYPES.xlsx, xltx: TYPES.xlsx, xltm: TYPES.xlsx,
  pptx: TYPES.pptx, pptm: TYPES.pptx, ppsx: TYPES.pptx, ppsm: TYPES.pptx, potx: TYPES.pptx, potm: TYPES.pptx,
  doc: TYPES.doc, dot: TYPES.doc, xls: TYPES.xls, xlt: TYPES.xls, ppt: TYPES.ppt, pps: TYPES.ppt, rtf: TYPES.rtf, odt: TYPES.odt, ods: TYPES.ods, odp: TYPES.odp,
  msg: TYPES.msg, eml: TYPES.eml, vsdx: VSDX, drawio: DRAWIO, dio: DRAWIO, vtt: VTT, srt: SRT, zip: TYPES.zip,
  html: TYPES.html, htm: TYPES.html, md: TYPES.markdown, markdown: TYPES.markdown, csv: TYPES.csv, tsv: TYPES.csv,
  txt: TYPES.text, text: TYPES.text, log: TYPES.text, json: TYPES.text, jsonl: TYPES.text, xml: TYPES.text, yaml: TYPES.text, yml: TYPES.text,
}
/** Of these, a look into the bytes says only that they are a text, or a zip file with parts of its own. */
const SAYS_LITTLE: readonly string[] = [TYPES.text, TYPES.xml, TYPES.json, TYPES.jsonl, TYPES.zip, TYPES.unknown]

/** An archive is read too: each file in it by its own reader. */
export type WholeType = ReadableContentType | typeof TYPES.zip

/** Null: none of them. */
export function readerTypeOf({ type, name }: { type: string; name: string }): WholeType | null {
  const plain = plainType(type)
  const ending = /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase() ?? ''
  const named = Object.hasOwn(BY_ENDING, ending) ? BY_ENDING[ending]! : null
  // an old file with a macro is called the same as a new one with a macro. Its name says which of both it is, and the reader of old ones reads both
  if (Object.hasOwn(SAME_TEXT, plain)) return named !== null && named === OLD_FORM[plain] ? named : SAME_TEXT[plain]!
  if (!SAYS_LITTLE.includes(plain)) return (READABLE_CONTENT_TYPES as readonly string[]).includes(plain) ? (plain as ReadableContentType) : null
  // a file of another program can be an archive too, such as one of Pages, and what lies in it says nothing to a person
  if (plain === TYPES.zip) return named === VSDX ? VSDX : named === TYPES.zip || ending === '' ? TYPES.zip : null
  if (plain === TYPES.unknown) return named
  // a text is never an Office file, whatever it is called
  return named !== null && (TEXTS as readonly string[]).includes(named) ? (named as ReadableContentType) : TYPES.text
}
const TEXTS = [TYPES.text, TYPES.markdown, TYPES.csv, TYPES.html, DRAWIO, VTT, SRT] as const
