/**
 * **New repository from a template** on the Repositories tab of a project's settings (SCP-9), for people allowed
 * `repositories.manage`: choose one of the organisation's templates, where the repository goes, its name and a
 * description; what the host says about the name is shown while the person types. Then the steps are on screen
 * (`CreationSteps.tsx`): create it on the host's own page, which opens with everything filled in where the host takes
 * that, come back, connect it. Nexgile does not create a repository.
 *
 * - The form opens with **Start**, and by itself for an address that asks for it (`?template=…&name=…`,
 *   `#new-repository`), which is how the agent hands over a template and a name it proposes.
 * - What waits to be created stays listed after a reload and for the project's other admins.
 * - While the switch `specs.repository_templates` is off, only what waits is shown, to be given up.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectedRepositoryCreation, RepositoryCreation, RepositoryCreationCheck, RepositoryTemplateList, SpecProjectDetail } from '@nexgile/platform-client'
import { REPOSITORY_NAME_LIMITS } from '@nexgile/platform-client'
import { useErrorSummary } from '../../pages/error-summary'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { orgGitSettingsPath } from '../paths'
import { Submitter } from '../submission'
import { ConnectedCard } from './ConnectedCard'
import { CreationSteps } from './CreationSteps'
import { checkWords, exampleName, groupFault, hostName, nameFault, NEW_REPOSITORY_ANCHOR, newRepositoryProblem, ownersFor, prefillOf, usableTemplates, withoutPrefill, type NewRepositoryProblem, type Prefill, type Words } from './model'

/** How long the person pauses before the host is asked about the name. */
export const NAME_CHECK_MS = 500

type Loaded = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; list: RepositoryTemplateList }
export interface Connected {
  creation: RepositoryCreation
  answer: ConnectedRepositoryCreation
}

