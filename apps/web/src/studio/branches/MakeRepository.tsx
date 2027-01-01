/**
 * Makes a repository for a project that has none (BLD-8, docs/agents/branches.md): where, how it is called, and who sees it. Which right the
 * connection needs over there stands in the form before anybody presses, and so does what is known to be missing.
 */
import { useCallback, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioGitMake, StudioGitNotMade, StudioGitOwner, StudioProject } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { settingsPath } from '../../settings/registry'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, LINK, Problem, Reading, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import { cleanFolder, folderFault, folderFor } from '../git/model'
import type { StudioClient } from '../home-store'
import { usePress } from '../meanwhile'
import { useUnsentFields } from '../unsent'
import { firstOwner, IN_SETTINGS, keyOf, makeProblem, notMade, ownerName, repositoryFor, repositoryNameFault, RIGHTS, type MakeProblem } from './make-repository'

export interface MakeRepositoryProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  project: Pick<StudioProject, 'id' | 'title' | 'version'>
  onMake(body: StudioGitMake): Promise<void>
  onClose(): void
}

export function MakeRepository(props: MakeRepositoryProps) {
  const { t } = useTranslation()
  const { client, orgId, orgSlug, project, onClose } = props
  const read = useCallback((signal: AbortSignal) => client.call('studio.git.owners', { params: { orgId, projectId: project.id } }, { signal }), [client, orgId, project.id])
  const { value, error, again } = useRead(read)
  const id = useId()
  return (
    <section className="flex min-w-0 flex-col gap-3 border-t border-border pt-4" aria-labelledby={`${id}-title`} data-make-repository="" data-ready={value ? '' : undefined}>
      <h3 id={`${id}-title`} tabIndex={-1} className="text-label font-semibold outline-none" ref={focusOnce}>{t('studio.repository.title')}</h3>
      {error !== null && <Problem error={error} onRetry={again} />}
      {!value && error === null && <Reading text={t('studio.repository.reading')} />}
      {value?.owners.length === 0 && <Notice tone="info">{t('studio.git.form.none')} <ShellLink href={settingsPath(orgSlug, 'git')} className={LINK} data-git-settings="">{t('studio.git.form.settings')}</ShellLink></Notice>}
      {value && value.owners.length > 0 ? <Fields {...props} owners={value.owners} more={value.more} /> : <div><SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton></div>}
    </section>
  )
}

/** The form appears below a list: who opened it with the keyboard or hears the page is taken there. */
const focusOnce = (heading: HTMLElement | null): void => heading?.focus()

