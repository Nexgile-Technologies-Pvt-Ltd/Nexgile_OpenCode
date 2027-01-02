/**
 * The Sources tab of the spec page's side panel (TRC-1.3): where each requirement comes from. The sources that count,
 * by place in the order of the text, then those that wait with a suggestion; **Add source** and **Remove** for people
 * who may edit the document (not while it is approved). While a version is shown in place of the text, the tab lists
 * the sources that version had.
 *
 * RUL-1.2, TRC-2: when a push changed the lines that a rule rests on, or a new version of a file the passage, the tab
 * says at the top how many sources there are to check, and shows only those on a press; **Still right** takes the new
 * lines or words over. Of a feature it also says how many of its files hold evidence (`EvidenceFiles`). DBR-4: under the
 * lines of a rule, **Uses of** its routine says what else uses it.
 *
 * TRC-7: where the project wants a source for every requirement, how many have one, and those without (`WithoutSource`).
 * A link to a place without a source leads to the place in the text.
 *
 * TRC-5: **Ask the owner** sends a question about a file's passage to who keeps the file, and opens the thread it became.
 *
 * The list lives in the document's store (`store.ts`), which the marks in the text share: a pressed mark opens the tab
 * with the focus on its place, and a place's name leads back to the text.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeValidityBody, RequirementSource } from '@nexgile/platform-client'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { unlessGone } from '../specs-errors'
import { useFlag } from '../../shell/flags'
import { KNOWLEDGE_OWNERS_FLAG } from '../knowledge/owner-model'
import { KNOWLEDGE_VALIDITY_FLAG } from '../knowledge/validity-model'
import { wayFromHere, useShellSearch } from '../../shell/router'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { UsesPanel, usesOfCode } from '../code-uses/UsesPanel'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { openThread } from '../comments/attach'
import { commentStoreFor } from '../comments/store'
import { showSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import { placeOf, projectOfPath, threadHref } from '../paths'
import { SHARED_REQUIREMENTS_FLAG } from '../shared-requirements/flag'
import { DifferentAnswer, SharedLines, type SharedOutcome } from '../shared-requirements/SharedLines'
import { AskOwnerDialog } from '../source-questions/AskOwnerDialog'
import type { SpecsProblem } from '../specs-errors'
import { showSuggestion } from '../suggestions/SuggestionsPanel'
import { kindsToAdd } from './add-source'
import { AddSourceDialog } from './AddSourceDialog'
import { DIFFERENCES_FLAG, differenceFromSource } from './difference-from-source'
import { EvidenceFiles } from './EvidenceFiles'
import { useFrameWaits } from './FrameView'
import { groupSources, groupsToCheck, isSource, placeName, placeOfSource, placesAsStored, sourceProblem, stillRightOf, toCheck, type SourceGroup } from './model'
import { SourceGroups, differenceHref, nameOf, type SharedSource, type SourceItemProps } from './SourceList'
import { coverageOf, useSourceRequired, type Coverage } from './coverage'
import { saySourceMeans, type SourceValueOfTwo } from './means'
import { mayConfirmSources, mayEditSources } from './rights'
import { WithoutSource } from './WithoutSource'
import { sourcesStoreFor, useSourcesSnapshot, type SourcesClient } from './store'
import { goToPlace, goToPlaceSoon, startAddingSource } from './useRequirementSources'
import { useTicketsCopied } from './useTicketsCopied'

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
  /** Only the sources that have to be looked at are listed. */
  onlyToCheck?: boolean
  onOnlyToCheck?: (only: boolean) => void
  /** Where the project wants a source for every requirement; null elsewhere, and until the text is read. */
  coverage?: Coverage | null
  /** The requirements without a source are listed. */
  withoutOpen?: boolean
  onWithoutOpen?: (open: boolean) => void
  onAddTo?: ((anchor: string) => void) | null
}

