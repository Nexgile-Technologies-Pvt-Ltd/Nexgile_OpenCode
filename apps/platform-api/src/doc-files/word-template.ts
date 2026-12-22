/**
 * An organisation's Word template (SGN-3): a Word file of its own, of which its styles, its lists, its page, its header
 * and its footer (with the logo in them) are used for the files made here. Everything else is left out when it is
 * uploaded: `cleanTemplate` builds a new small Word file with these parts only, and that one is stored. So no text of the
 * template, no macro, no embedded program and no address that Word would open by itself reaches a file made with it:
 *
 * - a file with macros, one that is no Word file and one that unpacks to too much are refused;
 * - pictures come along when they are in the file; a picture, an object or a part that lies outside, and a drawing that
 *   needs a part of its own (a chart), are taken out of the header and footer;
 * - links stay for web and mail addresses; a field stays when it only shows something of the file itself (`FIELDS`).
 *
 * It runs in the file maker's own process (`maker.ts`), never in the service.
 */
import { posix } from 'node:path'
import { patchDocument, PatchType, TextRun } from 'docx'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { openPackage, partText, relationships, type Parts, type Relationship } from '../knowledge/convert/office-package.ts'
import { attribute, child, children, descendants, parseXml, remove, writeXml, type XmlDocument, type XmlElement, type XmlNode } from '../knowledge/convert/xml.ts'
import type { DocFileHead } from './content.ts'
import { A4, type PageSetup } from './page-layout.ts'
import type { TemplateLists } from './word-lists.ts'
import { stylesOfTemplate, type TemplateStyle } from './word-styles.ts'
import { xmlText } from './xml-text.ts'

export const TEMPLATE_REFUSALS = ['not_word', 'macros', 'too_large', 'unreadable'] as const
export type TemplateRefusal = (typeof TEMPLATE_REFUSALS)[number]

export class TemplateRefused extends Error {
  constructor(readonly reason: TemplateRefusal) {
    super(`the template is refused: ${reason}`)
    this.name = 'TemplateRefused'
  }
}

export const TEMPLATE_LIMITS = {
  /** Unpacked bytes of one part that is used. */
  partBytes: 20 * 1024 * 1024,
  /** Bytes of the pictures in the header and footer together. */
  pictureBytes: 5 * 1024 * 1024,
  /** Parts of the package. */
  parts: 5_000,
} as const

const WORD_XML = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const REL_XML = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const DOCUMENT_TYPES = new Set(['application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml'])
/** The pictures Word files hold, by the extension of their part. */
export const MEDIA_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', emf: 'image/x-emf', wmf: 'image/x-wmf' }
/** Fields that show something of the file itself. Any other could read a file, a database or an address. */
const FIELDS = new Set(['PAGE', 'NUMPAGES', 'SECTION', 'SECTIONPAGES', 'DATE', 'TIME', 'CREATEDATE', 'SAVEDATE', 'PRINTDATE', 'TITLE', 'SUBJECT', 'AUTHOR', 'KEYWORDS', 'COMMENTS', 'FILENAME', 'REVNUM', 'DOCPROPERTY', 'STYLEREF', 'QUOTE', 'SYMBOL', 'SEQ', 'IF', 'HYPERLINK', '='])
const SAFE_LINK = /^(?:https?:\/\/|mailto:)/i

export type EdgeKind = 'header' | 'footer'
export type EdgeType = 'default' | 'first' | 'even'
export const EDGE_TYPES: readonly EdgeType[] = ['default', 'first', 'even']

/** A header or footer with what it needs. */
export interface Edge {
  kind: EdgeKind
  type: EdgeType
  xml: string
  relationships: Relationship[]
}

export interface TemplateFound {
  /** How many styles it has. */
  styles: number
  /** The names of styles a file needs and the template lacks: the built-in ones take their place. */
  missingStyles: string[]
  header: boolean
  footer: boolean
  /** Pictures in the header and footer. */
  pictures: number
}

const isWordElement = (el: XmlElement, name: string) => el.localName === name && el.namespaceURI === WORD_XML

function takeOut(el: XmlElement, name: string): void {
  ;(el as unknown as { removeAttribute(name: string): void }).removeAttribute(name)
}

/** The attributes of an element that name a relationship (`r:id`, `r:embed`, `r:link`, `r:pict`). */
function relationshipAttributes(el: XmlElement): { name: string; localName: string; value: string }[] {
  const attributes = (el as unknown as { attributes: ArrayLike<{ name: string; localName: string; value: string; namespaceURI: string | null }> }).attributes
  return Array.from(attributes).filter((a) => a.namespaceURI === REL_XML)
}

