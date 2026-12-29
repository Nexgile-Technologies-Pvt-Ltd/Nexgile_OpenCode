/**
 * The toasts of the shell's own pages (WEB-15 step 5: a new notification, a failed read or save). The workspace page
 * shows them with the shared app's `Toaster`; both use the same sonner (`@/lib/host-toast`). Light or dark follows
 * the page's `dark` class.
 *
 * A notice comes at the lower right. Where the box in which the person writes to an agent stands there, or the foot of the map with **Download**,
 * it comes at the top, in the middle: over the box it hid the words and **Send**, a press on Send opened what the notice is about, and it
 * stayed as long as the pointer was there. At the upper right it hid the cards over the chat, which say what comes next (QAL-1).
 */
import { useEffect, useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert } from 'lucide-react'
import { toast, Toaster, useSonner } from '@/lib/host-toast'
import { watchToastFocus } from '@/lib/toast-focus'
import { connectRequestToasts } from './request-toasts'
import './toast-place.css'

function isDark(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
}

/** The chat of Specs, and that of Studio; the foot of the map of what is connected, which saves it as evidence (specs/connections/EvidenceBar.tsx). */
const BOXES = '[data-chat-form], [data-assistant-form], [data-connections-evidence]'
/** What three notices take of the lower right corner, in pixels. */
const CORNER = { width: 400, height: 300 }
/** Below the header, and the tabs of a side panel or the bar of a page under it. */
const BELOW_TABS = { top: 112 }

function isBoxInCorner(): boolean {
  return [...document.querySelectorAll(BOXES)].some((box) => {
    const { right, bottom } = box.getBoundingClientRect()
    return box.checkVisibility() && right > window.innerWidth - CORNER.width && bottom > window.innerHeight - CORNER.height
  })
}

/** Where the notices of now stand. It is looked up as one comes or goes, and as the person goes into a field. */
function useAboveBox(): boolean {
  const { toasts } = useSonner()
  const [isAbove, setIsAbove] = useState(false)
  useLayoutEffect(() => {
    if (toasts.length === 0) return
    const look = () => setIsAbove(isBoxInCorner())
    look()
    document.addEventListener('focusin', look)
    return () => document.removeEventListener('focusin', look)
  }, [toasts])
  return isAbove
}

export default function ShellToaster() {
  const { t } = useTranslation()
  const [dark, setDark] = useState(isDark)
  const isAboveBox = useAboveBox()
  useEffect(() => connectRequestToasts(toast), [])
  useEffect(() => watchToastFocus(), [])
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(isDark()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])
  return (
    <Toaster
      theme={dark ? 'dark' : 'light'}
      position={isAboveBox ? 'top-center' : 'bottom-right'}
      {...(isAboveBox ? { offset: BELOW_TABS, mobileOffset: BELOW_TABS } : {})}
      closeButton
      icons={{ error: <CircleAlert aria-hidden="true" /> }}
      toastOptions={{ closeButtonAriaLabel: t('common.dismiss') }}
    />
  )
}
