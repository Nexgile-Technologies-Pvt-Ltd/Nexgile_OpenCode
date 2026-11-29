/**
 * The web app's entry (WEB-01): i18n, the crash reporter, the viewport, then the shell.
 * The shared app (`packages/app-ui`) loads only on a workspace page (`pages/WorkspaceAppPage`).
 */
import ReactDOM from 'react-dom/client'
import { setupI18n } from '@nexgile/shared/i18n'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { crashBeforeSend } from '@/host/crash-filter'
import { webCrashReporter, webLogger } from './host/shell-host'
import { ShellApp } from './shell/ShellApp'
import { installViewportRoot } from './viewport'
import './index.css'

// Before any rendering, as the desktop entry does
setupI18n([LanguageDetector, initReactI18next])

try {
  webCrashReporter.init({ beforeSend: crashBeforeSend })
} catch (error) {
  webLogger.error('[crash] The crash reporter did not start; the page runs without crash reports.', error)
}

const root = document.getElementById('root')!
const cleanupViewport = installViewportRoot(root)
if (import.meta.hot) import.meta.hot.dispose(cleanupViewport)

ReactDOM.createRoot(root).render(<ShellApp />)
