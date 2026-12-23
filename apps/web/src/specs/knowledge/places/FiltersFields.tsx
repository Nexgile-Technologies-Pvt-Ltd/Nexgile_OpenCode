/**
 * What is not copied of a chosen place (SRC-3.2, #899): the types of files in groups, the largest size, the day since
 * when files changed, and folders that are left out with everything in them. At first nothing is left out.
 *
 * The folders are a list whose lines open: a folder is a checkbox, and a button that shows the folders in it. What is
 * left out already is named above the list, so that a folder deep down, or one that is gone, can be put back.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, X } from 'lucide-react'
import { KNOWLEDGE_PLACE_LIMITS, type PlatformClient } from '@nexgile/platform-client'
import { SecondaryButton, TextField } from '../../../pages/page-parts'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { sizeWords } from '../model'
import { groupKey, groupState, sizeChoices, toggleFolder, toggleGroup, TYPE_GROUPS, dayOf, type FiltersForm, type FormProblems } from './places-model'
import { MorePlaces } from './PlacePicker'
import { usePlaces } from './use-places'

export interface FiltersFieldsProps {
  /** The start of the fields' ids; `<id>-types` and `<id>-since` are the fields that can be wrong. */
  id: string
  form: FiltersForm
  problems: FormProblems
  busy: boolean
  now: number
  onChange(form: FiltersForm): void
  /** Where the folders to leave out are read; null while there is no way to read them. */
  folders: { client: Pick<PlatformClient, 'call'>; orgId: string; connectionId: string; within: string } | null
}

