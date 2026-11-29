/**
 * Browser fixture of ../crash-fallback.browser.test.ts (WEB-01): the shell, with the workspace
 * route's page swapped for one that throws while rendering. The web crash reporter's
 * `captureException` is replaced so the test can read what the shell reported.
 */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { webCrashReporter } from '../../../host/shell-host'
import { ShellApp } from '../../ShellApp'
import { SHELL_ROUTES, type ShellRouteDefinition } from '../../routes'

setupI18n([initReactI18next])

interface Report {
  message: string
  tags?: Record<string, string>
  hasComponentStack: boolean
}
const reports: Report[] = []
;(window as unknown as { __shellCrashReports: Report[] }).__shellCrashReports = reports
webCrashReporter.captureException = (error, context) => {
  const stack = context?.extra?.componentStack
  reports.push({
    message: error instanceof Error ? error.message : String(error),
    tags: context?.tags,
    hasComponentStack: typeof stack === 'string' && stack.includes('ThrowingPage'),
  })
}

function ThrowingPage(): never {
  throw new Error('the page failed to render')
}

const routes: ShellRouteDefinition[] = SHELL_ROUTES.map(route => (route.name === 'workspace' ? { ...route, page: ThrowingPage } : route))

createRoot(document.getElementById('root')!).render(<ShellApp routes={routes} />)
