/**
 * Writes a compiled canvas (see canvas-spec.ts) as a PowerPoint .pptx file.
 *
 * Text boxes, shapes, lines/arrows and tables become native, editable PowerPoint objects. Charts
 * and images arrive as PNG bytes rasterized by the caller (the browser renders them from the same
 * SVG the chat shows) and become pictures. Speaker notes become notes pages.
 *
 * Every frame becomes one slide. Frames of another size than the first (designs) are scaled to fit
 * and centered.
 *
 * Pure: builds the OOXML parts as strings and zips them with fflate. Browser-safe.
 */

import { zipSync, strToU8 } from 'fflate'
import { primaryFontName, type CanvasElement, type CanvasFrame, type CompiledCanvas, type TextElement } from './canvas-spec'

/** PNG bytes for chart and image elements, keyed by element id. */
export type RasterMap = ReadonlyMap<string, Uint8Array>

const EMU_PER_PX = 9525
const MIN_SLIDE_EMU = 914400
const MAX_SLIDE_EMU = 51206400

const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // XML 1.0 forbids most control characters, even escaped.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
}

function emu(px: number): number {
  return Math.round(px * EMU_PER_PX)
}

/** `#RRGGBB[AA]` → `<a:srgbClr>` with an alpha child when not opaque. */
function srgb(color: string, opacity = 1): string {
  const hex = color.replace('#', '').toUpperCase()
  const rgb = hex.slice(0, 6)
  const alpha = (hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1) * opacity
  return alpha < 0.999
    ? `<a:srgbClr val="${rgb}"><a:alpha val="${Math.round(alpha * 100000)}"/></a:srgbClr>`
    : `<a:srgbClr val="${rgb}"/>`
}

function isTransparent(color: string | undefined): boolean {
  return !color || (color.length === 9 && color.endsWith('00'))
}

function solidFill(color: string | undefined, opacity = 1): string {
  return isTransparent(color) ? '<a:noFill/>' : `<a:solidFill>${srgb(color!, opacity)}</a:solidFill>`
}

/** Points in hundredths, as PowerPoint wants (`sz`). The canvas uses px at 96 dpi: 1px = 0.75pt. */
function fontSz(px: number): number {
  return Math.max(100, Math.min(400000, Math.round(px * 0.75 * 100)))
}

// ── Geometry transform (frames scaled into the slide) ──────────────────────

interface Fit {
  scale: number
  dx: number
  dy: number
}

function fitFrame(frame: CanvasFrame, slideW: number, slideH: number): Fit {
  const scale = Math.min(slideW / frame.width, slideH / frame.height)
  return { scale, dx: (slideW - frame.width * scale) / 2, dy: (slideH - frame.height * scale) / 2 }
}

function xfrm(el: { x: number; y: number; w: number; h: number; rotate?: number }, fit: Fit, tag = 'a:xfrm', flips = ''): string {
  const x = el.x * fit.scale + fit.dx
  const y = el.y * fit.scale + fit.dy
  const rot = el.rotate ? ` rot="${Math.round(((el.rotate % 360) + 360) % 360 * 60000)}"` : ''
  return `<${tag}${rot}${flips}><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(Math.max(0, el.w * fit.scale))}" cy="${emu(Math.max(0, el.h * fit.scale))}"/></${tag}>`
}

// ── Shapes ───────────────────────────────────────────────────────────────────

interface ShapeCtx {
  fit: Fit
  font: string
  nextId: () => number
  /** Relationship id for an element's raster image */
  imageRel: (elementId: string) => string | undefined
}

/**
 * `typeface` plus the font's class for a stack ("\"Fraunces\", Georgia, serif"): PowerPoint draws
 * the named face where it is installed and otherwise substitutes one of the same class (serif, sans
 * or monospace) by `pitchFamily`, so a kit face falls back to a like face, not to Calibri.
 */
export function pptxTypeface(stack: string): string {
  const generic = stack.toLowerCase()
  const pitch = /\bmonospace\b/.test(generic) ? 49 : /(^|[\s,])serif\b/.test(generic) ? 18 : /\bsans-serif\b/.test(generic) ? 34 : undefined
  return `typeface="${esc(primaryFontName(stack))}"${pitch !== undefined ? ` pitchFamily="${pitch}" charset="0"` : ''}`
}

