/**
 * Browser fixture of ../crash-fallback.browser.test.ts (WEB-01): the shell, with the workspace
 * route's page swapped for one that throws while rendering, and the Agents route's page for a
 * still one (WEB-04 built that page; it would call the platform, which this fixture has not), and one at `/try-models` that reads what the tab has kept. The
 * workspace page fills the window (WEB-05); here it is drawn in the shell frame, which is what the
 * test checks the crash screen keeps. The web crash reporter's `captureException` is replaced so the test can read what the shell reported.
 */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { webCrashReporter } from '../../../host/shell-host'
import { ShellApp } from '../../ShellApp'
import { SHELL_ROUTES, type ShellRouteDefinition } from '../../routes'
import { steadyStorage } from '../../steady-storage'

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

function AnotherPage() {
  return <h1 data-another-page="">Another page</h1>
}

/** It reads the words that the tab has kept, and stops on those of another version of the app. */
function KeptPage() {
  const kept = JSON.parse(steadyStorage('session').getItem('words') ?? '{"lines":[]}') as { lines: string[] }
  return <h1 data-kept-page="">{kept.lines.map((line) => line.trim()).join() || 'Nothing typed'}</h1>
}

const routes: ShellRouteDefinition[] = SHELL_ROUTES.map(route => {
  if (route.name === 'workspace') return { ...route, page: ThrowingPage, fullScreen: false }
  if (route.name === 'agents') return { ...route, page: AnotherPage }
  if (route.name === 'tryLink') return { ...route, page: KeptPage }
  return route
})

createRoot(document.getElementById('root')!).render(<ShellApp routes={routes} />)