export function NewRepository({ org, project, client, onConnected }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onConnected(answer: ConnectedRepositoryCreation): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [waiting, setWaiting] = useState<RepositoryCreation[]>([])
  const [connected, setConnected] = useState<Connected[]>([])
  const [prefill] = useState<Prefill | null>(() => prefillOf(window.location.search, window.location.hash))
  const [open, setOpen] = useState(prefill !== null)
  const [round, setRound] = useState(0)
  /** The creation whose steps take the focus: the one just started. */
  const [started, setStarted] = useState<string | null>(null)
  const section = useRef<HTMLElement>(null)
  // the button or card that had the focus is gone: the heading takes it, after a dialog gave it back
  const heading = useRef<HTMLHeadingElement>(null)
  const [refocus, setRefocus] = useState(0)
  useEffect(() => {
    if (refocus > 0) heading.current?.focus()
  }, [refocus])
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])

  useEffect(() => {
    let live = true
    setLoaded({ status: 'loading' })
    Promise.all([client.call('specs.repositoryTemplates.list', { params: { orgId: org.orgId } }), client.call('specs.repositoryCreations.list', { params })]).then(
      ([list, creations]) => {
        if (!live) return
        setWaiting(creations.items)
        setLoaded({ status: 'ready', list })
      },
      (error: unknown) => { if (live) setLoaded({ status: 'error', error }) },
    )
    return () => {
      live = false
    }
  }, [client, org.orgId, params, round])

  // an address that asks for the form: it is brought into view once it is there
  const ready = loaded.status === 'ready'
  useEffect(() => {
    if (ready && prefill) section.current?.scrollIntoView({ block: 'start' })
  }, [ready, prefill])

  const drop = useCallback((creationId: string) => setWaiting(items => items.filter(c => c.id !== creationId)), [])

  if (loaded.status === 'loading') return <SkeletonRows rows={1} label={t('specs.newRepository.loading')} />
  if (loaded.status === 'error') return <SpecsProblemNotice problem={newRepositoryProblem(loaded.error, '')} onRetry={() => setRound(n => n + 1)} />
  const { list } = loaded
  if (!list.enabled && waiting.length === 0 && connected.length === 0) return null
  const usable = usableTemplates(list)
  const canStart = list.enabled && usable.length > 0 && list.owners.length > 0

  return (
    <section ref={section} id={NEW_REPOSITORY_ANCHOR} aria-labelledby={`${id}-title`} className={`${PROJECT_SETTINGS_SECTION} flex scroll-mt-4 flex-col gap-4`} data-new-repository="">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
          <h3 ref={heading} tabIndex={-1} id={`${id}-title`} className="text-label font-medium focus-visible:outline-none">{t('specs.newRepository.title')}</h3>
          <p className="text-label-sm text-foreground/70">{t('specs.newRepository.description')}</p>
        </div>
        {canStart && !open && <SecondaryButton onClick={() => setOpen(true)} data-new-repository-start="">{t('specs.newRepository.start')}</SecondaryButton>}
      </div>

      {list.enabled && usable.length === 0 && (
        <p className="text-label-sm text-foreground/70" data-new-repository-none="">
          {list.items.length > 0 ? t('specs.newRepository.noneForYou') : list.mayManage ? t('specs.newRepository.noneManage') : t('specs.newRepository.none')}
          {list.mayManage && <>{' '}<ShellLink href={orgGitSettingsPath(org.slug)} className="font-medium text-accent underline underline-offset-4">{t('specs.newRepository.gitSettings')}</ShellLink></>}
        </p>
      )}
      {list.enabled && usable.length > 0 && list.owners.length === 0 && <Notice tone="info">{t('specs.newRepository.noPlace')}</Notice>}
      {!list.enabled && <Notice tone="info">{t('specs.newRepository.off')}</Notice>}

      {connected.map(c => <ConnectedCard key={c.creation.id} org={org} project={project} client={client} connected={c} />)}
      {waiting.map(creation => (
        <CreationSteps
          key={creation.id}
          creation={creation}
          client={client}
          params={params}
          focus={started === creation.id}
          onConnected={(answer) => {
            drop(creation.id)
            setConnected(items => [{ creation, answer }, ...items])
            onConnected(answer)
          }}
          onGone={() => {
            drop(creation.id)
            setRefocus(n => n + 1)
          }}
        />
      ))}

      {canStart && open && (
        <NewRepositoryForm
          list={list}
          client={client}
          params={params}
          prefill={prefill}
          onCancel={() => {
            setOpen(false)
            setRefocus(n => n + 1)
          }}
          onStarted={(creation) => {
            setWaiting(items => [creation, ...items.filter(c => c.id !== creation.id)])
            setStarted(creation.id)
            setOpen(false)
            const clean = withoutPrefill(window.location.href)
            if (clean) window.history.replaceState(window.history.state, '', clean)
          }}
        />
      )}
    </section>
  )
}

