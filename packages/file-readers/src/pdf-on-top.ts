/**
 * What stands on top of a page of a PDF and belongs to no text of it: the answers of a form, and what people have put there later, such as a
 * note, words typed over the page, a stamp, a signature or a line through words. A program that reads the text of a page alone gives the questions
 * of a filled-in form without one answer. PDFium tells each of them with its place; `pdf-placed.ts` says where in the text it belongs.
 *
 * What a person who opens the file does not see (`isHidden`) is counted and not read.
 */

/** In the units of the page, turned as the page is shown. */
export interface Box {
  left: number
  bottom: number
  right: number
  top: number
}

/** A letter of the page's own text. `line`: the number of the line in which the program that reads the text has put it. */
export interface PdfLetter extends Box {
  letter: string
  line: number
}

export type OnTop = { box: Box } & (
  /** Of a field: its words, or none. */
  | { kind: 'answer'; text: string; name: string }
  | { kind: 'tick'; isTicked: boolean; name: string }
  /** `text`: what the page shows there. */
  | { kind: 'signature'; isSigned: boolean; text: string; name: string }
  /** Words that somebody has typed over the page. */
  | { kind: 'added'; text: string }
  | { kind: 'stamp'; text: string }
  | { kind: 'drawn' }
  /** `marks`: the words that it is about. */
  | { kind: 'comment'; text: string; replies: string[]; marks: Box[] }
  | { kind: 'struck'; marks: Box[] }
  /** Words that somebody wants to have there. */
  | { kind: 'insert'; text: string }
  /** A file that is attached at this place. `text`: its name. */
  | { kind: 'file'; text: string }
)

/** What a note calls it. Null: an empty field needs none, a line through words is counted with those that the page itself draws, and an attached file with those of the whole file. */
export function codeOf(thing: OnTop): 'form_answers' | 'signatures' | 'comments' | 'open_changes' | 'put_on_top' | null {
  switch (thing.kind) {
    case 'answer': return thing.text === '' ? null : 'form_answers'
    case 'tick': return thing.isTicked ? 'form_answers' : null
    case 'signature': return thing.isSigned ? 'signatures' : null
    case 'comment': return 'comments'
    case 'insert': return 'open_changes'
    case 'struck':
    case 'file': return null
    default: return 'put_on_top'
  }
}

/** What is used of PDFium. A page, a document and a thing on a page are numbers, and a text comes in two bytes for each letter. */
export interface PdfiumOnTop {
  _FPDFPage_GetRotation(page: number): number
  _FPDFPage_GetAnnotCount(page: number): number
  _FPDFPage_GetAnnot(page: number, index: number): number
  _FPDFPage_GetAnnotIndex(page: number, annotation: number): number
  _FPDFPage_CloseAnnot(annotation: number): void
  _FPDFPage_Flatten(page: number, flag: number): number
  _FPDF_LoadPage(document: number, index: number): number
  _FPDF_ClosePage(page: number): void
  _FPDFAnnot_GetSubtype(annotation: number): number
  _FPDFAnnot_GetFlags(annotation: number): number
  _FPDFAnnot_GetRect(annotation: number, box: number): number
  _FPDFAnnot_HasKey(annotation: number, key: number): number
  _FPDFAnnot_GetStringValue(annotation: number, key: number, into: number, length: number): number
  _FPDFAnnot_GetLinkedAnnot(annotation: number, key: number): number
  _FPDFAnnot_CountAttachmentPoints(annotation: number): number
  _FPDFAnnot_GetAttachmentPoints(annotation: number, index: number, points: number): number
  _FPDFAnnot_GetFileAttachment(annotation: number): number
  _FPDFAttachment_GetName(file: number, into: number, length: number): number
  _FPDFAnnot_GetFormFieldType(form: number, annotation: number): number
  _FPDFAnnot_GetFormFieldName(form: number, annotation: number, into: number, length: number): number
  _FPDFAnnot_GetFormFieldAlternateName(form: number, annotation: number, into: number, length: number): number
  _FPDFAnnot_GetFormFieldValue(form: number, annotation: number, into: number, length: number): number
  _FPDFAnnot_GetFormFieldFlags(form: number, annotation: number): number
  _FPDFAnnot_GetOptionCount(form: number, annotation: number): number
  _FPDFAnnot_GetOptionLabel(form: number, annotation: number, index: number, into: number, length: number): number
  _FPDFAnnot_IsOptionSelected(form: number, annotation: number, index: number): number
  _FPDFText_LoadPage(page: number): number
  _FPDFText_ClosePage(text: number): void
  _FPDFText_CountChars(text: number): number
  _FPDFText_GetUnicode(text: number, index: number): number
  _FPDFText_GetLooseCharBox(text: number, index: number, box: number): number
  wasmExports: { malloc(size: number): number; free(at: number): void }
  HEAPU8: Uint8Array
}

