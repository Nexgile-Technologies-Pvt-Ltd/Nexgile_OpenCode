/**
 * The **Context** section of a work item's page (WI-3): what explains the item, of its own project: documents (a
 * heading of one, or all of it), knowledge files, feedback items and themes, at most 50 together, grouped by kind.
 * Each is a link to its page (a heading's link opens the document at that heading). The list shows only what the
 * reader may read: a link to a deleted document or file is not listed. A link to a file of a source that is not shared with
 * the project any more (SRC-8) says that, without the file's name. Above them stand the assumptions that the item's
 * requirements rest on (REG-4), and what looks wrong in its code and may be relied on (IMP-7), while there are any.
 *
 * People who may change the item (`workItem.write`) see how many of the 50 are used, **Unlink** on each, and
 * **Add context**: the picker (`ContextPicker`) of the project's targets; a document then asks for one of its
 * headings, or the whole document. While knowledge files are switched off, adding one says so (403 `feature_disabled`).
 */
import { BookOpen } from 'lucide-react'
import { SPECS_HEADING, SPECS_HEADING_ICON, SPECS_SECTION, SPECS_SELECT as SELECT } from '../components/specs-styles'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type WorkItemAssumption, type WorkItemContextLink, type WorkItemContextList, type WorkItemContextTarget, type WorkItemContextTargetKind, type WorkItemOddity } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { formatShortDateTime } from '../../settings/format'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ContextPicker, type ContextTargetSearch } from './ContextPicker'
import { ItemAssumptions } from './ItemAssumptions'
import { ItemOddities } from './ItemOddities'
import { CONTEXT_KIND_KEYS, CONTEXT_MAX, contextHref, contextProblem, documentWords, groupContext, pickerKinds } from './context-model'
import type { WorkItemProblem } from './errors'


/** A document picked for the Context, waiting for its heading (null: its headings are being read). */
export interface PendingDocument {
  target: WorkItemContextTarget
  headings: ReadonlyArray<{ slug: string; text: string; level: number }> | null
  failed: boolean
}

