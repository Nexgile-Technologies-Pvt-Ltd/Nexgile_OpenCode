/**
 * CreateProjectDialog — New project, the Cowork way (PRJ-01).
 *
 * New project opens a chooser with two starts: Use an existing folder, Import from project
 * (the workspace's other projects, with a search field). Cowork's third, Start from scratch,
 * is not offered; a draft saved from it earlier still resumes. Each ends on one form: name,
 * folder (required for an existing folder), instructions and files, then Create. A set folder gets "Before you start" (can it be
 * read; does Git run when it is a repository) with Check again; Create waits for a
 * passing check. Closing the form after typing keeps it as a Draft (see project-draft.ts),
 * which the chooser and the Projects page offer to resume or delete.
 *
 * While Threads is on (THR-02) the form also has "Threads open pull requests on GitHub",
 * ticked to start with; while it is ticked "Before you start" checks that `gh` is installed
 * and signed in, says what to do when it is not, and never blocks Create.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtom, useAtomValue } from 'jotai'
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FilePlus,
  FileText,
  FolderInput,
  FolderOpen,
  Import,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { useThreadsEnabled } from '@/hooks/useThreadsSettings'
import { useFolderTrustWay } from '@/hooks/useFolderTrustWay'
import type { GitHubCliCheck } from '@nexgile/shared/threads/types'
import { useHostCapabilities } from '@/host'
import { cn } from '@/lib/utils'
import { toastWithUndo } from '@/lib/undo-toast'
import { useRegisterModal } from '@/context/ModalContext'
import { ServerDirectoryBrowser } from '@/components/ServerDirectoryBrowser'
import { useDirectoryPicker } from '@/hooks/useDirectoryPicker'
import { projectsAtom } from '@/atoms/projects'
import { projectDraftsAtom, readDraft, withDraft } from '@/atoms/project-drafts'
import type { LoadedProject, ProjectConfig, ProjectFolderCheck } from '@nexgile/shared/projects/types'
import { PROJECT_INSTRUCTIONS_MAX, PROJECT_NAME_MAX, instructionsOverBy } from '@nexgile/shared/projects/instructions'
import {
  addDraftFiles,
  buildCreateProjectInput,
  createBlocker,
  githubCheckFolder,
  githubCheckNeeded,
  githubProblemKey,
  githubReadyKey,
  emptyProjectDraft,
  fileBaseName,
  folderBaseName,
  importCandidates,
  isDraftWorthKeeping,
  wantsPullRequests,
  type NewProjectMode,
  type ProjectDraft,
} from './project-draft'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

interface CreateProjectDialogProps {
  open: boolean
  workspaceId: string | null
  /** Open straight on the saved draft (Projects page → Resume draft). */
  resumeDraft?: boolean
  onClose: () => void
  /** Called after the project was created. */
  onCreated: (project: ProjectConfig) => void
}

type Step = 'choose' | 'pick-source' | 'form'

/** Strip Electron's "Error invoking remote method 'x': Error:" prefix. */
function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

const FOLDER_CHECK_DEBOUNCE_MS = 350

// Each step's header and footer stay in place; only the body between them scrolls. The header
// leaves room on the right for the dialog's close button.
const HEADER_CLASS = 'shrink-0 border-b border-separator px-5 pt-5 pb-4 pr-12'
const BODY_CLASS = 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4'
const FOOTER_CLASS = 'shrink-0 border-t border-separator px-5 py-4'

