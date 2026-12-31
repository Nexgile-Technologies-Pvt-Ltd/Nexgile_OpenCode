/** How wide the panel of the editor is beside the app, in CSS pixels (SHW-6). */

/** Narrower than this, the app and the editor do not stand beside each other: one of them fills the page. */
export const BOTH_FROM = 960
export const PANE_LEAST = 440
/** The app keeps at least this, a phone's width. */
export const APP_LEAST = 400
/** With this the app has its columns and the heading of a chat has its room. Below 768 it shows one column at a time, and what was open in the others closes. */
const APP_WHOLE = 800
const PANE_USUAL = 560
/** An editor that is narrower than this is wide enough only for somebody who made it so. */
const PANE_GOOD = 480

export const widest = (room: number): number => Math.max(PANE_LEAST, room - APP_LEAST)

/** `wish`: what the person dragged it to; null: at most half of the page, and an app that keeps its columns when there is room for both. */
export function paneWidth(room: number, wish: number | null): number {
  const left = room - APP_WHOLE
  const usual = left >= PANE_GOOD ? Math.min(room / 2, left) : PANE_USUAL
  return Math.round(Math.min(widest(room), Math.max(PANE_LEAST, wish ?? usual)))
}