function Fields({ orgSlug, project, owners, more, onMake, onClose }: MakeRepositoryProps & { owners: readonly StudioGitOwner[]; more: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { fields, type, forget } = useUnsentFields(`repository.${project.id}`, { name: repositoryFor(project.title), folder: folderFor(project.title), owner: '' })
  const [isPrivate, setPrivate] = useState(true)
  const [history, setHistory] = useState(false)
  const [isTouched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<MakeProblem | null>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const folderField = useRef<HTMLInputElement>(null)
  const place = owners.find((one) => keyOf(one) === fields.owner) ?? firstOwner(owners)!
  const name = fields.name.trim()
  const press = usePress((_, error) => makeProblem(t, error, place, name))
  const nameWrong = repositoryNameFault(fields.name)
  const folderWrong = folderFault(fields.folder)
  const isSeen = place.sees === null ? !isPrivate : place.sees === 'public'
  const known = place.problem && { ...notMade(t, place.problem, place), why: place.problem }
  const toSettings = (why: StudioGitNotMade) => IN_SETTINGS.has(why) && <> <ShellLink href={settingsPath(orgSlug, 'git')} className={LINK} data-git-settings="">{t('studio.git.form.settings')}</ShellLink></>

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || place.problem) return
    setTouched(true)
    if (nameWrong) return nameField.current?.focus()
    if (folderWrong) return folderField.current?.focus()
    const now = press()
    setBusy(true)
    setProblem(null)
    try {
      await onMake({ connectionId: place.connectionId, owner: place.owner, name, private: !isSeen, folder: cleanFolder(fields.folder), history })
      forget()
    } catch (error) {
      setProblem(makeProblem(t, error, place, name))
      setBusy(false)
      now.failed(error)
    }
  }
  const change = (what: () => void) => {
    setProblem(null)
    what()
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="flex min-w-0 flex-col gap-3" aria-labelledby={`${id}-about`} aria-busy={busy}>
      <p id={`${id}-about`} className="text-label-sm text-secondary">{t('studio.repository.about')}</p>
      <div className="grid min-w-0 items-start gap-3 @lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-owner`} className="text-label-sm font-medium">{t('studio.repository.owner')}</label>
          <select
            id={`${id}-owner`} value={keyOf(place)} disabled={busy} aria-describedby={`${id}-right`} onChange={(event) => change(() => type('owner', event.target.value))} data-repository-owner=""
            className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {owners.map((one) => <option key={keyOf(one)} value={keyOf(one)}>{one.problem ? t('studio.repository.ownerNot', { owner: ownerName(one, owners) }) : ownerName(one, owners)}</option>)}
          </select>
          {more && <p className="text-label-sm text-secondary">{t('studio.repository.moreOwners', { count: owners.length })}</p>}
        </div>
        <TextField
          ref={nameField} id={`${id}-name`} label={t('studio.repository.name.label')} value={fields.name} disabled={busy} error={isTouched && nameWrong ? t(nameWrong.key, nameWrong.values) : null}
          autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr" className="min-w-0 font-mono" onChange={(event) => change(() => type('name', event.target.value))} data-repository-name=""
        />
      </div>
      <p id={`${id}-right`} className="text-label-sm text-secondary wrap-anywhere" data-repository-right={place.right}>{t('studio.repository.needs', { right: t(RIGHTS[place.right]) })}</p>
      <div className="flex min-w-0 items-start gap-2.5">
        {/* The second click of a double click would take it back */}
        <button
          type="button" role="switch" aria-checked={!isSeen} aria-labelledby={`${id}-private`} aria-describedby={`${id}-seen`} disabled={busy || place.sees !== null} onClick={({ detail }) => { if (detail < 2) change(() => setPrivate(!isPrivate)) }} data-repository-private={!isSeen}
          className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${FOCUS} ${isSeen ? 'border-[color:var(--border-control)]' : 'border-accent-solid bg-accent-solid'}`}
        >
          <span aria-hidden="true" className={`inline-block size-3.5 rounded-full shadow transition-transform ${isSeen ? 'translate-x-0.5 rtl:-translate-x-0.5 bg-[color:var(--border-control)]' : 'translate-x-4 rtl:-translate-x-4 bg-background'}`} />
        </button>
        <span className="min-w-0 text-label-sm">
          <span id={`${id}-private`} className="font-medium">{t('studio.repository.private')}</span>
          <span id={`${id}-seen`} className="block text-secondary wrap-anywhere">{t(isSeen ? 'studio.repository.public.hint' : 'studio.repository.private.hint')}{place.sees !== null && ` ${t('studio.repository.placeSays', { owner: place.owner })}`}</span>
        </span>
      </div>
      <TextField
        ref={folderField} id={`${id}-folder`} label={t('studio.git.form.folder')} hint={t('studio.git.form.folderHint')} error={isTouched && folderWrong ? t(folderWrong.key, folderWrong.values) : null} value={fields.folder} disabled={busy}
        autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr" className="min-w-0 font-mono" onChange={(event) => change(() => type('folder', event.target.value))} data-repository-folder=""
      />
      {project.version > 1 && (
        <label className="flex min-w-0 items-start gap-2 text-label-sm">
          <input type="checkbox" className="mt-0.5 shrink-0" checked={history} disabled={busy} onChange={(event) => setHistory(event.target.checked)} data-repository-history="" />
          <span className="min-w-0">{t('studio.git.form.history', { count: project.version })}</span>
        </label>
      )}
      <SaidHere>{known && <p className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm wrap-anywhere" data-repository-cannot={known.why}>{t(known.key, known.values)}{toSettings(known.why)}</p>}</SaidHere>
      {problem && !problem.silent && (
        <div className="flex min-w-0 flex-col gap-1.5" data-repository-refused={problem.why ?? problem.key}>
          {problem.why ? <Notice><span className="wrap-anywhere">{t(problem.key, problem.values)}</span>{toSettings(problem.why)}</Notice> : <RequestError problem={problem} />}
          {problem.said && <p className="text-label-sm wrap-anywhere" data-said="">{t('studio.git.problem.said')} <q dir="auto">{problem.said}</q></p>}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy || place.problem !== null} data-make-it="">{t(busy ? 'studio.repository.busy' : 'studio.repository.make')}</PrimaryButton>
        <SecondaryButton onClick={() => { forget(); onClose() }} disabled={busy}>{t('common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}
