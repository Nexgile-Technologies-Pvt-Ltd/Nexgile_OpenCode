/** Tab moves on instead of indenting: a choice of the person for this browser. */
const TAB_KEY = 'nexgile.studio.codeTabMovesOn'
export function tabMoves(): boolean {
  try {
    return window.localStorage.getItem(TAB_KEY) === 'yes'
  } catch {
    return false
  }
}
export function keepTabMoves(moves: boolean): void {
  try {
    window.localStorage.setItem(TAB_KEY, moves ? 'yes' : 'no')
  } catch {
    // A browser that keeps nothing: the choice holds until the page is left
  }
}
