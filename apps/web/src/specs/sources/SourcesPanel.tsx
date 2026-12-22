/**
 * The Sources tab of the spec page's side panel (TRC-1.3): where each requirement comes from. The sources that count,
 * by place in the order of the text, then those that wait with a suggestion; **Add source** and **Remove** for people
 * who may edit the document (not while it is approved). While a version is shown in place of the text, the tab lists
 * the sources that version had.
 *
 * The list lives in the document's store (`store.ts`), which the marks in the text share: a pressed mark opens the tab
 * with the focus on its place, and a place's name leads back to the text.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TextSelection } from '@tiptap/pm/state'
import type { RequirementSource } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { openThread } from '../comments/attach'
import { commentStoreFor } from '../comments/store'
import type { SpecDocumentContext } from '../editor/registries'
import type { SpecsProblem } from '../specs-errors'
import { ADD_KINDS, SHARED_ADD_KINDS } from './add-source'
import { AddSourceDialog } from './AddSourceDialog'
import { groupSources, placeName, placesAsStored, sourceProblem, type SourceGroup } from './model'
import { SourceGroups, nameOf, type SourceItemProps } from './SourceList'
import { sourcesStoreFor, useSourcesSnapshot, type SourcesClient } from './store'
import { placesIn, startAddingSource } from './useRequirementSources'

/** Whether this person may add and take away sources here (the server decides each request). */
export const mayEditSources = (ctx: Pick<SpecDocumentContext, 'allowed' | 'locked'>): boolean => ctx.allowed.includes('document.edit') && ctx.locked !== true

export interface SourcesPanelViewProps extends Omit<SourceItemProps, 'source'> {
  status: 'loading' | 'ready' | 'error'
  problem: SpecsProblem | null
  /** The version whose sources these are; null for the document as it is now. */
  versionName: string | null
  groups: readonly SourceGroup[]
  /** Those that wait with a suggestion. */
  waiting: readonly SourceGroup[]
  mayEdit: boolean
  /** The person could edit, but the document is approved. */
  locked: boolean
  /** Read out once: a source was added or taken away. */
  notice: string | null
  onAdd(): void
  onPlace: ((anchor: string) => void) | null
  onRetry(): void
}

export function SourcesPanelView(props: SourcesPanelViewProps) {
  const { t } = useTranslation()
  const { groups, waiting, versionName, onAdd, onPlace, onRetry, status, problem, mayEdit, locked, notice, onRemove, ...item } = props
  const count = groups.reduce((n, g) => n + g.sources.length, 0)
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="spec-sources-heading" aria-busy={status === 'loading'} data-sources-panel={versionName === null ? 'live' : 'version'}>
      <h2 id="spec-sources-heading" tabIndex={-1} className="rounded-sm text-label-lg font-semibold outline-none focus:ring-2 focus:ring-accent">
        {t('specs.sources.panel.heading', { count })}
      </h2>
      {versionName !== null && (
        <p className="min-w-0 break-words text-label-sm text-foreground/70" data-sources-version="">
          {t('specs.sources.panel.ofVersion', { name: versionName })}
        </p>
      )}
      {mayEdit && versionName === null && (
        <SecondaryButton className="h-8 w-fit px-3 text-label-sm" onClick={onAdd} data-source-add="">
          {t('specs.sources.add.action')}
        </SecondaryButton>
      )}
      {locked && versionName === null && <p className="text-label-sm text-foreground/70" data-sources-locked="">{t('specs.sources.errors.locked')}</p>}
      <p role="status" className="sr-only" data-sources-notice="">
        {notice ?? ''}
      </p>
      {status === 'loading' && <SkeletonRows rows={2} label={t('specs.sources.panel.loading')} />}
      {status === 'error' && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {status === 'ready' && count === 0 && waiting.length === 0 && (
        <p className="text-label-sm text-foreground/70" data-sources-empty="">
          {versionName !== null ? t('specs.sources.panel.emptyVersion') : t('specs.sources.panel.empty')}
        </p>
      )}
      {groups.length > 0 && <SourceGroups groups={groups} label={t('specs.sources.panel.list')} onPlace={onPlace} onRemove={onRemove} {...item} />}
      {waiting.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2" aria-labelledby="spec-sources-waiting" data-sources-waiting={waiting.length}>
          <h3 id="spec-sources-waiting" className="text-label-sm font-semibold">{t('specs.sources.panel.waiting')}</h3>
          <p className="text-label-sm text-foreground/70">{t('specs.sources.panel.waitingHint')}</p>
          <SourceGroups groups={waiting} label={t('specs.sources.panel.waiting')} onPlace={null} onRemove={onRemove} {...item} />
        </section>
      )}
    </section>
  )
}

export interface SourcesPanelProps {
  ctx: SpecDocumentContext
  deps: { client: SourcesClient }
}