function runProps(props: { size: number; color: string; bold?: boolean; italic?: boolean; font: string; opacity?: number; caps?: boolean; tracking?: number }): string {
  // Letter-spacing in hundredths of a point: em × the size in points × 100
  const spc = props.tracking ? ` spc="${Math.round(props.tracking * props.size * 0.75 * 100)}"` : ''
  return `<a:rPr lang="en-US" sz="${fontSz(props.size)}"${props.bold ? ' b="1"' : ''}${props.italic ? ' i="1"' : ''}${props.caps ? ' cap="all"' : ''}${spc} dirty="0">${solidFill(props.color, props.opacity)}<a:latin ${pptxTypeface(props.font)}/><a:cs ${pptxTypeface(props.font)}/></a:rPr>`
}

/** PowerPoint draws bold or not: a weight of 600 and more is bold. */
function isBold(el: TextElement): boolean {
  return el.weight !== undefined ? el.weight >= 600 : el.bold
}

const ALGN = { left: 'l', center: 'ctr', right: 'r' } as const
const ANCHOR = { top: 't', middle: 'ctr', bottom: 'b' } as const

function textBody(el: TextElement, ctx: ShapeCtx, autofit = true): string {
  const s = ctx.fit.scale
  const inset = emu(el.padding * s)
  const size = el.fontSize * s
  const spacing = `<a:lnSpc><a:spcPct val="${Math.round(el.lineHeight * 100000 * 0.83)}"/></a:lnSpc>`
  const paragraphs = el.paragraphs.map(p => {
    let pPr: string
    if (el.bullets) {
      const indent = emu(size * 1.1)
      const marL = indent * p.level
      const after = `<a:spcAft><a:spcPts val="${Math.round(size * 0.45 * 0.75 * 100)}"/></a:spcAft>`
      const buClr = el.bulletColor ? `<a:buClr>${srgb(el.bulletColor)}</a:buClr>` : ''
      pPr = `<a:pPr marL="${marL}" indent="${-indent}" algn="l">${spacing}${after}${buClr}<a:buFont typeface="Arial"/><a:buChar char="${p.level > 1 ? '–' : '•'}"/></a:pPr>`
    } else {
      pPr = `<a:pPr algn="${ALGN[el.align]}">${spacing}<a:buNone/></a:pPr>`
    }
    const rPr = runProps({ size, color: el.color, bold: isBold(el), italic: el.italic, font: el.fontFamily ?? ctx.font, opacity: el.opacity, caps: el.caps, tracking: el.tracking })
    const run = p.text ? `<a:r>${rPr}<a:t>${esc(p.text)}</a:t></a:r>` : ''
    return `<a:p>${pPr}${run}<a:endParaRPr lang="en-US" sz="${fontSz(size)}" dirty="0"/></a:p>`
  })
  return `<p:txBody><a:bodyPr wrap="square" lIns="${inset}" tIns="${inset}" rIns="${inset}" bIns="${inset}" anchor="${ANCHOR[el.valign]}" rtlCol="0">${autofit && el.bullets ? '<a:normAutofit/>' : '<a:noAutofit/>'}</a:bodyPr><a:lstStyle/>${paragraphs.join('')}</p:txBody>`
}

function geometry(prst: string, adj?: number): string {
  return `<a:prstGeom prst="${prst}"><a:avLst>${adj !== undefined ? `<a:gd name="adj" fmla="val ${Math.round(adj)}"/>` : ''}</a:avLst></a:prstGeom>`
}

function roundAdj(radius: number, w: number, h: number): number {
  // roundRect's adj is the corner radius as a share (of 100000 = 50%) of the shorter side.
  const short = Math.max(1, Math.min(w, h))
  return Math.min(50000, (radius / short) * 100000)
}

