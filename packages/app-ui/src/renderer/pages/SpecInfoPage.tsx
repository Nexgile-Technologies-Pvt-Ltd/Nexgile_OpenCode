/**
 * SpecInfoPage — one spec's documents (E5).
 *
 * Tabs for Requirements (or Bugfix) / Design / Tasks, each rendered as markdown, with the
 * tasks' progress. A floating "Review" button (KR-73) starts a new Spec agent session that
 * reviews and refines the document shown. Updates live when the spec's files change.
 * Above the tabs, the spec's workflow (E5-2): each document's approval gate, with Approve on
 * the document waiting for it; approving sends the next step to the spec's chat.
 */

import * as React from 'react'
import { SPEC_DOC_REQUEST_EVENT, takeSpecDocRequest } from '@/components/specs/spec-doc-request'
import { useTranslation } from 'react-i18next'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { MessageSquareText } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Info_Page, Info_Section, Info_Markdown, Info_HeaderMenu } from '@/components/info'
import { SpecMenu } from '@/components/specs/SpecMenu'
import { SpecTypeIcon } from '@/components/specs/NewSpecDialog'
import { EarsCheck } from '@/components/specs/EarsCheck'
import { isStarterLeft } from '@nexgile/shared/specs/starter-left'
import { BugfixCheck } from '@/components/specs/BugfixCheck'
import { SpecWorkflowBar } from '@/components/specs/SpecWorkflowBar'
import { RequirementsAnalysis } from '@/components/specs/RequirementsAnalysis'
import { SpecTasksPanel } from '@/components/specs/SpecTasksPanel'
import { SpecPropertyTestsPanel } from '@/components/specs/SpecPropertyTestsPanel'
import { buildAnalyzeRequirementsPrompt, type RequirementsAnalysis as RequirementsAnalysisResult } from '@nexgile/shared/specs/analyze'
import { useAtomValue } from 'jotai'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { useAppShellContext } from '@/context/AppShellContext'
import { BUGFIX_AGENT_ID, DEFAULT_AGENT_ID } from '@nexgile/shared/agents'
import { useSpecActions } from '@/components/specs/useSpecActions'
import { useStartSpecSession } from '@/hooks/useStartSpecSession'
import { useWaitingFor } from '@/hooks/useWaitingFor'
import { navigate, navigateFromHere, routes } from '@/lib/navigate'
import { SPEC_DOC_FILE_NAMES, type SpecDetail, type SpecDocKind, type SpecSyncFilesResult } from '@nexgile/shared/specs/types'
import { useRoleAllows } from '@/host'

interface SpecInfoPageProps {
  specName: string
  workspaceId: string
  /** Working directory of the active session: the spec is read from its project root */
  workingDirectory?: string
}

/** Translation key of a document's tab / name. */
export function specDocLabelKey(kind: SpecDocKind): string {
  return `specs.doc.${kind}`
}

