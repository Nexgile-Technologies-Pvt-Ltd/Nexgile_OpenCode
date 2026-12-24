/**
 * What a person must read before approving a folder's `.nexgile/browser.json`: where each environment is.
 * The values of an environment's test accounts and its saved sign-ins go to its address and its sites, so a
 * version that only moves an address must not look like the one approved before.
 */
import type { BrowserProjectFileInfo } from '../../../shared/types'

type Translate = (key: string, options?: Record<string, unknown>) => string

/** One line per environment: its name and kind, its address, its other sites and the test accounts typed there. */
export function environmentReviewLines(environments: BrowserProjectFileInfo['environments'], t: Translate): string[] {
  return environments.map((environment) => {
    const name = t('settings.browser.sites.environment', { name: environment.name, kind: t(`settings.browser.sites.kind.${environment.kind}`) })
    const parts = [
      t('settings.browser.sites.reviewAddress', { environment: name, address: environment.url ?? t('settings.browser.sites.reviewNoAddress') }),
      ...(environment.sites.length > 0 ? [t('settings.browser.sites.reviewAlso', { sites: environment.sites.join(', ') })] : []),
      ...(environment.accounts.length > 0 ? [t('settings.browser.sites.reviewAccounts', { accounts: environment.accounts.map(a => a.name).join(', ') })] : []),
    ]
    return parts.join(' · ')
  })
}