/** `FPDF_ANNOTATION_SUBTYPE` of `fpdf_annot.h`. */
const TYPED = 3
const STRUCK_OUT = 12
const STAMP = 13
const CARET = 14
const INK = 15
const FILE = 17
const FIELD = 20
/** A note, a shape or a mark: what somebody has written to it counts, and the drawing says nothing. */
const WITH_A_NOTE = [1, 4, 5, 6, 7, 8, 9, 10, 11, STRUCK_OUT, INK, FILE, 28]
/** Invisible, hidden, not shown on a screen. */
const HIDDEN = 2 | 32
/** `FPDF_FORMFIELD_…` of `fpdf_formfill.h`. */
const [CHECK_BOX, RADIO, COMBO, LIST, TEXT, SIGNATURE] = [2, 3, 4, 5, 6, 7]
const IS_PASSWORD = 1 << 13
/** What a file may bring: one that has more was made to do harm. */
const MOST_ON_A_PAGE = 5_000
const MOST_LETTERS_OF_ONE = 20_000
const MOST_OPTIONS = 2_000
const MOST_LETTERS_OF_A_PAGE = 200_000
const LEAST_SIDE = 1

/** A piece of PDFium's memory, for as long as `use` takes. */
export function within<T>(pdfium: Pick<PdfiumOnTop, 'wasmExports'>, size: number, use: (at: number) => T): T {
  const at = pdfium.wasmExports.malloc(size)
  if (at === 0) throw new RangeError('PDFium has no more memory')
  try {
    return use(at)
  } finally {
    pdfium.wasmExports.free(at)
  }
}

/** `write` puts a text into a place of so many bytes and says how long it is, with two bytes for its end. */
export function textBy(pdfium: Pick<PdfiumOnTop, 'wasmExports' | 'HEAPU8'>, write: (into: number, length: number) => number): string {
  const size = Math.min(write(0, 0), (MOST_LETTERS_OF_ONE + 1) * 2)
  if (size <= 2) return ''
  return within(pdfium, size, (at) => {
    write(at, size)
    // the memory may have moved while it grew
    return new TextDecoder('utf-16le').decode(pdfium.HEAPU8.slice(at, at + size)).replace(/\0+$/, '').replaceAll('\0', ' ').replaceAll('\uFFFD', '')
  })
}

const named = <T>(pdfium: PdfiumOnTop, key: string, use: (key: number) => T): T => within(pdfium, key.length + 1, (at) => {
  pdfium.HEAPU8.set(new TextEncoder().encode(`${key}\0`), at)
  return use(at)
})

const LINES = /\r\n?|\n|\u2028|\u2029/g
/** Words in a field can have lines. An empty line ends a paragraph of the page, and here it ends nothing. */
const inLines = (text: string): string => text.replace(LINES, '\n').replace(/[^\S\n]*\n\s*/g, '\n').trim()
const inOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** As the page is shown: `turns` of 90 degrees to the right. */
function turned({ left, bottom, right, top }: Box, turns: number): Box {
  if (turns === 1) return { left: bottom, right: top, bottom: -right, top: -left }
  if (turns === 2) return { left: -right, right: -left, bottom: -top, top: -bottom }
  if (turns === 3) return { left: -top, right: -bottom, bottom: left, top: right }
  return { left, bottom, right, top }
}

/** The field of a form for a person: what its maker has written for people, or the last part of its name. */
function nameOf(forPeople: string, name: string): string {
  const own = name.replace(/\[\d+\]/g, '').split('.').filter((part) => part !== '' && !part.startsWith('#')).at(-1) ?? ''
  return inOneLine(forPeople || own.replaceAll('_', ' ')).slice(0, 200)
}

/** `does`: with each thing on a page and its number there. */
export function onAnnotations(pdfium: PdfiumOnTop, page: number, does: (annotation: number, at: number) => void): void {
  const count = Math.min(pdfium._FPDFPage_GetAnnotCount(page), MOST_ON_A_PAGE)
  for (let at = 0; at < count; at++) {
    const annotation = pdfium._FPDFPage_GetAnnot(page, at)
    if (annotation === 0) continue
    try {
      does(annotation, at)
    } finally {
      pdfium._FPDFPage_CloseAnnot(annotation)
    }
  }
}