export function SourcesPanel({ ctx, deps }: SourcesPanelProps) {
  const { t } = useTranslation()
  const { client } = deps
  const { orgId, projectId, documentId, kind, editor } = ctx
  const store = sourcesStoreFor(client, orgId, documentId)
  const snapshot = useSourcesSnapshot(store)
  const area = useRef<HTMLDivElement>(null)
  const [removing, setRemoving] = useState<RequirementSource | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { version, shown, adding } = snapshot
  const mayEdit = mayEditSources(ctx) && editor !== null

  // a mark was pressed: its place, or the heading when the place is no longer listed
  const seen = useRef(0)
  useEffect(() => {
    if (!shown || shown.seq <= seen.current) return
    seen.current = shown.seq
    const at = area.current?.querySelector<HTMLElement>(`[data-source-group="${CSS.escape(shown.anchor)}"]`) ?? area.current?.querySelector<HTMLElement>('#spec-sources-heading')
    at?.focus()
    at?.scrollIntoView({ block: 'nearest' })
  }, [shown])

  // a source was taken away: the button that opened the dialog went with it, so the focus goes to the tab's heading
  const asked = useRef(false)
  useEffect(() => {
    if (removing) asked.current = true
    else if (asked.current) {
      asked.current = false
      if (document.activeElement === null || document.activeElement === document.body) area.current?.querySelector<HTMLElement>('#spec-sources-heading')?.focus()
    }
  }, [removing])

  const comments = commentStoreFor(client, orgId, documentId)
  const threadOf = (commentId: string) => comments.list().find((thread) => thread.comments.some((c) => c.id === commentId && !c.deletedAt))

  const goTo = (anchor: string) => {
    if (!editor || editor.isDestroyed) return
    const place = placesIn(editor, kind).find((p) => p.anchor.id === anchor)
    if (!place) return
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(Math.min(place.from, editor.state.doc.content.size)))).scrollIntoView())
    editor.view.focus()
  }

  if (snapshot.status === 'off') return <Notice tone="info">{t('specs.sources.errors.off')}</Notice>
  const shared = ctx.shared === true
  const anyComment = comments.list().some((thread) => thread.comments.some((c) => !c.deletedAt))
  const kinds = (shared ? SHARED_ADD_KINDS : ADD_KINDS).filter((k) => k !== 'comment' || anyComment)
  const live = {
    status: snapshot.status,
    problem: snapshot.status === 'error' ? sourceProblem(snapshot.error) : null,
    versionName: null,
    groups: groupSources(snapshot.active, snapshot.anchors ? snapshot.places : null, snapshot.anchors ?? []),
    waiting: groupSources(snapshot.proposed, null, []),
  }
  const old = version && {
    status: version.status,
    problem: version.status === 'error' ? sourceProblem(version.error) : null,
    versionName: version.name,
    groups: groupSources(version.sources, placesAsStored(version.sources), version.anchors),
    waiting: [],
  }
  return (
    <div ref={area}>
      <SourcesPanelView
        {...(old ?? live)}
        orgId={orgId}
        pathname={typeof window === 'undefined' ? '' : window.location.pathname}
        mayEdit={mayEdit}
        locked={ctx.locked === true && ctx.allowed.includes('document.edit')}
        notice={notice}
        onAdd={() => {
          if (editor) startAddingSource(editor, store, kind)
        }}
        onPlace={version ? null : goTo}
        onRemove={mayEdit && !version ? setRemoving : null}
        onOpenComment={(id) => {
          const thread = threadOf(id)
          if (thread) openThread(comments, thread.id)
        }}
        onRetry={() => (version ? version.retry() : void store.refresh())}
      />
      {adding && !version && mayEdit && (
        <AddSourceDialog
          key={adding.seq}
          client={client}
          orgId={orgId}
          projectId={projectId}
          documentId={documentId}
          kinds={kinds}
          places={snapshot.anchors ?? []}
          place={adding.anchor}
          comments={comments.list()}
          onAdded={(source) => {
            store.put(source)
            store.stopAdding()
            const place = store.snapshot().anchors?.find((a) => a.id === source.anchor)
            setNotice(t('specs.sources.add.added', { place: place ? placeName(place, t) : source.anchor }))
          }}
          onClose={() => store.stopAdding()}
        />
      )}
      {removing && (
        <ConfirmDialog
          name="remove-source"
          title={t('specs.sources.removeTitle')}
          description={t('specs.sources.removeText', { name: nameOf(removing, t) })}
          confirmLabel={t('specs.sources.remove')}
          busyLabel={t('specs.sources.removing')}
          danger
          describe={sourceProblem}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            await client.call('specs.sources.remove', { params: { orgId, documentId, sourceId: removing.id } })
            store.drop(removing.id)
            setRemoving(null)
            setNotice(t('specs.sources.removed'))
          }}
        />
      )}
    </div>
  )
}
