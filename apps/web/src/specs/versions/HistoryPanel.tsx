/**
 * The History tab of the spec page's side panel (SPC-06 step 6): "Current" on top, then the document's versions newest
 * first, grouped by day, each with its time, kind badge, name, the people whose changes it holds and the badges of the
 * programs among them (SPC-04's words); "Named only" keeps those with a name. Choosing a version shows it in place of
 * the editor (`VersionPreview`); Compare shows it against the current text (the newest one against the version before
 * it). Editors, Admins and Owners name versions; Admins and Owners restore a spec to a point in time. The list is read
 * again on the project's events for this document. Below the versions stands what the document was before Nexgile
 * (JSY-5, ../past-versions).
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import { PastVersions } from '../past-versions/PastVersions'
import { projectHistoryPath, projectOfPath } from '../paths'
import { SecondaryButton } from '../../pages/page-parts'
import { copyText } from '../components/copy-text'
import { comparePairFor, historyGroups, historyRights, restoredFromOf } from './history-model'
import { versionLink } from './linked-version'
import { NameVersionDialog } from './NameVersionDialog'
import { Authors, KindBadge, SourceBadges, useVersionTimes, useVersionTitle, VersionChats } from './parts'
import { SpecRestoreDialog } from './SpecRestoreDialog'
import { historyStoreFor, onProjectEvent, setVersionView, useVersionView, versionProblem, type VersionsClient } from './store'

export const HISTORY_PANEL_ID = 'history'

type Dialog = { kind: 'name' } | { kind: 'rename'; id: string; name: string | null } | { kind: 'specRestore' } | null

export function HistoryPanel({ ctx, deps }: { ctx: SpecDocumentContext; deps: { client: VersionsClient } }) {
  const { t } = useTranslation()
  const { time, day } = useVersionTimes()
  const titleOf = useVersionTitle()
  const store = historyStoreFor(deps.client, ctx.orgId, ctx.documentId)
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const view = useVersionView(ctx.documentId)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [said, setSaid] = useState('')
  const [copied, setCopied] = useState<{ id: string; ok: boolean } | null>(null)
  const rights = historyRights(ctx.allowed, false)

  // EDT-7: a document shared with the person has no project events for them (404); the list is read when opened.
  // KB-3: a knowledge note has them (`projectEvents`)
  const eventsProject = eventsProjectOf(ctx)
  useEffect(() => {
    store.start()
    if (eventsProject === null) return
    return onProjectEvent(ctx.orgId, eventsProject, (event) => {
      if (event.documentId === ctx.documentId) store.refreshSoon()
    })
  }, [store, ctx.orgId, eventsProject, ctx.documentId])

  const groups = historyGroups(snapshot.items, { namedOnly: snapshot.namedOnly })

  // The newest version is compared with the version before it only while it holds the current text: the revision is
  // read again first, so a change the list has not caught up with yet is compared with the current text instead
  async function compare(versionId: string) {
    let revision = snapshot.currentRevision
    const newest = historyGroups(snapshot.items)[0]?.rows[0]?.version
    if (newest?.id === versionId && revision !== null) {
      try {
        revision = (await deps.client.call('specs.document.get', { params: { orgId: ctx.orgId, documentId: ctx.documentId } })).revision
      } catch {
        revision = null
      }
    }
    setVersionView(ctx.documentId, { kind: 'compare', ...(comparePairFor(versionId, snapshot.items, revision) ?? { from: versionId, to: 'current' }) })
  }
  // #1319: the version's own address, to send to somebody who may read the document
  function copyLink(versionId: string) {
    const link = versionLink(window.location, ctx.kind, versionId)
    Promise.resolve()
      .then(() => copyText(link))
      .then(
        () => {
          setCopied({ id: versionId, ok: true })
          setSaid(t('cloud.common.copied'))
        },
        () => {
          // the address bar then has it to copy, with the version shown
          window.history.replaceState(window.history.state, '', link)
          setVersionView(ctx.documentId, { kind: 'preview', versionId })
          setCopied({ id: versionId, ok: false })
        },
      )
  }
  const where = typeof window === 'undefined' ? null : projectOfPath(window.location.pathname)
  const shownId = view.kind === 'preview' ? view.versionId : view.kind === 'compare' ? view.from : null

  return (
    <div className="flex flex-col gap-2" data-history-panel="">
      <div className="flex flex-wrap items-center gap-2">
        {rights.name && (
          <SecondaryButton onClick={() => setDialog({ kind: 'name' })} data-name-current-version="">{t('specs.versions.panel.nameCurrent')}</SecondaryButton>
        )}
        <label className="flex items-center gap-1 text-label-sm">
          <input type="checkbox" checked={snapshot.namedOnly} onChange={(e) => store.setNamedOnly(e.target.checked)} data-history-named-only="" />
          {t('specs.versions.panel.namedOnly')}
        </label>
      </div>
      <button
        type="button"
        onClick={() => setVersionView(ctx.documentId, { kind: 'live' })}
        aria-current={view.kind === 'live' ? 'true' : undefined}
        className={`flex items-center gap-2 rounded px-2 py-1.5 text-left text-label-sm outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-accent ${view.kind === 'live' ? 'bg-accent/10 font-medium' : ''}`}
        data-history-current=""
      >
        {t('specs.versions.panel.current')}
      </button>
      {snapshot.status === 'loading' && <SkeletonRows rows={4} label={t('specs.versions.panel.loading')} />}
      {snapshot.status === 'error' && <SpecsProblemNotice problem={versionProblem(snapshot.error)} onRetry={() => void store.refresh()} />}
      {snapshot.status === 'ready' && groups.length === 0 && (
        <p className="text-label-sm text-foreground/70" data-history-empty="">{snapshot.namedOnly ? t('specs.versions.panel.noNamed') : t('specs.versions.panel.empty')}</p>
      )}
      {groups.map((group) => (
        <section key={group.day} aria-label={day(group.day)} data-history-day={group.day}>
          <h3 className="px-2 pt-1 text-label-sm font-medium text-foreground/70">{day(group.day)}</h3>
          <ul className="flex flex-col">
            {group.rows.map(({ version }) => {
              const title = titleOf(version)
              const pair = comparePairFor(version.id, snapshot.items, snapshot.currentRevision)
              const from = restoredFromOf(version, snapshot.items, titleOf)
              return (
                <li key={version.id} className={`rounded ${shownId === version.id ? 'bg-accent/10' : ''}`} data-history-row={version.id} data-history-kind={version.kind}>
                  <button
                    type="button"
                    onClick={() => setVersionView(ctx.documentId, { kind: 'preview', versionId: version.id })}
                    aria-current={shownId === version.id ? 'true' : undefined}
                    className="flex w-full flex-col gap-0.5 px-2 py-1.5 text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-accent"
                    data-history-open=""
                  >
                    <span className="sr-only">{t('specs.versions.panel.open')} </span>
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-label-sm">
                      <span className="shrink-0 tabular-nums text-foreground/70">{time(version.createdAt)}</span>
                      <KindBadge kind={version.kind} />
                      {version.name !== null && <span className="min-w-0 break-words font-medium" data-history-name="">{version.name}</span>}
                    </span>
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <Authors version={version} />
                      <SourceBadges sources={version.sources} />
                    </span>
                  </button>
                  <span className="flex flex-wrap gap-2 px-2 pb-1 text-label-sm">
                    {where && <VersionChats version={version} orgSlug={where.orgSlug} projectKey={where.key} />}
                    {from && (
                      <button type="button" className="min-h-6 text-left underline underline-offset-2" onClick={() => setVersionView(ctx.documentId, { kind: 'preview', versionId: from.id })} data-history-restored-from={from.id}>
                        {from.title === null ? t('specs.versions.panel.restoredFromEarlier') : t('specs.versions.panel.restoredFrom', { name: from.title })}
                      </button>
                    )}
                    {pair && (
                      <button type="button" className="min-h-6 underline underline-offset-2" onClick={() => void compare(version.id)} aria-label={t('specs.versions.panel.compareOf', { name: title })} data-history-compare="">
                        {t('specs.versions.panel.compare')}
                      </button>
                    )}
                    <button type="button" className="min-h-6 underline underline-offset-2" onClick={() => copyLink(version.id)} aria-label={copied?.ok && copied.id === version.id ? undefined : t('specs.versions.panel.copyLinkOf', { name: title })} data-history-copy-link="">
                      {t(copied?.ok && copied.id === version.id ? 'cloud.common.copied' : 'cloud.common.copyLink')}
                    </button>
                    {copied?.ok === false && copied.id === version.id && <span role="alert" className="basis-full">{t('cloud.common.copyFailed')}</span>}
                    {rights.name && (version.kind === 'auto' || version.kind === 'named') && (
                      <button type="button" className="min-h-6 underline underline-offset-2" onClick={() => setDialog({ kind: 'rename', id: version.id, name: version.name })} aria-label={t('specs.versions.panel.renameOf', { name: title })} data-history-rename="">
                        {version.name === null ? t('specs.versions.panel.name') : t('specs.versions.panel.rename')}
                      </button>
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      {snapshot.nextCursor && (
        <SecondaryButton onClick={() => void store.loadMore()} disabled={snapshot.loadingMore} data-history-more="">
          {snapshot.loadingMore ? t('specs.versions.panel.loading') : t('specs.versions.panel.more')}
        </SecondaryButton>
      )}
      {/* JSY-5: what the document was before Nexgile; a knowledge note is a file of the project, not one of its documents. That,
          and the history of the project, are not for somebody who has a part of the project only (SGN-7) */}
      {ctx.kind !== 'knowledge' && !ctx.part && <PastVersions ctx={ctx} client={deps.client} />}
      <div className="flex flex-col gap-1 border-t border-border pt-2 text-label-sm">
        {rights.restore && ctx.specId && (
          <button type="button" className="min-h-6 text-left underline underline-offset-2" onClick={() => setDialog({ kind: 'specRestore' })} data-spec-restore-open="">
            {t('specs.versions.panel.specRestore')}
          </button>
        )}
        {where && !ctx.part && (
          <ShellLink href={projectHistoryPath(where.orgSlug, where.key, ctx.documentId)} className="inline-flex min-h-6 items-center underline underline-offset-2" data-project-history-link="">
            {t('specs.project.historyLink')}
          </ShellLink>
        )}
      </div>
      <div className="sr-only" role="status" data-history-announcement="">{said}</div>
      {dialog?.kind === 'name' && (
        <NameVersionDialog
          client={deps.client}
          orgId={ctx.orgId}
          documentId={ctx.documentId}
          onClose={() => setDialog(null)}
          onDone={(v) => {
            setDialog(null)
            setSaid(t('specs.versions.panel.named', { name: v.name ?? '' }))
            void store.refresh()
          }}
        />
      )}
      {dialog?.kind === 'rename' && (
        <NameVersionDialog
          client={deps.client}
          orgId={ctx.orgId}
          documentId={ctx.documentId}
          version={{ id: dialog.id, name: dialog.name }}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null)
            void store.refresh()
          }}
        />
      )}
      {dialog?.kind === 'specRestore' && ctx.specId && (
        <SpecRestoreDialog
          client={deps.client}
          orgId={ctx.orgId}
          specId={ctx.specId}
          shown={snapshot.items.find((v) => v.id === shownId)}
          onClose={() => setDialog(null)}
          onRestored={(result) => {
            setDialog(null)
            setSaid(t('specs.versions.panel.specRestored', { count: result.documents.length }))
            setVersionView(ctx.documentId, { kind: 'live' })
            void store.refresh()
          }}
        />
      )}
    </div>
  )
}