export function FiltersFields({ id, form, problems, busy, now, onChange, folders }: FiltersFieldsProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const full = form.leaveOut.size >= KNOWLEDGE_PLACE_LIMITS.leaveOut
  return (
    <>
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy} aria-describedby={problems.types ? `${id}-types-error` : undefined} data-place-types="">
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.knowledge.places.form.types')}</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {TYPE_GROUPS.map((group, i) => {
            const state = groupState(form, group.types)
            return (
              <label key={group.id} className="flex min-w-0 items-start gap-2 text-label-sm">
                <input
                  id={i === 0 ? `${id}-types` : undefined}
                  type="checkbox"
                  checked={state === 'all'}
                  ref={(box) => {
                    // some types of a group can only be chosen by a script; the box shows it
                    if (box) box.indeterminate = state === 'some'
                  }}
                  aria-invalid={problems.types ? true : undefined}
                  onChange={(event) => onChange(toggleGroup(form, group.types, event.target.checked))}
                  className="mt-0.5 size-4 shrink-0 accent-accent-solid"
                  data-place-type={group.id}
                />
                <span className="min-w-0 wrap-anywhere">{t(groupKey(group.id))}</span>
              </label>
            )
          })}
        </div>
        {problems.types && (
          <p id={`${id}-types-error`} className="text-label-sm text-destructive">
            {t(problems.types.key, problems.types.values)}
          </p>
        )}
      </fieldset>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-size`} className="text-label-sm font-medium">
            {t('specs.knowledge.places.form.size')}
          </label>
          <select
            id={`${id}-size`}
            value={form.maxBytes ?? ''}
            disabled={busy}
            aria-describedby={`${id}-size-hint`}
            onChange={(event) => onChange({ ...form, maxBytes: event.target.value === '' ? null : Number(event.target.value) })}
            className="h-9 min-w-0 max-w-full rounded-md border border-border bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-place-size=""
          >
            <option value="">{t('specs.knowledge.places.form.sizeAny')}</option>
            {sizeChoices(form.maxBytes).map((bytes) => (
              <option key={bytes} value={bytes}>
                {t('specs.knowledge.places.form.sizeUpTo', { size: sizeWords(bytes, locale) })}
              </option>
            ))}
          </select>
          <p id={`${id}-size-hint`} className="text-label-sm text-foreground/60">
            {t('specs.knowledge.places.form.sizeHint')}
          </p>
        </div>
        <TextField
          id={`${id}-since`}
          type="date"
          label={t('specs.knowledge.places.form.since')}
          hint={t('specs.knowledge.places.form.sinceHint')}
          error={problems.since ? t(problems.since.key, problems.since.values) : null}
          value={form.since}
          max={dayOf(new Date(now).toISOString())}
          disabled={busy}
          className="w-fit max-w-full"
          onChange={(event) => onChange({ ...form, since: event.target.value })}
          data-place-since=""
        />
      </div>
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy} data-place-leave-out="">
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.knowledge.places.form.leaveOut')}</legend>
        <p className="text-label-sm text-foreground/60">{t('specs.knowledge.places.form.leaveOutHint')}</p>
        {form.leaveOut.size > 0 && (
          <ul aria-label={t('specs.knowledge.places.form.leftOutList')} className="flex min-w-0 flex-wrap gap-2" data-place-left-out="">
            {[...form.leaveOut].map(([folder, name]) => {
              const shown = name ?? t('specs.knowledge.places.form.goneFolder')
              return (
                <li key={folder} className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border bg-background py-0.5 pl-2.5 pr-1 text-label-sm">
                  <span className="min-w-0 wrap-anywhere">{shown}</span>
                  <button
                    type="button"
                    aria-label={t('specs.knowledge.places.form.putBack', { name: shown })}
                    onClick={() => onChange(toggleFolder(form, { id: folder, name: shown }, false))}
                    className="inline-flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    data-place-put-back=""
                  >
                    <X aria-hidden="true" className="size-3.5" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {full && (
          <p role="status" className="text-label-sm">
            {t('specs.knowledge.places.form.leaveOutFull', { max: KNOWLEDGE_PLACE_LIMITS.leaveOut })}
          </p>
        )}
        {folders && <FolderChooser folders={folders} form={form} full={full} onChange={onChange} />}
      </fieldset>
    </>
  )
}

type FoldersProps = { folders: NonNullable<FiltersFieldsProps['folders']>; form: FiltersForm; full: boolean; onChange(form: FiltersForm): void }

/** The folders are read only when somebody wants to leave one out: most people do not. */
function FolderChooser(props: FoldersProps) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <SecondaryButton className="min-h-9 !px-3 !text-label-sm" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} data-place-folders-toggle="">
        {t(open ? 'specs.knowledge.places.form.hideFolders' : 'specs.knowledge.places.form.showFolders')}
      </SecondaryButton>
      <div id={id} className={open ? 'w-full min-w-0 rounded-md border border-border p-2' : 'hidden'}>
        {open && <Folders {...props} within={props.folders.within} label={t('specs.knowledge.places.form.folders')} />}
      </div>
    </div>
  )
}

function Folders({ within, label, ...props }: FoldersProps & { within: string; label: string }) {
  const { t } = useTranslation()
  const { folders } = props
  const places = usePlaces(folders.client, folders.orgId, folders.connectionId, within, (place) => place.kind === 'folder' && place.access === 'read')
  const { state } = places
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.knowledge.places.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={state.problem} onRetry={places.reload} />}
      {state.status === 'ready' && state.places.length === 0 && <p className="px-1 py-1 text-label-sm text-foreground/70">{t(state.next ? 'specs.knowledge.places.noneYet' : 'specs.knowledge.places.noFolders')}</p>}
      {state.status === 'ready' && state.places.length > 0 && (
        <ul aria-label={label} className="flex min-w-0 flex-col" data-place-folders="">
          {state.places.map((folder) => (
            <Folder key={folder.id} {...props} folder={folder} />
          ))}
        </ul>
      )}
      <MorePlaces state={state} onMore={places.more} />
    </div>
  )
}

function Folder({ folder, ...props }: FoldersProps & { folder: { id: string; name: string; canOpen: boolean } }) {
  const { t } = useTranslation()
  const { form, full, onChange } = props
  const id = useId()
  const [open, setOpen] = useState(false)
  const out = form.leaveOut.has(folder.id)
  // A folder that is left out goes with everything in it: there is nothing to choose inside
  const shown = open && !out
  const Icon = shown ? ChevronDown : ChevronRight
  return (
    <li className="flex min-w-0 flex-col">
      <div className="flex min-w-0 items-center gap-1">
        {folder.canOpen && !out ? (
          <button
            type="button"
            aria-expanded={shown}
            aria-controls={id}
            aria-label={t(shown ? 'specs.knowledge.places.form.closeFolder' : 'specs.knowledge.places.form.openFolder', { name: folder.name })}
            onClick={() => setOpen(!open)}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-place-folder-open={folder.id}
          >
            <Icon aria-hidden="true" className="size-4" />
          </button>
        ) : (
          <span className="size-7 shrink-0" />
        )}
        <label className="flex min-w-0 items-start gap-2 py-1 text-label-sm">
          <input type="checkbox" checked={out} disabled={full && !out} onChange={(event) => onChange(toggleFolder(form, folder, event.target.checked))} className="mt-0.5 size-4 shrink-0 accent-accent-solid" data-place-folder={folder.id} />
          <span className="min-w-0 wrap-anywhere">{folder.name}</span>
        </label>
      </div>
      <div id={id} className={shown ? 'ml-3.5 min-w-0 border-l border-border pl-2' : 'hidden'}>
        {shown && <Folders {...props} within={folder.id} label={t('specs.knowledge.places.form.foldersIn', { name: folder.name })} />}
      </div>
    </li>
  )
}
