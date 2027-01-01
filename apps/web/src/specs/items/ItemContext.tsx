/**
 * What explains a work item (WI-3), of its own project: documents (a heading of one, or all of it), knowledge files, feedback items and
 * themes, at most 50 together. Here it is read, added to and taken away; `ItemRestsOn.tsx` shows it, each a link to its page (a
 * heading's link opens the document at that heading). It holds only what the reader may read: a link to a deleted document or file is
 * not there. A link to a file of a source that is not shared with the project any more (SRC-8) says that, without the file's name.
 *
 * People who may change the item (`workItem.write`) add with the picker (`ContextPicker`) of the project's targets; a document then
 * asks for one of its headings, or the whole document. While knowledge files are switched off, adding one says so (403
 * `feature_disabled`).
 */
import { unlessGone } from '../specs-errors'
import { SPECS_SELECT as SELECT } from '../components/specs-styles'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type WorkItemContextLink, type WorkItemContextList, type WorkItemContextTarget, type WorkItemContextTargetKind } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ContextPicker, type ContextTargetSearch } from './ContextPicker'
import { contextProblem, documentWords, pickerKinds } from './context-model'
import type { WorkItemProblem } from './errors'


/** A document picked for the Context, waiting for its heading (null: its headings are being read). */
export interface PendingDocument {
  target: WorkItemContextTarget
  headings: ReadonlyArray<{ slug: string; text: string; level: number }> | null
  failed: boolean
}

export interface ItemContextState {
  context: WorkItemContextList | null
  loadFailed: boolean
  canWrite: boolean
  busy: boolean
  problem: WorkItemProblem | null
  /** The picker (the page's `ContextPicker`), shown while adding. */
  picker: ReactNode
  adding: boolean
  pending: PendingDocument | null
  onReload(): void
  onOpenAdd(): void
  onCancelAdd(): void
  onAddDocument(heading: string | null): void
  onRetryHeadings(): void
  onUnlink(link: Pick<WorkItemContextLink, 'id'>): void
}

/** The words of one link: a document's spec and kind (or its name), a feedback item's or theme's key and title. */
export function linkWords(link: WorkItemContextLink, t: (key: string) => string): string {
  if (link.kind === 'document' && link.document) return documentWords(link.document, link.title, t)
  if (link.key) return `${link.key} ${link.title}`
  return link.title
}

