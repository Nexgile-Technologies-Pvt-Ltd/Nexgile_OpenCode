/**
 * Crash report consent in a browser (WEB-02): the first-run question and Settings > App > Privacy
 * drive the web host's crash reporter (`../crash.ts`). The answer is kept per browser
 * (`nexgile.web.crashReporting.v1`, a yes or no); until it is yes, the reporter loads nothing and
 * sends nothing. `available` is false when this build has no Sentry address, so the app shows no
 * question.
 */
import type { CrashReportingStatus } from '@nexgile/app-ui/shared/types'
import { readCrashConsent, writeCrashConsent, type CrashConsent } from '../crash'
import type { WebHostMethodContext, WebHostMethods } from './types'

/** The page the desktop links to from the question (the same policy covers the web app). */
export const PRIVACY_POLICY_URL = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/PRIVACY.md'

export interface ConsentReporter {
  readonly enabled: boolean
  consentChanged(answer?: 'granted' | 'denied'): void
}

export function crashConsentMethods(reporter: ConsentReporter): WebHostMethods {
  // The answer for this page when the browser refuses storage
  let pageAnswer: CrashConsent | null = null
  return ({ page }: WebHostMethodContext) => {
    const storage = () => {
      try {
        return page.storage()
      } catch {
        return null
      }
    }
    const status = (): CrashReportingStatus => ({
      consent: pageAnswer ?? readCrashConsent(storage()),
      available: reporter.enabled,
      privacyPolicyUrl: PRIVACY_POLICY_URL,
    })
    return {
      getCrashReportingStatus: async () => status(),
      setCrashReportingConsent: async (consent: 'granted' | 'denied') => {
        if (consent !== 'granted' && consent !== 'denied') throw new Error('Crash report consent is granted or denied')
        pageAnswer = writeCrashConsent(consent, storage()) ? null : consent
        reporter.consentChanged(consent)
        return status()
      },
    }
  }
}
