/**
 * Puts the version of a project that the page shows into the app store of the organisation (#1775). When the project is there already, it is
 * a new version of it. What keeps it out, such as a password in a file, stands in the form with the way to the line.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, STUDIO_PROJECT_LIMITS as L, STUDIO_STORE_AREAS, STUDIO_STORE_LIMITS, type StudioProject, type StudioStoreArea, type StudioStoreEntry, type StudioStoreRefusal } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { Problem } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { studioProjectPath, studioStoreEntryPath } from '../paths'
import { nameOf, textOf } from '../project/name'
import { FIELD, LABEL, useStep, WordsField } from '../release/parts'
import { useUnits } from '../units/Belongs'
import { wayTo } from '../units/unit-words'
import { Refused } from './parts'
import { AREAS, refusalOf, storeProblem } from './store-words'

export interface PutInProps {
  client: StudioClient
  project: StudioProject
  /** The version that the page shows. */
  version: number
  onClose(): void
}

export function PutInDialog(props: PutInProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const { client, project, onClose } = props
  const read = useCallback(async (signal: AbortSignal) => {
    const { entries } = await client.call('studio.store.list', { params: { orgId } }, { signal })
    return { entry: entries.find(({ projectId }) => projectId === project.id) ?? null }
  }, [client, orgId, project.id])
  const { value, error, again } = useRead(read)
  if (value) return <Form {...props} entry={value.entry} />
  return (
    <SettingsDialog name="studio-store-put-in" title={t('studio.store.putIn.title')} wide="lg" onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>}>
      {error === null ? <LoadingRows label={t('studio.store.loading')} /> : <Problem error={error} onRetry={again} />}
    </SettingsDialog>
  )
}

const PLACE_WORDS: Readonly<Record<StudioStoreRefusal['places'][number]['what'], string>> = {
  mistake: 'studio.store.place.mistake', secret: 'studio.store.place.secret', address: 'studio.store.place.address', person: 'studio.store.place.person',
}

function Places({ refusal: { places, total }, hrefOf }: { refusal: StudioStoreRefusal; hrefOf(file: string, line: number | null): string }) {
  const { t } = useTranslation()
  return (
    <>
      <ul role="list" className="mt-2 flex min-w-0 flex-col gap-2" data-store-places={total}>
        {places.map(({ file, line, what, text }, index) => (
          <li key={index} className="min-w-0" data-store-place={what}>
            <ShellLink href={hrefOf(file, line)} className="font-mono text-label-sm underline underline-offset-2 wrap-anywhere">{line === null ? file : t('studio.canvas.place', { file, line })}</ShellLink>
            <span dir="auto" className="block wrap-anywhere">{t(PLACE_WORDS[what], { text: written(text ?? '') })}</span>
          </li>
        ))}
      </ul>
      {total > places.length && <p className="mt-2">{t('studio.store.place.first', { shown: formatNumber(places.length), all: formatNumber(total) })}</p>}
    </>
  )
}

