/**
 * The words of a web page that nobody who reads it sees (SRC-16, `unseen.ts`), as far as the page's own elements say how
 * they look (`style`, `color`, `bgcolor`): in the colour of what is behind them, under two points, transparent.
 *
 * The style sheet of an email is followed (`html-looks.ts`), and that of a website is not. Where one may colour what is behind some words, it is not
 * known, and the same goes for Confluence's panels and its coloured cells. Parts with `display: none` and the like are taken out before (`html.ts`).
 */
import { childrenOf, hasClass, hasWords, inlineStyle, isElement, isText, remove, textNode, type HtmlElement } from './html-dom.ts'
import { asUnseen, BLACK, hexColour, isSameColour, SMALLEST_POINTS, WHITE, type Colour } from './unseen.ts'

const NAMED: Record<string, Colour> = { white: WHITE, snow: [255, 250, 250], ivory: [255, 255, 240], black: BLACK, yellow: [255, 255, 0], red: [255, 0, 0], blue: [0, 0, 255], green: [0, 128, 0], lime: [0, 255, 0], navy: [0, 0, 128], gray: [128, 128, 128], grey: [128, 128, 128], silver: [192, 192, 192] }

/** A colour of a style or an attribute; null for one that is not known here. */
function cssColour(value: string): Colour | 'transparent' | null {
  const text = value.replace('!important', '').trim().toLowerCase()
  if (text === 'transparent') return 'transparent'
  const hex = /^#([0-9a-f]{3,8})$/.exec(text)?.[1]
  if (hex) {
    const long = hex.length < 6 ? hex.replace(/./g, '$&$&') : hex
    return long.length === 8 && parseInt(long.slice(6), 16) <= 12 ? 'transparent' : hexColour(long.slice(0, 6))
  }
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+([\d.]+)(%?))?\s*\)$/.exec(text)
  if (!rgb) return Object.hasOwn(NAMED, text) ? NAMED[text]! : hexColour(text)
  const shows = rgb[4] === undefined ? 1 : Number(rgb[4]) / (rgb[5] ? 100 : 1)
  return shows <= 0.05 ? 'transparent' : [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
}

/** How the words of an element look; what an element does not say is as in the one around it. */
interface Look {
  colour: Colour | 'transparent' | null
  behind: Colour | null
  points: number
  isHidden: boolean
}

/** The size that a `font-size` or a `font` sets, in points. */
function pointsOf(value: string, around: number): number {
  const size = /(?:^|\s)(\d*\.?\d+)(px|pt|em|rem|%)|(?:^|\s)(0)(?=$|[\s/!])/.exec(value)
  if (!size) return around
  const [, number, unit] = size
  if (number === undefined) return 0
  return Number(number) * { px: 0.75, pt: 1, em: around, rem: 12, '%': around / 100 }[unit as 'px']
}

export function markUnseen(page: HtmlElement, hasStyleSheet: boolean): void {
  /** Classes that say a colour of their own. */
  const isColoured = (el: HtmlElement) => el.localName === 'ac:structured-macro' || el.hasAttribute('data-highlight-colour') || hasClass(el, 'panel') || /\bhighlight-/.test(el.getAttribute('class') ?? '') || (hasStyleSheet && (el.hasAttribute('class') || el.hasAttribute('id')))

  function lookOf(el: HtmlElement, around: Look): Look {
    const look = { ...around }
    if (isColoured(el)) look.behind = null
    const background = inlineStyle(el, 'background-color', 'background') || (el.getAttribute('bgcolor') ?? '')
    if (background !== '' && !/^(none|inherit|initial|unset)\b/.test(background)) {
      const colour = cssColour(background)
      if (colour !== 'transparent') look.behind = colour
    }
    const colour = inlineStyle(el, 'color') || (el.localName === 'font' ? el.getAttribute('color') : el.getAttribute('text')) || ''
    if (colour !== '' && !/^(inherit|currentcolor|unset)\b/.test(colour)) look.colour = cssColour(colour)
    look.points = pointsOf(inlineStyle(el, 'font-size', 'font'), around.points)
    const visibility = inlineStyle(el, 'visibility')
    if (/^(hidden|collapse)\b/.test(visibility)) look.isHidden = true
    else if (/^visible\b/.test(visibility)) look.isHidden = false
    if (/^0*(?:\.0[0-5]?\d*|\.?)(?:0*)%?(\s|$|!)/.test(inlineStyle(el, 'opacity') || '1')) look.colour = 'transparent'
    return look
  }

  function mark(el: HtmlElement, look: Look): void {
    if (/^ac:(parameter|default-parameter|task-id|task-uuid|task-status)$/.test(el.localName)) return
    const isUnseen = look.isHidden || look.points < SMALLEST_POINTS || look.colour === 'transparent' || isSameColour(look.colour, look.behind)
    for (const node of childrenOf(el)) {
      if (isElement(node)) mark(node, lookOf(node, look))
      else if (isUnseen && isText(node) && hasWords(node.textContent)) {
        el.insertBefore(textNode(el, asUnseen(node.textContent)), node)
        remove(node)
      }
    }
  }
  mark(page, lookOf(page, lookOf(page.ownerDocument.documentElement, { colour: BLACK, behind: hasStyleSheet ? null : WHITE, points: 12, isHidden: false })))
}
