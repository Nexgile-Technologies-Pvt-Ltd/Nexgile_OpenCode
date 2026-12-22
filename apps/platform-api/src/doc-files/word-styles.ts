/**
 * The styles of a Word file made here (SGN-3). `BUILT_IN` holds each style the file uses, by the name Word knows it by.
 * With an organisation's template, a style the template has is used as it is there, and only the missing ones are added:
 * a template without some styles works. Word keeps its own styles' names in English in every file (`heading 1`) while
 * their ids are in the language of the Word that made the file (`berschrift1`), so styles are found by name.
 *
 * The styles whose names begin with "Nexgile" are this file's own. A template that has a style of such a name decides
 * how that part looks (docs/specs/word-and-pdf.md lists them).
 */
import { xmlText } from './xml-text.ts'

export type StyleKey =
  | 'normal'
  | 'title'
  | 'subtitle'
  | 'contentsHeading'
  | `heading${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`
  | `contents${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`
  | 'header'
  | 'footer'
  | 'list'
  | 'quote'
  | 'link'
  | 'commentText'
  | 'commentMark'
  | 'code'
  | 'codeText'
  | 'task'
  | 'note'
  | 'table'
  | 'tableText'

interface BuiltIn {
  /** `w:name`, compared without case. */
  name: string
  /** The id it gets when the file has none of its name. */
  id: string
  type: 'paragraph' | 'character' | 'table'
  /** What follows `w:name`: `based` is the id of the style it is based on. */
  body: (ids: Record<StyleKey, string>) => string
}

const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const
const INK = '1F2937'
const MUTED = '4B5563'
const LINE = 'D1D5DB'
const SHADE = 'F3F4F6'

const based = (id: string, next?: string) => `<w:basedOn w:val="${id}"/>${next ? `<w:next w:val="${next}"/>` : ''}`
const size = (halfPoints: number) => `<w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/>`
const bold = '<w:b/><w:bCs/>'
const italic = '<w:i/><w:iCs/>'
const colour = (hex: string) => `<w:color w:val="${hex}"/>`
const border = (side: string, hex = LINE) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${hex}"/>`

const HEADING_SIZES = [32, 28, 24, 22, 22, 22, 20, 20, 20] as const