/** What a drawing or an object stands in, which goes with it. */
const HOLDERS = new Set(['drawing', 'pict', 'object'])

function holderOf(el: XmlElement): XmlElement {
  for (let at: XmlNode | null = el; at; at = at.parentNode) {
    const name = at.localName
    if (name && HOLDERS.has(name) && at.namespaceURI === WORD_XML) return at as XmlElement
  }
  return el
}

/** A header or footer without what it must not bring; answers the relationships that are left. */
function cleanEdge(document: XmlDocument, known: readonly Relationship[], hasPicture: (target: string) => boolean): Relationship[] {
  const byId = new Map(known.map((r) => [r.id, r]))
  const used = new Map<string, Relationship>()
  const gone = new Set<XmlElement>()
  for (const el of descendants(document)) {
    if (isWordElement(el, 'object') || isWordElement(el, 'control') || isWordElement(el, 'altChunk') || isWordElement(el, 'dataBinding')) gone.add(el)
    if (el.localName === 'OLEObject' || el.localName === 'svgBlip') gone.add(el)
    if (isWordElement(el, 'instrText') && !isOwnField(el.textContent ?? '')) el.textContent = ' QUOTE "" '
    if (isWordElement(el, 'fldSimple') && !isOwnField(attribute(el, 'instr'))) el.setAttribute('w:instr', ' QUOTE "" ')
    for (const a of relationshipAttributes(el)) {
      const rel = byId.get(a.value)
      if (rel && a.localName !== 'link' && rel.kind === 'image' && !rel.external && hasPicture(rel.target)) used.set(rel.id, rel)
      else if (rel && rel.kind === 'hyperlink' && rel.external && SAFE_LINK.test(rel.target)) used.set(rel.id, rel)
      // a link without its address is its text; a drawing without its part is nothing
      else if (el.localName === 'hyperlink') takeOut(el, a.name)
      else if (el.localName === 'hlinkClick' || el.localName === 'hlinkHover') gone.add(el)
      else if (a.localName === 'link' && el.localName === 'blip') takeOut(el, a.name)
      else gone.add(holderOf(el))
    }
  }
  for (const el of gone) remove(el)
  return [...used.values()]
}

/** Whether a field's instruction (or a piece of one) shows something of the file itself, or is a link to a web or mail address. */
function isOwnField(instruction: string): boolean {
  const name = /^\s*(=|[A-Za-z]+)/.exec(instruction)?.[1]?.toUpperCase()
  if (name === undefined || !FIELDS.has(name)) return /^[\s"\\]*$/.test(instruction)
  const target = name === 'HYPERLINK' ? /^\s*\w+\s+"([^"]*)"/.exec(instruction)?.[1] : undefined
  return target === undefined || SAFE_LINK.test(target)
}

const numberOf = (el: XmlElement | null, name: string, fallback: number) => {
  const n = el ? Number(attribute(el, name)) : Number.NaN
  return Number.isFinite(n) && n !== 0 ? Math.round(n) : fallback
}

function pageOf(section: XmlElement | null): PageSetup {
  const size = child(section, 'pgSz')
  const margins = child(section, 'pgMar')
  const m = A4.margins
  const page: PageSetup = {
    width: numberOf(size, 'w', A4.width),
    height: numberOf(size, 'h', A4.height),
    margins: {
      // a negative margin (the text may cover the header) is a layout of its own
      top: Math.abs(numberOf(margins, 'top', m.top)),
      right: numberOf(margins, 'right', m.right),
      bottom: Math.abs(numberOf(margins, 'bottom', m.bottom)),
      left: numberOf(margins, 'left', m.left),
      header: numberOf(margins, 'header', m.header),
      footer: numberOf(margins, 'footer', m.footer),
      gutter: margins ? Number(attribute(margins, 'gutter')) || 0 : 0,
    },
  }
  const text = page.width - page.margins.left - page.margins.right - page.margins.gutter
  const height = page.height - page.margins.top - page.margins.bottom
  // a page without room for text (a label, a damaged value) is not used
  return page.width <= 31_680 && page.height <= 31_680 && text >= 2880 && height >= 2880 && page.margins.left >= 0 && page.margins.right >= 0 ? page : A4
}

const xmlDeclaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const written = (document: XmlDocument) => xmlDeclaration + writeXml(document).replace(/^\s*<\?xml[^>]*\?>/, '')

