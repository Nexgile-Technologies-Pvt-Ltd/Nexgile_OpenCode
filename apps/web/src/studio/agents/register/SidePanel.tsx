/**
 * Beside the list (LIB-1): the folders and the tags with how many agents each one leaves, the lists that this person keeps, and for whoever may
 * decide it, whether a release needs somebody who answers for each agent. The folders, tags and lists are links, so each one can be sent on.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, FolderPlus, Pencil, Trash2, X } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { manyOf, registryKeyOf, STUDIO_REGISTRY_LIMITS as L, type StudioFolder, type StudioRegistryList, type StudioRegistryView } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { ShellLink } from '../../../shell/ShellLink'
import type { StudioClient } from '../../home-store'
import { useOnce } from '../../once'
import { useStep } from '../../release/parts'
import { studioProblem, untilGone } from '../../studio-errors'
import { Refused } from './dialogs'
import { EVERYTHING, filtersPath, isFiltered, isSameFilters, withFilters, type Filters } from './filters'
import { conflictOf, registryProblem } from './registry-words'

/** Tags that stand here at first. */
const MOST = 12
const SMALL = 'inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 text-label-sm font-medium text-accent outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-lg:min-h-10'
const TITLE = 'text-label font-semibold'

/** A new folder, or another name for one. */
function FolderForm({ client, orgId, folder, onDone, onRead, onClose }: { client: StudioClient; orgId: string; folder: StudioFolder | null; onDone(folder: StudioFolder): void; onRead(): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState(folder?.name ?? '')
  /** The name that the person saw: it goes with the change. */
  const [before, setBefore] = useState(folder?.name ?? '')
  const [isMissing, setMissing] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, registryProblem)
  const send = () => {
    setMissing(name.trim() === '')
    if (name.trim() === '') return
    void run('folder', async ({ isThere }) => {
      try {
        const body = { name: name.trim() }
        const now = folder
          ? await client.call('studio.registry.renameFolder', { params: { orgId, folderId: folder.id }, body: { ...body, before } })
          : await once(body, (idempotencyKey) => client.call('studio.registry.makeFolder', { params: { orgId }, body }, { idempotencyKey }))
        onRead()
        if (isThere()) onDone(now)
      } catch (caught) {
        const conflict = conflictOf(caught)
        if (conflict?.reason === 'renamed') {
          setBefore(conflict.name)
          onRead()
        }
        throw caught
      }
    })
  }
  return (
    <SettingsDialog
      name="registry-folder-name" title={t(folder ? 'studio.registry.folders.rename' : 'studio.registry.folders.new')} busy={busy !== null} onClose={onClose} onSubmit={send}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{busy ? t('studio.registry.note.busy') : t(folder ? 'studio.registry.note.save' : 'studio.registry.folders.make')}</PrimaryButton></>}
    >
      <Refused error={error} />
      <TextField id={`${id}-name`} label={t('studio.registry.folders.name')} value={name} maxLength={L.name} dir="auto" autoFocus autoComplete="off" disabled={busy !== null} error={isMissing ? t('studio.registry.folders.nameMissing') : null} onChange={(event) => { setName(event.target.value); setMissing(false) }} data-folder-name="" />
    </SettingsDialog>
  )
}

/** Keeps the filters and the order of now under a name. */
export function KeepDialog({ client, orgId, filters, onKept, onClose }: { client: StudioClient; orgId: string; filters: Filters; onKept(): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState('')
  const [isMissing, setMissing] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, registryProblem)
  const isTaken = conflictOf(error)?.reason === 'name_taken'
  const send = () => {
    setMissing(name.trim() === '')
    if (name.trim() === '') return
    void run('keep', async ({ isThere }) => {
      const body = { name: name.trim(), filters, again: isTaken }
      await once(body, (idempotencyKey) => client.call('studio.registry.keepView', { params: { orgId }, body }, { idempotencyKey }))
      onKept()
      if (isThere()) onClose()
    })
  }
  return (
    <SettingsDialog
      name="registry-keep" title={t('studio.registry.views.keep')} busy={busy !== null} onClose={onClose} onSubmit={send}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{busy ? t('studio.registry.note.busy') : t(isTaken ? 'studio.registry.views.again' : 'studio.registry.note.save')}</PrimaryButton></>}
    >
      <p className="text-label-sm text-secondary">{t('studio.registry.views.about')}</p>
      {isTaken ? <p role="alert" dir="auto" className="text-label-sm wrap-anywhere" data-registry-refused="">{t('studio.registry.views.taken', { name: written(name.trim()) })}</p> : <Refused error={error} />}
      <TextField id={`${id}-name`} label={t('studio.registry.views.name')} value={name} maxLength={L.name} dir="auto" autoFocus autoComplete="off" disabled={busy !== null} error={isMissing ? t('studio.registry.views.nameMissing') : null} onChange={(event) => { setName(event.target.value); setMissing(false) }} data-view-name="" />
    </SettingsDialog>
  )
}

