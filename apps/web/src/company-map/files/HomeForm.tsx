/** Chooses the repository that is the home of the map, its branch and its folder, or another one (USE-9). */
import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { CompanyMapHome, CompanyMapHomeChoose } from '@nexgile/platform-client'
import { useNoneWords } from '../../cloud/repository-rights/my-rights'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { settingsPath } from '../../settings/registry'
import { detailsOf } from '../../shell/errors'
import { LoadingStatus } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { useBranches, useRepositories } from '../../studio/git/ConnectForm'
import { branchFault, choicesOf, cleanFolder, connectProblem, folderFault, type Choice } from '../../studio/git/model'
import type { StudioClient } from '../../studio/home-store'
import { mapProblem } from '../../studio/ontology/map-words'
import { FIELD, LABEL, LINK, Problem } from '../../studio/ontology/parts'
import type { StudioProblem } from '../../studio/studio-errors'

/** The folder that is offered. */
export const HOME_FOLDER = 'company-map'

const chooseProblem = (t: TFunction, error: unknown): StudioProblem | { text: string } => {
  const { reason } = detailsOf(error)
  if (reason === 'no_ref') return { text: t('companyMap.home.form.noSuchBranch') }
  return reason === 'repository_removed' || reason === 'provider_not_supported' || reason === 'no_branch' ? connectProblem(error) : mapProblem(t, error)
}

export interface HomeFormProps {
  client: StudioClient
  org: { orgId: string; slug: string }
  /** The one that it has. Null: none. */
  home: Pick<CompanyMapHome, 'repository' | 'branch' | 'folder'> | null
  onChoose(body: CompanyMapHomeChoose): Promise<void>
  onCancel(): void
}

export function HomeForm(props: HomeFormProps) {
  const { t } = useTranslation()
  const { client, org, onCancel } = props
  const [search, setSearch] = useState('')
  const { shown, error, again } = useRepositories(client, org.orgId, search)
  const choices = useMemo(() => shown && choicesOf(shown.repositories, null).filter(({ refused }) => refused === null), [shown])
  const forThem = useNoneWords(org.orgId)
  if (!choices) return error === null ? <LoadingStatus>{t('studio.git.form.reading')}</LoadingStatus> : <Problem error={error} onRetry={again} />
  if (choices.length === 0 && !shown!.isLong) {
    return (
      <div className="flex min-w-0 flex-col items-start gap-3">
        <Notice tone="info">{forThem ? t(forThem.sentence) : <>{t('studio.git.form.none')} <ShellLink href={settingsPath(org.slug, 'git')} className={LINK}>{t('studio.git.form.settings')}</ShellLink></>}</Notice>
        <SecondaryButton onClick={onCancel}>{t('cloud.common.cancel')}</SecondaryButton>
      </div>
    )
  }
  return <Fields {...props} choices={choices} search={shown!.isLong ? { text: search, isFailed: error !== null, onType: setSearch } : null} />
}

function Fields({ client, org, home, onChoose, onCancel, choices, search }: HomeFormProps & { choices: readonly Choice[]; search: { text: string; isFailed: boolean; onType(text: string): void } | null }) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState<Choice | null>(() => choices.find((one) => one.id === home?.repository.id) ?? (home && { id: home.repository.id, name: home.repository.name, defaultBranch: null, refused: null, readOnly: false }))
  const [folder, setFolder] = useState(home?.folder ?? HOME_FOLDER)
  const [branch, setBranch] = useState(home?.branch ?? '')
  const [isTouched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const field = useRef<HTMLSelectElement>(null)
  const branches = useBranches(client, org.orgId, chosen?.id)
  const words = (fault: ReturnType<typeof folderFault>): string | null => (isTouched && fault ? t(fault.key, fault.values) : null)
  const isOther = home !== null && (chosen?.id !== home.repository.id || cleanFolder(folder) !== home.folder || (branch.trim() || chosen?.defaultBranch) !== home.branch)
  const isMissing = isTouched && !chosen

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setTouched(true)
    if (!chosen) return field.current?.focus()
    if (busy || folderFault(folder) || branchFault(branch)) return
    setBusy(true)
    setError(null)
    try {
      await onChoose({ repositoryId: chosen.id, folder: cleanFolder(folder), ...(branch.trim() && { branch: branch.trim() }) })
    } catch (failed) {
      setError(failed)
      setBusy(false)
    }
  }
  return (
    <form noValidate onSubmit={(event) => void submit(event)} aria-label={t('companyMap.home.form.title')} className="flex min-w-0 max-w-3xl flex-col gap-4 border-t border-border pt-4" data-home-form="">
      <Notice tone="info">{t('companyMap.home.form.whoReads')}</Notice>
      {search && <TextField id={`${id}-search`} type="search" label={t('studio.git.form.search')} hint={search.isFailed ? undefined : t('studio.git.form.searchHint', { count: choices.length })} error={search.isFailed ? t('studio.git.form.searchFailed') : null} value={search.text} maxLength={100} autoComplete="off" onChange={({ target }) => search.onType(target.value)} />}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-repository`} className={LABEL}>{t('studio.git.form.repository')}</label>
        <select
          ref={field} id={`${id}-repository`} value={chosen?.id ?? ''} disabled={busy} aria-invalid={isMissing || undefined} aria-describedby={isMissing ? `${id}-missing` : undefined} className={`${FIELD} h-9 w-full`} data-choose-repository=""
          onChange={({ target }) => { setChosen(choices.find((one) => one.id === target.value) ?? null); setBranch('') }}
        >
          <option value="">{t('studio.git.form.choose')}</option>
          {/* the one that was chosen stays when the next search does not find it */}
          {(chosen && !choices.some((one) => one.id === chosen.id) ? [chosen, ...choices] : choices).map(({ id: one, name }) => <option key={one} value={one}>{name}</option>)}
        </select>
        {isMissing && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive">{t('studio.git.form.repositoryMissing')}</p>}
        {chosen?.readOnly && <p className="text-label-sm" data-read-only="">{t('companyMap.home.form.readOnly')}</p>}
      </div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <TextField id={`${id}-folder`} label={t('studio.git.form.folder')} hint={t('companyMap.home.form.folderHint')} error={words(folderFault(folder))} value={folder} disabled={busy} autoComplete="off" spellCheck={false} dir="ltr" onChange={({ target }) => setFolder(target.value)} data-home-folder="" />
        <div className="min-w-0">
          <TextField id={`${id}-branch`} label={t('studio.git.form.branch')} hint={chosen?.defaultBranch ? t('studio.git.form.branchHint', { branch: chosen.defaultBranch }) : t('studio.git.form.branchHintNone')} error={words(branchFault(branch))} value={branch} disabled={busy} autoComplete="off" spellCheck={false} dir="ltr" list={`${id}-branches`} onChange={({ target }) => setBranch(target.value)} data-home-branch="" />
          <datalist id={`${id}-branches`}>{branches.map(({ name }) => <option key={name} value={name} />)}</datalist>
        </div>
      </div>
      {isOther && <p className="text-label-sm" data-other-place="">{t('companyMap.home.form.otherPlace')}</p>}
      <Problem error={error} problemOf={chooseProblem} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <PrimaryButton type="submit" aria-disabled={busy || undefined} data-home-go="">{t('companyMap.home.form.go')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
        <div role="status" className="empty:sr-only">{busy && <LoadingStatus>{t('companyMap.home.form.busy')}</LoadingStatus>}</div>
      </div>
    </form>
  )
}
