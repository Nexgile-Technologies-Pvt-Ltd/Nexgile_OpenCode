/**
 * **Import from repository** (SPC-13 step 6): the connected repository and a branch or commit (the default branch),
 * this spec's folder or everything, then the preview: every file with what applying would do (`new`, `unchanged`,
 * `fast_forward`, `tasks_status_only`, `merged`, `conflict`, `refused` with the reason). Each conflicting file needs a
 * resolution (`ConflictView`) before **Apply**; **Discard** drops the preview. Nothing changes until Apply.
 *
 * Opened with an import's id (the status line's Import, for a preview still waiting), it shows that preview.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type SpecImport, type SpecImportFile } from '@nexgile/platform-client'
import { SPEC_DOC_FILE_NAMES } from '@nexgile/spec-model/types'
import { unlessGone } from '../specs-errors'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SkeletonRows } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ConflictView } from './ConflictView'
import { choicesKept, IMPORT_STATUS_KEYS, importedCount, planChangesSomething, planCounts, refusalKey, repoProblem, resolutionsFor, sortedPlan, typedPaths, type ConflictChoice, type RepoProblem } from './model'
import { isSynced, ProblemWithPaths, RepositoryOptions, type RepoChoice } from './parts'

export interface ImportDialogProps {
  client: SpecsClient
  orgId: string
  projectId: string
  repositories: readonly RepoChoice[]
  repositoryId?: string
  /** The spec the dialog was opened from: "This spec's folder" is picked; null on the project page. */
  spec: { slug: string; title: string } | null
  /** A preview to show (still `previewed` or `failed`) instead of the form. */
  importId?: string | null
  onClose(): void
  /** The import was applied (the page reads the spec again). */
  onApplied?(i: SpecImport): void
}

type Phase =
  | { kind: 'form' }
  | { kind: 'loading' }
  | { kind: 'plan'; value: SpecImport }
  | { kind: 'applied'; value: SpecImport }
  | { kind: 'discarded' }

