/**
 * A save that a lock refused (ORG-4): why, and the way to keep what was changed as a project of its own. Here nothing changes: the locked
 * project stays as it is, and what the person changed stays in this browser until the lock ends or they throw it away.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, STUDIO_PROJECT_LIMITS as L, type StudioProject, type StudioSave } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import type { StudioClient } from '../home-store'
import { LINE } from '../layout'
import { usePress } from '../meanwhile'
import { useOnce } from '../once'
import { nameOf } from '../project/name'
import { lockedOf, studioProblem } from '../studio-errors'
import { UnitField } from '../units/Belongs'
import type { UnitId } from '../units/unit-words'

export interface CopyOf {
  client: StudioClient
  project: StudioProject
  /** What was not saved, as a save sends it. Null: it is not right yet, and the page says what is wrong. */
  change(): StudioSave | null | Promise<StudioSave | null>
}

/** The page that the person is at, in the copy: it has the same files. */
const samePlaceIn = (from: string, to: string): string => `${window.location.pathname}${window.location.search}`.replace(from, to)

/** Calls `onEnd` once the page knew the lock that refused a save, and it is gone: the same save goes through now. */
export function useLockEnd(refused: unknown, locks: StudioProject['locks'], onEnd: () => void): void {
  const id = lockedOf(refused)?.lock.id ?? null
  const isThere = locks?.some((lock) => lock.id === id) ?? false
  const seen = useRef<string | null>(null)
  const latest = useRef(onEnd)
  latest.current = onEnd
  useEffect(() => {
    if (id !== null && isThere) seen.current = id
    else if (id !== null && seen.current === id) {
      seen.current = null
      latest.current()
    }
  }, [id, isThere])
}

export function LockedSave({ refused, copy }: { refused: unknown; copy: CopyOf }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [isOpen, setIsOpen] = useState(false)
  const problem = studioProblem(refused)
  return (
    <div className={LINE} data-locked-save={lockedOf(refused)?.lock.path}>
      <p className="min-w-0 flex-1 basis-72 wrap-anywhere"><span className="font-medium text-destructive">{t(problem.key, problem.values)}</span> {t('studio.locks.copy.kept')}</p>
      {memberAllows(org, 'studio.project.create') && <SecondaryButton onClick={() => setIsOpen(true)} data-save-copy="">{t('studio.locks.copy.open')}</SecondaryButton>}
      {isOpen && <CopyDialog {...copy} orgId={org.orgId} onClose={() => setIsOpen(false)} />}
    </div>
  )
}

function CopyDialog({ client, project, change, orgId, onClose }: CopyOf & { orgId: string; onClose(): void }) {
  const { t } = useTranslation()
  const [title, setTitle] = useState(() => startOf(t('studio.project.copy.name', { name: project.title }), L.title))
  const [unitId, setUnitId] = useState<UnitId | undefined>(undefined)
  const [isMissing, setIsMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const field = useRef<HTMLInputElement>(null)
  const once = useOnce()
  const press = usePress()
  /** The copy is there, and the change did not arrive in it: the next press goes on with this one. */
  const made = useRef<{ from: number; id: string; version: number; title: string } | null>(null)
  const make = async (wanted: string): Promise<string | null> => {
    const what = await change()
    if (!what) return null
    if (made.current?.from !== what.base) {
      const body = { title: wanted, description: project.description, message: t('studio.project.copy.message', { name: project.title, version: what.base }), from: { projectId: project.id, version: what.base }, ...(unitId !== undefined && { unitId }) }
      const { id, version } = await once(body, (idempotencyKey) => client.call('studio.projects.create', { params: { orgId }, body }, { idempotencyKey }))
      made.current = { from: what.base, id, version, title: wanted }
    }
    const copy = made.current
    const params = { orgId, projectId: copy.id }
    if (copy.title !== wanted) {
      await client.call('studio.projects.update', { params, body: { title: wanted } })
      copy.title = wanted
    }
    const body = { ...what, base: copy.version }
    await once({ ...body, to: copy.id }, (idempotencyKey) => client.call('studio.versions.save', { params, body }, { idempotencyKey }))
    return copy.id
  }
  const send = async () => {
    const wanted = nameOf(title)
    if (busy) return
    setIsMissing(wanted === '')
    if (wanted === '') return field.current?.focus()
    const now = press()
    setBusy(true)
    setError(null)
    try {
      const id = await make(wanted)
      onClose()
      // The person has said what becomes of their changes, so the page does not ask again
      if (id !== null && now.isThere()) navigateShell(samePlaceIn(project.id, id), { asked: true })
    } catch (caught) {
      setError(caught)
      setBusy(false)
      now.failed(caught)
    }
  }
  const problem = error === null ? null : studioProblem(error)
  return (
    <SettingsDialog
      name="studio-save-copy" title={t('studio.locks.copy.title')} wide busy={busy} onClose={onClose} onSubmit={() => void send()}
      description={<p>{t('studio.locks.copy.text')}{project.access === 'people' && ` ${t('studio.access.copy')}`}</p>}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-copy-send="">{t(busy ? 'studio.code.saving' : 'studio.locks.copy.button')}</PrimaryButton></>}
    >
      <TextField
        ref={field} id="studio-copy-title" label={t('studio.projects.title')} value={title} maxLength={L.title} dir="auto" autoFocus autoComplete="off" disabled={busy}
        error={isMissing ? t('studio.projects.titleMissing') : null} onChange={(event) => { setTitle(event.target.value); setIsMissing(false) }}
      />
      <UnitField client={client} from={project.unit?.id} value={unitId} onChange={setUnitId} disabled={busy || made.current !== null} hint={t('studio.unit.belongs.hint')} />
      {problem && !problem.silent && <RequestError problem={problem} />}
    </SettingsDialog>
  )
}
