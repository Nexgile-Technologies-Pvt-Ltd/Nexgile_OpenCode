/**
 * Environments beside workspaces (MCH-4; the rules and words are in `workspace-environment.ts`): the line on New workspace that says from what it
 * starts, the notice above an open workspace when a newer version is there, the same in the workspace's settings, and the dialog of "Start fresh".
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Layers } from 'lucide-react'
import { createIdempotencyKey, environmentName, type EnvironmentChoice, type EnvironmentVersion, type Workspace, type WorkspaceEnvironment } from '@nexgile/platform-client'
import { builtText } from '../../settings/pages/environments-model'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { browserPage } from '../../host/page'
import { serverNow } from '../../server-clock'
import { apart } from '../../shell/display'
import { isHandledBySession } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { wayFromHere } from '../../shell/router'
import { openWorkspacePath } from './agents-model'
import { checkWorkspaceName, NAME_FAULT_KEYS } from './new-workspace'
import { ProblemNotice } from './ProblemNotice'
import type { AgentsClient } from './workspaces-store'
import { beganWords, choiceSays, environmentPath, freshLists, freshProblem, isNotNow, newerWords, nextName, sayNotNow, useWorkspaceEnvironment, type FreshProblem, type Said } from './workspace-environment'

const builtAt = (e: EnvironmentVersion | null, locale: string): string => (e?.build.endedAt ? builtText(e.build.endedAt, serverNow(), locale) : '')

/** On New workspace, below its settings. */
export function ChosenEnvironment({ choice, orgSlug, repositories, isElsewhere }: { choice: EnvironmentChoice; orgSlug: string; repositories: ReadonlyArray<{ id: string; fullName: string }>; isElsewhere: boolean }) {
  const { t, i18n } = useTranslation()
  const { title, hints, shows } = choiceSays(choice, repositories, isElsewhere)
  const at = isElsewhere ? '' : builtAt(choice.environment, i18n.language || 'en')
  return (
    <div className="flex min-w-0 items-start gap-2.5 rounded-md border border-border bg-background px-3 py-2.5 text-label-sm" role="status" data-chosen-environment={isElsewhere ? '' : (choice.environment?.id ?? '')}>
      <Layers aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="font-medium [overflow-wrap:anywhere]">
          {t('cloud.newWorkspace.environment.label')}: {t(title.key, title.values)}
          {at && <span className="font-normal text-muted-foreground"> · {at}</span>}
        </p>
        <p className="text-muted-foreground [overflow-wrap:anywhere]">{hints.map(({ key, values }) => t(key, values)).join(' ')}</p>
        {shows && <a href={environmentPath(orgSlug, shows.id, shows.number)} target="_blank" rel="noopener" className="w-fit underline underline-offset-2">{t('cloud.newWorkspace.environment.show')}</a>}
      </div>
    </div>
  )
}

interface OpenWorkspaceProps {
  workspace: Pick<Workspace, 'id' | 'name' | 'repositories'>
  orgId: string
  orgSlug: string
  client?: AgentsClient
}

/** Above an open workspace: a newer version is there. "Not now" is kept in this browser for a week. */
export function NewerEnvironmentNotice({ workspace, orgId, orgSlug, client = platform }: OpenWorkspaceProps) {
  const { t } = useTranslation()
  const { answer, again } = useWorkspaceEnvironment(client, orgId, workspace.id)
  const [isHidden, setHidden] = useState(() => isNotNow(browserPage(), workspace.id, Date.now()))
  const [isAsking, setAsking] = useState(false)
  const words = answer && newerWords(answer)
  if (!answer?.newer || !words || (isHidden && !isAsking)) return null
  return (
    <div data-newer-environment={answer.newer.build.number} className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-background px-4 py-1.5 font-sans text-label-sm text-foreground">
      <span role="status" className="min-w-0 [overflow-wrap:anywhere]">{t(words.key, words.values)}{!answer.mayStartFresh && <> {t('cloud.workspace.environment.ownerMay')}</>}</span>
      <div className="flex items-center gap-2">
        {answer.mayStartFresh && <PrimaryButton onClick={() => setAsking(true)} data-start-fresh="">{t('cloud.workspace.environment.startFresh')}</PrimaryButton>}
        <SecondaryButton
          onClick={() => {
            sayNotNow(browserPage(), workspace.id, Date.now())
            setHidden(true)
          }}
          data-newer-not-now=""
        >
          {t('cloud.workspace.environment.notNow')}
        </SecondaryButton>
      </div>
      {isAsking && <StartFreshDialog workspace={workspace} orgId={orgId} orgSlug={orgSlug} answer={answer} client={client} onClose={() => setAsking(false)} onOver={again} />}
    </div>
  )
}

