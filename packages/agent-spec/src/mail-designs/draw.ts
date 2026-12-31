/**
 * An email in the design of an organization (STP-3). Both ways to make one, the colours alone and an own HTML, go through the same pieces: the button, the lines
 * with values, who asks, the way to say no and the address in words are written here, so no design can change what they say. Every text is put in as text.
 *
 * Mail programs know little of today's HTML: Outlook on Windows draws with Word, some leave out every style that is not beside its text, some turn all colours
 * around on a dark screen. So a table holds the width, colours stand beside the text and as attributes, and the button is a cell with a colour.
 */
import type { MailLanguage } from '../schema/asks.ts'
import { type CleanHtml, cleanMailHtml, escapedText, escapedValue, isElement, type MailNode, sheetText, styleText } from './clean.ts'
import { type Colour, contrastOf, INK, readableOn, readColour, WHITE, wordsOn, writeColour } from './colours.ts'
import { type Declaration, pixelsOf, type Rule } from './css.ts'
import { bytesOfBase64, type DesignPicture, MAIL_DESIGN_LIMITS, type MailDesign, type MailPlace, textsOf } from './design.ts'

export interface DesignedWords {
  language: MailLanguage
  /** The subject. */
  title: string
  /** The greeting and the text, and what stands before the text in a reminder. */
  paragraphs: readonly string[]
  facts: ReadonlyArray<{ label: string; value: string }>
  button: { words: string; link: string } | null
  /** Without words of the package, `words` says that a no is possible on the page. */
  no: { words: string; link: string | null } | null
  /** Who asks, until when, and that a program has sent it: small lines. */
  who: readonly string[]
  /** Our own page. It stands there in words too, for whoever does not trust a button. */
  address: { words: string; link: string } | null
}
/** Where the pictures of the design are: inside the email (`cid:`), or as data in the preview. Null: they are left out, and their words stand there. */
export type PictureAt = (name: string, picture: DesignPicture) => string | null

const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
const NIGHT: Colour = [31, 41, 55]
const NIGHT_PAGE: Colour = [17, 24, 39]
const NIGHT_WORDS: Colour = [243, 244, 246]
const NIGHT_QUIET: Colour = [203, 210, 220]
const QUIET: Colour = [82, 96, 109]
const PAGE: Colour = [243, 244, 246]

const lines = (text: string): string => escapedText(text).replaceAll('\n', '<br>')

interface Drawing {
  words: DesignedWords
  design: MailDesign
  pictureAt: PictureAt
  /** In our own form, small words are grey. In an own HTML everything has the colour that is around it. */
  isOwn: boolean
}

function drawPicture(name: string, picture: DesignPicture | undefined, { pictureAt }: Drawing, more: { alt?: string; width?: string; style?: string } = {}): string {
  if (!picture) return ''
  const at = pictureAt(name, picture)
  const alt = more.alt ?? picture.alt
  if (at === null) return escapedText(alt)
  const width = more.width ?? String(picture.width)
  // a width as an attribute is all that Outlook reads. `max-width` keeps it on a telephone
  return `<img src="${escapedValue(at)}" alt="${escapedValue(alt)}" width="${escapedValue(width)}" border="0" style="${more.style ? `${more.style};` : ''}display:inline-block;vertical-align:middle;border:0;max-width:100%;height:auto">`
}

