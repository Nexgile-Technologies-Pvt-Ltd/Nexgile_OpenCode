/**
 * What a page says by itself, such as an error or a count, is read out by a screen reader when it comes, and then no more. But while a dialog
 * or a menu is open, the page behind it is taken away from the screen reader. When it closes, everything that speaks is new to Chromium, and the
 * same error is read out once more, after every dialog.
 *
 * So what is behind a dialog is silent from then on, until other words come into it. It keeps its role, and whoever goes through the page finds
 * it as before.
 */
const SPEAKS = ':is([role="alert"], [role="status"], [role="log"], output, [aria-live]):not([aria-live="off"])'
/** On what is silent for this reason. */
export const BEHIND = 'data-behind'
/** What a dialog or a menu sets on the page around it. A `<dialog>` sets nothing. */
export const IS_BEHIND = '[aria-hidden="true"], [inert]'

/** For the whole page. Returns its end. */
export function silenceBehind(): () => void {
  /** What is silent, with the `aria-live` that it had. */
  const silent = new Map<Element, string | null>()
  const speak = (place: Element) => {
    const had = silent.get(place)
    silent.delete(place)
    place.removeAttribute(BEHIND)
    if (typeof had === 'string') place.setAttribute('aria-live', had)
    else place.removeAttribute('aria-live')
  }
  const words = new MutationObserver((records) => {
    for (const { target } of records) for (let at: Node | null = target; at; at = at.parentNode) if (at instanceof Element && silent.has(at)) speak(at)
  })
  const silence = (place: Element) => {
    if (!place.textContent?.trim()) return
    silent.set(place, place.getAttribute('aria-live'))
    place.setAttribute('aria-live', 'off')
    place.setAttribute(BEHIND, '')
    words.observe(place, { childList: true, subtree: true, characterData: true })
  }
  const dialogs = new MutationObserver((records) => {
    for (const { target } of records) {
      if (!(target instanceof Element)) continue
      if (target.matches('dialog:modal')) {
        document.querySelectorAll(SPEAKS).forEach((place) => {
          if (!target.contains(place)) silence(place)
        })
      } else if (target.matches(IS_BEHIND)) {
        if (target.matches(SPEAKS)) silence(target)
        target.querySelectorAll(SPEAKS).forEach(silence)
      }
    }
    for (const place of silent.keys()) if (!place.isConnected) silent.delete(place)
  })
  dialogs.observe(document.documentElement, { subtree: true, attributeFilter: ['aria-hidden', 'inert', 'open'] })
  return () => {
    dialogs.disconnect()
    words.disconnect()
    for (const place of [...silent.keys()]) speak(place)
  }
}
