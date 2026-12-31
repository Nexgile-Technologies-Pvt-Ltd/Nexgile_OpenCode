/**
 * BIG-1: **Divide the project**: a person chooses parts of the product (features at the top, each with everything below it) that get a
 * project of their own. It is made as **Copy project** makes one (`specs.projects.copy` with `features`), so the old project has
 * everything still; then the parts can be deleted here, many at once, by those who may delete features. Whoever closes the dialog in
 * between has both, and loses nothing; whoever opens the new project first finds the question again when they come back (`kept-division.ts`).
 *
 * #2408: when the copy stopped in the middle, nothing can be deleted here. Its home copies the rest; this dialog looks how far it is, and
 * offers to delete here once the parts are there.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ROOM_LIMITS, type ProjectCopy, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { nameProps } from '../../shell/display'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { CopyProjectFields, CopyResult } from '../components/CopyProjectDialog'
import { ListSearch, SEARCH_CHARS, useHasSearch } from '../components/ListSearch'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useProjectCopy } from '../components/use-project-copy'
import { COPY_LOOKS_MS } from '../home/UnfinishedCopy'
import { browser, keepAsking } from '../hooks/use-comes-back'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectPath } from '../paths'
import { projectAllows } from '../permissions'
import { copiedOf, copyOutcome } from '../project-copy'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { branchesOf, branchesShown, branchFault, idsIn, type Branch } from './branches'
import { forgetDivision, keepDivision, type Division } from './kept-division'
import type { RoomOf } from './RoomNotice'

export interface DivideProjectDialogProps {
  org: Pick<CurrentOrg, 'orgId' | 'slug' | 'personal'>
  project: SpecProjectDetail
  client: SpecsClient
  /** The notice that it was opened at. */
  of: RoomOf
  /** What was divided before the person left the page, and is not deleted here yet. */
  kept?: Division | null | undefined
  onClose(): void
  onChanged?: (() => void) | undefined
}

type Read = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; branches: readonly Branch[] }

export function DivideProjectDialog(props: DivideProjectDialogProps) {
  const { project, kept, onClose } = props
  const [division, setDivision] = useState(kept ?? null)
  const close = () => {
    forgetDivision(project.id)
    onClose()
  }
  const divided = (made: Division) => {
    if (made.ids.length > 0) keepDivision(project.id, made)
    setDivision(made)
  }
  return division ? <Divided {...props} division={division} onCopy={copy => divided({ ...division, copy })} onClose={close} /> : <DivideForm {...props} onDivided={divided} />
}

function DivideForm({ org, project, client, of, onClose, onDivided }: DivideProjectDialogProps & { onDivided(division: Division): void }) {
  const { t } = useTranslation()
  const [read, setRead] = useState<Read>({ status: 'loading' })
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [touched, setTouched] = useState(false)
  const load = useCallback(async () => {
    try {
      const { items } = await client.call('specs.features.tree', { params: { orgId: org.orgId, projectId: project.id } })
      setRead({ status: 'ready', branches: branchesOf(items) })
    } catch (error) {
      setRead({ status: 'error', error })
    }
  }, [client, org.orgId, project.id])
  useEffect(() => void load(), [load])
  const branches = useMemo(() => (read.status === 'ready' ? read.branches : []), [read])
  const fault = branchFault(branches, chosen)
  const form = useProjectCopy({
    org,
    project,
    client,
    features: [...chosen],
    isReady: () => {
      setTouched(true)
      if (fault === null) return true
      document.querySelector<HTMLElement>('[data-divide-parts] input')?.focus()
      return false
    },
    onDone: ({ project: made, copy }) => onDivided({ key: made.key, copy, ids: idsIn(branches, chosen), withDesigns: fields.values.parts.includes('design'), of }),
  })
  const { busy, problem, fields, submit, suggestName } = form

  const choose = (branch: Branch, on: boolean) => {
    const next = new Set(chosen)
    if (on) next.add(branch.id)
    else next.delete(branch.id)
    setChosen(next)
    // one part gives the new project its name, until the person writes one
    const [only, ...others] = branches.filter((b) => next.has(b.id))
    if (only && others.length === 0) suggestName(only.title.slice(0, 120))
  }
  return (
    <SettingsDialog
      name="divide-project"
      title={t('specs.room.divide')}
      description={<p>{t('specs.room.divided.text')}</p>}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || read.status !== 'ready'} aria-disabled={busy} data-divide-submit="">
            {busy ? t('specs.project.copy.copying') : t('specs.room.divided.submit')}
          </PrimaryButton>
        </>
      }
    >
      {read.status === 'loading' && <SkeletonRows rows={6} label={t('specs.features.page.loading')} />}
      {read.status === 'error' && <SpecsProblemNotice problem={specsProblem(read.error)} onRetry={() => void load()} />}
      {read.status === 'ready' && (
        <>
          <BranchChoice branches={branches} chosen={chosen} error={touched && fault ? t(fault === 'none' ? 'specs.room.divided.none' : 'specs.room.divided.all') : null} busy={busy} onChoose={choose} />
          <CopyProjectFields {...fields} always="features" />
          <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void submit() : undefined} retrying={busy} />
        </>
      )}
    </SettingsDialog>
  )
}

