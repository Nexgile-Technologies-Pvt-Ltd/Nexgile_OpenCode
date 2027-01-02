/**
 * Decides between the shell and the page for a browser outside the policy (WEB-12); `main.tsx` renders it. Almost nobody sees that page,
 * so its code is no part of the start of the app.
 */
import { Suspense, useState, type ReactNode } from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { continuedAnyway, rememberContinueAnyway, showsUnsupportedPage } from './gate'

const UnsupportedBrowserPage = lazyPart(() => import('./UnsupportedBrowserPage'))

export interface BrowserSupportGateProps {
  /** The required features the check found missing (`missingFeatures().required`) */
  missing: readonly string[]
  /** Told once the person chooses "Continue anyway" (the breadcrumb) */
  onContinue?: () => void
  children: ReactNode
}

/** The shell, or the unsupported page while a required feature is missing and the tab has not continued. */
export function BrowserSupportGate({ missing, onContinue, children }: BrowserSupportGateProps) {
  const [continued, setContinued] = useState(() => continuedAnyway())
  if (!showsUnsupportedPage(missing, continued)) return <>{children}</>
  return (
    <Suspense fallback={null}>
      <UnsupportedBrowserPage
        missing={missing}
        onContinue={() => {
          rememberContinueAnyway()
          onContinue?.()
          setContinued(true)
        }}
      />
    </Suspense>
  )
}
