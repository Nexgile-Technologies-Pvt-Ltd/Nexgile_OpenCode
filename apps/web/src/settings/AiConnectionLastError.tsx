/**
 * The "Last error" of a shared AI connection on `/o/<slug>/settings/ai` (WEB-17): the newest error code a workspace's
 * runner reported for it, in words (`LAST_ERROR_KEYS`), with the workspace and the time, or "None reported". Owners and
 * admins only: the page shows the column to them, and the platform sends `lastError: null` to everyone else.
 *
 * The runner reports a code, never the provider's text, so nothing a provider wrote reaches this page.
 */
import { useTranslation } from 'react-i18next'
import type { AiConnectionLastError } from '@nexgile/platform-client'
import { lastErrorView } from './ai-settings-org-model'
import { formatShortDateTime } from './format'

export function LastError({ lastError, locale, timeZone }: { lastError: AiConnectionLastError | null; locale: string; timeZone?: string }) {
  const { t } = useTranslation()
  const view = lastErrorView(lastError)
  if (!view) return <span className="text-foreground/60" data-ai-last-error="">{t('web.settings.ai.lastErrorNone')}</span>
  return (
    <span className="flex min-w-0 flex-col gap-0.5" data-ai-last-error={view.code}>
      <span className="text-destructive">{t(view.messageKey)}</span>
      <span className="break-words text-foreground/60" data-ai-last-error-at={view.at}>
        {t('web.settings.ai.lastErrorWhere', {
          workspace: view.workspaceName ?? t('web.settings.ai.lastErrorDeletedWorkspace'),
          time: formatShortDateTime(view.at, locale, timeZone) ?? '',
        })}
      </span>
    </span>
  )
}
