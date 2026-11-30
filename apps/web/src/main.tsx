/**
 * The web app's entry (WEB-01): i18n, the crash reporter and its policy violation reports (WEB-10),
 * the viewport, then the shell.
 * The shared app (`packages/app-ui`) loads only on a workspace page (`pages/WorkspaceAppPage`).
 */
// First: before any module makes a zod schema (WEB-10, no eval under the policy)
import './no-eval'
import ReactDOM from 'react-dom/client'
import { setupI18n } from '@nexgile/shared/i18n'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { crashBeforeSend } from '@/host/crash-filter'
import { webCrashReporter, webLogger } from './host/shell-host'
import { installCspReporter } from './security/csp-reporter'
import { ShellApp } from './shell/ShellApp'
import { installViewportRoot } from './viewport'
// WEB-10: Inter and JetBrains Mono from the app's own origin (no font request to a third party)
import './fonts.css'
import './index.css'

// Before any rendering, as the desktop entry does
setupI18n([LanguageDetector, initReactI18next])

try {
  webCrashReporter.init({ beforeSend: crashBeforeSend })
} catch (error) {
  webLogger.error('[crash] The crash reporter did not start; the page runs without crash reports.', error)
}
// WEB-10: a policy that blocks something the page needs shows up as one csp_violation event
installCspReporter({ crash: webCrashReporter })

const root = document.getElementById('root')!
const cleanupViewport = installViewportRoot(root)
if (import.meta.hot) import.meta.hot.dispose(cleanupViewport)

ReactDOM.createRoot(root).render(<ShellApp />)
