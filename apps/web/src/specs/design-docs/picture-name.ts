/** The name of a saved picture of a diagram says of which page it is and what stands over it: twelve of them called `diagram.png` say nothing. */
import { fileTitle } from '@nexgile/spec-model/spec-names'
import { outOfItsPlace } from '@nexgile/ui/from-right'

const HEADING = 'h1, h2, h3, h4, h5, h6'
/** Where the text ends that a diagram belongs to. */
const TEXT = '[data-spec-editor-content], [data-chat-message], [role="dialog"], dialog, main, body'

/** The words of the nearest heading before this place, in the same text. */
export function headingOver(place: Element): string {
  for (let at: Element | null = place; at && !at.matches(TEXT); at = at.parentElement) {
    for (let before = at.previousElementSibling; before; before = before.previousElementSibling) {
      const words = (before.matches(HEADING) ? [before] : [...before.querySelectorAll(HEADING)]).map(heading => heading.textContent?.trim() ?? '')
      const last = words.findLast(Boolean)
      if (last) return last
    }
  }
  return ''
}

/** `dark-mode-toggle-design-sign-in.png`. `page`: the title of the window, of which the first part names the page. */
export function pictureName(place: Element | null, page: string = document.title): string {
  const of = fileTitle(outOfItsPlace(page).split(' · ')[0]!.replace(/^\(\d+\) /, ''))
  const over = place ? fileTitle(headingOver(place)) : ''
  return `${[of, over && !of.endsWith(over) ? over : 'diagram'].filter(Boolean).join('-')}.png`
}
