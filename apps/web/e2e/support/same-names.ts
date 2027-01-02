/**
 * Two controls of one page that say the same: whoever lists the buttons of a page with a screen reader hears "Add, Add, Add", and who says
 * "click Add" is asked which (WCAG 2.4.6). One with a description of its own (`aria-describedby`), or in a group, a
 * toolbar, a form or a section with another name, is told apart. Links that say the same and lead to different places count too; in a table the first cell of
 * their row tells them apart, and in a tree the entry that they stand under.
 */
import type { Page } from '@playwright/test'

/** A screen reader says each of them that a control stands in, also the one around another: "Side 2, Kind of source, A web page". */
const GROUPS = 'fieldset, [role="group"], [role="radiogroup"], [role="toolbar"], :is(form, section):is([aria-label], [aria-labelledby])'
const CONTROLS = /^\s*- (button|switch|checkbox|combobox|textbox|searchbox|spinbutton|radio|tab|link) ("(?:[^"\\]|\\.)*")/

/** The names in `#main`, or in another part, that several controls have with nothing that tells them apart, such as `3 × button "Add"`. */
export async function sameNames(page: Page, part = '#main'): Promise<string[]> {
  const main = page.locator(part)
  const counts = new Map<string, { role: string; name: string; count: number }>()
  for (const line of (await main.ariaSnapshot()).split('\n')) {
    const [, role, quoted] = CONTROLS.exec(line) ?? []
    if (!role || !quoted) continue
    const one = counts.get(`${role} ${quoted}`) ?? { role, name: JSON.parse(quoted) as string, count: 0 }
    counts.set(`${role} ${quoted}`, { ...one, count: one.count + 1 })
  }
  const same: string[] = []
  for (const { role, name, count } of counts.values()) {
    if (count < 2) continue
    const told = await main.getByRole(role as 'button', { name, exact: true }).evaluateAll((all, GROUPS) => all.map((one) => {
      const words = (part: Element | null, by: string): string => (part?.getAttribute(by) ?? '').split(/\s+/).map((id) => (id && document.getElementById(id)?.textContent) || '').join(' ')
      const groups: string[] = []
      for (let up = one.parentElement?.closest(GROUPS); up; up = up.parentElement?.closest(GROUPS)) groups.push(words(up, 'aria-labelledby') || (up.getAttribute('aria-label') ?? up.querySelector(':scope > legend')?.textContent ?? ''))
      const row = one instanceof HTMLAnchorElement ? one.closest('tr')?.cells[0]?.textContent : null
      const entry = one instanceof HTMLAnchorElement && one.closest('[role="tree"]') ? one.href : null
      return { words: [words(one, 'aria-describedby'), one.getAttribute('aria-description'), ...groups, row, entry].join('|'), to: one instanceof HTMLAnchorElement ? one.href : null }
    }), GROUPS)
    // two links to one place are the same thing said twice
    const alike = Math.max(...told.map(({ words, to }, at) => told.filter((other, n) => other.words === words && (to === null || n === at || other.to !== to)).length))
    if (alike > 1) same.push(`${alike} × ${role} "${name}"`)
  }
  return same
}
