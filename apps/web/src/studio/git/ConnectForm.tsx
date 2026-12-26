/** Connects a project to a folder of a repository, or to another one, or changes how versions get there (STU-11). */
import { useCallback, useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Repository, StudioGitConnect, StudioGitConnection, StudioGitMode, StudioProject } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { settingsPath } from '../../settings/registry'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, Reading, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { usePress, type ProblemOf } from '../meanwhile'
import type { StudioProblem } from '../studio-errors'
import { branchFault, choicesOf, cleanFolder, connectProblem, folderFault, folderFor, type Choice } from './model'

/** The server is asked once a person stops typing for this long. */
const SEARCH_PAUSE_MS = 250
const SELECT = 'h-9 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** The first hundred repositories, and those with the searched name when there are more. */
function useRepositories(client: StudioClient, orgId: string, search: string) {
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), SEARCH_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [search])
  const read = useCallback((signal: AbortSignal) => client.call('repositories.list', { params: { orgId }, query: { limit: 100, ...(query && { query }) } }, { signal }), [client, orgId, query])
  const { value, error, again } = useRead(read)
  const [shown, setShown] = useState<{ repositories: readonly Repository[]; isLong: boolean } | null>(null)
  useEffect(() => {
    if (value) setShown((before) => ({ repositories: value.items, isLong: before?.isLong === true || value.nextCursor !== null }))
  }, [value])
  return { shown, error, again }
}

/** The branches of a repository, for the list below the field. Without an answer of the host the name is typed. */
function useBranches(client: StudioClient, orgId: string, repositoryId: string | undefined) {
  const read = useCallback((signal: AbortSignal) => client.call('repositories.branches.list', { params: { orgId, repositoryId: repositoryId! }, query: { limit: 100 } }, { signal }), [client, orgId, repositoryId])
  return useRead(repositoryId ? read : null).value?.items ?? []
}

export interface ConnectFormProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  project: Pick<StudioProject, 'id' | 'title' | 'version'>
  connection: StudioGitConnection | null
  onConnect(body: StudioGitConnect): Promise<void>
  onCancel?(): void
}

const connectWords: ProblemOf = (_, error) => connectProblem(error)

export function ConnectForm(props: ConnectFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [search, setSearch] = useState('')
  const { shown, error, again } = useRepositories(props.client, props.orgId, search)
  const choices = useMemo(() => shown && choicesOf(shown.repositories, props.connection), [shown, props.connection])
  if (!choices) return error === null ? <Reading text={t('studio.git.form.reading')} /> : <Problem error={error} onRetry={again} />
  if (choices.length === 0 && !shown!.isLong) {
    return (
      <Notice tone="info">
        {t('studio.git.form.none')} <ShellLink href={settingsPath(props.orgSlug, 'git')} className={LINK} data-git-settings="">{t('studio.git.form.settings')}</ShellLink>
      </Notice>
    )
  }
  return (
    <Fields {...props} choices={choices}>
      {shown!.isLong && (
        <TextField id={`${id}-search`} type="search" label={t('studio.git.form.search')} hint={error === null ? t('studio.git.form.searchHint', { count: choices.length }) : undefined} error={error === null ? null : t('studio.git.form.searchFailed')} value={search} maxLength={100} autoComplete="off" onChange={(event) => setSearch(event.target.value)} data-search-repositories="" />
      )}
    </Fields>
  )
}

const REFUSED = { plain: 'studio.git.form.optionPlain', archived: 'studio.git.form.optionArchived' } as const

