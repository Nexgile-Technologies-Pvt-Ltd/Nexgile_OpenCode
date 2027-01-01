/**
 * What the shell shows when a page (or the shared app inside it) throws while rendering
 * (WEB-01): a message and Reload. A page whose code could not be fetched (no network, or an address that a deploy took
 * away) is no error of the page: `NotLoaded` says to look at the connection, or loads the app again where a release is the reason. `ShellErrorBoundary` reports the error to the web crash
 * reporter with the `shell` area.
 */
import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { filesAreMissing, isLoadFailure } from '@nexgile/ui/lazy-part'
import { LoadingScreen } from './LoadingScreen'
import { hasWordsToLose, leaving, loadAgain, mayReloadFor, siteNow, type SiteNow } from './new-build'
import { usePageHeadingFocus } from './page-heading'
import { forgetGiven, hasGiven } from './steady-storage'

const WORDS = {
  broken: ['web.shell.crash.title', 'web.shell.crash.description'],
  brokenAgain: ['web.shell.crash.title', 'web.shell.crash.again'],
  notLoaded: ['web.shell.crash.notLoadedTitle', 'web.shell.crash.notLoaded'],
  newBuild: ['web.shell.crash.newBuildTitle', 'web.shell.crash.newBuild'],
} as const
const STAYED_MS = 3_000
const STOPPED = 'nexgile.web.stopped'

/** True: the same page stopped before the app was loaded again, and words that somebody typed in it and did not send were given back to it. Perhaps it cannot read them, as after an update. */
function stoppedAgain(): boolean {
  const { pathname, search } = window.location
  const [here, load] = [pathname + search, String(performance.timeOrigin)]
  try {
    const [before, at] = (sessionStorage.getItem(STOPPED) ?? '').split('\n')
    sessionStorage.setItem(STOPPED, `${load}\n${here}`)
    return at === here && before !== load && hasGiven()
  } catch {
    return false
  }
}
const loadWithout = (): void => {
  forgetGiven()
  window.location.reload()
}

/** With it, whoever looks after the service finds what broke. Nothing when nobody was told, as on a page of somebody who is not signed in. */
export function BrokenNumber({ error }: { error: unknown }) {
  const { t } = useTranslation()
  const [number, setNumber] = useState<string | null>(null)
  useEffect(() => {
    let isOpen = true
    void import('../host/broken-page').then(({ tellBrokenPage }) => tellBrokenPage(error, { isGone: true })).then((said) => isOpen && setNumber(said), () => {})
    return () => {
      isOpen = false
    }
  }, [error])
  return number && <p className="text-label-sm text-foreground/65 wrap-anywhere select-all" data-crash-number="">{t('web.shell.crash.number', { number })}</p>
}

/** `error`: what broke. */
export function CrashFallback({ onReload = loadAgain, problem = 'broken', error }: { onReload?: () => void; problem?: keyof typeof WORDS; error?: unknown }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [title, text] = WORDS[problem]
  return (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center font-sans">
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t(title)}</h1>
      <p className="text-label-sm text-foreground/65">{t(text)}</p>
      {error !== undefined && <BrokenNumber error={error} />}
      <button
        type="button"
        onClick={onReload}
        className="mt-1 rounded-md bg-accent-solid px-4 py-1.5 text-label font-medium text-on-accent"
      >
        {t('web.shell.crash.reload')}
      </button>
      {problem === 'brokenAgain' && (
        <button type="button" onClick={loadWithout} className="rounded-md border border-border px-4 py-1.5 text-label font-medium" data-crash-without="">{t('web.shell.crash.without')}</button>
      )}
    </div>
  )
}

/** A page whose code did not arrive. The app is loaded again by itself where that helps (`new-build.ts`), unless it takes words of the person away. */
export function NotLoaded({ onReload = loadAgain }: { onReload?: () => void }) {
  const [problem, setProblem] = useState<'notLoaded' | 'newBuild' | null>(null)
  useEffect(() => {
    let isOpen = true
    let stayed: ReturnType<typeof setTimeout> | undefined
    let forget: (() => void) | undefined
    const decide = (site: SiteNow, areMissing: boolean) => {
      const said = site.is === 'new' ? 'newBuild' : 'notLoaded'
      const isHelped = site.is === 'new' || (site.is === 'same' && !areMissing)
      if (!isHelped || hasWordsToLose() || !mayReloadFor(site.is === 'new' ? site.entry : `${site.entry} ${window.location.pathname}`)) setProblem(said)
      else {
        onReload()
        // the browser may ask first, and the person may stay
        stayed = setTimeout(() => setProblem(said), STAYED_MS)
      }
    }
    // Firefox and Safari break off what a page still loads when a link leads away. Who stays after all gets the page
    void Promise.all([siteNow(), filesAreMissing()]).then(([site, areMissing]) => {
      if (isOpen) forget = leaving.whenHere(() => decide(site, areMissing))
    })
    return () => {
      isOpen = false
      forget?.()
      clearTimeout(stayed)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked once for the page that did not arrive
  }, [])
  return problem === null ? <LoadingScreen /> : <CrashFallback problem={problem} onReload={onReload} />
}

export class ShellErrorBoundary extends Component<
  { children: ReactNode; onError?: (error: unknown, componentStack: string) => void; fallback?: ReactNode },
  { failed: boolean; notLoaded: boolean; isAgain: boolean; error?: unknown }
> {
  override state: { failed: boolean; notLoaded: boolean; isAgain: boolean; error?: unknown } = { failed: false, notLoaded: false, isAgain: false }

  static getDerivedStateFromError(error: unknown): { failed: boolean; notLoaded: boolean; error: unknown } {
    return { failed: true, notLoaded: isLoadFailure(error), error }
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    this.props.onError?.(error, info.componentStack ?? '')
    if (!isLoadFailure(error) && stoppedAgain()) this.setState({ isAgain: true })
  }

  override render(): ReactNode {
    return this.state.failed ? (this.props.fallback ?? (this.state.notLoaded ? <NotLoaded /> : <CrashFallback problem={this.state.isAgain ? 'brokenAgain' : 'broken'} error={this.state.error} />)) : this.props.children
  }
}
