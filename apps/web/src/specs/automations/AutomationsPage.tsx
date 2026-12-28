/**
 * A project's automations, `/o/:orgSlug/specs/:projectKey/automations` (SAG-04 step 8): each automation's name, its
 * trigger in words (a schedule as the desktop says it), its action, who it runs as, its last run and its state, and
 * New automation for the project's Editors, Admins and Owners. While the organisation's automations are paused, the
 * banner says since when and by whom. Every member of the project reads the list; the server decides every change.
 *
 * AUTO-2.2: below the list, the **Recommended** automations (`RecommendedSection`) with **Add**; an automation added
 * from one whose version rose says **Update available** in the list.
 */
import { serverNow } from '../../server-clock'
import { SpecsIcon } from '../components/SpecsIcon'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type Automation, type AutomationsPause, type SpecProjectDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatRelative } from '../../format'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { Plus, Zap } from 'lucide-react'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { hostedRepositories } from '../database/model'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { automationPath, automationRunPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { actionWords, addRecommendedProblem, AUTOMATIONS_REFRESH_MS, entryNeedsKnowledgeFile, loadKnowledgeFileOptions, rightsOf, timeIsPast, triggersOf, triggersText, type KnowledgeFileOption } from './model'
import { LINK_BUTTON, PauseBanner, RunReason, RunStatusBadge, StateBadge } from './parts'
import { RecommendedSection, UpdateBadge, type AddProblem, type RecommendedListState, type RecommendedSectionProps } from './RecommendedParts'

export interface AutomationsListViewProps {
  orgSlug: string
  projectKey: string
  items: readonly Automation[]
  orgPause: AutomationsPause
  canManage: boolean
  /** Repository names by id, for push triggers. */
  repositories?: ReadonlyMap<string, string>
  now: number
}

function Row({ a, orgSlug, projectKey, repositories, now, locale }: { a: Automation; orgSlug: string; projectKey: string; repositories?: ReadonlyMap<string, string>; now: number; locale: string }) {
  const { t } = useTranslation()
  // AUTO-3: every trigger, as alternatives
  const trigger = triggersText(triggersOf(a), locale, (k, v) => t(k, v), (id) => repositories?.get(id) ?? null)
  const action = actionWords(a.action, (k) => t(k))
  const runAs = a.runAs ? (a.runAs.name ?? t('specs.automations.person.deleted')) : t('specs.automations.runAs.nobody')
  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-4 py-3 sm:px-5 sm:py-4" data-automation={a.id}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <ShellLink href={automationPath(orgSlug, projectKey, a.id)} className="min-w-0 break-words text-label font-semibold underline-offset-4 hover:text-accent hover:underline" data-automation-name="">
          {a.name}
        </ShellLink>
        <StateBadge automation={a} />
        {a.recommended?.updateAvailable && <UpdateBadge />}
      </div>
      <p className="break-words text-label-sm" data-automation-trigger="">
        {trigger} · {t(action.key, action.values)}
      </p>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-foreground/70">
        <span data-automation-run-as="">{t('specs.automations.list.runAs', { person: runAs })}</span>
        {a.pendingRunAs && <span data-automation-pending="">{t('specs.automations.list.pending', { person: a.pendingRunAs.name ?? t('specs.automations.person.deleted') })}</span>}
        {a.lastRun ? (
          <span className="flex flex-wrap items-center gap-2" data-automation-last-run={a.lastRun.status}>
            <ShellLink href={automationRunPath(orgSlug, projectKey, a.lastRun.id)} className="underline underline-offset-2">
              {t('specs.automations.list.lastRun', { when: relativeTime(a.lastRun.createdAt, now, locale) ?? '' })}
            </ShellLink>
            <RunStatusBadge status={a.lastRun.status} />
            {a.lastRun.status === 'skipped' && <RunReason run={{ status: a.lastRun.status, skippedReason: a.lastRun.skippedReason, errorCode: null, webhookStatus: null }} />}
          </span>
        ) : (
          <span data-automation-last-run="">{t('specs.automations.list.never')}</span>
        )}
        {a.nextRunAt && a.state === 'active' && <span data-automation-next="">{t('specs.automations.list.nextRun', { when: formatRelative(a.nextRunAt, now, { locale }) })}</span>}
        {timeIsPast(a) && <span data-automation-over="">{t('specs.automations.list.timePast')}</span>}
      </p>
    </li>
  )
}

