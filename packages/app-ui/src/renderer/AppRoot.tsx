/**
 * The app's root component tree (FND-03), moved unchanged from the desktop entry (main.tsx):
 * the crash boundary, the Jotai store, the theme and the app. `mountApp` (mount.tsx) imports this
 * module after the host is installed and renders it.
 */
import React from 'react'
import * as Sentry from '@sentry/react'
import { Provider as JotaiProvider, useAtomValue } from 'jotai'
import App from './App'
import { WindowsCaptionButtons } from './components/app-shell/TitleBar'
import { ThemeProvider } from './context/ThemeContext'
import { windowWorkspaceIdAtom } from './atoms/sessions'
import { Toaster } from '@/components/ui/sonner'
import { ConfirmDialogHost } from '@/components/ui/confirm-dialog'
import { FloatingInsetsProvider } from '@nexgile/ui'
import { i18n } from '@nexgile/shared/i18n'
import { getAppHost } from './host'
import { reportRootCrash, titleRowInsets } from './host/root'
import { isLoadFailure } from '@nexgile/ui/lazy-part'
import { polyfillCountryFlagEmojis } from 'country-flag-emoji-polyfill'
import countryFlagsFontUrl from 'country-flag-emoji-polyfill/dist/TwemojiCountryFlags.woff2?url'
import './index.css'
// Artifact renderers register themselves with the viewer's registry (ART-16 #249)
import './components/artifacts/renderers'

// Country flag emoji: Windows' emoji font has none, so 🇮🇳 showed as the letters "IN" (reaction chips,
// the emoji picker's Flags, messages). Where the system draws emoji but no flags, this adds the
// bundled Twemoji flags font (CC-BY 4.0) for the flag characters only; index.css puts it first in
// the body's font list. Elsewhere it adds nothing and the system's flags stay.
polyfillCountryFlagEmojis('Twemoji Country Flags', countryFlagsFontUrl)

/**
 * Minimal fallback UI shown when the entire React tree crashes.
 * Sentry.ErrorBoundary captures the error and sends it to Sentry automatically.
 */
function CrashFallback({ error }: { error: unknown }) {
  // Code that did not arrive is no error of the app (lazyPart, for what is outside its parts)
  const notLoaded = isLoadFailure(error)
  return (
    <div role="alert" className="flex flex-col items-center justify-center h-screen px-6 text-center font-sans text-foreground/65 gap-3">
      <p className="text-base font-medium">{i18n.t(notLoaded ? 'crash.partNotLoadedTitle' : 'crash.somethingWentWrong')}</p>
      <p className="text-[0.8125rem]">{i18n.t(notLoaded ? 'crash.partNotLoaded' : 'crash.restartPrompt')}</p>
      <button
        onClick={() => window.location.reload()}
        className="mt-2 px-4 py-1.5 rounded-md bg-background shadow-minimal text-[0.8125rem] text-foreground/70 cursor-pointer"
      >
        {i18n.t('crash.reload')}
      </button>
    </div>
  )
}

/**
 * Root component - loads workspace ID for theme context and renders App
 * App.tsx handles window mode detection internally (main vs tab-content)
 */
function Root({ insets }: { insets: { top: number } | null }) {
  // Shared atom — written by App on init & workspace switch, read here for ThemeProvider
  const workspaceId = useAtomValue(windowWorkspaceIdAtom)

  return (
    <ThemeProvider activeWorkspaceId={workspaceId}>
      <FloatingInsetsProvider insets={insets}>
        <App />
        <Toaster />
        <ConfirmDialogHost />
        <DesktopFieldDictation />
      </FloatingInsetsProvider>
    </ThemeProvider>
  )
}

/** The microphone at every long field (EVR-3). In the web app its shell mounts it, for the pages around this app too. */
const FieldDictation = React.lazy(() => import('./dictation/FieldDictation').then((module) => ({ default: module.FieldDictation })))
function DesktopFieldDictation() {
  const { capabilities, dictation } = getAppHost()
  const hostOf = React.useCallback(() => dictation!, [dictation])
  return capabilities.kind === 'desktop' && dictation ? <React.Suspense fallback={null}><FieldDictation hostOf={hostOf} /></React.Suspense> : null
}

export function AppRoot() {
  const { windowControls } = getAppHost().capabilities
  // Read once: a host's capabilities never change while the app runs
  const [insets] = React.useState(() => titleRowInsets(windowControls))
  return (
    <React.StrictMode>
      {windowControls && <WindowsCaptionButtons />}
      <Sentry.ErrorBoundary fallback={({ error }) => <CrashFallback error={error} />} onError={reportRootCrash}>
        <JotaiProvider>
          <Root insets={insets} />
        </JotaiProvider>
      </Sentry.ErrorBoundary>
    </React.StrictMode>
  )
}
