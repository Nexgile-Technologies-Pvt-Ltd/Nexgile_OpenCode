/**
 * A work item's page in the desktop (HND-03, #435): title, status, the brief (other people's text: the app's Markdown
 * view with raw HTML shown as text and no preview blocks, links opened only in the browser), the acceptance criteria,
 * dependencies and links, **Set status** (In progress or In review only), **Open in browser**, where the item can
 * run on this computer (the local projects checked out from its repository) with **Start as a thread** and **Start as a
 * spec task** (`WorkItemRun.tsx`).
 *
 * Status changes are announced (`aria-live="polite"`); a refusal because someone else works on the item names them and
 * offers **Take over**.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, FolderGit2 } from 'lucide-react'
import { Markdown, Spinner } from '@nexgile/ui'
import { Button } from '@/components/ui/button'
import type { DesktopSetStatus, WorkItemGetResult, WorkItemsProblem } from '@nexgile/shared/cloud/work-items'
import { DESKTOP_SET_STATUSES } from '@nexgile/shared/cloud/work-items'
import { StatusPill } from './WorkItemList'
import { briefForReading, isOpenableUrl, PRIORITY_LABEL_KEYS, STATUS_LABEL_KEYS, TYPE_LABEL_KEYS } from './work-items-view'
import { ProblemNote } from './ProblemNote'
import { WorkItemRun } from './WorkItemRun'

/** Preview blocks a brief never renders (its HTML, PDFs, images and nested Markdown previews). */
const UNTRUSTED_PREVIEW_BLOCKS = new Set(['markdown-preview', 'html-preview', 'pdf-preview', 'image-preview'] as const)

type Loaded = Extract<WorkItemGetResult, { ok: true }>

export function openInBrowser(url: string | null | undefined): void {
  if (isOpenableUrl(url)) void window.electronAPI.openUrl(url)
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-label-sm font-medium uppercase tracking-wide text-tertiary">{label}</dt>
      <dd className="min-w-0 truncate text-label">{children}</dd>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h3 className="text-label-sm font-semibold text-secondary">{title}</h3>
      {children}
    </section>
  )
}