function Fields({ client, orgId, project, connection, choices, onConnect, onCancel, children }: ConnectFormProps & { choices: readonly Choice[]; children: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState<Choice | null>(() => choices.find((choice) => choice.id === connection?.repository.id) ?? null)
  const [folder, setFolder] = useState(connection?.folder ?? folderFor(project.title))
  const [branch, setBranch] = useState(connection?.branch ?? '')
  const [pickedMode, setMode] = useState<StudioGitMode | null>(connection?.mode ?? null)
  const [history, setHistory] = useState(false)
  const [isTouched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<StudioProblem | null>(null)
  const press = usePress(connectWords)

  const branches = useBranches(client, orgId, chosen?.id)
  const branchName = branch.trim() || chosen?.defaultBranch
  const isProtected = branches.some((one) => one.name === branchName && one.protected)
  const mode = pickedMode ?? (isProtected ? 'pull_request' : 'branch')
  const isSamePlace = connection !== null && chosen?.id === connection.repository.id && cleanFolder(folder) === connection.folder && branchName === connection.branch
  const folderWrong = isTouched ? folderFault(folder) : null
  const branchWrong = isTouched ? branchFault(branch) : null

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (busy || !chosen || folderFault(folder) || branchFault(branch)) return
    const now = press()
    setBusy(true)
    setProblem(null)
    try {
      await onConnect({ repositoryId: chosen.id, folder: cleanFolder(folder), ...(branch.trim() && { branch: branch.trim() }), mode, history: history && !isSamePlace })
    } catch (error) {
      setProblem(connectProblem(error))
      setBusy(false)
      now.failed(error)
    }
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-raised p-4" aria-label={connection ? t('studio.git.form.changeTitle') : t('studio.git.form.title')} data-connect-git="">
      {children}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('studio.git.form.repository')}</label>
        <select
          id={`${id}-repository`}
          value={chosen?.id ?? ''}
          disabled={busy}
          required
          aria-invalid={isTouched && !chosen ? true : undefined}
          aria-describedby={`${id}-hosts${isTouched && !chosen ? ` ${id}-missing` : ''}`}
          onChange={(event) => {
            setChosen(choices.find((choice) => choice.id === event.target.value) ?? null)
            setBranch('')
          }}
          className={SELECT}
          data-choose-repository=""
        >
          <option value="">{t('studio.git.form.choose')}</option>
          {/* the one that was chosen stays when the next search does not find it */}
          {(chosen && !choices.some((choice) => choice.id === chosen.id) ? [chosen, ...choices] : choices).map(({ id: value, name, refused }) => (
            <option key={value} value={value} disabled={refused !== null}>{refused ? t(REFUSED[refused], { name }) : name}</option>
          ))}
        </select>
        <p id={`${id}-hosts`} className="text-label-sm text-secondary">{t('studio.git.form.hosts')}</p>
        {isTouched && !chosen && <p id={`${id}-missing`} className="text-label-sm text-destructive">{t('studio.git.form.repositoryMissing')}</p>}
        {chosen?.readOnly && <p className="text-label-sm" data-read-only="">{t('studio.git.form.readOnly')}</p>}
      </div>
      <TextField id={`${id}-folder`} label={t('studio.git.form.folder')} hint={t('studio.git.form.folderHint')} error={folderWrong && t(folderWrong.key, folderWrong.values)} value={folder} disabled={busy} autoComplete="off" spellCheck={false} dir="ltr" className="min-w-0 font-mono" onChange={(event) => setFolder(event.target.value)} data-git-folder="" />
      <TextField id={`${id}-branch`} label={t('studio.git.form.branch')} hint={chosen?.defaultBranch ? t('studio.git.form.branchHint', { branch: chosen.defaultBranch }) : t('studio.git.form.branchHintNone')} error={branchWrong && t(branchWrong.key, branchWrong.values)} value={branch} disabled={busy} autoComplete="off" spellCheck={false} dir="ltr" list={`${id}-branches`} className="min-w-0 font-mono" onChange={(event) => setBranch(event.target.value)} data-git-branch="" />
      <datalist id={`${id}-branches`}>{branches.map(({ name }) => <option key={name} value={name} />)}</datalist>
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy}>
        <legend className="mb-1.5 text-label-sm font-medium">{t('studio.git.form.mode')}</legend>
        {([['branch', 'studio.git.form.modeBranch', 'studio.git.form.modeBranchHint'], ['pull_request', 'studio.git.form.modeRequest', 'studio.git.form.modeRequestHint']] as const).map(([value, label, hint]) => (
          <label key={value} className="flex min-w-0 items-start gap-2 text-label-sm">
            <input type="radio" name={`${id}-mode`} className="mt-0.5 shrink-0" checked={mode === value} onChange={() => setMode(value)} data-git-mode={value} />
            <span className="min-w-0">{t(label)}<span className="block text-secondary">{t(hint)}</span></span>
          </label>
        ))}
        <SaidHere>{isProtected && mode === 'branch' && <p className="text-label-sm wrap-anywhere" data-protected-branch="">{t('studio.git.form.protected', { branch: branchName })}</p>}</SaidHere>
      </fieldset>
      {project.version > 1 && !isSamePlace && (
        <label className="flex min-w-0 items-start gap-2 text-label-sm">
          <input type="checkbox" className="mt-0.5 shrink-0" checked={history} disabled={busy} onChange={(event) => setHistory(event.target.checked)} data-git-history="" />
          <span className="min-w-0">{t('studio.git.form.history', { count: project.version })}<span className="block text-secondary">{t('studio.git.form.historyHint')}</span></span>
        </label>
      )}
      {connection && !isSamePlace && <p className="text-label-sm" data-other-place="">{t('studio.git.form.otherPlace')}</p>}
      {problem && !problem.silent && <div data-git-refused={problem.key}><RequestError problem={problem} /></div>}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-git-connect="">{busy ? t('studio.git.form.saving') : connection ? t('studio.git.form.save') : t('studio.git.form.connect')}</PrimaryButton>
        {onCancel && <SecondaryButton onClick={onCancel} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>}
      </div>
    </form>
  )
}