export function ImportDialog({ client, orgId, projectId, repositories, repositoryId, spec, importId = null, onClose, onApplied }: ImportDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [repo, setRepo] = useState(repositoryId ?? repositories.find(isSynced)?.id ?? '')
  const chosen = repositories.find((r) => r.id === repo) ?? null
  const [ref, setRef] = useState(chosen?.defaultBranch ?? 'main')
  const [scope, setScope] = useState<'spec' | 'all'>(spec ? 'spec' : 'all')
  const [folders, setFolders] = useState('')
  const [phase, setPhase] = useState<Phase>(importId ? { kind: 'loading' } : { kind: 'form' })
  const [choices, setChoices] = useState<Record<string, ConflictChoice>>({})
  const [problem, setProblem] = useState<RepoProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const open = useRef(true)
  const key = useRef(createIdempotencyKey())
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  useEffect(() => {
    if (!importId) return
    let stale = false
    client.call('specs.imports.get', { params: { orgId, importId } }).then(
      (value) => {
        if (stale) return
        if (value.status === 'previewed' || value.status === 'failed') setPhase({ kind: 'plan', value })
        else setPhase({ kind: 'form' })
      },
      (error) => {
        if (stale) return
        setProblem(repoProblem(error))
        setPhase({ kind: 'form' })
      },
    )
    return () => {
      stale = true
    }
  }, [client, importId, orgId])

  /** `keep`: the problem stays on the page, with its button, until the step has an answer. */
  async function run(step: () => Promise<void>, keep = false) {
    if (busy) return
    setBusy(true)
    if (!keep) setProblem(null)
    try {
      await step()
    } catch (error) {
      if (open.current) setProblem(repoProblem(error))
    } finally {
      if (open.current) setBusy(false)
    }
  }

  /** `last`: the preview that a change here made useless, to be read again from the same place. */
  const preview = (last?: SpecImport) =>
    run(async () => {
      if (!chosen) return
      const folder = chosen.specsRoot && spec ? `${chosen.specsRoot}/${spec.slug}` : null
      const only = scope === 'spec' && folder ? [folder] : typedPaths(folders)
      const from = last?.ref ?? ref.trim()
      const body = { repositoryId: last?.repositoryId ?? chosen.id, ...(from ? { ref: from } : {}), ...(only.length > 0 ? { paths: only } : {}) }
      try {
        const value = await client.call('specs.imports.create', { params: { orgId, projectId }, body }, { idempotencyKey: key.current })
        if (open.current) {
          setChoices((made) => (last ? choicesKept(last.files, value.files, made) : {}))
          setTried(false)
          setPhase({ kind: 'plan', value })
          setProblem(null)
        }
      } finally {
        key.current = createIdempotencyKey()
      }
    }, last !== undefined)

  const plan = phase.kind === 'plan' ? phase.value : null
  const files = plan ? sortedPlan(plan.files) : []
  const { resolutions, missing } = resolutionsFor(files, choices)

  const unresolved = plan !== null && tried && missing.length > 0
  const refusal = useRef<HTMLDivElement>(null)
  const [presses, setPresses] = useState(0)
  // Apply stands below the plan's scroll area: why it did nothing is brought into it, wherever the person has scrolled to
  useEffect(() => {
    if (unresolved || problem) refusal.current?.scrollIntoView({ block: 'nearest' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each press that is refused, not each conflict that is resolved
  }, [presses, problem])

  const apply = () => {
    setTried(true)
    setPresses((n) => n + 1)
    if (!plan || missing.length > 0) return
    return run(async () => {
      const value = await client.call('specs.imports.apply', { params: { orgId, importId: plan.id }, body: Object.keys(resolutions).length > 0 ? { resolutions } : {} })
      if (!open.current) return
      if (value.status === 'applied') {
        setPhase({ kind: 'applied', value })
        onApplied?.(value)
      } else {
        setPhase({ kind: 'plan', value })
        setProblem(repoProblem({ code: value.error ?? 'internal', details: value.errorDetails ?? {} }))
      }
    })
  }

  const discard = () =>
    run(async () => {
      if (!plan) return
      await unlessGone(client.call('specs.imports.discard', { params: { orgId, importId: plan.id } }))
      if (open.current) setPhase({ kind: 'discarded' })
    })

  const field = 'h-9 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
  const done = phase.kind === 'applied' || phase.kind === 'discarded'
  const changes = plan ? planChangesSomething(plan) : false
  return (
    <SettingsDialog
      name="spec-import"
      wide="xl"
      title={t('specs.repo.import.title')}
      description={<p>{t('specs.repo.import.description')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void (phase.kind === 'form' ? preview() : plan && problem?.previewAgain ? preview(plan) : apply())}
      actions={
        done || phase.kind === 'loading'
          ? <SecondaryButton onClick={onClose} data-import-close="">{t('specs.repo.close')}</SecondaryButton>
          : phase.kind === 'form'
            ? (
                <>
                  <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.repo.cancel')}</SecondaryButton>
                  <PrimaryButton type="submit" disabled={busy || !chosen || !isSynced(chosen)} data-import-preview="">{busy ? t('specs.repo.import.reading') : t('specs.repo.import.preview')}</PrimaryButton>
                </>
              )
            : (
                <>
                  <DangerButton onClick={() => void discard()} disabled={busy} data-import-discard="">{t('specs.repo.import.discard')}</DangerButton>
                  {problem?.previewAgain
                    ? <PrimaryButton type="submit" disabled={busy} data-import-again="">{busy ? t('specs.repo.import.reading') : t('specs.repo.import.previewAgain')}</PrimaryButton>
                    : changes && (
                      <PrimaryButton type="submit" disabled={busy} data-import-apply="">
                        {busy ? t('specs.repo.import.applying') : t('specs.repo.import.apply')}
                      </PrimaryButton>
                    )}
                </>
              )
      }
    >
      {phase.kind === 'loading' && <SkeletonRows rows={4} label={t('specs.repo.import.loading')} />}
      {phase.kind === 'form' && (
        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
          <label className="flex flex-col gap-1 text-label-sm">
            <span className="font-medium">{t('specs.repo.repository')}</span>
            <select
              value={repo}
              onChange={(event) => {
                setRepo(event.target.value)
                setProblem(null)
                setRef(repositories.find((r) => r.id === event.target.value)?.defaultBranch ?? 'main')
              }}
              className={field}
              data-import-repository=""
            >
              <RepositoryOptions repositories={repositories} />
            </select>
          </label>
          <label className="flex flex-col gap-1 text-label-sm">
            <span className="font-medium">{t('specs.repo.import.ref')}</span>
            <input spellCheck={false} value={ref} onChange={(event) => setRef(event.target.value)} maxLength={255} className={`${field} font-mono`} data-import-ref="" />
            <span className="text-foreground/70">{t('specs.repo.import.refHint')}</span>
          </label>
          {spec && chosen?.specsRoot && (
            <fieldset className="flex flex-col gap-1 text-label-sm">
              <legend className="font-medium">{t('specs.repo.import.which')}</legend>
              <label className="flex items-center gap-2">
                <input type="radio" name={`${id}-scope`} checked={scope === 'spec'} onChange={() => setScope('spec')} data-import-scope="spec" />
                {t('specs.repo.import.thisSpec', { folder: `${chosen.specsRoot}/${spec.slug}` })}
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name={`${id}-scope`} checked={scope === 'all'} onChange={() => setScope('all')} data-import-scope="all" />
                {t('specs.repo.import.everything')}
              </label>
            </fieldset>
          )}
          {(scope === 'all' || !chosen?.specsRoot) && (
            <label className="flex flex-col gap-1 text-label-sm">
              <span className="font-medium">{t('specs.repo.import.folders')}</span>
              <textarea
                spellCheck={false}
                value={folders}
                onChange={(event) => setFolders(event.target.value)}
                rows={2}
                placeholder={`${chosen?.specsRoot ?? '.nexgile/specs'}/refunds`}
                className="rounded-md border border-border bg-background px-2 py-1 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
                data-import-folders=""
              />
              <span className="text-foreground/70">{t('specs.repo.import.foldersHint')}</span>
            </label>
          )}
          <p className="text-label-sm text-foreground/70">{t('specs.repo.import.readOnly')}</p>
        </fieldset>
      )}
      {/* Before the plan, which is as long as the repository has files */}
      <div ref={refusal} className="empty:hidden flex flex-col gap-2">
        {unresolved && <ProblemWithPaths problem={{ key: 'specs.repo.errors.unresolvedConflicts', paths: missing }} name="unresolved" />}
        {problem && <ProblemWithPaths problem={problem} name="import" />}
      </div>
      {plan && <Plan plan={plan} files={files} choices={choices} onChoice={(path, choice) => setChoices((c) => ({ ...c, [path]: choice }))} busy={busy} changes={changes} />}
      {phase.kind === 'applied' && (
        <p role="status" className="text-label-sm" data-import-applied={importedCount(phase.value)}>{t('specs.repo.import.applied', { count: importedCount(phase.value) })}</p>
      )}
      {phase.kind === 'discarded' && <p role="status" className="text-label-sm" data-import-discarded="">{t('specs.repo.import.discarded')}</p>}
    </SettingsDialog>
  )
}

/** The preview: counts, every file with its result, and the conflicting files to resolve (unit tests render it). */
export function Plan({ plan, files, choices, onChoice, busy, changes }: { plan: SpecImport; files: SpecImportFile[]; choices: Record<string, ConflictChoice>; onChoice(path: string, choice: ConflictChoice): void; busy: boolean; changes: boolean }) {
  const { t } = useTranslation()
  const counts = planCounts(files)
  const conflicts = files.filter((f) => f.status === 'conflict')
  const applied = new Set(plan.applied)
  return (
    <div className="flex flex-col gap-3" data-import-plan={plan.id}>
      <p className="text-label-sm">
        {t('specs.repo.import.readAt', { repository: plan.repository, ref: plan.ref, sha: (plan.commitSha ?? '').slice(0, 7) })}
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-label-sm" aria-label={t('specs.repo.import.summary')}>
        {(Object.keys(counts) as Array<keyof typeof counts>).filter((s) => counts[s] > 0).map((s) => (
          <li key={s} data-import-count={s}>{t(IMPORT_STATUS_KEYS[s])}: {counts[s]}</li>
        ))}
      </ul>
      {!changes && <p className="text-label-sm text-foreground/70" data-import-nothing="">{t(files.length === 0 ? 'specs.repo.import.noFiles' : counts.refused > 0 ? 'specs.repo.import.onlyRefused' : 'specs.repo.import.nothing')}</p>}
      {/* What a person has to decide comes before the list, which holds every file that is the same too */}
      {conflicts.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-label-lg font-semibold">{t('specs.repo.conflict.title', { count: conflicts.length })}</h3>
          {conflicts.map((f) => <ConflictView key={f.path} file={f} choice={choices[f.path]} onChange={(choice) => onChoice(f.path, choice)} disabled={busy} />)}
        </div>
      )}
      {files.length > 0 && <table className="w-full border-collapse text-label-sm" data-import-files="">
        <caption className="sr-only">{t('specs.repo.import.files')}</caption>
        <thead>
          <tr className="text-left text-foreground/70">
            <th scope="col" className="px-2 py-1 font-medium">{t('specs.repo.import.file')}</th>
            <th scope="col" className="px-2 py-1 font-medium">{t('specs.repo.import.result')}</th>
          </tr>
        </thead>
        <tbody>
          {files.map((f) => (
            <tr key={f.path} className="border-t border-border" data-import-file={f.path} data-import-status={f.status}>
              <th scope="row" className="break-all px-2 py-1 text-left font-mono font-normal">{f.path}</th>
              <td className="px-2 py-1">
                {t(IMPORT_STATUS_KEYS[f.status])}
                {f.reason && <> ({t(refusalKey(f)!)})</>}
                {f.approvals.length > 0 && <> · {t('specs.repo.import.approves', { files: f.approvals.map((p) => SPEC_DOC_FILE_NAMES[p]).join(', ') })}</>}
                {f.approvalsHeld && <> · {t('specs.repo.import.approvalsHeld', { files: f.approvalsHeld.map((p) => SPEC_DOC_FILE_NAMES[p]).join(', ') })}</>}
                {!f.reason && (f.sources ?? 0) > 0 && <> · {t('specs.repo.import.sources', { count: f.sources })}</>}
                {!f.reason && (f.places ?? 0) > 0 && <> · {t('specs.repo.import.places', { count: f.places })}</>}
                {!f.reason && (f.confirmations ?? 0) > 0 && <> · {t('specs.repo.import.confirmations', { count: f.confirmations })}</>}
                {applied.has(f.path) && <> · {t('specs.repo.import.done')}</>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>}
    </div>
  )
}