/** The file that is attached at this place, for who opens the page and sees it. 0: there is none. */
export const fileOn = (pdfium: PdfiumOnTop, annotation: number): number =>
  pdfium._FPDFAnnot_GetSubtype(annotation) === FILE && (pdfium._FPDFAnnot_GetFlags(annotation) & HIDDEN) === 0 ? pdfium._FPDFAnnot_GetFileAttachment(annotation) : 0

/** `form`: what PDFium needs to know of the document for its fields (`FPDFDOC_InitFormFillEnvironment`). `index`: the number of the page from 0. */
export interface PageOnTop {
  page: number
  form: number
  document: number
  index: number
}

/** All of a page, in the order of the file. `hidden`: how many have words, or an answer, that nobody sees. */
export function onTopOf(pdfium: PdfiumOnTop, { page, form, document, index }: PageOnTop): { things: OnTop[]; hidden: number } {
  const turns = pdfium._FPDFPage_GetRotation(page)
  const things: OnTop[] = []
  /** What is said to another one, by the number of that one. */
  const said = new Map<number, { text: string; state: string }[]>()
  const comments = new Map<number, OnTop & { kind: 'comment' }>()
  const unnamed: (OnTop & { kind: 'signature' | 'stamp' | 'added' })[] = []
  let hidden = 0

  onAnnotations(pdfium, page, (annotation, at) => {
    const type = pdfium._FPDFAnnot_GetSubtype(annotation)
    const value = (key: string): string => named(pdfium, key, (name) => textBy(pdfium, (into, length) => pdfium._FPDFAnnot_GetStringValue(annotation, name, into, length)))
    const box = boxOf(pdfium, annotation, turns)
    const isHidden = (pdfium._FPDFAnnot_GetFlags(annotation) & HIDDEN) !== 0
    if (type === FIELD) {
      const field = fieldOf(pdfium, form, annotation, box)
      if (!field) return
      const isSmall = box.right - box.left < LEAST_SIDE || box.top - box.bottom < LEAST_SIDE
      // a signature without a place is one all the same, and nobody puts an order to a model there
      if (isHidden || (isSmall && field.kind !== 'signature')) hidden += Number(field.kind === 'answer' && field.text !== '')
      else if (field.kind !== 'signature') things.push(field)
      else if (field.isSigned || !isSmall) {
        things.push(field)
        if (isSmall) field.text = 'the page does not show it'
        else if (field.isSigned) unnamed.push(field)
      }
      return
    }
    const text = value('Contents')
    const attached = fileOn(pdfium, annotation)
    if (attached !== 0) {
      const name = textBy(pdfium, (into, length) => pdfium._FPDFAttachment_GetName(attached, into, length))
      things.push({ kind: 'file', text: name, box })
      // most programs write only its name there once more
      if (isNameOf(inOneLine(text), name)) return
    }
    if (isHidden) {
      hidden += Number(text.trim() !== '' || type === FILE)
      return
    }
    if (type === TYPED || type === STAMP) {
      const thing = type === TYPED ? { kind: 'added' as const, text: inLines(text), box } : { kind: 'stamp' as const, text: '', box }
      things.push(thing)
      if (thing.text === '') unnamed.push(thing)
      // what stands on a stamp is in its drawing, and what it is called says the same where that is a picture
      if (thing.kind === 'stamp') thing.text = inOneLine(text) || STAMPS[value('Name').replace(/^(?:SB|SH)/, '')] || ''
      return
    }
    const marks = marksOf(pdfium, annotation, turns)
    if (type === STRUCK_OUT) things.push({ kind: 'struck', marks, box })
    if (type === INK) things.push({ kind: 'drawn', box })
    const other = named(pdfium, 'IRT', (key) => pdfium._FPDFAnnot_GetLinkedAnnot(annotation, key))
    if (other !== 0) {
      const to = pdfium._FPDFPage_GetAnnotIndex(page, other)
      pdfium._FPDFPage_CloseAnnot(other)
      if (to >= 0 && to !== at) {
        said.set(to, [...(said.get(to) ?? []), { text: inOneLine(text), state: value('State') }])
        // whoever puts other words in the place of some has both in one: the line through the old ones, and the new ones
        if (type !== CARET) return
      }
    }
    if (inOneLine(text) === '') return
    if (type === CARET) things.push({ kind: 'insert', text: inOneLine(text), box })
    else if (WITH_A_NOTE.includes(type)) {
      const comment: OnTop & { kind: 'comment' } = { kind: 'comment', text: inOneLine(text), replies: [], marks, box }
      comments.set(at, comment)
      things.push(comment)
    }
  })
  for (const [to, answers] of said) {
    comments.get(to)?.replies.push(...answers.flatMap(({ text, state }) => (STATES[state] ? [STATES[state]] : text === '' || state !== '' ? [] : [text])))
  }
  if (unnamed.length > 0) {
    const shown = shownIn(pdfium, { document, index }, page, unnamed.map(({ box }) => box), turns)
    for (const [i, thing] of unnamed.entries()) if (shown[i]) thing.text = shown[i]!
  }
  return { things: things.filter((thing) => thing.kind !== 'added' || thing.text !== ''), hidden }
}

