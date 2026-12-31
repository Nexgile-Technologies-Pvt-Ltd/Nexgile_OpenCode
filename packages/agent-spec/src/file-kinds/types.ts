/** The kinds of files by their media types: which ones a field takes, and the word that a person knows for each. */

export const TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  docm: 'application/vnd.ms-word.document.macroenabled.12',
  xlsm: 'application/vnd.ms-excel.sheet.macroenabled.12',
  pptm: 'application/vnd.ms-powerpoint.presentation.macroenabled.12',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  msg: 'application/vnd.ms-outlook',
  eml: 'message/rfc822',
  zip: 'application/zip',
  text: 'text/plain',
  csv: 'text/csv',
  markdown: 'text/markdown',
  html: 'text/html',
  xml: 'application/xml',
  json: 'application/json',
  /** One value of JSON in each line. */
  jsonl: 'application/jsonl',
  rtf: 'application/rtf',
  svg: 'image/svg+xml',
  epub: 'application/epub+zip',
  /** A program of any system, and a text that a double click runs. */
  program: 'application/x-executable',
  unknown: 'application/octet-stream',
} as const

/** With a macro, a file of an office is a program too. */
const MACROS: readonly string[] = [TYPES.docm, TYPES.xlsm, TYPES.pptm]
/** They hold a program, so they are only taken where a field names exactly this kind. */
export const isDangerous = (type: string): boolean => type === TYPES.program || MACROS.includes(type)

/** Other names that people and systems write for the same kind. */
const SAME: Readonly<Record<string, string>> = {
  'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'image/x-png': 'image/png', 'image/heif': 'image/heic', 'application/x-pdf': TYPES.pdf, 'application/x-zip-compressed': TYPES.zip, 'application/x-zip': TYPES.zip,
  'text/xml': TYPES.xml, 'text/rtf': TYPES.rtf, 'text/x-markdown': TYPES.markdown, 'application/csv': TYPES.csv, 'text/comma-separated-values': TYPES.csv, 'text/json': TYPES.json, 'application/x-ndjson': TYPES.jsonl, 'application/ndjson': TYPES.jsonl, 'application/x-jsonlines': TYPES.jsonl,
}
export const plainType = (type: string): string => {
  const plain = type.toLowerCase().split(';')[0]!.trim()
  return Object.hasOwn(SAME, plain) ? SAME[plain]! : plain
}

/**
 * Whether a field with these `types` takes a file of this kind. Without `types` it takes all that hold no program. A drawing (SVG) is a text that
 * can hold a program, so "image/*" does not mean it.
 */
export function takesType(types: readonly string[] | null | undefined, type: string): boolean {
  if (!types) return !isDangerous(type)
  return types.map(plainType).some((one) => one === type || (one.endsWith('/*') && type.startsWith(one.slice(0, -1)) && type !== TYPES.svg && !isDangerous(type)) || (one === '*/*' && !isDangerous(type)) || (one === TYPES.text && TEXTS.includes(type)))
}
/** Whoever takes a text takes these: the eye sees no difference, and the content does not always say which one it is. */
const TEXTS: readonly string[] = [TYPES.csv, TYPES.markdown]

/** What a person calls a kind of file. The Console has the word for each, in each of its languages. */
export type KindWord = 'pdf' | 'picture' | 'word' | 'excel' | 'powerpoint' | 'text' | 'csv' | 'web' | 'json' | 'xml' | 'zip' | 'email' | 'sound' | 'film' | 'program' | 'other'

const WORDS: Readonly<Record<string, KindWord>> = {
  [TYPES.pdf]: 'pdf', [TYPES.docx]: 'word', [TYPES.doc]: 'word', [TYPES.docm]: 'word', [TYPES.odt]: 'word', [TYPES.rtf]: 'word', [TYPES.xlsx]: 'excel', [TYPES.xls]: 'excel', [TYPES.xlsm]: 'excel', [TYPES.ods]: 'excel',
  [TYPES.pptx]: 'powerpoint', [TYPES.ppt]: 'powerpoint', [TYPES.pptm]: 'powerpoint', [TYPES.odp]: 'powerpoint', [TYPES.text]: 'text', [TYPES.markdown]: 'text', [TYPES.csv]: 'csv', [TYPES.html]: 'web', [TYPES.json]: 'json', [TYPES.jsonl]: 'json', [TYPES.xml]: 'xml',
  [TYPES.zip]: 'zip', [TYPES.eml]: 'email', [TYPES.msg]: 'email', [TYPES.program]: 'program',
}

export function wordOfType(type: string): KindWord {
  const plain = plainType(type)
  if (Object.hasOwn(WORDS, plain)) return WORDS[plain]!
  if (plain.startsWith('image/')) return 'picture'
  if (plain.startsWith('audio/')) return 'sound'
  if (plain.startsWith('video/')) return 'film'
  return plain.startsWith('text/') ? 'text' : 'other'
}

export const KIND_WORDS = ['pdf', 'picture', 'word', 'excel', 'powerpoint', 'text', 'csv', 'web', 'json', 'xml', 'zip', 'email', 'sound', 'film', 'program', 'other'] as const satisfies readonly KindWord[]
const ALL_OF: Partial<Record<KindWord, string>> = { picture: 'image/*', sound: 'audio/*', film: 'video/*' }
/** The media types that this word stands for, as `takesType` reads them. */
export const typesOfWord = (word: KindWord): string[] => [...Object.keys(WORDS).filter((type) => WORDS[type] === word), ...(ALL_OF[word] === undefined ? [] : [ALL_OF[word]])]

/** The words for what a field takes, each once and in the order of the field. A kind that has no word of its own stands there as the field has it. */
export function wordsOfTypes(types: readonly string[]): Array<KindWord | { type: string }> {
  const words = types.map((type): KindWord | { type: string } => (wordOfType(type) === 'other' ? { type } : wordOfType(type)))
  return words.filter((word, index) => typeof word !== 'string' || words.indexOf(word) === index)
}
