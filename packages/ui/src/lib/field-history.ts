/**
 * What one person types is not offered to the next. A browser remembers what was sent out of a field, by the name of the field, and proposes it in every field of this name, whoever
 * sits there: on a computer that five people use in a day, the search of a list offers the names of customers that the one before looked for. Names made by React are worse still,
 * because the same one stands on another page for something else. So a field about which nobody has decided anything says `autocomplete="off"`, before the first letter is typed. One that
 * wants to be filled, such as for an email address or a code, says so itself, and stays as it is. What somebody writes into a field of several lines is remembered by no browser.
 *
 * It is done when a field gets the focus, and not in each of a thousand places: a field of a library has it too, and one that is written tomorrow.
 */

const quiet = (field: unknown): void => {
  if (field instanceof HTMLInputElement && !field.hasAttribute('autocomplete')) field.autocomplete = 'off'
}

export function installFieldHistory(): () => void {
  const over = new AbortController()
  // the first field of a page can have the focus before this is there
  quiet(document.activeElement)
  // the path: a field inside of another component's own tree is not the target out here
  document.addEventListener('focusin', (event) => quiet(event.composedPath()[0]), { capture: true, signal: over.signal })
  return () => over.abort()
}
