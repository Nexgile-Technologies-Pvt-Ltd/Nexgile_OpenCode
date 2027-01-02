/**
 * For browser tests: what a page of the web app or of the Console loses with a contrast theme of the system (Windows; `forced-colors: active`).
 * The browser then draws with the few colours that the person chose and leaves out backgrounds and shadows (`src/styles/forced-colors.css` says it
 * another way):
 *
 * - A mark that is only a colour, such as a bar, a dot or the thumb of a switch, is still there.
 * - What is chosen, pressed or switched on looks chosen, and its words can be read.
 * - Signs and lines of a picture (SVG) stand out from what is behind them.
 * - Tab shows at every stop where the focus is.
 */

/** What is needed of Playwright's `Page`, which this package does not depend on. */
interface Page {
  evaluate<T>(run: () => T): Promise<T>
  emulateMedia(options: { forcedColors: 'active' | null }): Promise<void>
  keyboard: { press(key: string): Promise<void> }
}

/** `stops`: so many presses of Tab are looked at, from the page on; the bars around it are the same everywhere. None for what a press of Tab closes. */
export async function lostInHighContrast(page: Page, { stops = 25 } = {}): Promise<string[]> {
  await page.evaluate(() => {
    /** How much of it covers, at most. */
    const TINT = 0.15
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const known = new Map<string, number[]>()
    /** Red, green, blue and how much covers, 0 to 1. */
    const parts = (color: string): number[] => {
      let now = known.get(color)
      if (!now) {
        canvas.clearRect(0, 0, 1, 1)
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
    /** The colour of the area of an element, with what is under it. */
    const area = (one: Element | null): number[] => {
      const chain: number[][] = []
      const isThemed = matchMedia('(forced-colors: active)').matches
      for (let at = one; at; at = at.parentElement) {
        const color = parts(getComputedStyle(at).backgroundColor)
        // a tint that lets the page through gets the colour of the page there. Firefox leaves it as it was, which takes no line or bar away
        if (color[3]! > (isThemed ? TINT : 0)) chain.push(color)
        if (color[3]! >= 1) break
      }
      return chain.reduceRight((under, top) => over(top, under), parts(isThemed ? 'Canvas' : getComputedStyle(document.documentElement).backgroundColor).slice(0, 3).concat(1))
    }
    const isSeen = (one: Element) => one.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    const name = (one: Element) => `${one.tagName.toLowerCase()} "${(one.getAttribute('aria-label') ?? one.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}" (.${(one.getAttribute('class') ?? '').split(' ').slice(0, 4).join('.')}) in ${[...function* () { for (let at = one.parentElement; at; at = at.parentElement) for (const key of Object.keys(at.dataset)) yield key }()].slice(0, 3).join(' < ')}`
    /** How far its lines (outline or border) stand out from what is around it. */
    const line = (one: Element) => {
      const style = getComputedStyle(one)
      const around = area(one.parentElement)
      const lines = [[style.outlineStyle, style.outlineWidth, style.outlineColor], ...['Top', 'Bottom', 'Left', 'Right'].map((side) => ['Style', 'Width', 'Color'].map((what) => style[`border${side}${what}` as 'borderTopStyle']))]
      return Math.max(1, ...lines.filter(([kind, width]) => kind !== 'none' && kind !== 'hidden' && Number.parseFloat(width!) >= 1).map(([, , color]) => contrast(over(parts(color!), around), around)))
    }
    /** The colour that the theme gives to what is chosen, as the browser writes it. */
    const highlightNow = (): string => {
      const probe = document.body.appendChild(Object.assign(document.createElement('i'), { style: 'forced-color-adjust: none; color: Highlight' }))
      const { color } = getComputedStyle(probe)
      probe.remove()
      return color
    }
    Object.assign(window, { contrastTheme: { parts, over, contrast, area, line, isSeen, name, highlightNow, marks: [] as { one: Element; pseudo?: string }[] } })
  })
  // what stands out by its colour alone now, before the theme
  await page.evaluate(() => {
    const { parts, over, contrast, area, isSeen, marks } = (window as InPage).contrastTheme
    for (const one of document.querySelectorAll('body *')) {
      if (one.closest('svg, [aria-busy="true"]') || !isSeen(one)) continue
      const box = one.getBoundingClientRect()
      if (box.width < 3 || box.height < 3) continue
      // what dims the whole window behind a dialog is a ground, and the dialog has a line of its own there
      if (box.width >= innerWidth && box.height >= innerHeight) continue
      const isEmpty = !one.textContent!.trim() && !one.querySelector('svg, img, input, canvas, video') && !one.matches('input, img, canvas, video, textarea, select, iframe')
      if (isEmpty && parts(getComputedStyle(one).backgroundColor)[3]! > 0 && contrast(area(one), area(one.parentElement)) >= 1.3) marks.push({ one })
      for (const pseudo of ['::before', '::after']) {
        const style = getComputedStyle(one, pseudo)
        if (style.content === 'none' || style.content === 'normal' || !/^""$|^''$/.test(style.content) || style.display === 'none' || style.opacity === '0') continue
        if (Number.parseFloat(style.width) < 3 || Number.parseFloat(style.height) < 3) continue
        const color = parts(style.backgroundColor)
        if (color[3]! > 0 && contrast(over(color, area(one)), area(one)) >= 1.3) marks.push({ one, pseudo })
      }
    }
  })
  await page.emulateMedia({ forcedColors: 'active' })
  try {
    // a colour that fades to the new one would be read half-way
    await page.evaluate(() => { for (const one of document.getAnimations()) if (one instanceof CSSTransition) one.finish() })
    const lost = await page.evaluate(() => {
      const { parts, over, contrast, area, line, isSeen, name, marks, highlightNow } = (window as InPage).contrastTheme
      const sheet = area(null)
      const highlight = highlightNow()
      // no more than the theme itself gives. Firefox's own colours in the dark fill what is chosen with one that lets most of the page through
      const chosen = over(parts('Highlight'), sheet)
      const least = { mark: Math.min(3, contrast(chosen, sheet)), words: Math.min(4.5, contrast(over(parts('HighlightText'), chosen), chosen)) }
      const all: string[] = []
      for (const { one, pseudo } of marks) {
        if (!one.isConnected || !isSeen(one)) continue
        if (pseudo) {
          const style = getComputedStyle(one, pseudo)
          // a drawn switch that is a check box of the browser there
          if (one.matches('input') && getComputedStyle(one).appearance !== 'none') continue
          const seen = Math.max(contrast(over(parts(style.backgroundColor), area(one)), area(one)), Number.parseFloat(style.borderTopWidth) >= 1 && style.borderTopStyle !== 'none' ? contrast(parts(style.borderTopColor), area(one)) : 1)
          if (seen < least.mark) all.push(`a mark is gone: ${pseudo} of ${name(one)}`)
        } else if (Math.max(contrast(area(one), area(one.parentElement)), line(one)) < least.mark) all.push(`a mark is gone: ${name(one)}`)
      }
      for (const one of document.querySelectorAll(':is([aria-current]:not([aria-current="false"]), [aria-selected="true"], [aria-pressed="true"], [aria-checked="true"], [data-state="checked"])')) {
        if (!isSeen(one)) continue
        const drawn = [one, ...one.querySelectorAll('*')]
        // a thing that is chosen shows it with its area, a line around it, or a tick in it
        // a part of a drawing has its line in the drawing: in the colour of the theme for what is chosen, since each part has one in the colour of the words
        const isDrawnChosen = (part: Element) => { const { stroke, strokeWidth, fill } = getComputedStyle(part); return part instanceof SVGGeometryElement && (fill === highlight || (stroke === highlight && Number.parseFloat(strokeWidth) >= 2)) }
        if (!drawn.some((part) => isDrawnChosen(part) || Math.max(contrast(area(part), area(one.parentElement)), line(part)) >= least.mark) && !one.querySelector('svg')) all.push(`does not look chosen: ${name(one)}`)
      }
      for (const text of (function* () { const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (walk.nextNode()) yield walk.currentNode })()) {
        const one = text.parentElement!
        // the words that can be chosen on a page of a PDF file are clear: its picture, which is below them, shows them
        if (!text.textContent!.trim() || one.closest('svg, script, style, noscript, .sr-only, .textLayer, [aria-disabled="true"], :disabled') || !isSeen(one)) continue
        const style = getComputedStyle(one)
        // unless it is told not to, the browser puts a box in the colour of the page behind the words
        const behind = style.forcedColorAdjust === 'none' ? area(one) : sheet
        const seen = contrast(over(parts(style.color), behind), behind)
        if (seen < least.words) all.push(`words cannot be read (${seen.toFixed(1)}): ${name(one)}`)
      }
      for (const one of document.querySelectorAll('svg :is(path, line, rect, circle, polyline, polygon, ellipse, text)')) {
        if (one.closest('[aria-disabled="true"], :disabled, defs, marker, clipPath, mask') || !isSeen(one)) continue
        const style = getComputedStyle(one)
        const behind = area(one.closest('svg'))
        const drawn = [style.stroke, style.fill].filter((color) => color !== 'none' && !color.startsWith('url') && parts(color)[3]! > 0)
        if (drawn.length > 0 && Math.max(...drawn.map((color) => contrast(over(parts(color), behind), behind))) < least.mark) all.push(`a sign cannot be seen: ${one.tagName} in ${name(one.closest('svg')!.parentElement!)}`)
      }
      return all
    })
    if (stops === 0) return [...new Set(lost)]
    await page.evaluate(() => document.querySelector<HTMLElement>('#main, main')?.focus({ preventScroll: true }))
    for (let stop = 0; stop < stops; stop++) {
      await page.keyboard.press('Tab')
      const now = await page.evaluate(() => {
        const { parts, over, contrast, area, name, highlightNow } = (window as InPage).contrastTheme
        const one = document.activeElement
        if (!one || one === document.body || one.tagName === 'IFRAME') return null
        // the caret, and the part of a date that is written, say it themselves
        if (one.matches('[contenteditable="true"], input:is([type="date"], [type="time"], [type="datetime-local"], [type="month"], [type="week"])')) return ''
        const least = Math.min(3, contrast(parts('Highlight'), area(null)))
        const highlight = highlightNow()
        const seen = (at: Element | null): number => {
          if (!at) return 1
          const style = getComputedStyle(at)
          if (at.closest('svg')) return contrast(over(parts(style.stroke === 'none' ? 'transparent' : style.stroke), area(null)), area(null)) >= least && style.stroke === highlight ? least : 1
          // inside a filled area the line has the colour of the words
          const around = Number.parseFloat(style.outlineOffset) < -2 ? area(at) : area(at.parentElement)
          return style.outlineStyle === 'none' || Number.parseFloat(style.outlineWidth) < 1 ? 1 : contrast(over(parts(style.outlineColor), around), around)
        }
        // the line may be around the box that a hidden field stands for, or around the card with the field in it
        const isMarked = ['::before', '::after'].some((pseudo) => { const style = getComputedStyle(one, pseudo); return style.content !== 'none' && (style.backgroundColor === highlight || style.outlineColor === highlight && style.outlineStyle !== 'none') })
        if (isMarked) return ''
        const places: (Element | null)[] = [one, one.nextElementSibling, ...(function* () { for (let at = one.parentElement, n = 0; at && n < 4; at = at.parentElement, n++) yield at })(), ...one.querySelectorAll('*')]
        return places.some((at) => seen(at) >= least) ? '' : `the focus is not seen: ${name(one)}`
      })
      if (now === null) break
      if (now) lost.push(now)
    }
    return [...new Set(lost)]
  } finally {
    await page.emulateMedia({ forcedColors: null })
    if (stops > 0) await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  }
}

type InPage = typeof window & {
  contrastTheme: {
    parts(color: string): number[]
    over(top: number[], under: number[]): number[]
    contrast(one: number[], other: number[]): number
    area(one: Element | null): number[]
    line(one: Element): number
    isSeen(one: Element): boolean
    name(one: Element): string
    highlightNow(): string
    marks: { one: Element; pseudo?: string }[]
  }
}
