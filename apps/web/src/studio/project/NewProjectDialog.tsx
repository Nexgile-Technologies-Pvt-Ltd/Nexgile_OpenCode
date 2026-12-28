/** Makes a project: its name, and what it begins with, which is nothing or a template (STU-4, TMS-2). */
import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_PROJECT_LIMITS, type StudioProjectAccessKind } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useGap } from '../gaps'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { usePress } from '../meanwhile'
import { useOnce } from '../once'
import { studioProjectPath, studioStorePath } from '../paths'
import { FIELD } from '../release/parts'
import { studioProblem } from '../studio-errors'
import { BEGINNINGS, filesOf, type Beginning } from './beginning'
import { nameOf } from './name'

export function BeginningChoice({ chosen, disabled, onChoose }: { chosen: Beginning; disabled: boolean; onChoose(beginning: Beginning): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={`${id}-hint`} disabled={disabled} data-studio-beginning={chosen}>
      <legend className="text-label-sm font-medium">{t('studio.templates.heading')}</legend>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('studio.templates.hint')}</p>
      {(Object.keys(BEGINNINGS) as Beginning[]).map((one) => {
        const { title, text, when, whenNot } = BEGINNINGS[one]
        return (
          <label key={one} className="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 text-label-sm hover:bg-fill-hover has-checked:border-accent has-checked:bg-fill-selected has-focus-visible:ring-2 has-focus-visible:ring-accent">
            <input type="radio" name={`${id}-beginning`} value={one} checked={chosen === one} onChange={() => onChoose(one)} aria-labelledby={`${id}-${one}`} aria-describedby={`${id}-${one}-text`} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] outline-none" />
            <span className="min-w-0 wrap-anywhere">
              <span id={`${id}-${one}`} className="block font-medium">{t(title)}</span>
              <span id={`${id}-${one}-text`} className="block text-secondary">
                {t(text)}
                {when && <span className="mt-1 block"><span className="font-medium text-foreground">{t('studio.templates.when')}</span> {t(when)}</span>}
                {whenNot && <span className="block"><span className="font-medium text-foreground">{t('studio.templates.whenNot')}</span> {t(whenNot)}</span>}
              </span>
            </span>
          </label>
        )
      })}
    </fieldset>
  )
}

/** Who sees the project from its first moment (ORG-1). Null: the person did not choose, so it is as the organisation says. */
function WhoSees({ client, orgId, chosen, disabled, onChoose }: { client: StudioClient; orgId: string; chosen: StudioProjectAccessKind | null; disabled: boolean; onChoose(access: StudioProjectAccessKind): void }) {
  const { t } = useTranslation()
  const id = useId()
  const read = useCallback((signal: AbortSignal) => client.call('studio.access.settings', { params: { orgId } }, { signal }), [client, orgId])
  const { value } = useRead(read)
  // Without an answer nothing is offered that may not be so: the service makes it as the organisation says
  const now = chosen ?? value?.newProjects
  if (!now) return null
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium">{t('studio.access.who.label')}</label>
      <select id={id} value={now} disabled={disabled} onChange={(event) => onChoose(event.target.value as StudioProjectAccessKind)} className={`${FIELD} h-10`} data-new-project-access="">
        <option value="everyone">{t('studio.access.who.everyone')}</option>
        <option value="people">{t('studio.access.who.onlyMe')}</option>
      </select>
    </div>
  )
}

export function NewProjectDialog({ client, orgId, orgSlug, onClose }: { client: StudioClient; orgId: string; orgSlug: string; onClose(): void }) {
  const { t } = useTranslation()
  const [title, setTitle] = useState('')
  const [beginning, setBeginning] = useState<Beginning>('empty')
  const [access, setAccess] = useState<StudioProjectAccessKind | null>(null)
  const { personal } = useCurrentOrg()
  const hasAccess = useGap('org', orgId) && !personal
  const [error, setError] = useState<unknown>(null)
  const [isMissing, setIsMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  // The same project for a second press after a lost answer, and a new one for another name or beginning
  const once = useOnce()
  const press = usePress()
  const make = async () => {
    const wanted = nameOf(title)
    if (busy) return
    setIsMissing(wanted === '')
    if (wanted === '') return field.current?.focus()
    const now = press()
    setBusy(true)
    setError(null)
    try {
      const files = await filesOf(beginning, wanted)
      const message = beginning === 'empty' ? '' : t('studio.templates.message', { template: t(BEGINNINGS[beginning].title) })
      const body = { title: wanted, files, message, ...(access && { access }) }
      const { id } = await once(body, (idempotencyKey) => client.call('studio.projects.create', { params: { orgId }, body }, { idempotencyKey }))
      if (now.isThere()) navigateShell(studioProjectPath(orgSlug, id))
    } catch (caught) {
      setError(caught)
      setBusy(false)
      now.failed(caught)
    }
  }
  const problem = error === null ? null : studioProblem(error)
  return (
    <SettingsDialog
      name="studio-new-project"
      title={t('studio.projects.new')}
      wide="lg"
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => void make()}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{t('studio.projects.make')}</PrimaryButton></>}
    >
      <TextField
        ref={field} id="studio-project-title" label={t('studio.projects.title')} hint={t('studio.projects.titleHint')} value={title} maxLength={STUDIO_PROJECT_LIMITS.title} dir="auto" autoFocus autoComplete="off"
        error={isMissing ? t('studio.projects.titleMissing') : null} onChange={(event) => { setTitle(event.target.value); setIsMissing(false) }}
      />
      {hasAccess && <WhoSees client={client} orgId={orgId} chosen={access} disabled={busy} onChoose={setAccess} />}
      <p className="text-label-sm text-secondary">{t('studio.templates.more')} <ShellLink href={studioStorePath(orgSlug)} className="font-medium text-accent underline underline-offset-2" data-new-project-store="">{t('studio.home.toStore')}</ShellLink></p>
      <BeginningChoice chosen={beginning} disabled={busy} onChoose={setBeginning} />
      {problem && !problem.silent && <RequestError problem={problem} />}
    </SettingsDialog>
  )
}
