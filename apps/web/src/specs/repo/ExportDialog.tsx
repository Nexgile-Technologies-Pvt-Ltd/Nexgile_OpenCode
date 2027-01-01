/**
 * **Export to repository** (SPC-13 step 6): the connected repository, which specs (this spec or all of them), whether
 * to include the product and steering documents and the pages of Knowledge (KNW-2), the base branch and the pull
 * request's title. The export runs as a job: the dialog reads it every 1.5 s until it opened or updated a pull request (its number and link), or failed.
 *
 * A refusal for files someone changed in the repository since the last sync (`repository_changed`) names the files
 * and offers **Import first** (the import dialog for this repository) or **Export and overwrite them**.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type SpecExport } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { followExport } from './follow-export'
import { exportRequestKeys, importsFrom, repoProblem, type RepoProblem } from './model'
import { ProblemWithPaths, RepositoryOptions, takesExports, type RepoChoice } from './parts'

export interface ExportDialogProps {
  client: SpecsClient
  orgId: string
  projectId: string
  repositories: readonly RepoChoice[]
  /** The repository picked when the dialog opens. */
  repositoryId?: string
  /** The spec the dialog was opened from: "This spec" is picked; null on the project page (all specs). */
  spec: { id: string; title: string } | null
  onClose(): void
  /** `repository_changed`: open the import for the repository (left out for someone who may not import). */
  onImportFirst?(repositoryId: string): void
  /** The export opened or updated a pull request. */
  onExported?(e: SpecExport): void
}

type Phase = { kind: 'form' } | { kind: 'running'; exportId: string } | { kind: 'done'; number: number; url: string; updated: boolean } | { kind: 'failed'; problem: RepoProblem }

