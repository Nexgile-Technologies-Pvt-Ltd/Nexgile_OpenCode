/**
 * How the shell carries WEB-15's notifications without growing its first load: the bell, the notification runtime
 * (stream, stores, alerts) and the shell's toaster load the first time someone is signed in.
 *
 * - `ShellNotificationBell`: the shell header's bell (`ShellApp`, and the workspace page's start-up frame).
 * - `TopBarNotificationBell`: the bell in the shared app's top bar (WEB-05's workspace page, `AppHost.topBarEnd`).
 * - `NotificationsRuntime`: starts the stream and alerts once signed in, stops them at sign-out (WEB-03's
 *   `signed-out`), and shows the shell's toaster on the shell's own pages (the shared app has its own).
 */
import { lazy, Suspense, useEffect } from 'react'
import { useKnownSession } from '../shell/session'

const Bell = lazy(() => import('./NotificationBell').then(module => ({ default: module.NotificationBell })))
const ShellToaster = lazy(() => import('./ShellToaster'))

export function ShellNotificationBell() {
  const snap = useKnownSession()
  if (snap.state !== 'signed-in') return null
  return (
    <Suspense fallback={null}>
      <Bell variant="shell" />
    </Suspense>
  )
}

export function TopBarNotificationBell() {
  const snap = useKnownSession()
  if (snap.state !== 'signed-in') return null
  return (
    <Suspense fallback={null}>
      <Bell variant="topbar" />
    </Suspense>
  )
}

export function NotificationsRuntime({ toaster }: { toaster: boolean }) {
  const snap = useKnownSession()
  const signedIn = snap.state === 'signed-in'
  const userId = snap.session?.user.id ?? null

  useEffect(() => {
    if (!signedIn) return
    let cancelled = false
    let stop: (() => void) | null = null
    void import('./runtime').then(runtime => {
      if (cancelled) return
      runtime.startNotifications()
      stop = runtime.stopNotifications
    })
    return () => {
      cancelled = true
      stop?.()
    }
  }, [signedIn, userId])

  if (!signedIn || !toaster) return null
  return (
    <Suspense fallback={null}>
      <ShellToaster />
    </Suspense>
  )
}
