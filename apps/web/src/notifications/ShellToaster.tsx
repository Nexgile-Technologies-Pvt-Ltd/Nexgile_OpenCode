/**
 * The toasts of the shell's own pages (WEB-15 step 5: a new notification, a failed read or save). The workspace page
 * shows them with the shared app's `Toaster`; both use the same sonner (`@/lib/host-toast`). Light or dark follows
 * the page's `dark` class.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert } from 'lucide-react'
import { toast, Toaster } from '@/lib/host-toast'
import { watchToastFocus } from '@/lib/toast-focus'
import { connectRequestToasts } from './request-toasts'

function isDark(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
}

export default function ShellToaster() {
  const { t } = useTranslation()
  const [dark, setDark] = useState(isDark)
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
      position="bottom-right"
      closeButton
      icons={{ error: <CircleAlert aria-hidden="true" /> }}
      toastOptions={{ closeButtonAriaLabel: t('common.dismiss') }}
    />
  )
}
