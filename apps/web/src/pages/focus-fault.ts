/**
 * Puts the keyboard into a field that is wrong and brings the words under it into view with it. Chromium and Firefox scroll further than to the field
 * where a page asks for room below it (`scroll-margin`); Safari scrolls to the field alone, and nobody saw there what was wrong with it.
 */
export function focusFault(field: HTMLElement | null | undefined): void {
  field?.focus()
  const last = field?.getAttribute('aria-describedby')?.trim().split(/\s+/).at(-1)
  if (last) document.getElementById(last)?.scrollIntoView({ block: 'nearest' })
}