/** The picker, then the heading of a document: what stands there while something is being linked. */
export function ContextAdding(props: ItemContextState) {
  const { t } = useTranslation()
  const headingSelect = useId()
  const [heading, setHeading] = useState('')
  const pendingId = props.pending?.target.id ?? null
  useEffect(() => setHeading(''), [pendingId])
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-2" data-context-adding="">
      {props.pending ? (
        <div className="flex flex-col gap-2" data-context-pending={props.pending.target.id}>
          <p className="text-label-sm">
            {t('specs.workItems.context.pickedDocument', { name: props.pending.target.document ? documentWords(props.pending.target.document, props.pending.target.title, t) : props.pending.target.title })}
          </p>
          {props.pending.failed ? (
            <p role="alert" className="flex flex-wrap items-center gap-2 text-label-sm text-destructive">
              {t('specs.workItems.context.headingsFailed')}
              <SecondaryButton className="h-6 px-1.5 text-label-sm" onClick={props.onRetryHeadings}>
                {t('specs.workItems.context.retry')}
              </SecondaryButton>
            </p>
          ) : props.pending.headings === null ? (
            <p role="status" className="text-label-sm text-foreground/70">
              {t('specs.workItems.context.headingsLoading')}
            </p>
          ) : (
            <label htmlFor={headingSelect} className="flex flex-wrap items-center gap-2 text-label-sm">
              <span className="font-medium">{t('specs.workItems.context.headingLabel')}</span>
              <select id={headingSelect} className={`${SELECT} max-w-full`} value={heading} onChange={(e) => setHeading(e.target.value)} data-context-heading-select="">
                <option value="">{t('specs.workItems.context.wholeDocument')}</option>
                {props.pending.headings.map((h) => (
                  <option key={h.slug} value={h.slug}>
                    {`${'\u00a0'.repeat((h.level - 1) * 2)}${h.text}`}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <PrimaryButton className="!px-3 text-label-sm" disabled={props.busy || props.pending.headings === null} onClick={() => props.onAddDocument(heading || null)} data-context-confirm="">
              {t('specs.workItems.context.addConfirm')}
            </PrimaryButton>
            <SecondaryButton className="!px-3 text-label-sm" onClick={props.onCancelAdd} data-context-cancel="">
              {t('specs.workItems.context.cancel')}
            </SecondaryButton>
          </div>
        </div>
      ) : (
        <>
          {props.picker}
          <div>
            <SecondaryButton className="!px-3 text-label-sm" onClick={props.onCancelAdd} data-context-cancel="">
              {t('specs.workItems.context.cancel')}
            </SecondaryButton>
          </div>
        </>
      )}
    </div>
  )
}

/** The project's targets of one kind, as the picker reads them. */
export function contextTargetSearch(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string): ContextTargetSearch {
  return async (kind: WorkItemContextTargetKind, q: string) => {
    const answer = await client.call('specs.workItems.contextTargets', { params: { orgId, projectId }, query: { kind, ...(q ? { q } : {}) } })
    return answer.items
  }
}

export interface ItemContextProps {
  orgId: string
  projectId: string
  itemKey: string
  canWrite: boolean
  /** The picker offers knowledge files (on unless said otherwise: while the switch is off, adding one answers 403 and says so). */
  knowledge?: boolean
  /** The picker offers feedback and themes: not to somebody who is shown a part of the project, or is its guest (`seesLess`). */
  feedback?: boolean
  client: Pick<SpecsClient, 'call'>
  /** Changes when the project's events say something changed: the links are read again. */
  reload?: number
  /** A link was added or removed (the page reads its history again). */
  onChanged?(): void
}


/** The links of an item, the picker, and the changes that a person makes to them. */
export function useItemContext({ orgId, projectId, itemKey, canWrite, knowledge = true, feedback = true, client, reload = 0, onChanged }: ItemContextProps): ItemContextState {
  const { t } = useTranslation()
  const [context, setContext] = useState<WorkItemContextList | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<WorkItemProblem | null>(null)
  const [adding, setAdding] = useState(false)
  const [pending, setPending] = useState<PendingDocument | null>(null)
  const alive = useRef(true)
  const params = useMemo(() => ({ orgId, key: itemKey }), [orgId, itemKey])
  const search = useMemo(() => contextTargetSearch(client, orgId, projectId), [client, orgId, projectId])

  const load = useCallback(async () => {
    setLoadFailed(false)
    try {
      const list = await client.call('specs.workItems.context', { params })
      if (alive.current) setContext(list)
    } catch {
      if (alive.current) setLoadFailed(true)
    }
  }, [client, params])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load, reload])

  const add = async (target: WorkItemContextTarget, heading: string | null) => {
    if (target.kind === 'spec') return
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.workItems.addContext', { params, body: { kind: target.kind, targetId: target.id, ...(heading ? { heading } : {}) } }, { idempotencyKey: createIdempotencyKey() })
      if (!alive.current) return
      setAdding(false)
      setPending(null)
      await load()
      onChanged?.()
    } catch (error) {
      if (alive.current) setProblem(contextProblem(error))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  const readHeadings = async (target: WorkItemContextTarget) => {
    setPending({ target, headings: null, failed: false })
    try {
      const answer = await client.call('specs.workItems.contextTargets', { params: { orgId, projectId }, query: { id: [target.id] } })
      const found = answer.items.find((i) => i.id === target.id)
      if (alive.current) setPending((p) => (p?.target.id === target.id ? { target: found ?? target, headings: found?.headings ?? [], failed: false } : p))
    } catch {
      if (alive.current) setPending((p) => (p?.target.id === target.id ? { ...p, failed: true } : p))
    }
  }

  // a document may be linked again at another heading; the other kinds once
  const taken = useMemo(() => new Set((context?.links ?? []).filter((l) => l.kind !== 'document').map((l) => l.targetId)), [context])

  return {
    context,
    loadFailed,
    canWrite,
    busy,
    problem,
    adding,
    pending,
    picker: (
      <ContextPicker
        kinds={pickerKinds(knowledge, feedback)}
        search={search}
        label={t('specs.workItems.context.add')}
        taken={taken}
        busy={busy}
        onPick={(target) => {
          setProblem(null)
          if (target.kind === 'document') void readHeadings(target)
          else void add(target, null)
        }}
      />
    ),
    onReload: () => void load(),
    onOpenAdd: () => {
      setProblem(null)
      setPending(null)
      setAdding(true)
    },
    onCancelAdd: () => {
      setAdding(false)
      setPending(null)
      setProblem(null)
    },
    onAddDocument: (heading) => pending && void add(pending.target, heading),
    onRetryHeadings: () => pending && void readHeadings(pending.target),
    onUnlink: (link) => {
      setBusy(true)
      setProblem(null)
      unlessGone(client.call('specs.workItems.removeContext', { params: { ...params, linkId: link.id } })).then(
        async () => {
          if (!alive.current) return
          setContext((before) => (before ? { links: before.links.filter((l) => l.id !== link.id), notShared: before.notShared.filter((l) => l.id !== link.id), total: Math.max(0, before.total - 1) } : before))
          setBusy(false)
          onChanged?.()
        },
        (error: unknown) => {
          if (!alive.current) return
          setBusy(false)
          setProblem(contextProblem(error))
          // gone already (someone else unlinked it): read the list again
          void load()
        },
      )
    },
  }
}