const heading = (level: (typeof LEVELS)[number]): BuiltIn => ({
  name: `heading ${level}`,
  id: `Heading${level}`,
  type: 'paragraph',
  body: (ids) =>
    `${based(ids.normal, ids.normal)}<w:uiPriority w:val="9"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${level === 1 ? 360 : 240}" w:after="${level < 3 ? 120 : 80}"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
    `<w:rPr>${bold}${level > 4 ? italic : ''}${colour(INK)}${size(HEADING_SIZES[level - 1]!)}</w:rPr>`,
})

const contents = (level: (typeof LEVELS)[number]): BuiltIn => ({
  name: `toc ${level}`,
  id: `TOC${level}`,
  type: 'paragraph',
  body: (ids) => `${based(ids.normal, ids.normal)}<w:uiPriority w:val="39"/><w:unhideWhenUsed/><w:pPr><w:spacing w:after="60"/><w:ind w:left="${(level - 1) * 220}"/></w:pPr>`,
})

const BUILT_IN: Record<StyleKey, BuiltIn> = {
  normal: { name: 'Normal', id: 'Normal', type: 'paragraph', body: () => '<w:qFormat/><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr>' },
  title: {
    name: 'Title',
    id: 'Title',
    type: 'paragraph',
    body: (ids) => `${based(ids.normal, ids.normal)}<w:uiPriority w:val="10"/><w:qFormat/><w:pPr><w:spacing w:before="240" w:after="80"/></w:pPr><w:rPr>${bold}${colour(INK)}${size(48)}</w:rPr>`,
  },
  subtitle: {
    name: 'Subtitle',
    id: 'Subtitle',
    type: 'paragraph',
    body: (ids) => `${based(ids.normal, ids.normal)}<w:uiPriority w:val="11"/><w:qFormat/><w:pPr><w:spacing w:after="60"/></w:pPr><w:rPr>${colour(MUTED)}${size(24)}</w:rPr>`,
  },
  contentsHeading: {
    name: 'TOC Heading',
    id: 'TOCHeading',
    type: 'paragraph',
    // no outline level: the contents do not list themselves
    body: (ids) => `${based(ids.normal, ids.normal)}<w:uiPriority w:val="39"/><w:unhideWhenUsed/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="480" w:after="120"/></w:pPr><w:rPr>${bold}${colour(INK)}${size(32)}</w:rPr>`,
  },
  ...(Object.fromEntries(LEVELS.map((n) => [`heading${n}`, heading(n)])) as Record<`heading${(typeof LEVELS)[number]}`, BuiltIn>),
  ...(Object.fromEntries(LEVELS.map((n) => [`contents${n}`, contents(n)])) as Record<`contents${(typeof LEVELS)[number]}`, BuiltIn>),
  header: { name: 'header', id: 'Header', type: 'paragraph', body: (ids) => `${based(ids.normal)}<w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr>${colour(MUTED)}${size(18)}</w:rPr>` },
  footer: { name: 'footer', id: 'Footer', type: 'paragraph', body: (ids) => `${based(ids.normal)}<w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr>${colour(MUTED)}${size(18)}</w:rPr>` },
  list: { name: 'List Paragraph', id: 'ListParagraph', type: 'paragraph', body: (ids) => `${based(ids.normal)}<w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/></w:pPr>` },
  quote: {
    name: 'Quote',
    id: 'Quote',
    type: 'paragraph',
    body: (ids) => `${based(ids.normal)}<w:uiPriority w:val="29"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="${LINE}"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr>${colour(MUTED)}</w:rPr>`,
  },
  link: { name: 'Hyperlink', id: 'Hyperlink', type: 'character', body: () => '<w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="1D4ED8"/><w:u w:val="single"/></w:rPr>' },
  commentText: { name: 'annotation text', id: 'CommentText', type: 'paragraph', body: (ids) => `${based(ids.normal)}<w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr>${size(20)}</w:rPr>` },
  commentMark: { name: 'annotation reference', id: 'CommentReference', type: 'character', body: () => `<w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:rPr>${size(16)}</w:rPr>` },
  code: {
    name: 'Nexgile Code',
    id: 'NexgileCode',
    type: 'paragraph',
    body: (ids) =>
      `${based(ids.normal)}<w:qFormat/><w:pPr><w:pBdr>${border('top')}${border('left')}${border('bottom')}${border('right')}</w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="${SHADE}"/><w:spacing w:before="60" w:after="160" w:line="240" w:lineRule="auto"/></w:pPr>` +
      `<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Courier New"/>${size(18)}</w:rPr>`,
  },
  codeText: {
    name: 'Nexgile Code Text',
    id: 'NexgileCodeText',
    type: 'character',
    body: () => `<w:qFormat/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Courier New"/>${size(20)}<w:shd w:val="clear" w:color="auto" w:fill="${SHADE}"/></w:rPr>`,
  },
  task: { name: 'Nexgile Task', id: 'NexgileTask', type: 'paragraph', body: (ids) => `${based(ids.normal)}<w:qFormat/><w:pPr><w:spacing w:after="60"/><w:ind w:left="400" w:hanging="400"/></w:pPr>` },
  note: { name: 'Nexgile Note', id: 'NexgileNote', type: 'paragraph', body: (ids) => `${based(ids.normal)}<w:qFormat/><w:rPr>${italic}${colour(MUTED)}</w:rPr>` },
  table: {
    name: 'Nexgile Table',
    id: 'NexgileTable',
    type: 'table',
    body: () =>
      `<w:uiPriority w:val="59"/><w:tblPr><w:tblBorders>${border('top')}${border('left')}${border('bottom')}${border('right')}${border('insideH')}${border('insideV')}</w:tblBorders>` +
      '<w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>' +
      `<w:tblStylePr w:type="firstRow"><w:rPr>${bold}</w:rPr><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="${SHADE}"/></w:tcPr></w:tblStylePr>`,
  },
  tableText: { name: 'Nexgile Table Text', id: 'NexgileTableText', type: 'paragraph', body: (ids) => `${based(ids.normal)}<w:qFormat/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr>${size(20)}</w:rPr>` },
}

