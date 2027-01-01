/**
 * Adding an environment and changing one (MCH-3). A repository says itself what it needs, so there is nothing to write here but the folder; several
 * repositories that are built together have a text of the organisation, which the platform reads before it saves it and answers with each mistake
 * and its line. Neither dialog holds a secret: the text names them.
 */
import { useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import { ENVIRONMENTS_LIMITS, plainSizeOf, type EnvironmentView, type PlainResourceClassName } from '@nexgile/platform-client'
import { gitSettingsPath } from '../../cloud/agents/agents-model'
import { timeZoneChoices } from '../../cloud/agents/new-workspace'
import { choicesOf, RepositorySearch } from '../../cloud/agents/repository-search'
import { sizeOptions } from '../../cloud/agents/workspace-settings'
import { Choice as Select } from '../../cloud/agents/WorkspaceSettingsDialog'
import { useNoneWords } from '../../cloud/repository-rights/my-rights'
import { browserTimeZone, zoneName } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { hostNameKey } from '../../shell/git-host-name'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { Choice } from '../components/form-fields'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { environmentName, environmentProblem, EXAMPLE_DESCRIPTION, folderFault, type EnvironmentProblemWords } from './environments-model'

const FIELD = 'rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** The size of its machine and whose night it is built in. */
export function MachineFields({ size, timeZone, busy, onSize, onTimeZone }: { size: PlainResourceClassName; timeZone: string; busy: boolean; onSize(size: PlainResourceClassName): void; onTimeZone(zone: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  // the first render's zone stays among the choices, also when another one is chosen
  const [preset] = useState(timeZone)
  const zones = useMemo(() => timeZoneChoices(preset).map(zone => ({ value: zone, label: zoneName(zone) })), [preset])
  return (
    <fieldset className="contents" disabled={busy}>
      <Select id={`${id}-size`} label={t('cloud.workspace.size.label')} hint={t('web.settings.environments.sizeHint')} value={size} options={sizeOptions(t, { disk: true })} onChange={(next) => onSize(plainSizeOf(next))} />
      <Select id={`${id}-zone`} label={t('cloud.newWorkspace.timeZone.label')} hint={t('web.settings.environments.zoneHint')} value={timeZone} options={zones} onChange={onTimeZone} />
    </fieldset>
  )
}

function DescriptionField({ value, busy, onChange }: { value: string; busy: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{t('web.settings.environments.descriptionLabel')}</label>
      <textarea
        id={id}
        rows={12}
        value={value}
        disabled={busy}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        maxLength={ENVIRONMENTS_LIMITS.descriptionBytes}
        aria-describedby={`${id}-hint`}
        data-environment-field="description"
        onChange={event => onChange(event.target.value)}
        className={`py-2 font-mono text-caption ${FIELD}`}
      />
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('web.settings.environments.descriptionHint')}</p>
    </div>
  )
}

/** Why it was refused, and each mistake of the description with its line. */
export function Refusal({ problem, children }: { problem: EnvironmentProblemWords | null; children?: ReactNode }) {
  if (!problem) return null
  return (
    <div className="flex flex-col items-start gap-2" data-environment-problem="">
      <ProblemNotice problem={problem} inline />
      {problem.lines && <ul className="flex list-disc flex-col gap-1 ps-5 text-label-sm text-destructive">{problem.lines.map((line, index) => <li key={index} className="[overflow-wrap:anywhere]">{line}</li>)}</ul>}
      {children}
    </div>
  )
}

/** One request at a time; a refusal in its words. */
export function useSend(describe: (error: unknown) => EnvironmentProblemWords = environmentProblem) {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<EnvironmentProblemWords | null>(null)
  const send = async (run: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await run()
    } catch (error) {
      setProblem(describe(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, problem, send, forget: () => setProblem(null) }
}

/** The repositories of the Git connections, the newest first; the platform searches. */
export function RepositoryChoice({ orgId, orgSlug, value, busy, onPick }: { orgId: string; orgSlug: string; value: string | null; busy: boolean; onPick(id: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const search = useMemo(() => new RepositorySearch(platform, orgId), [orgId])
  const { status, query, answered, items, problem } = useSyncExternalStore(search.subscribe, search.getSnapshot, search.getSnapshot)
  const choices = useMemo(() => choicesOf(items, [], ''), [items])
  const forThem = useNoneWords(orgId)
  const none = status === 'ready' && answered === '' && query === '' && choices.length === 0
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy} data-repository-choice={status}>
      <legend className="mb-1.5 text-label-sm font-medium">{t('web.settings.environments.repository')}</legend>
      {none ? (
        forThem ? <p className="text-label-sm text-secondary">{t(forThem.sentence)}</p> : <p className="text-label-sm text-secondary">{t('web.settings.environments.noRepository')} <ShellLink href={gitSettingsPath(orgSlug)} className="font-medium underline">{t('cloud.start.code.connect')}</ShellLink></p>
      ) : (
        <div className="relative flex items-center">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 size-4 text-tertiary" />
          <input
            type="search"
            value={query}
            maxLength={100}
            autoComplete="off"
            spellCheck={false}
            aria-label={t('cloud.start.code.search')}
            placeholder={t('cloud.start.code.search')}
            onChange={event => search.search(event.target.value)}
            // Enter must not send the form from here
            onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }}
            className={`h-9 w-full pl-9 ${FIELD}`}
          />
        </div>
      )}
      {problem && <ProblemNotice problem={problem} inline />}
      {problem && !problem.silent && <div><SecondaryButton onClick={() => void search.read()}>{t('common.retry')}</SecondaryButton></div>}
      {choices.length > 0 && (
        <div className="flex max-h-56 flex-col overflow-y-auto rounded-md border border-border" aria-busy={status === 'loading'}>
          {choices.map(one => (
            <label key={one.id} className={`flex items-start gap-2 border-b border-border px-3 py-2 text-label-sm last:border-b-0 ${one.isSignInOver ? 'text-tertiary' : 'cursor-pointer hover:bg-fill-hover'}`} data-repository={one.fullName}>
              <input type="radio" name={id} checked={value === one.id} disabled={one.isSignInOver} onChange={() => onPick(one.id)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" />
              <span className="flex min-w-0 flex-col">
                <span className="[overflow-wrap:anywhere]" {...nameProps(one.name, 200)} />
                {one.isSignInOver && one.provider !== 'import' && <span className="text-caption">{t('cloud.start.code.signInOver', { host: t(hostNameKey(one.provider)) })}</span>}
              </span>
            </label>
          ))}
        </div>
      )}
      <p role="status" className={status === 'ready' && query.trim() !== '' && choices.length === 0 ? 'text-label-sm text-secondary' : 'sr-only'}>
        {status === 'loading' ? t('cloud.start.code.loading') : query.trim() === '' ? '' : t('cloud.start.code.found', { count: choices.length })}
      </p>
    </fieldset>
  )
}

export function AddEnvironmentDialog({ orgId, orgSlug, onClose, onAdded, onShow }: { orgId: string; orgSlug: string; onClose(): void; onAdded(environment: EnvironmentView): void; onShow(id: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [kind, setKind] = useState<'repository' | 'several'>('repository')
  const [repositoryId, setRepositoryId] = useState<string | null>(null)
  const [folder, setFolder] = useState('')
  const [description, setDescription] = useState(EXAMPLE_DESCRIPTION)
  const [name, setName] = useState('')
  const [size, setSize] = useState<PlainResourceClassName>('medium')
  const [timeZone, setTimeZone] = useState(() => browserTimeZone() ?? 'UTC')
  const { busy, problem, send, forget } = useSend()
  const fault = kind === 'repository' ? folderFault(folder) : null
  const isReady = !fault && (kind === 'repository' ? repositoryId !== null : description.trim() !== '')
  const change = <T,>(set: (value: T) => void) => (value: T) => {
    set(value)
    forget()
  }

  const add = () => send(async () => {
    const named = name.trim()
    const answer = await platform.call('environments.create', {
      params: { orgId },
      body: {
        ...(kind === 'repository' ? { repositoryId: repositoryId!, ...(folder.trim() ? { folder: folder.trim() } : {}) } : { description }),
        ...(named ? { name: named } : {}),
        resourceClass: size,
        timeZone,
      },
    })
    onAdded(answer.environment)
  })

  return (
    <SettingsDialog
      name="add-environment"
      wide="lg"
      title={t('web.settings.environments.add')}
      description={<p>{t('web.settings.environments.addText')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => { if (isReady) void add() }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !isReady}>{t(busy ? 'web.settings.environments.adding' : 'web.settings.environments.addAndBuild')}</PrimaryButton>
        </>
      }
    >
      <Choice
        legend={t('web.settings.environments.describedBy')}
        name="described-by"
        value={kind}
        busy={busy}
        onPick={change<'repository' | 'several'>(setKind)}
        options={[
          { value: 'repository', label: t('web.settings.environments.byRepository'), hint: t('web.settings.environments.byRepositoryHint') },
          { value: 'several', label: t('web.settings.environments.bySeveral'), hint: t('web.settings.environments.bySeveralHint') },
        ]}
      />
      {kind === 'repository' ? (
        <>
          <RepositoryChoice orgId={orgId} orgSlug={orgSlug} value={repositoryId} busy={busy} onPick={change(setRepositoryId)} />
          <TextField id={`${id}-folder`} label={t('web.settings.environments.folder')} hint={t('web.settings.environments.folderHint')} error={fault ? t(fault) : null} value={folder} disabled={busy} autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={ENVIRONMENTS_LIMITS.folderChars} className="w-full font-mono" data-environment-field="folder" onChange={event => change(setFolder)(event.target.value)} />
        </>
      ) : <DescriptionField value={description} busy={busy} onChange={change(setDescription)} />}
      <TextField id={`${id}-name`} label={t('web.settings.environments.nameLabel')} hint={t('web.settings.environments.nameHint')} value={name} disabled={busy} autoComplete="off" maxLength={ENVIRONMENTS_LIMITS.nameChars} className="w-full" data-environment-field="name" onChange={event => change(setName)(event.target.value)} />
      <MachineFields size={size} timeZone={timeZone} busy={busy} onSize={change(setSize)} onTimeZone={change(setTimeZone)} />
      <Refusal problem={problem}>
        {problem?.there && <SecondaryButton onClick={() => onShow(problem.there!)}>{t('web.settings.environments.showThere')}</SecondaryButton>}
      </Refusal>
    </SettingsDialog>
  )
}

export function ChangeEnvironmentDialog({ orgId, environment, onClose, onChanged, onStale }: { orgId: string; environment: EnvironmentView; onClose(): void; onChanged(environment: EnvironmentView): void; onStale(): void }) {
  const { t } = useTranslation()
  const id = useId()
  // What the form was opened with: the page reads the list again behind it, and somebody else's change is told by the platform, not taken over silently
  const [before] = useState(environment)
  const [name, setName] = useState(before.name ?? '')
  const [description, setDescription] = useState(before.description ?? '')
  const [size, setSize] = useState(before.resourceClass)
  const [timeZone, setTimeZone] = useState(before.timeZone)
  const { busy, problem, send, forget } = useSend()
  const byOrganisation = before.describedBy === 'organisation'
  const named = name.trim()
  const body = {
    ...(named !== (before.name ?? '') ? { name: named === '' ? null : named } : {}),
    ...(byOrganisation && description !== before.description ? { description } : {}),
    ...(size !== before.resourceClass ? { resourceClass: size } : {}),
    ...(timeZone !== before.timeZone ? { timeZone } : {}),
  }
  const isReady = Object.keys(body).length > 0 && (!byOrganisation || description.trim() !== '')
  const change = <T,>(set: (value: T) => void) => (value: T) => {
    set(value)
    forget()
  }
  const save = () => send(async () => {
    try {
      const answer = await platform.call('environments.update', { params: { orgId, environmentId: before.id }, body: { ...body, version: before.version } })
      onChanged(answer.environment)
    } catch (error) {
      onStale()
      throw error
    }
  })

  return (
    <SettingsDialog
      name="change-environment"
      wide="lg"
      title={t('web.settings.environments.changeTitle', { name: environmentName(before) })}
      busy={busy}
      onClose={onClose}
      onSubmit={() => { if (isReady) void save() }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !isReady}>{t(busy ? 'web.settings.environments.saving' : 'web.settings.environments.save')}</PrimaryButton>
        </>
      }
    >
      {byOrganisation
        ? <DescriptionField value={description} busy={busy} onChange={change(setDescription)} />
        : <p className="text-label-sm text-secondary">{t('web.settings.environments.changeInRepository')}</p>}
      <TextField id={`${id}-name`} label={t('web.settings.environments.nameLabel')} hint={t('web.settings.environments.nameHint')} value={name} disabled={busy} autoComplete="off" maxLength={ENVIRONMENTS_LIMITS.nameChars} className="w-full" data-environment-field="name" onChange={event => change(setName)(event.target.value)} />
      <MachineFields size={size} timeZone={timeZone} busy={busy} onSize={change(setSize)} onTimeZone={change(setTimeZone)} />
      <Refusal problem={problem} />
    </SettingsDialog>
  )
}