export function CreateProjectDialog({ open, workspaceId, resumeDraft, onClose, onCreated }: CreateProjectDialogProps) {
  const { t, i18n } = useTranslation()
  const projects = useAtomValue(projectsAtom)
  const [drafts, setDrafts] = useAtom(projectDraftsAtom)
  const storedDraft = readDraft(drafts, workspaceId)

  const [step, setStep] = React.useState<Step>('choose')
  const [draft, setDraft] = React.useState<ProjectDraft>(() => emptyProjectDraft('scratch'))
  const [creating, setCreating] = React.useState(false)
  const [createError, setCreateError] = React.useState<string | null>(null)
  const [check, setCheck] = React.useState<ProjectFolderCheck | null>(null)
  const [checkedPath, setCheckedPath] = React.useState<string | null>(null)
  const [checking, setChecking] = React.useState(false)
  const checkSeq = React.useRef(0)
  // THR-02: the GitHub CLI check, while Threads is on and pull requests are ticked
  const threadsEnabled = useThreadsEnabled()
  const [ghCheck, setGhCheck] = React.useState<GitHubCliCheck | null>(null)
  const [ghChecking, setGhChecking] = React.useState(false)
  const ghSeq = React.useRef(0)

  const saveDraft = React.useCallback((next: ProjectDraft | null) => {
    if (!workspaceId) return
    setDrafts(prev => withDraft(prev, workspaceId, next && { ...next, savedAt: Date.now() }))
  }, [workspaceId, setDrafts])

  // Fresh state each time the dialog opens (or the saved draft when resuming).
  React.useEffect(() => {
    if (!open) return
    setCreating(false)
    setCreateError(null)
    setCheck(null)
    setCheckedPath(null)
    setGhCheck(null)
    if (resumeDraft && storedDraft) {
      setDraft(storedDraft)
      setStep('form')
    } else {
      setDraft(emptyProjectDraft('scratch'))
      setStep('choose')
    }
    // Only on open: the stored draft changes while the form is being typed in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, resumeDraft])

  // Closing keeps a typed-in form as the workspace's draft; an emptied form removes it.
  const handleClose = React.useCallback(() => {
    if (step === 'form' || step === 'pick-source') {
      if (isDraftWorthKeeping(draft)) {
        saveDraft(draft)
        toast(t('newProject.draftSaved'))
      } else if (storedDraft && step === 'form') {
        saveDraft(null)
      }
    }
    onClose()
  }, [step, draft, storedDraft, saveDraft, onClose, t])

  useRegisterModal(open, handleClose)

  const folder = draft.workingDirectory.trim()

  const runCheck = React.useCallback(async (path: string) => {
    if (!workspaceId || !path) return
    const seq = ++checkSeq.current
    setChecking(true)
    try {
      const result = await window.electronAPI.checkProjectFolder(workspaceId, path)
      if (seq !== checkSeq.current) return
      setCheck(result)
      setCheckedPath(path)
    } catch (err) {
      if (seq !== checkSeq.current) return
      setCheck({ path, readable: false, isGitRepository: false, problems: [{ code: 'not-readable', detail: cleanError(err) }], checkedAt: Date.now() })
      setCheckedPath(path)
    } finally {
      if (seq === checkSeq.current) setChecking(false)
    }
  }, [workspaceId])

  const runGhCheck = React.useCallback(async (path: string) => {
    if (!workspaceId) return
    const seq = ++ghSeq.current
    setGhChecking(true)
    try {
      const result = await window.electronAPI.threads.checkGitHubCli(workspaceId, path || undefined)
      if (seq === ghSeq.current) setGhCheck(result)
    } catch (err) {
      if (seq === ghSeq.current) setGhCheck({ ok: false, problem: 'gh-error', detail: cleanError(err), checkedAt: Date.now() })
    } finally {
      if (seq === ghSeq.current) setGhChecking(false)
    }
  }, [workspaceId])

  const inCloud = useHostCapabilities().kind === 'web'
  const checkGh = threadsEnabled && wantsPullRequests(draft) && githubCheckNeeded(inCloud, folder, check, checkedPath)
  const ghFolder = githubCheckFolder(folder, check, checkedPath)

  // Check gh while pull requests are ticked: when the form opens, and in the folder once it is set.
  React.useEffect(() => {
    if (!open || step !== 'form' || !checkGh) {
      ghSeq.current++
      setGhCheck(null)
      setGhChecking(false)
      return
    }
    const timer = setTimeout(() => { void runGhCheck(ghFolder) }, FOLDER_CHECK_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [open, step, checkGh, ghFolder, runGhCheck])

  // Check the folder whenever it changes (debounced while typing a path).
  React.useEffect(() => {
    if (!open || step !== 'form') return
    if (!folder) {
      checkSeq.current++
      setCheck(null)
      setCheckedPath(null)
      setChecking(false)
      return
    }
    const timer = setTimeout(() => { void runCheck(folder) }, FOLDER_CHECK_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [open, step, folder, runCheck])

  const update = (patch: Partial<ProjectDraft>) => setDraft(prev => ({ ...prev, ...patch }))

  const applyFolder = React.useCallback((picked: string) => {
    if (!picked.trim()) return
    setDraft(prev => ({
      ...prev,
      workingDirectory: picked,
      // Cowork names the project after its folder unless a name was typed.
      name: prev.name.trim() ? prev.name : folderBaseName(picked),
    }))
  }, [])
  // On a remote server (the web app's runner, WEB-02) the folder is one of the server's, picked in
  // the server's folder browser; on this computer, the system's folder dialog as before
  const serverFolderPicker = useDirectoryPicker(applyFolder)
  const pickFolder = React.useCallback(async () => {
    if (serverFolderPicker.isRemote) {
      serverFolderPicker.pickDirectory()
      return
    }
    try {
      const picked = await window.electronAPI.openFolderDialog?.()
      if (typeof picked === 'string') applyFolder(picked)
    } catch (err) {
      console.error('[CreateProjectDialog] Folder picker failed:', err)
    }
  }, [serverFolderPicker, applyFolder])

  const pickFiles = React.useCallback(async () => {
    try {
      const paths = await window.electronAPI.openFileDialog()
      if (Array.isArray(paths) && paths.length > 0) {
        setDraft(prev => ({ ...prev, files: addDraftFiles(prev.files, paths) }))
      }
    } catch (err) {
      console.error('[CreateProjectDialog] File picker failed:', err)
    }
  }, [])

  const chooseMode = (mode: NewProjectMode) => {
    setDraft(emptyProjectDraft(mode))
    if (mode === 'import') {
      setStep('pick-source')
      return
    }
    // The folder is picked with Choose folder…, never opened by itself: the person sees the form first.
    setStep('form')
  }

  const chooseSource = (source: LoadedProject) => {
    setDraft(prev => ({
      ...prev,
      mode: 'import',
      sourceProjectId: source.config.id,
      name: prev.name.trim() ? prev.name : t('newProject.importedName', { name: source.config.name }),
      details: prev.details.trim() ? prev.details : (source.config.details ?? ''),
    }))
    setStep('form')
  }

  const source = draft.sourceProjectId ? projects.find(p => p.config.id === draft.sourceProjectId) ?? null : null
  const blocker = createBlocker(draft, check, checkedPath)
  const instructionsOver = instructionsOverBy(draft.details)
  const canCreate = !blocker && !creating && !checking && !!workspaceId

  const sameOpening = useSameOpening(open)
  const handleCreate = async () => {
    if (!canCreate || !workspaceId) return
    const isThisOne = sameOpening()
    setCreating(true)
    setCreateError(null)
    try {
      const project = await window.electronAPI.createProject(workspaceId, buildCreateProjectInput(draft, { threads: threadsEnabled }))
      saveDraft(null)
      if (isThisOne()) onCreated(project)
    } catch (err) {
      console.error('[CreateProjectDialog] Failed to create project:', err)
      if (!isThisOne()) {
        toast.error(t('newProject.createFailed', { error: cleanError(err) }))
        return
      }
      setCreateError(cleanError(err))
      setCreating(false)
    }
  }

  const titleByMode: Record<NewProjectMode, string> = {
    scratch: t('newProject.fromScratch'),
    folder: t('newProject.existingFolder'),
    import: t('newProject.importFromProject'),
  }

  return (
    <>
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && handleClose()}>
      {/* A closed form is kept as the draft (`handleClose`) */}
      <DialogContent data-keeps-itself="" className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        {step === 'choose' && (
          <>
            <DialogHeader className={HEADER_CLASS}>
              <DialogTitle>{t('newProject.title')}</DialogTitle>
              <DialogDescription>{t('newProject.chooseDescription')}</DialogDescription>
            </DialogHeader>
            <div className={BODY_CLASS}>
            {storedDraft && (
              <div className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5" data-testid="new-project-draft">
                <FileText className="size-4 shrink-0 text-tertiary" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-label text-foreground">{storedDraft.name.trim() || t('newProject.untitled')}</div>
                  <div className="text-label-sm text-tertiary">{t('newProject.draft')}</div>
                </div>
                <Button size="md" variant="secondary" onClick={() => { setDraft(storedDraft); setStep('form') }}>
                  {t('newProject.resumeDraft')}
                </Button>
                <IconButton
                  size="sm"
                  aria-label={t('newProject.deleteDraft')}
                  tooltip
                  icon={<Trash2 className="size-3.5" />}
                  onClick={() => {
                    saveDraft(null)
                    toastWithUndo(t('newProject.draftDeleted'), () => setDrafts(prev => (!workspaceId || readDraft(prev, workspaceId) ? prev : withDraft(prev, workspaceId, storedDraft))), { id: 'project-draft' })
                  }}
                  className="text-destructive hover:bg-destructive-tint hover:text-destructive"
                />
              </div>
            )}
            <ul className="flex flex-col gap-2" aria-label={t('newProject.title')}>
              <ChoiceButton
                icon={<FolderInput className="size-4" />}
                title={t('newProject.existingFolder')}
                description={t('newProject.existingFolderHint')}
                onClick={() => chooseMode('folder')}
              />
              <ChoiceButton
                icon={<Import className="size-4" />}
                title={t('newProject.importFromProject')}
                description={t('newProject.importFromProjectHint')}
                onClick={() => chooseMode('import')}
              />
            </ul>
            </div>
            <DialogFooter className={FOOTER_CLASS}>
              <Button variant="ghost" onClick={handleClose}>{t('common.cancel')}</Button>
            </DialogFooter>
          </>
        )}

        {step === 'pick-source' && (
          <ImportSourcePicker
            projects={projects}
            onPick={chooseSource}
            onBack={() => setStep('choose')}
            onCancel={handleClose}
          />
        )}

        {step === 'form' && (
          <>
            <DialogHeader className={HEADER_CLASS}>
              <DialogTitle>{titleByMode[draft.mode]}</DialogTitle>
              <DialogDescription>{t('newProject.formDescription')}</DialogDescription>
            </DialogHeader>

            <div className={BODY_CLASS}>
            <SavingFields saving={creating} className="contents">
            <Field label={t('newProject.nameLabel')}>
              <Input
                autoFocus
                maxLength={PROJECT_NAME_MAX}
                value={draft.name}
                onChange={(e) => update({ name: e.target.value })}
                placeholder={t('projectsList.createDialogNamePlaceholder')}
                enterKeyHint="done"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && canCreate) {
                    e.preventDefault()
                    void handleCreate()
                  }
                }}
              />
            </Field>

            <Field label={t('projectInfo.goal')} hint={t('projectInfo.goalHint')}>
              <Input
                value={draft.goal ?? ''}
                onChange={(e) => update({ goal: e.target.value })}
                placeholder={t('projectInfo.goalPlaceholder')}
              />
            </Field>

            {draft.mode === 'import' && (
              <ImportSummary
                workspaceId={workspaceId}
                source={source}
                onChange={() => setStep('pick-source')}
              />
            )}

            <Field
              label={draft.mode === 'folder' ? t('newProject.folderLabel') : t('newProject.folderOptionalLabel')}
              hint={t('newProject.folderHint')}
            >
              <div className="flex gap-2">
                <Input
                  spellCheck={false}
                  value={draft.workingDirectory}
                  onChange={(e) => update({ workingDirectory: e.target.value })}
                  placeholder={t('projectInfo.workingDirectoryPlaceholder')}
                  className="flex-1 font-mono"
                  aria-label={t('newProject.folderLabel')}
                />
                <Button size="lg" variant="secondary" onClick={() => void pickFolder()}>
                  <FolderOpen className="size-3.5" />
                  {t('newProject.chooseFolder')}
                </Button>
              </div>
            </Field>

            {threadsEnabled && (
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div id="new-project-prs-label" className="text-label font-medium text-foreground">{t(inCloud ? 'newProject.threadsOpenPrsCloud' : 'newProject.threadsOpenPrs')}</div>
                  <div className="mt-0.5 text-label-sm text-tertiary">{t(inCloud ? 'newProject.threadsOpenPrsCloudHint' : 'newProject.threadsOpenPrsHint')}</div>
                </div>
                <Switch
                  aria-labelledby="new-project-prs-label"
                  data-testid="new-project-prs"
                  checked={wantsPullRequests(draft)}
                  onCheckedChange={(checked) => update({ threadsOpenPullRequests: checked ? undefined : false })}
                />
              </div>
            )}

            {(folder || checkGh) && (
              <BeforeYouStart
                folder={folder}
                check={checkedPath === folder ? check : null}
                checking={checking}
                gh={checkGh ? { check: ghCheck, checking: ghChecking } : null}
                inCloud={inCloud}
                onCheckAgain={() => {
                  if (folder) void runCheck(folder)
                  if (checkGh) void runGhCheck(ghFolder)
                }}
              />
            )}

            <Field label={t('newProject.instructionsLabel')} hint={t('newProject.instructionsHint')}>
              <Textarea
                value={draft.details}
                onChange={(e) => update({ details: e.target.value })}
                rows={5}
                className="max-h-[30vh] overflow-y-auto"
                placeholder={t('projectInstructions.placeholder')}
                aria-invalid={instructionsOver > 0}
                aria-describedby={instructionsOver > 0 ? 'new-project-instructions-problem' : undefined}
              />
              {instructionsOver > 0 && (
                <div id="new-project-instructions-problem" role="alert" className="mt-1 text-label-sm text-destructive">
                  {t('projectInstructions.tooLong', {
                    max: PROJECT_INSTRUCTIONS_MAX.toLocaleString(i18n.resolvedLanguage),
                    over: instructionsOver.toLocaleString(i18n.resolvedLanguage),
                  })}
                </div>
              )}
            </Field>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-label font-medium text-foreground">{t('newProject.filesLabel')}</span>
                <Button size="sm" variant="ghost" onClick={() => void pickFiles()}>
                  <FilePlus className="size-3.5" />
                  {t('newProject.addFiles')}
                </Button>
              </div>
              {draft.files.length === 0 ? (
                <div className="text-label-sm text-tertiary">{t('newProject.noFiles')}</div>
              ) : (
                <ul className="divide-y divide-separator rounded-lg border border-border" aria-label={t('newProject.filesLabel')}>
                  {draft.files.map(path => (
                    <li key={path} className="flex min-h-9 items-center gap-2 px-3 py-1.5">
                      <FileText className="size-3.5 shrink-0 text-tertiary" aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-label text-foreground" title={path}>{fileBaseName(path)}</span>
                      <IconButton
                        size="sm"
                        aria-label={t('newProject.removeFile', { name: fileBaseName(path) })}
                        icon={<X className="size-3.5" />}
                        onClick={() => update({ files: draft.files.filter(f => f !== path) })}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
            </SavingFields>
            </div>

            {/* Outside the scrolling body, so it shows next to Create wherever the form is scrolled to */}
            {createError && (
              <div role="alert" className="mx-5 mb-4 shrink-0 rounded-lg bg-destructive-tint px-3 py-2 text-label text-destructive">
                {t('newProject.createFailed', { error: createError })}
              </div>
            )}

            <DialogFooter className={cn(FOOTER_CLASS, 'sm:justify-between')}>
              <Button variant="ghost" onClick={() => setStep(draft.mode === 'import' ? 'pick-source' : 'choose')}>
                <ArrowLeft className="size-3.5" />
                {t('newProject.back')}
              </Button>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={handleClose}>{t('common.cancel')}</Button>
                <Button
                  variant="primary"
                  disabled={!canCreate}
                  title={blocker ? t(`newProject.blocker.${blocker}`) : undefined}
                  onClick={() => void handleCreate()}
                >
                  {creating ? t('newProject.creating') : t('projectsList.createButton')}
                </Button>
              </div>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
    <ServerDirectoryBrowser
      open={serverFolderPicker.showServerBrowser}
      mode={serverFolderPicker.serverBrowserMode}
      onSelect={serverFolderPicker.confirmServerBrowser}
      onCancel={serverFolderPicker.cancelServerBrowser}
      initialPath={draft.workingDirectory || undefined}
    />
    </>
  )
}

function ChoiceButton({ icon, title, description, onClick }: { icon: React.ReactNode; title: string; description: string; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex w-full items-start gap-3 rounded-lg border border-border px-3.5 py-3 text-left transition-colors duration-micro hover:bg-fill-hover focus-visible:bg-fill-hover"
      >
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-fill-hover text-secondary">{icon}</span>
        <span className="flex min-w-0 flex-col">
          <span className="text-label font-medium text-foreground">{title}</span>
          <span className="text-label-sm text-tertiary">{description}</span>
        </span>
      </button>
    </li>
  )
}

function ImportSourcePicker({
  projects,
  onPick,
  onBack,
  onCancel,
}: {
  projects: LoadedProject[]
  onPick: (project: LoadedProject) => void
  onBack: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = React.useState('')
  const list = importCandidates(projects, query)
  return (
    <>
      <DialogHeader className={HEADER_CLASS}>
        <DialogTitle>{t('newProject.importFromProject')}</DialogTitle>
        <DialogDescription>{t('newProject.importDescription')}</DialogDescription>
      </DialogHeader>
      <div className={BODY_CLASS}>
      <div className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[color:var(--border-control)] bg-background px-2.5 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-1 has-[input:focus-visible]:outline-focus">
        <Search className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('projectsPage.searchPlaceholder')}
          aria-label={t('projectsPage.searchPlaceholder')}
          className="min-w-0 flex-1 bg-transparent text-label outline-none placeholder:text-tertiary"
        />
      </div>
      {list.length === 0 ? (
        <p className="py-6 text-center text-label text-tertiary">
          {projects.length === 0 || !query.trim() ? t('newProject.noProjectsToImport') : t('projectsPage.noMatches')}
        </p>
      ) : (
        <ul className="max-h-72 shrink-0 divide-y divide-separator overflow-y-auto rounded-lg border border-border" aria-label={t('newProject.importFromProject')}>
          {list.map(project => (
            <li key={project.config.id}>
              <button
                type="button"
                onClick={() => onPick(project)}
                className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left hover:bg-fill-hover"
              >
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: project.config.color ?? 'var(--text-tertiary)' }} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-label text-foreground">{project.config.name}</span>
                  {project.config.description && (
                    <span className="block truncate text-label-sm text-tertiary">{project.config.description}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      </div>
      <DialogFooter className={cn(FOOTER_CLASS, 'sm:justify-between')}>
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="size-3.5" />
          {t('newProject.back')}
        </Button>
        <Button variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
      </DialogFooter>
    </>
  )
}

/** What "Import from project" will copy, so nothing about it is a surprise. */
function ImportSummary({ workspaceId, source, onChange }: { workspaceId: string | null; source: LoadedProject | null; onChange: () => void }) {
  const { t } = useTranslation()
  const [fileCount, setFileCount] = React.useState<number | null>(null)
  React.useEffect(() => {
    setFileCount(null)
    if (!workspaceId || !source) return
    let cancelled = false
    // Every file of its Library, the files inside its folders included (PRJ-05)
    window.electronAPI.listProjectLibrary(workspaceId, source.config.slug)
      .then(list => { if (!cancelled) setFileCount(Array.isArray(list) ? list.reduce((sum, entry) => sum + (entry.fileCount ?? 1), 0) : 0) })
      .catch(() => { if (!cancelled) setFileCount(0) })
    return () => { cancelled = true }
  }, [workspaceId, source])

  if (!source) {
    return (
      <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5 text-label text-destructive">
        {t('newProject.importSourceMissing')}
        <Button size="sm" variant="secondary" onClick={onChange}>{t('newProject.changeSource')}</Button>
      </div>
    )
  }
  const linkCount = source.config.contextUrls?.length ?? 0
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border px-3 py-2.5" data-testid="import-summary">
      <Import className="mt-0.5 size-4 shrink-0 text-tertiary" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="truncate text-label text-foreground">{t('newProject.importingFrom', { name: source.config.name })}</div>
        <div className="text-label-sm text-tertiary">
          {fileCount === null
            ? t('newProject.importCounting')
            : t('newProject.importCopies', { files: fileCount, links: linkCount })}
        </div>
      </div>
      <Button size="sm" variant="ghost" onClick={onChange}>{t('newProject.changeSource')}</Button>
    </div>
  )
}

/**
 * "Before you start": the folder check and, while pull requests are ticked (THR-02), the GitHub CLI
 * check; what to do about each problem, and Check again (which runs both).
 */
function BeforeYouStart({
  folder,
  check,
  checking,
  gh,
  inCloud,
  onCheckAgain,
}: {
  folder: string
  check: ProjectFolderCheck | null
  checking: boolean
  gh: { check: GitHubCliCheck | null; checking: boolean } | null
  inCloud: boolean
  onCheckAgain: () => void
}) {
  const { t } = useTranslation()
  const { refusal } = useFolderTrustWay(check?.readable ? folder : null)
  const busy = (!!folder && (checking || !check)) || (!!gh && (gh.checking || !gh.check))
  return (
    <section className="rounded-lg border border-border px-3 py-2.5" aria-label={t('newProject.beforeYouStart')} data-testid="before-you-start">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-label font-medium text-foreground">{t('newProject.beforeYouStart')}</span>
        <Button size="sm" variant="ghost" onClick={onCheckAgain} disabled={busy}>
          <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} />
          {t('newProject.checkAgain')}
        </Button>
      </div>
      {folder && (checking || !check ? (
        <div className="flex items-center gap-2 text-label-sm text-tertiary">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          {t('newProject.checking')}
        </div>
      ) : (
        <FolderChecks check={check} refusal={refusal} />
      ))}
      {gh && (
        <div className={cn(folder && 'mt-1')} data-testid="before-you-start-gh">
          {gh.checking || !gh.check ? (
            <div className="flex items-center gap-2 text-label-sm text-tertiary">
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
              {t(inCloud ? 'newProject.checkingRequests' : 'newProject.checkingGh')}
            </div>
          ) : gh.check.ok ? (
            <div className="flex items-center gap-2 text-label-sm text-secondary" data-gh-state="ok">
              <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden />
              {t(githubReadyKey(gh.check, inCloud))}
            </div>
          ) : (
            <div className="flex items-start gap-2 text-label-sm text-info" data-gh-state={gh.check.problem}>
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0">
                {t(githubProblemKey(gh.check, inCloud))}
                {gh.check.detail && <span className="block break-words font-mono text-tertiary">{gh.check.detail}</span>}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

/** What the folder check found. `refusal`: why nobody can trust the folder, so that no thread will ever start in it. */
export function FolderChecks({ check, refusal }: { check: ProjectFolderCheck; refusal: string | null }) {
  const { t } = useTranslation()
  return (
    <ul className="space-y-1">
      {check.readable && (
        <li className="flex items-center gap-2 text-label-sm text-secondary">
          <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden />
          {check.isGitRepository ? t('newProject.checkReadableGit') : t('newProject.checkReadable')}
        </li>
      )}
      {check.problems.map(problem => (
        <li key={problem.code} className={cn('flex items-start gap-2 text-label-sm', check.readable ? 'text-info' : 'text-destructive')}>
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0">
            {t(`newProject.problem.${problem.code}`)}
            {problem.detail && <span className="block break-words font-mono text-tertiary">{problem.detail}</span>}
          </span>
        </li>
      ))}
      {check.readable && refusal && (
        <li className="flex items-start gap-2 text-label-sm text-info">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0">{t('newProject.problem.never-trusted', { reason: refusal })}</span>
        </li>
      )}
      {check.readable && check.isGitRepository && check.problems.length === 0 && (
        <li className="flex items-center gap-2 text-label-sm text-secondary">
          <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden />
          {t('newProject.checkGitRuns')}
        </li>
      )}
    </ul>
  )
}

function Field({ label, hint, children }: { label: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="block">
      <div className="mb-1.5 text-label font-medium text-foreground">{label}</div>
      {children}
      {hint && <div className="mt-1 text-label-sm text-tertiary">{hint}</div>}
    </label>
  )
}