export default function SpecInfoPage({ specName, workspaceId, workingDirectory }: SpecInfoPageProps) {
  const { t } = useTranslation()
  const [spec, setSpec] = useState<SpecDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // `/spec view <name> <file>` opens the page on that document
  const [activeKind, setActiveKind] = useState<SpecDocKind | null>(() => takeSpecDocRequest(specName))
  useEffect(() => {
    const requested = takeSpecDocRequest(specName)
    if (requested) setActiveKind(requested)
    const onRequest = () => {
      const kind = takeSpecDocRequest(specName)
      if (kind) setActiveKind(kind)
    }
    window.addEventListener(SPEC_DOC_REQUEST_EVENT, onRequest)
    return () => window.removeEventListener(SPEC_DOC_REQUEST_EVENT, onRequest)
  }, [specName])
  const [reviewing, setReviewing] = useState(false)
  const mayAsk = useRoleAllows('sessions:sendMessage')
  // Every workspace is local (issue #7), so the files can always be opened here
  const canRevealLocally = true
  const actions = useSpecActions(workspaceId, workingDirectory)
  const startSpecSession = useStartSpecSession()
  const shell = useAppShellContext()
  const { onSendMessage } = shell
  const waitingFor = useWaitingFor(shell)
  const sessionMetaMap = useAtomValue(sessionMetaMapAtom)
  const [gateBusy, setGateBusy] = useState(false)
  // Sync Files (E5-6): the running check's session, and the last result for this spec
  const [syncSessionId, setSyncSessionId] = useState<string | null>(null)
  const [syncResult, setSyncResult] = useState<SpecSyncFilesResult | null>(null)
  // Checks whose result already arrived (a fast check can answer before its RPC returns)
  const finishedSyncs = React.useRef(new Set<string>())

  useEffect(() => {
    let isMounted = true
    setLoading(true)
    setError(null)

    const load = async (initial: boolean) => {
      try {
        const loaded = await window.electronAPI.getSpec(workspaceId, specName, workingDirectory)
        if (!isMounted) return
        setSpec(loaded)
        if (initial && !loaded) setError(t('specs.notFound'))
        if (loaded) setError(null)
      } catch (err) {
        if (!isMounted) return
        if (initial) setError(err instanceof Error ? err.message : t('specs.loadFailed'))
      } finally {
        if (isMounted && initial) setLoading(false)
      }
    }

    void load(true)
    const unsubscribe = window.electronAPI.onSpecsChanged((changedWorkspaceId) => {
      if (changedWorkspaceId === workspaceId) void load(false)
    })
    return () => {
      isMounted = false
      unsubscribe?.()
    }
  }, [workspaceId, specName, workingDirectory, t])

  // Default tab: the first document of the spec's type
  const shownKind: SpecDocKind | null = useMemo(() => {
    if (!spec) return null
    if (activeKind && spec.docs.some(d => d.kind === activeKind)) return activeKind
    return spec.docs[0]?.kind ?? null
  }, [spec, activeKind])

  const shownDoc = spec?.docs.find(d => d.kind === shownKind)
  const shownContent = shownKind ? spec?.contents[shownKind] : undefined

  const handleReview = useCallback(async () => {
    if (!spec || !shownDoc) return
    setReviewing(true)
    try {
      await startSpecSession({
        prompt: t('specs.prompt.review', {
          document: t(specDocLabelKey(shownDoc.kind)),
          file: shownDoc.fileName,
          mention: `[spec:${spec.name}]`,
        }),
        workingDirectory,
        ...(spec.type === 'bugfix' ? { agentId: BUGFIX_AGENT_ID } : {}),
      })
    } catch (err) {
      toast.error(t('specs.reviewFailed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      setReviewing(false)
    }
  }, [spec, shownDoc, startSpecSession, workingDirectory, t])

  // Send a prompt to the chat that writes the spec (workflow.json names it), or start one
  const sendToSpecChat = useCallback(async (prompt: string, sessionId?: string) => {
    if (!spec) return
    if (sessionId && sessionMetaMap.has(sessionId)) {
      navigate(routes.view.allSessions(sessionId))
      onSendMessage(sessionId, prompt)
      return
    }
    await startSpecSession({
      prompt,
      workingDirectory,
      ...(spec.type === 'bugfix' ? { agentId: BUGFIX_AGENT_ID } : {}),
    })
  }, [spec, sessionMetaMap, onSendMessage, startSpecSession, workingDirectory])

  // Run one task or every unfinished task of tasks.md on the Tasks Conductor (E5-7); the server
  // mirrors the run's progress into tasks.md, which reloads this page
  const handleRunTasks = useCallback(async (taskId?: string) => {
    if (!spec) return
    setGateBusy(true)
    try {
      const started = await window.electronAPI.runSpecTasks(workspaceId, spec.name, { ...(taskId ? { taskId } : {}), workingDirectory })
      toast.success(started.waves.length > 1
        ? t('specs.tasks.started', { count: started.taskIds.length, waves: started.waves.length })
        : t('specs.tasks.startedOneWave', { count: started.taskIds.length }))
    } catch (err) {
      toast.error(t('specs.tasks.runFailed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      setGateBusy(false)
    }
  }, [spec, workspaceId, workingDirectory, t])

  // Sync Files: a read-only agent checks the code; implemented tasks are ticked when it answers
  useEffect(() => {
    return window.electronAPI.onSpecsSynced((changedWorkspaceId, result) => {
      if (changedWorkspaceId !== workspaceId || result.specName !== specName) return
      finishedSyncs.current.add(result.sessionId)
      setSyncSessionId(current => (current === result.sessionId ? null : current))
      setSyncResult(result)
      if (result.error) toast.error(t('specs.sync.failedShort'), { description: result.error })
      else toast.success(result.marked.length > 0 ? t('specs.sync.marked', { tasks: result.marked.join(', ') }) : t('specs.sync.nothingMarked'))
    })
  }, [workspaceId, specName, t])

  // A Pre Task Execution hook stopped a task before it started (E7-4), or a running task failed
  // (stalled, errored…): say which and why
  useEffect(() => {
    return window.electronAPI.onSpecTaskStopped((changedWorkspaceId, event) => {
      if (changedWorkspaceId !== workspaceId || event.specName !== specName) return
      const task = event.taskTitle ? `${event.taskId} ${event.taskTitle}` : event.taskId
      toast.error(t(event.kind === 'failed' ? 'specs.tasks.failed' : 'specs.tasks.stoppedByHook', { task }), { description: event.reason })
    })
  }, [workspaceId, specName, t])

  const handleSyncFiles = useCallback(async () => {
    if (!spec) return
    setSyncResult(null)
    try {
      const started = await window.electronAPI.syncSpecFiles(workspaceId, spec.name, workingDirectory)
      if (!started.sessionId) {
        toast.info(t('specs.tasks.allDone'))
        return
      }
      if (!finishedSyncs.current.has(started.sessionId)) setSyncSessionId(started.sessionId)
    } catch (err) {
      toast.error(t('specs.sync.failedShort'), { description: err instanceof Error ? err.message : undefined })
    }
  }, [spec, workspaceId, workingDirectory, t])

  // Property-based tests (E5-9): properties.md is written from the acceptance criteria, then an
  // agent writes and runs one property-based test per property and records the results there
  const handleGeneratePropertyTests = useCallback(async () => {
    if (!spec) return
    setGateBusy(true)
    try {
      const prepared = await window.electronAPI.prepareSpecPropertyTests(workspaceId, spec.name, workingDirectory)
      await startSpecSession({ prompt: `${prepared.prompt}\n\n[spec:${spec.name}]`, workingDirectory, agentId: DEFAULT_AGENT_ID })
      toast.success(t('specs.properties.started', { file: prepared.propertiesFile, library: prepared.library }))
    } catch (err) {
      toast.error(t('specs.properties.failed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      setGateBusy(false)
    }
  }, [spec, workspaceId, workingDirectory, startSpecSession, t])

  const handleStopTasks = useCallback(async () => {
    if (!spec) return
    setGateBusy(true)
    try {
      await window.electronAPI.stopSpecTasks(workspaceId, spec.name, workingDirectory)
    } catch (err) {
      toast.error(t('specs.tasks.stopFailed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      setGateBusy(false)
    }
  }, [spec, workspaceId, workingDirectory, t])

  // Analyze Requirements (E5-4): the agent reviews the report against the code
  const handleAnalyzeWithAgent = useCallback(async (analysis: RequirementsAnalysisResult) => {
    if (!spec) return
    setGateBusy(true)
    try {
      const prompt = buildAnalyzeRequirementsPrompt({
        specName: spec.name,
        requirementsPath: `.nexgile/specs/${spec.name}/${SPEC_DOC_FILE_NAMES.requirements}`,
        analysis,
      })
      await sendToSpecChat(`${prompt}\n\n[spec:${spec.name}]`, spec.workflow?.sessionId)
    } catch (err) {
      toast.error(t('specs.analyze.failed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      setGateBusy(false)
    }
  }, [spec, sendToSpecChat, t])

  // Approve the current document: unlocks the next one, and the spec's chat (or a new one) is
  // told to write it
  const handleApprove = useCallback(async (phase: SpecDocKind) => {
    if (!spec) return
    setGateBusy(true)
    try {
      const result = await window.electronAPI.approveSpecPhase(workspaceId, spec.name, phase, workingDirectory)
      if (result.spec) setSpec(result.spec)
      toast.success(t('specs.workflow.approvedToast', { file: SPEC_DOC_FILE_NAMES[phase] }))
      await sendToSpecChat(result.message, result.sessionId)
    } catch (err) {
      toast.error(t('specs.workflow.approveFailed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      setGateBusy(false)
    }
  }, [spec, workspaceId, workingDirectory, sendToSpecChat, t])

  const handleReopen = useCallback(async (phase: SpecDocKind) => {
    if (!spec) return
    setGateBusy(true)
    try {
      const updated = await window.electronAPI.reopenSpecPhase(workspaceId, spec.name, phase, workingDirectory)
      if (updated) setSpec(updated)
    } catch (err) {
      toast.error(t('specs.workflow.reopenFailed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      setGateBusy(false)
    }
  }, [spec, workspaceId, workingDirectory, t])

  const handleDelete = useCallback(async () => {
    const goFromHere = navigateFromHere()
    if (await actions.deleteSpec(specName)) goFromHere(routes.view.specs())
  }, [actions, specName])

  const progress = spec?.taskProgress

  return (
    <div className="relative h-full">
      <Info_Page
        loading={loading}
        error={error ?? undefined}
        empty={!spec && !loading && !error ? t('specs.notFound') : undefined}
      >
        <Info_Page.Header
          actions={
            <Info_HeaderMenu>
              <SpecMenu
                onOpenInEditor={() => void actions.openInEditor(specName, shownKind ?? undefined)}
                onShowInFolder={() => void actions.showInFolder(specName)}
                canReveal={canRevealLocally}
                onDelete={() => void handleDelete()}
              />
            </Info_HeaderMenu>
          }
        />

        {spec && (
          <Info_Page.Content fullWidth className="pb-16">
            <Info_Page.Hero
              avatar={
                <div className="flex size-full items-center justify-center bg-fill-hover text-secondary">
                  <SpecTypeIcon type={spec.type} />
                </div>
              }
              title={spec.name}
              meta={<span>{spec.type === 'bugfix' ? t('specs.type.bugfix') : t('specs.type.feature')}</span>}
              tagline={spec.description}
            />

            {spec.workflow && (
              <SpecWorkflowBar
                workflow={spec.workflow}
                docExists={kind => spec.docs.some(d => d.kind === kind && d.exists)}
                docUnfinished={kind => isStarterLeft(kind, spec.contents[kind] ?? '', { type: spec.type, designLevel: spec.workflow?.designLevel })}
                busy={gateBusy}
                onApprove={phase => void handleApprove(phase)}
                onReopen={phase => void handleReopen(phase)}
                onSelect={setActiveKind}
              />
            )}

            <Tabs value={shownKind ?? undefined} onValueChange={(value) => setActiveKind(value as SpecDocKind)}>
              <TabsList aria-label={t('specs.documents')}>
                {spec.docs.map(doc => (
                  <TabsTrigger key={doc.kind} value={doc.kind} aria-controls="spec-document" data-doc-exists={doc.exists ? 'true' : 'false'}>
                    {t(specDocLabelKey(doc.kind))}
                    {doc.kind === 'tasks' && progress && progress.total > 0 && (
                      <span className="tabular-nums text-tertiary">{progress.done}/{progress.total}</span>
                    )}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>

            {shownDoc?.kind === 'tasks' && shownContent !== undefined && (
              <SpecTasksPanel
                markdown={shownContent}
                busy={gateBusy}
                onRun={taskId => void handleRunTasks(taskId)}
                onStop={() => void handleStopTasks()}
                onSync={() => void handleSyncFiles()}
                syncing={syncSessionId !== null}
                syncWaiting={syncSessionId !== null && waitingFor(syncSessionId) !== null}
                onOpenSyncChat={syncSessionId !== null ? () => navigate(routes.view.allSessions(syncSessionId)) : undefined}
                syncResult={syncResult}
              />
            )}

            {shownDoc && (
              <Info_Section
                title={shownDoc.fileName}
                description={shownDoc.kind === 'tasks' && progress && progress.total > 0
                  ? t('specs.tasks.progressLong', { done: progress.done, count: progress.total })
                  : undefined}
              >
                <div data-spec-doc={shownDoc.kind} id="spec-document" role="tabpanel" aria-label={t(specDocLabelKey(shownDoc.kind))}>
                  <Info_Markdown mode="full" fullscreen>
                    {shownContent ?? t('specs.docMissing', { file: shownDoc.fileName })}
                  </Info_Markdown>
                </div>
              </Info_Section>
            )}

            {shownDoc?.kind === 'requirements' && shownContent !== undefined && (
              <>
                <RequirementsAnalysis
                  key={spec.name}
                  markdown={shownContent}
                  busy={gateBusy}
                  onAnalyzeWithAgent={analysis => void handleAnalyzeWithAgent(analysis)}
                />
                <EarsCheck markdown={shownContent} />
              </>
            )}
            {shownDoc?.kind === 'bugfix' && shownContent !== undefined && (
              <BugfixCheck markdown={shownContent} />
            )}
            {(shownDoc?.kind === 'requirements' || shownDoc?.kind === 'bugfix') && shownContent !== undefined && (
              <SpecPropertyTestsPanel
                properties={spec.propertyTests}
                busy={gateBusy}
                onGenerate={() => void handleGeneratePropertyTests()}
              />
            )}
          </Info_Page.Content>
        )}
      </Info_Page>

      {spec && shownDoc && mayAsk && (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-end px-6">
          <Button
            type="button"
            variant="primary"
            aria-label={t('specs.review')}
            title={t('specs.reviewTooltip', { document: t(specDocLabelKey(shownDoc.kind)) })}
            disabled={reviewing}
            onClick={() => void handleReview()}
            className="pointer-events-auto shadow-elev-2"
          >
            <MessageSquareText className="size-4" aria-hidden />
            {t('specs.review')}
          </Button>
        </div>
      )}
    </div>
  )
}
