/**
 * The name of somebody who has none, asked for at the moment they first do something that shows it: an approval, a
 * decision, a comment. Signing up with an email address gives no name, and a guest meets no page that asks for one
 * (a member's `/welcome`, the page of a member's invitation): four steps lead from their email to the document.
 */
import { DISPLAY_NAME_MAX_LENGTH, type PlatformClient } from '@nexgile/platform-client'
import { useCallback, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { NAME_PROBLEM_KEYS, saveDisplayName } from '../pages/display-name'
import { PrimaryButton, SecondaryButton, TextField } from '../pages/page-parts'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { platform } from '../shell/platform'
import { sessionStore, useSession } from '../shell/session'

export interface GuestNameProps {
  /** What the name is asked for (an i18n key); default: an approval. */
  reason?: string
  client?: Pick<PlatformClient, 'call'>
  onClose(): void
  onSaved?(): void
}

/** Asks somebody without a name for it; once the session has it, the dialog it was asked for follows. */
export function GuestName({ reason = 'web.guest.name.description', client = platform, onClose, onSaved }: GuestNameProps) {
  const { t } = useTranslation()
  const id = useId()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = useRef(false)

  async function save() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(null)
    const outcome = await saveDisplayName(client, value)
    if (outcome.kind === 'saved') {
      await sessionStore.refresh().catch(() => {})
      onSaved?.()
    } else if (outcome.kind === 'invalid') setError(t(NAME_PROBLEM_KEYS[outcome.problem], { max: DISPLAY_NAME_MAX_LENGTH }))
    else if (outcome.kind === 'rateLimited') setError(t('web.account.name.error.rateLimited', { count: Math.max(1, Math.ceil(outcome.seconds / 60)) }))
    else if (outcome.kind === 'unexpected') setError(outcome.requestId ? t('web.common.unexpectedWithId', { requestId: outcome.requestId }) : t('web.common.unexpected'))
    running.current = false
    setBusy(false)
  }

  return (
    <SettingsDialog
      name="guest-name"
      title={t('web.guest.name.title')}
      description={<p>{t(reason)}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-guest-name-save="">
            {busy ? t('web.account.name.saving') : t('web.welcome.name.continue')}
          </PrimaryButton>
        </>
      }
    >
      <TextField id={`${id}-name`} name="name" label={t('web.welcome.name.label')} value={value} error={error ?? undefined} tellsError disabled={busy} autoComplete="name" autoFocus maxLength={200} onChange={event => setValue(event.target.value)} />
    </SettingsDialog>
  )
}

/**
 * For what is sent without a dialog of its own (a comment): `named()` is true at once for somebody with a name, and
 * otherwise once they gave it in `dialog`; false when they closed it, so nothing is sent and their words stay.
 */
export function useNameFirst(reason: string, client?: GuestNameProps['client']): { named(): Promise<boolean>; dialog: ReactNode } {
  const { session } = useSession()
  const name = session?.user.displayName?.trim()
  const [answer, setAnswer] = useState<{ give(named: boolean): void } | null>(null)
  const named = useCallback(() => (name || !session ? Promise.resolve(true) : new Promise<boolean>((resolve) => setAnswer({ give: resolve }))), [name, session])
  const close = (given: boolean) => {
    answer?.give(given)
    setAnswer(null)
  }
  return { named, dialog: answer ? <GuestName reason={reason} client={client} onClose={() => close(false)} onSaved={() => close(true)} /> : null }
}