function drawPlace(place: MailPlace, drawing: Drawing): string {
  const { words, design, isOwn } = drawing
  const { header, footer } = textsOf(design, words.language)
  const quiet = isOwn ? '' : `color:${writeColour(QUIET)};`
  const quietClass = isOwn ? '' : ' class="nx-quiet"'
  switch (place) {
    case 'title': return escapedText(words.title)
    case 'header': return escapedText(header)
    case 'footer': return lines(footer)
    case 'logo': return drawPicture('logo', design.logo, drawing)
    case 'text': return words.paragraphs.map((text) => `<p dir="auto" style="margin:0 0 16px">${lines(text)}</p>`).join('')
    case 'facts':
      return words.facts.length === 0 ? '' : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;font-size:16px;line-height:1.5">${words.facts.map(({ label, value }, index) => `<tr><td${quietClass} dir="auto" valign="top" style="${quiet}padding:8px 16px 8px 0;${index === 0 ? '' : 'border-top:1px solid #c9d0d8;'}overflow-wrap:anywhere">${escapedText(label)}</td><td dir="auto" valign="top" style="padding:8px 0;${index === 0 ? '' : 'border-top:1px solid #c9d0d8;'}font-weight:600;overflow-wrap:anywhere">${lines(value)}</td></tr>`).join('')}</table>`
    case 'button': {
      if (words.button === null) return ''
      const colour = readColour(design.colours.button)!
      const [ground, letters] = [writeColour(colour), writeColour(wordsOn(colour))]
      // the cell has the room around the words, because Outlook gives a link none. Other programs give it to the link, so that all of it can be pressed
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;border-collapse:separate"><tr><td class="nx-button" align="center" bgcolor="${ground}" style="background-color:${ground};border-radius:8px;mso-padding-alt:13px 22px"><a href="${escapedValue(words.button.link)}" target="_blank" dir="auto" style="display:inline-block;padding:13px 22px;font-family:${FONT};font-size:16px;line-height:1.3;font-weight:600;letter-spacing:0;text-transform:none;color:${letters};text-decoration:none">${escapedText(words.button.words)}</a></td></tr></table>`
    }
    case 'no':
      if (words.no === null) return ''
      return `<p dir="auto" style="margin:0 0 20px">${words.no.link === null ? escapedText(words.no.words) : `<a class="nx-link" href="${escapedValue(words.no.link)}" target="_blank" style="color:${isOwn ? 'inherit' : linkColour(design)};text-decoration:underline">${escapedText(words.no.words)}</a>`}</p>`
    case 'who':
      return words.who.map((one) => `<p${quietClass} dir="auto" style="${quiet}margin:0 0 8px;font-size:14px;line-height:1.5">${lines(one)}</p>`).join('')
    case 'address':
      return words.address === null ? '' : `<p${quietClass} style="${quiet}margin:0 0 8px;font-size:14px;line-height:1.5;word-break:break-all;overflow-wrap:anywhere">${escapedText(words.address.words)}<br><a class="nx-link" href="${escapedValue(words.address.link)}" target="_blank" style="color:${isOwn ? 'inherit' : linkColour(design)};text-decoration:underline">${escapedText(words.address.link)}</a></p>`
  }
}
/** The colour of the button, as dark as a link on white has to be. */
const linkColour = ({ colours }: MailDesign): string => writeColour(readableOn(readColour(colours.button)!, WHITE))