export function SourcesPanelView(props: SourcesPanelViewProps) {
  const { t } = useTranslation()
  const { groups, waiting, versionName, onAdd, onPlace, onRetry, status, problem, mayEdit, locked, notice, onRemove, onlyToCheck = false, onOnlyToCheck, coverage = null, withoutOpen = false, onWithoutOpen, onAddTo = null, ...item } = props
  const count = groups.reduce((n, g) => n + g.sources.filter(isSource).length, 0)
  const checks = groups.reduce((n, g) => n + g.sources.filter(toCheck).length, 0)
  const only = onlyToCheck && checks > 0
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
      {coverage && versionName === null && onPlace && onWithoutOpen && <WithoutSource coverage={coverage} open={withoutOpen} onOpen={onWithoutOpen} onPlace={onPlace} onAdd={mayEdit ? onAddTo : null} />}
      {checks > 0 && versionName === null && onOnlyToCheck && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-md bg-info/10 px-2 py-2 text-label-sm" data-sources-to-check={checks}>
          <p className="min-w-0 flex-1 basis-40 font-medium">{t('specs.sources.check.count', { count: checks })}</p>
          <SecondaryButton className="h-8 px-3 text-label-sm" aria-pressed={only} onClick={() => onOnlyToCheck(!only)} data-sources-only-to-check="">
            {t('specs.sources.check.only')}
          </SecondaryButton>
        </div>
      )}
      {locked && versionName === null && <p className="text-label-sm text-foreground/70" data-sources-locked="">{t('specs.sources.errors.locked')}</p>}
      <p role="status" className="sr-only" data-sources-notice="">
        {notice ?? ''}
      </p>
      {status === 'loading' && <SkeletonRows rows={2} label={t('specs.sources.panel.loading')} />}
      {status === 'error' && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {status === 'ready' && groups.length === 0 && waiting.length === 0 && (
        <p className="text-label-sm text-foreground/70" data-sources-empty="">
          {versionName !== null ? t('specs.sources.panel.emptyVersion') : t('specs.sources.panel.empty')}
        </p>
      )}
      {groups.length > 0 && <SourceGroups groups={only ? groupsToCheck(groups) : groups} label={t('specs.sources.panel.list')} onPlace={onPlace} onRemove={onRemove} {...item} />}
      {waiting.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2" aria-labelledby="spec-sources-waiting" data-sources-waiting={waiting.length}>
          <h3 id="spec-sources-waiting" className="text-label-sm font-semibold">{t('specs.sources.panel.waiting')}</h3>
          <p className="text-label-sm text-foreground/70">{t('specs.sources.panel.waitingHint')}</p>
          <SourceGroups groups={waiting} label={t('specs.sources.panel.waiting')} onPlace={null} onRemove={onRemove} {...item} onStillRight={null} onNoLonger={null} onMeans={null} />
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
  /** TRC-3: the withdrawn source whose place gets another one. */
  const [replacing, setReplacing] = useState<RequirementSource | null>(null)
  /** TRC-5: the source whose file's owner is asked. */
  const [asking, setAsking] = useState<RequirementSource | null>(null)
  /** SGN-6: the place of another project's requirement that is different on purpose, while the reason is typed. */
  const [differing, setDiffering] = useState<SharedSource | null>(null)
  const ownersOn = useFlag(KNOWLEDGE_OWNERS_FLAG, orgId)
  const [notice, setNotice] = useState<string | null>(null)
  const { version, shown, adding } = snapshot
  const mayEdit = mayEditSources(ctx) && editor !== null
  const evidence = useFlag('specs.rule_evidence', orgId)
  const frames = useFlag('specs.figma_frames', orgId)
  const configTables = useFlag('specs.config_tables', orgId)
  const differences = useFlag(DIFFERENCES_FLAG, orgId)
  const sharedOn = useFlag(SHARED_REQUIREMENTS_FLAG, orgId)
  const tickets = useTicketsCopied(client, orgId, ctx.shared === true ? null : projectId, adding !== null || replacing !== null)
  const required = useSourceRequired(orgId, ctx.shared === true || kind !== 'requirements' ? null : projectId)
  const [onlyToCheck, setOnlyToCheck] = useState(false)
  const [withoutOpen, setWithoutOpen] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)
  const validityOn = useFlag(KNOWLEDGE_VALIDITY_FLAG, orgId)
  /** TRC-4: the source whose days are being saved. */
  const [dating, setDating] = useState<string | null>(null)
  const [confirmProblem, setConfirmProblem] = useState<SourceItemProps['confirmProblem']>(null)

  // a mark was pressed: its place, or the heading when the place is no longer listed
  const seen = useRef(0)
  useEffect(() => {
    if (!shown || shown.seq <= seen.current) return
    const group = area.current?.querySelector<HTMLElement>(`[data-source-group="${CSS.escape(shown.anchor)}"]`)
    // the place has nothing to look at, and only that is listed: every source again, and then its place
    if (!group && onlyToCheck) return setOnlyToCheck(false)
    seen.current = shown.seq
    // soon: the tab that the panel stands in may be about to open, and nothing in a closed one takes the focus
    focusSoon(() => group ?? area.current?.querySelector<HTMLElement>('#spec-sources-heading'))
  }, [onlyToCheck, shown])

  // TRC-2: the address asks for a place (a link of the page "Sources to check"): once, when there is a list to show it in
  const linked = placeOf(useShellSearch())
  const followed = useRef<string | null>(null)
  useEffect(() => {
    if (linked === null) followed.current = null
    else if (snapshot.status === 'ready' && followed.current !== linked) {
      const show = () => {
        followed.current = linked
        store.show(linked)
      }
      if (snapshot.active.some((s) => s.anchor === linked)) show()
      // TRC-7: nothing stands in the list for a place without a source: the text is where to go
      else
        return goToPlaceSoon(editor, kind, linked, (found) => {
          if (found) followed.current = linked
          else show()
        })
    }
  }, [editor, kind, linked, snapshot.active, snapshot.status, store])

  // a source was taken away: the button that opened the dialog went with it, so the focus goes to the tab's heading
  const asked = useRef(false)
  useEffect(() => {
    if (removing || replacing || asking || differing) asked.current = true
    else if (asked.current) {
      asked.current = false
      if (isFocusLost()) area.current?.querySelector<HTMLElement>('#spec-sources-heading')?.focus()
    }
  }, [removing, replacing, asking, differing])

  // TRC-7: the same after a source was added from the entry of a requirement, which goes from the list with it
  const wasAdding = useRef(false)
  useEffect(() => {
    if (adding) wasAdding.current = true
    else if (wasAdding.current) {
      wasAdding.current = false
      if (isFocusLost()) area.current?.querySelector<HTMLElement>('#spec-sources-heading')?.focus()
    }
  }, [adding])

  useFrameWaits(snapshot.active, () => void store.refresh())

  const comments = commentStoreFor(client, orgId, documentId)
  const threadOf = (commentId: string) => comments.list().find((thread) => thread.comments.some((c) => c.id === commentId))

  /** Before a button goes with what it was pressed for: the focus stays at the place it was at, or at the tab's heading when only sources to check are listed. */
  const placeToFocus = (source: RequirementSource) => {
    const group = area.current?.querySelector(`[data-source="${source.id}"]`)?.closest('li:has(> h3)')?.querySelector<HTMLElement>('h3')
    return () => (group?.isConnected ? group : area.current?.querySelector<HTMLElement>('#spec-sources-heading'))?.focus()
  }

  // SGN-6: an answer to a newer version of another project's requirement, or to its withdrawal
  const answered = (source: RequirementSource, { words, source: next, isDecided }: SharedOutcome) => {
    const focusPlace = placeToFocus(source)
    if (next) store.put(next)
    else void store.refresh()
    setNotice(t(words.key, words.values))
    if (isDecided) focusPlace()
  }
  const showWaiting = (suggestionId: string) => {
    if (!showSuggestion(editor, suggestionId)) showSpecSidePanel('suggestions')
  }

  const stillRight = (source: RequirementSource) => {
    const body = stillRightOf(source)
    if (confirming || body === null) return
    setConfirming(source.id)
    setConfirmProblem(null)
    setNotice(null)
    client.call('specs.sources.confirm', { params: { orgId, documentId, sourceId: source.id }, body }).then(
      (next) => {
        setConfirming(null)
        const focusPlace = placeToFocus(source)
        store.put(next)
        setNotice(t(body.words !== undefined ? 'specs.sources.code.earlierConfirmed' : source.code ? 'specs.sources.code.confirmed' : source.frame ? 'specs.sources.frame.confirmed' : source.configRow ? 'specs.sources.configRow.confirmed' : 'specs.sources.change.confirmed'))
        focusPlace()
      },
      (error: unknown) => {
        setConfirming(null)
        setConfirmProblem({ sourceId: source.id, problem: sourceProblem(error) })
        // another push, or somebody else: what is there now
        void store.refresh()
      },
    )
  }

  /** #2547: which of two a day or an amount of the passage means. */
  const means = (source: RequirementSource, value: SourceValueOfTwo, which: 0 | 1) => {
    if (confirming) return
    const focusPlace = placeToFocus(source)
    setConfirming(source.id)
    setConfirmProblem(null)
    setNotice(null)
    saySourceMeans(client, store, source, value, which).then(
      () => {
        setConfirming(null)
        setNotice(t('specs.sources.twoWays.meant', { written: value.written, reading: value.readings[which] }))
        focusPlace()
      },
      (error: unknown) => {
        setConfirming(null)
        setConfirmProblem({ sourceId: source.id, problem: sourceProblem(error) })
      },
    )
  }

  /** QAL-2: the lines do something else now: their difference is where somebody says which side is right. */
  const noLonger = (source: RequirementSource) => {
    if (confirming) return
    const leadOn = wayFromHere()
    setConfirming(source.id)
    setConfirmProblem(null)
    setNotice(null)
    differenceFromSource(client, orgId, documentId, source).then(
      (number) => {
        setConfirming(null)
        const href = differenceHref(number, window.location.pathname)
        if (href) leadOn(href)
        else void store.refresh()
      },
      (error: unknown) => {
        setConfirming(null)
        setConfirmProblem({ sourceId: source.id, problem: sourceProblem(error) })
        void store.refresh()
      },
    )
  }

  const setDays = async (source: RequirementSource, body: KnowledgeValidityBody): Promise<string | null> => {
    setDating(source.id)
    setNotice(null)
    try {
      store.put(await client.call('specs.sources.validity.set', { params: { orgId, documentId, sourceId: source.id }, body }))
      setNotice(t(body.validity ? 'specs.sources.validity.saved' : 'specs.sources.validity.undone'))
      return null
    } catch (error) {
      void store.refresh()
      const problem = sourceProblem(error)
      return t(problem.key, problem.values)
    } finally {
      setDating(null)
    }
  }

  if (snapshot.status === 'off') return <Notice tone="info">{t('specs.sources.errors.off')}</Notice>
  const shared = ctx.shared === true
  const anyComment = comments.list().some((thread) => thread.comments.some((c) => !c.deletedAt))
  const kinds = kindsToAdd({ shared, comment: anyComment, frame: frames, configRow: configTables, ticket: tickets })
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
  const pathname = typeof window === 'undefined' ? '' : window.location.pathname
  const page = shared || version ? null : projectOfPath(pathname)
  return (
    <div ref={area}>
      <SourcesPanelView
        {...(old ?? live)}
        orgId={orgId}
        projectId={shared ? null : projectId}
        pathname={pathname}
        mayEdit={mayEdit}
        locked={ctx.locked === true && ctx.allowed.includes('document.edit')}
        notice={notice}
        onAdd={() => {
          if (editor) startAddingSource(editor, store, kind)
        }}
        onPlace={version ? null : (anchor) => goToPlace(editor, kind, anchor)}
        onRemove={mayEdit && !version ? setRemoving : null}
        onReplace={mayEdit && !version ? setReplacing : null}
        onStillRight={!version && mayConfirmSources(ctx) ? stillRight : null}
        onMeans={!version && mayConfirmSources(ctx) ? means : null}
        onNoLonger={!version && !shared && differences && mayConfirmSources(ctx) ? noLonger : null}
        onAsk={!version && ownersOn && !shared && ctx.allowed.includes('document.comment') ? setAsking : null}
        onDays={!version && validityOn && mayConfirmSources(ctx) ? setDays : null}
        dating={dating}
        codeOn={evidence}
        framesOn={frames}
        configTablesOn={configTables}
        confirming={confirming}
        confirmProblem={confirmProblem}
        sharedLines={(source) => (
          <SharedLines
            source={source}
            orgSlug={projectOfPath(pathname)?.orgSlug ?? null}
            isOn={sharedOn}
            answering={
              version || shared || source.state !== 'active'
                ? null
                : { client, orgId, documentId, maySuggest: ctx.allowed.includes('document.suggest'), mayConfirm: mayConfirmSources(ctx), onShow: showWaiting, onDifferent: () => setDiffering(source), onDone: (outcome) => answered(source, outcome), onStale: () => void store.refresh() }
            }
          />
        )}
        usesOf={page && ((code) => {
          const asked = usesOfCode(code)
          return asked && <UsesPanel place={{ orgId, orgSlug: page.orgSlug, projectId, projectKey: page.key }} client={client} heading="h4" {...asked} />
        })}
        onlyToCheck={onlyToCheck}
        onOnlyToCheck={setOnlyToCheck}
        coverage={required && !version ? coverageOf(snapshot) : null}
        withoutOpen={withoutOpen}
        onWithoutOpen={setWithoutOpen}
        onAddTo={(anchor) => {
          if (editor) startAddingSource(editor, store, kind, anchor)
        }}
        onOpenComment={(id) => {
          const thread = threadOf(id)
          if (thread) openThread(comments, thread.id)
        }}
        onRetry={() => (version ? version.retry() : void store.refresh())}
      />
      {evidence && !version && kind === 'feature' && !shared && snapshot.status === 'ready' && <EvidenceFiles client={client} orgId={orgId} documentId={documentId} sources={snapshot.active} />}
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
      {replacing && (
        <AddSourceDialog
          key={replacing.id}
          client={client}
          orgId={orgId}
          projectId={projectId}
          documentId={documentId}
          kinds={kinds}
          places={[placeOfSource(replacing)]}
          place={replacing.anchor}
          comments={comments.list()}
          instead={{ id: replacing.id, name: nameOf(replacing, t) }}
          onAdded={(source) => {
            store.drop(replacing.id)
            store.put(source)
            setReplacing(null)
            setNotice(t('specs.sources.replace.done', { place: placeName(placeOfSource(replacing), t) }))
          }}
          onClose={() => setReplacing(null)}
        />
      )}
      {differing && (
        <DifferentAnswer
          client={client}
          orgId={orgId}
          documentId={documentId}
          source={differing}
          current={snapshot.active.find((source) => source.id === differing.id)}
          onDone={(outcome) => {
            setDiffering(null)
            answered(differing, outcome)
          }}
          onStale={() => void store.refresh()}
          onClose={() => setDiffering(null)}
        />
      )}
      {asking && (
        <AskOwnerDialog
          client={client}
          orgId={orgId}
          source={asking}
          place={placeName(placeOfSource(asking), t)}
          hrefOf={(threadId) => threadHref(pathname, threadId)}
          onShow={(threadId) => {
            setAsking(null)
            openThread(comments, threadId)
          }}
          onAsked={(thread) => {
            setAsking(null)
            comments.upsert(thread)
            openThread(comments, thread.id)
          }}
          onClose={() => setAsking(null)}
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
            await unlessGone(client.call('specs.sources.remove', { params: { orgId, documentId, sourceId: removing.id } }))
            store.drop(removing.id)
            setRemoving(null)
            setNotice(t('specs.sources.removed'))
          }}
        />
      )}
    </div>
  )
}