export function WorkItemDetail({
  workspaceId,
  organisation,
  itemKey,
  reloadToken,
  onRetrySignIn,
}: {
  workspaceId: string
  organisation: string
  itemKey: string
  /** Changes when the item should be read again (focus, a push, the 2-minute refresh). */
  reloadToken: number
  onRetrySignIn: () => void
}) {
  const { t } = useTranslation()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [problem, setProblem] = useState<WorkItemsProblem | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<DesktopSetStatus | null>(null)
  const [statusProblem, setStatusProblem] = useState<{ problem: WorkItemsProblem; status: DesktopSetStatus } | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await window.electronAPI.getWorkItem(workspaceId, itemKey, organisation)
      if (result.ok) {
        setLoaded(result)
        setProblem(null)
      } else {
        setProblem(result.problem)
        if (result.problem.code === 'tool') setLoaded(null)
      }
    } catch (error) {
      setProblem({ code: 'unreachable', message: error instanceof Error ? error.message : String(error) })
    } finally {
      setLoading(false)
    }
  }, [workspaceId, itemKey, organisation])

  // Another item: start empty
  useEffect(() => {
    setLoaded(null)
    setProblem(null)
    setStatusProblem(null)
    setAnnouncement('')
  }, [workspaceId, itemKey, organisation])

  useEffect(() => {
    void load()
  }, [load, reloadToken])

  const setStatus = useCallback(async (status: DesktopSetStatus, takeOver = false) => {
    setBusy(status)
    setStatusProblem(null)
    try {
      const result = await window.electronAPI.setWorkItemStatus(workspaceId, itemKey, status, { organisation, ...(takeOver ? { takeOver: true } : {}) })
      if (result.ok) {
        setAnnouncement(t(result.queued ? 'specs.workItems.desktop.queuedStatus' : 'specs.workItems.desktop.statusSet', { status: t(STATUS_LABEL_KEYS[result.status]) }))
        await load()
      } else {
        setStatusProblem({ problem: result.problem, status })
      }
    } catch (error) {
      setStatusProblem({ problem: { code: 'unreachable', message: error instanceof Error ? error.message : String(error) }, status })
    } finally {
      setBusy(null)
    }
  }, [workspaceId, itemKey, organisation, load, t])

  if (!loaded) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center" data-testid="work-item-detail">
        {problem ? (
          <ProblemNote problem={problem} onRetry={() => void load()} onSignIn={onRetrySignIn} />
        ) : (
          <span className="flex items-center gap-2 text-label text-tertiary"><Spinner /> {t('specs.workItems.page.loading')}</span>
        )}
      </div>
    )
  }

  const { item, targets } = loaded
  const repositories = item.repositories.map(repo => repo.fullName)
  if (item.spec?.repository && !repositories.some(name => name.toLowerCase() === item.spec!.repository!.toLowerCase())) repositories.push(item.spec.repository)

  return (
    <article className="flex flex-col gap-5 p-4" aria-labelledby="work-item-title" data-testid="work-item-detail">
      <header className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-label-sm text-secondary">{item.key}</span>
          <StatusPill status={item.status} />
          {loading && <Spinner className="size-3" />}
          <div className="ml-auto">
            {isOpenableUrl(item.url) && (
              <Button type="button" variant="secondary" size="sm" onClick={() => openInBrowser(item.url)} data-testid="work-item-open-browser">
                <ExternalLink /> {t('specs.workItems.desktop.openInBrowser')}
              </Button>
            )}
          </div>
        </div>
        <h2 id="work-item-title" className="text-title font-semibold">{item.title}</h2>
        {problem && <ProblemNote problem={problem} onRetry={() => void load()} onSignIn={onRetrySignIn} compact />}
      </header>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label={t('specs.workItems.field.priority')}>{t(PRIORITY_LABEL_KEYS[item.priority])}</Field>
        <Field label={t('specs.workItems.field.type')}>{t(TYPE_LABEL_KEYS[item.type])}</Field>
        <Field label={t('specs.workItems.field.assignee')}>{item.assignee ? item.assignee.name ?? t('specs.workItems.formerMember') : t('specs.workItems.unassigned')}</Field>
        <Field label={t('specs.workItems.desktop.project')}>{`${item.project.key} · ${item.project.name}`}</Field>
        {item.spec && <Field label={t('specs.workItems.field.spec')}>{item.spec.title}</Field>}
      </dl>

      {item.status === 'blocked' && item.blockedReason && (
        <p className="rounded-md bg-destructive-tint px-3 py-2 text-label text-destructive">
          {t('specs.workItems.page.blockedBecause')}: {item.blockedReason}
        </p>
      )}

      <Section title={t('specs.workItems.desktop.setStatus')}>
        <div className="flex flex-wrap items-center gap-2">
          {DESKTOP_SET_STATUSES.map(status => (
            <Button
              key={status}
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy !== null || item.status === status}
              aria-pressed={item.status === status}
              data-testid={`work-item-set-${status}`}
              onClick={() => void setStatus(status)}
            >
              {busy === status && <Spinner className="size-3" />}
              {t(STATUS_LABEL_KEYS[status])}
            </Button>
          ))}
        </div>
        {statusProblem && (
          <ProblemNote
            problem={statusProblem.problem}
            compact
            onRetry={() => void setStatus(statusProblem.status)}
            onTakeOver={() => void setStatus(statusProblem.status, true)}
            onSignIn={onRetrySignIn}
          />
        )}
        <p className="sr-only" aria-live="polite" data-testid="work-item-announcement">{announcement}</p>
      </Section>

      <Section title={t('specs.workItems.desktop.brief')}>
        <p className="text-label-sm text-tertiary">{t('specs.workItems.desktop.briefUntrusted')}</p>
        <div className="rounded-md border border-subtle px-3 py-2" data-testid="work-item-brief">
          <Markdown mode="minimal" rawHtml={false} disablePreviewBlocks={UNTRUSTED_PREVIEW_BLOCKS} onUrlClick={url => openInBrowser(url)}>
            {briefForReading(item.brief) || t('specs.workItems.page.empty')}
          </Markdown>
        </div>
      </Section>

      {item.acceptance.length > 0 && (
        <Section title={t('specs.workItems.field.acceptance')}>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-label">
            {item.acceptance.map((line, index) => <li key={index}>{line}</li>)}
          </ul>
        </Section>
      )}

      {item.dependencies.length > 0 && (
        <Section title={t('specs.workItems.page.waitsFor')}>
          <ul className="flex flex-col gap-1">
            {item.dependencies.map(dependency => (
              <li key={dependency.key} className="flex items-center gap-2 text-label">
                <span className="font-mono text-label-sm text-secondary">{dependency.key}</span>
                <span className="min-w-0 truncate">{dependency.title}</span>
                <StatusPill status={dependency.status} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {item.links.length > 0 && (
        <Section title={t('specs.workItems.field.links')}>
          <ul className="flex flex-col gap-1">
            {item.links.map((link, index) => (
              <li key={`${link.url ?? 'link'}-${index}`} className="flex items-center gap-2 text-label">
                {isOpenableUrl(link.url) ? (
                  <button type="button" className="min-w-0 truncate text-left text-accent underline-offset-2 hover:underline" onClick={() => openInBrowser(link.url)}>
                    {link.title ?? link.url}
                  </button>
                ) : (
                  <span className="min-w-0 truncate">{link.title ?? t('specs.workItems.page.thread')}</span>
                )}
                {link.state && <span className="text-label-sm text-tertiary">{t(`specs.workItems.pr.${link.state}`)}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={t('specs.workItems.desktop.onThisComputer')}>
        {repositories.length === 0 ? (
          <p className="text-label text-tertiary">{t('specs.workItems.desktop.noRepository')}</p>
        ) : targets.length === 0 ? (
          <p className="text-label text-tertiary" data-testid="work-item-no-target">{t('specs.workItems.desktop.noTarget', { repositories: repositories.join(', ') })}</p>
        ) : (
          <ul className="flex flex-col gap-1" data-testid="work-item-targets">
            {targets.map(target => (
              <li key={target.projectId} className="flex items-center gap-2 text-label">
                <FolderGit2 className="size-3.5 shrink-0 text-tertiary" />
                <span className="font-medium">{target.projectName}</span>
                <span className="min-w-0 truncate font-mono text-label-sm text-tertiary">{target.folder}</span>
                {!target.trusted && <span className="text-label-sm text-info">{t('specs.workItems.desktop.notTrusted')}</span>}
              </li>
            ))}
          </ul>
        )}
        {(repositories.length > 0 || loaded.specTask || loaded.run) && (
          <WorkItemRun
            key={`${organisation}/${item.key}`}
            workspaceId={workspaceId}
            organisation={organisation}
            loaded={loaded}
            onChanged={() => void load()}
            announce={setAnnouncement}
            onSignIn={onRetrySignIn}
          />
        )}
      </Section>
    </article>
  )
}

