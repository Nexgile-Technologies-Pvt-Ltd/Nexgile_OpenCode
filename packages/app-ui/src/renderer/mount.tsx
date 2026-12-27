/**
 * Mounts the shared app on a host (FND-03). Every entry calls this once: the desktop app with
 * `createDesktopHost()` (main.tsx), the browser test host with `createTestHost()`
 * (host/test/entry.tsx), the web app with its own host.
 *
 * Order matters: the host is installed first, the crash reporter starts next (a reporter that
 * throws is logged and the app renders without it), i18n is set up, and only then is the root
 * component imported, so modules that read `window.electronAPI` while they load run after the
 * host put it there.
 */
import type { ReactElement } from 'react'
import ReactDOM from 'react-dom/client'
import { setupI18n, i18n } from '@nexgile/shared/i18n'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { installAppHost } from './host'
import { crashBeforeSend, setCrashRedactionContext } from './host/crash-filter'
import type { AppHost } from './host/types'

export interface MountOptions {
  /**
   * Puts the root inside providers of the host's own. The app has a React root of its own, so nothing around the
   * element it is mounted on reaches it. The web app passes the i18n of the page that mounts it: in a personal
   * space the app then reads the personal wording, as that page does (ADR 0014). The desktop app passes nothing.
   */
  wrap?: (app: ReactElement) => ReactElement
}

export async function mountApp(host: AppHost, root: HTMLElement, options: MountOptions = {}): Promise<void> {
  installAppHost(host)

  try {
    host.crash.init({ beforeSend: crashBeforeSend })
  } catch (error) {
    host.logger.error('[app-host] The crash reporter did not start; the app runs without crash reports.', error)
  }
  // DSK-08: reports leave the home folder out; a host without one (the web app) has nothing to remove
  void Promise.resolve(window.electronAPI?.getHomeDir?.())
    .then(home => { if (typeof home === 'string' && home) setCrashRedactionContext({ home }) })
    .catch(() => {})

  // Initialize i18n before any React rendering
  setupI18n([LanguageDetector, initReactI18next])

  // One-shot bootstrap: ensure the main process's i18n + preferences.json learn
  // the language we just restored from localStorage. The main-process IPC handler
  // validates the code and persists idempotently, so this is safe to run on every
  // renderer startup. Without this push, a freshly-installed (or freshly-upgraded)
  // app would still generate titles in English until the user manually re-picks
  // the language in Appearance.
  const resolvedLanguage = i18n.resolvedLanguage
  // Diagnostic: console-log the bootstrap push so it shows up in DevTools and
  // (via captureConsoleIntegration) in Sentry, alongside the main-process
  // [i18n] startup hydration log. If these two diverge, the renderer's
  // localStorage isn't tracking the user's Appearance selection.
  console.info('[i18n] renderer bootstrap push', {
    resolvedLanguage: resolvedLanguage ?? null,
    localStorageI18nextLng: typeof window !== 'undefined' ? window.localStorage?.getItem('i18nextLng') : null,
  })
  if (resolvedLanguage) {
    void host.api?.changeLanguage?.(resolvedLanguage)
  }

  host.workspaceMenu?.preloadComposer?.()
  const { AppRoot } = await import('./AppRoot')
  ReactDOM.createRoot(root).render(options.wrap ? options.wrap(<AppRoot />) : <AppRoot />)
}
