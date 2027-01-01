/**
 * Whoever opens something and goes back finds the page as they left it. The browser brings them to the place where they were, and the lists know how long they
 * were (`state/use-opened.ts`). Here: what was unfolded is so again, after a reload too, a part that comes late is waited for, and the keyboard goes on at the
 * link that was pressed, also when it comes late too, or when both are the same page with another question.
 */
import { isFocusLost } from '@nexgile/ui/focus-soon'
import type { Address } from '../state/address.ts'
import { linksTo } from './links-to.ts'

const NAME = 'folds'
/** What has not come by then is no part of coming back any more. */
const COMES_WITHIN_MS = 30_000
const ACTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
/** Alt and an arrow, or a button at the side of the mouse: the person goes back, and does nothing on the page. */
const goesBack = (event: Event): boolean => (event instanceof KeyboardEvent ? event.altKey || event.metaKey : event instanceof MouseEvent && event.button > 2)

/** A form begins anew, and a menu lies over the page: nobody who comes back wants to see it open. */
const isOfPage = (fold: HTMLDetailsElement): boolean => !fold.closest('form, dialog, [role="dialog"]') && [...fold.children].every((part) => getComputedStyle(part).position !== 'absolute')

/** A fold by its words, of which only a sum is kept, and by its number among those that say the same. "3 more" is the one that was "2 more". */
function folds(): Map<string, HTMLDetailsElement> {
  const [found, count] = [new Map<string, HTMLDetailsElement>(), new Map<number, number>()]
  for (const fold of document.querySelectorAll<HTMLDetailsElement>('main details')) {
    let sum = 0
    for (const sign of (fold.querySelector('summary')?.textContent ?? '').replace(/\d+/g, '').slice(0, 200)) sum = (sum * 31 + sign.codePointAt(0)!) | 0
    const number = count.get(sum) ?? 0
    count.set(sum, number + 1)
    found.set(`${sum}:${number}`, fold)
  }
  return found
}

export function watchComingBack(address: Address): void {
  /** Its words can be others once it is open. */
  const names = new WeakMap<HTMLDetailsElement, string>()
  let end = (): void => {}

  // A press, and the keys on it, which are a click too: what is open from the beginning is not the person's
  document.addEventListener('click', ({ target, defaultPrevented }) => {
    const pressed = (target as Element).closest('summary, a, button, input')
    const fold = pressed?.parentElement
    if (defaultPrevented || !pressed?.matches('summary') || !(fold instanceof HTMLDetailsElement) || !fold.closest('main') || !isOfPage(fold)) return
    const name = names.get(fold) ?? [...folds()].find(([, one]) => one === fold)![0]
    names.set(fold, name)
    // the browser turns it after everybody has heard of the press
    address.keep(NAME, { ...(address.kept(NAME) as object | undefined), [name]: !fold.open })
  })

  const comeBack = (): void => {
    end()
    const wanted = new Map(Object.entries((address.kept(NAME) ?? {}) as Record<string, boolean>))
    const { cameBackFrom: href, cameBackBy: nth } = address
    // a conversation knows better: what was read there (chat/pages/TalkView.tsx)
    let down = href === null || address.kept('reading') ? 0 : Number(address.kept('down') ?? 0)
    if (wanted.size === 0 && href === null) return
    const put = (): void => {
      if (wanted.size > 0) {
        for (const [name, fold] of folds()) {
          const isOpen = wanted.get(name)
          if (isOpen === undefined || !isOfPage(fold)) continue
          wanted.delete(name)
          names.set(fold, name)
          fold.open = isOpen
        }
      }
      if (down > 0) {
        const most = document.documentElement.scrollHeight - innerHeight
        if (scrollY < Math.min(down, most) - 1) scrollTo(0, Math.min(down, most))
        if (most >= down) down = 0
      }
      // A page that comes gives the focus to its heading, and a part that is read again loses it, also a second time
      if (href !== null && (isFocusLost() || document.activeElement?.matches('main h1'))) {
        const links = linksTo(href)
        ;(links[nth] ?? links[0])?.focus({ preventScroll: true })
      }
    }
    const watch = new MutationObserver(put)
    const timer = setTimeout(() => end(), COMES_WITHIN_MS)
    const onAct = (event: Event): void => void (goesBack(event) || end())
    end = () => {
      end = () => {}
      clearTimeout(timer)
      watch.disconnect()
      for (const name of ACTS) removeEventListener(name, onAct, true)
    }
    watch.observe(document.body, { childList: true, subtree: true })
    for (const name of ACTS) addEventListener(name, onAct, true)
    // the page before still stands there, until the next one is drawn
    requestAnimationFrame(put)
  }
  address.subscribe(comeBack)
  comeBack()
}
