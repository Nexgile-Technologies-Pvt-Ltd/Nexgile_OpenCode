/**
 * Gives `element` the keyboard, also when a drawing has it. Firefox leaves the keyboard in a frame when an element of the page around it
 * asks for the focus that it had before: what a person types next would go into the drawing and be lost. So the window asks first.
 */
export function takeFocus(element: HTMLElement | null | undefined, options?: FocusOptions): void {
  if (!element) return
  if (document.activeElement?.tagName === 'IFRAME') window.focus()
  element.focus(options)
}
