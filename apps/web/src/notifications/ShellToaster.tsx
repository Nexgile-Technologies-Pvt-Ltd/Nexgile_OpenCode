/**
 * The toasts of the shell's own pages (WEB-15 step 5: a new notification, a failed read or save). The workspace page
 * shows them with the shared app's `Toaster`; both use the same sonner (`@/lib/host-toast`). Light or dark follows
 * the page's `dark` class.
 *
 * A notice comes at the lower right, above what is pressed or written in at the foot there: the ways of a phone, the bar for chosen rows, the
 * buttons of a dialog (`free-place.ts`). Where the person writes to an agent it comes at the top, in the middle: over the box it hid the words and
 * **Send**, and above the box or at the upper right the cards that say what comes next (QAL-1).
 */
import { useEffect, useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert } from 'lucide-react'
import { toast, Toaster, useSonner } from '@/lib/host-toast'
import { useToastButtons } from '@/lib/toast-buttons'
import { useFocusInToasts, watchToastFocus } from '@/lib/toast-focus'
import { watchToastHover } from '@/lib/toast-hover'
import { COUNTED_HERE, useToastTimes } from '@/lib/toast-time'
import { freePlace, notePressed, NOTICES, type NoticePlace } from './free-place'
import { connectRequestToasts } from './request-toasts'
import './toast-place.css'

/** `scrollend`: a press on **Next change** slides the text to it. */
const LOOK_AT = ['focusin', 'click', 'keyup', 'scrollend'] as const

function isDark(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
}

/** Where the notices of now stand. It is looked up as one comes or goes, and as the person goes into a field, presses, types or scrolls. */
function usePlace(): NoticePlace | null {
  const { toasts } = useSonner()
  const [place, setPlace] = useState<NoticePlace | null>(null)
  const count = toasts.length
  useLayoutEffect(() => {
    if (count === 0) return
    let frame = 0
    const look = () => {
      const now = freePlace(count)
      setPlace((was) => (was?.isUpper === now.isUpper && was.edge === now.edge ? was : now))
    }
    // what a press opens is there a moment later, and so is a notice, as high as its text, and the pile that closes for the keyboard (`toast-hover.ts`)
    const lookLater = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => (frame = requestAnimationFrame(look)))
    }
    const lookSoon = ({ target }: Event) => {
      // whoever is in a notice reads it, and it would be drawn anew in the other place
      if (!(target instanceof Element && target.closest(NOTICES))) lookLater()
    }
    look()
    lookLater()
    for (const event of LOOK_AT) document.addEventListener(event, lookSoon, true)
    return () => {
      cancelAnimationFrame(frame)
      for (const event of LOOK_AT) document.removeEventListener(event, lookSoon, true)
    }
  }, [count])
  return place
}

export default function ShellToaster() {
  const { t } = useTranslation()
  const [dark, setDark] = useState(isDark)
  const place = usePlace()
  const offset = place && (place.isUpper ? { top: place.edge } : { bottom: place.edge })
  useToastTimes()
  useToastButtons()
  useEffect(() => connectRequestToasts(toast), [])
  useEffect(() => watchToastHover(), [])
  useEffect(() => watchToastFocus(), [])
  const isReadByKeyboard = useFocusInToasts()
  useEffect(() => {
    document.addEventListener('click', notePressed, true)
    return () => document.removeEventListener('click', notePressed, true)
  }, [])
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(isDark()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])
  return (
    <Toaster
      theme={dark ? 'dark' : 'light'}
      position={place?.isUpper ? 'top-center' : 'bottom-right'}
      {...(offset ? { offset, mobileOffset: offset } : {})}
      duration={COUNTED_HERE}
      expand={isReadByKeyboard}
      closeButton
      icons={{ error: <CircleAlert aria-hidden="true" /> }}
      toastOptions={{ closeButtonAriaLabel: t('common.dismiss') }}
    />
  )
}
