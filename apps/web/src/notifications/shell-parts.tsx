/**
 * How the shell carries WEB-15's notifications without growing its first load: the bell, the notification runtime
 * (stream, stores, alerts) and the shell's toaster load the first time someone is signed in.
 *
 * - `ShellNotificationBell`: the shell header's bell (`ShellApp`, and the workspace page's start-up frame).
 * - `TopBarNotificationBell`: the bell in the shared app's top bar (WEB-05's workspace page, `AppHost.topBarEnd`).
 * - `NotificationsRuntime`: starts the stream and alerts once signed in, stops them at sign-out (WEB-03's
 *   `signed-out`), and shows the shell's toaster on the shell's own pages (the shared app has its own).
 *
 * A part whose code does not arrive is left out (see `Nothing`); the next page load tries again.
 */
import { lazy, Suspense, useEffect, type ComponentType } from 'react'
import { useKnownSession } from '../shell/session'

/**
 * A part whose code did not arrive (the person left the page while it loaded, or a new deploy removed the old
 * chunk) shows nothing: the shell and the page keep working without the bell or the toaster, and no error reaches
 * the page.
 */
const Nothing = () => null
const Bell = lazy(() => import('./NotificationBell').then(module => ({ default: module.NotificationBell }), () => ({ default: Nothing })))
const ShellToaster = lazy<ComponentType>(() => import('./ShellToaster').catch(() => ({ default: Nothing })))

export function ShellNotificationBell() {
  const snap = useKnownSession()
  if (snap.state !== 'signed-in') return null
  return (
    // Its place is there before its code is: what stands beside it does not move
    <Suspense fallback={<span aria-hidden="true" className="shell-bell-place" />}>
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
    import('./runtime').then(runtime => {
      if (cancelled) return
      runtime.startNotifications()
      stop = runtime.stopNotifications
    }, () => undefined)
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