function page({ language, title }: DesignedWords, { style, hasDark, body, ground }: { style: string; hasDark: boolean; body: string; ground: string }): string {
  const scheme = hasDark ? 'light dark' : 'light'
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="${scheme}"><meta name="supported-color-schemes" content="${scheme}"><title>${escapedText(title)}</title><style>:root{color-scheme:${scheme}}${style}</style></head><body class="nx-page" style="margin:0;padding:0;background-color:${ground}">${body}</body></html>`
}
/** Outlook on Windows knows no `max-width`, so a table around it says how wide it is. Nobody else reads this. */
const inWidth = (width: number, inside: string): string => `<!--[if mso]><table role="presentation" align="center" width="${width}" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->${inside}<!--[if mso]></td></tr></table><![endif]-->`

/** Our own form, in the colours of the design. */
function drawForm(drawing: Drawing): string {
  const { words, design } = drawing
  const at = (place: MailPlace) => drawPlace(place, drawing)
  const band = readColour(design.colours.header)!
  const letters = writeColour(wordsOn(band))
  const { header, footer } = textsOf(design, words.language)
  const logo = at('logo')
  const name = header === '' ? '' : `<span dir="auto" style="font-size:18px;line-height:1.3;font-weight:600;vertical-align:middle;overflow-wrap:anywhere">${at('header')}</span>`
  const head = logo === '' && name === '' ? '' : `<tr><td class="nx-band" bgcolor="${writeColour(band)}" style="background-color:${writeColour(band)};color:${letters};padding:18px 24px;border-radius:12px 12px 0 0">${logo}${logo !== '' && name !== '' ? '&nbsp;&nbsp;' : ''}${name}</td></tr>`
  const foot = footer === '' ? '' : `<tr><td class="nx-foot nx-quiet" dir="auto" style="padding:16px 24px;border-top:1px solid #dde2e8;color:${writeColour(QUIET)};font-size:13px;line-height:1.5;overflow-wrap:anywhere">${at('footer')}</td></tr>`
  const main = `<tr><td class="nx-main" style="padding:24px 24px 16px"><h1 dir="auto" style="margin:0 0 16px;font-size:20px;line-height:1.35;font-weight:600;overflow-wrap:anywhere">${at('title')}</h1>${at('text')}${at('facts')}${at('button')}${at('no')}${at('who')}${at('address')}</td></tr>`
  const card = `<table class="nx-card" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="background-color:#ffffff;color:${writeColour(INK)};border-radius:12px;border-collapse:separate;font-family:${FONT};font-size:16px;line-height:1.5">${head}${main}${foot}</table>`
  const button = readColour(design.colours.button)!
  const night = [
    `.nx-page,.nx-around{background-color:${writeColour(NIGHT_PAGE)}!important}`, `.nx-card{background-color:${writeColour(NIGHT)}!important;color:${writeColour(NIGHT_WORDS)}!important}`,
    `.nx-quiet{color:${writeColour(NIGHT_QUIET)}!important}`, `.nx-link{color:${writeColour(readableOn(button, NIGHT))}!important}`, '.nx-foot{border-top-color:#4b5563!important}',
    // a dark button on a dark ground is no button any more, so it gets a line around it
    ...(contrastOf(button, NIGHT) < 3 ? [`.nx-button{border:1px solid ${writeColour(readableOn(button, NIGHT, 3))}!important}`] : []),
  ]
  const style = `@media (prefers-color-scheme:dark){${night.join('')}}@media (max-width:480px){.nx-around{padding:12px 8px!important}.nx-main{padding:20px 16px 12px!important}.nx-band{padding:16px!important}.nx-foot{padding:14px 16px!important}}`
  const body = `<table class="nx-around" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${writeColour(PAGE)}" style="background-color:${writeColour(PAGE)};padding:24px 16px"><tr><td align="center">${inWidth(600, `<div style="max-width:600px;margin:0 auto;text-align:left">${card}</div>`)}</td></tr></table>`
  return page(words, { style, hasDark: true, body, ground: writeColour(PAGE) })
}

/** A paragraph or a heading cannot hold a table or another paragraph. A program would end it before them, and the rest would lose its look. */
const CLOSES = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
const BLOCKS = new Set<MailPlace>(['text', 'facts', 'button', 'no', 'who', 'address'])
const holdsBlock = (node: MailNode): boolean => (isElement(node) ? node.children.some(holdsBlock) : 'place' in node && BLOCKS.has(node.place))

/** The rules of the design are for its own elements. Ours have none of these classes, so no rule for every cell can reach the button. */
const classOfTag = (tag: string): string => `d-${tag}`
const classOfName = (name: string): string => `c-${name}`
const plainLink: Declaration[] = [{ name: 'text-decoration', value: 'underline', isImportant: false }]

/** Below it, everything has room on every telephone. */
const ROOM = 240
/**
 * What is as wide as an email on a computer (`<table width="600">`) gets narrower where there is less room. Without this a telephone cuts the text at its
 * right side, or makes everything too small to read. `max-width` does it in every program but Outlook on Windows, where the email keeps its width. In the
 * cell of another table it does nothing, so there a rule for narrow screens (`FITS`) says it once more. Null: it needs nothing.
 */