export function AutomationsListView({ orgSlug, projectKey, items, orgPause, canManage, repositories, now }: AutomationsListViewProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return (
    <section aria-labelledby="project-automations-heading" className="flex min-w-0 flex-col gap-4" data-automations="">
      <PauseBanner pause={orgPause} orgSlug={orgSlug} />
      <div className={`${SPECS_PANEL} min-w-0`}>
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5 sm:py-4">
          <div className="flex min-w-0 items-start gap-3">
            <SpecsIcon><Zap className="size-5" /></SpecsIcon>
            <div className="min-w-0">
              <h2 id="project-automations-heading" className="text-xl font-semibold tracking-tight">{t('specs.automations.list.label')}</h2>
              <p className="mt-1 text-label-sm text-muted-foreground">{t('specs.automations.intro')}</p>
            </div>
          </div>
          {canManage && (
            <ShellLink
              href={automationPath(orgSlug, projectKey, null)}
              className={`${LINK_BUTTON} min-h-10 gap-2 bg-accent-solid text-on-accent no-underline`}
              data-automation-new=""
            >
              <Plus aria-hidden="true" className="size-4 shrink-0" />
              {t('specs.automations.new')}
            </ShellLink>
          )}
        </header>
        {items.length === 0 ? (
          <p className="px-4 py-4 text-label-sm text-muted-foreground sm:px-5" data-automations-empty="">
            {t('specs.automations.empty')}
          </p>
        ) : (
          <ul role="list" aria-label={t('specs.automations.list.label')} className="divide-y divide-border" data-automations-list="">
            {items.map((a) => (
              <Row key={a.id} a={a} orgSlug={orgSlug} projectKey={projectKey} repositories={repositories} now={now} locale={locale} />
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

type State = { status: 'loading' } | { status: 'ready'; items: Automation[]; orgPause: AutomationsPause; canManage: boolean } | { status: 'error'; error: unknown }

function ProjectAutomations({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ status: 'loading' })
  const [repositories, setRepositories] = useState<ReadonlyMap<string, string>>(new Map())
  // AUTO-2.2: the repositories a code push entry may be added for (not removed), null until read
  const [connected, setConnected] = useState<Array<{ id: string; fullName: string }> | null>(null)
  const [recommended, setRecommended] = useState<RecommendedListState>({ status: 'loading' })
  const [adding, setAdding] = useState<string | null>(null)
  const addingRef = useRef(false)
  const [problems, setProblems] = useState<Record<string, AddProblem>>({})
  const [added, setAdded] = useState<RecommendedSectionProps['added']>(null)
  // SYNC-1.2: the entry whose first check is being confirmed
  const [confirming, setConfirming] = useState<RecommendedSectionProps['confirming']>(null)
  // SYNC-5: the knowledge files an entry may check against, read once an entry the person may add asks for one
  const [knowledgeFiles, setKnowledgeFiles] = useState<KnowledgeFileOption[] | null>(null)
  const needsFiles = recommended.status === 'ready' && recommended.canManage && recommended.items.some((e) => entryNeedsKnowledgeFile(e) && e.added.length === 0)
  useEffect(() => {
    if (!needsFiles) return
    let live = true
    void loadKnowledgeFileOptions(client, org.orgId, project.id).then((files) => live && setKnowledgeFiles(files ?? []))
    return () => {
      live = false
    }
  }, [needsFiles, client, org.orgId, project.id])
  const load = useCallback(async () => {
    try {
      const answer = await client.call('specs.automations.list', { params: { orgId: org.orgId, projectId: project.id } })
      setState({ status: 'ready', items: answer.items, orgPause: answer.orgPause, canManage: answer.canManage })
    } catch (error) {
      setState({ status: 'error', error })
    }
  }, [client, org.orgId, project.id])
  const loadRecommended = useCallback(async () => {
    try {
      const answer = await client.call('specs.automations.recommended', { params: { orgId: org.orgId, projectId: project.id } })
      setRecommended({ status: 'ready', items: answer.items, canManage: answer.canManage })
    } catch (error) {
      setRecommended({ status: 'error', problem: specsProblem(error) })
    }
  }, [client, org.orgId, project.id])
  useEffect(() => {
    void load()
    void loadRecommended()
  }, [load, loadRecommended])
  // what a colleague made, turned off or a trigger ran; a list that is shown stays when it cannot be read again
  usePeriodicRefresh(() => {
    void client.call('specs.automations.list', { params: { orgId: org.orgId, projectId: project.id } }).then(
      (answer) => setState({ status: 'ready', items: answer.items, orgPause: answer.orgPause, canManage: answer.canManage }),
      () => undefined,
    )
  }, AUTOMATIONS_REFRESH_MS)
  useEffect(() => {
    let live = true
    client.call('specs.repositories.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100 } }).then(
      (page) => {
        if (!live) return
        setRepositories(new Map(page.items.map((r) => [r.gitRepositoryId, r.fullName])))
        setConnected(hostedRepositories(page.items).filter((r) => !r.removed).map((r) => ({ id: r.gitRepositoryId, fullName: r.fullName })))
      },
      () => live && setConnected([]),
    )
    return () => {
      live = false
    }
  }, [client, org.orgId, project.id])

  // Add: one at a time; the new automation is off, and the page says where to turn it on
  const add = async (entryId: string, repositoryId: string | null, firstRun = false, knowledgeFileId: string | null = null) => {
    if (addingRef.current) return
    // SYNC-5: an entry that checks against a knowledge file is not asked for without one
    const entry = recommended.status === 'ready' ? recommended.items.find((e) => e.id === entryId) : undefined
    if (entry && entryNeedsKnowledgeFile(entry) && !knowledgeFileId) {
      setAdded(null)
      setProblems((p) => ({ ...p, [entryId]: { key: 'specs.automations.recommended.errors.knowledgeFile', knowledgeFile: true, name: entry.name } }))
      return
    }
    addingRef.current = true
    setAdding(entryId)
    setAdded(null)
    const listed = recommended.status === 'ready' ? recommended.items : []
    const name = listed.find((e) => e.id === entryId)?.name
    // this entry's last problem goes, and those of entries no longer listed (said once, above the list)
    setProblems((p) => Object.fromEntries(Object.entries(p).filter(([id]) => id !== entryId && listed.some((e) => e.id === id))))
    try {
      const answer = await client.call(
        'specs.automations.addRecommended',
        { params: { orgId: org.orgId, projectId: project.id, entryId }, body: { ...(repositoryId ? { repositoryId } : {}), ...(firstRun ? { firstRun: true } : {}), ...(knowledgeFileId ? { knowledgeFileId } : {}) } },
        { idempotencyKey: createIdempotencyKey() },
      )
      const run = answer.firstRun
      setAdded({
        automationId: answer.automation.id,
        name: answer.automation.name,
        ...(firstRun ? { firstRun: run ? { runId: run.id, skipped: run.status === 'skipped' } : null } : {}),
      })
      setConfirming(null)
      await Promise.all([load(), loadRecommended()])
    } catch (error) {
      const found = addRecommendedProblem(error)
      setProblems((p) => ({ ...p, [entryId]: { ...found, ...(name !== undefined ? { name } : {}) } }))
      // the question goes with a refusal, which is said under the entry; Add asks again
      setConfirming(null)
      // the project has it already, or the app no longer offers it: show the lists as they are now
      if (found.automationId || found.offered === false) await Promise.all([load(), loadRecommended()])
    } finally {
      addingRef.current = false
      setAdding(null)
    }
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="automations">
      {state.status === 'loading' && <SkeletonRows rows={3} label={t('specs.automations.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load()} />}
      {state.status === 'ready' && (
        <div className="flex min-w-0 flex-col gap-4 sm:gap-5">
          <AutomationsListView orgSlug={org.slug} projectKey={project.key} items={state.items} orgPause={state.orgPause} canManage={state.canManage} repositories={repositories} now={serverNow()} />
          <RecommendedSection
            orgSlug={org.slug}
            projectKey={project.key}
            state={recommended}
            canSetRisky={rightsOf(project.myRole).canSetRisky}
            automations={state.items}
            repositories={connected}
            knowledgeFiles={knowledgeFiles}
            adding={adding}
            problems={problems}
            added={added}
            confirming={confirming}
            onAdd={(entryId, repositoryId, firstRun, knowledgeFileId) => void add(entryId, repositoryId, firstRun, knowledgeFileId ?? null)}
            onConfirm={(entryId, repositoryId) => {
              setAdded(null)
              setConfirming({ entryId, repositoryId })
            }}
            onCancelConfirm={() => setConfirming(null)}
            onRetry={() => void loadRecommended()}
          />
        </div>
      )}
    </ProjectFrame>
  )
}

export default function AutomationsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProjectAutomations key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
