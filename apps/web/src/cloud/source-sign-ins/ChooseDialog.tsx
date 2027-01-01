/**
 * An Owner or Admin chooses whose sign-in is used at a source (CTL-7). It holds for the address of the source in every workspace of the organisation. The
 * dialog says before what ends with the choice. When somebody else chose meanwhile, it says so, and saving once more is then meant.
 */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PERSON_SOURCES_LIMITS, PersonSource, type PersonSourceMode, type WorkspacePersonSource } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ChoiceCards } from '../../settings/components/ChoiceCards'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import type { SettingsProblem } from '../../settings/settings-errors'
import { detailsOf, isHandledBySession } from '../../shell/errors'
import { SOURCE_CALLBACK_PATH } from '../../host/source-oauth'
import { tellTabs } from './message'
import { sourceProblem, whyOf, type SourcesClient } from './model'
import { THUMB } from './parts'

const CHOICES: ReadonlyArray<{ value: PersonSourceMode; name: string; hint: string }> = [
  { value: 'all', name: 'web.ownSignIns.choose.all', hint: 'web.ownSignIns.choose.allHint' },
  { value: 'own', name: 'web.ownSignIns.choose.own', hint: 'web.ownSignIns.choose.ownHint' },
  { value: 'both', name: 'web.ownSignIns.choose.both', hint: 'web.ownSignIns.choose.bothHint' },
]
const nameOf = (mode: PersonSourceMode): string => CHOICES.find(({ value }) => value === mode)!.name

