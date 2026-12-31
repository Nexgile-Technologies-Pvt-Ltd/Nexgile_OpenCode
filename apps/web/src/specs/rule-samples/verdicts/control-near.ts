/** Where the focus goes after a decision in the list of verdicts (EAS-6). */

/**
 * What can be pressed in this row, or in the one that stands in its place now. Nothing yet while its buttons are locked, as they
 * are until the page draws the end of the request: the focus waits for them, and goes to `heading` only when there is nothing to press.
 */
export function controlNear(list: HTMLElement | null, rowId: string, at: number, heading: HTMLElement | null): HTMLElement | null {
  const rows = [...(list?.querySelectorAll<HTMLElement>('[data-verdict-row]') ?? [])]
  const row = rows.find((r) => r.dataset.verdictRow === rowId) ?? rows[Math.min(Math.max(at, 0), rows.length - 1)]
  const controls = [...(row?.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('select, button') ?? [])]
  return controls.find((c) => !c.disabled) ?? (controls.length > 0 ? null : heading)
}
