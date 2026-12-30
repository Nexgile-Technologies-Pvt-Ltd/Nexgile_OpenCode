/** What somebody writes in a sheet and has not made a version of. It stays when the pane is closed, so it stands apart from the pane, which a page loads only when it is opened. */
import type { CellChange } from '@nexgile/agent-spec/sheets'

export interface Draft { title: string; text: string | null; cells: CellChange[] }
export const drafts = new Map<string, Draft>()
/** With which version somebody compares: a larger window shows the same. */
export const comparing = new Map<string, number>()

/** The versions from this one on have other numbers now, because another one came before them. What somebody writes in one of them goes along. */
export function renumbered(id: string, from: number, by: number): void {
  for (const kept of [drafts, comparing] as Array<Map<string, unknown>>) {
    const moved = [...kept].filter(([key]) => key.startsWith(`${id} `) && Number(key.slice(id.length + 1)) >= from)
    for (const [key] of moved) kept.delete(key)
    for (const [key, what] of moved) kept.set(`${id} ${Number(key.slice(id.length + 1)) + by}`, what)
  }
}
/** Whether somebody has changed something in it and not saved it. */
export const hasUnsaved = (id: string): boolean => [...drafts.keys()].some((key) => key.startsWith(`${id} `))
