/**
 * What of the page bar (`PageBar.tsx`) stands in its line, and what goes into its menu (UIK-1). Pure: the bar measures how
 * wide its parts are and asks here, so that nothing depends on the width of the window (the agent panel takes some of it).
 *
 * What does not fit leaves in this order: the fact, the people, the second button, the first button, and last what happened on the page
 * (`chip`); the main button of the page counts as the first, wherever in the line it stands. The name and the state never leave; they are cut, and then the
 * menu says them whole.
 *
 * Marks (DPH-6) are short facts that can be pressed. After the fact they take their short words, one after the other from the
 * front; then the second button leaves, then the marks but for the last one, which says what is open, and only then the people: that somebody
 * else writes here now is the first thing to know. Where the
 * others made room, they have all their words again.
 */

/** In CSS pixels, each part as wide as it would like to be; 0 for a part that the page does not have. */
export interface BarWidths {
  /** Inside the bar's padding. */
  room: number
  gap: number
  title: number
  /** What never leaves beside the name: the (i) that explains the word of the page, and the steps through a list. */
  word?: number
  state: number
  /** How wide the state may be; without it `STATE_MAX`. */
  stateMax?: number
  fact: number
  /** In the order of the line, with all their words and with the short ones. */
  marks?: ReadonlyArray<{ whole: number; short: number }>
  people: number
  /** What happened on the page and waits for an answer (SOU-3). */
  chip?: number
  /** In the order of `mainFirst`: the last leaves first. */
  actions: readonly number[]
  /** The three dots. */
  menu: number
  /** How large a person has set the letters of the browser; 1 is 16 pixels. The parts are measured with it, their limits are not. */
  letters?: number
}

export interface BarFit {
  title: 'whole' | 'cut'
  state: 'whole' | 'cut'
  fact: 'whole' | 'cut' | 'hidden'
  /** One for each mark, in the order of the line. */
  marks: ReadonlyArray<'whole' | 'short' | 'hidden'>
  people: boolean
  chip: boolean
  /** How many of the buttons stand in the line. */
  actions: number
  menu: boolean
}

/** These three are for letters of 16 pixels: page-bar.css has them in `rem`. The name is cut below this only when nothing else is left to go. */
export const TITLE_MIN = 120
/** A name longer than this share of the bar does not push the other parts out. */
const TITLE_SHARE = 0.4
/** A fact shorter than this says nothing: it goes into the menu. */
export const FACT_MIN = 96
/** The longest state (`Waiting for approval`) stands whole where there is room. */
export const STATE_MAX = 176
/** For a state that says how far something is (`The agent writes here, 9 of 14 requirements`): cut, it would lose the number. */
export const LONG_STATE_MAX = 320

/** Everything in the line: what the page draws before it could measure. */
/** The buttons as they are kept: the main one longest, the others in the order of the line. */
export const mainFirst = <T,>(buttons: readonly T[], isMain: (button: T) => boolean): T[] => [...buttons.filter(isMain), ...buttons.filter(button => !isMain(button))]

export const wholeBar = (actions: number, hasMenu: boolean, marks = 0): BarFit => ({ title: 'whole', state: 'whole', fact: 'whole', marks: Array.from({ length: marks }, () => 'whole' as const), people: true, chip: true, actions, menu: hasMenu })

export function fitBar(widths: BarWidths, hasMenu: boolean): BarFit {
  const fit = fitWith(widths, hasMenu)
  // What was cut or left the line is read in the menu, so there is one now, and it takes room too
  return hasMenu || isWhole(fit, widths) ? fit : fitWith(widths, true)
}

const isWhole = (fit: BarFit, { actions }: BarWidths) => fit.title === 'whole' && fit.state === 'whole' && fit.fact === 'whole' && fit.people && fit.chip && fit.actions === actions.length && fit.marks.every((mark) => mark !== 'hidden')

function fitWith({ room, gap, title, word = 0, state, fact, people, chip = 0, actions, menu, letters = 1, stateMax: longest = STATE_MAX, marks: given = [] }: BarWidths, hasMenu: boolean): BarFit {
  const [titleMin, factMin, stateMax] = [TITLE_MIN * letters, FACT_MIN * letters, longest * letters]
  const beside = (width: number) => (width > 0 ? width + gap : 0)
  const stateRoom = Math.min(state, stateMax)
  /** What stands beside the name when these parts are in the line. */
  const others = (withPeople: boolean, buttons: number) =>
    beside(word) + beside(stateRoom) + given.reduce((sum, mark, i) => sum + (marks[i] === 'hidden' ? 0 : beside(mark[marks[i]!])), 0) + (withPeople ? beside(people) : 0) + (withChip ? beside(chip) : 0) + actions.slice(0, buttons).reduce((sum, width) => sum + beside(width), 0) + (hasMenu ? beside(menu) : 0)
  const titleRoom = Math.min(title, Math.max(titleMin, room * TITLE_SHARE))
  const factRoom = beside(Math.min(fact, factMin))

  const marks: Array<BarFit['marks'][number]> = given.map(() => 'whole')
  let withFact = fact > 0
  let withPeople = people > 0
  let withChip = chip > 0
  let buttons = actions.length
  const isTooMuch = () => titleRoom + (withFact ? factRoom : 0) + others(withPeople, buttons) > room
  if (isTooMuch()) withFact = false
  given.forEach((_, i) => isTooMuch() && (marks[i] = 'short'))
  while (isTooMuch() && buttons > 1 && given.length > 0) buttons -= 1
  given.forEach((_, i) => i < given.length - 1 && isTooMuch() && (marks[i] = 'hidden'))
  if (isTooMuch()) withPeople = false
  if (isTooMuch() && marks.length > 0) marks[marks.length - 1] = 'hidden'
  while (isTooMuch() && buttons > 0) buttons -= 1
  if (isTooMuch()) withChip = false
  // what left may have made room for all the words again, the last mark first; the name is not cut for them
  for (let i = marks.length - 1; i >= 0; i--) {
    if (marks[i] !== 'short') continue
    marks[i] = 'whole'
    if (title + (withFact ? factRoom : 0) + others(withPeople, buttons) > room) marks[i] = 'short'
  }

  const left = room - others(withPeople, buttons)
  const isTitleWhole = title + (withFact ? factRoom : 0) <= left
  return {
    title: isTitleWhole ? 'whole' : 'cut',
    state: state <= stateMax && left >= Math.min(title, titleMin) ? 'whole' : 'cut',
    fact: fact === 0 ? 'whole' : !withFact ? 'hidden' : fact <= factMin || title + beside(fact) <= left ? 'whole' : 'cut',
    marks,
    people: withPeople || people === 0,
    chip: withChip || chip === 0,
    actions: buttons,
    menu: hasMenu,
  }
}
