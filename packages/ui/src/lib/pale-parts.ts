/**
 * For browser tests: what of a page is too pale to be seen by somebody whose eyes see little contrast (WCAG 1.4.11, 3 to 1). axe looks only at
 * words. This looks at what has to be found without words:
 *
 * - the edge of a field, or its ground, against what is around it
 * - a box to tick, a switch and a round choice that the app draws itself
 * - the sign on a button that has no words
 * - how far a bar is filled, the thumb of a switch, an arrow in a drawing, and a dot or a drawing whose words can only be heard
 * - with `stops`: the line of the focus, at so many presses of Tab from where the page is now. In a menu the arrow keys go and not Tab, and in the
 *   list under a field the focus stays in the field: there it is the entry on which one stands
 * - with `chosen`: what says that a tab, a filter or a row is the chosen one, against one beside it that is not. Bold words, a tick, a line or a strong
 *   edge say it; a pale ground and words in another colour of the same strength do not
 *
 * What is switched off may be pale, and what the browser draws by itself is its own affair.
 */

/** What is needed of Playwright's `Page`, which this package does not depend on. */
interface Page {
  evaluate<Result>(run: () => Result): Promise<Result>
  evaluate<Result, Given>(run: (given: Given) => Result, given: Given): Promise<Result>
  keyboard: { press(key: string): Promise<void> }
}

const LEAST = 3