function fitting(style: readonly Declaration[], attribute?: string): { style: Declaration[]; width: number } | null {
  const last = (of: string) => style.findLast(({ name }) => name === of)
  const [own, most] = [last('width'), last('max-width')]
  const width = pixelsOf(own?.value ?? attribute ?? '')
  if (width === null || width <= ROOM || (most && pixelsOf(most.value) === null)) return null
  const least = Math.min(width, (most && pixelsOf(most.value)) ?? width)
  return {
    width: Math.ceil(least),
    style: [
      ...style.filter(({ name }) => name !== 'width' && name !== 'max-width'),
      ...(own || least < width ? [{ name: 'width', value: `${least}px`, isImportant: own?.isImportant ?? false }] : []), { name: 'max-width', value: '100%', isImportant: most?.isImportant ?? false },
    ],
  }
}
const FITS: Declaration[] = [{ name: 'width', value: '100%', isImportant: true }]
/** From this screen on there is room for it, with a little around it. */
const roomFor = (width: number): number => width + 40
/** The width of a cell is a wish, and its table decides. */
const isCell = (tag: string | null): boolean => tag === 'td' || tag === 'th' || tag === 'tr'
function fittingRules(rule: Rule): Rule[] {
  const fits = rule.selectors.every(({ tag }) => isCell(tag)) ? null : fitting(rule.declarations)
  return fits === null ? [rule] : [{ ...rule, declarations: fits.style }, { ...rule, declarations: FITS, when: { ...rule.when, most: Math.min(rule.when.most ?? Number.POSITIVE_INFINITY, roomFor(fits.width)) } }]
}

function drawOwn(drawing: Drawing, { nodes, rules, hasDark }: CleanHtml): string {
  const { design, words } = drawing
  const tags = new Set(rules.flatMap(({ selectors }) => selectors.flatMap(({ tag }) => tag ?? [])))
  /** The widths beside the text that get narrower. */
  const widths = new Set<number>()
  const draw = (node: MailNode): string => {
    if ('text' in node) return escapedText(node.text)
    if ('place' in node) return drawPlace(node.place, drawing)
    const { tag, attributes, classes, children } = node
    const fits = isCell(tag) || tag === 'img' ? null : fitting(node.style, attributes.width)
    if (fits) widths.add(fits.width)
    // the rule for narrow screens has to be stronger than the width beside the text
    const style = fits?.style.map((one) => (one.name === 'width' ? { ...one, isImportant: false } : one)) ?? node.style
    if (tag === 'img') {
      const name = attributes.src!.slice('picture:'.length)
      return drawPicture(name, name === 'logo' ? design.logo : design.pictures?.[name], drawing, { ...(attributes.alt !== undefined && { alt: attributes.alt }), ...(attributes.width !== undefined && { width: attributes.width }), style: styleText(style.filter(({ name: one }) => !/^(?:display|width|max-width|height|vertical-align)$/.test(one))) })
    }
    const is = CLOSES.has(tag) && holdsBlock(node) ? 'div' : tag
    const names = [...classes.map(classOfName), ...(tags.has(tag) ? [classOfTag(tag)] : []), ...(fits ? [`nx-w${fits.width}`] : [])]
    const ground = style.findLast(({ name }) => name === 'background-color')?.value
    const all = Object.entries({
      ...attributes, ...(names.length > 0 && { class: names.join(' ') }), ...(ground !== undefined && /^(?:table|tr|td|th)$/.test(tag) && { bgcolor: ground }), ...(tag === 'a' && { target: '_blank' }),
      ...((style.length > 0 || tag === 'a') && { style: styleText([...style, ...(tag === 'a' ? plainLink : [])]) }),
    })
    return `<${is}${all.map(([name, value]) => ` ${name}="${escapedValue(value)}"`).join('')}>${tag === 'br' || tag === 'hr' ? '' : `${children.map(draw).join('')}</${is}>`}`
  }
  // a selector has a tag, a class, or both of one element
  const own = sheetText(rules.flatMap(fittingRules), (tag, className) => `${tag === null ? '' : `.${classOfTag(tag)}`}${className === null ? '' : `.${classOfName(className)}`}`)
  const body = `<div style="color:${writeColour(INK)};font-family:${FONT};font-size:16px;line-height:1.5;overflow-wrap:anywhere">${nodes.map(draw).join('')}</div>`
  const style = [...(own === '' ? [] : [own]), ...[...widths].map((width) => `@media (max-width:${roomFor(width)}px){.nx-w${width}{${styleText(FITS)}}}`)].join('\n')
  return page(words, { style, hasDark, body, ground: '#ffffff' })
}