export interface ItemContextViewProps {
  orgSlug: string
  projectKey: string
  context: WorkItemContextList | null
  /** REG-4: what the item's requirements rest on that nobody confirmed. */
  assumptions?: readonly WorkItemAssumption[]
  /** IMP-7: what looks wrong in the item's code. */
  oddities?: readonly WorkItemOddity[]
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

export function ItemContextView(props: ItemContextViewProps) {
  const { t, i18n } = useTranslation()
  const headingId = useId()
  const links = props.context?.links ?? []
  // SRC-8: links to files of a source that is not shared with the project any more
  const notShared = props.context?.notShared ?? []
  const total = props.context?.total ?? 0
  const full = total >= CONTEXT_MAX
  return (
    <section aria-labelledby={headingId} className={SPECS_SECTION} data-item-context="">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={headingId} className={SPECS_HEADING}>
          <BookOpen aria-hidden="true" className={SPECS_HEADING_ICON} />
          {t('specs.workItems.context.heading')}
        </h2>
        {props.canWrite && props.context && (
          <span className="text-label-sm text-foreground/70" data-context-count={total}>
            {t('specs.workItems.context.count', { count: total, max: CONTEXT_MAX })}
          </span>
        )}
      </div>
      <ItemAssumptions orgSlug={props.orgSlug} projectKey={props.projectKey} assumptions={props.assumptions ?? []} />
      <ItemOddities orgSlug={props.orgSlug} projectKey={props.projectKey} oddities={props.oddities ?? []} />
      {props.loadFailed ? (
        <Notice>
          <span className="flex flex-col items-start gap-1.5">
            <span>{t('specs.workItems.context.loadFailed')}</span>
            <SecondaryButton className="!px-3 text-label-sm" onClick={props.onReload}>
              {t('specs.workItems.context.retry')}
            </SecondaryButton>
          </span>
        </Notice>
      ) : props.context === null ? (
        <p className="text-label-sm text-foreground/70" role="status">
          {t('specs.workItems.context.loading')}
        </p>
      ) : links.length === 0 && notShared.length === 0 ? (
        <p className="text-label-sm text-foreground/70" data-context-empty="">
          {t('specs.workItems.context.empty')}
        </p>
      ) : (
        groupContext(links).map((group) => (
          <div key={group.kind} className="flex flex-col gap-1" data-context-group={group.kind}>
            <h3 className="text-label-sm font-medium text-foreground/70">{t(CONTEXT_KIND_KEYS[group.kind])}</h3>
            <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
              {group.links.map((link) => {
                const href = contextHref(props.orgSlug, props.projectKey, link)
                const words = linkWords(link, t)
                return (
                  <li key={link.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2.5 text-label-sm" data-context-link={link.id} data-context-kind={link.kind}>
                    {href ? (
                      <ShellLink href={href} className="min-w-0 truncate font-medium underline-offset-2 hover:underline" data-context-href="">
                        {words}
                      </ShellLink>
                    ) : (
                      <span className="min-w-0 truncate font-medium">{words}</span>
                    )}
                    {link.heading && (
                      <span className="min-w-0 truncate text-foreground/80" data-context-heading={link.heading.slug}>
                        › {link.heading.text}
                        {link.heading.missing && <span className="text-foreground/70"> {t('specs.workItems.context.headingMissing')}</span>}
                      </span>
                    )}
                    {link.organisation && <span className="text-foreground/70">{t('specs.workItems.context.organisationFile')}</span>}
                    {props.canWrite && (
                      <SecondaryButton
                        className="ml-auto h-6 px-1.5 text-label-sm"
                        disabled={props.busy}
                        onClick={() => props.onUnlink(link)}
                        aria-label={t('specs.workItems.context.unlinkOne', { name: link.heading ? `${words} › ${link.heading.text}` : words })}
                        data-context-unlink=""
                      >
                        {t('specs.workItems.context.unlink')}
                      </SecondaryButton>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        ))
      )}
      {notShared.length > 0 && (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.knowledge.notShared.title')} data-context-not-shared={notShared.length}>
          {notShared.map((link) => {
            const added = formatShortDateTime(link.createdAt, i18n.language || 'en') ?? ''
            return (
              <li key={link.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2.5 text-label-sm" data-context-link={link.id}>
                <span className="min-w-0">{t('specs.knowledge.notShared.title')}</span>
                <span className="text-foreground/70">{t('specs.knowledge.notShared.linked', { when: added })}</span>
                {props.canWrite && (
                  <SecondaryButton className="ml-auto h-6 px-1.5 text-label-sm" disabled={props.busy} onClick={() => props.onUnlink(link)} aria-label={t('specs.knowledge.notShared.unlink', { when: added })} data-context-unlink="">
                    {t('specs.workItems.context.unlink')}
                  </SecondaryButton>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {props.problem && (
        <p role="alert" className="text-label-sm text-destructive" data-context-problem="">
          {t(props.problem.key, props.problem.values ?? {})}
        </p>
      )}
      {props.canWrite && props.context && !props.adding && (
        <div className="flex flex-wrap items-center gap-2">
          <SecondaryButton className="!px-3 text-label-sm" disabled={props.busy || full} onClick={props.onOpenAdd} data-context-add="" data-link-something="">
            {t('specs.workItems.context.add')}
          </SecondaryButton>
          {full && <span className="text-label-sm text-foreground/70">{t('specs.workItems.context.full', { max: CONTEXT_MAX })}</span>}
        </div>
      )}
      {props.canWrite && props.adding && <ContextAdding {...props} />}
    </section>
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

export type ItemContextState = Omit<ItemContextViewProps, 'orgSlug' | 'projectKey' | 'assumptions' | 'oddities'>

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
      client.call('specs.workItems.removeContext', { params: { ...params, linkId: link.id } }).then(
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

/** The section with its list, the picker and the item's changes. */
export function ItemContext({ orgSlug, projectKey, assumptions, oddities, ...props }: ItemContextProps & Pick<ItemContextViewProps, 'orgSlug' | 'projectKey' | 'assumptions' | 'oddities'>) {
  return <ItemContextView orgSlug={orgSlug} projectKey={projectKey} assumptions={assumptions} oddities={oddities} {...useItemContext(props)} />
}
