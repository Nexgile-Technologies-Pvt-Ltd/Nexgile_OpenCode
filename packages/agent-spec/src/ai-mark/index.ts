/**
 * The mark in a file that words of a model stand in it (docs/agents/written-by-ai.md). Article 50(2) of the EU AI Act wants it in a form that programs
 * read. It is the property that the IPTC names for this, "Digital Source Type", which the picture of a model has too, in the place where each kind of file
 * keeps what it says about itself:
 *
 * - Word, Excel and PowerPoint: a property of the document (File, Info, Properties, Advanced). It stays when somebody changes the file and saves it.
 * - PDF: the metadata (XMP).
 * - A page of HTML: `<meta>`, with `ai-disclosure` as a group of the W3C proposes it.
 *
 * A plain text, a table of CSV and data in JSON have no such place, and nobody gets a word more in them.
 */
import { strFromU8, unzipSync } from 'fflate'
import { OfficeFile } from '../file-templates/office-file.ts'
import { escapeXml } from '../file-templates/xml-map.ts'
import type { WrittenKind } from '../schema/index.ts'
import { setProperties } from './office.ts'
import { signsOf, withPacket } from './pdf.ts'

/** `all`: a model has written what stands there. `part`: its words stand among others, such as those of a template. */
export type AiShare = 'all' | 'part'
export interface AiMark {
  share: AiShare
  /** Under this number the Runtime that has written the file finds it again, also after somebody has changed it. */
  file: string
}
/** What a file can say. Specs writes none that it finds again: it names itself, and no number. */
type Says = { share: AiShare; file: string | null; system?: string }

/** Of the vocabulary of the IPTC (https://cv.iptc.org/newscodes/digitalsourcetype/). */
const SOURCES: Readonly<Record<AiShare, string>> = { all: 'trainedAlgorithmicMedia', part: 'compositeSynthetic' }
const VOCABULARY = 'http://cv.iptc.org/newscodes/digitalsourcetype/'
/** These say it as well: other programs write them. */
const FROM_MODELS: Readonly<Record<string, AiShare>> = { trainedAlgorithmicMedia: 'all', compositeSynthetic: 'part', compositeWithTrainedAlgorithmicMedia: 'part' }
const SYSTEM = 'Nexgile Agent Runtime'
/** In front of the number, so that it is found in every kind of file in the same way. */
const NUMBER = 'nexgile-file:'

/** The kinds of files that can say it. */
export const MARKED_KINDS: ReadonlySet<WrittenKind> = new Set(['docx', 'xlsx', 'pptx', 'pdf', 'html'])

const addressOf = (share: AiShare): string => VOCABULARY + SOURCES[share]

/** Without a mark, a number goes that an earlier file has left in a template. */
export function markOffice(file: OfficeFile, mark: Says | undefined): void {
  setProperties(file, mark ? { DigitalSourceType: addressOf(mark.share), AISystemUsed: mark.system ?? SYSTEM, AgentFile: mark.file === null ? null : NUMBER + mark.file } : { AgentFile: null })
}

/** What stands in the head of a page. */
export const markOfPage = ({ share, file }: AiMark): string =>
  [['ai-disclosure', share === 'all' ? 'ai-generated' : 'mixed'], ['DigitalSourceType', addressOf(share)], ['AISystemUsed', SYSTEM], ['AgentFile', NUMBER + file]].map(([name, value]) => `<meta name="${name}" content="${escapeXml(value!)}">`).join('\n')

/** Null: the PDF cannot be read here, or it is locked. It is as good as before, and has no mark. */
export function markPdf(bytes: Uint8Array, { share, file, system = SYSTEM }: Says): Uint8Array | null {
  const own =
    '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"' +
    ` Iptc4xmpExt:DigitalSourceType="${addressOf(share)}" Iptc4xmpExt:AISystemUsed="${system}" xmp:CreatorTool="${system}"${file === null ? '' : ` xmpMM:DocumentID="${escapeXml(NUMBER + file)}"`}/>`
  return withPacket(bytes, (before) => {
    const end = before?.lastIndexOf('</rdf:RDF>') ?? -1
    if (end >= 0) return before!.slice(0, end) + own + before!.slice(end)
    return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">${own}</rdf:RDF></x:xmpmeta><?xpacket end="r"?>`
  })
}

/** A finished file with its mark. One that cannot be opened here stays as it is, and has none. */
export function marked(bytes: Uint8Array, kind: 'docx' | 'xlsx' | 'pptx' | 'pdf', says: Says): Uint8Array {
  if (kind === 'pdf') return markPdf(bytes, says) ?? bytes
  const file = OfficeFile.open(bytes)
  if (!file) return bytes
  markOffice(file, says)
  return file.bytes()
}

/** What a file says about itself. `file`: null when no Runtime of ours has written it. */
export interface FoundMark {
  share: AiShare
  file: string | null
}

/** Null: the file says nothing. That is no answer to who has written it: a mark can be taken away, and plain text cannot have one. */
export function readMark(bytes: Uint8Array): FoundMark | null {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return inWords(propertiesOf(bytes))
  let found: FoundMark | null = null
  // a PDF has the newest at its end, and a word can stand across the border of two pieces
  for (let to = bytes.length; to > 0 && !found; to = to > PIECE ? to - PIECE + OVERLAP : 0) found = inWords(signsOf(bytes, Math.max(0, to - PIECE), to))
  return found
}
const PIECE = 1024 * 1024
const OVERLAP = 2_048

/** The newest stands last. */
function inWords(text: string): FoundMark | null {
  const source = [...text.matchAll(/cv\.iptc\.org\/newscodes\/digitalsourcetype\/(\w+)/gi)].findLast(([, name]) => Object.hasOwn(FROM_MODELS, name!))?.[1]
  if (source === undefined) return HEADER.test(text) ? { share: 'part', file: null } : null
  const file = [...text.matchAll(/nexgile-file:([\w-]{1,100})/g)].at(-1)?.[1] ?? null
  return { share: FROM_MODELS[source]!, file }
}
/** In the head of an email (`AI-Disclosure`, as a draft of the IETF has it for answers of HTTP). */
const HEADER = /^(?:X-)?AI-Disclosure:\s*mode=(?:ai-originated|ai-modified|machine-generated)/im

/** Only what the file says about itself is unpacked. A letter that quotes the vocabulary has no mark. */
function propertiesOf(bytes: Uint8Array): string {
  let left = MOST_PROPERTIES
  try {
    const parts = unzipSync(bytes, { filter: ({ name, originalSize }) => /^docProps\/[^/]+\.xml$/i.test(name) && (left -= originalSize) >= 0 })
    return Object.values(parts).map((part) => strFromU8(part, true)).join('\n')
  } catch {
    return ''
  }
}
const MOST_PROPERTIES = 2_000_000
