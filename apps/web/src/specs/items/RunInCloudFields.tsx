/**
 * The fields of **Run in cloud**. Somebody who never saw a workspace or a branch presses one button: the
 * repository stands there, the limit is filled in, and without a workspace the agent gets one of its own. What a developer may want
 * to set is folded away below, and opens by itself when a refusal is about it.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GitBranch } from 'lucide-react'
import { WORKSPACE_STATE_KEYS } from '../../cloud/agents/state-labels'
import { TextField } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { mayChooseModel } from '../model-words/model-words'
import { ModelWordPicker } from '../model-words/ModelWordPicker'
import { projectSettingsPath } from '../paths'
import { ArchivedRepositories } from './ArchivedRepositories'
import { createWorkspaceHref, workspaceAfterRepository, workspacesFor } from './cloud-run-model'
import type { RunInCloudFormProps } from './RunInCloudDialog'
import { RunLimitField } from './RunLimitField'
import { RunWarnings } from './RunWarnings'

const field = 'h-9 w-full min-w-0 rounded-md border border-border bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11'
const choice = 'flex items-start gap-2 pointer-coarse:min-h-11 pointer-coarse:items-center'

export function RunInCloudFields({ orgSlug, projectKey, itemKey, options, values, budgetProblem, busy, itemModel = 'recommended', modelWords = null, assumptions = [], oddities = [], onChange, showFolded }: RunInCloudFormProps & {
  /** What was refused is about one of the folded choices. */
  showFolded: boolean
}) {
  const { t } = useTranslation()
  const id = useId()
  const [isUnfolded, setUnfolded] = useState(showFolded)
  useEffect(() => {
    if (showFolded) setUnfolded(true)
  }, [showFolded])
  const repository = options.repositories.find(r => r.id === values.repositoryId) ?? null
  const holding = workspacesFor(options, values.repositoryId)
  const branch = repository?.defaultBranch ?? 'main'
  if (options.repositories.length === 0) {
    return (
      <p className="text-label-sm" data-run-no-repositories="">
        {options.archivedRepositories ? <ArchivedRepositories names={options.archivedRepositories} /> : t('specs.cloudRun.dialog.noRepositories')}{' '}
        <ShellLink href={projectSettingsPath(orgSlug, projectKey, 'repositories')} className="underline underline-offset-2">{t('specs.cloudRun.dialog.repositorySettings')}</ShellLink>
      </p>
    )
  }
  return (
    <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3" data-run-in-cloud-form="">
      {options.repositories.length === 1 ? (
        <p className="flex min-w-0 items-center gap-2 text-label-sm font-medium">
          <GitBranch size={16} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{repository?.fullName}</span>
          <input type="hidden" value={values.repositoryId} data-run-field="repository" />
        </p>
      ) : (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('specs.cloudRun.dialog.repository')}</label>
          <select
            id={`${id}-repository`}
            className={field}
            value={values.repositoryId}
            onChange={(event) => {
              const repositoryId = event.target.value
              onChange({ repositoryId, workspaceId: workspaceAfterRepository(options, repositoryId, values.workspaceId) })
            }}
            data-run-field="repository"
          >
            {options.repositories.map(r => <option key={r.id} value={r.id}>{r.fullName}</option>)}
          </select>
        </div>
      )}
      {options.archivedRepositories && <p className="text-label-sm"><ArchivedRepositories names={options.archivedRepositories} /></p>}
      {values.workspaceId === '' && <p className="text-label-sm" data-run-new-workspace="">{t('specs.plan.build.newWorkspace')}</p>}

      <RunLimitField
        id={`${id}-budget`}
        options={options}
        model={values.model ?? itemModel}
        label={t('specs.cloudRun.simple.limit')}
        hint={t('specs.cloudRun.simple.limitHint', { max: options.maxBudgetUsd })}
        value={values.budget}
        problem={budgetProblem}
        onChange={budget => onChange({ budget })}
      />
      {mayChooseModel(modelWords) && (
        <div className="flex flex-col gap-1.5" data-run-field="model">
          <ModelWordPicker id={`${id}-model`} value={values.model ?? itemModel} words={modelWords} work="build" selectClass={field} onChange={model => onChange({ model })} />
        </div>
      )}
      <RunWarnings orgSlug={orgSlug} projectKey={projectKey} waitsForOpen={options.waitsForOpen} assumptions={assumptions} oddities={oddities} />

      <details className="min-w-0 text-label-sm" open={isUnfolded} onToggle={event => setUnfolded(event.currentTarget.open)} data-run-more="">
        <summary className="w-fit cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:py-3">{t('specs.cloudRun.simple.more')}</summary>
        <div className="flex min-w-0 flex-col gap-3 pt-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-workspace`} className="font-medium">{t('specs.cloudRun.dialog.workspace')}</label>
            <select id={`${id}-workspace`} className={field} value={values.workspaceId} aria-describedby={holding.length > 0 ? `${id}-workspace-hint` : undefined} onChange={event => onChange({ workspaceId: event.target.value })} data-run-field="workspace">
              {holding.map(w => (
                <option key={w.id} value={w.id}>
                  {w.state === 'running' ? w.name : t('specs.cloudRun.dialog.workspaceOption', { name: w.name, state: t(WORKSPACE_STATE_KEYS[w.state]) })}
                </option>
              ))}
              <option value="">{t('specs.plan.build.aNewWorkspace')}</option>
            </select>
            {holding.length > 0 && <p id={`${id}-workspace-hint`} className="text-foreground/70">{t('specs.cloudRun.dialog.workspaceHint')}</p>}
            {values.workspaceId === '' && <ShellLink href={createWorkspaceHref(orgSlug, projectKey, itemKey, repository?.fullName ?? null)} className="self-start underline underline-offset-2 pointer-coarse:py-3" data-run-create-workspace="">{t('specs.cloudRun.simple.ownWorkspace')}</ShellLink>}
          </div>
          <TextField
            id={`${id}-base`}
            label={t('specs.cloudRun.simple.branch')}
            hint={t(values.mode === 'chat' ? 'specs.cloudRun.simple.branchRead' : 'specs.cloudRun.simple.branchHint', { branch })}
            value={values.baseBranch}
            maxLength={255}
            autoComplete="off"
            spellCheck={false}
            placeholder={branch}
            className="font-mono"
            onChange={event => onChange({ baseBranch: event.target.value })}
            data-run-field="baseBranch"
          />
          <fieldset className="flex min-w-0 flex-col gap-1">
            <legend className="mb-1 font-medium">{t('specs.cloudRun.simple.may')}</legend>
            {(['code', 'chat'] as const).map(mode => (
              <label key={mode} className={choice}>
                <input type="radio" name={`${id}-mode`} value={mode} checked={values.mode === mode} onChange={() => onChange({ mode })} className="mt-0.5 pointer-coarse:mt-0" data-run-mode={mode} />
                <span>{t(mode === 'code' ? 'specs.cloudRun.simple.mayWrite' : 'specs.cloudRun.simple.mayRead')}</span>
              </label>
            ))}
          </fieldset>
          {values.mode !== 'chat' && (
            <label className={choice}>
              <input type="checkbox" checked={values.openPullRequest} onChange={event => onChange({ openPullRequest: event.target.checked })} className="mt-0.5 pointer-coarse:mt-0" data-run-field="openPullRequest" />
              {t('specs.cloudRun.dialog.openPullRequest')}
            </label>
          )}
        </div>
      </details>
    </fieldset>
  )
}
