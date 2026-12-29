/**
 * The rule of Safari on a Mac that no engine of Playwright has on Linux (`isMouseFocusable` in WebKit: `HTMLFormControlElement.cpp`,
 * `HTMLAnchorElement.cpp`): a press with the mouse gives a button, a tick box or a link no focus unless it has a `tabindex` of its own. The
 * nearest thing around it that takes the focus gets it, or nothing has it. Runs in the page: `page.addInitScript(pressLikeSafariOnAMac)`.
 */
export function pressLikeSafariOnAMac(): void {
  const bare = 'button, a[href], input:is([type="button"], [type="submit"], [type="reset"], [type="image"], [type="checkbox"], [type="radio"], [type="file"], [type="range"], [type="color"])'
  const takes = '[tabindex], select, textarea, input, [contenteditable=""], [contenteditable="true"], summary, iframe, audio[controls], video[controls]'
  const isBare = (element: Element) => element.matches(bare) && !element.hasAttribute('tabindex')
  // The page's own handlers come first: they may give it a `tabindex`, or hold the press back
  window.addEventListener('mousedown', (event) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return
    const pressed = event.target.closest(`${bare}, ${takes}`)
    if (!pressed || !isBare(pressed)) return
    let around = pressed.parentElement
    while (around && (!around.matches(takes) || isBare(around) || around.matches(':disabled'))) around = around.parentElement
    const settle = () => {
      if (around) around.focus({ preventScroll: true })
      else if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur()
    }
    // What can be dragged needs the browser's own press; its focus goes in the next moment
    if (event.target.closest('[draggable="true"], a[href]:not([draggable="false"])')) return void setTimeout(settle)
    event.preventDefault()
    settle()
  })
  // The words beside a tick box give it none either
  window.addEventListener('click', (event) => {
    const box = event.target instanceof Element ? event.target.closest('label')?.control : null
    if (!box || event.target === box || !isBare(box)) return
    setTimeout(() => { if (document.activeElement === box) box.blur() })
  })
}