const KEYS = Object.keys(BUILT_IN) as StyleKey[]

export const headingStyle = (level: number): StyleKey => `heading${Math.min(9, Math.max(1, level)) as 1}`
export const contentsStyle = (level: number): StyleKey => `contents${Math.min(9, Math.max(1, level)) as 1}`

const WORD_XML = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

/** The defaults of a file without a template: Calibri, Arial for Arabic and Hebrew, Yu Gothic for East Asian text. */
const defaults = (language: string) =>
  '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Yu Gothic" w:cs="Arial"/>' +
  `<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="${xmlText(language)}" w:eastAsia="ja-JP" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>`

const TABLE_NORMAL =
  '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/>' +
  '<w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'

const styleXml = (key: StyleKey, ids: Record<StyleKey, string>) => {
  const s = BUILT_IN[key]
  return `<w:style w:type="${s.type}"${key === 'normal' ? ' w:default="1"' : ''}${s.name.startsWith('Nexgile') ? ' w:customStyle="1"' : ''} w:styleId="${xmlText(ids[key])}"><w:name w:val="${s.name}"/>${s.body(ids)}</w:style>`
}

export interface WordStyles {
  /** `word/styles.xml`. */
  xml: string
  /** The id each style has in this file. */
  ids: Record<StyleKey, string>
  /** The names of the styles a template did not have, which were added. */
  added: string[]
}

/** The styles of a file without a template. */
export function builtInStyles(language: string): WordStyles {
  const ids = Object.fromEntries(KEYS.map((k) => [k, BUILT_IN[k].id])) as Record<StyleKey, string>
  return {
    xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${WORD_XML}">${defaults(language)}${TABLE_NORMAL}${KEYS.map((k) => styleXml(k, ids)).join('')}</w:styles>`,
    ids,
    added: [],
  }
}

/** A style of a template, as `word-template.ts` reads it. */
export interface TemplateStyle {
  id: string
  name: string
  type: string
  isDefault: boolean
}

/**
 * A template's `styles.xml` with the styles it lacks. `xml` was read and written by our own XML writer
 * (`word-template.ts`), so its last tag is the closing one of `w:styles`.
 */
export function stylesOfTemplate(xml: string, styles: readonly TemplateStyle[]): WordStyles {
  const byName = new Map(styles.map((s) => [`${s.type} ${s.name.toLowerCase()}`, s.id]))
  const taken = new Set(styles.map((s) => s.id))
  const added: StyleKey[] = []
  const ids = {} as Record<StyleKey, string>
  for (const key of KEYS) {
    const { name, id, type } = BUILT_IN[key]
    const own = byName.get(`${type} ${name.toLowerCase()}`) ?? (key === 'normal' ? styles.find((s) => s.type === 'paragraph' && s.isDefault)?.id : undefined)
    if (own !== undefined) {
      ids[key] = own
      continue
    }
    let free = id
    for (let n = 2; taken.has(free); n++) free = `${id}${n}`
    taken.add(free)
    ids[key] = free
    added.push(key)
  }
  // (a template without any style is written as one closed tag)
  const open = xml.replace(/\/>\s*$/, '></w:styles>')
  const end = open.lastIndexOf('</')
  if (!/^<\/w:styles\s*>\s*$/.test(open.slice(end))) throw new Error('the template names its styles in another way')
  return { xml: open.slice(0, end) + added.map((k) => styleXml(k, ids)).join('') + open.slice(end), ids, added: added.map((k) => BUILT_IN[k].name) }
}
