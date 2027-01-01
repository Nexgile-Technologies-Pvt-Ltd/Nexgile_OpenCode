/**
 * Gives an element what it is and what it is called. The words for whoever does not see the page go on it as attributes: Firefox knows `ariaLabel`
 * and `role` of an element only since 119, and a button with a picture would have no name there.
 */
export function put<Made extends Element>(made: Made, set: object): Made {
  for (const [name, value] of Object.entries(set)) {
    if (name === 'role' || name.startsWith('aria')) made.setAttribute(name.replace(/^aria/, 'aria-').toLowerCase(), String(value))
    else Object.assign(made, { [name]: value })
  }
  return made
}