export function ExportDialog({ client, orgId, projectId, repositories, repositoryId, spec, onClose, onImportFirst, onExported }: ExportDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [repo, setRepo] = useState(repositoryId ?? repositories.find(takesExports)?.id ?? '')
  const chosen = repositories.find((r) => r.id === repo) ?? null
  const [scope, setScope] = useState<'spec' | 'all'>(spec ? 'spec' : 'all')
  const [projectDocs, setProjectDocs] = useState(spec === null)
  const [knowledge, setKnowledge] = useState(false)
  const [baseBranch, setBaseBranch] = useState(chosen?.defaultBranch ?? 'main')
  const [title, setTitle] = useState('')
  const [phase, setPhase] = useState<Phase>({ kind: 'form' })
  const [busy, setBusy] = useState(false)
  const open = useRef(true)
  const key = useRef(createIdempotencyKey())
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  // a running export: read it until it ends
  const runningId = phase.kind === 'running' ? phase.exportId : null
  useEffect(() => {
    if (!runningId) return
    return followExport(client, orgId, runningId, (end) => {
      if (end.kind === 'failed') {
        setPhase({ kind: 'failed', problem: end.problem })
        return
      }
      setPhase({ kind: 'done', number: end.number, url: end.url, updated: end.updated })
      onExported?.(end.export)
    })
  }, [client, orgId, runningId, onExported])

  async function start(overwrite: boolean) {
    if (busy || !chosen) return
    setBusy(true)
    try {
      const body = {
        repositoryId: chosen.id,
        ...(scope === 'spec' && spec ? { specIds: [spec.id] } : {}),
        includeProjectDocuments: projectDocs,
        ...(knowledge ? { includeKnowledge: true } : {}),
        ...(baseBranch.trim() ? { baseBranch: baseBranch.trim() } : {}),
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(overwrite ? { overwriteRepositoryChanges: true } : {}),
      }
      const { exportId } = await client.call('specs.exports.create', { params: { orgId, projectId }, body }, { idempotencyKey: key.current, retry: false })
      if (open.current) setPhase({ kind: 'running', exportId })
    } catch (error) {
      if (open.current) setPhase({ kind: 'failed', problem: repoProblem(error) })
    } finally {
      // the next press is a new export
      key.current = createIdempotencyKey()
      if (open.current) setBusy(false)
    }
  }

  // The refusal, and the offer to overwrite the files it names, are of what was asked for: another repository, branch or set of documents asks anew
  const askAnew = () => setPhase((now) => (now.kind === 'failed' ? { kind: 'form' } : now))

  const running = phase.kind === 'running'
  // RUN-19: a GitLab repository's export opens a merge request
  const gitlab = chosen?.provider === 'gitlab'
  const field = 'h-9 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
  return (
    <SettingsDialog
      name="spec-export"
      wide
      title={t('specs.repo.export.title')}
      description={<p>{t(gitlab ? 'specs.repo.export.descriptionGitLab' : 'specs.repo.export.description')}</p>}
      busy={busy || running}
      onClose={onClose}
      onSubmit={() => void start(false)}
      actions={
        phase.kind === 'done' || running
          ? <SecondaryButton onClick={onClose} data-export-close="">{t('specs.repo.close')}</SecondaryButton>
          : (
              <>
                <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.repo.cancel')}</SecondaryButton>
                {phase.kind === 'failed' && phase.problem.changedInRepository && chosen
                  ? (
                      <>
                        {onImportFirst && importsFrom(chosen.provider) && <SecondaryButton onClick={() => onImportFirst(chosen.id)} disabled={busy} data-export-import-first="">{t('specs.repo.export.importFirst')}</SecondaryButton>}
                        <PrimaryButton onClick={() => void start(true)} disabled={busy} data-export-overwrite="">{t('specs.repo.export.overwrite')}</PrimaryButton>
                      </>
                    )
                  : (
                      <PrimaryButton type="submit" disabled={busy || !chosen || !takesExports(chosen)} aria-disabled={busy || !chosen} data-export-start="">
                        {busy ? t('specs.repo.export.starting') : phase.kind === 'failed' ? t('specs.repo.export.again') : t('specs.repo.export.start')}
                      </PrimaryButton>
                    )}
              </>
            )
      }
    >
      <fieldset disabled={busy || running || phase.kind === 'done'} className="flex min-w-0 flex-col gap-3">
        <label className="flex flex-col gap-1 text-label-sm">
          <span className="font-medium">{t('specs.repo.repository')}</span>
          <select
            value={repo}
            onChange={(event) => {
              setRepo(event.target.value)
              askAnew()
              setBaseBranch(repositories.find((r) => r.id === event.target.value)?.defaultBranch ?? 'main')
            }}
            className={field}
            data-export-repository=""
          >
            <RepositoryOptions repositories={repositories} forExport />
          </select>
        </label>
        {spec && (
          <fieldset className="flex flex-col gap-1 text-label-sm">
            <legend className="font-medium">{t('specs.repo.export.which')}</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name={`${id}-scope`} checked={scope === 'spec'} onChange={() => { setScope('spec'); askAnew() }} data-export-scope="spec" />
              {t('specs.repo.export.thisSpec', { title: spec.title })}
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name={`${id}-scope`} checked={scope === 'all'} onChange={() => { setScope('all'); askAnew() }} data-export-scope="all" />
              {t('specs.repo.export.allSpecs')}
            </label>
          </fieldset>
        )}
        <label className="flex items-center gap-2 text-label-sm">
          <input type="checkbox" checked={projectDocs} onChange={(event) => { setProjectDocs(event.target.checked); askAnew() }} data-export-project-docs="" />
          {t('specs.repo.export.projectDocuments')}
        </label>
        <div className="flex flex-col gap-1 text-label-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={knowledge} onChange={(event) => { setKnowledge(event.target.checked); askAnew() }} aria-describedby={`${id}-knowledge`} data-export-knowledge="" />
            {t('specs.repo.export.knowledge')}
          </label>
          <p id={`${id}-knowledge`} className="ps-6 text-foreground/70">{t('specs.repo.export.knowledgeHint')}</p>
        </div>
        <label className="flex flex-col gap-1 text-label-sm">
          <span className="font-medium">{t('specs.repo.export.baseBranch')}</span>
          <input spellCheck={false} value={baseBranch} onChange={(event) => { setBaseBranch(event.target.value); askAnew() }} maxLength={255} className={`${field} font-mono`} data-export-base="" />
        </label>
        <label className="flex flex-col gap-1 text-label-sm">
          <span className="font-medium">{t(gitlab ? 'specs.repo.export.mrTitle' : 'specs.repo.export.prTitle')}</span>
          <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} placeholder={t('specs.repo.export.prTitleHint')} className={field} data-export-title="" />
        </label>
      </fieldset>
      <p className="text-label-sm text-foreground/70">{t('specs.repo.export.publishes')}</p>
      {running && <p role="status" className="text-label-sm" data-export-running="">{t('specs.repo.export.running')}</p>}
      {phase.kind === 'done' && (
        <p role="status" className="text-label-sm" data-export-done={phase.number}>
          {t(phase.updated ? exportRequestKeys(phase.url).updated : exportRequestKeys(phase.url).opened, { number: phase.number })}{' '}
          <a href={phase.url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2" data-export-pr-link="">{t(exportRequestKeys(phase.url).open, { number: phase.number })}</a>
        </p>
      )}
      {phase.kind === 'failed' && <ProblemWithPaths problem={gitlab && phase.problem.key === 'specs.repo.export.slow' ? { ...phase.problem, key: 'specs.repo.export.slowGitLab' } : phase.problem} name="export" />}
    </SettingsDialog>
  )
}
