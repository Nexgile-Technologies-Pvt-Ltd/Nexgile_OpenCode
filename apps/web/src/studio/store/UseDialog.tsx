/** Makes a project out of one of the app store (#1775): a full copy under a name of its own, and what it still needs before it works for real. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_PROJECT_LIMITS as L, type StudioStoreSummary } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { studioProjectPath } from '../paths'
import { nameOf } from '../project/name'
import { useStep } from '../release/parts'
import { UnitField } from '../units/Belongs'
import type { UnitId } from '../units/unit-words'
import { NeedsList } from './Needs'
import { Refused } from './parts'
import type { OnShelf } from './shelf'
import { storeProblem } from './store-words'

interface UseProps {
  client: StudioClient
  one: OnShelf
  summary: StudioStoreSummary
}

/** `about`: the id of the title that says which one, where a page has many of them. */
export function UseButton({ about, className = 'min-h-10', ...props }: UseProps & { about?: string; className?: string }) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const id = useId()
  return (
    <>
      <PrimaryButton id={id} aria-labelledby={about && `${id} ${about}`} onClick={() => setIsOpen(true)} className={className} data-store-use="">{t('studio.store.use.button')}</PrimaryButton>
      {isOpen && <UseDialog {...props} onClose={() => setIsOpen(false)} />}
    </>
  )
}

function UseDialog({ client, one: { title: name, description, from }, summary, onClose }: UseProps & { onClose(): void }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const [title, setTitle] = useState(() => startOf(nameOf(name), L.title))
  const [isMissing, setIsMissing] = useState(false)
  const [unitId, setUnitId] = useState<UnitId | undefined>(undefined)
  const field = useRef<HTMLInputElement>(null)
  // The same project for a second press after a lost answer
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, storeProblem)
  const make = () => {
    const wanted = nameOf(title)
    setIsMissing(wanted === '')
    if (wanted === '') return field.current?.focus()
    void run('use', async ({ isThere }) => {
      const body = {
        from: 'given' in from ? { givenId: from.given.id, number: from.given.number } : 'ready' in from ? { ready: from.ready } : { entryId: from.entry.id, number: from.version.number }, title: wanted, description,
        message: startOf(t('studio.store.use.message', { name }), L.message), ...(unitId !== undefined && { unitId }),
      }
      const { id } = await once(body, (idempotencyKey) => client.call('studio.store.use', { params: { orgId }, body }, { idempotencyKey }))
      if (isThere()) navigateShell(studioProjectPath(slug, id))
    })
  }
  return (
    <SettingsDialog
      name="studio-store-use" title={t('studio.store.use.title', { name: written(name) })} wide="lg" scrollBody busy={busy !== null} onClose={onClose} onSubmit={make}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{t('studio.projects.make')}</PrimaryButton></>}
    >
      <p className="text-label-sm text-secondary">{t('studio.store.use.about')}</p>
      <TextField
        ref={field} id="studio-store-title" label={t('studio.projects.title')} hint={t('studio.projects.titleHint')} value={title} maxLength={L.title} dir="auto" autoFocus autoComplete="off"
        error={isMissing ? t('studio.projects.titleMissing') : null} onChange={(event) => { setTitle(event.target.value); setIsMissing(false) }}
      />
      <UnitField client={client} value={unitId} onChange={setUnitId} disabled={busy !== null} hint={t('studio.unit.belongs.hint')} />
      <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-sunken p-3 sm:p-4">
        <h3 className="text-label font-semibold">{t('studio.store.use.needs')}</h3>
        <NeedsList needs={summary.needs} />
      </div>
      <Refused error={error} />
    </SettingsDialog>
  )
}