const isNameOf = (words: string, file: string): boolean => words === '' || words === inOneLine(file) || words === inOneLine(file.replace(/\.[^.]{1,10}$/, ''))

/** What the programs for PDFs call the stamps that they bring along (ISO 32000, 12.5.6.12), for people. */
const STAMPS: Readonly<Record<string, string>> = {
  Approved: 'Approved', AsIs: 'As is', Confidential: 'Confidential', Departmental: 'Departmental', Draft: 'Draft', Experimental: 'Experimental', Expired: 'Expired', Final: 'Final', ForComment: 'For comment',
  ForPublicRelease: 'For public release', NotApproved: 'Not approved', NotForPublicRelease: 'Not for public release', Sold: 'Sold', TopSecret: 'Top secret', Completed: 'Completed', Void: 'Void',
  PreliminaryResults: 'Preliminary results', InformationOnly: 'Information only', Rejected: 'Rejected', Accepted: 'Accepted', InitialHere: 'Initial here', SignHere: 'Sign here', Witness: 'Witness',
}
/** What somebody has decided about a comment. */
const STATES: Readonly<Record<string, string>> = { Accepted: 'accepted', Rejected: 'rejected', Cancelled: 'cancelled', Completed: 'done' }

function boxOf(pdfium: PdfiumOnTop, annotation: number, turns: number): Box {
  return within(pdfium, 16, (at) => {
    if (!pdfium._FPDFAnnot_GetRect(annotation, at)) return { left: 0, bottom: 0, right: 0, top: 0 }
    const [x1, y1, x2, y2] = floats(pdfium, at, 4) as [number, number, number, number]
    return turned({ left: Math.min(x1, x2), right: Math.max(x1, x2), bottom: Math.min(y1, y2), top: Math.max(y1, y2) }, turns)
  })
}

const floats = (pdfium: Pick<PdfiumOnTop, 'HEAPU8'>, at: number, count: number): number[] => {
  const view = new DataView(pdfium.HEAPU8.buffer, at, count * 4)
  return Array.from({ length: count }, (_, i) => view.getFloat32(i * 4, true))
}

/** The places of the words that it marks, one for each line. */
function marksOf(pdfium: PdfiumOnTop, annotation: number, turns: number): Box[] {
  const count = Math.min(pdfium._FPDFAnnot_CountAttachmentPoints(annotation), 1_000)
  if (count <= 0) return []
  return within(pdfium, 32, (at) => Array.from({ length: count }, (_, i) => i).flatMap((i) => {
    if (!pdfium._FPDFAnnot_GetAttachmentPoints(annotation, i, at)) return []
    const all = floats(pdfium, at, 8)
    const [xs, ys] = [all.filter((_, n) => n % 2 === 0), all.filter((_, n) => n % 2 === 1)]
    return [turned({ left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) }, turns)]
  }))
}

