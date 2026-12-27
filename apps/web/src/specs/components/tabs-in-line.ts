/** Which of a project's tabs stand in the header's line; the others are under **More**. */

/** More than this many places in a row are not read any more, however wide the window is. */
const MOST = 9
/** CSS pixels at the usual text size, matching the icon tabs in project-frame.css. */
const LETTER = 7.5
const AROUND = 46 // icon, label gap, horizontal padding and space between tabs
const FRAME = 10 // outer padding and border
const MORE = 80 // includes the separator and chevron

/** The first tabs that fit into `width`. The page that is open is always among them, at the end when it comes from More. */
export function tabsInLine<T extends { id: string; label: string }>(tabs: readonly T[], current: string | null, width: number | null): T[] {
  if (width === null) return [...tabs]
  const wide = (tab: T) => tab.label.length * LETTER + AROUND
  const available = width - FRAME
  if (tabs.length <= MOST && tabs.reduce((sum, tab) => sum + wide(tab), 0) <= available) return [...tabs]
  const open = tabs.find(tab => tab.id === current)
  let room = available - MORE - (open ? wide(open) : 0)
  let places = MOST - (open ? 1 : 0)
  const shown: T[] = []
  for (const tab of tabs) {
    if (tab === open) {
      shown.push(tab)
      continue
    }
    room -= wide(tab)
    places -= 1
    if (room < 0 || places < 0) break
    shown.push(tab)
  }
  if (open && !shown.includes(open)) shown.push(open)
  // on the narrowest window one place is better than none
  return shown.length > 0 ? shown : tabs.slice(0, 1)
}