/** Whether a release needs somebody who answers for each agent. It holds at once, and says so when it did not work. */
function OwnersNeeded({ client, orgId, isNeeded, mayDecide, onRead }: { client: StudioClient; orgId: string; isNeeded: boolean; mayDecide: boolean; onRead(): void }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep(undefined, registryProblem)
  const [wanted, setWanted] = useState<boolean | null>(null)
  const change = (ownersNeeded: boolean) => {
    setWanted(ownersNeeded)
    void run('settings', async () => {
      try {
        await client.call('studio.registry.settings', { params: { orgId }, body: { ownersNeeded } })
        onRead()
      } catch (caught) {
        setWanted(null)
        throw caught
      }
    })
  }
  if (!mayDecide) return isNeeded ? <Part title={t('studio.registry.needed.title')}><p className="text-label-sm text-secondary" data-owners-needed="yes">{t('studio.registry.needed.is')}</p></Part> : null
  return (
    <Part title={t('studio.registry.needed.title')}>
      <label className="flex min-w-0 items-start gap-2 text-label-sm">
        <input type="checkbox" checked={wanted ?? isNeeded} aria-disabled={busy !== null} onChange={(event) => { if (busy === null) change(event.target.checked) }} className="mt-0.5 size-4 shrink-0" data-owners-needed="" />
        <span className="min-w-0">{t('studio.registry.needed.label')}</span>
      </label>
      <Refused error={error} />
    </Part>
  )
}

function Part({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <div className="flex min-h-8 min-w-0 items-center justify-between gap-2"><h2 id={id} className={TITLE}>{title}</h2>{action}</div>
      {children}
    </section>
  )
}

export interface SidePanelProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  said: StudioRegistryList
  filters: Filters
  views: readonly StudioRegistryView[]
  /** In their place: why they are missing. */
  viewsMissing: ReactNode
  mayEdit: boolean
  mayDecide: boolean
  /** Something was changed: read again. */
  onRead(): void
  onViews(): void
  onFilters(next: Filters): void
}