/** The cleaned HTML of a design, once for each design: an email to twenty people is drawn twenty times. */
const cleaned = new WeakMap<MailDesign, CleanHtml>()
export function cleanOf(design: MailDesign): CleanHtml | null {
  if (design.html === undefined) return null
  const known = cleaned.get(design)
  if (known) return known
  const clean = cleanMailHtml(design.html, { pictures: namesOfPictures(design) })
  cleaned.set(design, clean)
  return clean
}
export const namesOfPictures = ({ logo, pictures }: Pick<MailDesign, 'logo' | 'pictures'>): string[] => [...(logo ? ['logo'] : []), ...Object.keys(pictures ?? {})]
export const picturesOf = (design: MailDesign): Array<{ name: string; picture: DesignPicture }> => namesOfPictures(design).map((name) => ({ name, picture: name === 'logo' ? design.logo! : design.pictures![name]! }))

/** The HTML of an email in this design. */
export function drawMail(design: MailDesign, words: DesignedWords, pictureAt: PictureAt): string {
  const clean = cleanOf(design)
  return clean ? drawOwn({ words, design, pictureAt, isOwn: true }, clean) : drawForm({ words, design, pictureAt, isOwn: false })
}

export interface DesignedMail {
  html: string
  /** Those that this email shows, to put into it: `cid:logo@…`. */
  pictures: Array<{ name: string; type: DesignPicture['type']; data: string }>
  /** As it goes out, about: with its plain text and its pictures. */
  bytes: number
}
const encoder = new TextEncoder()
/** What stands around the parts of an email: their heads, and the ends of the lines of what is in Base64. */
const AROUND = 1_500
const bytesIn = (html: string, text: string, pictures: DesignedMail['pictures']): number =>
  // the text goes out in Base64 when it is not in Latin letters, so that is what is counted
  AROUND + Math.ceil(((encoder.encode(html).length + encoder.encode(text).length) * 4) / 3 * 1.03) + pictures.reduce((sum, { data }) => sum + Math.ceil(bytesOfBase64(data) * 4 / 3 * 1.03) + 200, 0)

function withPictures(design: MailDesign, words: DesignedWords, text: string, cidOf: (name: string) => string): DesignedMail {
  const used = new Map<string, DesignedMail['pictures'][number]>()
  const html = drawMail(design, words, (name, picture) => {
    used.set(name, { name, type: picture.type, data: picture.data })
    return `cid:${cidOf(name)}`
  })
  const pictures = [...used.values()]
  return { html, pictures, bytes: bytesIn(html, text, pictures) }
}

/** The email with its pictures inside. When it is too large with them, their words stand in their places. */
export function designedMail(design: MailDesign, words: DesignedWords, text: string, cidOf: (name: string) => string): DesignedMail {
  const whole = withPictures(design, words, text, cidOf)
  if (whole.bytes <= MAIL_DESIGN_LIMITS.mailBytes || whole.pictures.length === 0) return whole
  const bare = drawMail(design, words, () => null)
  return { html: bare, pictures: [], bytes: bytesIn(bare, text, []) }
}

/** What an email with these words has, with all pictures of the design. */
export const sizeOfMail = (design: MailDesign, words: DesignedWords, text: string): number => withPictures(design, words, text, (name) => `${name}@mail.example.com`).bytes
