/**
 * What a program of an office leaves in a file, and what has no place in one that goes out to somebody else. People make a template of a letter
 * that they have already, and that one brings along the template of the company that it was made of, the list of addresses of its last mail merge,
 * and what colleagues noted beside the text.
 */
import { OfficeFile, type Relation, TYPES } from './office-file.ts'
import { mapXml } from './xml-map.ts'

/** Null: this is no such file. */
export function openOffice(bytes: Uint8Array): OfficeFile | null {
  const file = OfficeFile.open(bytes)
  if (!file) return null
  useUsualNames(file)
  beADocument(file)
  for (const name of file.names) if (name.endsWith('settings.xml')) forgetOrigin(file, name)
  const ofAll = file.relationsOf('')
  // a picture of the first page, as it was before something was filled in
  for (const one of ofAll) if (one.kind === 'thumbnail') file.unrelate('', one)
  for (const { kind, target } of ofAll) {
    if (kind === 'extended-properties') forgetTitles(file, target)
    else if (kind === 'officeDocument') {
      forgetTalk(file, target)
      if (target.startsWith('word/')) forgetHelp(file, target)
    }
  }
  return file
}

/** Saved as a template (.dotx, .xltx, .potx) or as a show (.ppsx), a file differs by one word from a document. */
function beADocument(file: OfficeFile): void {
  const types = file.text(TYPES)
  const written = types
    .replace(/(wordprocessingml)\.template\.main\+xml/g, '$1.document.main+xml')
    .replace(/(spreadsheetml)\.template\.main\+xml/g, '$1.sheet.main+xml')
    .replace(/(presentationml)\.(?:template|slideshow)\.main\+xml/g, '$1.presentation.main+xml')
  if (written !== types) file.write(TYPES, written)
}

/** Word would look for them on the computer of whoever opens the letter: the template that it was made of, and the addresses of a mail merge. */
const ORIGINS = new Set(['attachedTemplate', 'mailMergeSource', 'mailMergeHeaderSource', 'recipientData'])
function forgetOrigin(file: OfficeFile, settings: string): void {
  const origins = file.relationsOf(settings).filter(({ kind }) => ORIGINS.has(kind))
  if (origins.length === 0 && !file.text(settings).includes('<w:mailMerge>')) return
  for (const one of origins) file.unrelate(settings, one)
  file.write(settings, file.text(settings).replace(/<w:attachedTemplate\b[^>]*(?:\/>|>\s*<\/w:attachedTemplate>)|<w:mailMerge>[\s\S]*?<\/w:mailMerge>/g, ''))
}

/** PowerPoint keeps the titles of all slides there, and Word the first line. Only with a place in them they say something wrong. */
function forgetTitles(file: OfficeFile, properties: string): void {
  const xml = file.text(properties)
  if (/<TitlesOfParts\b[\s\S]*?<\/TitlesOfParts>/.exec(xml)?.[0].includes('{{')) file.write(properties, xml.replace(/<(HeadingPairs|TitlesOfParts)\b[\s\S]*?<\/\1>/g, ''))
}

const COMMENTS = new Set(['comments', 'commentsExtended', 'commentsIds', 'commentsExtensible', 'commentAuthors', 'authors', 'people'])
/** What people noted beside a text, and who they are. It is meant for colleagues. In Excel a note says what belongs into a cell, so it stays. */
function forgetTalk(file: OfficeFile, document: string): void {
  const isTalk = ({ kind, isOutside }: Relation) => COMMENTS.has(kind) && !isOutside
  const forget = (part: string, without: RegExp) => {
    const talk = file.relationsOf(part).filter(isTalk)
    if (talk.length === 0) return
    for (const one of talk) file.unrelate(part, one)
    const xml = file.text(part)
    file.write(part, xml.replace(without, ''))
  }
  if (document.startsWith('word/')) for (const part of [document, ...file.partsOf('footnotes+xml', 'endnotes+xml')]) forget(part, /<w:comment(?:RangeStart|RangeEnd|Reference)\b[^>]*(?:\/>|>\s*<\/w:comment(?:RangeStart|RangeEnd|Reference)>)/g)
  if (document.startsWith('ppt/')) for (const part of [document, ...file.partsOf('presentationml.slide+xml')]) forget(part, /<p:ext\b[^>]*>\s*<(\w+):commentRel\b[^>]*(?:\/>|>\s*<\/\1:commentRel>)\s*<\/p:ext>/g)
}