export function BranchChoice({ branches, chosen, error, busy, onChoose }: { branches: readonly Branch[]; chosen: ReadonlySet<string>; error: string | null; busy: boolean; onChoose(branch: Branch, on: boolean): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [search, setSearch] = useState('')
  const hasSearch = useHasSearch(branches.length, search)
  const { shown, more } = branchesShown(branches, search, chosen, i18n.language || 'en')
  const all = branches.reduce((n, b) => n + b.ids.length, 0)
  const going = idsIn(branches, chosen).length
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" disabled={busy} aria-describedby={error ? `${id}-error ${id}-count` : `${id}-count`} aria-invalid={error ? true : undefined} data-divide-parts="">
      <legend className="mb-1 text-label-sm font-medium">{t('specs.room.divided.legend')}</legend>
      {hasSearch && (
        <div className="[&_input]:h-9 [&_input]:rounded-md [&_input]:border-border">
          <ListSearch aria-label={t('specs.room.divided.search')} placeholder={t('specs.room.divided.search')} value={search} maxLength={SEARCH_CHARS} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()} data-divide-search="" />
        </div>
      )}
      <ul className="flex max-h-64 min-w-0 flex-col overflow-y-auto rounded-md border border-border p-1">
        {shown.map((branch) => {
          const below = branch.ids.length - 1
          return (
            <li key={branch.id}>
              <label className="flex cursor-pointer items-start gap-2 rounded-md px-1.5 py-1 hover:bg-foreground/5 pointer-coarse:py-2.5">
                <input type="checkbox" checked={chosen.has(branch.id)} onChange={(event) => onChoose(branch, event.target.checked)} className="mt-0.5" data-divide-part={branch.id} />
                <span className="min-w-0 flex-1 text-label wrap-anywhere"><span {...nameProps(branch.title, 200)} /></span>
                {below > 0 && <span className="shrink-0 text-label-sm text-foreground/70">{t('specs.features.tree.inside', { count: below, number: formatNumber(below) })}</span>}
              </label>
            </li>
          )
        })}
        {shown.length === 0 && <li className="px-1.5 py-1 text-label-sm text-foreground/70">{t('specs.features.tree.noMatch', { filter: search.trim() })}</li>}
        {more > 0 && <li className="px-1.5 py-1 text-label-sm text-foreground/70" data-divide-more={more}>{t('specs.room.divided.more', { count: more, number: formatNumber(more) })}</li>}
      </ul>
      {error && <p id={`${id}-error`} role="alert" className="text-label-sm text-destructive" data-divide-error="">{error}</p>}
      <p id={`${id}-count`} aria-live="polite" className="text-label-sm text-foreground/70" data-divide-going={going}>{t('specs.room.divided.going', { going: formatNumber(going), all: formatNumber(all) })}</p>
    </fieldset>
  )
}

