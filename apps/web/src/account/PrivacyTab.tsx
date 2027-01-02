/**
 * `/account/privacy` (OPS-07 step 5 and 7): "Data and privacy", the person's own data.
 *
 * - "Download my data": an archive of the person's profile, memberships and what they wrote in every organisation
 *   they belong to (`me.export.*`, 5 a day), listed with its state; Download opens a fresh link (`ExportsSection`).
 * - "Error reports": browser error reports are off until the person turns them on here (WEB-02's answer, kept per
 *   browser, `host/crash.ts`); the reporter loads and sends nothing before. A build without an error tracker address
 *   keeps the answer and says that nothing is sent.
 * - "Delete account": a dialog that asks for the account's email address (or a phrase, for an account without one),
 *   traps the focus and closes on Escape (`SettingsDialog`). `DELETE /api/v1/me`: 202 signs the tab out and `/sign-in`
 *   says until when the data stays, also when its answer got lost and the session is gone; 409 `sole_owner` lists the organisations to hand over first; 401
 *   `reauth_required` takes the person to sign in again and back here.
 */
import { formatList } from '../format'
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DELETION_GRACE_DAYS } from '@nexgile/platform-client'
import { ShieldCheck, Trash2 } from 'lucide-react'
import { readCrashConsent, writeCrashConsent } from '../host/crash'
import { webCrashReporter } from '../host/shell-host'
import { DangerButton } from '../pages/page-parts'
import { accountDeletedPath } from '../privacy/account-deleted'
import { ExportsSection } from '../privacy/ExportsSection'
import { ExportsStore } from '../privacy/exports'
import { deleteAccountProblem } from '../privacy/privacy-errors'
import { ConfirmByTyping } from '../settings/components/ConfirmByTyping'
import { SettingsCard } from '../settings/components/SettingsCard'
import { wasMaybeDone } from '../shell/errors'
import { useFlag } from '../shell/flags'
import { platform } from '../shell/platform'
import { sessionStore, useSession } from '../shell/session'
import { useEverySpaceWording } from '../shell/space-wording'
import { HANDOVER_FLAG } from '../specs/handover/model'

/** The names joined as the person's language joins a list ("Acme, Globex and Initech"). */
function joinNames(names: string[], locale: string): string {
  return formatList(names, { locale })
}

export default function PrivacyTab() {
  const { t } = useTranslation()
  const every = useEverySpaceWording()
  const store = useMemo(
    () =>
      new ExportsStore({
        kind: 'personal',
        api: {
          list: async () => (await platform.call('me.export.list', {})).exports,
          create: idempotencyKey => platform.call('me.export.create', {}, { idempotencyKey }),
          get: exportId => platform.call('me.export.get', { params: { exportId } }),
        },
      }),
    [],
  )

  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-6" data-privacy-tab="">
      <ExportsSection store={store} startLabel={t('web.privacy.export.action')} name="personal" />
      <SettingsCard id="account-privacy-crash-reports" title={t('web.privacy.crashReports.title')} icon={ShieldCheck}>
        <CrashReportsSwitch />
      </SettingsCard>
      <SettingsCard id="account-privacy-delete" title={t('web.privacy.delete.title')} icon={Trash2} danger action={<DeleteAccount />}>
        <p className="text-label-sm text-secondary">{t('web.privacy.delete.description', { ...every, days: DELETION_GRACE_DAYS })}</p>
      </SettingsCard>
    </div>
  )
}

/** The error-report switch (step 7). */
function CrashReportsSwitch() {
  const { t } = useTranslation()
  const id = useId()
  const [on, setOn] = useState(() => readCrashConsent() === 'granted')
  const [kept, setKept] = useState(true)

  const change = (next: boolean) => {
    const answer = next ? 'granted' : 'denied'
    // The reporter keeps the answer for this page even when the browser refuses to store it
    setKept(writeCrashConsent(answer))
    webCrashReporter.consentChanged(answer)
    setOn(next)
  }

  return (
    <div className="flex flex-col gap-2">
      <p id={`${id}-description`} className="text-label-sm text-foreground/70">{t('web.privacy.crashReports.description')}</p>
      <div className="flex items-center gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-description`}
          onClick={() => change(!on)}
          data-crash-reports-switch=""
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${on ? 'border-accent-solid bg-accent-solid' : 'border-[color:var(--border-control)]'}`}
        >
          <span aria-hidden="true" className={`inline-block size-3.5 rounded-full shadow transition-transform ${on ? 'translate-x-4 bg-background' : 'translate-x-0.5 bg-[color:var(--border-control)]'}`} />
        </button>
        <span id={`${id}-label`} className="text-label-sm font-medium">{t('web.privacy.crashReports.enable')}</span>
      </div>
      {!webCrashReporter.enabled && <p className="text-label-sm text-foreground/65" data-crash-reports-unavailable="">{t('web.privacy.crashReports.unavailable')}</p>}
      {!kept && <p role="status" className="text-label-sm text-foreground/65">{t('web.privacy.crashReports.notKept')}</p>}
    </div>
  )
}

/** How long after a deletion that nobody answered the end of the session is taken for what it did. */
const LOST_MS = 3 * 60_000

/** "Delete account" and its dialog. */
function DeleteAccount() {
  const { t, i18n } = useTranslation()
  const { session } = useSession()
  const [open, setOpen] = useState(false)
  const lostAt = useRef(-Infinity)
  const email = session?.user.email ?? null
  const phrase = t('web.privacy.delete.confirmPhrase')
  // a personal space goes with the account; in an organisation somebody else has to go on (SGN-9)
  const shared = session?.memberships.find(m => !m.personal)
  const handover = useFlag(HANDOVER_FLAG, shared?.orgId ?? null)

  return (
    <>
      <DangerButton className="min-h-9 max-sm:w-full" onClick={() => setOpen(true)} disabled={!session}>{t('web.privacy.delete.action')}</DangerButton>
      {open && (
        <ConfirmByTyping
          name="delete-account"
          title={t('web.privacy.delete.confirmTitle')}
          description={
            <>
              <p>{t('web.privacy.delete.confirmDescription', { days: DELETION_GRACE_DAYS })}</p>
              {shared && handover && <p data-delete-account-leaving="">{t('web.privacy.delete.leaving')}</p>}
            </>
          }
          expected={email ?? phrase}
          typeLabel={email ? t('web.privacy.delete.typeEmail') : t('web.privacy.delete.typePhrase')}
          confirmLabel={t('web.privacy.delete.action')}
          busyLabel={t('web.privacy.delete.deleting')}
          describe={error => deleteAccountProblem(error, names => joinNames(names, i18n.language || 'en'))}
          onClose={() => setOpen(false)}
          onConfirm={async () => {
            let until = ''
            try {
              until = (await platform.call('me.delete', {})).hardDeleteAfter
            } catch (error) {
              if (wasMaybeDone(error)) {
                lostAt.current = performance.now()
                await sessionStore.refresh().catch(() => undefined)
              }
              // the deletion signs the person out: whoever is, right after it, has deleted their account, and hears so instead of "your session ended"
              if (sessionStore.snapshot().state !== 'signed-out' || performance.now() - lostAt.current > LOST_MS) throw error
            }
            await sessionStore.ended(accountDeletedPath(until))
          }}
        />
      )}
    </>
  )
}