function spXml(el: CanvasElement, ctx: ShapeCtx): string {
  const id = ctx.nextId()
  const { fit } = ctx
  const name = `${el.type} ${id}`
  switch (el.type) {
    case 'text': {
      const geom = el.radius > 0 ? geometry('roundRect', roundAdj(el.radius, el.w, el.h)) : geometry('rect')
      return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(el, fit)}${geom}${solidFill(el.fill, el.opacity)}<a:ln><a:noFill/></a:ln></p:spPr>${textBody(el, ctx)}</p:sp>`
    }
    case 'shape': {
      if (el.shape === 'line' || el.shape === 'arrow') {
        const flips = `${el.w < 0 ? ' flipH="1"' : ''}${el.h < 0 ? ' flipV="1"' : ''}`
        const box = { x: Math.min(el.x, el.x + el.w), y: Math.min(el.y, el.y + el.h), w: Math.abs(el.w), h: Math.abs(el.h), rotate: el.rotate }
        const tail = el.shape === 'arrow' ? '<a:tailEnd type="triangle" w="med" len="med"/>' : ''
        return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(box, fit, 'a:xfrm', flips)}${geometry('line')}<a:ln w="${emu(el.strokeWidth * fit.scale)}" cap="rnd">${solidFill(el.stroke ?? '#000000', el.opacity)}<a:round/>${tail}</a:ln></p:spPr></p:cxnSp>`
      }
      const geom = el.shape === 'ellipse'
        ? geometry('ellipse')
        : el.radius > 0 ? geometry('roundRect', roundAdj(el.radius, el.w, el.h)) : geometry('rect')
      const line = el.stroke && el.strokeWidth > 0
        ? `<a:ln w="${emu(el.strokeWidth * fit.scale)}">${solidFill(el.stroke, el.opacity)}</a:ln>`
        : '<a:ln><a:noFill/></a:ln>'
      const fill = el.gradient
        ? `<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0">${srgb(el.gradient.from, el.opacity)}</a:gs><a:gs pos="100000">${srgb(el.gradient.to, el.opacity)}</a:gs></a:gsLst><a:lin ang="${Math.round((((el.gradient.angle % 360) + 360) % 360) * 60000)}" scaled="0"/></a:gradFill>`
        : solidFill(el.fill, el.opacity)
      const shadow = el.shadow
        ? `<a:effectLst><a:outerShdw blurRad="${emu((el.shadow === 'lifted' ? 28 : 16) * fit.scale)}" dist="${emu((el.shadow === 'lifted' ? 10 : 4) * fit.scale)}" dir="5400000" algn="t" rotWithShape="0"><a:srgbClr val="0F1724"><a:alpha val="${el.shadow === 'lifted' ? 14000 : 9000}"/></a:srgbClr></a:outerShdw></a:effectLst>`
        : ''
      const label: TextElement | undefined = el.text
        ? { id: el.id, type: 'text', x: el.x, y: el.y, w: el.w, h: el.h, rotate: 0, opacity: el.opacity, paragraphs: el.text.split('\n').map(text => ({ text, level: 0 })), bullets: false, fontSize: el.fontSize, color: el.textColor, bold: el.bold, italic: false, align: 'center', valign: 'middle', lineHeight: 1.2, radius: 0, padding: Math.min(16, el.w / 8), ...(el.fontFamily && { fontFamily: el.fontFamily }) }
        : undefined
      const body = label ? textBody(label, ctx, false) : '<p:txBody><a:bodyPr rtlCol="0" anchor="ctr"/><a:lstStyle/><a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p></p:txBody>'
      return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(el, fit)}${geom}${fill}${line}${shadow}</p:spPr>${body}</p:sp>`
    }
    case 'image':
    case 'chart': {
      const rel = ctx.imageRel(el.id)
      if (!rel) return ''
      const descr = el.type === 'image' ? el.alt ?? '' : el.title ?? 'Chart'
      const alpha = el.opacity < 1 ? `<a:alphaModFix amt="${Math.round(el.opacity * 100000)}"/>` : ''
      return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${esc(name)}" descr="${esc(descr)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rel}">${alpha}</a:blip><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(el, fit)}${geometry('rect')}</p:spPr></p:pic>`
    }
    case 'table': {
      const s = fit.scale
      const cols = Math.max(el.columns.length, el.rows[0]?.length ?? 1, 1)
      const allRows = el.columns.length > 0 ? [el.columns, ...el.rows] : el.rows
      const rowH = (el.h * s) / Math.max(1, allRows.length)
      const colW = emu((el.w * s) / cols)
      const border = (side: string) => `<a:${side} w="${emu(1)}">${solidFill(el.borderColor)}</a:${side}>`
      const none = (side: string) => `<a:${side} w="0"><a:noFill/></a:${side}>`
      const borders = el.lines === 'rows'
        ? `${none('lnL')}${none('lnR')}${none('lnT')}${border('lnB')}`
        : `${border('lnL')}${border('lnR')}${border('lnT')}${border('lnB')}`
      const pad = emu(el.fontSize * 0.45 * s)
      const rows = allRows.map((row, ri) => {
        const header = el.columns.length > 0 && ri === 0
        const bodyIndex = el.columns.length > 0 ? ri - 1 : ri
        const cellFill = header ? solidFill(el.headerFill) : el.stripe && bodyIndex % 2 === 1 ? solidFill(el.stripe) : '<a:noFill/>'
        const cells = row.map(text =>
          `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r>${runProps({ size: el.fontSize * s, color: header ? el.headerColor : el.color, bold: header, font: ctx.font })}<a:t>${esc(text)}</a:t></a:r></a:p></a:txBody><a:tcPr marL="${pad}" marR="${pad}" marT="${pad}" marB="${pad}"${el.lines === 'rows' ? ' anchor="ctr"' : ''}>${borders}${cellFill}</a:tcPr></a:tc>`,
        )
        return `<a:tr h="${emu(rowH)}">${cells.join('')}</a:tr>`
      })
      const grid = Array.from({ length: cols }, () => `<a:gridCol w="${colW}"/>`).join('')
      return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${xfrm({ ...el, rotate: 0 }, fit, 'p:xfrm')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="${el.columns.length > 0 ? 1 : 0}" bandRow="0"/><a:tblGrid>${grid}</a:tblGrid>${rows.join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
    }
  }
}

