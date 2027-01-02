/**
 * The form of a person's own name (`display-name.ts`), on `/welcome` for someone who has none yet and on the account
 * page for everyone. A saved name reads the session again, so the header and every page show it at once. `/welcome`
 * asks for it as a step of its own (its button says Continue, and the page moves on once the session has the name).
 * `/invite` asks for it too (`InvitedName`): whoever accepts an invitation has a space and never sees `/welcome`.
 */
import { DISPLAY_NAME_MAX_LENGTH, type PlatformClient, type WorkArea } from '@nexgile/platform-client'
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { platform } from '../shell/platform'
import { sessionStore } from '../shell/session'
import { NAME_PROBLEM_KEYS, saveDisplayName } from './display-name'
import { WorkAreaField } from './first-run/WorkAreaField'
import { PrimaryButton, TextField } from './page-parts'

export interface NameFormProps {
  /** The name the person has now ('' for none). One that changed elsewhere (another tab, the account server) replaces what is typed. */
  initial: string
  label: string
  hint?: string
  /** The button's words; default: "Save name". */
  submitLabel?: string
  /** Focus the field when the form shows (a step that asks for nothing else). */
  autoFocus?: boolean
  /** Ask what they mostly do too: somebody new, whose home page follows it. The button is as wide as the fields then. */
  asksArea?: boolean
  /** Called once the name is saved and the session has it. */
  onSaved?: () => void
  /** Tests give a client of their own. */
  client?: Pick<PlatformClient, 'call'>
}

/** The name of somebody invited who has none, with the button that takes the invitation once it is saved. */
export function InvitedName({ submitLabel, onSaved }: { submitLabel: string; onSaved: () => void }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="invited-name" className="flex flex-col gap-3" data-invited-name="">
      <div className="flex flex-col gap-1">
        <h2 id="invited-name" className="text-label-lg font-semibold">{t('web.welcome.you.title')}</h2>
        <p className="text-label-sm text-foreground/70">{t('web.welcome.you.description')}</p>
      </div>
      <NameForm initial="" label={t('web.welcome.name.label')} hint={t('web.welcome.name.hint')} submitLabel={submitLabel} onSaved={onSaved} />
    </section>
  )
}

export function NameForm({ initial, label, hint, submitLabel, autoFocus = false, asksArea = false, onSaved, client = platform }: NameFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [value, setValue] = useState(initial)
  const [area, setArea] = useState<WorkArea | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [known, setKnown] = useState(initial)
  if (initial !== known) {
    setKnown(initial)
    setValue(initial)
    setError(null)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    setSaved(false)
    const outcome = await saveDisplayName(client, value, area)
    if (outcome.kind === 'saved') {
      setValue(outcome.displayName)
      // The name is saved either way: a refresh that fails keeps the old session, and the next one shows the name
      await sessionStore.refresh().catch(() => {})
      setSaved(true)
      onSaved?.()
    } else if (outcome.kind === 'invalid') setError(t(NAME_PROBLEM_KEYS[outcome.problem], { max: DISPLAY_NAME_MAX_LENGTH }))
    else if (outcome.kind === 'rateLimited') setError(t('web.account.name.error.rateLimited', { count: Math.max(1, Math.ceil(outcome.seconds / 60)) }))
    else if (outcome.kind === 'unexpected') setError(outcome.requestId ? t('web.common.unexpectedWithId', { requestId: outcome.requestId }) : t('web.common.unexpected'))
    setBusy(false)
  }

  return (
    <form onSubmit={submit} noValidate className={`flex flex-col ${asksArea ? 'gap-5' : 'gap-2'}`} data-name-form="">
      <TextField
        id={`${id}-name`}
        name="name"
        label={label}
        hint={hint}
        error={error ?? undefined}
        tellsError
        value={value}
        readOnly={busy}
        autoComplete="name"
        autoFocus={autoFocus}
        maxLength={200}
        onChange={event => {
          setValue(event.target.value)
          setSaved(false)
        }}
      />
      {asksArea && <WorkAreaField value={area} onChange={setArea} disabled={busy} />}
      <div className={asksArea ? 'flex flex-col' : 'flex items-center gap-3'}>
        <PrimaryButton type="submit" disabled={busy || value.trim() === initial.trim()}>{busy ? t('web.account.name.saving') : (submitLabel ?? t('web.account.name.save'))}</PrimaryButton>
        {saved && <span role="status" data-press-result="" className="text-label-sm text-foreground/70">{t('web.account.name.saved')}</span>}
      </div>
    </form>
  )
}
