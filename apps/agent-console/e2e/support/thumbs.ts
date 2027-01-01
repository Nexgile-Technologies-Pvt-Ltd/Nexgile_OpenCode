/** Whether a thumb finds what can be pressed on a phone: 24 by 24 pixels at least, as WCAG 2.2 asks (2.5.8). */
import { expect, type Page } from '@playwright/test'

/** What is smaller. A link in the middle of a sentence may be as high as its line, and what belongs to a label is as large as both together. */
const tooSmall = (): string[] => {
  if (innerWidth > 480) return []
  const LEAST = 23.5
  const isForEarsOnly = (box: Element | null): boolean => box !== null && (getComputedStyle(box).clipPath === 'inset(50%)' || isForEarsOnly(box.parentElement))
  const found: string[] = []
  // a window that is only narrow has a mouse: what the page does for a finger holds while this looks
  const forFingers = (rules: CSSRuleList): string => [...rules].map((rule) => {
    if (rule instanceof CSSMediaRule && /pointer:\s*coarse/.test(rule.conditionText)) return [...rule.cssRules].map(({ cssText }) => cssText).join('\n')
    const inside = 'cssRules' in rule ? forFingers(rule.cssRules as CSSRuleList) : ''
    if (inside === '') return ''
    if (rule instanceof CSSStyleRule) return `${rule.selectorText} { ${inside} }`
    return rule instanceof CSSLayerBlockRule && rule.name ? `@layer ${rule.name} { ${inside} }` : inside
  }).join('\n')
  const touched = new CSSStyleSheet()
  touched.replaceSync([...document.styleSheets].map((sheet) => { try { return forFingers(sheet.cssRules) } catch { return '' } }).join('\n'))
  document.adoptedStyleSheets.push(touched)
  for (const one of document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary, [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=option], [role=menuitem]')) {
    if (!one.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || isForEarsOnly(one)) continue
    const boxes = [one, ...((one as HTMLInputElement).labels ?? [])].map((part) => part.getBoundingClientRect()).filter(({ width, height }) => width > 0 && height > 0)
    if (boxes.length === 0) continue
    let width = Math.max(...boxes.map(({ right }) => right)) - Math.min(...boxes.map(({ left }) => left))
    let height = Math.max(...boxes.map(({ bottom }) => bottom)) - Math.min(...boxes.map(({ top }) => top))
    // a link that lies over its whole row does it with something drawn before or after it, and so do the words of a box
    for (const drawer of [one, ...((one as HTMLInputElement).labels ?? [])]) for (const part of ['::before', '::after']) {
      const drawn = getComputedStyle(drawer, part)
      if (drawn.content === 'none' || drawn.position !== 'absolute') continue
      width = Math.max(width, Number.parseFloat(drawn.width) || 0)
      height = Math.max(height, Number.parseFloat(drawn.height) || 0)
    }
    // a link of two letters is as wide as they are
    if (height >= LEAST && (width >= LEAST || one.tagName === 'A')) continue
    if (one.tagName === 'A') {
      let around: Element | null = one
      while (around.parentElement && getComputedStyle(around).display.startsWith('inline')) around = around.parentElement
      if ((around?.textContent.trim().length ?? 0) - one.textContent.trim().length > 3) continue
    }
    const name = one.getAttribute('aria-label') ?? (one as HTMLInputElement).labels?.[0]?.textContent ?? one.textContent
    found.push(`${one.tagName.toLowerCase()}${one.getAttribute('type') ? `[${one.getAttribute('type')}]` : ''} "${name.trim().slice(0, 50)}" ${Math.round(width)}x${Math.round(height)} .${(one.getAttribute('class') ?? '').slice(0, 90)}`)
  }
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== touched)
  return [...new Set(found)].slice(0, 40)
}

/** On a phone. A mouse hits less, and a list for a mouse has more in it. */
export async function expectRoomForThumbs(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(tooSmall), 'a thumb finds each button, each field and each link that stands alone').toEqual([])
}
