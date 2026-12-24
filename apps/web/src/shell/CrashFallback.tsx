/**
 * What the shell shows when a page (or the shared app inside it) throws while rendering
 * (WEB-01): a message and Reload. A page whose code could not be fetched (no network, or an address that a deploy took
 * away) is no error of the page: it says to look at the connection. `ShellErrorBoundary` reports the error to the web crash
 * reporter with the `shell` area.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageHeadingFocus } from './page-heading'

/** Whether a page's code did not arrive: the words of Chromium, Firefox and WebKit for a failed `import()`. */
export function isLoadFailure(error: unknown): boolean {
  return error instanceof Error && /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(error.message)
}

export function CrashFallback({ onReload = () => window.location.reload(), notLoaded = false }: { onReload?: () => void; notLoaded?: boolean }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  return (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center font-sans">
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t(notLoaded ? 'web.shell.crash.notLoadedTitle' : 'web.shell.crash.title')}</h1>
      <p className="text-label-sm text-foreground/60">{t(notLoaded ? 'web.shell.crash.notLoaded' : 'web.shell.crash.description')}</p>
      <button
        type="button"
        onClick={onReload}
        className="mt-1 rounded-md bg-accent-solid px-4 py-1.5 text-label font-medium text-on-accent"
      >
        {t('web.shell.crash.reload')}
      </button>
    </div>
  )
}

export class ShellErrorBoundary extends Component<
  { children: ReactNode; onError?: (error: unknown, componentStack: string) => void; fallback?: ReactNode },
  { failed: boolean; notLoaded: boolean }
> {
  override state = { failed: false, notLoaded: false }

  static getDerivedStateFromError(error: unknown): { failed: boolean; notLoaded: boolean } {
    return { failed: true, notLoaded: isLoadFailure(error) }
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    this.props.onError?.(error, info.componentStack ?? '')
  }

  override render(): ReactNode {
    return this.state.failed ? (this.props.fallback ?? <CrashFallback notLoaded={this.state.notLoaded} />) : this.props.children
  }
}