export function SidePanel({ client, orgId, orgSlug, said: { choices, ownersNeeded }, filters, views, viewsMissing, mayEdit, mayDecide, onRead, onViews, onFilters }: SidePanelProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const [showsAll, setShowsAll] = useState(false)
  const [dialog, setDialog] = useState<{ form: StudioFolder | null } | { deletes: StudioFolder } | { drops: StudioRegistryView } | null>(null)
  const close = () => setDialog(null)
  // Of several folders each one is marked, and none can be renamed here
  const [foldersNow, tagsNow] = [manyOf(filters.folder), manyOf(filters.tag)]
  const chosenTags = tagsNow.map(registryKeyOf)
  const folder = foldersNow.length === 1 ? choices.folders.find((one) => one.id === foldersNow[0]) : undefined
  const tags = showsAll ? choices.tags : choices.tags.slice(0, MOST)
  const place = [...foldersNow.map((key) => (key === 'none' ? t('studio.registry.folders.none') : written(choices.folders.find(({ id }) => id === key)?.name ?? ''))), ...tagsNow.map((tag) => written(tag))].filter(Boolean).join(', ')
  const row = (key: string, name: string, count: number, change: Partial<Record<'folder', string | undefined>>, isNow: boolean) => (
    <li key={key} className="min-w-0">
      <ShellLink
        href={filtersPath(orgSlug, withFilters(filters, change))} aria-current={isNow ? 'true' : undefined} data-registry-folder={key}
        className={`flex min-h-8 min-w-0 items-center justify-between gap-2 px-2 py-1 text-label-sm hover:bg-fill-hover max-lg:min-h-10 ${isNow ? 'bg-accent-tint font-semibold text-accent' : ''}`}
      >
        <span dir="auto" className="min-w-0 wrap-anywhere">{name}</span><span className="shrink-0 text-secondary tabular-nums">{formatNumber(count)}</span>
      </ShellLink>
    </li>
  )
  return (
    <aside aria-label={t('studio.registry.side')} className="min-w-0 rounded-xl border border-border bg-raised shadow-lift-1 lg:p-4" data-registry-side="">
      <button type="button" aria-expanded={isOpen} aria-controls={`${id}-parts`} onClick={() => setOpen(!isOpen)} className="flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-xl px-4 py-2 text-start text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent lg:hidden" data-registry-side-open="">
        <span dir="auto" className="min-w-0 wrap-anywhere">{place === '' ? t('studio.registry.side') : t('studio.registry.sideNow', { place })}</span>
        <ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${isOpen ? 'rotate-180' : ''}`} />
      </button>
      <div id={`${id}-parts`} className={`min-w-0 flex-col gap-5 max-lg:border-t max-lg:border-border max-lg:p-4 lg:flex ${isOpen ? 'flex' : 'hidden'}`}>
        <Part
          title={t('studio.registry.folders.title')}
          action={mayEdit && choices.folders.length < L.folders && <button type="button" onClick={() => setDialog({ form: null })} aria-label={t('studio.registry.folders.new')} title={t('studio.registry.folders.new')} className={SMALL} data-new-folder=""><FolderPlus aria-hidden="true" className="size-4" /></button>}
        >
          <ul role="list" className="flex max-h-96 min-w-0 flex-col gap-0.5 overflow-y-auto p-0.5" data-registry-folders={choices.folders.length}>
            {row('all', t('studio.registry.folders.all'), choices.inAnyFolder + choices.inNoFolder, { folder: undefined }, filters.folder === undefined)}
            {choices.folders.map((one) => row(one.id, written(one.name), one.count, { folder: one.id }, foldersNow.includes(one.id)))}
            {row('none', t('studio.registry.folders.none'), choices.inNoFolder, { folder: 'none' }, foldersNow.includes('none'))}
          </ul>
          {mayEdit && folder && (
            <div className="flex min-w-0 flex-wrap gap-x-2" data-folder-actions="">
              <button type="button" onClick={() => setDialog({ form: folder })} aria-label={t('studio.registry.folders.renameOf', { name: written(folder.name) })} className={SMALL} data-rename-folder=""><Pencil aria-hidden="true" className="size-3.5" />{t('studio.registry.folders.renameShort')}</button>
              <button type="button" onClick={() => setDialog({ deletes: folder })} aria-label={t('studio.registry.folders.deleteOf', { name: written(folder.name) })} className={`${SMALL} text-destructive`} data-delete-folder=""><Trash2 aria-hidden="true" className="size-3.5" />{t('common.delete')}</button>
            </div>
          )}
        </Part>
        {choices.tags.length > 0 && (
          <Part title={t('studio.registry.tags')}>
            <ul role="list" className="flex min-w-0 flex-wrap gap-1.5" data-registry-tags={choices.tags.length}>
              {tags.map(({ tag, count }) => {
                const isNow = chosenTags.includes(registryKeyOf(tag))
                return (
                  <li key={tag} className="min-w-0 max-w-full">
                    <ShellLink href={filtersPath(orgSlug, withFilters(filters, { tag: isNow ? tagsNow.filter((one) => registryKeyOf(one) !== registryKeyOf(tag)) : tag }))} aria-current={isNow ? 'true' : undefined} data-registry-tag={tag} className={`inline-flex min-h-7 max-w-full items-center rounded-full border px-2.5 py-0.5 text-label-sm hover:bg-fill-hover max-lg:min-h-10 ${isNow ? 'border-accent bg-accent-tint font-medium text-accent' : 'border-border'}`}>
                      <span dir="auto" className="min-w-0 wrap-anywhere">{written(tag)}</span><span className="sr-only">, {t('studio.agents.count', { count, number: formatNumber(count) })}</span>
                    </ShellLink>
                  </li>
                )
              })}
            </ul>
            {choices.tags.length > MOST && <button type="button" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)} className={`${SMALL} self-start`}>{showsAll ? t('studio.registry.tagsFewer') : t('studio.registry.tagsAll', { number: formatNumber(choices.tags.length) })}</button>}
          </Part>
        )}
        {viewsMissing}
        {views.length > 0 && (
          <Part title={t('studio.registry.views.title')}>
            <ul role="list" className="flex max-h-72 min-w-0 flex-col gap-0.5 overflow-y-auto p-0.5" data-registry-views={views.length}>
              {views.map((view) => {
                const isNow = isSameFilters(view.filters, filters)
                return (
                  <li key={view.id} className="flex min-w-0 items-center gap-1">
                    <ShellLink href={filtersPath(orgSlug, view.filters)} dir="auto" aria-current={isNow ? 'true' : undefined} className={`flex min-h-8 min-w-0 flex-1 items-center px-2 py-1 text-label-sm wrap-anywhere hover:bg-fill-hover max-lg:min-h-10 ${isNow ? 'bg-accent-tint font-semibold text-accent' : ''}`} data-registry-view={view.id}>{written(view.name)}</ShellLink>
                    <button type="button" onClick={() => setDialog({ drops: view })} aria-label={t('studio.registry.views.deleteOf', { name: written(view.name) })} className={`${SMALL} shrink-0 text-secondary`} data-delete-view={view.id}><X aria-hidden="true" className="size-4" /></button>
                  </li>
                )
              })}
            </ul>
          </Part>
        )}
        <OwnersNeeded client={client} orgId={orgId} isNeeded={ownersNeeded} mayDecide={mayDecide} onRead={onRead} />
      </div>
      {dialog && 'form' in dialog && <FolderForm client={client} orgId={orgId} folder={dialog.form} onRead={onRead} onClose={close} onDone={close} />}
      {dialog && 'deletes' in dialog && (
        <ConfirmDialog
          name="registry-folder-delete" danger title={t('studio.registry.folders.delete')} confirmLabel={t('common.delete')} busyLabel={t('studio.registry.note.busy')} describe={studioProblem} onClose={close}
          description={<p dir="auto" className="wrap-anywhere">{t('studio.registry.folders.deleteAbout', { name: written(dialog.deletes.name) })}</p>}
          onConfirm={async () => {
            await untilGone(client.call('studio.registry.deleteFolder', { params: { orgId, folderId: dialog.deletes.id } }))
            close()
            if (foldersNow.includes(dialog.deletes.id)) onFilters(withFilters(filters, { folder: foldersNow.filter((one) => one !== dialog.deletes.id) }))
            else onRead()
          }}
        />
      )}
      {dialog && 'drops' in dialog && (
        <ConfirmDialog
          name="registry-view-delete" title={t('studio.registry.views.delete')} confirmLabel={t('common.delete')} busyLabel={t('studio.registry.note.busy')} describe={studioProblem} onClose={close}
          description={<p dir="auto" className="wrap-anywhere">{t('studio.registry.views.deleteAbout', { name: written(dialog.drops.name) })}</p>}
          onConfirm={async () => {
            await untilGone(client.call('studio.registry.deleteView', { params: { orgId, viewId: dialog.drops.id } }))
            close()
            onViews()
          }}
        />
      )}
    </aside>
  )
}

/** Whether there is something to keep, and it is not kept yet. */
export const canKeep = (filters: Filters, views: readonly StudioRegistryView[]): boolean => (isFiltered(filters) || filters.sort !== EVERYTHING.sort || filters.columns !== undefined) && !views.some((view) => isSameFilters(view.filters, filters))
