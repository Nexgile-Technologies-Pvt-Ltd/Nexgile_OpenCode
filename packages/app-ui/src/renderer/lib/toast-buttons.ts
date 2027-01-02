/**
 * Of several notices each can have the same button: "View, button. View, button. Dismiss, button." Whoever sees them knows which notice a button belongs to, and
 * whoever goes through the page by its buttons hears the words of that notice after the name of the button. The notices' library gives no place to say so.
 */
import { useEffect } from 'react'
import { useSonner } from 'sonner'

let count = 0

export function describeToastButtons(page: ParentNode = document): void {
  for (const notice of page.querySelectorAll('[data-sonner-toast]')) {
    const words = notice.querySelector('[data-content]')
    if (!words) continue
    words.id ||= `notice-words-${(count += 1)}`
    for (const button of notice.querySelectorAll('button')) {
      if (!words.contains(button) && !button.hasAttribute('aria-describedby')) button.setAttribute('aria-describedby', words.id)
    }
  }
}

/** For the one place of an application that shows the notices. */
export function useToastButtons(): void {
  const { toasts } = useSonner()
  useEffect(() => {
    // the library draws a notice by itself, a moment after it has told of it
    const frame = requestAnimationFrame(() => describeToastButtons())
    const late = setTimeout(describeToastButtons, 300)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(late)
    }
  }, [toasts])
}