/**
 * The fields of a form have names and words that stand there until somebody types, for whoever fills them in Word. Where a place is used as such a name,
 * it is not part of the letter. `smartTag` is a mark of old versions around a name or a date, which cuts a line into pieces and does nothing.
 */
function forgetHelp(file: OfficeFile, document: string): void {
  const [help] = file.relationsOf(document).filter(({ kind }) => kind === 'glossaryDocument')
  if (help && file.text(help.target).includes('{{')) file.drop(document, 'glossaryDocument')
  for (const name of file.names) {
    if (!/^word\/[^/]*\.xml$/.test(name)) continue
    const xml = file.text(name)
    const written = xml
      .replace(/<w:smartTagPr\b(?:[^>]*\/>|[\s\S]*?<\/w:smartTagPr>)|<\/?w:smartTag\b[^>]*>/g, '')
      .replace(/<w:(?:alias|tag)\b[^>]*\{\{[^>]*>/g, (tag) => tag.replace(/\{\{|\}\}/g, ''))
    if (written !== xml) file.write(name, written)
  }
}

/** What Word, Excel and PowerPoint write before the names of their elements. The empty one: nothing. */
const USUAL: ReadonlyArray<[space: RegExp, prefix: string]> = [
  [/\/wordprocessingml\/(?:2006\/)?main$/, 'w'], [/\/spreadsheetml\/(?:2006\/)?main$/, ''], [/\/presentationml\/(?:2006\/)?main$/, 'p'], [/\/drawingml\/(?:2006\/)?main$/, 'a'],
  [/\/drawingml\/(?:2006\/)?chart$/, 'c'], [/\/drawingml\/(?:2006\/)?spreadsheetDrawing$/, 'xdr'], [/\/drawingml\/(?:2006\/)?wordprocessingDrawing$/, 'wp'],
  [/\/officeDocument\/(?:2006\/)?relationships$/, 'r'], [/\/package\/2006\/(?:relationships|content-types)$/, ''], [/\/extended-properties$|\/extendedProperties$/, ''],
]

/**
 * Programs are free to call the same elements by other prefixes, and those in .NET and Python do: `<x:row>` or `<ns0:row>` for `<row>`. Everything that
 * reads a file here looks for the usual ones.
 */
function useUsualNames(file: OfficeFile): void {
  for (const name of file.names) {
    if (!/\.(?:xml|rels)$/.test(name)) continue
    const xml = file.text(name)
    const written = withUsualNames(xml)
    if (written !== xml) file.write(name, written)
  }
}

const ROOT = /<[^\s<>/!?][^<>]*>/
const TAG = /<\/?[^\s<>/!?][^\s<>/]*(?:\s+[^\s<>=]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*\/?>/g
export function withUsualNames(xml: string): string {
  const other = new Map<string, string>()
  for (const [, prefix = '', space] of (ROOT.exec(xml)?.[0] ?? '').matchAll(/\sxmlns(?::([\w.-]+))?\s*=\s*["']([^"']*)["']/g)) {
    const usual = USUAL.find(([is]) => is.test(space!))?.[1]
    // in Word the attributes have the prefix too, so there is always one
    if (usual !== undefined && usual !== prefix && !(prefix === '' && usual === 'w')) other.set(prefix, usual)
  }
  const spaceOf = (prefix: string) => (prefix === '' ? 'xmlns' : `xmlns:${prefix}`)
  // a file that means something else by the usual name, or by the same prefix further down, stays as it is
  for (const [prefix, usual] of other) if (new RegExp(String.raw`\s${spaceOf(usual)}\s*=`).test(xml) || xml.split(new RegExp(String.raw`\s${spaceOf(prefix)}\s*=`)).length > 2) other.delete(prefix)
  if (other.size === 0) return xml
  const written = xml.replace(TAG, (tag) =>
    tag.replace(/(^<\/?|\s)(?:([\w.-]+):)?([\w.-]+)|"[^"]*"|'[^']*'/g, (all, before: string | undefined, prefix: string | undefined, name: string) => {
      if (before === undefined) return all
      const isElement = before.startsWith('<')
      if (prefix === 'xmlns' || (!isElement && prefix === undefined && name === 'xmlns')) {
        const usual = other.get(prefix === undefined ? '' : name)
        return usual === undefined ? all : `${before}${spaceOf(usual)}`
      }
      // an attribute without a prefix belongs to its element, whatever the prefix of that one is
      const usual = prefix === undefined && !isElement ? undefined : other.get(prefix ?? '')
      return usual === undefined ? all : `${before}${usual === '' ? name : `${usual}:${name}`}`
    }))
  return mapXml(written) ? written : xml
}
