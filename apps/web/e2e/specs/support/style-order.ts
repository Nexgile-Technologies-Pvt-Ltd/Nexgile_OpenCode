/**
 * What looks different on a page when its style files come in another order. Each part of the built app brings a file of its own with the first page
 * that needs it, and it stays until the tab is loaded again: so which of two files is the last one hangs on the way that somebody took. Two rules of
 * the same weight for the same thing, in two such files, then look right for one person and wrong for the next ("Tick all" was 28 instead of 44
 * pixels high on a phone, #2287).
 *
 * Only for the built app: the development server has one style for each source file, also for those that are always in the same order.
 */
import type { Page } from '@playwright/test'

/** What follows from the place and size of others, and the room of a scroll bar, would say the same mistake a hundred times. */
const PROPS = [
  'display', 'position', 'visibility', 'opacity', 'order', 'z-index', 'overflow-x', 'overflow-y', 'pointer-events', 'cursor', 'vertical-align',
  'color', 'background-color', 'background-image', 'box-shadow', 'fill', 'stroke',
  'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'text-decoration-line', 'text-overflow', 'white-space', 'word-break', 'overflow-wrap', 'list-style-type',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'border-top-style', 'border-bottom-style', 'border-top-color', 'border-bottom-color', 'border-top-left-radius', 'outline-style',
  'min-width', 'max-width', 'min-height', 'max-height', 'row-gap', 'column-gap', 'flex-grow', 'flex-shrink', 'flex-direction', 'flex-wrap', 'align-items', 'justify-content', 'scroll-margin-top',
] as const

/** `known`: the addresses of all style files that the walk has come across, in this window or in another one; the page's own are added. */
export async function looksDifferent(page: Page, known: Set<string>): Promise<string[]> {
  const { own, found } = await page.evaluate(async ({ props, known }) => {
    const kept = window as unknown as { __always?: string[]; __styles?: Map<string, CSSStyleSheet> }
    // the files that the page itself names come first, whatever somebody does, and right behind them that of the editor (`editor-styles.ts`)
    kept.__always ??= [...(await (await fetch('/')).text()).matchAll(/href="([^"]+\.css)"/g)].map(([, href]) => href!)
    const styles = (kept.__styles ??= new Map())
    const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].filter((link) => {
      const path = new URL(link.href).pathname
      return !kept.__always!.includes(path) && !path.startsWith('/assets/editor-')
    })
    const own = [...new Set(links.map((link) => new URL(link.href).pathname))]
    for (const path of new Set([...own, ...known])) {
      if (styles.has(path)) continue
      const style = new CSSStyleSheet()
      style.replaceSync(await (await fetch(path)).text())
      styles.set(path, style)
    }
    const others = [...styles.keys()].filter((path) => !own.includes(path))
    const still = new CSSStyleSheet()
    still.replaceSync('*, *::before, *::after { transition: none !important; animation: none !important }')

    // what is drawn before and after something too: a finger meets such an area around many a small button
    const all = [...document.querySelectorAll('body, body *')].filter((one) => one.checkVisibility() && !one.closest('svg *'))
      .flatMap((one) => ['', '::before', '::after'].map((part) => ({ one, part })))
    const look = () => all.map(({ one, part }) => {
      const style = getComputedStyle(one, part)
      if (part && style.content === 'none') return null
      // the font of the flags of countries stands before the same fonts as everywhere
      return [...props, ...(part && style.position === 'absolute' ? ['top', 'right', 'bottom', 'left'] : [])].map((prop) => [prop, style.getPropertyValue(prop).replace('"Twemoji Country Flags", ', '')] as const)
    })
    const withStyles = (order: readonly string[]) => {
      document.adoptedStyleSheets = [...order.map((path) => styles.get(path)!), still]
      return look()
    }
    const nameOf = ({ one, part }: { one: Element; part: string }): string => `${one.tagName.toLowerCase()}${[...one.attributes].filter(({ name }) => name.startsWith('data-')).slice(0, 2).map(({ name }) => `[${name}]`).join('')}.${(one.getAttribute('class') ?? '').slice(0, 60)}${part}`
    /** The rules of the files that say something about it, with the file of each. */
    const rulesOf = ({ one, part }: { one: Element; part: string }, prop: string): string[] => {
      // "padding-inline" and "padding" say it too
      const kind = /^(top|right|bottom|left)$/.test(prop) ? 'inset' : prop.split('-')[0]!
      const rules: string[] = []
      const go = (file: string, list: CSSRuleList) => {
        for (const rule of list) {
          if (rule instanceof CSSStyleRule) {
            const says = [...rule.style].filter((name) => name === prop || name.split('-')[0] === kind)
            const of = part && rule.selectorText.includes(part) ? rule.selectorText.replaceAll(part, '') : part ? null : rule.selectorText
            if (says.length > 0 && of && one.matches(of)) rules.push(`${file} ${rule.selectorText.slice(0, 120)} { ${says.slice(0, 4).map((name) => `${name}: ${rule.style.getPropertyValue(name)}`).join('; ')} }`)
          }
          if ('cssRules' in rule) go(file, (rule as CSSGroupingRule).cssRules)
        }
      }
      for (const [path, style] of styles) go(path.split('/').at(-1)!, style.cssRules)
      return rules
    }

    const before = document.adoptedStyleSheets
    const found = new Set<string>()
    for (const link of links) link.disabled = true
    try {
      const normal = withStyles(own)
      for (const order of [[...others, ...own.toReversed()], [...own, ...others]]) {
        withStyles(order).forEach((now, at) => {
          const was = new Map(normal[at])
          if ((now === null) !== (normal[at] === null)) found.add(`${nameOf(all[at]!)}: is there or not`)
          for (const [prop, value] of now ?? []) {
            if (normal[at] && value !== was.get(prop) && found.size < 40) found.add(`${nameOf(all[at]!)}: ${prop} ${was.get(prop)} or ${value}: ${rulesOf(all[at]!, prop).join(' | ') || 'from what is around it'}`)
          }
        })
      }
    } finally {
      for (const link of links) link.disabled = false
      document.adoptedStyleSheets = before
    }
    return { own, found: [...found] }
  }, { props: PROPS, known: [...known] })
  for (const path of own) known.add(path)
  return found
}
