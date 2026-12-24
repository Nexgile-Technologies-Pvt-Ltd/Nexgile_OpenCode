/**
 * Keeps an editor group's tab strip on the selected tab. The strip scrolls when its tabs do not fit, so a file opened from
 * the Explorer gets a tab outside of what is shown; and an arrow key on a tab selects the next one, which must then have
 * the keyboard, or the next press starts from the old tab again and never gets further.
 */
export function followSelectedTab(strip: Element | null, focused: Element | null): void {
  const tab = strip?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
  if (!strip || !tab) return
  // The whole tab, with its close button
  const whole = tab.closest('[data-tab-id]') ?? tab
  whole.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  if (focused && focused !== tab && focused.getAttribute('role') === 'tab' && strip.contains(focused)) tab.focus({ preventScroll: true })
}