/** The new project is there; what went into it can be deleted here now. */
function Divided({ org, project, client, division, onCopy, onClose, onChanged }: DivideProjectDialogProps & { division: Division; onCopy(copy: ProjectCopy): void }) {
  const { t } = useTranslation()
  const { key, copy, ids, withDesigns } = division
  const outcome = copyOutcome(copy)
  const isWhole = copy.done.includes('features') && (!withDesigns || copy.done.includes('design'))
  const look = useRef(async () => {})
  look.current = async () => {
    const now = await client.call('specs.projects.copyRecord', { params: { orgId: org.orgId, projectId: copy.projectId } })
    if (now.updatedAt !== copy.updatedAt || now.status !== copy.status) onCopy(now)
  }
  useEffect(() => {
    if (isWhole) return
    void look.current().catch(() => {})
    return keepAsking(() => look.current(), browser(), COPY_LOOKS_MS)
  }, [isWhole])
  const mayDelete = projectAllows(project, 'spec.delete') && isWhole && ids.length > 0
  const [deleted, setDeleted] = useState(0)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const isGone = deleted >= ids.length
  // the one design of a feature goes with it, also when the person did not have it copied
  const loseDesigns = useSetFlag('specs.full_depth', org.orgId) && !withDesigns
  const main = useRef<HTMLButtonElement>(null)
  useEffect(() => main.current?.focus(), [isGone])
  const remove = async () => {
    setBusy(true)
    setProblem(null)
    try {
      // one portion after the other; what was deleted already is passed over, so it goes on where it stopped
      for (let from = deleted; from < ids.length; from += ROOM_LIMITS.deletedAtOnce) {
        const some = ids.slice(from, from + ROOM_LIMITS.deletedAtOnce)
        await client.call('specs.room.deleteFeatures', { params: { orgId: org.orgId, projectId: project.id }, body: { ids: some, withDesigns } })
        setDeleted(from + some.length)
        const left = ids.slice(from + some.length)
        if (left.length > 0) keepDivision(project.id, { ...division, ids: left })
        else forgetDivision(project.id)
      }
    } catch (error) {
      setProblem(specsProblem(error))
    }
    setBusy(false)
    onChanged?.()
  }
  const openNew = () => navigateShell(projectPath(org.slug, key))
  return (
    <SettingsDialog
      name="divided-project"
      title={t('specs.room.divide')}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy} data-divided-close="">{t('specs.project.copy.close')}</SecondaryButton>
          {mayDelete && !isGone && <SecondaryButton onClick={() => void remove()} disabled={busy} aria-disabled={busy} data-divided-delete="">{busy ? t('specs.room.divided.deleting') : t('specs.room.divided.delete')}</SecondaryButton>}
          <PrimaryButton ref={main} onClick={openNew} disabled={busy} data-divided-open="">{t('specs.project.copy.openNew', { key })}</PrimaryButton>
        </>
      }
    >
      {outcome.status !== 'done' || outcome.skipped + outcome.stayed > 0 ? <CopyResult copy={copy} projectKey={key} /> : null}
      {isWhole && !isGone && (
        <div className="flex flex-col gap-2 text-label-sm" data-divided="ready">
          <p>{t('specs.room.divided.ready', { count: copiedOf(copy, 'features'), number: formatNumber(copiedOf(copy, 'features')), key })}</p>
          <p className="text-foreground/80">{t(mayDelete ? 'specs.room.divided.deleteText' : 'specs.room.divided.mayNot')}</p>
          {mayDelete && loseDesigns && <p data-divided-designs="">{t('specs.room.divided.designsGo', { key })}</p>}
        </div>
      )}
      {(busy || (deleted > 0 && !isGone)) && <p role="status" className="text-label-sm" data-divided-deleted={deleted}>{t('specs.room.divided.deleted', { done: formatNumber(deleted), all: formatNumber(ids.length) })}</p>}
      {isGone && ids.length > 0 && <Notice tone="info"><span data-divided="gone">{t('specs.room.divided.gone', { key })}</span></Notice>}
      <SpecsProblemNotice problem={problem} onRetry={() => void remove()} retrying={busy} sends />
    </SettingsDialog>
  )
}