/** Null: a button to press, and what PDFium knows no field for. */
function fieldOf(pdfium: PdfiumOnTop, form: number, annotation: number, box: Box): (OnTop & { kind: 'answer' | 'tick' | 'signature' }) | null {
  const type = pdfium._FPDFAnnot_GetFormFieldType(form, annotation)
  const name = nameOf(
    textBy(pdfium, (into, length) => pdfium._FPDFAnnot_GetFormFieldAlternateName(form, annotation, into, length)),
    textBy(pdfium, (into, length) => pdfium._FPDFAnnot_GetFormFieldName(form, annotation, into, length)),
  )
  const own = (key: string): string => named(pdfium, key, (at) => textBy(pdfium, (into, length) => pdfium._FPDFAnnot_GetStringValue(annotation, at, into, length)))
  // how the box looks. Some programs write only the value of the field
  if (type === CHECK_BOX || type === RADIO) return { kind: 'tick', isTicked: !['', 'Off'].includes(own('AS') || own('V')), name, box }
  if (type === SIGNATURE) return { kind: 'signature', isSigned: named(pdfium, 'V', (key) => pdfium._FPDFAnnot_HasKey(annotation, key)) !== 0, text: '', name, box }
  if (type !== TEXT && type !== COMBO && type !== LIST) return null
  const value = inLines(textBy(pdfium, (into, length) => pdfium._FPDFAnnot_GetFormFieldValue(form, annotation, into, length)))
  if (type === TEXT) {
    const isPassword = (pdfium._FPDFAnnot_GetFormFieldFlags(form, annotation) & IS_PASSWORD) !== 0
    return { kind: 'answer', text: isPassword ? '*'.repeat(value.length) : value, name, box }
  }
  // the value of a choice is what the program of its maker needs, such as "DE". A person sees what it is called
  const chosen = Array.from({ length: Math.min(Math.max(0, pdfium._FPDFAnnot_GetOptionCount(form, annotation)), MOST_OPTIONS) }, (_, i) => i)
    .filter((i) => pdfium._FPDFAnnot_IsOptionSelected(form, annotation, i) !== 0)
    .map((i) => inOneLine(textBy(pdfium, (into, length) => pdfium._FPDFAnnot_GetOptionLabel(form, annotation, i, into, length))))
    .filter((label) => label !== '')
  return { kind: 'answer', text: chosen.join(', ') || value, name, box }
}

/** The letters of a page as PDFium has put them into lines, with their places as the page is shown. None: the page has more than any page of a person. */
export function lettersOn(pdfium: PdfiumOnTop, page: number, turns = pdfium._FPDFPage_GetRotation(page)): PdfLetter[] {
  const text = pdfium._FPDFText_LoadPage(page)
  if (text === 0) return []
  try {
    const count = pdfium._FPDFText_CountChars(text)
    if (count > MOST_LETTERS_OF_A_PAGE) return []
    return within(pdfium, 16, (at) => {
      const letters: PdfLetter[] = []
      let line = 0
      for (let index = 0; index < count; index++) {
        const code = pdfium._FPDFText_GetUnicode(text, index)
        if (code === 10) line++
        if (code === 10 || code === 13 || code === 0) continue
        pdfium._FPDFText_GetLooseCharBox(text, index, at)
        const [left, top, right, bottom] = floats(pdfium, at, 4) as [number, number, number, number]
        letters.push({ letter: code >= 0xd800 && code < 0xe000 ? String.fromCharCode(code) : String.fromCodePoint(code), line, ...turned({ left, bottom, right, top }, turns) })
      }
      return letters
    })
  } finally {
    pdfium._FPDFText_ClosePage(text)
  }
}

const isIn = ({ left, right, bottom, top }: Box, box: Box): boolean => (left + right) / 2 >= box.left && (left + right) / 2 <= box.right && (bottom + top) / 2 >= box.bottom && (bottom + top) / 2 <= box.top

/**
 * The words that a stamp, a signature or a typed note shows, which stand in its drawing alone: everything is drawn into the page once, and what
 * was not there before is theirs. PDFium does that in its memory, and the file stays as it is.
 */
function shownIn(pdfium: PdfiumOnTop, { document, index }: { document: number; index: number }, page: number, boxes: readonly Box[], turns: number): string[] {
  const keyOf = ({ letter, left, bottom }: PdfLetter): string => `${letter} ${Math.round(left * 2)} ${Math.round(bottom * 2)}`
  const before = new Set(lettersOn(pdfium, page, turns).map(keyOf))
  const own = pdfium._FPDF_LoadPage(document, index)
  if (own === 0) return []
  const isDone = pdfium._FPDFPage_Flatten(own, 0) === 1
  pdfium._FPDF_ClosePage(own)
  if (!isDone) return []
  const drawn = pdfium._FPDF_LoadPage(document, index)
  if (drawn === 0) return []
  try {
    const all = lettersOn(pdfium, drawn, turns)
    return boxes.map((box) => {
      const inside = all.filter((letter) => isIn(letter, box) && !before.has(keyOf(letter)))
      return inOneLine(inside.map(({ letter, line }, i) => `${i > 0 && inside[i - 1]!.line !== line ? ' ' : ''}${letter}`).join(''))
    })
  } finally {
    pdfium._FPDF_ClosePage(drawn)
  }
}
