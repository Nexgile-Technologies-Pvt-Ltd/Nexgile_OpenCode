/**
 * The page a browser outside the policy sees instead of the shell (WEB-12 step 2): what is wrong, the supported
 * browsers (`SUPPORTED_BROWSERS`), the missing feature ids in a closed "Details" section, and "Continue anyway" for
 * this tab. `BrowserSupportGate` decides between it and the shell; `main.tsx` renders the gate.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PageColumn, PrimaryButton } from '../pages/page-parts'
import { usePageHeadingFocus } from '../shell/page-heading'
import { continuedAnyway, rememberContinueAnyway, showsUnsupportedPage } from './gate'
import { SUPPORTED_BROWSERS } from './policy'

export function UnsupportedBrowserPage({ missing, onContinue }: { missing: readonly string[]; onContinue: () => void }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useEffect(() => {
    document.title = t('web.titles.unsupported')
  }, [t])
  return (
    <main id="main" className="h-full overflow-auto bg-background text-foreground" data-testid="unsupported-browser">
      <PageColumn>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.browser.unsupported.title')}</h1>
        <p className="text-label text-foreground/80">{t('web.browser.unsupported.description')}</p>
        <section aria-labelledby="supported-browsers" className="flex flex-col gap-2">
          <h2 id="supported-browsers" className="text-label font-semibold">{t('web.browser.unsupported.supported')}</h2>
          <ul className="flex flex-col gap-2" data-testid="supported-browsers">
            {SUPPORTED_BROWSERS.map(browser => (
              <li key={browser.id} className="flex flex-col rounded-md border border-border px-3 py-2">
                <span className="text-label-sm font-medium">{t(browser.nameKey)}</span>
                <span className="text-label-sm text-foreground/70">{t(browser.versionsKey)}</span>
              </li>
            ))}
          </ul>
        </section>
        <details className="text-label-sm">
          <summary className="cursor-pointer font-medium">{t('web.browser.unsupported.details')}</summary>
          <p className="mt-2 text-foreground/80">{t('web.browser.unsupported.missing')}</p>
          <ul className="mt-1 list-disc pl-5" data-testid="missing-features">
            {missing.map(id => <li key={id}><code>{id}</code></li>)}
          </ul>
        </details>
        <div className="flex flex-col items-start gap-1.5">
          <PrimaryButton onClick={onContinue}>{t('web.browser.unsupported.continue')}</PrimaryButton>
          <p className="text-label-sm text-foreground/70">{t('web.browser.unsupported.continueHint')}</p>
        </div>
        <p className="text-label-sm text-foreground/70">{t('web.browser.unsupported.report')}</p>
      </PageColumn>
    </main>
  )
}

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
    <UnsupportedBrowserPage
      missing={missing}
      onContinue={() => {
        rememberContinueAnyway()
        onContinue?.()
        setContinued(true)
      }}
    />
  )
}