/** Runs in the page. `of`: everything on it, what has the focus now, or what is chosen on it. */
function lookForPale({ of, least }: { of: 'page' | 'focus' | 'chosen'; least: number }): string[] | null {
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const known = new Map<string, number[]>()
  /** Red, green, blue and how much covers, 0 to 1. */
  const parts = (color: string): number[] => {
    let now = known.get(color)
    if (!now) {
      canvas.clearRect(0, 0, 1, 1)
      canvas.fillStyle = '#000'
      canvas.fillStyle = color
      canvas.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data
      known.set(color, now = [r!, g!, b!, a! / 255])
    }
    return now
  }
  const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!)).concat(1)
  const light = (color: number[]) => color.slice(0, 3).map((part) => part / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)).reduce((sum, part, i) => sum + part * [0.2126, 0.7152, 0.0722][i]!, 0)
  const contrast = (one: number[], other: number[]) => {
    const [bright, dark] = [light(one), light(other)].sort((a, b) => b - a) as [number, number]
    return (bright + 0.05) / (dark + 0.05)
  }
  /** The colour of the area of an element, with what is under it. Null over a picture, which has many colours. */
  const area = (one: Element | null): number[] | null => {
    const chain: number[][] = []
    for (let at = one; at; at = at.parentElement) {
      const { backgroundColor, backgroundImage } = getComputedStyle(at)
      if (backgroundImage !== 'none' && !at.matches('select, input')) return null
      const color = parts(backgroundColor)
      if (color[3]! > 0) chain.push(color)
      if (color[3]! >= 1) break
    }
    return chain.reduceRight((under, top) => over(top, under), [255, 255, 255, 1])
  }
  const nameOf = (one: Element) => {
    const said = one.getAttribute('aria-label') ?? ('labels' in one ? (one as HTMLInputElement).labels?.[0]?.textContent : null) ?? one.getAttribute('placeholder') ?? one.textContent ?? ''
    return `${one.tagName.toLowerCase()} "${said.replace(/\s+/g, ' ').trim().slice(0, 50)}" (.${(one.getAttribute('class') ?? '').split(' ').slice(0, 5).join('.')})`
  }
  const isOff = (one: Element) => one.closest('[aria-disabled="true"], :disabled, [inert], [aria-hidden="true"]') !== null
  const isSeen = (one: Element) => one.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && one.getBoundingClientRect().width > 3 && one.getBoundingClientRect().height > 3
  /** How far its border, its ground or its shadow line stands out from what is around it. At least two sides: one line below is enough for a field. */
  const edge = (one: Element, around: number[]): number => {
    const style = getComputedStyle(one)
    const lines = (['Bottom', 'Top', 'Left', 'Right'] as const).filter((side) => !/none|hidden/.test(style[`border${side}Style`]) && Number.parseFloat(style[`border${side}Width`]) >= 1).map((side) => contrast(over(parts(style[`border${side}Color`]), around), around))
    const ring = /(rgba?\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|color\([^)]*\)|#\w+) 0px 0px 0px [1-9]/.exec(style.boxShadow)?.[1]
    const ground = area(one)
    return Math.max(1, ...lines, ...(ring ? [contrast(over(parts(ring), around), around)] : []), ...(ground ? [contrast(ground, around)] : []))
  }
  /** How far a colour of something stands out from what is behind it. What an element above makes paler counts too. */
  const stands = (color: string, one: Element, behind: number[]): number => {
    let covers = 1
    for (let at: Element | null = one; at && at !== document.body; at = at.parentElement) covers *= Number(getComputedStyle(at).opacity)
    const [r, g, b, a] = parts(color)
    return contrast(over([r!, g!, b!, a! * covers], behind), behind)
  }
  const SHAPES = ':is(path, line, rect, circle, polyline, polygon, ellipse)'
  /** The lines and areas of the signs in it. */
  const drawnIn = (one: Element) => [...one.querySelectorAll(one.matches('svg') ? SHAPES : `svg ${SHAPES}`)].filter((sign) => !sign.closest('defs, marker, clipPath, mask'))
  const bestOf = (signs: Element[], behind: number[]) => Math.max(1, ...signs.flatMap((sign) => {
    const style = getComputedStyle(sign)
    return [style.stroke, style.fill].filter((color) => color !== 'none' && !color.startsWith('url')).map((color) => stands(color, sign, behind))
  }))
  const hasWords = (one: Element) => [one, ...one.querySelectorAll('*')].some((at) => [...at.childNodes].some((part) => part.nodeType === Node.TEXT_NODE && part.textContent!.trim()) && isSeen(at))
  const found = new Set<string>()
  const hex = (color: number[] | null) => (color ? `#${color.slice(0, 3).map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}` : 'a picture')
  const say = (what: string, one: Element, seen: number) => found.add(`${what} is too pale (${seen.toFixed(1)} on ${hex(area(one.parentElement))}): ${nameOf(one)}`)

  if (of === 'focus') {
    // a line that grows is looked at when it is there
    for (const moves of document.getAnimations()) if (moves instanceof CSSTransition) moves.finish()
    const active = document.activeElement
    if (!active || active === document.body || active.tagName === 'IFRAME') return null
    // one of the buttons that the browser itself puts into a film or a sound has the focus: it draws its own line there
    if (active.matches('video, audio') && !active.matches(':focus-visible')) return null
    /** Whether nothing is left of a line that stands `away` pixels outside: a box around it that hides or scrolls cuts off all four sides. */
    const isCutOff = (at: Element, away: number): boolean => {
      const box = at.getBoundingClientRect()
      let sides = [[box.left - away, 'x'], [box.right + away, 'x'], [box.top - away, 'y'], [box.bottom + away, 'y']] as Array<[number, 'x' | 'y']>
      let position = getComputedStyle(at).position
      for (let around = at.parentElement; around && position !== 'fixed'; around = around.parentElement) {
        const style = getComputedStyle(around)
        // what stands at a place of its own reaches out of a box that is no place
        if (position === 'absolute' && style.position === 'static') continue
        position = style.position
        if (around === document.body || around === document.documentElement || (style.overflowX === 'visible' && style.overflowY === 'visible')) continue
        const edge = around.getBoundingClientRect()
        sides = sides.filter(([place, way]) => (way === 'x' ? place >= edge.left && place <= edge.right : place >= edge.top && place <= edge.bottom))
      }
      return sides.every(([place, way]) => place < 0 || place > (way === 'x' ? innerWidth : innerHeight))
    }
    const named = document.getElementById(active.getAttribute('aria-activedescendant') ?? '')
    // the frame of the chosen cell of a sheet lies over the cell
    const framesOn = (one: Element) => {
      const { left, top, width, height } = one.getBoundingClientRect()
      return [...active.querySelectorAll('*')].filter((at) => { const box = at.getBoundingClientRect(); return [box.left - left, box.top - top, box.width - width, box.height - height].every((by) => Math.abs(by) <= 2) })
    }
    for (const one of named ? [active, named] : [active]) {
      // the mouse pressed here, which draws no line, and the keyboard did not go on in the page: after the last stop Firefox goes to its own bars
      if (one === active && !one.matches(':focus-visible, [role="option"], [role^="menuitem"]')) continue
      // the caret, and the part of a date that is written, say it themselves. A menu that has just opened has no entry yet on which one stands.
      // On a heading that a page gives the focus as it arrives, or that stands in for what is gone (`focus-when-gone.ts`), nothing can be pressed
      if (one.matches('[contenteditable="true"], [role="menu"], [role="dialog"]:has([role^="menuitem"]), [role="listbox"], [data-stand-in], :is(h1, h2, h3)[tabindex="-1"], input:is([type="date"], [type="time"], [type="datetime-local"], [type="month"], [type="week"])') || !isSeen(one)) continue
      // the entry under the mouse is the one where the mouse is
      if (one.matches(':is([role="option"], [role^="menuitem"]):hover')) continue
      // a link or a button of a card lies over the whole card with what stands before or after its words: the card has the line then
      const covered = ['::before', '::after'].some((part) => getComputedStyle(one, part).position === 'absolute' && getComputedStyle(one, part).content !== 'none') ? (one as HTMLElement).offsetParent : null
      // the line can be drawn by the thing itself, by what stands before or after its words, by what is in it, by what lies over it, or by the box around a field
      const drawn: Array<[Element, string?]> = [[one], [one, '::before'], [one, '::after'], ...[...one.querySelectorAll('*'), one.parentElement, one.parentElement?.parentElement, covered, one.nextElementSibling, ...(one === active ? [] : framesOn(one))].filter((at) => at != null).map((at): [Element] => [at])]
      const seen = drawn.map(([at, part]) => {
        const style = getComputedStyle(at, part)
        if (part && style.content === 'none') return 1
        const around = area(!part && Number.parseFloat(style.outlineOffset) < 0 ? at : at.parentElement)
        if (!around) return least
        const away = Number.parseFloat(style.outlineOffset)
        const lines = style.outlineStyle === 'none' || Number.parseFloat(style.outlineWidth) < 1 || (!part && away >= 0 && isCutOff(at, away + 1)) ? [] : [style.outlineColor]
        // a line with a gap is two rings, and the first one has the colour of the ground. One pixel is enough on the inside, where it makes the edge thicker
        for (const [, ring] of style.boxShadow.matchAll(/(rgba?\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|color\([^)]*\)|#\w+) (?:0px 0px 0px (?:[2-9]|\d\d|1px inset)|-?[2-9]px 0px 0px 0px inset)/g)) lines.push(ring!)
        // a field may have its line below; below a tab it says which one is chosen
        if (one.matches('input, textarea, select')) for (const [, line] of style.boxShadow.matchAll(/(\w+\([^)]*\)|#\w+) 0px -[2-9]px 0px 0px inset/g)) lines.push(line!)
        // an entry of a menu or a list may be filled
        if (at === one && !part && one.matches('[role="option"], [role^="menuitem"]')) lines.push(style.backgroundColor)
        // the edge between two parts of a page shows it with a line that stands in it
        if (one.matches('[role="separator"]') && (part || (at !== one && one.contains(at) && style.opacity !== '0'))) lines.push(style.backgroundColor)
        // a part of a drawing has its line in the drawing. The sign on a button has one too, always
        if (one instanceof SVGElement && at instanceof SVGGeometryElement && style.stroke !== 'none' && Number.parseFloat(style.strokeWidth) >= 2) lines.push(style.stroke)
        return Math.max(1, ...lines.map((color) => contrast(over(parts(color), around), around)))
      })
      if (Math.max(...seen) < least) say(one.matches('[role="option"], [role^="menuitem"]') ? 'the entry on which one stands' : 'the line of the focus', one, Math.max(...seen))
    }
    return [...found]
  }

  if (of === 'chosen') {
    /** What one sees of a part besides its words: how bold they are, its signs, and its lines that are strong enough to be seen. */
    const looksOf = (one: Element) => {
      const inside = [one, ...[...one.querySelectorAll('*')].filter((at) => !(at instanceof SVGElement) && isSeen(at)).slice(0, 40)]
      let [bold, size, strong] = [0, 0, 0]
      let ink: number[] | null = null
      let words: number[] | null = null
      let decorated = ''
      for (const at of inside) {
        const style = getComputedStyle(at)
        if ([...at.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() !== '')) {
          bold = Math.max(bold, Number(style.fontWeight))
          size = Math.max(size, Number.parseFloat(style.fontSize))
          words ??= over(parts(style.color), area(at) ?? [255, 255, 255, 1])
          decorated += style.textDecorationLine
        }
        for (const part of [undefined, '::before', '::after']) {
          const drawn = part ? getComputedStyle(at, part) : style
          if (part && (drawn.content === 'none' || drawn.display === 'none')) continue
          const around = area(part ? at : at.parentElement)
          if (!around) continue
          const line = (color: string, width: number) => {
            const seen = over(parts(color), around)
            if (width < 1 || contrast(seen, around) < least) return
            strong += Math.min(width, 4)
            ink ??= seen
          }
          for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) if (!/none|hidden/.test(drawn[`border${side}Style`])) line(drawn[`border${side}Color`], Number.parseFloat(drawn[`border${side}Width`]))
          if (drawn.outlineStyle !== 'none' && at !== document.activeElement) line(drawn.outlineColor, Number.parseFloat(drawn.outlineWidth))
          for (const [, color, x, y, blur, spread] of drawn.boxShadow.matchAll(/(\w+\([^)]*\)|#\w+) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px (-?[\d.]+)px/g)) if (Number(blur) === 0) line(color!, Math.max(Math.abs(Number(x)), Math.abs(Number(y)), Number(spread)))
          if (part && Math.min(Number.parseFloat(drawn.width), Number.parseFloat(drawn.height)) >= 1) line(drawn.backgroundColor, Math.min(Number.parseFloat(drawn.width), Number.parseFloat(drawn.height)))
        }
      }
      // a part of a drawing has its line in the drawing
      for (const at of one instanceof SVGElement ? one.querySelectorAll('*') : []) {
        const { stroke, strokeWidth } = getComputedStyle(at)
        const around = at instanceof SVGGeometryElement && stroke !== 'none' ? area(one.closest('svg')) : null
        if (!around) continue
        const seen = over(parts(stroke), around)
        if (contrast(seen, around) < least) continue
        strong += Math.min(Number.parseFloat(strokeWidth), 4)
        ink ??= seen
      }
      const signs = [...one.querySelectorAll('svg, img')].filter(isSeen)
      // the browser draws the tick of a box that is ticked
      const ticks = [...one.querySelectorAll(':is(input[type="checkbox"], input[type="radio"]):checked')].filter(isSeen).length
      const sign = signs[0]?.querySelector('path, line, rect, circle, polyline, polygon')
      const filled = sign ? getComputedStyle(sign).fill : 'none'
      return { bold, size, strong, ink, words, decorated, signs: signs.length + ticks, filled: filled !== 'none', ground: area(one), isNamed: ((one as HTMLElement).innerText ?? '').trim() !== '' }
    }
    const isOther = (one: Element, like: Element) =>
      one !== like && one.tagName === like.tagName && one.getAttribute('role') === like.getAttribute('role') && !one.contains(like) && !like.contains(one) && !isOff(one) && isSeen(one)
      && (like.hasAttribute('aria-pressed') ? one.getAttribute('aria-pressed') === 'false' : like.hasAttribute('aria-checked') ? one.getAttribute('aria-checked') === 'false' : like.hasAttribute('aria-selected') ? one.getAttribute('aria-selected') !== 'true' : !one.hasAttribute('aria-current'))
    for (const one of document.querySelectorAll('[aria-pressed="true"], [aria-selected="true"], [role="radio"][aria-checked="true"], [aria-current]:not([aria-current="false"])')) {
      // in a menu and in a list to choose from it is a matter of its own
      if (isOff(one) || !isSeen(one) || one.closest('[role="listbox"], [role="menu"], .spec-editor-content')) continue
      let other: Element | undefined
      for (let [at, step]: [Element | null, number] = [one.parentElement, 0]; at && step < 4 && !other; at = at.parentElement, step++) other = [...at.querySelectorAll(one.tagName)].find((each) => isOther(each, one))
      if (!other) continue
      // the line may be drawn by the row in which it stands
      const rowOf = (at: Element, next: Element) => (at.parentElement && !at.parentElement.contains(next) && at.parentElement.children.length <= 3 ? at.parentElement : at)
      const [is, was] = [looksOf(rowOf(one, other)), looksOf(rowOf(other, one))]
      const isDrawn = (is.bold >= 600) !== (was.bold >= 600) || Math.abs(is.size - was.size) >= 2 || Math.abs(is.strong - was.strong) >= 1 || is.decorated !== was.decorated || is.signs !== was.signs || is.filled !== was.filled || is.isNamed !== was.isNamed
      const apart = ([[is.ink, was.ink], [is.words, was.words], [is.ground, was.ground]] as const).map(([now, before]) => (now && before ? contrast(now, before) : 1))
      if (!isDrawn && Math.max(...apart) < least) say('what says that it is chosen', one, Math.max(...apart))
    }
    return [...found]
  }

  // not the text of a document (`.spec-editor-content`): it stands on the page like any other text, and is found by its words
  for (const one of document.querySelectorAll('input:not([type="hidden"], [type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="color"], [type="submit"], [type="button"]), textarea, select, [role="textbox"], [role="combobox"]')) {
    if (isOff(one) || !isSeen(one) || one.closest('.cm-editor, .monaco-editor, .xterm, .spec-editor-content')) continue
    // a list to choose from shows what is chosen, and people find it by these words
    // (Firefox says of a list itself that it has no words)
    if (one.matches('select') ? (one as HTMLSelectElement).selectedOptions[0]?.text.trim() : one.matches('button, [role="combobox"]:not(input)') && (one as HTMLElement).innerText?.trim()) continue
    // so does the cell of a table that can be changed where it stands: it has an edge while the mouse or the keyboard is on it. A field for a day
    // without a day has words too: the browser writes how a day is typed
    if (one.matches('[data-cell-edit]') && ((one as HTMLInputElement).value || one.matches('[type="date"]'))) continue
    // a field without an edge of its own lies in a box that has one
    let best = 1
    for (let [at, step]: [Element | null, number] = [one, 0]; at && at !== document.body && step < 4; at = at.parentElement, step++) {
      const around = area(at.parentElement)
      best = Math.max(best, around ? edge(at, around) : least)
    }
    // the card of a message, with its buttons, is further out
    const card = one.closest('[data-message-box]'), around = card && area(card.parentElement)
    if (card) best = Math.max(best, around ? edge(card, around) : least)
    if (best < least) say('the edge of a field', one, best)
  }
  /** A box to tick may be a sign, such as a circle: that is its edge, whatever the ground behind it does under the mouse. */
  const signOf = (one: Element): number => {
    const [signs, behind] = [drawnIn(one), area(one)]
    return signs.length > 0 && behind ? bestOf(signs, behind) : 1
  }
  for (const one of document.querySelectorAll('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [role="switch"]')) {
    if (isOff(one) || !isSeen(one) || (one.matches('input') && getComputedStyle(one).appearance !== 'none')) continue
    // a choice that is a whole card or a word says it with its words
    if (!one.matches('input') && one.textContent?.trim()) continue
    const drawn = [one, ...one.querySelectorAll('*'), ...(one.nextElementSibling && !one.nextElementSibling.textContent?.trim() ? [one.nextElementSibling] : [])]
    const best = Math.max(...drawn.map((at) => { const around = area(at.parentElement); return around ? edge(at, around) : least }), signOf(one))
    // one that draws nothing lies over a card, and the card says with its words and its edge what is chosen
    if (best === 1 && one.parentElement?.textContent?.trim()) continue
    if (best < least) say('a box to tick or a switch', one, best)
  }
  for (const one of document.querySelectorAll('button, a[href], [role="button"], summary')) {
    if (isOff(one) || !isSeen(one) || (one as HTMLElement).innerText?.trim() || (one instanceof SVGElement && one.querySelector('text'))) continue
    const signs = drawnIn(one)
    if (signs.length === 0) continue
    // it lies over a drawing, which is what can be pressed, and its sign comes with the mouse, the keyboard or a finger
    if (getComputedStyle(one).position === 'absolute' && !signs.some((sign) => sign.checkVisibility({ opacityProperty: true })) && [...one.parentElement!.children].some((other) => other !== one && other.querySelector('svg, img, canvas') && isSeen(other))) continue
    const behind = area(one)
    if (!behind) continue
    const best = bestOf(signs, behind)
    if (best < least) say('the sign of a button', one, best)
  }
  for (const one of document.querySelectorAll('span, div, i')) {
    // what pulses or turns is at its palest for a moment only
    if (one.childNodes.length > 0 || !isSeen(one) || one.closest('[aria-disabled="true"], :disabled, [inert]') || one.getAnimations({ subtree: true }).length > 0) continue
    const track = one.parentElement!
    const behind = area(track)
    const { backgroundColor: color, borderTopWidth, borderTopStyle, borderTopColor } = getComputedStyle(one)
    if (!behind || parts(color)[3] === 0) continue
    const { width, height } = one.getBoundingClientRect()
    if (height <= 20 && track.clientHeight <= 24 && track.clientWidth >= 20 && !track.textContent && parts(getComputedStyle(track).backgroundColor)[3]! > 0) {
      // a pale part of it may have a line around it
      const best = Math.max(stands(color, one, behind), Number.parseFloat(borderTopWidth) >= 1 && borderTopStyle !== 'none' ? stands(borderTopColor, one, behind) : 1)
      if (best < least) say('a bar', one, best)
    } else if (width <= 16 && Math.abs(width - height) < 2 && !one.matches('[role="img"]')) {
      let at: Element | null = track
      while (at && !at.textContent?.trim() && !at.matches('[aria-label], [title]')) at = at.parentElement
      const best = stands(color, one, behind)
      if (best < least && at && !hasWords(at) && !at.matches('button, a[href], [role="switch"], [role="checkbox"], [role="radio"]')) say('a dot', at, best)
    }
  }
  for (const one of document.querySelectorAll('svg :is([marker-start], [marker-end])')) {
    const behind = area(one.parentElement)
    const best = behind && isSeen(one.closest('svg')!) ? bestOf([one], behind) : least
    if (best < least) say('an arrow', one, best)
  }
  for (const one of document.querySelectorAll('[role="img"]')) {
    const behind = area(one.parentElement)
    // a picture shows itself, and so does a part of a drawing that has words
    if (!behind || !isSeen(one) || hasWords(one) || one.matches('img') || one.querySelector('img, canvas') || (one instanceof SVGElement && !one.matches('svg'))) continue
    const best = Math.max(bestOf(drawnIn(one), behind), ...[one, ...one.querySelectorAll(':not(svg, svg *)')].map((at) => stands(getComputedStyle(at).backgroundColor, at, behind)))
    if (best > 1 && best < least) say('a sign', one, best)
  }
  return [...found]
}

export async function palePartsOf(page: Page, { stops = 0, chosen = false } = {}): Promise<string[]> {
  // an app that puts on its other colours itself does so a moment after `emulateMedia`, and some colours go over slowly
  await page.evaluate(async () => {
    for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame)
    for (const one of document.getAnimations()) if (one instanceof CSSTransition) one.finish()
  })
  const look = async () => {
    const all: string[] = []
    for (const of of ['page', ...(chosen ? ['chosen'] as const : [])] as const) all.push(...(await page.evaluate(lookForPale, { of, least: LEAST })) ?? [])
    return all
  }
  const found = new Set(await look())
  // a part that puts on its new colours a moment later than the page is as it should be
  if (found.size > 0) {
    const later = await page.evaluate(() => new Promise((done) => setTimeout(done, 200))).then(look)
    for (const one of found) if (!later.includes(one)) found.delete(one)
  }
  // a menu, or the open list under a field where no entry is named yet
  const wantsArrows = () => document.activeElement?.matches('[role="menu"], [role="menu"] *, [aria-expanded="true"]:is([role="combobox"], [aria-haspopup="listbox"]):is(input, textarea, [contenteditable="true"]):not([aria-activedescendant])') ?? false
  for (let stop = 0; stop < stops; stop++) {
    await page.keyboard.press(await page.evaluate(wantsArrows) ? 'ArrowDown' : 'Tab')
    const now = await page.evaluate(lookForPale, { of: 'focus', least: LEAST })
    if (now === null) break
    for (const one of now) found.add(one)
  }
  return [...found]
}
