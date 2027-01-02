/** The signs that HTML writes with a name or a number: https://html.spec.whatwg.org/multipage/named-characters.html, those that people and mail programs use. */
const FROM_160 = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'
const OTHERS: Readonly<Record<string, string>> = {
  amp: '&', AMP: '&', lt: '<', LT: '<', gt: '>', GT: '>', quot: '"', QUOT: '"', apos: "'", euro: '€', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  lsaquo: '‹', rsaquo: '›', bull: '•', trade: '™', permil: '‰', dagger: '†', Dagger: '‡', larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔', rArr: '⇒', minus: '−', le: '≤', ge: '≥', ne: '≠', asymp: '≈', infin: '∞',
  sum: '∑', radic: '√', check: '✓', cross: '✗', starf: '★', star: '☆', hearts: '♥', OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š', Zcaron: 'Ž', zcaron: 'ž', Yuml: 'Ÿ', fnof: 'ƒ', num: '#', dollar: '$', percnt: '%',
  ast: '*', plus: '+', comma: ',', period: '.', colon: ':', semi: ';', equals: '=', quest: '?', excl: '!', commat: '@', lowbar: '_', lpar: '(', rpar: ')', lsqb: '[', rsqb: ']', lcub: '{', rcub: '}', verbar: '|', sol: '/', bsol: '\\',
  ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '\u200c', zwj: '\u200d', lrm: '\u200e', rlm: '\u200f', NewLine: '\n', Tab: '\t',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', epsilon: 'ε', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', Sigma: 'Σ', tau: 'τ', phi: 'φ', omega: 'ω', Omega: 'Ω',
}
const NAMED = new Map<string, string>([...Object.entries(OTHERS), ...FROM_160.split(' ').map((name, at): [string, string] => [name, name === 'nbsp' ? ' ' : String.fromCharCode(160 + at)])])
/** What 128 to 159 mean: programs write the numbers of Windows, and every browser reads them so. */
const OF_WINDOWS = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'
const LAST_SIGN = 0x10_ffff

/** Once, and never again: "&amp;lt;" is the text "&lt;". `room`: what stands for a space that holds a line together. */
export const decoded = (text: string, room = ' '): string =>
  !text.includes('&') ? text : text.replace(/&(?:#(\d{1,7});?|#[xX]([0-9a-fA-F]{1,6});?|([A-Za-z][A-Za-z\d]{1,8});|(amp|lt|gt|quot|nbsp)(?![A-Za-z\d=]))/g, (all, number?: string, hex?: string, name?: string, open?: string) => {
    const named = name ?? open
    if (named !== undefined) return named === 'nbsp' ? room : (NAMED.get(named) ?? all)
    const sign = number === undefined ? Number.parseInt(hex!, 16) : Number(number)
    if (sign >= 128 && sign < 160) return OF_WINDOWS[sign - 128]!
    if (sign === 160) return room
    return sign > 0 && sign <= LAST_SIGN && !(sign >= 0xd800 && sign <= 0xdfff) ? String.fromCodePoint(sign) : all
  })