function NewRepositoryForm({ list, client, params, prefill, onCancel, onStarted }: {
  list: RepositoryTemplateList
  client: SpecsClient
  params: { orgId: string; projectId: string }
  prefill: Prefill | null
  onCancel(): void
  onStarted(creation: RepositoryCreation): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const usable = useMemo(() => usableTemplates(list), [list])
  const [templateId, setTemplateId] = useState(() => {
    const asked = prefill?.template?.toLowerCase()
    const found = asked ? usable.find(x => x.id === asked || x.fullName.toLowerCase() === asked) : undefined
    return found?.id ?? (usable.length === 1 ? usable[0]!.id : '')
  })
  const template = usable.find(x => x.id === templateId) ?? null
  const owners = useMemo(() => ownersFor(list, template), [list, template])
  const [ownerId, setOwnerId] = useState('')
  const owner = owners.find(o => o.installationId === ownerId) ?? owners.find(o => o.installationId === template?.installationId) ?? owners[0] ?? null
  /** GitLab: the group as typed; null while it is the connection's own. */
  const [group, setGroup] = useState<string | null>(null)
  const [name, setName] = useState(prefill?.name ?? '')
  const [description, setDescription] = useState('')
  const [touched, setTouched] = useState(Boolean(prefill?.name))
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<NewRepositoryProblem | null>(null)
  const [check, setCheck] = useState<{ of: string; answer: RepositoryCreationCheck } | null>(null)
  const [checking, setChecking] = useState(false)
  const submitter = useMemo(
    () => new Submitter<{ templateId: string; installationId: string; owner: string; name: string; description: string }, RepositoryCreation>((body, idempotencyKey) => client.call('specs.repositoryCreations.create', { params, body }, { idempotencyKey })),
    [client, params],
  )

  const gitlab = template?.provider === 'gitlab'
  const place = (gitlab ? (group ?? owner?.owner) : owner?.owner)?.trim() ?? ''
  const typed = name.trim()
  const fullName = `${place}/${typed}`
  const nameWords = nameFault(name, list.nameRule)
  const groupWords = gitlab && owner ? groupFault(place, owner) : null
  const asks = template && owner && !nameWords && !groupWords ? JSON.stringify([template.id, owner.installationId, place, typed]) : null

  // the host is asked once the person stops typing; an answer for what was typed before is dropped
  useEffect(() => {
    setProblem(null)
    if (!asks) {
      setChecking(false)
      return
    }
    let live = true
    setChecking(true)
    const [askTemplate, installationId, askOwner, askName] = JSON.parse(asks) as [string, string, string, string]
    const timer = setTimeout(() => {
      client.call('specs.repositoryCreations.check', { params, body: { templateId: askTemplate, installationId, owner: askOwner, name: askName } }).then(
        (answer) => { if (live) setCheck({ of: asks, answer }) },
        // the start checks again and says what is wrong
        () => {},
      ).finally(() => { if (live) setChecking(false) })
    }, NAME_CHECK_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [asks, client, params])

  const said = check && check.of === asks && template ? checkWords(check.answer, { fullName, template }) : null
  const words = (w: Words | null | undefined) => (w ? t(w.key, w.values) : null)
  const show = touched || submitted
  const nameError = words((show ? nameWords : null) ?? said?.stops.find(s => s.field === 'name')?.words) ?? (problem?.field === 'name' ? words(problem) : null)
  const templateError = submitted && !template ? t('specs.newRepository.errors.templateRequired') : words(said?.stops.find(s => s.field === 'template')?.words)
  const groupError = gitlab ? words(groupWords) : null
  const errors = useErrorSummary([
    { id: `${id}-template`, label: t('specs.newRepository.template'), message: templateError },
    { id: `${id}-owner`, label: t('specs.newRepository.group'), message: groupError },
    { id: `${id}-name`, label: t('specs.newRepository.name'), message: nameError },
  ])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (submitter.busy) return
    setSubmitted(true)
    if (!template || !owner || nameWords || groupWords || (said && said.stops.length > 0)) {
      errors.show(true)
      return
    }
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit({ templateId: template.id, installationId: owner.installationId, owner: place, name: typed, description: description.trim() })
    setBusy(false)
    if (outcome.kind === 'done') onStarted(outcome.value)
    else if (outcome.kind === 'failed') {
      const found = newRepositoryProblem(outcome.error, template ? hostName(template.provider) : '')
      setProblem(found)
      if (found.field === 'name') errors.show(true)
    }
  }

  const example = list.nameRule ? exampleName(list.nameRule, t('specs.newRepository.exampleWord')) : null
  const nameHint = list.nameRule ? (example ? t('specs.newRepository.nameHintExample', { rule: list.nameRule, example }) : t('specs.newRepository.nameHint', { rule: list.nameRule })) : undefined
  const select = 'h-9 w-full min-w-0 rounded-md border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
  return (
    <form noValidate onSubmit={event => void submit(event)} aria-label={t('specs.newRepository.title')} className="flex flex-col gap-4 border-t border-border pt-4" data-new-repository-form="">
      {errors.summary}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-template`} className="text-label-sm font-medium">{t('specs.newRepository.template')}</label>
        <select
          id={`${id}-template`}
          value={templateId}
          disabled={busy}
          autoFocus={prefill === null}
          aria-invalid={templateError ? true : undefined}
          aria-describedby={[template ? `${id}-purpose` : null, templateError ? `${id}-template-error` : null].filter(Boolean).join(' ') || undefined}
          onChange={(event) => {
            setTemplateId(event.target.value)
            setOwnerId('')
            setGroup(null)
          }}
          className={`${select} ${templateError ? 'border-destructive' : 'border-border'}`}
        >
          <option value="">{t('specs.newRepository.chooseTemplate')}</option>
          {usable.map(x => <option key={x.id} value={x.id}>{x.fullName}</option>)}
        </select>
        {template && (
          <p id={`${id}-purpose`} className="text-label-sm text-foreground/70 wrap-anywhere" data-template-purpose="">
            {template.purpose}{' '}
            <a href={template.url} target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline underline-offset-4">{t('specs.newRepository.lookAtTemplate')}</a>
          </p>
        )}
        {templateError && <p id={`${id}-template-error`} className="text-label-sm text-destructive wrap-anywhere">{templateError}</p>}
      </div>

      {template && owners.length === 0 && <Notice tone="info">{t('specs.newRepository.noOwner', { host: template.host })}</Notice>}
      {owner && (owners.length > 1 || !gitlab) && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-account`} className="text-label-sm font-medium">{gitlab ? t('specs.newRepository.connection') : t('specs.newRepository.account')}</label>
          <select
            id={`${id}-account`}
            value={owner.installationId}
            disabled={busy || owners.length === 1}
            onChange={(event) => {
              setOwnerId(event.target.value)
              setGroup(null)
            }}
            className={`${select} border-border`}
          >
            {owners.map(o => <option key={o.installationId} value={o.installationId}>{o.owner}</option>)}
          </select>
        </div>
      )}
      {owner && gitlab && (
        <TextField id={`${id}-owner`} label={t('specs.newRepository.group')} hint={t('specs.newRepository.groupHint', { group: owner.owner })} value={group ?? owner.owner} disabled={busy} maxLength={400} autoComplete="off" spellCheck={false} error={groupError} onChange={event => setGroup(event.target.value)} />
      )}
      <TextField
        id={`${id}-name`}
        label={t('specs.newRepository.name')}
        hint={nameHint}
        value={name}
        disabled={busy}
        maxLength={REPOSITORY_NAME_LIMITS.nameChars + 50}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        error={nameError}
        onChange={event => setName(event.target.value)}
        onBlur={() => { if (typed !== '') setTouched(true) }}
        className="font-mono"
      />
      <div role="status" className="-mt-2 flex min-h-5 flex-col gap-1 text-label-sm text-foreground/70 wrap-anywhere" data-new-repository-check={checking ? 'checking' : said ? 'checked' : 'none'}>
        {checking ? <p>{t('specs.newRepository.checking')}</p> : said?.stops.length === 0 && said.notes.map(note => <p key={note.key}>{words(note)}</p>)}
      </div>
      <TextField id={`${id}-description`} label={t('specs.newRepository.descriptionField')} hint={t('specs.newRepository.descriptionHint')} value={description} disabled={busy} maxLength={REPOSITORY_NAME_LIMITS.descriptionChars} autoComplete="off" onChange={event => setDescription(event.target.value)} />
      {problem && problem.field !== 'name' && <SpecsProblemNotice problem={problem} />}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-new-repository-continue="">{busy ? t('specs.newRepository.continuing') : t('specs.newRepository.continue')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} onMouseDown={event => event.preventDefault()} disabled={busy}>{t('specs.newRepository.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}