function Form({ client, project, version, onClose, entry }: PutInProps & { entry: StudioStoreEntry | null }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const id = useId()
  const last = entry?.open ?? entry?.newest
  const [title, setTitle] = useState(last?.title ?? project.title)
  const [description, setDescription] = useState(last?.description ?? project.description)
  const [area, setArea] = useState<StudioStoreArea | ''>(last?.area ?? '')
  const [note, setNote] = useState('')
  /** More people find it in the store than see the project: only some do (ORG-1), or only those of its unit, and the entry is for others too (ORG-3). */
  const units = useUnits(client)?.units ?? []
  const isWider = entry !== null && project.unit !== undefined && !wayTo(units, entry.unit?.id ?? null).some(({ id: above }) => above === project.unit!.id) && entry.unit?.id !== project.unit.id
  const isShut = project.access === 'people' || isWider
  const seenIn = entry ? entry.unit : project.unit
  const [isForAll, setIsForAll] = useState(false)
  const [missing, setMissing] = useState<readonly ('title' | 'description' | 'area' | 'forAll')[]>([])
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, storeProblem)
  const mayApprove = memberAllows(org, 'studio.store.approve')
  // The first field that is missing, in the order of the form
  useEffect(() => {
    const [first] = missing
    if (first) document.getElementById(`${id}-form`)?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [missing, id])
  const send = () => {
    const about = { title: nameOf(title), description: textOf(description), area, note: textOf(note) }
    const without = [...(['title', 'description', 'area'] as const).filter((field) => about[field] === ''), ...(isShut && !isForAll ? ['forAll'] as const : [])]
    setMissing(without)
    if (without.length > 0) return
    void run('putIn', async ({ isThere }) => {
      const body = { projectId: project.id, version, ...(entry && { entryId: entry.id }), ...about, area: about.area as StudioStoreArea, ...(isShut && { ofPrivate: true as const }) }
      const put = await once(body, (idempotencyKey) => client.call('studio.store.putIn', { params: { orgId }, body }, { idempotencyKey }))
      if (isThere()) navigateShell(studioStoreEntryPath(slug, put.id, { version: put.newest && put.open ? String(put.open.number) : null }))
    })
  }
  const refusal = refusalOf(error)
  const change = (set: (text: string) => void) => (text: string) => { set(text); setMissing([]) }
  const isOut = entry?.withdrawn !== null && entry !== null
  return (
    <SettingsDialog
      name="studio-store-put-in" title={entry ? t('studio.store.putIn.titleNew') : t('studio.store.putIn.title')} wide="lg" scrollBody busy={busy !== null} onClose={onClose} onSubmit={send}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null || isOut}>{busy ? t('studio.store.putIn.busy') : t('studio.store.putIn.button')}</PrimaryButton></>}
    >
      <p className="text-label-sm text-secondary">{t('studio.store.putIn.about', { version })} {mayApprove ? t('studio.store.putIn.youApprove') : t('studio.store.putIn.whoApproves')}</p>
      {isOut && <p role="alert" className="text-label-sm">{t('studio.store.refused.withdrawn')} <ShellLink href={studioStoreEntryPath(slug, entry.id)} className="underline underline-offset-2">{t('studio.store.putIn.open')}</ShellLink></p>}
      <div id={`${id}-form`} className="flex min-w-0 flex-col gap-4">
        <TextField id={`${id}-title`} label={t('studio.projects.title')} value={title} maxLength={L.title} dir="auto" autoFocus autoComplete="off" disabled={busy !== null} error={missing.includes('title') ? t('studio.projects.titleMissing') : null} onChange={(event) => change(setTitle)(event.target.value)} />
        <WordsField name="store-description" label={t('studio.store.putIn.description')} hint={t('studio.store.putIn.descriptionHint')} value={description} maxLength={L.description} isMissing={missing.includes('description')} disabled={busy !== null} onChange={change(setDescription)} />
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-area`} className={LABEL}>{t('studio.store.find.area')}</label>
          <select id={`${id}-area`} value={area} disabled={busy !== null} aria-required="true" aria-invalid={missing.includes('area') || undefined} aria-describedby={missing.includes('area') ? `${id}-area-missing` : undefined} onChange={(event) => change((next) => setArea(next as StudioStoreArea))(event.target.value)} className={`${FIELD} h-9 w-full`} data-store-area-choice="">
            <option value="">{t('studio.store.putIn.choose')}</option>
            {STUDIO_STORE_AREAS.map((one) => <option key={one} value={one}>{t(AREAS[one].label)}</option>)}
          </select>
          {missing.includes('area') && <p id={`${id}-area-missing`} className="text-label-sm text-destructive">{t('studio.store.putIn.areaMissing')}</p>}
        </div>
        {entry && <WordsField name="store-note" label={t('studio.store.note.new')} hint={t('studio.store.note.hint')} value={note} maxLength={STUDIO_STORE_LIMITS.note} disabled={busy !== null} onChange={setNote} />}
        {isShut && (
          <div className="flex min-w-0 flex-col gap-1">
            <label className="flex min-w-0 cursor-pointer items-start gap-2.5 text-label-sm">
              <input
                type="checkbox" checked={isForAll} disabled={busy !== null} aria-required="true" aria-invalid={missing.includes('forAll') || undefined} aria-describedby={missing.includes('forAll') ? `${id}-all-missing` : undefined}
                onChange={(event) => { setIsForAll(event.target.checked); setMissing([]) }} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-store-of-private=""
              />
              <span className="min-w-0 wrap-anywhere">{seenIn?.name ? t('studio.unit.store.forUnit', { name: written(seenIn.name) }) : t('studio.access.store.forAll')}</span>
            </label>
            {missing.includes('forAll') && <p id={`${id}-all-missing`} className="text-label-sm text-destructive">{t('studio.access.store.forAllMissing')}</p>}
          </div>
        )}
      </div>
      <Refused error={error}>{refusal && <Places refusal={refusal} hrefOf={(file, line) => studioProjectPath(slug, project.id, 'code', { file, line: line === null ? null : String(line) })} />}</Refused>
    </SettingsDialog>
  )
}