/** In the workspace's settings: what it began with, and what is newer. */
export function EnvironmentOfWorkspace({ workspace, orgId, orgSlug, client = platform }: OpenWorkspaceProps) {
  const { t, i18n } = useTranslation()
  const { answer, again } = useWorkspaceEnvironment(client, orgId, workspace.id, workspace.repositories.length > 0)
  const [isAsking, setAsking] = useState(false)
  if (!answer) return null
  const [began, newer] = [beganWords(answer), newerWords(answer)]
  const at = builtAt(answer.began, i18n.language || 'en')
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-workspace-environment="">
      <p className="font-medium">{t('cloud.newWorkspace.environment.label')}</p>
      <p className="[overflow-wrap:anywhere]">
        {t(began.key, began.values)}
        {at && <span className="text-muted-foreground"> · {at}</span>}
      </p>
      {newer ? <p className="text-muted-foreground [overflow-wrap:anywhere]">{t(newer.key, newer.values)}{!answer.mayStartFresh && <> {t('cloud.workspace.environment.ownerMay')}</>}</p> : answer.began && !answer.began.gone && <p className="text-muted-foreground">{t('cloud.workspace.environment.newest')}</p>}
      {answer.mayStartFresh && <SecondaryButton className="w-fit" onClick={() => setAsking(true)} data-start-fresh="">{t('cloud.workspace.environment.startFresh')}</SecondaryButton>}
      {isAsking && <StartFreshDialog workspace={workspace} orgId={orgId} orgSlug={orgSlug} answer={answer} client={client} onClose={() => setAsking(false)} onOver={again} />}
    </div>
  )
}

function List({ title, items, name }: { title: string; items: readonly Said[]; name: string }): ReactNode {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="min-w-0" data-fresh-list={name}>
      <p id={id} className="text-label-sm font-medium">{title}</p>
      <ul aria-labelledby={id} className="mt-1 list-disc ps-5 text-label-sm text-muted-foreground marker:text-tertiary">
        {items.map(({ key, values }) => <li key={key} className="[overflow-wrap:anywhere]">{t(key, values)}</li>)}
      </ul>
    </div>
  )
}

interface StartFreshDialogProps extends Required<Omit<OpenWorkspaceProps, 'client'>> {
  answer: WorkspaceEnvironment
  client: AgentsClient
  onClose(): void
  /** What the page knew is not so any more. */
  onOver(): void
}

export function StartFreshDialog({ workspace, orgId, orgSlug, answer, client, onClose, onOver }: StartFreshDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  // What was there when it opened: a build that ends meanwhile does not change the words below somebody's eyes
  const [{ newer, fresh }] = useState(answer)
  const [name, setName] = useState(() => nextName(workspace.name))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<FreshProblem | null>(null)
  // Kept after a failure: when only the answer was lost, pressing again finds the workspace that was made. Another name is another request.
  const [key, setKey] = useState(createIdempotencyKey)
  if (!newer || !fresh) return null
  const { keeps, leaves } = freshLists(fresh, workspace.repositories)
  const fault = checkWorkspaceName(name)

  async function start() {
    const leadOn = wayFromHere()
    if (busy || fault || problem?.isOver) return
    setBusy(true)
    setProblem(null)
    try {
      const made = await client.call('environments.startFresh', { params: { orgId, workspaceId: workspace.id }, body: { name: name.trim() } }, { idempotencyKey: key })
      leadOn(openWorkspacePath(orgSlug, made.workspace), { asked: true })
      onClose()
    } catch (error) {
      setBusy(false)
      if (isHandledBySession(error)) return
      const found = freshProblem(error)
      setProblem(found)
      if (found.isOver) onOver()
    }
  }

  return (
    <SettingsDialog
      name="start-fresh"
      wide
      scrollBody
      title={t('cloud.workspace.environment.fresh.title', { name: apart(environmentName(newer)), number: newer.build.number })}
      description={t('cloud.workspace.environment.fresh.intro')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void start()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || fault !== undefined || problem?.isOver === true}>{busy ? t('cloud.workspace.environment.fresh.making') : t('cloud.workspace.environment.fresh.make')}</PrimaryButton>
        </>
      }
    >
      <TextField
        id={`${id}-name`}
        label={t('cloud.workspace.environment.fresh.name')}
        value={name}
        autoComplete="off"
        className="min-h-9"
        error={problem?.field === 'name' ? t(problem.key) : fault ? t(NAME_FAULT_KEYS[fault]) : null}
        onChange={(event) => {
          setName(event.target.value)
          setKey(createIdempotencyKey())
          if (!problem?.isOver) setProblem(null)
        }}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <List name="keeps" title={t('cloud.workspace.environment.fresh.keeps')} items={keeps} />
        <List name="leaves" title={t('cloud.workspace.environment.fresh.leaves')} items={leaves} />
      </div>
      {problem && problem.field !== 'name' && <ProblemNotice problem={problem} orgSlug={orgSlug} inline />}
    </SettingsDialog>
  )
}
