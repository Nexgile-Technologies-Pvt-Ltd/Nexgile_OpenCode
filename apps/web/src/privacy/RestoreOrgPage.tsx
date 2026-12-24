/**
 * "Restore organisation" (OPS-07 step 3), at `/o/<slug>/settings/data#restore=<orgId>` for an organisation the person
 * no longer sees because it was deleted (`restore-target.ts`). The page shows only that button, with the URL name the
 * address holds (the name itself is the server's to tell) and what has to be set up again; the server decides
 * (owners, a sign-in within 5 minutes, before `hardDeleteAfter`):
 *
 * - restored: the session is read again and the person lands on the organisation's General page;
 * - 401 `reauth_required`: `web.privacy.reauthRequired`, then WEB-03's sign-in and back here;
 * - 410 `gone`: too late, `web.privacy.restore.gone`; 403 or 404: `web.privacy.restore.notAllowed`.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DELETION_GRACE_DAYS } from '@nexgile/platform-client'
import { RequestError } from '../notifications/RequestError'
import { PageColumn, PrimaryButton } from '../pages/page-parts'
import { settingsPath } from '../settings/registry'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { sessionStore } from '../shell/session'
import { restoreProblem, type PrivacyProblem } from './privacy-errors'
import { restorePagePath, type RestoreTarget } from './restore-target'

export default function RestoreOrgPage({ target }: { target: RestoreTarget }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PrivacyProblem | null>(null)
  const running = useRef(false)

  // The id moves to the query, so a sign-in on the way back keeps it
  useEffect(() => {
    if (target.fromHash) navigateShell(restorePagePath(target.slug, target.orgId), { replace: true })
  }, [target])

  async function restore() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await platform.call('orgs.restore', { params: { orgId: target.orgId } })
      await sessionStore.refresh().catch(() => {})
      const slug = sessionStore.snapshot().session?.memberships.find(m => m.orgId === target.orgId)?.slug ?? target.slug
      navigateShell(settingsPath(slug, 'general'), { replace: true })
    } catch (error) {
      const found = restoreProblem(error)
      setProblem(found.silent ? null : found)
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <PageColumn>
      <div className="flex flex-col gap-2" data-restore-org={target.orgId}>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.privacy.restore.title')}</h1>
        <p className="text-label-sm text-foreground/70">{t('web.privacy.restore.which', { slug: target.slug })}</p>
        <p className="text-label-sm text-foreground/70">{t('web.privacy.restore.description', { days: DELETION_GRACE_DAYS })}</p>
        <p className="text-label-sm text-foreground/70">{t('web.privacy.restore.setUpAgain')}</p>
      </div>
      {problem && <RequestError problem={problem} />}
      <div>
        <PrimaryButton onClick={() => void restore()} disabled={busy} aria-disabled={busy}>
          {busy ? t('web.privacy.restore.restoring') : t('web.privacy.restore.action')}
        </PrimaryButton>
      </div>
    </PageColumn>
  )
}
