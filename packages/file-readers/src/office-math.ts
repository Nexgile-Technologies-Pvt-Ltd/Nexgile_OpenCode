/**
 * A formula of Word or PowerPoint (Office Math, `m:oMath`) as one line of text (DRD-2): `(a+b)/c`, `x^2`, `∑_(i=1)^n i`,
 * `√x`, a matrix as `[a, b; c, d]`. Brackets go around a part of more than one name or number, so that the line says
 * what the formula says. A part that somebody deleted in a tracked change is left out.
 */
import { attribute, child, children, type XmlElement } from './xml.ts'

const inside = (el: XmlElement | null): string => children(el).map(lineOf).join('')
const part = (el: XmlElement, name: string): string => inside(child(el, name)).trim()
/** The parts of a list, such as the cells of a row. */
const parts = (el: XmlElement, name: string): string[] => children(el).flatMap((e) => (e.localName === name ? [inside(e).trim()] : []))

const ONE = /^(?:[\p{L}\p{N}.,]*|.|\([^()]*\)|\[[^[\]]*\])\p{M}*$/su
const atom = (text: string): string => (ONE.test(text) ? text : `(${text})`)
const raised = (sign: '^' | '_', text: string): string => text && `${sign}${atom(text)}`

/** A setting's character: `otherwise` when it is not set, nothing when it is set to nothing. */
function sign(el: XmlElement, settings: string, name: string, otherwise: string): string {
  const setting = child(child(el, settings), name)
  return setting ? attribute(setting, 'val') : otherwise
}

const WRITERS: Record<string, (el: XmlElement) => string> = {
  t: (el) => el.textContent ?? '',
  br: () => ' ',
  del: () => '',
  moveFrom: () => '',
  f: (el) => {
    const [above, below] = [part(el, 'num'), part(el, 'den')]
    return attribute(child(child(el, 'fPr'), 'type'), 'val') === 'noBar' ? `${atom(above)} over ${atom(below)}` : `${atom(above)}/${atom(below)}`
  },
  sSup: (el) => atom(part(el, 'e')) + raised('^', part(el, 'sup')),
  sSub: (el) => atom(part(el, 'e')) + raised('_', part(el, 'sub')),
  sSubSup: (el) => atom(part(el, 'e')) + raised('_', part(el, 'sub')) + raised('^', part(el, 'sup')),
  sPre: (el) => `${raised('_', part(el, 'sub'))}${raised('^', part(el, 'sup'))} ${atom(part(el, 'e'))}`,
  rad: (el) => `√${part(el, 'deg') && `[${part(el, 'deg')}]`}${atom(part(el, 'e'))}`,
  nary: (el) => `${sign(el, 'naryPr', 'chr', '∫')}${raised('_', part(el, 'sub'))}${raised('^', part(el, 'sup'))} ${part(el, 'e')}`,
  d: (el) => `${sign(el, 'dPr', 'begChr', '(')}${parts(el, 'e').join(sign(el, 'dPr', 'sepChr', '|'))}${sign(el, 'dPr', 'endChr', ')')}`,
  func: (el) => `${part(el, 'fName')} ${part(el, 'e')}`,
  limLow: (el) => part(el, 'e') + raised('_', part(el, 'lim')),
  limUpp: (el) => part(el, 'e') + raised('^', part(el, 'lim')),
  acc: (el) => atom(part(el, 'e')) + sign(el, 'accPr', 'chr', '\u0302'),
  bar: (el) => atom(part(el, 'e')) + (attribute(child(child(el, 'barPr'), 'pos'), 'val') === 'top' ? '\u0305' : '\u0332'),
  m: (el) => `[${children(el).flatMap((row) => (row.localName === 'mr' ? [parts(row, 'e').join(', ')] : [])).join('; ')}]`,
  eqArr: (el) => parts(el, 'e').join('; '),
}

function lineOf(el: XmlElement): string {
  if (Object.hasOwn(WRITERS, el.localName)) return WRITERS[el.localName]!(el)
  // the settings of each part stand beside its content
  return el.localName.endsWith('Pr') ? '' : inside(el)
}

/** `math` is an `m:oMath`. `&` marks where Word lines the equations of a list up. */
export const formulaText = (math: XmlElement): string => inside(math).replaceAll('&', '').replace(/\s+/g, ' ').trim()