export function ChooseDialog({ client, params, name, now, onClose, onChosen }: {
  client: SourcesClient
  params: { orgId: string; workspaceId: string; slug: string }
  name: string
  now: WorkspacePersonSource
  onClose(): void
  onChosen(next: WorkspacePersonSource): void
}) {
  const { t } = useTranslation()
  const id = useId()
  /** What holds: what the page showed, or what somebody else chose since. */
  const [held, setHeld] = useState<{ mode: PersonSourceMode; version: number | null; signedIn: number }>({ mode: now.mode, version: now.source?.version ?? null, signedIn: peopleOf(now.source) })
  const [mode, setMode] = useState<PersonSourceMode>(now.mode)
  const [unattended, setUnattended] = useState(now.source?.unattended ?? false)
  const [asksClient, setAsksClient] = useState(false)
  const [known, setKnown] = useState({ id: '', secret: '' })
  const [problem, setProblem] = useState<{ words: SettingsProblem; isClient: boolean } | null>(null)
  const [isSaving, setSaving] = useState(false)
  const running = useRef(false)
  const isPage = now.signIn?.by === 'page'
  const needsClient = asksClient && isPage && mode !== 'all'

  async function save() {
    if (running.current || (needsClient && !known.id.trim())) return
    running.current = true
    setSaving(true)
    setProblem(null)
    try {
      const own = needsClient ? { client: { id: known.id.trim(), ...(known.secret.trim() ? { secret: known.secret.trim() } : {}) } } : {}
      const { source } = await client.call('personSources.choose', { params, body: { mode, unattended: mode !== 'all' && unattended, version: held.version, ...own } })
      const changed = source.source?.id ?? now.source?.id
      if (changed) tellTabs(changed)
      onChosen(source)
    } catch (error) {
      if (isHandledBySession(error)) return
      const why = whyOf(error)
      if (why === 'client_needed') setAsksClient(true)
      if (why === 'changed_meanwhile') {
        const theirs = PersonSource.safeParse(detailsOf(error).source)
        setHeld(theirs.success ? { mode: theirs.data.mode, version: theirs.data.version, signedIn: peopleOf(theirs.data) } : { mode: 'all', version: null, signedIn: 0 })
      }
      setProblem({ words: sourceProblem(error), isClient: why === 'client_refused' })
    } finally {
      running.current = false
      setSaving(false)
    }
  }

  const ends = held.mode === mode
    ? null
    : mode === 'all' ? (held.signedIn > 0 ? t('web.ownSignIns.choose.endsOwn', { count: held.signedIn }) : t('web.ownSignIns.choose.needsOneForAll'))
      : mode === 'own' ? t('web.ownSignIns.choose.endsForAll') : null
  const words = problem && t(problem.words.key, { ...problem.words.values, mode: t(nameOf(held.mode)) })
  return (
    <SettingsDialog
      name="whose-sign-in"
      wide="lg"
      scrollBody
      title={t('web.ownSignIns.choose.title', { name })}
      description={<p>{t('web.ownSignIns.choose.intro')}</p>}
      busy={isSaving}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isSaving}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isSaving || (needsClient && !known.id.trim())} aria-busy={isSaving} data-whose-sign-in-save="">{t(isSaving ? 'web.ownSignIns.choose.saving' : 'web.ownSignIns.choose.save')}</PrimaryButton>
        </>
      }
    >
      <div className="@container flex min-w-0 flex-col gap-4">
        <h3 id={`${id}-whose`} className="sr-only">{t('web.ownSignIns.page.title')}</h3>
        <ChoiceCards<PersonSourceMode>
          labelledBy={`${id}-whose`}
          name="whose-sign-in"
          value={mode}
          disabled={isSaving}
          onPick={(picked: PersonSourceMode) => setMode(picked)}
          choices={CHOICES.map(({ value, name: is, hint }) => ({ value, name: t(is), hint: t(hint) }))}
        />
        {ends && <div data-whose-sign-in-ends=""><Notice tone="info">{ends}</Notice></div>}
        {mode !== 'all' && (
          <div className="flex items-start justify-between gap-4 text-label-sm">
            <div className="flex min-w-0 flex-col gap-0.5">
              <label htmlFor={`${id}-unattended`} className="font-medium">{t('web.ownSignIns.choose.unattended')}</label>
              <p id={`${id}-unattended-hint`} className="text-secondary">{t('web.ownSignIns.choose.unattendedHint')}</p>
            </div>
            <SettingsSwitch id={`${id}-unattended`} aria-describedby={`${id}-unattended-hint`} checked={unattended} disabled={isSaving} onChange={(event) => setUnattended(event.target.checked)} />
          </div>
        )}
        {isPage && mode !== 'all' && !asksClient && <button type="button" className={`self-start text-label-sm font-medium text-accent underline underline-offset-2 ${THUMB}`} onClick={() => setAsksClient(true)} data-own-client="">{t('web.ownSignIns.choose.ownClient')}</button>}
        {needsClient && (
          <fieldset className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-4" disabled={isSaving} data-own-client-form="">
            <legend className="px-1 text-label-sm font-medium">{t('web.ownSignIns.choose.client')}</legend>
            <p className="text-label-sm text-secondary">{t('web.ownSignIns.choose.clientHint')}</p>
            <p className="rounded bg-sunken px-2 py-1.5 font-mono text-label-sm break-all select-all" data-own-client-callback="">{`${window.location.origin}${SOURCE_CALLBACK_PATH}`}</p>
            <TextField id={`${id}-client`} label={t('web.ownSignIns.choose.clientId')} value={known.id} maxLength={PERSON_SOURCES_LIMITS.clientIdChars} autoComplete="off" spellCheck={false} error={problem?.isClient ? words : null} onChange={(event) => setKnown((one) => ({ ...one, id: event.target.value }))} />
            <TextField id={`${id}-secret`} type="password" label={t('web.ownSignIns.choose.clientSecret')} hint={t('web.ownSignIns.choose.clientSecretHint')} value={known.secret} maxLength={PERSON_SOURCES_LIMITS.clientSecretChars} {...KEY_FIELD} onChange={(event) => setKnown((one) => ({ ...one, secret: event.target.value }))} />
          </fieldset>
        )}
        {problem && !problem.isClient && <Notice>{words}</Notice>}
      </div>
    </SettingsDialog>
  )
}

const peopleOf = (source: PersonSource | null): number => (source ? source.people.signedIn + source.people.ended : 0)