// ── Package parts ───────────────────────────────────────────────────────────

const EMPTY_TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
const CLR_MAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"'

function rels(entries: Array<{ id: string; type: string; target: string }>): string {
  return `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries.map(e => `<Relationship Id="${e.id}" Type="${REL}/${e.type}" Target="${e.target}"/>`).join('')}</Relationships>`
}

function themeXml(canvas: CompiledCanvas, name: string): string {
  const t = canvas.theme
  const hex = (c: string) => c.replace('#', '').slice(0, 6)
  const accents = [t.accent, ...t.palette.filter(c => c !== t.accent)].slice(0, 6)
  while (accents.length < 6) accents.push(t.accent)
  const font = pptxTypeface(t.fontFamily)
  const major = pptxTypeface(t.displayFont ?? t.fontFamily)
  const solid = (v: string) => `<a:solidFill><a:schemeClr val="${v}"/></a:solidFill>`
  return `${XML_HEAD}<a:theme xmlns:a="${NS_A}" name="${esc(name)}"><a:themeElements><a:clrScheme name="Canvas"><a:dk1><a:srgbClr val="${hex(t.foreground)}"/></a:dk1><a:lt1><a:srgbClr val="${hex(t.background)}"/></a:lt1><a:dk2><a:srgbClr val="${hex(t.muted)}"/></a:dk2><a:lt2><a:srgbClr val="${hex(t.surface)}"/></a:lt2>${accents.map((c, i) => `<a:accent${i + 1}><a:srgbClr val="${hex(c)}"/></a:accent${i + 1}>`).join('')}<a:hlink><a:srgbClr val="${hex(t.accent)}"/></a:hlink><a:folHlink><a:srgbClr val="${hex(t.muted)}"/></a:folHlink></a:clrScheme><a:fontScheme name="Canvas"><a:majorFont><a:latin ${major}/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin ${font}/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Canvas"><a:fillStyleLst>${solid('phClr')}${solid('phClr')}${solid('phClr')}</a:fillStyleLst><a:lnStyleLst><a:ln w="6350">${solid('phClr')}</a:ln><a:ln w="12700">${solid('phClr')}</a:ln><a:ln w="19050">${solid('phClr')}</a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${solid('phClr')}${solid('phClr')}${solid('phClr')}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`
}