/** The part as this file writes it: `w` names Word's elements, whatever the template called them. */
function wordPart(parts: Parts, path: string | undefined, root: string): (XmlDocument & { documentElement: XmlElement }) | null {
  const text = path === undefined ? null : partText(parts, path)
  if (text === null) return null
  const document = parseXml(text)
  if (document.documentElement.namespaceURI !== WORD_XML || document.documentElement.tagName !== `w:${root}`) throw new TemplateRefused('unreadable')
  return document
}

export function templateStyles(styles: XmlElement): TemplateStyle[] {
  return children(styles)
    .filter((s) => isWordElement(s, 'style'))
    .map((s) => ({ id: attribute(s, 'styleId'), name: attribute(child(s, 'name') ?? s, 'val'), type: attribute(s, 'type') || 'paragraph', isDefault: ['1', 'true', 'on'].includes(attribute(s, 'default')) }))
    .filter((s) => s.id !== '')
}

/** The template as it is stored, with what was found in it. Throws `TemplateRefused`. */
export function cleanTemplate(bytes: Uint8Array): { file: Uint8Array; found: TemplateFound } {
  let parts: Parts
  let media: Parts
  let count = 0
  let hasMacros = false
  try {
    // first, because it sees every part and unpacks little
    let pictureBytes = 0
    media = unzipSync(bytes, {
      filter: (file) => {
        if (++count > TEMPLATE_LIMITS.parts) throw new TemplateRefused('too_large')
        if (/vbaProject\.bin$|vbaData\.xml$/i.test(file.name)) hasMacros = true
        if (file.originalSize > TEMPLATE_LIMITS.partBytes && /^word\/(?!document\.xml)/i.test(file.name) && /\.xml$/i.test(file.name)) throw new TemplateRefused('too_large')
        if (!/^word\/media\//i.test(file.name) || !(extensionOf(file.name) in MEDIA_TYPES)) return false
        // only pictures of the header and footer are kept, but which these are is not known yet: a large one is left out
        if (file.originalSize > TEMPLATE_LIMITS.pictureBytes || pictureBytes > 100 * 1024 * 1024) return false
        pictureBytes += file.originalSize
        return true
      },
    })
    parts = openPackage(bytes, (path) => !/^customXml\//i.test(path))
  } catch (err) {
    if (err instanceof TemplateRefused) throw err
    if (err instanceof Error && /too much XML/.test(err.message)) throw new TemplateRefused('too_large')
    throw new TemplateRefused('not_word')
  }
  const types = partText(parts, '[Content_Types].xml')
  if (types === null) throw new TemplateRefused('not_word')
  if (hasMacros || /macroEnabled|vnd\.ms-office\.vbaProject/i.test(types)) throw new TemplateRefused('macros')
  try {
    return build(parts, media, types)
  } catch (err) {
    if (err instanceof TemplateRefused) throw err
    throw new TemplateRefused('unreadable')
  }
}

const extensionOf = (path: string) => posix.extname(path).slice(1).toLowerCase()

function build(parts: Parts, media: Parts, types: string): { file: Uint8Array; found: TemplateFound } {
  const main = relationships(parts, '').find((r) => r.kind === 'officeDocument' && !r.external)?.target
  const typeOfMain = children(parseXml(types).documentElement).find((el) => el.localName === 'Override' && attribute(el, 'PartName') === `/${main}`)
  if (!main || !typeOfMain || !DOCUMENT_TYPES.has(attribute(typeOfMain, 'ContentType'))) throw new TemplateRefused('not_word')
  const rels = relationships(parts, main)
  const target = (kind: string) => rels.find((r) => r.kind === kind && !r.external)?.target

  const document = wordPart(parts, main, 'document')
  if (!document) throw new TemplateRefused('unreadable')
  const sections = descendants(document.documentElement, (el) => !isWordElement(el, 'tbl')).filter((el) => isWordElement(el, 'sectPr'))
  const last = sections.at(-1) ?? null

  const styles = wordPart(parts, target('styles'), 'styles')
  const listed = styles ? templateStyles(styles.documentElement) : []
  const stylesXml = styles ? written(styles) : null
  const missing = stylesXml ? stylesOfTemplate(stylesXml, listed).added : []

  const numbering = wordPart(parts, target('numbering'), 'numbering')
  if (numbering) for (const el of descendants(numbering)) if (isWordElement(el, 'numPicBullet') || isWordElement(el, 'lvlPicBulletId')) remove(el)
  const theme = target('theme')
  const themeText = theme === undefined ? null : partText(parts, theme)
  const settings = partText(parts, target('settings') ?? '')
  const evenAndOdd = settings !== null && descendants(parseXml(settings)).some((el) => isWordElement(el, 'evenAndOddHeaders') && !['0', 'false', 'off'].includes(attribute(el, 'val')))
  const firstPage = last !== null && children(last).some((el) => isWordElement(el, 'titlePg') && !['0', 'false', 'off'].includes(attribute(el, 'val')))

  const out: Record<string, Uint8Array> = {}
  const documentRels: string[] = []
  const overrides: string[] = []
  const extensions = new Set<string>()
  const relationship = (type: string, path: string) => {
    const id = `rId${documentRels.length + 1}`
    documentRels.push(`<Relationship Id="${id}" Type="${REL_XML}/${type}" Target="${path}"/>`)
    return id
  }
  const add = (type: string, path: string, contentType: string, text: string) => {
    out[`word/${path}`] = strToU8(text)
    overrides.push(`<Override PartName="/word/${path}" ContentType="application/vnd.openxmlformats-officedocument.${contentType}+xml"/>`)
    return relationship(type, path)
  }
  if (stylesXml) add('styles', 'styles.xml', 'wordprocessingml.styles', stylesXml)
  if (numbering) add('numbering', 'numbering.xml', 'wordprocessingml.numbering', written(numbering))
  if (themeText !== null) add('theme', 'theme/theme1.xml', 'theme', plainTheme(themeText))
  add('settings', 'settings.xml', 'wordprocessingml.settings', `${xmlDeclaration}<w:settings xmlns:w="${WORD_XML}">${evenAndOdd ? '<w:evenAndOddHeaders/>' : ''}</w:settings>`)

  let references = ''
  let pictures = 0
  let pictureBytes = 0
  const names = new Map<string, string>()
  const has = { header: false, footer: false }
  for (const kind of ['header', 'footer'] as const) {
    for (const type of EDGE_TYPES) {
      if ((type === 'first' && !firstPage) || (type === 'even' && !evenAndOdd)) continue
      // a section without a header of its own takes over the one before it
      const reference = sections.flatMap((s) => children(s)).findLast((el) => isWordElement(el, `${kind}Reference`) && (attribute(el, 'type') || 'default') === type)
      const id = reference ? relationshipAttributes(reference)[0]?.value : undefined
      const path = rels.find((r) => r.id === id && r.kind === kind && !r.external)?.target
      const edge = wordPart(parts, path, kind === 'header' ? 'hdr' : 'ftr')
      if (!edge || path === undefined) continue
      const left = cleanEdge(edge, relationships(parts, path), (at) => Object.hasOwn(media, at))
      const file = `${kind}-${type}.xml`
      const own = left.map((r) => {
        if (r.external) return `<Relationship Id="${xmlText(r.id)}" Type="${REL_XML}/hyperlink" Target="${xmlText(r.target)}" TargetMode="External"/>`
        let name = names.get(r.target)
        if (name === undefined) {
          const picture = media[r.target]!
          pictureBytes += picture.length
          if (pictureBytes > TEMPLATE_LIMITS.pictureBytes) throw new TemplateRefused('too_large')
          name = `media/template${names.size + 1}.${extensionOf(r.target)}`
          names.set(r.target, name)
          out[`word/${name}`] = picture
          extensions.add(extensionOf(r.target))
        }
        pictures++
        return `<Relationship Id="${xmlText(r.id)}" Type="${REL_XML}/image" Target="${name}"/>`
      })
      const rid = add(kind, file, `wordprocessingml.${kind}`, written(edge))
      if (own.length > 0) out[`word/_rels/${file}.rels`] = strToU8(`${xmlDeclaration}<Relationships xmlns="${PACKAGE_RELS}">${own.join('')}</Relationships>`)
      references += `<w:${kind}Reference w:type="${type}" r:id="${rid}"/>`
      has[kind] ||= (edge.documentElement.textContent ?? '').trim() !== '' || own.length > 0
    }
  }

  const page = pageOf(last)
  const m = page.margins
  out['word/document.xml'] = strToU8(
    `${xmlDeclaration}<w:document xmlns:w="${WORD_XML}" xmlns:r="${REL_XML}"><w:body><w:p/><w:sectPr>${references}<w:pgSz w:w="${page.width}" w:h="${page.height}"/>` +
      `<w:pgMar w:top="${m.top}" w:right="${m.right}" w:bottom="${m.bottom}" w:left="${m.left}" w:header="${m.header}" w:footer="${m.footer}" w:gutter="${m.gutter}"/>${firstPage ? '<w:titlePg/>' : ''}</w:sectPr></w:body></w:document>`,
  )
  out['word/_rels/document.xml.rels'] = strToU8(`${xmlDeclaration}<Relationships xmlns="${PACKAGE_RELS}">${documentRels.join('')}</Relationships>`)
  out['_rels/.rels'] = strToU8(`${xmlDeclaration}<Relationships xmlns="${PACKAGE_RELS}"><Relationship Id="rId1" Type="${REL_XML}/officeDocument" Target="word/document.xml"/></Relationships>`)
  const file = {
    '[Content_Types].xml': strToU8(
      `${xmlDeclaration}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        [...extensions].map((e) => `<Default Extension="${e}" ContentType="${MEDIA_TYPES[e]}"/>`).join('') +
        `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>${overrides.join('')}</Types>`,
    ),
    ...out,
  }
  return { file: zipSync(file, { level: 6 }), found: { styles: listed.length, missingStyles: missing, header: has.header, footer: has.footer, pictures } }
}

/** The theme without the pictures it may fill shapes with: they are parts of its own, which do not come along. */
const plainTheme = (text: string) => written(parseXml(text)).replace(/<a:blipFill\b[\s\S]*?<\/a:blipFill>/g, '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>')

/** A stored template, read for the making of a file. */
export interface WordTemplate {
  stylesXml: string | null
  styles: TemplateStyle[]
  lists: TemplateLists
  theme: string | null
  page: PageSetup
  edges: Edge[]
  firstPage: boolean
  evenAndOdd: boolean
  /** The pictures of its header and footer, by their path in the package. */
  media: Parts
}

/** Reads what `cleanTemplate` wrote (its header and footer may have been filled in since). */
export function readTemplate(file: Uint8Array): WordTemplate {
  const parts = openPackage(file)
  const media = unzipSync(file, { filter: (f) => f.name.startsWith('word/media/') })
  const document = wordPart(parts, 'word/document.xml', 'document')!
  const rels = relationships(parts, 'word/document.xml')
  const section = descendants(document).find((el) => isWordElement(el, 'sectPr')) ?? null
  const styles = wordPart(parts, 'word/styles.xml', 'styles')
  const numbering = wordPart(parts, 'word/numbering.xml', 'numbering')
  const highest = (name: string, id: string, none: number) => (numbering ? children(numbering.documentElement).filter((el) => isWordElement(el, name)) : []).reduce((most, el) => Math.max(most, Number(attribute(el, id)) || 0), none)
  return {
    stylesXml: styles ? written(styles) : null,
    styles: styles ? templateStyles(styles.documentElement) : [],
    lists: { xml: numbering ? written(numbering) : null, highestAbstract: highest('abstractNum', 'abstractNumId', -1), highest: highest('num', 'numId', 0) },
    theme: partText(parts, 'word/theme/theme1.xml'),
    page: pageOf(section),
    edges: children(section).flatMap((el): Edge[] => {
      const kind = isWordElement(el, 'headerReference') ? 'header' : isWordElement(el, 'footerReference') ? 'footer' : null
      const path = rels.find((r) => r.id === relationshipAttributes(el)[0]?.value)?.target
      const xml = path === undefined ? null : partText(parts, path)
      return kind && path !== undefined && xml !== null ? [{ kind, type: (attribute(el, 'type') || 'default') as EdgeType, xml, relationships: relationships(parts, path) }] : []
    }),
    firstPage: children(section).some((el) => isWordElement(el, 'titlePg')),
    evenAndOdd: /<w:evenAndOddHeaders/.test(partText(parts, 'word/settings.xml') ?? ''),
    media,
  }
}

/** A stored template with this file's words in its header and footer. */
export async function filledTemplate(head: DocFileHead, stored: Uint8Array): Promise<WordTemplate> {
  const values = { title: head.title, project: head.project, version: head.version, state: head.state, date: head.date, label: head.label ?? '' }
  const file = await patchDocument({
    outputType: 'uint8array',
    data: stored,
    patches: Object.fromEntries(Object.entries(values).map(([name, text]) => [name, { type: PatchType.PARAGRAPH, children: [new TextRun(text)] }])),
    keepOriginalStyles: true,
    trimPlaceholders: true,
  })
  return readTemplate(file)
}
