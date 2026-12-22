/** Word files as an organisation uploads them, built part by part so that a test says exactly what is in one. */
import { strToU8, zipSync, type Zippable } from 'fflate'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const NAMESPACES = `xmlns:w="${W}" xmlns:r="${R}"`
const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${body}`
const word = (type: string) => `application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml`

/** A picture of one red pixel. */
export const PIXEL = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))

export interface TemplateParts {
  /** The styles as `[id, name, what follows the name]`; null for a file without styles. */
  styles?: readonly (readonly [string, string, string?])[] | null
  /** The paragraphs of the header and footer, with their relationships as `[id, type, target, external]`. */
  header?: string
  footer?: string
  relationships?: readonly (readonly [string, string, string, boolean?])[]
  /** The text of the template itself, which no made file takes over. */
  body?: string
  section?: string
  numbering?: string
  /** The content type of the document. */
  type?: string
  /** Further parts. */
  parts?: Zippable
}

/** A paragraph of a header or footer. */
export const line = (text: string, style = 'Kopfzeile') => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`

export const picture = (id: string, attribute = 'r:embed') =>
  `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="360000" cy="360000"/><wp:docPr id="1" name="Logo"/>` +
  `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="Logo"/><pic:cNvPicPr/></pic:nvPicPr>` +
  `<pic:blipFill><a:blip ${attribute}="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="360000" cy="360000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`

/** As Word in German saves it: names in English, ids in German. */
export const GERMAN_STYLES = [
  ['Standard', 'Normal', '<w:qFormat/><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/></w:rPr>'],
  ['berschrift1', 'heading 1', '<w:basedOn w:val="Standard"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:color w:val="AA0000"/></w:rPr>'],
  ['berschrift2', 'heading 2', '<w:basedOn w:val="Standard"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr>'],
  ['Titel', 'Title', '<w:basedOn w:val="Standard"/>'],
  ['Kopfzeile', 'header', '<w:basedOn w:val="Standard"/>'],
  ['Fuzeile', 'footer', '<w:basedOn w:val="Standard"/>'],
] as const

export function templateFile(t: TemplateParts = {}): Uint8Array {
  const styles = t.styles === undefined ? GERMAN_STYLES : t.styles
  const parts: Record<string, Uint8Array> = {}
  const types: string[] = []
  const rels: string[] = []
  const add = (name: string, type: string, text: string) => {
    parts[`word/${name}.xml`] = strToU8(xml(text))
    types.push(`<Override PartName="/word/${name}.xml" ContentType="${word(type)}"/>`)
    rels.push(`<Relationship Id="rId${rels.length + 1}" Type="${R}/${type}" Target="${name}.xml"/>`)
    return `rId${rels.length}`
  }
  if (styles) add('styles', 'styles', `<w:styles ${NAMESPACES}>${styles.map(([id, name, rest = '']) => `<w:style w:type="paragraph"${name === 'Normal' ? ' w:default="1"' : ''} w:styleId="${id}"><w:name w:val="${name}"/>${rest}</w:style>`).join('')}</w:styles>`)
  if (t.numbering) add('numbering', 'numbering', `<w:numbering ${NAMESPACES}>${t.numbering}</w:numbering>`)
  const references = (['header', 'footer'] as const).flatMap((kind) => {
    const inside = t[kind]
    if (inside === undefined) return []
    const id = add(`${kind}1`, kind, `<w:${kind === 'header' ? 'hdr' : 'ftr'} ${NAMESPACES}>${inside}</w:${kind === 'header' ? 'hdr' : 'ftr'}>`)
    if (t.relationships) {
      const rows = t.relationships.map(([rid, type, target, external]) => `<Relationship Id="${rid}" Type="${R}/${type}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`)
      parts[`word/_rels/${kind}1.xml.rels`] = strToU8(xml(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rows.join('')}</Relationships>`))
    }
    return [`<w:${kind}Reference w:type="default" r:id="${id}"/>`]
  })
  return zipSync({
    '[Content_Types].xml': strToU8(
      xml(
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>` +
          `<Override PartName="/word/document.xml" ContentType="${t.type ?? word('template.main')}"/>${types.join('')}</Types>`,
      ),
    ),
    '_rels/.rels': strToU8(xml(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`)),
    'word/document.xml': strToU8(
      xml(
        `<w:document ${NAMESPACES}><w:body>${t.body ?? line('Write here', 'Standard')}<w:sectPr>${references.join('')}${t.section ?? '<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>'}</w:sectPr></w:body></w:document>`,
      ),
    ),
    'word/_rels/document.xml.rels': strToU8(xml(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`)),
    ...parts,
    ...t.parts,
  })
}