function slideMasterXml(): string {
  return `${XML_HEAD}<p:sldMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMap ${CLR_MAP}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`
}

function slideLayoutXml(): string {
  return `${XML_HEAD}<p:sldLayout xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
}

function notesMasterXml(): string {
  const body = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes Placeholder"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`
  return `${XML_HEAD}<p:notesMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${EMPTY_TREE}${body}</p:spTree></p:cSld><p:clrMap ${CLR_MAP}/></p:notesMaster>`
}

function notesSlideXml(notes: string): string {
  const paragraphs = notes.split('\n').map(line => `<a:p>${line ? `<a:r><a:rPr lang="en-US" dirty="0"/><a:t>${esc(line)}</a:t></a:r>` : ''}<a:endParaRPr lang="en-US" dirty="0"/></a:p>`).join('')
  return `${XML_HEAD}<p:notes xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:spTree>${EMPTY_TREE}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`
}

export interface PptxOptions {
  /** PNG bytes for chart and image elements, keyed by element id */
  rasters?: RasterMap
  /** Author recorded in the document properties */
  author?: string
  /** Fixed timestamp for reproducible output (tests) */
  now?: Date
}

/** Builds the .pptx file for the canvas. */
export function buildPptx(canvas: CompiledCanvas, options: PptxOptions = {}): Uint8Array {
  const first = canvas.frames[0]
  if (!first) throw new Error('Nothing to export: the canvas has no frames')
  const clampPx = (v: number) => Math.min(MAX_SLIDE_EMU, Math.max(MIN_SLIDE_EMU, emu(v))) / EMU_PER_PX
  const slideW = clampPx(first.width)
  const slideH = clampPx(first.height)
  const font = canvas.theme.fontFamily
  const files: Record<string, Uint8Array> = {}
  const put = (path: string, xml: string) => { files[path] = strToU8(xml) }
  const contentOverrides: string[] = []
  const override = (part: string, type: string) => contentOverrides.push(`<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}"/>`)

  let mediaCount = 0
  canvas.frames.forEach((frame, index) => {
    const n = index + 1
    const fit = fitFrame(frame, slideW, slideH)
    const slideRels: Array<{ id: string; type: string; target: string }> = [
      { id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' },
    ]
    if (frame.notes) slideRels.push({ id: 'rId2', type: 'notesSlide', target: `../notesSlides/notesSlide${n}.xml` })
    const imageRels = new Map<string, string>()
    let shapeId = 1
    const ctx: ShapeCtx = {
      fit,
      font,
      nextId: () => ++shapeId,
      imageRel: elementId => {
        const existing = imageRels.get(elementId)
        if (existing) return existing
        const png = options.rasters?.get(elementId)
        if (!png) return undefined
        const relId = `rId${slideRels.length + 1}`
        const media = `image${++mediaCount}.png`
        files[`ppt/media/${media}`] = png
        slideRels.push({ id: relId, type: 'image', target: `../media/${media}` })
        imageRels.set(elementId, relId)
        return relId
      },
    }
    const shapes = frame.elements.map(el => spXml(el, ctx)).join('')
    const bg = `<p:bg><p:bgPr>${solidFill(frame.background)}<a:effectLst/></p:bgPr></p:bg>`
    put(`ppt/slides/slide${n}.xml`, `${XML_HEAD}<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld name="${esc(frame.name)}">${bg}<p:spTree>${EMPTY_TREE}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`)
    put(`ppt/slides/_rels/slide${n}.xml.rels`, rels(slideRels))
    override(`/ppt/slides/slide${n}.xml`, 'presentationml.slide+xml')
    if (frame.notes) {
      put(`ppt/notesSlides/notesSlide${n}.xml`, notesSlideXml(frame.notes))
      put(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, rels([
        { id: 'rId1', type: 'notesMaster', target: '../notesMasters/notesMaster1.xml' },
        { id: 'rId2', type: 'slide', target: `../slides/slide${n}.xml` },
      ]))
      override(`/ppt/notesSlides/notesSlide${n}.xml`, 'presentationml.notesSlide+xml')
    }
  })

  const slideCount = canvas.frames.length
  const presRels = [
    { id: 'rId1', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml' },
    { id: 'rId2', type: 'notesMaster', target: 'notesMasters/notesMaster1.xml' },
    { id: 'rId3', type: 'theme', target: 'theme/theme1.xml' },
    { id: 'rId4', type: 'presProps', target: 'presProps.xml' },
    { id: 'rId5', type: 'viewProps', target: 'viewProps.xml' },
    { id: 'rId6', type: 'tableStyles', target: 'tableStyles.xml' },
    ...canvas.frames.map((_, i) => ({ id: `rId${10 + i}`, type: 'slide', target: `slides/slide${i + 1}.xml` })),
  ]
  const sldIds = canvas.frames.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${10 + i}"/>`).join('')
  put('ppt/presentation.xml', `${XML_HEAD}<p:presentation xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst><p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="${emu(slideW)}" cy="${emu(slideH)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`)
  put('ppt/_rels/presentation.xml.rels', rels(presRels))
  put('ppt/slideMasters/slideMaster1.xml', slideMasterXml())
  put('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([
    { id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' },
    { id: 'rId2', type: 'theme', target: '../theme/theme1.xml' },
  ]))
  put('ppt/slideLayouts/slideLayout1.xml', slideLayoutXml())
  put('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([{ id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }]))
  put('ppt/notesMasters/notesMaster1.xml', notesMasterXml())
  put('ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([{ id: 'rId1', type: 'theme', target: '../theme/theme2.xml' }]))
  put('ppt/theme/theme1.xml', themeXml(canvas, 'Canvas'))
  put('ppt/theme/theme2.xml', themeXml(canvas, 'Canvas Notes'))
  put('ppt/presProps.xml', `${XML_HEAD}<p:presentationPr xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"/>`)
  put('ppt/viewProps.xml', `${XML_HEAD}<p:viewPr xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`)
  put('ppt/tableStyles.xml', `${XML_HEAD}<a:tblStyleLst xmlns:a="${NS_A}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`)

  const now = (options.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z')
  put('docProps/core.xml', `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(canvas.title)}</dc:title><dc:creator>${esc(options.author ?? 'Nexgile Code')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`)
  put('docProps/app.xml', `${XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Nexgile Code</Application><Slides>${slideCount}</Slides><Notes>${canvas.frames.filter(f => f.notes).length}</Notes><PresentationFormat>Custom</PresentationFormat></Properties>`)

  put('_rels/.rels', rels([
    { id: 'rId1', type: 'officeDocument', target: 'ppt/presentation.xml' },
  ]).replace('</Relationships>', '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>'))

  override('/ppt/presentation.xml', 'presentationml.presentation.main+xml')
  override('/ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster+xml')
  override('/ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout+xml')
  override('/ppt/notesMasters/notesMaster1.xml', 'presentationml.notesMaster+xml')
  override('/ppt/theme/theme1.xml', 'theme+xml')
  override('/ppt/theme/theme2.xml', 'theme+xml')
  override('/ppt/presProps.xml', 'presentationml.presProps+xml')
  override('/ppt/viewProps.xml', 'presentationml.viewProps+xml')
  override('/ppt/tableStyles.xml', 'presentationml.tableStyles+xml')
  override('/docProps/app.xml', 'extended-properties+xml')
  contentOverrides.push('<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>')
  put('[Content_Types].xml', `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${contentOverrides.join('')}</Types>`)

  // [Content_Types].xml first, as Office writes it (some readers sniff the first entry).
  const ordered: Record<string, Uint8Array> = { '[Content_Types].xml': files['[Content_Types].xml']! }
  for (const [path, data] of Object.entries(files)) if (path !== '[Content_Types].xml') ordered[path] = data
  return zipSync(ordered, { level: 6 })
}

/** Element ids that need PNG rasters for the .pptx (charts and images). */
export function rasterTargets(canvas: CompiledCanvas): CanvasElement[] {
  return canvas.frames.flatMap(f => f.elements.filter(el => el.type === 'chart' || el.type === 'image'))
}
